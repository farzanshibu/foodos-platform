/**
 * SOT: crm-service, customer-queries, review-queries, promotion-queries, loyalty-ledger,
 *      order-visit-ledger, refund-reversal-ledger
 * WHAT   The only code that reads or writes the crm service's tables.
 * WHY    Handlers hold rules, this holds storage. Every signature takes organizationId.
 * HOW    Every phone written or looked up here goes through `phoneKey` first, so no caller can
 *        store a second spelling of a number a diner already holds. Writes that must land
 *        together - a visit and its points, a redemption and the balance it was checked
 *        against, a review and the count it bumps - are one transaction each, and none of
 *        them is ever held open across a call on the bus.
 * WHERE  services/crm/src/*.handlers.ts, services/crm/src/order-consumer.ts
 */
import "server-only";

import {
  and,
  asc,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNull,
  lt,
  or,
  type SQL,
  sql,
  sum,
} from "drizzle-orm";

import { containsPattern, phoneKey, phoneSearch } from "./crm-rules";
import { db } from "./db";
import {
  coupon,
  customer,
  favorite,
  loyaltyProgramme,
  loyaltyTransaction,
  type OrderVisitRow,
  orderVisit,
  promotion,
  review,
} from "./schema";
import { fullReversal, type RefundStep, refundStep } from "./visit-rules";

type Scope = { organizationId: string };

/** The handle a transaction callback is given, derived rather than restated. */
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Postgres 23505, whether the driver threw it directly or wrapped it as the cause. */
export function isUniqueViolation(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  if ("code" in error && error.code === "23505") return true;
  return "cause" in error && isUniqueViolation(error.cause);
}

function paged<T extends { createdAt: Date }>(rows: readonly T[], limit: number) {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : [...rows];
  return { items, nextCursor: hasMore ? (items.at(-1)?.createdAt.toISOString() ?? null) : null };
}

export const customerService = {
  async list(
    args: Scope & {
      limit: number;
      cursor: string | null;
      id?: string;
      search?: string;
      sort: "recent" | "spend" | "orders" | "name";
    },
  ) {
    const filters = [eq(customer.organizationId, args.organizationId)];
    if (args.id !== undefined) filters.push(eq(customer.id, args.id));
    if (args.search !== undefined) {
      const term = containsPattern(args.search);
      const phone = phoneSearch(args.search);
      const clauses: SQL[] = [
        ilike(customer.name, term),
        ilike(customer.phone, term),
        ilike(customer.email, term),
      ];
      /** Stored phones are normalised; a typed one is matched by its digits and its whole. */
      if (phone !== null) clauses.push(ilike(customer.phone, containsPattern(phone.digits)));
      if (phone?.exact != null) clauses.push(eq(customer.phone, phone.exact));
      const match = or(...clauses);
      if (match !== undefined) filters.push(match);
    }
    if (args.cursor !== null) filters.push(lt(customer.createdAt, new Date(args.cursor)));

    const order =
      args.sort === "spend"
        ? desc(customer.totalSpendPaise)
        : args.sort === "orders"
          ? desc(customer.totalOrders)
          : args.sort === "name"
            ? asc(customer.name)
            : desc(customer.createdAt);

    const rows = await db
      .select()
      .from(customer)
      .where(and(...filters))
      .orderBy(order)
      .limit(args.limit + 1);
    return paged(rows, args.limit);
  },

  async byId(args: Scope & { id: string }) {
    const [row] = await db
      .select()
      .from(customer)
      .where(and(eq(customer.organizationId, args.organizationId), eq(customer.id, args.id)))
      .limit(1);
    return row ?? null;
  },

  /** Matched on the normalised phone, however the caller spelled it. */
  async byPhone(args: Scope & { phone: string }) {
    const phone = phoneKey(args.phone);
    if (phone === null) return null;
    const [row] = await db
      .select()
      .from(customer)
      .where(and(eq(customer.organizationId, args.organizationId), eq(customer.phone, phone)))
      .limit(1);
    return row ?? null;
  },

  /**
   * Null when somebody else already holds this phone - a twin request won the race between
   * the caller's lookup and this insert, and the unique index refused the second row.
   */
  async create(values: typeof customer.$inferInsert) {
    const [row] = await db
      .insert(customer)
      .values({ ...values, phone: phoneKey(values.phone) })
      .onConflictDoNothing({ target: [customer.organizationId, customer.phone] })
      .returning();
    return row ?? null;
  },

  /**
   * The diner holding this phone, created from what the order said when nobody does yet.
   * Two orders from one new number can arrive together; the unique index on (org, phone)
   * lets exactly one insert win and the other reads the winner back. Null when the phone
   * holds no number at all - there is nobody to find.
   */
  async findOrCreateByPhone(args: Scope & { phone: string; name: string | null }) {
    const phone = phoneKey(args.phone);
    if (phone === null) return null;
    const existing = await customerService.byPhone({ organizationId: args.organizationId, phone });
    if (existing !== null) return existing;
    await db
      .insert(customer)
      .values({
        id: crypto.randomUUID(),
        organizationId: args.organizationId,
        phone,
        name: args.name,
      })
      .onConflictDoNothing({ target: [customer.organizationId, customer.phone] });
    return customerService.byPhone({ organizationId: args.organizationId, phone });
  },

  /** A phone in the patch is normalised; a clash with another diner's throws a 23505. */
  async update(args: Scope & { id: string; patch: Partial<typeof customer.$inferInsert> }) {
    const patch =
      args.patch.phone === undefined
        ? args.patch
        : { ...args.patch, phone: phoneKey(args.patch.phone) };
    const [row] = await db
      .update(customer)
      .set({ ...patch, updatedAt: new Date() })
      .where(and(eq(customer.organizationId, args.organizationId), eq(customer.id, args.id)))
      .returning();
    return row ?? null;
  },

  async remove(args: Scope & { id: string }) {
    const [row] = await db
      .delete(customer)
      .where(and(eq(customer.organizationId, args.organizationId), eq(customer.id, args.id)))
      .returning({ id: customer.id });
    return row ?? null;
  },
};

