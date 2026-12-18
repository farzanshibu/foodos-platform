/**
 * SOT: order-service, cart-service, order-queries, kitchen-queries, payment-queries,
 *      orders-transactions, ticket-counter
 * WHAT   The only code that reads or writes this service's tables.
 * WHY    Handlers hold rules, this holds storage. Every signature takes organizationId, so
 *        there is no function here capable of a cross-tenant query.
 * HOW    A write that touches more than one row takes a transaction handle (`inTransaction`),
 *        so an order is never left without its lines, a status without its ticket, or a
 *        payment without the order it settled. A handler does every NATS read first and opens
 *        the transaction last: a transaction held open across the bus holds its row locks for
 *        as long as another service takes to answer. When two flows lock the same order they
 *        take the order row first, so they queue rather than deadlock.
 * WHERE  services/orders/src/*.handlers.ts
 */
import "server-only";

import { ServiceError, TERMINAL_CART_STATUSES } from "@foodos/contracts";
import { and, asc, desc, eq, gt, gte, inArray, lt, lte, notInArray, sql } from "drizzle-orm";

import { db } from "./db";
import { orderRefundState, paymentStateAfterRefund, refundable } from "./payment-rules";
import {
  cart,
  kitchenStation,
  kitchenTicket,
  order,
  orderItem,
  orderItemModifier,
  type PaymentRow,
  payment,
  refund,
  ticketCounter,
} from "./schema";

type Scope = { organizationId: string };

/** A transaction handle, as `inTransaction` hands it to its callback. */
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Either the pool or an open transaction: a function taking one works inside a transaction. */
type Executor = typeof db | Tx;

/**
 * Several local writes as one: all of them land or none do. Never put a NATS call inside the
 * callback - read from the other services first, then write here.
 */
export function inTransaction<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(work);
}

function paged<T extends { createdAt: Date }>(rows: readonly T[], limit: number) {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : [...rows];
  return { items, nextCursor: hasMore ? (items.at(-1)?.createdAt.toISOString() ?? null) : null };
}

