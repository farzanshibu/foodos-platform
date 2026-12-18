/**
 * SOT: order-handlers, order-create, order-status-transitions, order-pricing-call,
 *      order-tip-total, order-serve-timing, order-move, kitchen-ticket-numbering
 * WHAT   Business rules for placing an order, moving it to another place, and moving it
 *        through its life.
 * WHY    The rule that matters most is what is NOT here: no price is calculated in this file
 *        and none is read from the caller. The catalogue prices the lines, over the bus, and
 *        this service stores what it was told. A price a caller can send is a price a caller
 *        can choose. The one figure added afterwards is the tip, and the caller only picks a
 *        percentage of it - order-rules.ts turns that into paise against the priced cart.
 * HOW    Every status change goes through assertTransition, so an illegal move is a conflict
 *        the caller is told about rather than a corrupt order nobody notices. A guest's order
 *        must be for the place their QR session or a staff allocation puts them at, and one
 *        held for the interval is checked against the floor service's own word that its
 *        place is a seat - both before anything is priced, and the seat rule again whenever
 *        staff move the order. The place's label and kind are snapshotted together, on create
 *        and on every move, so a staff screen can say "Seat J12" rather than "Table J12".
 * HOW    Every remote read (floor, catalogue, pricing) happens first; the local writes then go
 *        in as one transaction - order, lines and basket together; status, ticket and its
 *        number together - and the order row is locked while its status is decided.
 * WHERE  services/catalog/src/quote.handlers.ts, services/orders/src/constants.ts,
 *        services/orders/src/order-rules.ts, services/orders/src/ticket-rules.ts
 */
import "server-only";

import { type InputOf, ServiceError } from "@foodos/contracts";
import { handlerFor, type ServiceContext, serviceCall } from "@foodos/core";
import { env } from "@foodos/env";
import { openCart, seatOf } from "./cart.handlers";
import {
  ACTIVE_ORDER_STATUSES,
  assertTransition,
  CANCELLED_ORDER_STATUSES,
  NEW_ORDER_STATUSES,
  ORDER_TRANSITIONS,
  type OrderStatus,
} from "./constants";
import { asOrderStatus, toOrderDto, toTicketLines } from "./order.mapper";
import {
  cartService,
  inTransaction,
  kitchenService,
  type OrderLineRows,
  orderService,
} from "./order.service";
import {
  assertMoveKeepsTiming,
  basketVouchesFor,
  orderTotals,
  type PlaceKind,
  serveTimingFor,
  storedPhone,
  wrongPlace,
} from "./order-rules";
import type { CartRow, orderItem, orderItemModifier } from "./schema";
import { readEntries } from "./table-party";
import { businessDayOf, DEFAULT_BRANCH_TIME_ZONE, knownTimeZone } from "./ticket-rules";

type PricedCart = Awaited<ReturnType<typeof priceLines>>;
type ManageInput = InputOf<"order", "manage">;

const set = <T>(value: T | undefined, key: string): Record<string, T> =>
  value === undefined ? {} : { [key]: value };

/**
 * The pricing call. `serviceCall` inherits the org, the user, the role and the deadline from
 * the request that got us here, so an order placed by a guest can only ever price against
 * that guest's own restaurant - and this service still never imports the catalogue or reads
 * one of its tables.
 */
function priceLines(ctx: ServiceContext, input: InputOf<"quote", "read">) {
  return serviceCall({
    ctx,
    resource: "quote",
    operation: "read",
    input,
    secret: env.envelopeSecret(),
  });
}

function readBranch(ctx: ServiceContext, branchId: string) {
  return serviceCall({
    ctx,
    resource: "branch",
    operation: "read",
    input: { id: branchId, limit: 1, cursor: null },
    secret: env.envelopeSecret(),
  });
}

/**
 * Which restaurant a branch belongs to. Asked of the catalogue rather than taken from the
 * caller, because an order that names its own restaurant is an order that can be filed under
 * somebody else's. The branch is required: without it there is no restaurant to file under
 * and no menu the lines could have come from.
 */
async function restaurantOf(ctx: ServiceContext, branchId: string): Promise<string> {
  const found = await readBranch(ctx, branchId);
  const [branch] = found.items;
  if (branch === undefined) throw new ServiceError("NOT_FOUND", "That branch does not exist.");
  return branch.restaurantId;
}