export const reviewService = {
  async list(
    args: Scope & {
      limit: number;
      cursor: string | null;
      id?: string;
      restaurantId?: string;
      branchId?: string;
      status?: string;
      minOverall?: number;
    },
  ) {
    const filters = [eq(review.organizationId, args.organizationId)];
    if (args.id !== undefined) filters.push(eq(review.id, args.id));
    if (args.restaurantId !== undefined) filters.push(eq(review.restaurantId, args.restaurantId));
    if (args.branchId !== undefined) filters.push(eq(review.branchId, args.branchId));
    if (args.status !== undefined) filters.push(eq(review.status, args.status));
    if (args.minOverall !== undefined) {
      filters.push(gte(review.overall, String(args.minOverall)));
    }
    if (args.cursor !== null) filters.push(lt(review.createdAt, new Date(args.cursor)));
    const rows = await db
      .select()
      .from(review)
      .where(and(...filters))
      .orderBy(desc(review.createdAt))
      .limit(args.limit + 1);
    return paged(rows, args.limit);
  },

  async byId(args: Scope & { id: string }) {
    const [row] = await db
      .select()
      .from(review)
      .where(and(eq(review.organizationId, args.organizationId), eq(review.id, args.id)))
      .limit(1);
    return row ?? null;
  },

  async byOrder(args: Scope & { orderId: string }) {
    const [row] = await db
      .select()
      .from(review)
      .where(and(eq(review.organizationId, args.organizationId), eq(review.orderId, args.orderId)))
      .limit(1);
    return row ?? null;
  },

  /**
   * The review and the diner's review count, together. Apart, a failure between the two left
   * a review the count never heard of - and the count is what a profile shows.
   */
  create(values: typeof review.$inferInsert) {
    return db.transaction(async (tx) => {
      const [row] = await tx.insert(review).values(values).returning();
      if (row === undefined) return null;
      if (row.customerId !== null) {
        await tx
          .update(customer)
          .set({ reviewCount: sql`${customer.reviewCount} + 1`, updatedAt: new Date() })
          .where(
            and(eq(customer.organizationId, row.organizationId), eq(customer.id, row.customerId)),
          );
      }
      return row;
    });
  },

  async update(args: Scope & { id: string; patch: Partial<typeof review.$inferInsert> }) {
    const [row] = await db
      .update(review)
      .set({ ...args.patch, updatedAt: new Date() })
      .where(and(eq(review.organizationId, args.organizationId), eq(review.id, args.id)))
      .returning();
    return row ?? null;
  },

  async remove(args: Scope & { id: string }) {
    const [row] = await db
      .delete(review)
      .where(and(eq(review.organizationId, args.organizationId), eq(review.id, args.id)))
      .returning({ id: review.id });
    return row ?? null;
  },
};

