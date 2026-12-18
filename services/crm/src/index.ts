/**
 * SOT: crm-service-entry, service-bootstrap, crm-order-consumer-boot, crm-payment-consumer-boot
 * WHAT   Boots the crm service: subscribe to the subjects the registry says it owns, and to
 *        the order status changes and payment changes (refunds above all) that keep each
 *        diner's totals and points current.
 * WHY    The subject list is derived, so a new operation in the registry is automatically
 *        served once its handler exists - and screams at boot if the handler is missing.
 * HOW    pnpm --filter @foodos/service-crm dev
 * WHERE  packages/core/src/service.ts, services/crm/src/order-consumer.ts
 */
import "server-only";

import { defineConsumer, defineService, eventRowKey, settleCommand } from "@foodos/core";
import { closeDatabases } from "@foodos/db";
import { env } from "@foodos/env";
import { eventSubject, queueGroup } from "@foodos/registry";
import { consume, installShutdown, onShutdown, serveRpc } from "@foodos/transport";

import { handlers } from "./handlers";
import { recordOrderEvent, recordPaymentEvent } from "./order-consumer";

const secret = env.envelopeSecret();

const runtime = defineService("crm", handlers, { secret });

async function main() {
  for (const route of runtime.routes) {
    if (route.transport === "rpc") {
      await serveRpc({
        subject: route.subject,
        queue: queueGroup("crm"),
        handler: (raw, subject) => runtime.handle(raw, subject),
        unreadable: runtime.unreadable,
        overloaded: (raw) => runtime.overloaded(raw),
      });
    } else {
      await consume({
        stream: "CMD",
        durable: `crm-${route.resource}-${route.operation}`,
        filterSubject: route.subject,
        // Commands keep the stream's order (concurrency 1): their handlers dedupe by
        // check-then-skip, which a twin running beside them would race.
        handler: async (raw, subject) => settleCommand(await runtime.handle(raw, subject)),
      });
    }
    console.info(`[crm] serving ${route.subject} (${route.transport})`);
  }

  /**
   * The order consumer. Only order status changes - a completed order is a visit, a refunded
   * one takes it back - so the filter is that one derived subject rather than every fact in
   * the platform. Built with defineConsumer so the signature is verified before a diner's
   * points move: an unsigned event could otherwise credit any phone in any organisation.
   */
  const orderChanges = eventSubject("order", "manage");
  await consume({
    stream: "EVT",
    durable: "crm-order-visits",
    filterSubject: orderChanges,
    /** Orders in parallel, each order's events in the order they happened. */
    concurrency: 4,
    orderingKey: (raw) => eventRowKey(raw),
    handler: defineConsumer({ secret }, async ({ meta, payload }) => {
      await recordOrderEvent(meta, payload);
    }),
  });
  console.info(`[crm] counting visits from ${orderChanges}`);

  /**
   * The payment consumer. A refund is recorded against a payment, and its event names the
   * payment rather than the order, so without this the points a refunded order earned were
   * never taken back. Keyed per payment for ordering; two payments of one order may run side
   * by side, which is safe because each settles against the order's refunded total under the
   * visit's row lock rather than applying its own amount.
   */
  const paymentChanges = eventSubject("payment", "manage");
  await consume({
    stream: "EVT",
    durable: "crm-payment-refunds",
    filterSubject: paymentChanges,
    concurrency: 4,
    orderingKey: (raw) => eventRowKey(raw),
    handler: defineConsumer({ secret }, async ({ meta, payload }) => {
      await recordPaymentEvent(meta, payload);
    }),
  });
  console.info(`[crm] taking back refunds from ${paymentChanges}`);
}

main().catch((error) => {
  console.error("[crm] failed to start", error);
  process.exit(1);
});

/**
 * SIGTERM drains every subscription and consumer, waits for their in-flight work, then
 * closes the database pool and the bus. See packages/transport/src/lifecycle.ts.
 */
onShutdown(closeDatabases);
installShutdown();