export const cartService = {
  async byId(args: Scope & { id: string }) {
    const [row] = await db
      .select()
      .from(cart)
      .where(and(eq(cart.organizationId, args.organizationId), eq(cart.id, args.id)))
      .limit(1);
    return row ?? null;
  },

  async list(
    args: Scope & { limit: number; cursor: string | null; branchId?: string; status?: string },
  ) {
    const filters = [eq(cart.organizationId, args.organizationId)];
    if (args.branchId !== undefined) filters.push(eq(cart.branchId, args.branchId));
    if (args.status !== undefined) filters.push(eq(cart.status, args.status));
    // Oldest first, so the next page is what came AFTER the cursor. `lt` here handed back
    // the first page again on every "load more".
    if (args.cursor !== null) filters.push(gt(cart.createdAt, new Date(args.cursor)));
    const rows = await db
      .select()
      .from(cart)
      .where(and(...filters))
      .orderBy(asc(cart.createdAt))
      .limit(args.limit + 1);
    return paged(rows, args.limit);
  },

  async forSession(args: Scope & { sessionId: string }) {
    const [row] = await db
      .select()
      .from(cart)
      .where(
        and(
          eq(cart.organizationId, args.organizationId),
          eq(cart.sessionId, args.sessionId),
          eq(cart.status, "active"),
        ),
      )
      .orderBy(desc(cart.updatedAt))
      .limit(1);
    return row ?? null;
  },

  /**
   * The open basket at a place. This is the shared-cart lookup: everybody who scans the code
   * on table twelve resolves through here to the one basket that table is holding.
   *
   * Scoped to `active` on purpose - a table that has already sent its order starts a fresh
   * basket rather than reopening the last sitting, so tonight's diners never inherit the
   * dishes of whoever sat there before them.
   */
  async forPlace(args: Scope & { placeId: string }) {
    const [row] = await db
      .select()
      .from(cart)
      .where(
        and(
          eq(cart.organizationId, args.organizationId),
          eq(cart.placeId, args.placeId),
          eq(cart.status, "active"),
        ),
      )
      .orderBy(desc(cart.createdAt))
      .limit(1);
    return row ?? null;
  },

  async create(values: typeof cart.$inferInsert) {
    const [row] = await db.insert(cart).values(values).returning();
    return row ?? null;
  },

  /**
   * Whether staff seated this session at this place: one of its own walk-in baskets carries
   * that place and was allocated (or has since been ordered from). A guest cannot put a place
   * on their own basket - only `allocate` can - so this is the seating, read back. A basket
   * that was abandoned is a table that has since been cleared, and proves nothing.
   */
  async seatedBySession(args: Scope & { sessionId: string; placeId: string }) {
    const [row] = await db
      .select({ id: cart.id })
      .from(cart)
      .where(
        and(
          eq(cart.organizationId, args.organizationId),
          eq(cart.sessionId, args.sessionId),
          eq(cart.placeId, args.placeId),
          inArray(cart.status, ["allocated", "converted"]),
        ),
      )
      .limit(1);
    return row !== undefined;
  },

  /**
   * Every write bumps the version, here rather than at each call site, so a caller cannot
   * forget. A watcher compares it against what it already holds and ignores a notice that
   * describes a change it has already read - which happens routinely when a live nudge and a
   * reconnect race each other.
   */
  async update(args: Scope & { id: string; patch: Partial<typeof cart.$inferInsert> }) {
    const [row] = await db
      .update(cart)
      .set({ ...args.patch, version: sql`${cart.version} + 1`, updatedAt: new Date() })
      .where(and(eq(cart.organizationId, args.organizationId), eq(cart.id, args.id)))
      .returning();
    return row ?? null;
  },

  /**
   * Marks a basket ordered - only if it is still open and still the version that was priced.
   *
   * Conditional, because two phones at one table can press "Order" at the same moment and
   * both read an open basket; the second update finds it already converted and the order it
   * was writing rolls back instead of cooking the table's food twice. The version check is the
   * same guard for a dish added after the order was priced: converting anyway would close the
   * basket with that dish in it and never cook it. Answers why it refused, so the caller can
   * say the right thing.
   */
  async convert(
    run: Executor,
    args: Scope & { id: string; version: number },
  ): Promise<"converted" | "closed" | "changed"> {
    const [row] = await run
      .update(cart)
      .set({ status: "converted", version: sql`${cart.version} + 1`, updatedAt: new Date() })
      .where(
        and(
          eq(cart.organizationId, args.organizationId),
          eq(cart.id, args.id),
          eq(cart.version, args.version),
          notInArray(cart.status, [...TERMINAL_CART_STATUSES]),
        ),
      )
      .returning({ id: cart.id });
    if (row !== undefined) return "converted";
    const [now] = await run
      .select({ status: cart.status })
      .from(cart)
      .where(and(eq(cart.organizationId, args.organizationId), eq(cart.id, args.id)))
      .limit(1);
    return now === undefined || TERMINAL_CART_STATUSES.some((status) => status === now.status)
      ? "closed"
      : "changed";
  },

  async remove(args: Scope & { id: string }) {
    const [row] = await db
      .delete(cart)
      .where(and(eq(cart.organizationId, args.organizationId), eq(cart.id, args.id)))
      .returning({ id: cart.id });
    return row ?? null;
  },

  /**
   * Close every basket still open at a place, because the party holding them has gone.
   *
   * `notInArray` rather than `eq(status, "active")`: a table can also be holding a basket
   * that staff allocated to it from the door, and clearing the table has to end that one
   * too. Only the two terminal statuses are left alone - re-closing a basket that already
   * became an order would rewrite history to say the party walked out.
   *
   * Idempotent, which is what makes it safe to retry: a second call finds nothing left to
   * close and answers zero rather than failing.
   */
  closeAtPlace(args: Scope & { placeId: string }) {
    return db
      .update(cart)
      .set({ status: "abandoned", version: sql`${cart.version} + 1`, updatedAt: new Date() })
      .where(
        and(
          eq(cart.organizationId, args.organizationId),
          eq(cart.placeId, args.placeId),
          notInArray(cart.status, [...TERMINAL_CART_STATUSES]),
        ),
      )
      .returning({ id: cart.id });
  },
};

