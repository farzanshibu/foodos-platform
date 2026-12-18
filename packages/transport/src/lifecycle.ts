/**
 * SOT: graceful-shutdown, lifecycle, sigterm, drain-on-shutdown, readiness
 * WHAT   One shutdown sequence per process: stop taking work, finish the work already in
 *        flight, release what it used, close the bus, exit.
 * WHY    Every service used to answer SIGTERM with `closeConnection().then(exit)`. A drain
 *        does flush the socket, but it does not wait for a handler that is halfway through a
 *        database write, and the database pools were never closed at all. Worse, in the
 *        services host that runs every service in one process, eleven of those handlers raced:
 *        whichever finished first exited the process under the other ten. A deploy therefore
 *        cut requests off mid-flight on every service at once.
 * HOW    Two phases. `onStop` stoppers run first - serveRpc and consume register one each as
 *        they start, which drains the subscription and waits for its in-flight handlers.
 *        `onShutdown` hooks run after, for what that work was using (database pools, an HTTP
 *        server). Both are sets, so a hook registered by eleven services runs once. The
 *        whole thing is bounded by `SHUTDOWN_GRACE_MS`; a second signal exits at once.
 *        State lives on globalThis for the same reason the connection does.
 * WHERE  packages/transport/src/serve.ts, services/<name>/src/index.ts, deploy/all-services.ts
 */
import "server-only";

import { env } from "@foodos/env";

import { closeConnection } from "./connection";
import { describeError, settlesWithin } from "./flow";

type Step = () => Promise<void>;

type Lifecycle = {
  readonly stoppers: Set<Step>;
  readonly hooks: Set<Step>;
  stopping: Promise<void> | null;
  installed: boolean;
};

declare global {
  var __foodosLifecycle: Lifecycle | undefined;
}

function lifecycle(): Lifecycle {
  globalThis.__foodosLifecycle ??= {
    stoppers: new Set(),
    hooks: new Set(),
    stopping: null,
    installed: false,
  };
  return globalThis.__foodosLifecycle;
}

/** Phase one: stop accepting work and wait for what is in flight. Returns an unregister. */
export function onStop(stop: Step): () => void {
  const { stoppers } = lifecycle();
  stoppers.add(stop);
  return () => {
    stoppers.delete(stop);
  };
}

/** Phase two: release what the work was using. The same function registered twice runs once. */
export function onShutdown(hook: Step): void {
  lifecycle().hooks.add(hook);
}

/** True from the moment shutdown starts. A readiness probe answers 503 from then on. */
export function isShuttingDown(): boolean {
  return lifecycle().stopping !== null;
}

/** Runs the sequence once; every later call gets the same promise. Never rejects. */
export function shutdown(reason: string): Promise<void> {
  const state = lifecycle();
  state.stopping ??= run(state, reason);
  return state.stopping;
}

async function runAll(steps: ReadonlySet<Step>, phase: string): Promise<void> {
  const results = await Promise.allSettled([...steps].map((step) => step()));
  for (const result of results) {
    if (result.status === "rejected") {
      console.error(`[lifecycle] ${phase} step failed: ${describeError(result.reason)}`);
    }
  }
}

async function run(state: Lifecycle, reason: string): Promise<void> {
  const started = Date.now();
  const graceMs = env.shutdownGraceMs();
  console.info(
    `[lifecycle] ${reason}: draining ${String(state.stoppers.size)} subscriptions (grace ${String(graceMs)}ms)`,
  );

  const drained = await settlesWithin(graceMs, runAll(state.stoppers, "stop"));
  if (!drained) {
    console.warn(
      `[lifecycle] grace period of ${String(graceMs)}ms ran out with work still in flight; closing anyway`,
    );
  }

  // One budget for the whole sequence, so it fits the window between SIGTERM and SIGKILL;
  // releasing resources still gets a moment even when draining used it all.
  const remainingMs = Math.max(1_000, graceMs - (Date.now() - started));
  await settlesWithin(remainingMs, runAll(state.hooks, "shutdown"));
  try {
    await closeConnection();
  } catch (error) {
    console.error(`[lifecycle] closing the bus failed: ${describeError(error)}`);
  }
  console.info(`[lifecycle] stopped in ${String(Date.now() - started)}ms`);
}

/**
 * SIGTERM and SIGINT start the sequence and exit when it ends; a second signal exits at once.
 * Idempotent: every service in a shared process calls it, and the handlers install once.
 */
export function installShutdown(): void {
  const state = lifecycle();
  if (state.installed) return;
  state.installed = true;
  const onSignal = (signal: NodeJS.Signals): void => {
    if (state.stopping !== null) {
      console.warn(`[lifecycle] ${signal} received again; exiting without waiting`);
      process.exit(1);
    }
    void shutdown(signal).then(() => process.exit(0));
  };
  process.on("SIGTERM", onSignal);
  process.on("SIGINT", onSignal);
}
