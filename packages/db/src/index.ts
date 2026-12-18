/**
 * SOT: database, drizzle-factory, db-connection, service-isolation, db-pool, pool-sizing
 * WHAT   A factory, not a client. Each service builds its own instance over its own schema.
 * WHY    Service isolation. There is no shared `db` object to import, so no service can
 *        read another's tables by accident - the type simply does not exist over there.
 *        The gateway does not depend on this package at all: its package.json has no line
 *        for it, which is a stronger guarantee than any lint rule.
 * HOW    createDb(schema) in the owning service. Migrations live with the service too.
 *        One pool per URL per process; `closeDatabases` ends them all on shutdown.
 * WHERE  services/<name>/src/db.ts, services/<name>/src/index.ts (shutdown), @foodos/auth
 */
import "server-only";

import { env } from "@foodos/env";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

// Env lives in @foodos/env. This package only builds clients.

/**
 * How long a query waits for a free connection before it fails. node-postgres defaults to
 * waiting forever, so an exhausted pool or an unreachable database turned every request into
 * a hang the caller could only learn about from its own timeout - while the service kept the
 * work queued long after anybody was waiting. Ten seconds is past every rpc deadline in the
 * registry, so this never fails a request that still had time to succeed.
 */
const CONNECT_TIMEOUT_MS = 10_000;

/** An idle connection is returned to the database after this, so a quiet service holds none. */
const IDLE_TIMEOUT_MS = 30_000;

const pools = new Map<string, Pool>();

function poolFor(url: string): Pool {
  const existing = pools.get(url);
  if (existing) return existing;
  const pool = new Pool({
    connectionString: url,
    max: env.databasePoolMax(),
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    idleTimeoutMillis: IDLE_TIMEOUT_MS,
  });
  /**
   * Without a listener, an error on an IDLE client - the database restarting, a proxy
   * dropping a quiet connection - is an unhandled 'error' event, and Node ends the process
   * for it. The pool has already discarded that client; the next query opens a fresh one.
   */
  pool.on("error", (error) => {
    console.error(`[db] idle connection lost: ${error.message}`);
  });
  pools.set(url, pool);
  return pool;
}

export function createDb<TSchema extends Record<string, unknown>>(
  schema: TSchema,
  url = env.databaseUrl(),
) {
  return drizzle(poolFor(url), { schema });
}

/**
 * Ends every pool this process opened, waiting for checked-out clients to be returned.
 * Idempotent: a second call finds nothing left to end. Called by the shutdown sequence
 * after in-flight work has drained, never before - ending a pool under a running handler
 * fails that handler's next query.
 */
export async function closeDatabases(): Promise<void> {
  const open = [...pools.values()];
  pools.clear();
  await Promise.all(open.map((pool) => pool.end()));
}

export * from "drizzle-orm";
