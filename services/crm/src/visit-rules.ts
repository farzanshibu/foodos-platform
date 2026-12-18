/**
 * SOT: visit-rules, order-visit-decision, diner-spend, loyalty-earn, loyalty-tiers,
 *      refund-take-back, partial-refund-rule
 * WHAT   What a finished order means to the diner who placed it: whether it counts as a visit
 *        yet, how much of it was spend, which tier they are in, how many points it earns - and
 *        how much of that a refund takes back.
 * WHY    These are the numbers a restaurant reads back to a diner across the counter. Every
 *        one of them is a place where "count it once", "never count the tip" or "a refund
 *        takes it back" quietly stops being true, so they live as pure functions that can be
 *        asserted without a Postgres or a bus (tests/crm-order-visits.test.ts,
 *        tests/crm-refunds.test.ts).
 * HOW    The order consumer (order-consumer.ts) reads the order, asks `visitDecision` what to
 *        do with it, and hands the figures from here to `visitService`, whose unique key on
 *        the order id is what makes doing it twice harmless. A refund is measured against the
 *        order's refunded total, never a per-event amount, so `refundStep` is the same answer
 *        however many times, and in whatever order, the refund events arrive.
 * WHERE  services/crm/src/order-consumer.ts, services/crm/src/crm.service.ts,
 *        services/crm/src/marketing.handlers.ts
 */
import { loyaltyPointsFor, type OutputOf } from "@foodos/contracts";

import type { OrderVisitRow } from "./schema";

type Order = OutputOf<"order", "read">["items"][number];
type Payment = OutputOf<"payment", "read">["items"][number];

/* ── Is this order a visit? ──────────────────────────────────────────────── */

const CANCELLED: readonly Order["status"][] = [
  "cancelled_by_customer",
  "cancelled_by_restaurant",
  "payment_failed",
];

/**
 * `count` when the order is completed, `reverse` when money went back or it never happened,
 * `ignore` for everything in between.
 *
 * Completed rather than paid, deliberately. A payment that lands moves the order through the
 * payment handlers, which announce the payment and not the order, so "paid" is a state this
 * consumer may never be told about. And in the pay-at-the-end flow the order is completed
 * first and the cash recorded after, so waiting for both would wait for ever. Completed is
 * the restaurant saying the sitting happened; it is announced on the order itself, and it is
 * what "a visit" means.
 *
 * A payment that failed is never a visit, and a refund or a cancellation takes one back - the
 * consumer only reverses what it actually counted, so `reverse` on an order that never
 * counted does nothing.
 */
export type VisitDecision = "count" | "reverse" | "ignore";

export function visitDecision(order: Pick<Order, "status" | "paymentStatus">): VisitDecision {
  if (order.status === "refunded" || order.paymentStatus === "refunded") return "reverse";
  if (CANCELLED.includes(order.status)) return "reverse";
  if (order.status === "completed" && order.paymentStatus !== "failed") return "count";
  return "ignore";
}

/**
 * What the diner spent: everything they paid except the tip. The tip is the staff's money
 * passing through the bill, so it is not the restaurant's sales in insights and it is not a
 * diner's spend here either - the same line drawn in both places.
 */
export function spendOf(order: Pick<Order, "totalPaise" | "tipPaise">): number {
  return Math.max(0, order.totalPaise - order.tipPaise);
}

/* ── Tiers ───────────────────────────────────────────────────────────────── */

export type Tier = { name: string; minPoints: number; earnMultiplier: number };

/** The programme's tiers out of their jsonb column, keeping only entries that read cleanly. */
export function readTiers(value: unknown): Tier[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    const fields: ReadonlyMap<string, unknown> =
      typeof entry === "object" && entry !== null ? new Map(Object.entries(entry)) : new Map();
    const name = fields.get("name");
    const minPoints = fields.get("minPoints");
    const earnMultiplier = fields.get("earnMultiplier");
    return typeof name === "string" && typeof minPoints === "number"
      ? [
          {
            name,
            minPoints,
            earnMultiplier: typeof earnMultiplier === "number" ? earnMultiplier : 1,
          },
        ]
      : [];
  });
}

/** The highest tier a balance clears, or the lowest declared, or null with no tiers at all. */
export function tierAt(tiers: readonly Tier[], points: number): Tier | null {
  const ascending = [...tiers].sort((left, right) => left.minPoints - right.minPoints);
  let held = ascending[0] ?? null;
  for (const tier of ascending) {
    if (points >= tier.minPoints) held = tier;
  }
  return held;
}

/* ── Earning ─────────────────────────────────────────────────────────────── */

