/**
 * SOT: nats, nats-connection, transport-connection, jetstream-client, idle-close, bus-health
 * WHAT   One NATS connection per process, plus the JetStream handles.
 * WHY    Connections are expensive and Next.js hot-reloads modules; a global keeps dev
 *        from opening a connection per edit.
 * HOW    nats.js v3 splits the client: `connect` from the node transport, `jetstream` and
 *        `jetstreamManager` from the JetStream module. This file is the only place that
 *        knows that. Swapping to another broker means rewriting this file and request.ts.
 *        Whether an unused connection is given back is a runtime decision (`natsIdleCloseMs`
 *        in @foodos/env), and a connection something is still using is never given back.
 * WHERE  @foodos/transport/*, services/*, scripts/bootstrap-streams.ts
 */
import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";
import { env } from "@foodos/env";

import {
  type JetStreamClient,
  type JetStreamManager,
  jetstream,
  jetstreamManager,
} from "@nats-io/jetstream";
import {
  connect,
  credsAuthenticator,
  type NatsConnection,
  nkeyAuthenticator,
} from "@nats-io/transport-node";

import { describeError } from "./flow";

/** What the idle clock knows: how many callers are using the shared connection right now. */
type IdleState = { holds: number; timer: ReturnType<typeof setTimeout> | undefined };

/** One open connection, as a readiness probe sees it. */
export type BusLink = { readonly name: string; connected: boolean };

/**
 * Declared rather than asserted. Next.js re-evaluates modules on every hot reload, so
 * without this the dev server opens a new NATS connection per edit.
 */
declare global {
  var __foodosNats: Promise<NatsConnection> | undefined;
  var __foodosNatsScoped: Map<string, Promise<NatsConnection>> | undefined;
  var __foodosNatsIdle: IdleState | undefined;
  var __foodosNatsLinks: Map<NatsConnection, BusLink> | undefined;
}

/**
 * Run code inside a scope and every `connection()` it makes - including from callbacks and
 * awaits it starts - opens its own named connection instead of sharing the process one.
 *
 * Why this exists: a hosted bus caps subscriptions per connection, and several services in
 * one process would otherwise pile all of theirs onto a single connection and silently lose
 * the ones past the cap. The cap is per connection, so a connection per service stays under it.
 */
export const connectionScope = new AsyncLocalStorage<string>();

export const natsUrl = env.natsUrl;

/* ── Idle close ──────────────────────────────────────────────────────────── */

/**
 * The idle close used to be a fixed fifteen seconds after the last `connection()` call, in
 * every process, and that was wrong in three ways at once:
 *
 *  - A service run on its own (`pnpm --filter … dev`, the `start` script) uses the shared
 *    connection, calls `connection()` once at boot to subscribe, and never again unless a
 *    handler emits an event. Fifteen quiet seconds later the timer drained the connection and
 *    every subscription on it: the service stayed up, logged nothing, and answered nothing.
 *  - The gateway's live cart stream holds a subscription for as long as a phone watches a
 *    basket. Fifteen seconds without another request drained it, and every open phone fell
 *    into a reconnect loop - each lap a fresh NATS handshake and a full cart read.
 *  - A long-lived gateway with bursty traffic paid a reconnect and an auth handshake on the
 *    first request after every quiet spell, for no saving at all.
 *
 * Now the window comes from the runtime (`env.natsIdleCloseMs`: kept forever in a long-lived
 * process, fifteen seconds in a serverless one), and anything using the connection - a
 * request in flight, a live subscription, a consumer - holds it open for as long as it does.
 * The clock only starts when the last hold is released.
 */
let idleCloseMs: number | undefined;

function idleWindow(): number {
  idleCloseMs ??= env.natsIdleCloseMs();
  return idleCloseMs;
}

function idleState(): IdleState {
  globalThis.__foodosNatsIdle ??= { holds: 0, timer: undefined };
  return globalThis.__foodosNatsIdle;
}

