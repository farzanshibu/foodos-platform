/**
 * SOT: serve-rpc, consumer, queue-group, service-runtime, pull-consumer, rpc-backpressure,
 *      consumer-retry, poison-message
 * WHAT   The two ways a service receives work: rpc subscriptions and durable consumers.
 * WHY    Queue groups give you horizontal scale for free - start a second replica and the
 *        work splits. Durable consumers give you at-least-once for commands.
 * HOW    Nothing here is allowed to float. `decode` on hostile bytes throws, and a throw
 *        inside a detached async callback is an unhandled rejection that takes the process
 *        down and leaves the caller waiting for a reply that never comes. Every delivery
 *        runs inside a try, and the service hands in a pre-signed refusal to send when it
 *        could not produce one itself - only the service holds the signing secret.
 *        Both verbs are bounded. An rpc subscription runs at most `SERVICE_RPC_CONCURRENCY`
 *        requests per service at once, queues a few more, and refuses the rest with a signed
 *        SERVICE_UNAVAILABLE straight away. A consumer runs at most `concurrency` messages,
 *        keeps one key's messages in order, backs off exponentially on failure and terminates
 *        a message that can never succeed. Both register with the shutdown sequence
 *        (lifecycle.ts) and drain before the process exits.
 * WHERE  services/<name>/src/index.ts
 * NOTE   biome.json turns style/useNamingConvention off for THIS FILE. `durable_name`,
 *        `filter_subject`, `ack_policy`, `max_deliver`, `ack_wait` and `max_messages` are
 *        NATS JetStream's own config keys and go over the wire verbatim. biome.json takes no
 *        comments, so the reason lives here.
 */
import "server-only";

import { env } from "@foodos/env";
import {
  AckPolicy,
  type JetStreamClient,
  type JetStreamManager,
  type JsMsg,
} from "@nats-io/jetstream";
import type { Msg } from "@nats-io/transport-node";

import { connection, decode, encode, hold, js, jsm } from "./connection";
import { createGate, createKeyedRunner, describeError, type Gate, redeliveryDelay } from "./flow";
import { onStop } from "./lifecycle";

export type RpcHandler = (raw: unknown, subject: string) => Promise<unknown>;

/* ── rpc ─────────────────────────────────────────────────────────────────── */

/**
 * One gate per queue group - per service - shared by every subject it serves, because they
 * share one database pool and the point is to bound the work that reaches it. Past the
 * limit, a short line; past the line, a refusal. A request refused now can be retried by the
 * caller; one left queueing behind a full pool is answered after its caller gave up, which
 * spends the database on a reply nobody reads.
 */
const gates = new Map<string, Gate>();

function gateFor(queue: string): Gate {
  const existing = gates.get(queue);
  if (existing !== undefined) return existing;
  const limit = env.rpcConcurrency();
  const gate = createGate(limit, limit * 4);
  gates.set(queue, gate);
  return gate;
}

/**
 * At most one line per subject every few seconds while it is shedding, carrying the count.
 * Overload is exactly when a line per refused request would bury every other log line.
 */
const REFUSAL_LOG_EVERY_MS = 5_000;
const refusals = new Map<string, { count: number; loggedAt: number }>();

function noteRefusal(subject: string, gate: Gate): void {
  const now = Date.now();
  const seen = refusals.get(subject) ?? { count: 0, loggedAt: 0 };
  seen.count += 1;
  refusals.set(subject, seen);
  if (now - seen.loggedAt < REFUSAL_LOG_EVERY_MS) return;
  console.warn(
    `[rpc] ${subject} at capacity: refused ${String(seen.count)} since last report (${String(gate.active)} running, ${String(gate.waiting)} queued)`,
  );
  seen.count = 0;
  seen.loggedAt = now;
}

function respond(message: Msg, subject: string, reply: unknown): void {
  try {
    message.respond(encode(reply));
  } catch (failure) {
    // The caller has already given up or the connection is gone. Nothing to send to.
    console.error(`[rpc] ${subject} could not reply: ${describeError(failure)}`);
  }
}

/**
 * Subscribe to an rpc subject in a queue group. Returns a stop function that drains the
 * subscription and waits for the requests it already accepted; the shutdown sequence calls
 * the same function, so calling it yourself is optional.
 */