export const favoriteService = {
  async list(
    args: Scope & { limit: number; cursor: string | null; kind?: string; owner: string | null },
  ) {
    const filters = [eq(favorite.organizationId, args.organizationId)];
    if (args.kind !== undefined) filters.push(eq(favorite.kind, args.kind));
    if (args.owner !== null) filters.push(eq(favorite.sessionId, args.owner));
    if (args.cursor !== null) filters.push(lt(favorite.createdAt, new Date(args.cursor)));
    const rows = await db
      .select()
      .from(favorite)
      .where(and(...filters))
      .orderBy(desc(favorite.createdAt))
      .limit(args.limit + 1);
    return paged(rows, args.limit);
  },

  /** The favourite this owner already holds for this target, if any. A null owner is staff. */
  async find(args: Scope & { owner: string | null; kind: string; targetId: string }) {
    const [row] = await db
      .select()
      .from(favorite)
      .where(
        and(
          eq(favorite.organizationId, args.organizationId),
          args.owner === null ? isNull(favorite.sessionId) : eq(favorite.sessionId, args.owner),
          eq(favorite.kind, args.kind),
          eq(favorite.targetId, args.targetId),
        ),
      )
      .limit(1);
    return row ?? null;
  },

  /**
   * Null when the same owner already saved the same target - the unique index refused the
   * second row, and the caller reads the first one back instead.
   */
  async create(values: typeof favorite.$inferInsert) {
    const [row] = await db
      .insert(favorite)
      .values(values)
      .onConflictDoNothing({
        target: [favorite.organizationId, favorite.sessionId, favorite.kind, favorite.targetId],
      })
      .returning();
    return row ?? null;
  },

  /** Scoped to the owner when there is one, so a guest's delete can only reach their own. */
  async remove(args: Scope & { id: string; owner: string | null }) {
    const [row] = await db
      .delete(favorite)
      .where(
        and(
          eq(favorite.organizationId, args.organizationId),
          eq(favorite.id, args.id),
          args.owner === null ? undefined : eq(favorite.sessionId, args.owner),
        ),
      )
      .returning({ id: favorite.id });
    return row ?? null;
  },
};

export const promotionService = {
  async list(
    args: Scope & {
      limit: number;
      cursor: string | null;
      id?: string;
      restaurantId?: string;
      activeOnly: boolean;
    },
  ) {
    const filters = [eq(promotion.organizationId, args.organizationId)];
    if (args.id !== undefined) filters.push(eq(promotion.id, args.id));
    if (args.restaurantId !== undefined) {
      filters.push(eq(promotion.restaurantId, args.restaurantId));
    }
    if (args.activeOnly) filters.push(eq(promotion.isActive, true));
    if (args.cursor !== null) filters.push(lt(promotion.createdAt, new Date(args.cursor)));
    const rows = await db
      .select()
      .from(promotion)
      .where(and(...filters))
      .orderBy(desc(promotion.createdAt))
      .limit(args.limit + 1);
    return paged(rows, args.limit);
  },

  async byId(args: Scope & { id: string }) {
    const [row] = await db
      .select()
      .from(promotion)
      .where(and(eq(promotion.organizationId, args.organizationId), eq(promotion.id, args.id)))
      .limit(1);
    return row ?? null;
  },

  async create(values: typeof promotion.$inferInsert) {
    const [row] = await db.insert(promotion).values(values).returning();
    return row ?? null;
  },

  async update(args: Scope & { id: string; patch: Partial<typeof promotion.$inferInsert> }) {
    const [row] = await db
      .update(promotion)
      .set({ ...args.patch, updatedAt: new Date() })
      .where(and(eq(promotion.organizationId, args.organizationId), eq(promotion.id, args.id)))
      .returning();
    return row ?? null;
  },

  async remove(args: Scope & { id: string }) {
    const [row] = await db
      .delete(promotion)
      .where(and(eq(promotion.organizationId, args.organizationId), eq(promotion.id, args.id)))
      .returning({ id: promotion.id });
    return row ?? null;
  },
};

