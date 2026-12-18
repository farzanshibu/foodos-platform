/**
 * SOT: qr-service, qr-queries, session-queries, card-queries, scan-recording
 * WHAT   The only code that reads or writes the qr service's tables.
 * WHY    Handlers hold rules, this holds storage. Every signature takes organizationId -
 *        except the one that resolves a public token, which is the operation that DISCOVERS
 *        an organisation and is documented as such below.
 * WHERE  services/qr/src/*.handlers.ts
 */
import "server-only";

import { and, desc, eq, inArray, lt, sql } from "drizzle-orm";

import { db, type Executor, type Tx } from "./db";
import { cardDesign, qrCode, qrScan, qrSession } from "./schema";

type Scope = { organizationId: string };

/**
 * One row per scan, then the counters moved by exactly what this scan changed.
 *
 * They used to be recomputed from the whole scan history - `count(*)` and
 * `count(distinct anonymous_id)` over every scan the code ever had - on every scan, so the
 * busiest table in a restaurant got slower to open the more it was used. Whether this device
 * is new to this code is one indexed lookup (qr_scan_anon_idx), asked before its own row
 * exists. The one thing given up: two FIRST scans from the same device landing in the same
 * instant can both count as unique. A recount could correct that; nothing else moves these
 * counters, so an increment stays exact otherwise.
 *
 * Takes a transaction: the scan row and the counters it moves are one fact, and only
 * `sessionService.open` writes them, together with the session the scan opened.
 */
async function recordScan(
  tx: Tx,
  args: { organizationId: string; qrCodeId: string; anonymousId: string | null; sessionId: string },
) {
  /** `count(distinct ...)` never counted a scan with no device id, so neither does this. */
  const firstFromDevice =
    args.anonymousId !== null &&
    (
      await tx
        .select({ id: qrScan.id })
        .from(qrScan)
        .where(and(eq(qrScan.qrCodeId, args.qrCodeId), eq(qrScan.anonymousId, args.anonymousId)))
        .limit(1)
    ).length === 0;

  await tx.insert(qrScan).values({
    id: crypto.randomUUID(),
    organizationId: args.organizationId,
    qrCodeId: args.qrCodeId,
    anonymousId: args.anonymousId,
    sessionId: args.sessionId,
  });

  const now = new Date();
  await tx
    .update(qrCode)
    .set({
      scanCount: sql`${qrCode.scanCount} + 1`,
      ...(firstFromDevice ? { uniqueScanCount: sql`${qrCode.uniqueScanCount} + 1` } : {}),
      lastScannedAt: now,
      updatedAt: now,
    })
    .where(eq(qrCode.id, args.qrCodeId));
}

function paged<T extends { createdAt: Date }>(rows: readonly T[], limit: number) {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : [...rows];
  return { items, nextCursor: hasMore ? (items.at(-1)?.createdAt.toISOString() ?? null) : null };
}

export const qrService = {
  /**
   * The one query in this codebase that is not scoped to an organisation, because it is the
   * query that FINDS one. A public token is global by construction - the person scanning it
   * has no session and no tenant yet. It is safe precisely because the token is ten
   * characters of CSPRNG output and reveals nothing about what it points at, and because the
   * only thing a caller can do with the result is open a session on that restaurant.
   */
  async byToken(token: string) {
    const [row] = await db.select().from(qrCode).where(eq(qrCode.token, token)).limit(1);
    return row ?? null;
  },

  async list(
    args: Scope & {
      limit: number;
      cursor: string | null;
      restaurantId?: string;
      branchId?: string;
      placeId?: string;
      type?: string;
      status?: string;
      id?: string;
    },
  ) {
    const filters = [eq(qrCode.organizationId, args.organizationId)];
    if (args.restaurantId !== undefined) filters.push(eq(qrCode.restaurantId, args.restaurantId));
    if (args.branchId !== undefined) filters.push(eq(qrCode.branchId, args.branchId));
    if (args.placeId !== undefined) filters.push(eq(qrCode.placeId, args.placeId));
    if (args.type !== undefined) filters.push(eq(qrCode.type, args.type));
    if (args.status !== undefined) filters.push(eq(qrCode.status, args.status));
    if (args.id !== undefined) filters.push(eq(qrCode.id, args.id));
    if (args.cursor !== null) filters.push(lt(qrCode.createdAt, new Date(args.cursor)));
    const rows = await db
      .select()
      .from(qrCode)
      .where(and(...filters))
      .orderBy(desc(qrCode.createdAt))
      .limit(args.limit + 1);
    return paged(rows, args.limit);
  },

  async byId(args: Scope & { id: string }) {
    const [row] = await db
      .select()
      .from(qrCode)
      .where(and(eq(qrCode.organizationId, args.organizationId), eq(qrCode.id, args.id)))
      .limit(1);
    return row ?? null;
  },

  /** Many codes by id, for a print sheet. Unordered; the caller puts them in its own order. */
  byIds(args: Scope & { ids: readonly string[] }) {
    if (args.ids.length === 0) return Promise.resolve([]);
    return db
      .select()
      .from(qrCode)
      .where(
        and(eq(qrCode.organizationId, args.organizationId), inArray(qrCode.id, [...args.ids])),
      );
  },

  async create(values: typeof qrCode.$inferInsert, run: Executor = db) {
    const [row] = await run.insert(qrCode).values(values).returning();
    return row ?? null;
  },

  /**
   * Many codes in one statement, so a print run is all there or not at all. One insert per
   * code used to leave the codes before a failure standing with no way to tell a re-run which
   * places already had one - so the re-run printed them a second code each.
   */
  createMany(values: ReadonlyArray<typeof qrCode.$inferInsert>) {
    if (values.length === 0) return Promise.resolve([]);
    return db
      .insert(qrCode)
      .values([...values])
      .returning();
  },

  async update(args: Scope & { id: string; patch: Partial<typeof qrCode.$inferInsert> }) {
    const [row] = await db
      .update(qrCode)
      .set({ ...args.patch, updatedAt: new Date() })
      .where(and(eq(qrCode.organizationId, args.organizationId), eq(qrCode.id, args.id)))
      .returning();
    return row ?? null;
  },

  async remove(args: Scope & { id: string }) {
    const [row] = await db
      .delete(qrCode)
      .where(and(eq(qrCode.organizationId, args.organizationId), eq(qrCode.id, args.id)))
      .returning({ id: qrCode.id });
    return row ?? null;
  },

  async recordOrder(args: Scope & { qrCodeId: string; revenuePaise: number }) {
    await db
      .update(qrCode)
      .set({
        orderCount: sql`${qrCode.orderCount} + 1`,
        revenuePaise: sql`${qrCode.revenuePaise} + ${args.revenuePaise}`,
        updatedAt: new Date(),
      })
      .where(and(eq(qrCode.organizationId, args.organizationId), eq(qrCode.id, args.qrCodeId)));
  },
};