function disarm(state: IdleState): void {
  if (state.timer === undefined) return;
  clearTimeout(state.timer);
  state.timer = undefined;
}

function arm(state: IdleState): void {
  disarm(state);
  const windowMs = idleWindow();
  if (windowMs === 0) return;
  state.timer = setTimeout(() => {
    state.timer = undefined;
    if (state.holds > 0) return;
    const pending = globalThis.__foodosNats;
    globalThis.__foodosNats = undefined;
    void pending?.then((nc) => nc.drain()).catch(() => undefined);
  }, windowMs);
  state.timer.unref();
}

/**
 * Marks the shared connection as in use until the returned function is called; calling it
 * twice releases once. A scoped connection (one service of several in a process) is never
 * idle-closed, so holding it is a no-op.
 */
export function hold(): () => void {
  if (connectionScope.getStore() !== undefined) return () => undefined;
  const state = idleState();
  state.holds += 1;
  disarm(state);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    state.holds -= 1;
    if (state.holds === 0) arm(state);
  };
}

/** `work` with the connection held for exactly as long as it runs. */
export async function holding<T>(work: () => Promise<T>): Promise<T> {
  const release = hold();
  try {
    return await work();
  } finally {
    release();
  }
}

/* ── The connection itself ───────────────────────────────────────────────── */

/**
 * Not `async`: it hands back the one shared promise rather than awaiting and re-wrapping it.
 * The seed is this process's identity on the bus; infra/nats/auth.conf says which subjects
 * that identity may use. `inboxPrefix` scopes replies to this process, so a compromised
 * service cannot subscribe to the gateway's inbox and read every answer crossing the bus.
 *
 * A connection that closes - drained when idle, or closed by the server - is forgotten the
 * moment it does, so the next caller opens a fresh one instead of being handed a dead one.
 */
export function connection(): Promise<NatsConnection> {
  const scope = connectionScope.getStore();
  if (scope === undefined) {
    const existing = globalThis.__foodosNats;
    if (existing !== undefined) return existing;
    const pending: Promise<NatsConnection> = open(env.natsUser()).then(
      (nc) => {
        void nc.closed().then(() => {
          if (globalThis.__foodosNats === pending) globalThis.__foodosNats = undefined;
        });
        return nc;
      },
      // A failed connect must not be cached, or every later request replays the same failure.
      (error: unknown) => {
        if (globalThis.__foodosNats === pending) globalThis.__foodosNats = undefined;
        throw error;
      },
    );
    globalThis.__foodosNats = pending;
    // Opened by somebody not holding it: start its idle clock, or it would never be returned.
    const state = idleState();
    if (state.holds === 0) arm(state);
    return pending;
  }
  globalThis.__foodosNatsScoped ??= new Map();
  const scoped = globalThis.__foodosNatsScoped;
  const existing = scoped.get(scope);
  if (existing !== undefined) return existing;
  const pending: Promise<NatsConnection> = open(`${env.natsUser()}-${scope}`, true).then(
    (nc) => {
      void nc.closed().then(() => {
        if (scoped.get(scope) === pending) scoped.delete(scope);
      });
      return nc;
    },
    (error: unknown) => {
      if (scoped.get(scope) === pending) scoped.delete(scope);
      throw error;
    },
  );
  scoped.set(scope, pending);
  return pending;
}

/**
 * One connect attempt per DNS answer, retried a few times. A hosted bus's name resolves to
 * several addresses and an occasional one fails the TLS name check (ERR_TLS_CERT_ALTNAME_INVALID),
 * so a single failed dial is not the bus being down; the next attempt draws another address.
 */