export const couponService = {
  async list(
    args: Scope & {
      limit: number;
      cursor: string | null;
      id?: string;
      code?: string;
      promotionId?: string;
      activeOnly: boolean;
    },
  ) {
    const filters = [eq(coupon.organizationId, args.organizationId)];
    if (args.id !== undefined) filters.push(eq(coupon.id, args.id));
    if (args.code !== undefined) filters.push(eq(coupon.code, args.code.toUpperCase()));
    if (args.promotionId !== undefined) filters.push(eq(coupon.promotionId, args.promotionId));
    if (args.activeOnly) filters.push(eq(coupon.isActive, true));
    if (args.cursor !== null) filters.push(lt(coupon.createdAt, new Date(args.cursor)));
    const rows = await db
      .select()
      .from(coupon)
      .where(and(...filters))
      .orderBy(desc(coupon.createdAt))
      .limit(args.limit + 1);
    return paged(rows, args.limit);
  },

  async byId(args: Scope & { id: string }) {
    const [row] = await db
      .select()
      .from(coupon)
      .where(and(eq(coupon.organizationId, args.organizationId), eq(coupon.id, args.id)))
      .limit(1);
    return row ?? null;
  },

  async create(values: typeof coupon.$inferInsert) {
    const [row] = await db.insert(coupon).values(values).returning();
    return row ?? null;
  },

  async update(args: Scope & { id: string; patch: Partial<typeof coupon.$inferInsert> }) {
    const [row] = await db
      .update(coupon)
      .set({ ...args.patch, updatedAt: new Date() })
      .where(and(eq(coupon.organizationId, args.organizationId), eq(coupon.id, args.id)))
      .returning();
    return row ?? null;
  },

  async remove(args: Scope & { id: string }) {
    const [row] = await db
      .delete(coupon)
      .where(and(eq(coupon.organizationId, args.organizationId), eq(coupon.id, args.id)))
      .returning({ id: coupon.id });
    return row ?? null;
  },

  promotionsFor(args: Scope & { ids: readonly string[] }) {
    if (args.ids.length === 0) return Promise.resolve([]);
    return db
      .select()
      .from(promotion)
      .where(
        and(
          eq(promotion.organizationId, args.organizationId),
          inArray(promotion.id, [...args.ids]),
        ),
      );
  },
};

export const loyaltyService = {
  async programme(args: Scope) {
    const [row] = await db
      .select()
      .from(loyaltyProgramme)
      .where(eq(loyaltyProgramme.organizationId, args.organizationId))
      .limit(1);
    return row ?? null;
  },

  async createProgramme(values: typeof loyaltyProgramme.$inferInsert) {
    const [row] = await db.insert(loyaltyProgramme).values(values).returning();
    return row ?? null;
  },

  async updateProgramme(
    args: Scope & { id: string; patch: Partial<typeof loyaltyProgramme.$inferInsert> },
  ) {
    const [row] = await db
      .update(loyaltyProgramme)
      .set({ ...args.patch, updatedAt: new Date() })
      .where(
        and(
          eq(loyaltyProgramme.organizationId, args.organizationId),
          eq(loyaltyProgramme.id, args.id),
        ),
      )
      .returning();
    return row ?? null;
  },

  /** The balance is the ledger's sum. There is no column anybody could set to a wrong number. */
  async balance(args: Scope & { customerId: string }) {
    const [row] = await db
      .select({ total: sum(loyaltyTransaction.points) })
      .from(loyaltyTransaction)
      .where(
        and(
          eq(loyaltyTransaction.organizationId, args.organizationId),
          eq(loyaltyTransaction.customerId, args.customerId),
        ),
      );
    return Number(row?.total ?? 0);
  },

  /** `balance` for a page of customers, as one grouped sum instead of one query each. */
  async balances(args: Scope & { customerIds: readonly string[] }) {
    if (args.customerIds.length === 0) return new Map<string, number>();
    const rows = await db
      .select({ customerId: loyaltyTransaction.customerId, total: sum(loyaltyTransaction.points) })
      .from(loyaltyTransaction)
      .where(
        and(
          eq(loyaltyTransaction.organizationId, args.organizationId),
          inArray(loyaltyTransaction.customerId, [...args.customerIds]),
        ),
      )
      .groupBy(loyaltyTransaction.customerId);
    return new Map(rows.map((row) => [row.customerId, Number(row.total ?? 0)]));
  },

  transactions(args: Scope & { customerId: string; limit: number }) {
    return db
      .select()
      .from(loyaltyTransaction)
      .where(
        and(
          eq(loyaltyTransaction.organizationId, args.organizationId),
          eq(loyaltyTransaction.customerId, args.customerId),
        ),
      )
      .orderBy(desc(loyaltyTransaction.createdAt))
      .limit(args.limit);
  },

  /**
   * Post one ledger entry, refusing a debit the balance cannot cover.
   *
   * The check and the entry were two steps, so two redemptions at once both read the same
   * balance, both passed, and took the diner below zero. Now the diner's row is locked first
   * and the balance is summed under that lock, so the second waits for the first and is
   * checked against what the first left behind. `missing` when there is no such diner.
   */
  postChecked(
    values: typeof loyaltyTransaction.$inferInsert,
  ): Promise<{ kind: "posted" } | { kind: "missing" } | { kind: "short"; balance: number }> {
    return db.transaction(async (tx) => {
      const [diner] = await tx
        .select({ id: customer.id })
        .from(customer)
        .where(
          and(
            eq(customer.organizationId, values.organizationId),
            eq(customer.id, values.customerId),
          ),
        )
        .for("update");
      if (diner === undefined) return { kind: "missing" };

      const [held] = await tx
        .select({ total: sum(loyaltyTransaction.points) })
        .from(loyaltyTransaction)
        .where(
          and(
            eq(loyaltyTransaction.organizationId, values.organizationId),
            eq(loyaltyTransaction.customerId, values.customerId),
          ),
        );
      const balance = Number(held?.total ?? 0);
      if (values.points < 0 && balance + values.points < 0) return { kind: "short", balance };

      await tx.insert(loyaltyTransaction).values(values);
      return { kind: "posted" };
    });
  },
};