export async function serveRpc(args: {
  subject: string;
  queue: string;
  handler: RpcHandler;
  /** Coded refusal for bytes that never became a reply. Built and signed by the service. */
  unreadable: unknown;
  /**
   * The refusal for a request turned away at capacity, bound to that request so the caller
   * reads SERVICE_UNAVAILABLE rather than a reply to somebody else. Built and signed by the
   * service; `unreadable` is sent when it is absent.
   */
  overloaded?: (raw: unknown) => unknown;
}): Promise<() => Promise<void>> {
  /** A subscription is in use for as long as it exists, so its connection is never idle. */
  const release = hold();
  let nc: Awaited<ReturnType<typeof connection>>;
  try {
    nc = await connection();
  } catch (error) {
    release();
    throw error;
  }
  const gate = gateFor(args.queue);
  const inFlight = new Set<Promise<void>>();

  const subscription = nc.subscribe(args.subject, {
    queue: args.queue,
    callback: (error, message) => {
      if (error) {
        console.error(`[rpc] ${args.subject} subscription error: ${describeError(error)}`);
        return;
      }
      const admitted = gate.enter();
      if (admitted === null) {
        let refusal: unknown = args.unreadable;
        try {
          if (args.overloaded !== undefined) refusal = args.overloaded(decode(message.data));
        } catch {
          // Unreadable bytes get the unreadable refusal; they were never going to run.
        }
        noteRefusal(args.subject, gate);
        respond(message, args.subject, refusal);
        return;
      }
      const work = (async () => {
        const leave = await admitted;
        const started = Date.now();
        try {
          const reply = await args.handler(decode(message.data), message.subject);
          respond(message, args.subject, reply);
        } catch (failure) {
          console.error(
            `[rpc] ${args.subject} failed after ${String(Date.now() - started)}ms: ${describeError(failure)}`,
          );
          respond(message, args.subject, args.unreadable);
        } finally {
          leave();
        }
      })();
      inFlight.add(work);
      void work.finally(() => inFlight.delete(work));
    },
  });

  let stopping: Promise<void> | undefined;
  const stop = (): Promise<void> => {
    stopping ??= (async () => {
      unregister();
      // No new deliveries; whatever the server already sent is still handed to the callback.
      await subscription.drain().catch(() => undefined);
      while (inFlight.size > 0) await Promise.allSettled([...inFlight]);
      release();
    })();
    return stopping;
  };
  const unregister = onStop(stop);
  return stop;
}

/* ── Durable consumers ───────────────────────────────────────────────────── */

/**
 * Thrown by a consumer handler for a message that can never succeed - a refusal that a
 * redelivery would only repeat. The message is terminated at once instead of being retried
 * `MAX_DELIVER` times over two minutes. Anything else thrown is treated as transient.
 */
export class TerminalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TerminalError";
  }
}

/**
 * Eight deliveries, backing off from one second to a minute between them: a little over two
 * minutes in all. Enough to ride out a database failover or a vendor's bad minute, which a
 * flat two seconds times five (the old policy) burned through in ten.
 */
export const MAX_DELIVER = 8;
const RETRY_BASE_MS = 1_000;
const RETRY_CAP_MS = 60_000;

/** How long the server waits for an ack before it assumes the consumer died. */
const ACK_WAIT_MS = 30_000;

/** Well inside ACK_WAIT_MS: a handler still working is told apart from one that died. */
const WORKING_EVERY_MS = 10_000;

const NANOS_PER_MS = 1_000_000;

type ConsumerSettings = {
  readonly durable_name: string;
  readonly filter_subject: string;
  readonly max_deliver: number;
  readonly ack_wait: number;
};

/**
 * Creates the durable, or brings an existing one up to date.
 *
 * `consumers.add` with an existing durable succeeds only when the config is identical, so the
 * old `catch {}` swallowed two very different things: "already exists, but with last
 * release's retry policy", which left the change silently unapplied forever, and "the stream
 * does not exist", which surfaced a line later as a less useful error from `consumers.get`.
 */
async function ensureConsumer(
  manager: JetStreamManager,
  stream: string,
  settings: ConsumerSettings,
): Promise<void> {
  try {
    await manager.consumers.add(stream, { ...settings, ack_policy: AckPolicy.Explicit });
    return;
  } catch (addError) {
    let current: Awaited<ReturnType<JetStreamManager["consumers"]["info"]>>;
    try {
      current = await manager.consumers.info(stream, settings.durable_name);
    } catch {
      throw addError;
    }
    const drifted =
      current.config.filter_subject !== settings.filter_subject ||
      current.config.max_deliver !== settings.max_deliver ||
      current.config.ack_wait !== settings.ack_wait;
    if (!drifted) return;
    await manager.consumers.update(stream, settings.durable_name, {
      filter_subject: settings.filter_subject,
      max_deliver: settings.max_deliver,
      ack_wait: settings.ack_wait,
    });
    console.info(`[consume] ${settings.durable_name} updated to the current consumer config`);
  }
}

export type ConsumeArgs = {
  stream: string;
  durable: string;
  filterSubject: string;
  handler: (raw: unknown, subject: string) => Promise<void>;
  /**
   * How many messages run at once. Defaults to one, which keeps the whole stream in order -
   * the right default for commands, whose handlers dedupe by check-then-skip and would race
   * a twin running beside them. Raise it only for a handler that is safe out of order.
   */
  concurrency?: number;
  /**
   * Messages with the same key run one after another, in stream order, however high
   * `concurrency` is; null means no ordering constraint. Read off bytes nothing has verified
   * yet, so it may only ever decide scheduling, never anything about trust.
   */
  orderingKey?: (raw: unknown, subject: string) => string | null;
};

