/**
 * SOT: order-rules, order-tip, order-total, serve-timing-rule, interval-seat-rule,
 *      interval-move-rule, guest-place-rule, guest-phone-storage
 * WHAT   The decisions an order makes about itself: how much the tip is and what the total
 *        therefore comes to, whether it may be held for the interval - when it is placed and
 *        whenever it moves - whether the basket a guest named proves they are sitting where
 *        they say, and how a guest's phone is written down.
 * WHY    Both are rules a payment depends on, and rules that cannot be asserted without a
 *        Postgres and a bus are rules nobody asserts. No database import here, deliberately -
 *        the same split as table-party-rules.ts.
 * HOW    The tip is `tipPaiseFor` from the contract, the one formula the guest's preview also
 *        calls, added on top of the catalogue's total with no tax on it. An interval order is
 *        refused - not quietly downgraded - unless the place it is filed under is a seat, and
 *        a staff move re-asks the same question of the place it is moving to.
 * WHERE  services/orders/src/order.handlers.ts, packages/contracts/src/resources/orders.contract.ts,
 *        packages/contracts/src/phone.ts, tests/order-rules.test.ts, tests/order-fixes.test.ts
 */
import {
  normalizePhone,
  type PLACE_KINDS,
  type ServeTiming,
  ServiceError,
  type TipPercent,
  tipPaiseFor,
} from "@foodos/contracts";

/** Type-only: this file stays free of a database import so it can be asserted without one. */
import type { CartRow } from "./schema";

export type PlaceKind = (typeof PLACE_KINDS)[number];

/** The three figures of a priced cart the tip is computed from and added to. */
type PricedTotals = {
  readonly subtotalPaise: number;
  readonly discountPaise: number;
  readonly totalPaise: number;
};

/**
 * What the diner owes once they have chosen a tip.
 *
 * The catalogue's total already holds the food after discount plus tax (and any service
 * charge or packaging it priced); the tip goes on top of that and nothing is taxed on it. The
 * percentage is the only thing the caller chose - the paise are computed here, from the cart
 * this service priced itself, so no input ever carries an amount of money.
 */
export function orderTotals(
  priced: PricedTotals,
  tipPercent: TipPercent | undefined,
): { tipPaise: number; totalPaise: number } {
  const tipPaise = tipPaiseFor(priced.subtotalPaise, priced.discountPaise, tipPercent ?? 0);
  return { tipPaise, totalPaise: priced.totalPaise + tipPaise };
}

/**
 * When the kitchen should send this order out.
 *
 * `interval` means "hold it for the break in the film", which only means something at a
 * cinema seat. Asked for anywhere else it is refused rather than downgraded to `asap`: a
 * silent downgrade would send food into the middle of whatever the diner thought they were
 * waiting for, and the only clients that send it from a table are a stale tab or a forged
 * request - both of which deserve to be told no rather than to have the order rewritten.
 *
 * `placeKind` is what the floor service says the order's place is, or null when the order
 * has no place at all (a takeaway). The caller is responsible for not passing a guess: when
 * the floor could not be asked, an interval order fails rather than reaching this function.
 */
export function serveTimingFor(
  requested: ServeTiming | undefined,
  placeKind: PlaceKind | null,
): ServeTiming {
  if (requested !== "interval") return "asap";
  if (holdsForInterval(placeKind)) return "interval";
  throw new ServiceError(
    "INVALID_INPUT",
    placeKind === null
      ? "Only an order from a seat can be held for the interval."
      : "Only a seat can order for the interval. Order for as soon as it is ready instead.",
  );
}

/** The one test both rules share: only a seat can hold an order for the interval. */
function holdsForInterval(placeKind: PlaceKind | null): boolean {
  return placeKind === "seat";
}

/**
 * Whether an order already placed may move to a place of this kind.
 *
 * The same rule as `serveTimingFor`, asked again at the other moment it can be broken: staff
 * moving an order. An `asap` order may go anywhere. An `interval` order may only go to another
 * seat - moved to a table it would be held for a break that table never has, and moved to no
 * place at all it would be held for nobody. Refused, not rewritten to `asap`: staff asked to
 * move it, not to send it now, and the diner was promised the interval. Wrong seat? Move it to
 * the right seat; wrong timing? Cancel it and take a new order.
 *
 * `placeKind` is what the floor service says the destination is. As with `serveTimingFor`, the
 * caller does not guess: for an interval order a failed floor read fails the move first.
 */
export function assertMoveKeepsTiming(timing: ServeTiming, placeKind: PlaceKind | null): void {
  if (timing !== "interval" || holdsForInterval(placeKind)) return;
  throw new ServiceError(
    "INVALID_INPUT",
    placeKind === null
      ? "This order is being held for the interval, so it has to stay at a seat. Move it to another seat instead."
      : "This order is being held for the interval, and only a seat can hold one. Move it to another seat instead.",
  );
}

/**
 * A guest's phone as it is stored: through `normalizePhone`, so "98765 43210" and
 * "+91 98765-43210" are one diner rather than two, and nothing at all as null rather than "".
 */
export function storedPhone(raw: string): string | null {
  const phone = normalizePhone(raw);
  return phone === "" ? null : phone;
}

/**
 * Whether the basket a guest is ordering from proves they are at `placeId`.
 *
 * Two kinds of basket can. A table's shared basket (no owning session) carries the place the
 * guest's own QR session named when they joined it - and the caller has already been checked
 * to be a member of it. A guest's own walk-in basket carries a place only once staff have
 * allocated it, because a guest cannot set one; it proves the seating while it is allocated
 * or has been ordered from, and stops proving it once the table is cleared.
 *
 * Anything else - no basket, a basket at another place - proves nothing, and the caller asks
 * the QR session instead.
 */
export function basketVouchesFor(
  basket: Pick<CartRow, "sessionId" | "placeId" | "status">,
  callerSessionId: string,
  placeId: string,
): boolean {
  if (basket.placeId !== placeId) return false;
  if (basket.sessionId === null) return basket.status !== "abandoned";
  return (
    basket.sessionId === callerSessionId &&
    (basket.status === "allocated" || basket.status === "converted")
  );
}

/**
 * The refusal for a guest ordering for a place they have not been shown to be at. Said in
 * the words a diner can act on: the usual cause is a tab left open from an earlier table.
 */
export function wrongPlace(): ServiceError {
  return new ServiceError(
    "PERMISSION_DENIED",
    "This order is for a different place from the one you scanned. Scan the code where you are sitting and order from there.",
  );
}