/**
 * The visit this order counted, locked for the rest of the transaction - or undefined when the
 * order was never counted. Every write to a visit goes through this lock, so a refund and a
 * cancellation of the same order arriving together are applied one after the other.
 */
async function lockVisit(tx: Tx, args: Scope & { orderId: string }) {
  const [visit] = await tx
    .select()
    .from(orderVisit)
    .where(
      and(eq(orderVisit.organizationId, args.organizationId), eq(orderVisit.orderId, args.orderId)),
    )
    .for("update");
  return visit;
}

/**
 * Take spend, and optionally the visit itself, off a diner's totals, and post the points
 * coming back as one negative `adjust`. A deleted diner took their ledger with them, so there
 * are no points left to take back and nothing is posted.
 */
async function takeFromDiner(
  tx: Tx,
  args: Scope & {
    customerId: string;
    orderId: string;
    spendPaise: number;
    points: number;
    endsVisit: boolean;
    description: string;
  },
) {
  const [diner] = await tx
    .update(customer)
    .set({
      ...(args.endsVisit ? { totalOrders: sql`greatest(${customer.totalOrders} - 1, 0)` } : {}),
      totalSpendPaise: sql`greatest(${customer.totalSpendPaise} - ${args.spendPaise}, 0)`,
      updatedAt: new Date(),
    })
    .where(and(eq(customer.organizationId, args.organizationId), eq(customer.id, args.customerId)))
    .returning({ id: customer.id });

  if (diner !== undefined && args.points > 0) {
    await tx.insert(loyaltyTransaction).values({
      id: crypto.randomUUID(),
      organizationId: args.organizationId,
      customerId: args.customerId,
      type: "adjust",
      points: -args.points,
      orderId: args.orderId,
      description: args.description,
      expiresAt: null,
    });
  }
}

/** The whole of what is left on a visit, taken back and the visit closed. */
async function reverseLocked(tx: Tx, visit: OrderVisitRow, description: string) {
  const owed = fullReversal(visit);
  await tx
    .update(orderVisit)
    .set({
      reversedAt: new Date(),
      reversedPoints: visit.earnedPoints,
      reversedSpendPaise: visit.spendPaise,
    })
    .where(eq(orderVisit.id, visit.id));
  await takeFromDiner(tx, {
    organizationId: visit.organizationId,
    customerId: visit.customerId,
    orderId: visit.orderId,
    spendPaise: owed.spendPaise,
    points: owed.points,
    endsVisit: true,
    description,
  });
}

/**
 * The order consumer's ledger. Every write is one transaction, keyed on the order id, which is
 * what makes the consumer safe to run twice: the insert, or the locked check that follows it,
 * either finds something to do and everything after it happens with it, or finds nothing and
 * nothing does. No transaction here is ever held open across a call on the bus - the order and
 * its payments are read before one is opened.
 */