/** An order's lines as they are written: money-carrying parents, combo children, modifiers. */
export type OrderLineRows = {
  readonly parents: ReadonlyArray<typeof orderItem.$inferInsert>;
  readonly children: ReadonlyArray<typeof orderItem.$inferInsert>;
  readonly modifiers: ReadonlyArray<typeof orderItemModifier.$inferInsert>;
};

/** Postgres 23505, whether the driver threw it directly or wrapped it as the cause. */
function isUniqueViolation(error: unknown): boolean {
  const code = (error as { code?: string; cause?: { code?: string } } | null) ?? null;
  return code?.code === "23505" || code?.cause?.code === "23505";
}

/** An order's lines, parents before children: a child line names its parent's id. */
async function writeLines(tx: Tx, lines: OrderLineRows): Promise<void> {
  if (lines.parents.length > 0) await tx.insert(orderItem).values([...lines.parents]);
  if (lines.children.length > 0) await tx.insert(orderItem).values([...lines.children]);
  if (lines.modifiers.length > 0) await tx.insert(orderItemModifier).values([...lines.modifiers]);
}

/**
 * Converts the basket an order was placed from, or throws - which rolls the order back with
 * it. "Closed" is the second of two phones pressing Order; "changed" is a dish added (or a
 * coupon set) after this order was priced, which would otherwise be closed into a basket
 * nobody cooks.
 */
async function spendBasket(tx: Tx, args: Scope & { id: string; version: number }): Promise<void> {
  const outcome = await cartService.convert(tx, args);
  if (outcome === "closed") {
    throw new ServiceError("CONFLICT", "This basket has already been ordered. Start a new one.");
  }
  if (outcome === "changed") {
    throw new ServiceError(
      "CONFLICT",
      "Somebody changed this basket while the order was being sent. Check it and order again.",
    );
  }
}