/**
 * The branch's own timezone, which decides which morning a ticket number belongs to.
 * Best-effort: an accept must not fail because the catalogue had a bad second, and a wrong
 * morning for one ticket is a smaller harm than a kitchen that cannot take orders.
 */
async function timeZoneOf(ctx: ServiceContext, branchId: string): Promise<string> {
  try {
    const found = await readBranch(ctx, branchId);
    return knownTimeZone(found.items[0]?.timezone);
  } catch (error) {
    console.warn("[orders] could not read the branch timezone for the ticket number", error);
    return DEFAULT_BRANCH_TIME_ZONE;
  }
}

type PlaceFacts = { label: string; kind: PlaceKind };

async function readPlace(ctx: ServiceContext, placeId: string): Promise<PlaceFacts | null> {
  const found = await serviceCall({
    ctx,
    resource: "place",
    operation: "read",
    input: {
      id: placeId,
      limit: 1,
      cursor: null,
      parameterFilters: [],
      customerVisibleParametersOnly: true,
    },
    secret: env.envelopeSecret(),
  });
  const [place] = found.items;
  return place === undefined ? null : { label: place.label, kind: place.kind };
}

/**
 * The place an order is filed under: its number, snapshotted so a receipt still reads "T12"
 * after the floor plan is redrawn, and whether it is a table or a seat.
 *
 * Best-effort by default: the number is a label, and a floor service having a bad minute must
 * not stop a table from ordering. The order still carries the place id either way.
 *
 * `required` is for the one decision that cannot be made without the answer - holding an
 * order for the interval. There a failed read fails the order, and a place the floor does not
 * know is NOT_FOUND, rather than guessing that it is a seat.
 */
async function placeOf(
  ctx: ServiceContext,
  placeId: string | null | undefined,
  required: boolean,
): Promise<PlaceFacts | null> {
  if (placeId === null || placeId === undefined) return null;
  if (required) {
    const place = await readPlace(ctx, placeId);
    if (place === null) throw new ServiceError("NOT_FOUND", "That seat does not exist.");
    return place;
  }
  try {
    return await readPlace(ctx, placeId);
  } catch (error) {
    console.warn("[orders] could not read the table number for the receipt", error);
    return null;
  }
}

/**
 * A guest may only file an order under the place they are actually at.
 *
 * Their QR session says where they scanned, and staff allocating their walk-in basket says
 * where they were seated; nothing the browser sends does. Proof is taken cheapest first: the
 * basket being ordered from (already read), then this session's own seated baskets (one
 * local query, which is the walk-in who confirms at the table staff gave them), and only
 * then the QR session itself - the one hop to another service, needed only when neither of
 * the first two already settled it.
 *
 * Staff are not narrowed: a waiter takes orders for every table. An order with no place (a
 * takeaway from the counter) claims no place, so there is nothing to prove.
 */
async function assertGuestPlace(
  ctx: ServiceContext,
  placeId: string | null | undefined,
  basket: CartRow | null,
): Promise<void> {
  if (ctx.role !== "guest" || placeId === null || placeId === undefined) return;
  if (basket !== null && basketVouchesFor(basket, ctx.userId, placeId)) return;
  if (
    await cartService.seatedBySession({
      organizationId: ctx.orgId,
      sessionId: ctx.userId,
      placeId,
    })
  ) {
    return;
  }
  const seat = await seatOf(ctx);
  if (seat.placeId === placeId) return;
  throw wrongPlace();
}

/** Which statuses a console tab means. Expanded here so no caller writes a status list. */
function statusesFor(bucket: string | undefined, status: OrderStatus | undefined) {
  if (status !== undefined) return [status];
  switch (bucket) {
    case "new":
      return NEW_ORDER_STATUSES;
    case "active":
      return ACTIVE_ORDER_STATUSES;
    case "completed":
      return ["completed"] as const;
    case "cancelled":
      return CANCELLED_ORDER_STATUSES;
    case "refunded":
      return ["refunded"] as const;
    default:
      return undefined;
  }
}

async function loadOrder(organizationId: string, id: string) {
  const row = await orderService.byId({ organizationId, id });
  if (row === null) throw new ServiceError("NOT_FOUND", "Order not found.");
  const { lines, modifiers } = await orderService.linesFor({
    organizationId,
    orderIds: [row.id],
  });
  return toOrderDto(row, lines, modifiers);
}

