/**
 * SOT: payment-handlers, payment-reconcile, refund-handler, webhook-confirmation, record-cash
 * WHAT   Business rules for taking money and giving it back.
 * WHY    One rule outranks the rest: an order becomes paid because a signature-verified
 *        webhook said so, never because a browser reached a success screen. `create` opens a
 *        payment and marks nothing; `reconcile` is the only path that moves an order on a
 *        provider's word, and `record_cash` the only one on a cashier's - and only for an
 *        amount that covers what is still due.
 * HOW    Reconciliation is idempotent. A provider retries a webhook whenever it is unsure,
 *        so arriving twice must be harmless - the second one finds the payment already
 *        captured and returns the same answer instead of paying the order again.
 * HOW    The payment and the order it settles are written in one transaction, with the order
 *        row locked first (the same order every flow here takes its locks in). A provider call
 *        - opening a checkout, issuing a refund - never happens inside a transaction. A refund
 *        holds its amount in one short transaction, asks the provider, then records the result
 *        in another; see `refund` for what a crash in between leaves and how it is reconciled.
 * WHERE  services/orders/src/payment.adapter.ts, services/orders/src/payment-rules.ts,
 *        apps/web/src/app/api/webhooks
 */
import "server-only";

import { ServiceError } from "@foodos/contracts";
import { handlerFor } from "@foodos/core";
import { inTransaction, orderService, paymentService, type Tx } from "./order.service";
import { issueRefund, openCheckout } from "./payment.adapter";
import { asOrderStatusOrThrow } from "./payment.support";
import { cashSettlement, rupees, settlementFor } from "./payment-rules";
import type { OrderRow, PaymentRow } from "./schema";

const PAYMENT_METHODS = ["upi", "card", "netbanking", "wallet", "cash"] as const;
type PaymentMethod = (typeof PAYMENT_METHODS)[number];

const PAYMENT_STATES = [
  "created",
  "pending",
  "authorized",
  "captured",
  "failed",
  "refunded",
] as const;
type PaymentState = (typeof PAYMENT_STATES)[number];

const asMethod = (value: string | null): PaymentMethod | null =>
  PAYMENT_METHODS.find((candidate) => candidate === value) ?? null;

const asState = (value: string): PaymentState =>
  PAYMENT_STATES.find((candidate) => candidate === value) ?? "created";