export const orderService = {
  async list(
    args: Scope & {
      limit: number;
      cursor: string | null;
      id?: string;
      branchId?: string;
      placeId?: string;
      customerId?: string;
      sessionId?: string;
      statuses?: readonly string[];
      from?: Date;
      to?: Date;
    },
  ) {
    const filters = [eq(order.organizationId, args.organizationId)];
    if (args.id !== undefined) filters.push(eq(order.id, args.id));
    if (args.branchId !== undefined) filters.push(eq(order.branchId, args.branchId));
    if (args.placeId !== undefined) filters.push(eq(order.placeId, args.placeId));
    if (args.customerId !== undefined) filters.push(eq(order.customerId, args.customerId));
    if (args.sessionId !== undefined) filters.push(eq(order.sessionId, args.sessionId));
    if (args.statuses !== undefined && args.statuses.length > 0) {
      filters.push(inArray(order.status, [...args.statuses]));
    }
    if (args.from !== undefined) filters.push(gte(order.createdAt, args.from));
    if (args.to !== undefined) filters.push(lte(order.createdAt, args.to));
    if (args.cursor !== null) filters.push(lt(order.createdAt, new Date(args.cursor)));

    const rows = await db
      .select()
      .from(order)
      .where(and(...filters))
      .orderBy(desc(order.createdAt))
      .limit(args.limit + 1);
    return paged(rows, args.limit);
  },

  async byId(args: Scope & { id: string }) {
    const [row] = await db
      .select()
      .from(order)
      .where(and(eq(order.organizationId, args.organizationId), eq(order.id, args.id)))
      .limit(1);
    return row ?? null;
  },

  /**
   * The order, read and row-locked until the transaction ends, so a status decided on it is
   * still true when it is written. Two staff accepting the same order queue here, and the
   * second one finds it already accepted instead of printing a second ticket.
   */
  async lockById(tx: Tx, args: Scope & { id: string }) {
    const [row] = await tx
      .select()
      .from(order)
      .where(and(eq(order.organizationId, args.organizationId), eq(order.id, args.id)))
      .for("update")
      .limit(1);
    return row ?? null;
  },

  /** Several orders in one query, for a page that names many - instead of one query each. */
  byIds(args: Scope & { ids: readonly string[] }) {
    if (args.ids.length === 0) return Promise.resolve([]);
    return db
      .select()
      .from(order)
      .where(and(eq(order.organizationId, args.organizationId), inArray(order.id, [...args.ids])));
  },

  /**
   * The next number for a branch: one more than the highest ever issued.
   *
   * It used to be the count of today's orders plus one, which restarted every midnight - but
   * the unique index is per branch for ever, so the first order of a new day collided with the
   * first order of the day before. Counting also hands out a number twice the moment an order
   * is removed. The highest number plus one cannot do either, and the number is still short
   * enough to call across a kitchen for the first thousand orders of a branch.
   */
  async nextOrderNumber(run: Executor, args: Scope & { branchId: string }) {
    const [row] = await run
      .select({ value: sql<number>`coalesce(max(cast(${order.orderNumber} as integer)), 0)` })
      .from(order)
      .where(
        and(
          eq(order.organizationId, args.organizationId),
          eq(order.branchId, args.branchId),
          sql`${order.orderNumber} ~ '^[0-9]+$'`,
        ),
      );
    return String(Number(row?.value ?? 0) + 1).padStart(4, "0");
  },

  /**
   * Places an order: the order, its lines, their modifiers and - when it came from a basket -
   * the basket marked converted, in one transaction. Before this they were four writes, and a
   * failure between them left an order with no lines (a ticket the kitchen cannot cook) or a
   * basket still open after its order was placed (the table orders it a second time).
   *
   * The whole transaction is retried when two orders at the same branch picked the same
   * number at the same moment. The unique index is what guarantees correctness; the retry
   * makes losing the race invisible to the diner instead of a failed order. A unique violation
   * aborts a Postgres transaction, so the retry is a fresh one rather than a step inside it.
   */
  async place(args: {
    values: Omit<typeof order.$inferInsert, "orderNumber">;
    lines: OrderLineRows;
    basket: { id: string; version: number } | null;
  }) {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await db.transaction(async (tx) => {
          const orderNumber = await orderService.nextOrderNumber(tx, {
            organizationId: args.values.organizationId,
            branchId: args.values.branchId,
          });
          const [row] = await tx
            .insert(order)
            .values({ ...args.values, orderNumber })
            .returning();
          if (row === undefined) throw new ServiceError("INTERNAL", "The order was not created.");
          await writeLines(tx, args.lines);
          if (args.basket !== null) {
            await spendBasket(tx, { organizationId: row.organizationId, ...args.basket });
          }
          return row;
        });
      } catch (error) {
        if (attempt >= 6 || !isUniqueViolation(error)) throw error;
      }
    }
  },

  async update(
    args: Scope & { id: string; patch: Partial<typeof order.$inferInsert> },
    run: Executor = db,
  ) {
    const [row] = await run
      .update(order)
      .set({ ...args.patch, updatedAt: new Date() })
      .where(and(eq(order.organizationId, args.organizationId), eq(order.id, args.id)))
      .returning();
    return row ?? null;
  },

  async linesFor(args: Scope & { orderIds: readonly string[] }) {
    if (args.orderIds.length === 0) return { lines: [], modifiers: [] };
    const lines = await db
      .select()
      .from(orderItem)
      .where(
        and(
          eq(orderItem.organizationId, args.organizationId),
          inArray(orderItem.orderId, [...args.orderIds]),
        ),
      )
      .orderBy(asc(orderItem.createdAt));
    const ids = lines.map((row) => row.id);
    const modifiers =
      ids.length === 0
        ? []
        : await db
            .select()
            .from(orderItemModifier)
            .where(
              and(
                eq(orderItemModifier.organizationId, args.organizationId),
                inArray(orderItemModifier.orderItemId, ids),
              ),
            );
    return { lines, modifiers };
  },
};