/**
 * Durable consumer for commands and events. The handler must be idempotent: at-least-once
 * means it will occasionally see the same message twice.
 *
 * Resolves once the consumer exists and is pulling, so a service can `await` it and fail at
 * boot - a missing stream is a startup error, not a silent consumer. The loop itself runs in
 * the background until the shutdown sequence stops it.
 */
export async function consume(args: ConsumeArgs): Promise<void> {
  const release = hold();
  const concurrency = Math.max(1, args.concurrency ?? 1);
  const settings: ConsumerSettings = {
    durable_name: args.durable,
    filter_subject: args.filterSubject,
    max_deliver: MAX_DELIVER,
    ack_wait: ACK_WAIT_MS * NANOS_PER_MS,
  };

  /**
   * How many messages the client pulls ahead. The library's default is a hundred, and with
   * a serial handler that was the bug: ack_wait starts at delivery, not when the handler gets
   * to a message, so with a hundred buffered behind a slow vendor call the tail of the batch
   * timed out while still waiting, was redelivered underneath its own first copy, and burned
   * its delivery count without ever having run. Two per slot keeps the next one ready.
   */
  const pull = { max_messages: concurrency * 2 };
  let consumer: Awaited<ReturnType<JetStreamClient["consumers"]["get"]>>;
  let messages: Awaited<ReturnType<typeof consumer.consume>>;
  try {
    await ensureConsumer(await jsm(), args.stream, settings);
    consumer = await (await js()).consumers.get(args.stream, args.durable);
    messages = await consumer.consume(pull);
  } catch (error) {
    release();
    throw error;
  }
  const runner = createKeyedRunner(concurrency);
  let stopping = false;

  const loop = (async () => {
    while (!stopping) {
      try {
        for await (const message of messages) {
          let raw: unknown;
          try {
            raw = decode(message.data);
          } catch (error) {
            terminate(args, message, `undecodable: ${describeError(error)}`, 0);
            continue;
          }
          await runner.run(orderingKeyOf(args, raw, message.subject), () =>
            settle(args, message, raw),
          );
        }
      } catch (error) {
        console.error(`[consume] ${args.durable} stopped pulling: ${describeError(error)}`);
      }
      if (stopping) break;
      // The iterator ended without being asked to. Open it again rather than going deaf.
      await new Promise((resolve) => setTimeout(resolve, RETRY_BASE_MS));
      try {
        messages = await consumer.consume(pull);
        console.info(`[consume] ${args.durable} resumed pulling`);
      } catch (error) {
        console.error(`[consume] ${args.durable} could not resume: ${describeError(error)}`);
      }
    }
  })();

  onStop(async () => {
    stopping = true;
    // Stops pulling. Messages already pulled but not yet run are redelivered after ack_wait.
    await messages.close().catch(() => undefined);
    await loop;
    await runner.idle();
    release();
  });
}

/** A key function that throws costs the message its ordering, never its delivery. */
function orderingKeyOf(args: ConsumeArgs, raw: unknown, subject: string): string | null {
  try {
    return args.orderingKey?.(raw, subject) ?? null;
  } catch {
    return null;
  }
}

function terminate(args: ConsumeArgs, message: JsMsg, reason: string, elapsedMs: number): void {
  message.term(reason.slice(0, 200));
  console.error(
    `[consume] ${args.durable} ${message.subject} seq=${String(message.seq)} terminated after delivery ${String(message.info.deliveryCount)} (${String(elapsedMs)}ms): ${reason}`,
  );
}

/** Runs one message and acks, retries or terminates it. Never throws. */
async function settle(args: ConsumeArgs, message: JsMsg, raw: unknown): Promise<void> {
  const started = Date.now();
  // Tells the server this message is still being worked on, so a slow handler is not
  // redelivered to a second worker while the first is still running it.
  const heartbeat = setInterval(() => {
    try {
      message.working();
    } catch {
      // The connection is going away; the server redelivers after ack_wait regardless.
    }
  }, WORKING_EVERY_MS);
  heartbeat.unref();
  try {
    await args.handler(raw, message.subject);
    message.ack();
  } catch (error) {
    const elapsed = Date.now() - started;
    const attempt = message.info.deliveryCount;
    if (error instanceof TerminalError) {
      terminate(args, message, error.message, elapsed);
    } else if (attempt >= MAX_DELIVER) {
      terminate(args, message, `gave up: ${describeError(error)}`, elapsed);
    } else {
      const delay = redeliveryDelay(attempt, { baseMs: RETRY_BASE_MS, capMs: RETRY_CAP_MS });
      message.nak(delay);
      console.error(
        `[consume] ${args.durable} ${message.subject} seq=${String(message.seq)} delivery ${String(attempt)}/${String(MAX_DELIVER)} failed after ${String(elapsed)}ms, retrying in ${String(delay)}ms: ${describeError(error)}`,
      );
    }
  } finally {
    clearInterval(heartbeat);
  }
}