async function open(name: string, patient = false): Promise<NatsConnection> {
  const seed = env.natsNkeySeed();
  const creds = env.natsCreds();
  // exactOptionalPropertyTypes: an absent credential is an absent key, never `undefined`.
  const auth =
    creds !== null
      ? { authenticator: credsAuthenticator(new TextEncoder().encode(creds)) }
      : seed !== null
        ? { authenticator: nkeyAuthenticator(new TextEncoder().encode(seed)) }
        : {};
  const attempts = patient ? 60 : 6;
  let last: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const nc = await connect({
        servers: natsUrl(),
        name,
        inboxPrefix: `_INBOX.${name}`,
        maxReconnectAttempts: -1,
        reconnectTimeWait: 500,
        // Keep dialling the configured name rather than peers the bus advertises by address.
        ignoreClusterUpdates: true,
        timeout: 5_000,
        ...auth,
      });
      watch(nc, name);
      return nc;
    } catch (error) {
      last = error;
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
  throw last;
}

/**
 * Tracks whether a connection is currently up, for readiness, and says so in one line when
 * it drops or comes back - the reconnect itself is automatic and was otherwise silent, which
 * made "every call timed out for twenty seconds" impossible to tell apart from a slow service.
 */
function watch(nc: NatsConnection, name: string): void {
  globalThis.__foodosNatsLinks ??= new Map();
  const links = globalThis.__foodosNatsLinks;
  const link: BusLink = { name, connected: true };
  links.set(nc, link);
  void nc.closed().then(() => links.delete(nc));
  void (async () => {
    try {
      for await (const status of nc.status()) {
        if (status.type === "disconnect") {
          link.connected = false;
          console.warn(`[nats] ${name} disconnected from ${status.server}; reconnecting`);
        } else if (status.type === "reconnect") {
          link.connected = true;
          console.info(`[nats] ${name} reconnected to ${status.server}`);
        }
      }
    } catch (error) {
      console.warn(`[nats] ${name} status stream ended: ${describeError(error)}`);
    }
  })();
}

/** Every connection this process has open, and whether each is up right now. */
export function busLinks(): readonly BusLink[] {
  return [...(globalThis.__foodosNatsLinks?.values() ?? [])].map((link) => ({ ...link }));
}

/* ── JetStream handles ───────────────────────────────────────────────────── */

/**
 * One client per connection. `jetstream()` is only an object, but `jetstreamManager()` makes
 * an account-info round trip to prove JetStream is enabled, so building either per call put a
 * bus round trip in front of every consumer setup for nothing. Keyed weakly, so a connection
 * that closes takes its handles with it.
 */
const clients = new WeakMap<NatsConnection, JetStreamClient>();
const managers = new WeakMap<NatsConnection, Promise<JetStreamManager>>();

export async function js(): Promise<JetStreamClient> {
  const nc = await connection();
  const existing = clients.get(nc);
  if (existing !== undefined) return existing;
  const client = jetstream(nc);
  clients.set(nc, client);
  return client;
}

export async function jsm(): Promise<JetStreamManager> {
  const nc = await connection();
  const existing = managers.get(nc);
  if (existing !== undefined) return existing;
  const manager = jetstreamManager(nc).catch((error: unknown) => {
    managers.delete(nc);
    throw error;
  });
  managers.set(nc, manager);
  return manager;
}

export async function closeConnection(): Promise<void> {
  disarm(idleState());
  const all = [globalThis.__foodosNats, ...(globalThis.__foodosNatsScoped?.values() ?? [])];
  globalThis.__foodosNats = undefined;
  globalThis.__foodosNatsScoped = undefined;
  await Promise.all(
    all.map(async (pending) => {
      const nc = await pending?.catch(() => undefined);
      if (nc !== undefined && !nc.isClosed() && !nc.isDraining()) await nc.drain();
    }),
  );
}

/* ── Codec ───────────────────────────────────────────────────────────────── */

/** Stateless, so one of each serves every message instead of one per message. */
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const encode = (value: unknown): Uint8Array => encoder.encode(JSON.stringify(value));

export const decode = <T>(data: Uint8Array): T => JSON.parse(decoder.decode(data)) as T;
