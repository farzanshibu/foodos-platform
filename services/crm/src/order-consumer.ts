/**
 * SOT: crm-order-consumer, customer-totals-upkeep, loyalty-earn-posting, visit-reversal,
 *      crm-payment-consumer, refund-point-reversal
 * WHAT   Keeps each diner's order count, spend, last visit and loyalty points in step with
 *        the orders they actually completed - and with the money that went back afterwards.
 * WHY    The crm service owns diners and owns no orders or payments, and may not read the
 *        tables that do. It learns that an order or a payment moved from the event stream,
 *        then asks the orders service for that one row over the bus - the same shape as the
 *        insights projector, for the same reason: it is the only way a profile can hold order
 *        history without a cross-service join.
 * HOW    Two events, one settlement. An `order.manage` event names the order; a
 *        `payment.manage` event (a refund, a reconciliation, cash at the till) names the
 *        payment, which is read to find its order. Either way the order is read on the event's
 *        own organisation and `settleOrder` decides: `visitDecision` says count, reverse or
 *        ignore, and a counted order with money refunded is brought in line with the
 *        refunded total across its payments (visit-rules.ts `refundStep`). Every write is
 *        keyed on the order id and applied under that visit's row lock, so a redelivered event
 *        changes nothing, a full refund is reversed once, and a part refund takes back its
 *        share once. The diner is matched on the normalised phone the order was placed with,
 *        and created if new. Every read on the bus happens before a transaction opens.
 * WHERE  services/crm/src/visit-rules.ts, services/crm/src/crm.service.ts,
 *        services/insights/src/projector.ts
 */
import "server-only";

import type { EventPayload, RequestMeta } from "@foodos/contracts";
import { type ServiceContext, serviceCall } from "@foodos/core";
import { env } from "@foodos/env";

import { customerService, loyaltyService, visitService } from "./crm.service";
import { pointsEarned, readTiers, refundedOf, spendOf, visitDecision } from "./visit-rules";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A context for reading on the changed organisation's behalf. The org comes from the signed
 * event, never from anything this consumer chose.
 *
 * `member` rather than the projector's `owner`: the only things this context ever asks for
 * are `order.read` and `payment.read`, which every member may do, and a downstream envelope
 * should carry no more authority than the calls it makes. Not `guest`, which the orders
 * service narrows to the guest's own session and would answer with nothing.
 */
function contextFrom(meta: RequestMeta): ServiceContext {
  return {
    requestId: crypto.randomUUID(),
    orgId: meta.orgId,
    userId: "system:crm",
    role: "member",
    /** An event carries no roster, and neither read is station-gated. */
    stations: [],
    plan: meta.plan,
    deadlineAt: Date.now() + 10_000,
  };
}

async function readOrder(ctx: ServiceContext, orderId: string) {
  const found = await serviceCall({
    ctx,
    resource: "order",
    operation: "read",
    input: { id: orderId, limit: 1, cursor: null },
    secret: env.envelopeSecret(),
  });
  return found.items[0] ?? null;
}

type Order = NonNullable<Awaited<ReturnType<typeof readOrder>>>;

async function readPayment(ctx: ServiceContext, paymentId: string) {
  const found = await serviceCall({
    ctx,
    resource: "payment",
    operation: "read",
    input: { id: paymentId, limit: 1, cursor: null },
    secret: env.envelopeSecret(),
  });
  return found.items[0] ?? null;
}

/** What has been given back on this order so far, across every payment it was paid with. */
async function refundedOnOrder(ctx: ServiceContext, orderId: string): Promise<number> {
  const found = await serviceCall({
    ctx,
    resource: "payment",
    operation: "read",
    input: { orderId, limit: 100, cursor: null },
    secret: env.envelopeSecret(),
  });
  return refundedOf(found.items);
}

const rupees = (paise: number) => `₹${(paise / 100).toFixed(2)}`;