/**
 * The priced cart as the order lines it will be written down as. A combo becomes one parent
 * line holding the money and one child line per constituent holding zero, so the invariant the
 * console and the receipt both rely on - subtotal is the sum over parentless lines - holds by
 * construction. Built here and written by `orderService.place`, in the order's transaction.
 */
function lineRowsFor(args: {
  organizationId: string;
  orderId: string;
  priced: PricedCart;
  /**
   * Who chose each line, positionally parallel to the priced lines, or empty when the basket
   * was never shared. Only parent lines carry a name: a combo's constituents belong to the
   * combo, not to a second person, and printing a name against each of them would suggest
   * three people ordered one thali between them.
   */
  addedBy: readonly (string | null)[];
}): OrderLineRows {
  const parents: Array<typeof orderItem.$inferInsert> = [];
  const children: Array<typeof orderItem.$inferInsert> = [];
  const modifiers: Array<typeof orderItemModifier.$inferInsert> = [];

  for (const [index, line] of args.priced.lines.entries()) {
    const parentId = crypto.randomUUID();
    const addedByName = args.addedBy[index] ?? null;
    if (line.kind === "item") {
      parents.push({
        id: parentId,
        organizationId: args.organizationId,
        orderId: args.orderId,
        lineKind: "item",
        parentOrderItemId: null,
        menuItemId: line.itemId,
        variantId: line.variantId,
        nameSnapshot: line.nameSnapshot,
        variantNameSnapshot: line.variantNameSnapshot,
        quantity: line.quantity,
        unitPricePaise: line.unitPricePaise,
        lineTotalPaise: line.lineTotalPaise,
        taxPercent: String(line.taxPercent),
        taxPaise: line.taxPaise,
        notes: line.notes,
        addedByName,
      });
      for (const modifier of line.modifiers) {
        modifiers.push({
          id: crypto.randomUUID(),
          organizationId: args.organizationId,
          orderItemId: parentId,
          modifierId: modifier.modifierId,
          modifierOptionId: modifier.optionId,
          nameSnapshot: modifier.nameSnapshot,
          priceDeltaPaise: modifier.priceDeltaPaise,
        });
      }
      continue;
    }

    parents.push({
      id: parentId,
      organizationId: args.organizationId,
      orderId: args.orderId,
      lineKind: "combo",
      parentOrderItemId: null,
      comboId: line.comboId,
      nameSnapshot: line.nameSnapshot,
      quantity: line.quantity,
      unitPricePaise: line.unitPricePaise,
      lineTotalPaise: line.lineTotalPaise,
      referencePricePaise: line.referencePricePaise,
      savingsPaise: line.savingsPaise,
      taxPercent: String(line.taxPercent),
      taxPaise: line.taxPaise,
      notes: line.notes,
      addedByName,
    });

    for (const child of line.children) {
      children.push({
        id: crypto.randomUUID(),
        organizationId: args.organizationId,
        orderId: args.orderId,
        lineKind: "combo_child",
        parentOrderItemId: parentId,
        menuItemId: child.itemId,
        variantId: child.variantId,
        nameSnapshot: child.nameSnapshot,
        variantNameSnapshot: child.variantNameSnapshot,
        quantity: child.quantity,
        unitPricePaise: child.unitPriceSnapshotPaise,
        /** Zero, always. The parent already carries this combo's money. */
        lineTotalPaise: 0,
        taxPercent: "0",
        taxPaise: 0,
      });
    }
  }

  return { parents, children, modifiers };
}

/**
 * The action a console tab fires, mapped to the status it means. A switch rather than a
 * keyed object because the action names are wire values and therefore snake_case, and this
 * way the exhaustiveness is still checked without a second vocabulary or a lint exemption.
 */
function targetOf(action: ManageInput["action"]): OrderStatus {
  switch (action) {
    case "accept":
      return "accepted";
    case "start_preparing":
      return "preparing";
    case "mark_ready":
      return "ready";
    case "mark_served":
      return "served";
    case "complete":
      return "completed";
    default:
      return "cancelled_by_restaurant";
  }
}

const TIMESTAMP_OF: Partial<Record<OrderStatus, "acceptedAt" | "readyAt" | "completedAt">> = {
  accepted: "acceptedAt",
  ready: "readyAt",
  completed: "completedAt",
};

