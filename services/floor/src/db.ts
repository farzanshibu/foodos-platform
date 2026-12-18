import "server-only";

import { createDb } from "@foodos/db";

import * as schema from "./schema";

export const db = createDb(schema);

/**
 * An open transaction, derived from the client rather than spelled out from drizzle's
 * generics, so it can never disagree with the schema `db` was built over.
 */
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Whatever a storage function writes through: the pool on its own, or a transaction a
 * caller opened so several writes land together or not at all.
 */
export type Executor = typeof db | Tx;