async function countVisit(ctx: ServiceContext, order: Order) {
  /**
   * No phone, no diner to credit. The order is still real; it is just nobody's visit. The
   * phone is normalised by `findOrCreateByPhone`, so however the guest typed it, the visit
   * lands on the one diner who holds that number.
   */
  if (order.guestPhone === null) return;

  const diner = await customerService.findOrCreateByPhone({
    organizationId: ctx.orgId,
    phone: order.guestPhone,
    name: order.guestName,
  });
  /** A phone with no number in it is no phone; nobody to credit, as above. */
  if (diner === null) return;

  const programme = await loyaltyService.programme({ organizationId: ctx.orgId });
  const earning = programme?.isActive === true ? programme : null;
  const points =
    earning === null
      ? 0
      : pointsEarned({
          subtotalPaise: order.subtotalPaise,
          discountPaise: order.discountPaise,
          pointsPerHundred: earning.pointsPerHundred,
          tiers: readTiers(earning.tiers),
          balanceBefore: await loyaltyService.balance({
            organizationId: ctx.orgId,
            customerId: diner.id,
          }),
        });

  await visitService.record({
    organizationId: ctx.orgId,
    orderId: order.id,
    customerId: diner.id,
    spendPaise: spendOf(order),
    /** When they were here - the order being placed, not staff closing it hours later. */
    visitedAt: order.placedAt,
    earn: {
      points,
      description: `Order #${order.orderNumber}`,
      expiresAt:
        earning?.expiryDays == null ? null : new Date(Date.now() + earning.expiryDays * DAY_MS),
    },
  });
}

/**
 * Bring one order's diner in line with the order as it stands now.
 *
 * `reconcileRefunds` is set when money may have gone back without the order saying so in its
 * status: a payment event for a payment with a refund on it, or an order marked
 * `partially_refunded`. A full refund needs no reading of payments - the orders service marks
 * the order `refunded` and `visitDecision` reverses it.
 */
async function settleOrder(ctx: ServiceContext, order: Order, reconcileRefunds: boolean) {
  switch (visitDecision(order)) {
    case "count": {
      await countVisit(ctx, order);
      if (!reconcileRefunds) return;
      const refundedPaise = await refundedOnOrder(ctx, order.id);
      if (refundedPaise === 0) return;
      await visitService.takeBackRefunds({
        organizationId: ctx.orgId,
        orderId: order.id,
        refundedPaise,
        chargedPaise: order.totalPaise,
        description: `Order #${order.orderNumber}: ${rupees(Math.min(refundedPaise, order.totalPaise))} of ${rupees(order.totalPaise)} refunded`,
      });
      return;
    }
    case "reverse":
      await visitService.reverse({
        organizationId: ctx.orgId,
        orderId: order.id,
        description: `Order #${order.orderNumber} refunded or cancelled`,
      });
      return;
    case "ignore":
      return;
  }
}

/**
 * One handler for every `order.manage` event. Everything it writes is keyed on the order id,
 * which is what makes at-least-once delivery harmless here.
 */
export async function recordOrderEvent(meta: RequestMeta, payload: EventPayload): Promise<void> {
  const orderId = payload.entityId;
  if (orderId === null || meta.resource !== "order") return;
  const ctx = contextFrom(meta);

  try {
    const order = await readOrder(ctx, orderId);
    if (order === null) return;
    await settleOrder(ctx, order, order.paymentStatus === "partially_refunded");
  } catch (error) {
    /**
     * Rethrown so JetStream redelivers. Every write is keyed on the order, so a retry after
     * a failure half-way through - which the transaction already rolled back - is free.
     */
    console.error(`[crm] could not record order ${orderId}`, error);
    throw error;
  }
}

/**
 * One handler for every `payment.manage` event - a refund, a webhook reconciliation, or cash
 * recorded at the till. The event names the payment, so the payment is read to find its
 * order, and the order is settled exactly as an order event would settle it. Reading the
 * refunded total rather than trusting the event to say how much is what lets a redelivered
 * refund, or two refunds whose events arrive out of order, land on the same numbers.
 */
export async function recordPaymentEvent(meta: RequestMeta, payload: EventPayload): Promise<void> {
  const paymentId = payload.entityId;
  if (paymentId === null || meta.resource !== "payment") return;
  const ctx = contextFrom(meta);

  try {
    const payment = await readPayment(ctx, paymentId);
    if (payment === null) return;
    const order = await readOrder(ctx, payment.orderId);
    if (order === null) return;
    await settleOrder(
      ctx,
      order,
      payment.refundedPaise > 0 || order.paymentStatus === "partially_refunded",
    );
  } catch (error) {
    console.error(`[crm] could not settle payment ${paymentId}`, error);
    throw error;
  }
}