export const orderHandlers = [
  handlerFor("order", "read", async ({ ctx, input }) => {
    const statuses = statusesFor(input.bucket, input.status);
    const page = await orderService.list({
      organizationId: ctx.orgId,
      limit: input.limit,
      cursor: input.cursor ?? null,
      ...set(input.id, "id"),
      ...set(input.branchId, "branchId"),
      ...set(input.placeId, "placeId"),
      ...set(input.customerId, "customerId"),
      ...set(statuses, "statuses"),
      ...set(input.from, "from"),
      ...set(input.to, "to"),
      /**
       * A guest sees their own session's orders and nothing else. Staff hold a role above
       * guest, so they are not narrowed - the registry already decided who may call this.
       */
      ...(ctx.role === "guest" ? { sessionId: ctx.userId } : {}),
    });
    const { lines, modifiers } = await orderService.linesFor({
      organizationId: ctx.orgId,
      orderIds: page.items.map((row) => row.id),
    });
    return {
      items: page.items.map((row) => toOrderDto(row, lines, modifiers)),
      nextCursor: page.nextCursor,
    };
  }),

  handlerFor("order", "create", async ({ ctx, input }) => {
    /**
     * When a basket is named, the basket is the truth - not the copy of it the browser sent.
     *
     * That matters most for a table sharing one: the phone confirming holds whatever it last
     * read, which is already stale if somebody added a dish a second ago, and it has no
     * honest way to know who added what. Reading the basket server-side gets both right, and
     * closes the ordinary hole of a client sending a line list that is not what it was shown.
     */
    const basket = input.cartId === undefined ? null : await openCart(ctx, input.cartId);
    const entries = basket === null ? [] : readEntries(basket.lines);
    const lines = basket === null ? input.lines : entries.map((entry) => entry.line);
    if (lines.length === 0) {
      throw new ServiceError("INVALID_INPUT", "There is nothing in this basket to order.");
    }

    await assertGuestPlace(ctx, input.placeId, basket);

    /**
     * Tip and timing belong to the person confirming, even for a shared basket: the basket
     * holds dishes, and "hold it for the interval, add ten percent" is a decision made at the
     * moment of sending, by whoever pressed the button.
     */
    const place = await placeOf(ctx, input.placeId, input.serveTiming === "interval");
    const serveTiming = serveTimingFor(input.serveTiming, place?.kind ?? null);

    const priced = await priceLines(ctx, {
      branchId: input.branchId,
      lines,
      orderType: input.orderType,
      ...set(input.couponCode, "couponCode"),
    });

    const { tipPaise, totalPaise } = orderTotals(priced, input.tipPercent);
    const restaurantId = await restaurantOf(ctx, input.branchId);

    /**
     * Every remote read is done; from here it is one transaction. The order, its lines and the
     * basket it came from land together or not at all - see `orderService.place`. Marking the
     * basket converted is what makes the next person to scan this table start a fresh one, and
     * it tells the other phones still holding it open, through the ordinary notice.
     */
    const orderId = crypto.randomUUID();
    await orderService.place({
      values: {
        id: orderId,
        organizationId: ctx.orgId,
        restaurantId,
        branchId: input.branchId,
        placeId: input.placeId ?? null,
        placeLabel: place?.label ?? null,
        placeKind: place?.kind ?? null,
        customerId: null,
        sessionId: ctx.role === "guest" ? ctx.userId : null,
        guestName: input.guestName ?? null,
        guestPhone: input.guestPhone === undefined ? null : storedPhone(input.guestPhone),
        guestEmail: input.guestEmail ?? null,
        orderType: input.orderType,
        source: ctx.role === "guest" ? "qr" : "manual",
        status: "payment_pending",
        paymentStatus: "pending",
        subtotalPaise: priced.subtotalPaise,
        discountPaise: priced.discountPaise,
        taxPaise: priced.taxPaise,
        serviceChargePaise: priced.serviceChargePaise,
        packagingPaise: priced.packagingPaise,
        tipPaise,
        /** The catalogue's total plus the tip. This is what payment.create charges. */
        totalPaise,
        currency: priced.currency,
        couponCode: input.couponCode ?? null,
        notes: input.notes ?? null,
        serveTiming,
      },
      lines: lineRowsFor({
        organizationId: ctx.orgId,
        orderId,
        priced,
        addedBy: entries.map((entry) => entry.addedByName),
      }),
      basket: basket === null ? null : { id: basket.id, version: basket.version },
    });
    return loadOrder(ctx.orgId, orderId);
  }),

  handlerFor("order", "update", async ({ ctx, input }) => {
    const existing = await orderService.byId({ organizationId: ctx.orgId, id: input.id });
    if (existing === null) throw new ServiceError("NOT_FOUND", "Order not found.");

    /**
     * A move to another place re-reads the place, so the label and the kind on the order are
     * the new place's rather than the old one's, and re-asks the interval rule of it. For an
     * order held for the interval the read is required - a seat is never assumed - exactly
     * as it is when the order is placed. Sending the place it already has is not a move.
     */
    const moving = input.placeId !== undefined && input.placeId !== existing.placeId;
    const place = moving
      ? await placeOf(ctx, input.placeId, existing.serveTiming === "interval")
      : null;
    if (moving) assertMoveKeepsTiming(existing.serveTiming, place?.kind ?? null);

    const updated = await orderService.update({
      organizationId: ctx.orgId,
      id: input.id,
      patch: {
        ...set(input.placeId, "placeId"),
        ...(moving ? { placeLabel: place?.label ?? null, placeKind: place?.kind ?? null } : {}),
        ...set(input.notes, "notes"),
        ...set(input.guestName, "guestName"),
        ...(input.guestPhone === undefined ? {} : { guestPhone: storedPhone(input.guestPhone) }),
        ...set(input.guestEmail, "guestEmail"),
      },
    });
    if (updated === null) throw new ServiceError("NOT_FOUND", "Order not found.");
    return loadOrder(ctx.orgId, input.id);
  }),

  handlerFor("order", "manage", async ({ ctx, input }) => {
    const existing = await orderService.byId({ organizationId: ctx.orgId, id: input.id });
    if (existing === null) throw new ServiceError("NOT_FOUND", "Order not found.");

    const to = targetOf(input.action);
    // Refused here before any remote read; asked again below, under the row lock.
    assertTransition(ORDER_TRANSITIONS, asOrderStatus(existing.status), to, "order");

    /**
     * Accepting an order is what puts it in front of the kitchen, not placing it. What the
     * ticket needs from outside this service - which morning it is at the branch - is read
     * now, before the transaction; the lines are this service's own and never change once an
     * order is placed.
     */
    const ticket =
      to === "accepted" ? await ticketFacts(ctx, existing.id, existing.branchId) : null;

    await inTransaction(async (tx) => {
      const locked = await orderService.lockById(tx, { organizationId: ctx.orgId, id: input.id });
      if (locked === null) throw new ServiceError("NOT_FOUND", "Order not found.");
      // Two staff tapping Accept at once: the second finds it already accepted here.
      assertTransition(ORDER_TRANSITIONS, asOrderStatus(locked.status), to, "order");

      const stamp = TIMESTAMP_OF[to];
      await orderService.update(
        {
          organizationId: ctx.orgId,
          id: input.id,
          patch: {
            status: to,
            ...(stamp === undefined ? {} : { [stamp]: new Date() }),
            ...(input.action === "cancel" ? { cancellationReason: input.reason } : {}),
          },
        },
        tx,
      );

      if (ticket?.hasLines === true) {
        await kitchenService.create(
          {
            id: crypto.randomUUID(),
            organizationId: ctx.orgId,
            branchId: locked.branchId,
            orderId: locked.id,
            stationId: null,
            ticketNumber: await kitchenService.nextTicketNumber(tx, {
              organizationId: ctx.orgId,
              branchId: locked.branchId,
              businessDay: ticket.businessDay,
            }),
            status: "pending",
          },
          tx,
        );
      }

      if (to === "cancelled_by_restaurant") {
        await kitchenService.cancelOpenFor(tx, { organizationId: ctx.orgId, orderId: locked.id });
      }
    });

    return loadOrder(ctx.orgId, input.id);
  }),
];

/**
 * What accepting an order needs to know before it writes: whether there is anything for the
 * kitchen to cook, and the business day its ticket is numbered under - the date at the branch,
 * in the branch's own timezone.
 */
async function ticketFacts(ctx: ServiceContext, orderId: string, branchId: string) {
  const [{ lines, modifiers }, timeZone] = await Promise.all([
    orderService.linesFor({ organizationId: ctx.orgId, orderIds: [orderId] }),
    timeZoneOf(ctx, branchId),
  ]);
  return {
    hasLines: toTicketLines(lines, modifiers).length > 0,
    businessDay: businessDayOf(new Date(), timeZone),
  };
}