const toPaymentDto = (row: PaymentRow) => ({
  id: row.id,
  orderId: row.orderId,
  provider: row.provider,
  providerOrderId: row.providerOrderId,
  providerPaymentId: row.providerPaymentId,
  method: asMethod(row.method),
  amountPaise: row.amountPaise,
  refundedPaise: row.refundedPaise,
  currency: row.currency,
  status: asState(row.status),
  signatureVerified: row.signatureVerified,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

export const paymentHandlers = [
  handlerFor("payment", "read", async ({ ctx, input }) => {
    const page = await paymentService.list({
      organizationId: ctx.orgId,
      limit: input.limit,
      cursor: input.cursor ?? null,
      ...(input.orderId === undefined ? {} : { orderId: input.orderId }),
      ...(input.id === undefined ? {} : { id: input.id }),
    });
    return { items: page.items.map(toPaymentDto), nextCursor: page.nextCursor };
  }),

  /**
   * Opens a payment with the provider and hands back what the client needs to complete it.
   * Note what it does not do: it does not touch the order's status, and it does not trust the
   * amount from anywhere except the order the server already priced. That total already
   * holds the tip (see order-rules.ts), so the tip is charged without being recomputed here.
   */
  handlerFor("payment", "create", async ({ ctx, input }) => {
    const order = await orderService.byId({ organizationId: ctx.orgId, id: input.orderId });
    if (order === null) throw new ServiceError("NOT_FOUND", "Order not found.");
    if (order.paymentStatus === "paid") {
      throw new ServiceError("CONFLICT", "This order has already been paid.");
    }

    const handoff = await openCheckout({
      provider: input.method === "cash" ? "cash" : "razorpay",
      orderId: order.id,
      orderNumber: order.orderNumber,
      organizationId: ctx.orgId,
      amountPaise: order.totalPaise,
    });

    const created = await paymentService.create({
      id: crypto.randomUUID(),
      organizationId: ctx.orgId,
      orderId: order.id,
      provider: handoff.provider,
      providerOrderId: handoff.providerOrderId,
      providerPaymentId: null,
      method: input.method,
      amountPaise: order.totalPaise,
      currency: handoff.currency,
      status: "pending",
      signatureVerified: false,
    });
    if (created === null) throw new ServiceError("INTERNAL", "The payment was not opened.");

    return { payment: toPaymentDto(created), checkout: handoff };
  }),

  handlerFor("payment", "manage", ({ ctx, input }) => {
    if (input.action === "reconcile") {
      return reconcile({ organizationId: ctx.orgId, input });
    }
    if (input.action === "record_cash") {
      return recordCash({
        organizationId: ctx.orgId,
        orderId: input.orderId,
        amountPaise: input.amountPaise,
      });
    }
    return refund({
      organizationId: ctx.orgId,
      id: input.id,
      amountPaise: input.amountPaise,
      reason: input.reason,
    });
  }),
];

type ReconcileInput = {
  providerPaymentId: string;
  providerOrderId: string;
  outcome: "captured" | "failed";
  method?: PaymentMethod | undefined;
  amountPaise: number;
};

/**
 * Writes what a payment outcome means for its order, inside the caller's transaction. The
 * decision is `settlementFor`; this only applies it.
 */
async function settle(tx: Tx, order: OrderRow, outcome: "captured" | "failed") {
  const patch = settlementFor(asOrderStatusOrThrow(order.status), outcome);
  if (patch === null) return;
  await orderService.update({ organizationId: order.organizationId, id: order.id, patch }, tx);
}

/**
 * The only path that marks an order paid on a provider's word. Idempotent by inspection: a
 * payment already captured is returned unchanged, so a provider retrying its webhook three
 * times pays the order once - checked again under the row lock, so two retries arriving
 * together cannot both get past it.
 */
async function reconcile(args: { organizationId: string; input: ReconcileInput }) {
  const { organizationId, input } = args;
  const existing =
    (await paymentService.byProviderPaymentId({
      organizationId,
      provider: "razorpay",
      providerPaymentId: input.providerPaymentId,
    })) ??
    (await paymentService.byProviderOrderId({
      organizationId,
      provider: "razorpay",
      providerOrderId: input.providerOrderId,
    }));

  if (existing === null) throw new ServiceError("NOT_FOUND", "No payment matches that reference.");
  if (existing.status === "captured") return toPaymentDto(existing);

  if (input.amountPaise !== existing.amountPaise) {
    throw new ServiceError(
      "CONFLICT",
      "The amount the provider settled does not match the order total.",
    );
  }

  return inTransaction(async (tx) => {
    const order = await orderService.lockById(tx, { organizationId, id: existing.orderId });
    const current = await paymentService.lockById(tx, { organizationId, id: existing.id });
    if (current === null) throw new ServiceError("NOT_FOUND", "No payment matches that reference.");
    if (current.status === "captured") return toPaymentDto(current);

    const updated = await paymentService.update(
      {
        organizationId,
        id: current.id,
        patch: {
          status: input.outcome,
          providerPaymentId: input.providerPaymentId,
          signatureVerified: true,
          ...(input.method === undefined ? {} : { method: input.method }),
        },
      },
      tx,
    );
    if (updated === null) throw new ServiceError("INTERNAL", "The payment was not updated.");

    if (order !== null) await settle(tx, order, input.outcome);
    return toPaymentDto(updated);
  });
}

/**
 * Cash at the counter. Settled the moment a cashier says it was, because it was - provided
 * it covers what is still due (`cashSettlement`), which is the total less what earlier
 * captured payments already cover, so part on a card and the rest in cash still settles. The
 * payment records what was due, never more: anything above it went back as change, and the
 * caller reads the change as what it sent less the payment's amount.
 *
 * The order row is locked while that is worked out, so two devices tapping Collect at once
 * queue: the second finds nothing left to pay instead of recording the bill twice. Paying
 * before the kitchen touches the order moves it to `paid`; paying after only settles the
 * money - see `settlementFor`.
 */
function recordCash(args: { organizationId: string; orderId: string; amountPaise: number }) {
  return inTransaction(async (tx) => {
    const order = await orderService.lockById(tx, {
      organizationId: args.organizationId,
      id: args.orderId,
    });
    if (order === null) throw new ServiceError("NOT_FOUND", "Order not found.");

    const cash = cashSettlement({
      amountPaise: args.amountPaise,
      totalPaise: order.totalPaise,
      coveredPaise: await paymentService.coveredFor(tx, {
        organizationId: args.organizationId,
        orderId: order.id,
      }),
    });

    const created = await paymentService.create(
      {
        id: crypto.randomUUID(),
        organizationId: args.organizationId,
        orderId: order.id,
        provider: "cash",
        providerOrderId: `cash_${order.id}`,
        providerPaymentId: `cash_${crypto.randomUUID()}`,
        method: "cash",
        amountPaise: cash.recordPaise,
        currency: order.currency,
        status: "captured",
        /** Cash needs no signature: the counter is the proof, and a human is accountable for it. */
        signatureVerified: true,
      },
      tx,
    );
    if (created === null) throw new ServiceError("INTERNAL", "The payment was not recorded.");

    await settle(tx, order, "captured");
    return toPaymentDto(created);
  });
}

/**
 * A refund, in three steps so two at once cannot both spend the same money and no database
 * transaction is ever held open across the provider call.
 *
 *   1. Hold - `reserveRefund` locks the payment, checks what it can still give back (net of
 *      other holds) and writes a `pending` refund row. A second refund racing this one waits
 *      on the lock, then sees the hold and is refused with CONFLICT.
 *   2. Ask the provider, outside any transaction.
 *   3. Finish - `finishRefund` turns the hold into a refund and updates the payment and the
 *      order together. Or release - a provider that said no frees the hold (`failed`).
 *
 * What can be left behind is a hold and nothing worse: a crash between 1 and 3, a provider
 * that did not answer (the refund may or may not have happened, so the hold is kept rather
 * than freed), or a finish that failed after the provider said yes. It is an ord_refund row
 * with status `pending`, it blocks only its own amount from being refunded again, and no
 * figure anyone reads counts it as refunded. Reconcile it against the provider's record of
 * the payment's refunds (for Razorpay, the payment's refund list): refunded there, finish it;
 * not refunded, release it. A cash refund cannot be left pending - the provider step for cash
 * is a no-op that always answers.
 */
async function refund(args: {
  organizationId: string;
  id: string;
  amountPaise: number;
  reason: string;
}) {
  const hold = await paymentService.reserveRefund({
    organizationId: args.organizationId,
    paymentId: args.id,
    amountPaise: args.amountPaise,
    reason: args.reason,
  });
  if (hold.kind === "missing") throw new ServiceError("NOT_FOUND", "Payment not found.");
  if (hold.kind === "refused") {
    throw new ServiceError(
      "CONFLICT",
      hold.payment.status === "captured"
        ? `Only ${rupees(hold.refundablePaise)} of this payment is left to refund.`
        : "Only a captured payment can be refunded.",
    );
  }

  const providerRefundId = await askProvider(args.organizationId, hold.refundId, {
    provider: hold.payment.provider,
    providerPaymentId: hold.payment.providerPaymentId,
    amountPaise: args.amountPaise,
  });

  const updated = await finishOrHold({
    organizationId: args.organizationId,
    refundId: hold.refundId,
    orderId: hold.payment.orderId,
    providerRefundId,
  });
  if (updated === null) throw new ServiceError("CONFLICT", "This refund was already settled.");
  return toPaymentDto(updated);
}

/**
 * Step three. The provider has already refunded by now, so a failure here leaves the hold
 * pending - still blocking its amount, reconciled later - and says so, rather than reporting
 * a refund that did happen as one that did not.
 */
async function finishOrHold(args: Parameters<typeof paymentService.finishRefund>[0]) {
  try {
    return await paymentService.finishRefund(args);
  } catch (error) {
    console.error("[orders] refund issued by the provider but not recorded", args.refundId, error);
    throw new ServiceError(
      "INTERNAL",
      "The refund went through with the provider but could not be recorded. It is held as pending until it is reconciled.",
    );
  }
}

/**
 * Step two. A refusal the provider stated (a ServiceError from the adapter) frees the hold and
 * passes the refusal on. Anything else - the request failed in flight - may or may not have
 * refunded, so the hold stays pending for reconciliation rather than freeing money that might
 * already have gone back.
 */
async function askProvider(
  organizationId: string,
  refundId: string,
  request: Parameters<typeof issueRefund>[0],
): Promise<string | null> {
  try {
    return await issueRefund(request);
  } catch (error) {
    if (error instanceof ServiceError) {
      await paymentService.releaseRefund({ organizationId, refundId });
      throw error;
    }
    console.error("[orders] no answer from the provider for refund", refundId, error);
    throw new ServiceError(
      "SERVICE_UNAVAILABLE",
      "The payment provider did not answer. The refund is held as pending until it is checked with the provider.",
    );
  }
}
