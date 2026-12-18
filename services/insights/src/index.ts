/**
 * SOT: insights-service-entry, service-bootstrap
 * WHAT   Boots the insights service: subscribe to the subjects the registry says it owns.
 * WHY    The subject list is derived, so a new operation in the registry is automatically
 *        served once its handler exists - and screams at boot if the handler is missing.
 * HOW    pnpm --filter @foodos/service-insights dev
 * WHERE  packages/core/src/service.ts
 */
import "server-only";

import { defineConsumer, defineService, eventRowKey, settleCommand } from "@foodos/core";
import { closeDatabases } from "@foodos/db";
import { env } from "@foodos/env";
import { queueGroup } from "@foodos/registry";
import { consume, installShutdown, onShutdown, serveRpc } from "@foodos/transport";

import { handlers } from "./handlers";
import { project } from "./projector";

const secret = env.envelopeSecret();

const runtime = defineService("insights", handlers, { secret });

async function main() {
  for (const route of runtime.routes) {
    if (route.transport === "rpc") {
      await serveRpc({
        subject: route.subject,
        queue: queueGroup("insights"),
        handler: (raw, subject) => runtime.handle(raw, subject),
        unreadable: runtime.unreadable,
        overloaded: (raw) => runtime.overloaded(raw),
      });
    } else {
      await consume({
        stream: "CMD",
        durable: `insights-${route.resource}-${route.operation}`,
        filterSubject: route.subject,
        // Commands keep the stream's order (concurrency 1): their handlers dedupe by
        // check-then-skip, which a twin running beside them would race.
        handler: async (raw, subject) => settleCommand(await runtime.handle(raw, subject)),
      });
    }
    console.info(`[insights] serving ${route.subject} (${route.transport})`);
  }

  /**
   * The read models. One durable consumer over every audited fact in the platform, built with
   * defineConsumer so the envelope signature is verified before anything is written - an
   * unsigned event could otherwise put a restaurant nobody owns into the marketplace index.
   */
  await consume({
    stream: "EVT",
    durable: "insights-projector",
    filterSubject: "evt.>",
    /**
     * Rows in parallel, each row in order. A projection re-reads the row it was told about,
     * so two events for one order running side by side could land the older read last and
     * leave the report a step behind; keyed on the row, they cannot, while events about
     * different rows no longer wait on each other's downstream reads.
     */
    concurrency: 4,
    orderingKey: (raw) => eventRowKey(raw),
    handler: defineConsumer({ secret }, async ({ meta, payload }) => {
      await project(meta, payload);
    }),
  });
  console.info("[insights] projecting evt into the search index and report facts");
}

main().catch((error) => {
  console.error("[insights] failed to start", error);
  process.exit(1);
});

/**
 * SIGTERM drains every subscription and consumer, waits for their in-flight work, then
 * closes the database pool and the bus. See packages/transport/src/lifecycle.ts.
 */
onShutdown(closeDatabases);
installShutdown();