export const sessionService = {
  async byId(args: Scope & { id: string }) {
    const [row] = await db
      .select()
      .from(qrSession)
      .where(and(eq(qrSession.organizationId, args.organizationId), eq(qrSession.id, args.id)))
      .limit(1);
    return row ?? null;
  },

  /**
   * A scan's whole footprint in one transaction: the session it opened, the scan row, and the
   * code's counters. Apart, a failure after the session committed left a guest holding a
   * session the code's numbers never counted - and a failure before it, numbers counting a
   * scan that opened nothing.
   */
  open(values: typeof qrSession.$inferInsert) {
    return db.transaction(async (tx) => {
      const [row] = await tx.insert(qrSession).values(values).returning();
      if (row === undefined) return null;
      await recordScan(tx, {
        organizationId: row.organizationId,
        qrCodeId: row.qrCodeId,
        anonymousId: row.anonymousId,
        sessionId: row.id,
      });
      return row;
    });
  },

  async update(args: Scope & { id: string; patch: Partial<typeof qrSession.$inferInsert> }) {
    const [row] = await db
      .update(qrSession)
      .set({ ...args.patch, updatedAt: new Date() })
      .where(and(eq(qrSession.organizationId, args.organizationId), eq(qrSession.id, args.id)))
      .returning();
    return row ?? null;
  },
};

export const cardService = {
  async list(args: Scope & { limit: number; cursor: string | null; id?: string; slug?: string }) {
    const filters = [eq(cardDesign.organizationId, args.organizationId)];
    if (args.id !== undefined) filters.push(eq(cardDesign.id, args.id));
    if (args.slug !== undefined) filters.push(eq(cardDesign.slug, args.slug));
    if (args.cursor !== null) filters.push(lt(cardDesign.createdAt, new Date(args.cursor)));
    const rows = await db
      .select()
      .from(cardDesign)
      .where(and(...filters))
      .orderBy(desc(cardDesign.updatedAt))
      .limit(args.limit + 1);
    return paged(rows, args.limit);
  },

  async byId(args: Scope & { id: string }) {
    const [row] = await db
      .select()
      .from(cardDesign)
      .where(and(eq(cardDesign.organizationId, args.organizationId), eq(cardDesign.id, args.id)))
      .limit(1);
    return row ?? null;
  },

  async bySlug(args: Scope & { slug: string }) {
    const [row] = await db
      .select()
      .from(cardDesign)
      .where(
        and(eq(cardDesign.organizationId, args.organizationId), eq(cardDesign.slug, args.slug)),
      )
      .limit(1);
    return row ?? null;
  },

  async create(values: typeof cardDesign.$inferInsert, run: Executor = db) {
    const [row] = await run.insert(cardDesign).values(values).returning();
    return row ?? null;
  },

  /**
   * A design and the code minted for it, in one transaction. Minted apart, a design the
   * database refused left its code behind: a live token no card would ever carry.
   */
  createWithCode(
    values: Omit<typeof cardDesign.$inferInsert, "qrCodeId">,
    code: typeof qrCode.$inferInsert,
  ) {
    return db.transaction(async (tx) => {
      const minted = await qrService.create(code, tx);
      if (minted === null) return null;
      return cardService.create({ ...values, qrCodeId: minted.id }, tx);
    });
  },

  async update(args: Scope & { id: string; patch: Partial<typeof cardDesign.$inferInsert> }) {
    const [row] = await db
      .update(cardDesign)
      .set({ ...args.patch, updatedAt: new Date() })
      .where(and(eq(cardDesign.organizationId, args.organizationId), eq(cardDesign.id, args.id)))
      .returning();
    return row ?? null;
  },

  async remove(args: Scope & { id: string }) {
    const [row] = await db
      .delete(cardDesign)
      .where(and(eq(cardDesign.organizationId, args.organizationId), eq(cardDesign.id, args.id)))
      .returning({ id: cardDesign.id });
    return row ?? null;
  },
};
