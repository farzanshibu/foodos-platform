/**
 * SOT: payment-rules, cash-due-rule, cash-change-rule, order-settlement-rule, rupees-format,
 *      refund-reservation-rule, order-refund-state
 * WHAT   What is still owed on an order, whether a cash amount settles it and how much of it is
 *        the bill rather than change, what a captured or failed payment does to the order it
 *        belongs to, how much of a payment can still be refunded, and when an order counts as
 *        refunded.
 * WHY    `record_cash` used to mark an order paid for any amount at all - one rupee settled a
 *        two-thousand-rupee bill. These are rules about money that a cashier and a webhook
 *        both pass through, so they live in one place that can be asserted without a Postgres.
 * HOW    What is due is the order's total less everything already captured against it, so a
 *        card that covered part of the bill and cash for the rest still adds up. A refund does
 *        not put a bill back into "due": the money that came in still covered it, and giving
 *        some back was a decision, not a debt. Settling moves a not-yet-paid order to `paid`;
 *        an order the floor has already taken further only has its payment status set, so a
 *        payment never drags a served order backwards. Cash records what was due, never more:
 *        the rest went back across the counter as change and is nobody's revenue.
 * HOW    A refund is held before the provider is asked, so two at once cannot both spend the
 *        same money; what a payment can still give back is its amount less what is refunded
 *        and what is held. An order is `refunded` only once every payment that paid it has
 *        been given back in full - one of two split payments refunded is a part refund.
 * WHERE  services/orders/src/payment.handlers.ts, services/orders/src/constants.ts,
 *        tests/order-fixes.test.ts
 */
import { ServiceError } from "@foodos/contracts";

import { assertTransition, ORDER_TRANSITIONS, type OrderStatus } from "./constants";

/** Paise as the rupee figure a cashier reads off the screen: 123450 is "₹1234.50". */
export function rupees(paise: number): string {
  return `₹${(paise / 100).toFixed(2)}`;
}

/** What is still owed: the total less what earlier captured payments cover, never negative. */
export function amountDue(totalPaise: number, coveredPaise: number): number {
  return Math.max(0, totalPaise - coveredPaise);
}

/**
 * Refuses a cash amount that does not settle the bill, and splits one that does into the part
 * recorded as the payment and the change handed back.
 *
 * At or above what is due is accepted - a cashier who takes ₹500 for a ₹480 bill hands back
 * change. Below it is refused with the amount due in the message, so the screen says what to
 * collect rather than just "no". Nothing due at all is refused too: recording cash against an
 * order that is already covered is a second collection, which is the mistake two devices
 * tapping Collect at once would otherwise make.
 *
 * The payment records `min(amount, due)`: ₹500 handed over for a ₹480 bill is a ₹480 payment
 * and ₹20 change. Recording the ₹500 counted the change as revenue, and made ₹20 more of the
 * payment refundable than the diner ever paid.
 */
export function cashSettlement(args: {
  amountPaise: number;
  totalPaise: number;
  coveredPaise: number;
}): { recordPaise: number; changePaise: number } {
  const due = amountDue(args.totalPaise, args.coveredPaise);
  if (due === 0) {
    throw new ServiceError("CONFLICT", "Nothing is left to pay on this order.");
  }
  if (args.amountPaise < due) {
    throw new ServiceError(
      "CONFLICT",
      `${rupees(due)} is still due on this order. Collect at least that much before marking it paid.`,
    );
  }
  return { recordPaise: due, changePaise: args.amountPaise - due };
}

/**
 * What a payment can still give back: its amount, less what has been refunded, less what is
 * held for refunds the provider has not answered yet. Never negative.
 */
export function refundable(args: {
  amountPaise: number;
  refundedPaise: number;
  heldPaise: number;
}): number {
  return Math.max(0, args.amountPaise - args.refundedPaise - args.heldPaise);
}

/** A payment's own status once a refund has landed: `refunded` when nothing is left in it. */
export function paymentStateAfterRefund(payment: {
  amountPaise: number;
  refundedPaise: number;
}): "refunded" | "captured" {
  return payment.refundedPaise >= payment.amountPaise ? "refunded" : "captured";
}

/**
 * The order's payment status once money has gone back, judged across every payment that paid
 * it rather than the one just refunded.
 *
 * `refunded` only when the refunded total covers everything captured: a card and cash split
 * with the card refunded in full is a PART refund of the order, and calling it refunded would
 * have the crm reverse the diner's whole visit and every point it earned. `partially_refunded`
 * when anything has gone back. Null when nothing has, so the caller leaves the order alone.
 * Only captured payments count - one still pending or failed paid nothing.
 */
export function orderRefundState(
  payments: readonly { status: string; amountPaise: number; refundedPaise: number }[],
): "refunded" | "partially_refunded" | null {
  const paid = payments.filter(
    (payment) => payment.status === "captured" || payment.status === "refunded",
  );
  const captured = paid.reduce((total, payment) => total + payment.amountPaise, 0);
  const refunded = paid.reduce((total, payment) => total + payment.refundedPaise, 0);
  if (refunded <= 0) return null;
  return refunded >= captured ? "refunded" : "partially_refunded";
}

type PaymentStatusPatch = "paid" | "failed";

/**
 * What a payment outcome does to its order, or null when it leaves the order alone.
 *
 * Captured, before the kitchen has touched the order (created, or waiting for payment): the
 * order becomes `paid`, which is what lets staff accept it - through assertTransition, so a
 * move the state machine forbids is still a conflict. Captured after a declined card: the
 * retry the state machine allows (back to waiting for payment) and then paid - the diner tried
 * again, or paid cash instead, and that money must land rather than be refused. Captured after
 * the kitchen has the order (the pay-at-the-end flow: accepted, cooked, served, then the bill):
 * only the payment status changes. Already paid: nothing to do. No captured outcome is ever
 * refused here, so a provider's webhook is never left retrying against an order it paid.
 *
 * Failed: an order waiting for payment becomes `payment_failed` so the diner can try again. An
 * order anywhere else is left alone - a declined card at the end of the meal does not un-serve
 * the food, and the bill simply stays due.
 */
export function settlementFor(
  from: OrderStatus,
  outcome: "captured" | "failed",
): { status?: OrderStatus; paymentStatus: PaymentStatusPatch } | null {
  if (outcome === "failed") {
    if (from !== "payment_pending") return null;
    assertTransition(ORDER_TRANSITIONS, from, "payment_failed", "order");
    return { status: "payment_failed", paymentStatus: "failed" };
  }
  if (from === "paid") return null;
  if (from === "payment_failed") {
    assertTransition(ORDER_TRANSITIONS, from, "payment_pending", "order");
    assertTransition(ORDER_TRANSITIONS, "payment_pending", "paid", "order");
    return { status: "paid", paymentStatus: "paid" };
  }
  if (from === "created" || from === "payment_pending") {
    assertTransition(ORDER_TRANSITIONS, from, "paid", "order");
    return { status: "paid", paymentStatus: "paid" };
  }
  return { paymentStatus: "paid" };
}