export const visitService = {
  /**
   * Count one completed order towards a diner: one more order, its spend, the visit date, and
   * the points it earned. Returns false when this order was already counted (or counted and
   * reversed), in which case nothing was written.
   */
  record(
    args: Scope & {
      orderId: string;
      customerId: string;
      spendPaise: number;
      visitedAt: Date;
      earn: { points: number; description: string; expiresAt: Date | null };
    },
  ): Promise<boolean> {
    return db.transaction(async (tx) => {
      const [counted] = await tx
        .insert(orderVisit)
        .values({
          id: crypto.randomUUID(),
          organizationId: args.organizationId,
          orderId: args.orderId,
          customerId: args.customerId,
          spendPaise: args.spendPaise,
          earnedPoints: args.earn.points,
          visitedAt: args.visitedAt,
        })
        .onConflictDoNothing({ target: [orderVisit.organizationId, orderVisit.orderId] })
        .returning({ id: orderVisit.id });
      if (counted === undefined) return false;

      const [diner] = await tx
        .update(customer)
        .set({
          totalOrders: sql`${customer.totalOrders} + 1`,
          totalSpendPaise: sql`${customer.totalSpendPaise} + ${args.spendPaise}`,
          /**
           * Greatest, so an older order counted late never moves the last visit backwards.
           * Sent as UTC text and cast, because the column is a zoneless timestamp drizzle
           * writes in UTC, and a bare Date parameter would be rendered in the host's zone.
           */
          lastVisitAt: sql`greatest(${customer.lastVisitAt}, ${args.visitedAt.toISOString()}::timestamp)`,
          updatedAt: new Date(),
        })
        .where(
          and(eq(customer.organizationId, args.organizationId), eq(customer.id, args.customerId)),
        )
        .returning({ id: customer.id });

      /** No diner (deleted a moment ago): the visit is still recorded, so it is never retried. */
      if (diner !== undefined && args.earn.points > 0) {
        await tx.insert(loyaltyTransaction).values({
          id: crypto.randomUUID(),
          organizationId: args.organizationId,
          customerId: args.customerId,
          type: "earn",
          points: args.earn.points,
          orderId: args.orderId,
          description: args.earn.description,
          expiresAt: args.earn.expiresAt,
        });
      }
      return true;
    });
  },

  /**
   * Take back everything `record` added for this order that a part refund has not already, once.
   * The visit row is locked and only the first caller finds `reversed_at` empty, so a
   * redelivered refund or cancellation reverses nothing a second time. Returns false when
   * there was nothing to reverse - the order was never counted, or already has been reversed.
   */
  reverse(args: Scope & { orderId: string; description: string }): Promise<boolean> {
    return db.transaction(async (tx) => {
      const visit = await lockVisit(tx, args);
      if (visit === undefined || visit.reversedAt !== null) return false;
      await reverseLocked(tx, visit, args.description);
      return true;
    });
  },

  /**
   * Bring a counted visit in line with the order's refunded total - see `refundStep`. A part
   * refund takes its share of points and spend and keeps the visit; a refunded total that
   * reaches the bill reverses the visit outright. Applied under the visit's lock and measured
   * against what was already taken, so the answer is the same however often it runs.
   */
  takeBackRefunds(
    args: Scope & {
      orderId: string;
      refundedPaise: number;
      chargedPaise: number;
      description: string;
    },
  ): Promise<RefundStep["kind"]> {
    return db.transaction(async (tx) => {
      const visit = await lockVisit(tx, args);
      if (visit === undefined) return "none";
      const step = refundStep(visit, args);
      if (step.kind === "none") return "none";
      if (step.kind === "full") {
        await reverseLocked(tx, visit, args.description);
        return "full";
      }

      await tx
        .update(orderVisit)
        .set({
          refundedPaise: step.refundedPaise,
          reversedPoints: visit.reversedPoints + step.points,
          reversedSpendPaise: visit.reversedSpendPaise + step.spendPaise,
        })
        .where(eq(orderVisit.id, visit.id));
      await takeFromDiner(tx, {
        organizationId: visit.organizationId,
        customerId: visit.customerId,
        orderId: visit.orderId,
        spendPaise: step.spendPaise,
        points: step.points,
        endsVisit: false,
        description: args.description,
      });
      return "partial";
    });
  },
};