/**
 * The points one order earns.
 *
 * The base is `loyaltyPointsFor` - the shared formula the guest is shown before ordering. The
 * tier's `earnMultiplier` then applies, because a programme that lets an owner declare one
 * and then ignores it is a setting that does nothing. The tier is the one the diner held
 * BEFORE this order, so an order cannot multiply itself by the tier it pushes them into.
 *
 * The multiplier is taken in whole hundredths, so 1.15 x 100 points is 115 rather than the
 * 114.99999 floating point would round down to.
 */
export function pointsEarned(args: {
  subtotalPaise: number;
  discountPaise: number;
  pointsPerHundred: number;
  tiers: readonly Tier[];
  balanceBefore: number;
}): number {
  const base = loyaltyPointsFor(args.subtotalPaise, args.discountPaise, args.pointsPerHundred);
  const multiplier = tierAt(args.tiers, Math.max(0, args.balanceBefore))?.earnMultiplier ?? 1;
  const hundredths = Math.max(100, Math.round(multiplier * 100));
  return Math.floor((base * hundredths) / 100);
}

/* ── Refunds ─────────────────────────────────────────────────────────────── */

/** What a counted visit added, and what has been taken back from it so far. */
export type CountedVisit = Pick<
  OrderVisitRow,
  | "spendPaise"
  | "earnedPoints"
  | "refundedPaise"
  | "reversedPoints"
  | "reversedSpendPaise"
  | "reversedAt"
>;

/** Everything given back across an order's payments - a split bill can refund on each. */
export function refundedOf(payments: readonly Pick<Payment, "refundedPaise">[]): number {
  return payments.reduce((total, payment) => total + payment.refundedPaise, 0);
}

/**
 * What a refund does to one counted visit.
 *
 * `full` once the refunded total reaches what the order charged: the visit, its spend and all
 * its points go, exactly as for a cancellation. Anything less is `partial`: the diner did come
 * and eat, so the visit stays, and a share of the points and spend goes back.
 *
 * The share is the refunded part of the bill. A refund is an amount of money against a
 * payment, not a line on the order, so nothing says which dish, tax or tip it returned - and
 * the only assumption that favours neither side is that it returned the same share of every
 * part. That makes the refunded share of the food, which is what earned the points, the
 * refunded share of the bill: refund a quarter of the money, give back a quarter of the points.
 *
 * Idempotent by construction. The target is computed from the order's refunded TOTAL, and
 * only the part not already taken back is returned, so a redelivered event - or an older
 * event read after a newer one - finds nothing left to take. A refunded total that did not
 * grow past the one already applied is `none`.
 *
 * Rounding is down on what is taken back, as the earn formula rounds down what is given: a
 * one-paisa refund costs nobody a point. Because the target is always recomputed from the
 * total, those fractions never accumulate across several part refunds - the sum taken back is
 * always floor(points x share), and a full refund takes back every last point.
 */
export type RefundStep =
  | { readonly kind: "none" }
  | { readonly kind: "full" }
  | {
      readonly kind: "partial";
      /** The order's refunded total this step brings the visit in line with. */
      readonly refundedPaise: number;
      readonly points: number;
      readonly spendPaise: number;
    };

export function refundStep(
  visit: CountedVisit,
  refund: { refundedPaise: number; chargedPaise: number },
): RefundStep {
  if (visit.reversedAt !== null) return { kind: "none" };
  if (refund.refundedPaise <= visit.refundedPaise) return { kind: "none" };
  if (refund.refundedPaise >= refund.chargedPaise) return { kind: "full" };
  const owed = (whole: number) => shareOf(whole, refund.refundedPaise, refund.chargedPaise);
  return {
    kind: "partial",
    refundedPaise: refund.refundedPaise,
    points: Math.max(0, owed(visit.earnedPoints) - visit.reversedPoints),
    spendPaise: Math.max(0, owed(visit.spendPaise) - visit.reversedSpendPaise),
  };
}

/** What a full reversal still has to take back: everything a part refund has not already. */
export function fullReversal(visit: CountedVisit): { points: number; spendPaise: number } {
  return {
    points: Math.max(0, visit.earnedPoints - visit.reversedPoints),
    spendPaise: Math.max(0, visit.spendPaise - visit.reversedSpendPaise),
  };
}

/**
 * floor(whole x part / of), in integers. Paise times paise passes 2^53 on a large enough bill,
 * where a float would quietly round, so the product is taken as a bigint.
 */
function shareOf(whole: number, part: number, of: number): number {
  if (of <= 0 || whole <= 0 || part <= 0) return 0;
  return Number((BigInt(whole) * BigInt(Math.min(part, of))) / BigInt(of));
}
