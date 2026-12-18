/**
 * SOT: crm-phone-sql-assertions, phone-normalisation-sql-parity
 * WHAT   Runs the SQL copy of `normalizePhone` and `phoneKey` - the two pg_temp functions in
 *        services/crm/drizzle/0004_one_diner_per_phone.sql - against the TypeScript over the
 *        same vectors, on a real Postgres. Run with
 *        `tsx --conditions=react-server tests/crm-phone-sql.test.ts`. It needs DATABASE_URL and
 *        a reachable database; without one it prints SKIP and passes.
 * WHY    That migration rewrote every stored phone and merged the diners whose phones
 *        collided. If the SQL and the TypeScript disagree on one spelling, the migration
 *        stored a phone the service will never look up again: a diner whose next visit makes a
 *        brand-new profile beside the old one, which is the split the migration was for.
 * HOW    The functions are read out of the migration file itself, not copied, and created
 *        inside one transaction that is rolled back - pg_temp objects only, no table is read or
 *        written - so pointing this at a development database is harmless. If
 *        DEFAULT_DIALLING_CODE ever changes, this fails on purpose: stored phones need a new
 *        migration, not just new code.
 * WHERE  packages/contracts/src/phone.ts, services/crm/src/crm-rules.ts,
 *        services/crm/drizzle/0004_one_diner_per_phone.sql
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { normalizePhone } from "../packages/contracts/src/index";
import { closeDatabases, createDb, sql, TransactionRollbackError } from "../packages/db/src/index";
import { env } from "../packages/env/src/index";
import { phoneKey } from "../services/crm/src/crm-rules";

const MIGRATION = new URL("../services/crm/drizzle/0004_one_diner_per_phone.sql", import.meta.url);

/** Every shape phone.test.ts pins, and the edges where the two languages could part. */
const VECTORS = [
  "+919876543210",
  "919876543210",
  "09876543210",
  "9876543210",
  "0091 98765 43210",
  " +91-98765-43210 ",
  "+447700900123",
  "00447700900123",
  "4842345",
  "123456789012345",
  "9123456789",
  "",
  "  -  ",
  "+",
  "00",
  "0",
  "+0",
  "+00 44 7700",
  "0000000000",
  "00000000000",
  "01234567890",
  "091 98765 43210",
  "91 98765 43210",
  "9198765432",
  "919876543210 ext 5",
  "(+91) 98765-43210",
  "+(91) 98765 43210",
  "x+919876543210",
  "phone: 98765 43210",
  /** Whitespace String.prototype.trim removes before the "+" is looked for. */
  " +447700900123",
  "　+44 7700 900123",
  "﻿+447700900123",
  "\t\n+44 7700 900123\r\n",
  " +447700900123",
  "  +447700900123",
  /** Characters trim keeps, so the "+" after them does not count. */
  "​+447700900123",
  "᠎+447700900123",
  "\u0085+447700900123",
  /** Digits that are not ASCII digits are not digits to either side. */
  "０９８７６５４３２１０",
  "٩٨٧٦٥٤٣٢١٠",
];

type Row = Record<string, unknown>;

function textOrNull(row: Row | undefined, column: string): string | null {
  const value = row?.[column];
  if (value === null || typeof value === "string") return value;
  throw new Error(`${column} came back as ${typeof value}`);
}

async function main() {
  let url: string;
  try {
    url = env.databaseUrl();
  } catch {
    console.log("SKIP  DATABASE_URL is not set - the SQL phone vectors were not run");
    return;
  }

  const statements = readFileSync(MIGRATION, "utf8")
    .split("--> statement-breakpoint")
    .filter((chunk) => chunk.includes("CREATE FUNCTION pg_temp."));
  assert.equal(statements.length, 2, "both phone functions are in the migration");

  const db = createDb({}, url);
  const failures: string[] = [];
  try {
    await db.execute(sql`select 1`);
  } catch (error) {
    console.log(`SKIP  no database answered (${error instanceof Error ? error.message : error})`);
    await closeDatabases();
    return;
  }

  try {
    await db.transaction(async (tx) => {
      for (const statement of statements) await tx.execute(sql.raw(statement));
      for (const raw of VECTORS) {
        const result = await tx.execute(
          sql`select pg_temp.crm_normalize_phone(${raw}) as normalised, pg_temp.crm_phone_key(${raw}) as key`,
        );
        const row = result.rows[0];
        const normalised = textOrNull(row, "normalised");
        const key = textOrNull(row, "key");
        if (normalised !== normalizePhone(raw)) {
          failures.push(
            `normalize ${JSON.stringify(raw)}: sql ${normalised}, ts ${normalizePhone(raw)}`,
          );
        }
        if (key !== phoneKey(raw)) {
          failures.push(`key ${JSON.stringify(raw)}: sql ${key}, ts ${phoneKey(raw)}`);
        }
      }
      /** Nothing here is kept: the functions were only ever this transaction's. */
      tx.rollback();
    });
  } catch (error) {
    if (!(error instanceof TransactionRollbackError)) throw error;
  } finally {
    await closeDatabases();
  }

  for (const failure of failures) console.error(`FAIL  ${failure}`);
  console.log(`\n${VECTORS.length * 2 - failures.length}/${VECTORS.length * 2} SQL vectors agree`);
  if (failures.length > 0) process.exit(1);
}

await main();
