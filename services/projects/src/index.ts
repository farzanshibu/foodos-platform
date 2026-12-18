/**
 * SOT: projects-service-entry, service-bootstrap
 * WHAT   Boots the projects service: subscribe to the subjects the registry says it owns.
 * WHY    The subject list is derived, so a new operation in the registry is automatically
 *        served once its handler exists - and screams at boot if the handler is missing.
 * HOW    pnpm --filter @foodos/service-projects dev. Every delivery hands the runtime
 *        the subject it arrived on, so a signed rpc envelope cannot be replayed as a command.
 * WHERE  packages/core/src/service.ts
 */
import "server-only";

import { defineService, settleCommand } from "@foodos/core";
import { closeDatabases } from "@foodos/db";
import { env } from "@foodos/env";
import { queueGroup } from "@foodos/registry";
import { consume, installShutdown, onShutdown, serveRpc } from "@foodos/transport";

import { projectHandlers } from "./project.handlers";

const secret = env.envelopeSecret();

const runtime = defineService("projects", projectHandlers, { secret });

async function main() {
  for (const route of runtime.routes) {
    if (route.transport === "rpc") {
      await serveRpc({
        subject: route.subject,
        queue: queueGroup("projects"),
        handler: (raw, subject) => runtime.handle(raw, subject),
        unreadable: runtime.unreadable,
        overloaded: (raw) => runtime.overloaded(raw),
      });
    } else {
      await consume({
        stream: "CMD",
        durable: `projects-${route.resource}-${route.operation}`,
        filterSubject: route.subject,
        // Commands keep the stream's order (concurrency 1): their handlers dedupe by
        // check-then-skip, which a twin running beside them would race.
        handler: async (raw, subject) => settleCommand(await runtime.handle(raw, subject)),
      });
    }
    console.info(`[projects] serving ${route.subject} (${route.transport})`);
  }
}

main().catch((error) => {
  console.error("[projects] failed to start", error);
  process.exit(1);
});

/**
 * SIGTERM drains every subscription and consumer, waits for their in-flight work, then
 * closes the database pool and the bus. See packages/transport/src/lifecycle.ts.
 */
onShutdown(closeDatabases);
installShutdown();