export const kitchenService = {
  async list(
    args: Scope & {
      limit: number;
      cursor: string | null;
      branchId: string;
      stationId?: string;
      statuses?: readonly string[];
    },
  ) {
    const filters = [
      eq(kitchenTicket.organizationId, args.organizationId),
      eq(kitchenTicket.branchId, args.branchId),
    ];
    if (args.stationId !== undefined) filters.push(eq(kitchenTicket.stationId, args.stationId));
    if (args.statuses !== undefined && args.statuses.length > 0) {
      filters.push(inArray(kitchenTicket.status, [...args.statuses]));
    }
    // Oldest first, like the cart queue above: the next page starts after the cursor.
    if (args.cursor !== null) filters.push(gt(kitchenTicket.createdAt, new Date(args.cursor)));

    const rows = await db
      .select()
      .from(kitchenTicket)
      .where(and(...filters))
      .orderBy(asc(kitchenTicket.createdAt))
      .limit(args.limit + 1);
    return paged(rows, args.limit);
  },

  async byId(args: Scope & { id: string }) {
    const [row] = await db
      .select()
      .from(kitchenTicket)
      .where(
        and(eq(kitchenTicket.organizationId, args.organizationId), eq(kitchenTicket.id, args.id)),
      )
      .limit(1);
    return row ?? null;
  },

  /**
   * The next ticket number for a branch on a business day, handed out atomically.
   *
   * One statement: the first ticket of the day inserts the row at 1, every later one bumps it,
   * and RETURNING gives each caller the value its own bump produced. Two orders accepted at the
   * same instant queue on the row for microseconds and come back with consecutive numbers -
   * counting today's tickets and adding one, which this replaced, gave them both the same.
   * Called inside the transaction that inserts the ticket, so a ticket that fails to insert
   * does not burn a number.
   */
  async nextTicketNumber(
    run: Executor,
    args: Scope & { branchId: string; businessDay: string },
  ): Promise<number> {
    const [row] = await run
      .insert(ticketCounter)
      .values({
        organizationId: args.organizationId,
        branchId: args.branchId,
        businessDay: args.businessDay,
        lastNumber: 1,
      })
      .onConflictDoUpdate({
        target: [ticketCounter.organizationId, ticketCounter.branchId, ticketCounter.businessDay],
        set: { lastNumber: sql`${ticketCounter.lastNumber} + 1`, updatedAt: new Date() },
      })
      .returning({ value: ticketCounter.lastNumber });
    if (row === undefined) throw new ServiceError("INTERNAL", "No ticket number was issued.");
    return row.value;
  },

  async create(values: typeof kitchenTicket.$inferInsert, run: Executor = db) {
    const [row] = await run.insert(kitchenTicket).values(values).returning();
    return row ?? null;
  },

  /**
   * Takes an order's tickets off the pass when the order is cancelled, in the same transaction
   * as the cancellation - the console promises the guest that the kitchen stops working on it.
   * Only tickets still being worked: a ready ticket's order cannot be cancelled, and a served
   * or already-cancelled one is history.
   */
  cancelOpenFor(run: Executor, args: Scope & { orderId: string }) {
    return run
      .update(kitchenTicket)
      .set({ status: "cancelled", updatedAt: new Date() })
      .where(
        and(
          eq(kitchenTicket.organizationId, args.organizationId),
          eq(kitchenTicket.orderId, args.orderId),
          inArray(kitchenTicket.status, ["pending", "accepted", "preparing"]),
        ),
      )
      .returning({ id: kitchenTicket.id });
  },

  async update(args: Scope & { id: string; patch: Partial<typeof kitchenTicket.$inferInsert> }) {
    const [row] = await db
      .update(kitchenTicket)
      .set({ ...args.patch, updatedAt: new Date() })
      .where(
        and(eq(kitchenTicket.organizationId, args.organizationId), eq(kitchenTicket.id, args.id)),
      )
      .returning();
    return row ?? null;
  },

  stationsFor(args: Scope & { branchId: string }) {
    return db
      .select()
      .from(kitchenStation)
      .where(
        and(
          eq(kitchenStation.organizationId, args.organizationId),
          eq(kitchenStation.branchId, args.branchId),
        ),
      );
  },
};

export const paymentService = {
  async list(
    args: Scope & { limit: number; cursor: string | null; orderId?: string; id?: string },
  ) {
    const filters = [eq(payment.organizationId, args.organizationId)];
    if (args.orderId !== undefined) filters.push(eq(payment.orderId, args.orderId));
    if (args.id !== undefined) filters.push(eq(payment.id, args.id));
    if (args.cursor !== null) filters.push(lt(payment.createdAt, new Date(args.cursor)));
    const rows = await db
      .select()
      .from(payment)
      .where(and(...filters))
      .orderBy(desc(payment.createdAt))
      .limit(args.limit + 1);
    return paged(rows, args.limit);
  },

  async byId(args: Scope & { id: string }) {
    const [row] = await db
      .select()
      .from(payment)
      .where(and(eq(payment.organizationId, args.organizationId), eq(payment.id, args.id)))
      .limit(1);
    return row ?? null;
  },

  /** The payment, row-locked until the transaction ends. Take the order's lock first. */
  async lockById(tx: Tx, args: Scope & { id: string }) {
    const [row] = await tx
      .select()
      .from(payment)
      .where(and(eq(payment.organizationId, args.organizationId), eq(payment.id, args.id)))
      .for("update")
      .limit(1);
    return row ?? null;
  },

  /**
   * How much of an order earlier payments already cover: every payment that was captured,
   * at the amount captured. A payment refunded since still counts - the refund gave money back
   * by decision, it did not make the bill due again.
   */
  async coveredFor(run: Executor, args: Scope & { orderId: string }): Promise<number> {
    const [row] = await run
      .select({ value: sql<string>`coalesce(sum(${payment.amountPaise}), 0)` })
      .from(payment)
      .where(
        and(
          eq(payment.organizationId, args.organizationId),
          eq(payment.orderId, args.orderId),
          inArray(payment.status, ["captured", "refunded"]),
        ),
      );
    return Number(row?.value ?? 0);
  },

  /**
   * Looked up by what the provider calls it, because that is all a webhook carries. The org
   * still scopes the query: a webhook naming another tenant's payment finds nothing here.
   */
  async byProviderPaymentId(args: Scope & { provider: string; providerPaymentId: string }) {
    const [row] = await db
      .select()
      .from(payment)
      .where(
        and(
          eq(payment.organizationId, args.organizationId),
          eq(payment.provider, args.provider),
          eq(payment.providerPaymentId, args.providerPaymentId),
        ),
      )
      .limit(1);
    return row ?? null;
  },

  async byProviderOrderId(args: Scope & { provider: string; providerOrderId: string }) {
    const [row] = await db
      .select()
      .from(payment)
      .where(
        and(
          eq(payment.organizationId, args.organizationId),
          eq(payment.provider, args.provider),
          eq(payment.providerOrderId, args.providerOrderId),
        ),
      )
      .limit(1);
    return row ?? null;
  },

  async create(values: typeof payment.$inferInsert, run: Executor = db) {
    const [row] = await run.insert(payment).values(values).returning();
    return row ?? null;
  },

  async update(
    args: Scope & { id: string; patch: Partial<typeof payment.$inferInsert> },
    run: Executor = db,
  ) {
    const [row] = await run
      .update(payment)
      .set({ ...args.patch, updatedAt: new Date() })
      .where(and(eq(payment.organizationId, args.organizationId), eq(payment.id, args.id)))
      .returning();
    return row ?? null;
  },

  /**
   * Step one of a refund: hold the money before the provider is asked for it.
   *
   * The payment row is locked while what it can still give back is worked out - its amount,
   * less `refunded_paise`, less every refund still `pending` against it - and, if the amount
   * fits, a `pending` refund row is written: that row IS the hold. Two refunds asked for at the
   * same moment queue on the lock, and the second sees the first one's hold, so they can no
   * longer both pass the check and both be sent to the provider. The transaction ends here;
   * the provider is called after it, never inside it.
   *
   * `refunded_paise` is not touched until the provider has said yes (`finishRefund`), so the
   * refunded figure everything else reads - the payment on the wire, the crm's take-back of
   * points, the order's refund state - never includes money that might not go back.
   */
  reserveRefund(
    args: Scope & { paymentId: string; amountPaise: number; reason: string },
  ): Promise<
    | { kind: "held"; refundId: string; payment: PaymentRow }
    | { kind: "refused"; payment: PaymentRow; refundablePaise: number }
    | { kind: "missing" }
  > {
    return db.transaction(async (tx) => {
      const locked = await paymentService.lockById(tx, {
        organizationId: args.organizationId,
        id: args.paymentId,
      });
      if (locked === null) return { kind: "missing" as const };
      const [held] = await tx
        .select({ value: sql<string>`coalesce(sum(${refund.amountPaise}), 0)` })
        .from(refund)
        .where(
          and(
            eq(refund.organizationId, args.organizationId),
            eq(refund.paymentId, locked.id),
            eq(refund.status, "pending"),
          ),
        );
      const refundablePaise =
        locked.status === "captured"
          ? refundable({ ...locked, heldPaise: Number(held?.value ?? 0) })
          : 0;
      if (args.amountPaise > refundablePaise) {
        return { kind: "refused" as const, payment: locked, refundablePaise };
      }
      const refundId = crypto.randomUUID();
      await tx.insert(refund).values({
        id: refundId,
        organizationId: args.organizationId,
        paymentId: locked.id,
        orderId: locked.orderId,
        amountPaise: args.amountPaise,
        reason: args.reason,
        status: "pending",
        providerRefundId: null,
      });
      return { kind: "held" as const, refundId, payment: locked };
    });
  },

  /**
   * Step three, once the provider has refunded: the hold becomes a refund, in one transaction
   * - the refund row `processed`, the payment's refunded total and status, and the order's
   * payment status judged across ALL its payments (`orderRefundState`), so one of two split
   * payments refunded is a part refund of the order, not a whole one. The order row is locked
   * first, as every flow here does. Answers null when the hold is no longer pending - it was
   * already finished or released - and changes nothing then.
   */
  finishRefund(
    args: Scope & { refundId: string; orderId: string; providerRefundId: string | null },
  ): Promise<PaymentRow | null> {
    return db.transaction(async (tx) => {
      await orderService.lockById(tx, { organizationId: args.organizationId, id: args.orderId });
      const [done] = await tx
        .update(refund)
        .set({
          status: "processed",
          providerRefundId: args.providerRefundId,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(refund.organizationId, args.organizationId),
            eq(refund.id, args.refundId),
            eq(refund.status, "pending"),
          ),
        )
        .returning();
      if (done === undefined) return null;

      const [bumped] = await tx
        .update(payment)
        .set({
          refundedPaise: sql`${payment.refundedPaise} + ${done.amountPaise}`,
          updatedAt: new Date(),
        })
        .where(and(eq(payment.organizationId, args.organizationId), eq(payment.id, done.paymentId)))
        .returning();
      if (bumped === undefined) return null;
      const updated = await paymentService.update(
        {
          organizationId: args.organizationId,
          id: bumped.id,
          patch: { status: paymentStateAfterRefund(bumped) },
        },
        tx,
      );

      const paidWith = await tx
        .select({
          status: payment.status,
          amountPaise: payment.amountPaise,
          refundedPaise: payment.refundedPaise,
        })
        .from(payment)
        .where(
          and(eq(payment.organizationId, args.organizationId), eq(payment.orderId, bumped.orderId)),
        );
      const state = orderRefundState(paidWith);
      if (state !== null) {
        await orderService.update(
          {
            organizationId: args.organizationId,
            id: bumped.orderId,
            patch: { paymentStatus: state },
          },
          tx,
        );
      }
      return updated ?? bumped;
    });
  },

  /**
   * The other way out of a hold: the provider said no, so the money is free to refund again.
   * Conditional on the hold still being pending, so a release can never undo a refund that
   * was finished. `failed` rather than deleted, so the attempt stays on record.
   */
  async releaseRefund(args: Scope & { refundId: string }): Promise<boolean> {
    const [row] = await db
      .update(refund)
      .set({ status: "failed", updatedAt: new Date() })
      .where(
        and(
          eq(refund.organizationId, args.organizationId),
          eq(refund.id, args.refundId),
          eq(refund.status, "pending"),
        ),
      )
      .returning({ id: refund.id });
    return row !== undefined;
  },
};
