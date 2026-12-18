/**
 * SOT: floor-service, table-queries, parameter-queries, section-queries
 * WHAT   The only code that reads or writes the floor service's tables.
 * WHY    Handlers hold rules, this holds storage. Every signature takes organizationId, so
 *        there is no function here capable of a cross-tenant query.
 * WHERE  services/floor/src/*.handlers.ts
 */
import "server-only";

import { ServiceError } from "@foodos/contracts";
import { and, asc, count, desc, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";

import { db, type Executor, type Tx } from "./db";
import { type Assignment, assignmentRows } from "./parameter-rows";
import { parameterDefinition, place, placeParameterValue, section } from "./schema";

type Scope = { organizationId: string };

/**
 * Parameter values written for places, all in one statement, inside the caller's transaction.
 *
 * Every place and every definition is first confirmed to be this organisation's, in the same
 * transaction as the write. A foreign id is REFUSED, not skipped: the foreign key only proves
 * a row exists somewhere, so a place id from another tenant used to be written - stamped with
 * the caller's organisation - beside a table the caller cannot see. Refusing keeps the reply
 * honest (a bulk edit either did what it said for every id or did nothing) and matches how an
 * unknown definition was already refused. An organisation never changes on a place or a
 * definition, and a place deleted in the meantime still fails the foreign key, so no lock is
 * needed between the check and the write.
 *
 * Upsert on (place, definition): assigning a value twice is an edit, not a second row.
 * `excluded` is the row this statement tried to insert, so each conflicting pair takes its
 * own new value rather than one shared one.
 */
async function writeAssignments(
  tx: Tx,
  args: Scope & { placeIds: readonly string[]; entries: readonly Assignment[] },
) {
  const rows = assignmentRows(args);
  if (rows.length === 0) return;

  const placeIds = [...new Set(rows.map((row) => row.placeId))];
  const ownPlaces = await tx
    .select({ id: place.id })
    .from(place)
    .where(and(eq(place.organizationId, args.organizationId), inArray(place.id, placeIds)));
  if (ownPlaces.length !== placeIds.length) {
    throw new ServiceError("NOT_FOUND", "One of those tables was not found.");
  }

  const definitionIds = [...new Set(rows.map((row) => row.definitionId))];
  const ownDefinitions = await tx
    .select({ id: parameterDefinition.id })
    .from(parameterDefinition)
    .where(
      and(
        eq(parameterDefinition.organizationId, args.organizationId),
        inArray(parameterDefinition.id, definitionIds),
      ),
    );
  if (ownDefinitions.length !== definitionIds.length) {
    throw new ServiceError("NOT_FOUND", "That table parameter does not exist.");
  }

  await tx
    .insert(placeParameterValue)
    .values(rows)
    .onConflictDoUpdate({
      target: [placeParameterValue.placeId, placeParameterValue.definitionId],
      set: {
        value: sql`excluded.${sql.identifier(placeParameterValue.value.name)}`,
        updatedAt: new Date(),
      },
    });
}

function paged<T extends { createdAt: Date }>(rows: readonly T[], limit: number) {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : [...rows];
  return { items, nextCursor: hasMore ? (items.at(-1)?.createdAt.toISOString() ?? null) : null };
}

export const sectionService = {
  async list(args: Scope & { limit: number; cursor: string | null; branchId?: string }) {
    const filters = [eq(section.organizationId, args.organizationId)];
    if (args.branchId !== undefined) filters.push(eq(section.branchId, args.branchId));
    if (args.cursor !== null) filters.push(lt(section.createdAt, new Date(args.cursor)));
    const rows = await db
      .select()
      .from(section)
      .where(and(...filters))
      .orderBy(asc(section.floor), asc(section.sortOrder))
      .limit(args.limit + 1);
    return paged(rows, args.limit);
  },

  /** Places per section and kind, as rows; the handler folds them into the DTO's counts. */
  async placeCounts(args: Scope & { sectionIds: readonly string[] }) {
    if (args.sectionIds.length === 0) return [];
    const rows = await db
      .select({ sectionId: place.sectionId, kind: place.kind, value: count() })
      .from(place)
      .where(
        and(
          eq(place.organizationId, args.organizationId),
          inArray(place.sectionId, [...args.sectionIds]),
        ),
      )
      .groupBy(place.sectionId, place.kind);
    return rows.flatMap((row) =>
      row.sectionId === null
        ? []
        : [{ sectionId: row.sectionId, kind: row.kind, value: row.value }],
    );
  },

  /** The natural key the unique index enforces, asked first so a clash is a sentence. */
  async byName(args: Scope & { branchId: string; name: string; floor: number }) {
    const [row] = await db
      .select()
      .from(section)
      .where(
        and(
          eq(section.organizationId, args.organizationId),
          eq(section.branchId, args.branchId),
          eq(section.name, args.name),
          eq(section.floor, args.floor),
        ),
      )
      .limit(1);
    return row ?? null;
  },

  async create(values: typeof section.$inferInsert) {
    const [row] = await db.insert(section).values(values).returning();
    return row ?? null;
  },

  async update(args: Scope & { id: string; patch: Partial<typeof section.$inferInsert> }) {
    const [row] = await db
      .update(section)
      .set({ ...args.patch, updatedAt: new Date() })
      .where(and(eq(section.organizationId, args.organizationId), eq(section.id, args.id)))
      .returning();
    return row ?? null;
  },

  async remove(args: Scope & { id: string }) {
    const [row] = await db
      .delete(section)
      .where(and(eq(section.organizationId, args.organizationId), eq(section.id, args.id)))
      .returning({ id: section.id });
    return row ?? null;
  },
};

export const placeService = {
  async list(
    args: Scope & {
      limit: number;
      cursor: string | null;
      branchId?: string;
      sectionId?: string | null;
      id?: string;
      status?: string;
      kind?: string;
      minCapacity?: number;
    },
  ) {
    const filters = [eq(place.organizationId, args.organizationId)];
    if (args.branchId !== undefined) filters.push(eq(place.branchId, args.branchId));
    if (args.sectionId === null) filters.push(isNull(place.sectionId));
    else if (args.sectionId !== undefined) filters.push(eq(place.sectionId, args.sectionId));
    if (args.id !== undefined) filters.push(eq(place.id, args.id));
    if (args.status !== undefined) filters.push(eq(place.status, args.status));
    if (args.kind !== undefined) filters.push(eq(place.kind, args.kind));
    if (args.minCapacity !== undefined) filters.push(gte(place.capacity, args.minCapacity));
    /**
     * The cursor is an offset, not a timestamp. Places are read in grid order, and a grid is
     * one INSERT, so a whole screen shares one `created_at`: a timestamp cursor over rows
     * sorted by row letter skipped or repeated seats at every page boundary. An offset over a
     * total order (the id breaks every tie) pages correctly; an unreadable cursor starts over.
     */
    const offset = args.cursor === null ? 0 : Math.max(0, Number.parseInt(args.cursor, 10) || 0);
    const rows = await db
      .select()
      .from(place)
      .where(and(...filters))
      /**
       * Grid order, then label. Postgres sorts nulls last on ASC, so a place with no
       * coordinate lands after the grid rather than in front of row A - which is also the
       * order the seat map wants to draw them in.
       */
      .orderBy(asc(place.rowLabel), asc(place.columnNumber), asc(place.label), asc(place.id))
      .limit(args.limit + 1)
      .offset(offset);
    const hasMore = rows.length > args.limit;
    return {
      items: hasMore ? rows.slice(0, args.limit) : rows,
      nextCursor: hasMore ? String(offset + args.limit) : null,
    };
  },

  async byId(args: Scope & { id: string }) {
    const [row] = await db
      .select()
      .from(place)
      .where(and(eq(place.organizationId, args.organizationId), eq(place.id, args.id)))
      .limit(1);
    return row ?? null;
  },

  async byNumber(args: Scope & { branchId: string; label: string }) {
    const [row] = await db
      .select()
      .from(place)
      .where(
        and(
          eq(place.organizationId, args.organizationId),
          eq(place.branchId, args.branchId),
          eq(place.label, args.label),
        ),
      )
      .limit(1);
    return row ?? null;
  },

  async create(values: typeof place.$inferInsert, run: Executor = db) {
    const [row] = await run.insert(place).values(values).returning();
    return row ?? null;
  },

  /**
   * A place and its parameter values, together or not at all. Apart, a value the database
   * refused left a table standing without them - and the retry the manager would reach for
   * is refused as a duplicate label, so nothing could put them back but an edit.
   */
  createWithParameters(values: typeof place.$inferInsert, entries: readonly Assignment[]) {
    if (entries.length === 0) return placeService.create(values);
    return db.transaction(async (tx) => {
      const row = await placeService.create(values, tx);
      if (row === null) return null;
      await writeAssignments(tx, {
        organizationId: row.organizationId,
        placeIds: [row.id],
        entries,
      });
      return row;
    });
  },

  /** Which of these labels already stand in the branch, and in which section. */
  byLabels(args: Scope & { branchId: string; labels: readonly string[] }) {
    if (args.labels.length === 0) return Promise.resolve([]);
    return db
      .select({ label: place.label, sectionId: place.sectionId })
      .from(place)
      .where(
        and(
          eq(place.organizationId, args.organizationId),
          eq(place.branchId, args.branchId),
          inArray(place.label, [...args.labels]),
        ),
      );
  },

  /**
   * A whole grid in one statement. `onConflictDoNothing` is the idempotency: the branch/label
   * unique index is the natural key, so laying out the same screen twice - or two managers
   * doing it at the same moment - inserts each seat exactly once and returns only the rows
   * that were really new. The caller reports the rest as skipped.
   */
  createMany(values: ReadonlyArray<typeof place.$inferInsert>, run: Executor = db) {
    if (values.length === 0) return Promise.resolve([]);
    return run
      .insert(place)
      .values([...values])
      .onConflictDoNothing()
      .returning();
  },

  /**
   * A grid and the parameter values every new seat carries, in one transaction. This one
   * matters more than it looks: a re-run skips every label that already stands, so seats
   * written by an attempt that then failed on their values could never be given them by
   * running the grid again - they came back as "skipped", bare, for good.
   */
  createManyWithParameters(
    args: Scope & {
      values: ReadonlyArray<typeof place.$inferInsert>;
      entries: readonly Assignment[];
    },
  ) {
    if (args.entries.length === 0) return placeService.createMany(args.values);
    return db.transaction(async (tx) => {
      const rows = await placeService.createMany(args.values, tx);
      await writeAssignments(tx, {
        organizationId: args.organizationId,
        placeIds: rows.map((row) => row.id),
        entries: args.entries,
      });
      return rows;
    });
  },

  async update(
    args: Scope & { id: string; patch: Partial<typeof place.$inferInsert> },
    run: Executor = db,
  ) {
    const [row] = await run
      .update(place)
      .set({ ...args.patch, updatedAt: new Date() })
      .where(and(eq(place.organizationId, args.organizationId), eq(place.id, args.id)))
      .returning();
    return row ?? null;
  },

  /** A place's fields and its parameter values in one transaction: both, or the place as it was. */
  updateWithParameters(
    args: Scope & {
      id: string;
      patch: Partial<typeof place.$inferInsert>;
      entries: readonly Assignment[];
    },
  ) {
    if (args.entries.length === 0) return placeService.update(args);
    return db.transaction(async (tx) => {
      const row = await placeService.update(args, tx);
      if (row === null) return null;
      await writeAssignments(tx, {
        organizationId: args.organizationId,
        placeIds: [row.id],
        entries: args.entries,
      });
      return row;
    });
  },

  /**
   * A drag of several places, all or none: a plan half-moved by a failure part way is a room
   * nobody arranged. Positions differ per row, so this stays a statement per place, inside one
   * transaction. Returns how many of the ids named a place in this organisation.
   */
  moveMany(
    args: Scope & {
      positions: ReadonlyArray<{ id: string; positionX: string; positionY: string }>;
    },
  ) {
    return db.transaction(async (tx) => {
      let changed = 0;
      for (const position of args.positions) {
        const row = await placeService.update(
          {
            organizationId: args.organizationId,
            id: position.id,
            patch: { positionX: position.positionX, positionY: position.positionY },
          },
          tx,
        );
        if (row !== null) changed += 1;
      }
      return changed;
    });
  },

  async remove(args: Scope & { id: string }) {
    const [row] = await db
      .delete(place)
      .where(and(eq(place.organizationId, args.organizationId), eq(place.id, args.id)))
      .returning({ id: place.id });
    return row ?? null;
  },
};

export const parameterService = {
  async list(args: Scope & { limit: number; cursor: string | null; includeInactive: boolean }) {
    const filters = [eq(parameterDefinition.organizationId, args.organizationId)];
    if (!args.includeInactive) filters.push(eq(parameterDefinition.isActive, true));
    if (args.cursor !== null) {
      filters.push(lt(parameterDefinition.createdAt, new Date(args.cursor)));
    }
    const rows = await db
      .select()
      .from(parameterDefinition)
      .where(and(...filters))
      .orderBy(asc(parameterDefinition.sortOrder), desc(parameterDefinition.createdAt))
      .limit(args.limit + 1);
    return paged(rows, args.limit);
  },

  byIds(args: Scope & { ids: readonly string[] }) {
    if (args.ids.length === 0) return Promise.resolve([]);
    return db
      .select()
      .from(parameterDefinition)
      .where(
        and(
          eq(parameterDefinition.organizationId, args.organizationId),
          inArray(parameterDefinition.id, [...args.ids]),
        ),
      );
  },

  all(args: Scope) {
    return db
      .select()
      .from(parameterDefinition)
      .where(eq(parameterDefinition.organizationId, args.organizationId))
      .orderBy(asc(parameterDefinition.sortOrder));
  },

  async byId(args: Scope & { id: string }) {
    const [row] = await db
      .select()
      .from(parameterDefinition)
      .where(
        and(
          eq(parameterDefinition.organizationId, args.organizationId),
          eq(parameterDefinition.id, args.id),
        ),
      )
      .limit(1);
    return row ?? null;
  },

  async byKey(args: Scope & { key: string }) {
    const [row] = await db
      .select()
      .from(parameterDefinition)
      .where(
        and(
          eq(parameterDefinition.organizationId, args.organizationId),
          eq(parameterDefinition.key, args.key),
        ),
      )
      .limit(1);
    return row ?? null;
  },

  async create(values: typeof parameterDefinition.$inferInsert) {
    const [row] = await db.insert(parameterDefinition).values(values).returning();
    return row ?? null;
  },

  async update(
    args: Scope & { id: string; patch: Partial<typeof parameterDefinition.$inferInsert> },
  ) {
    const [row] = await db
      .update(parameterDefinition)
      .set({ ...args.patch, updatedAt: new Date() })
      .where(
        and(
          eq(parameterDefinition.organizationId, args.organizationId),
          eq(parameterDefinition.id, args.id),
        ),
      )
      .returning();
    return row ?? null;
  },

  valuesFor(args: Scope & { placeIds: readonly string[] }) {
    if (args.placeIds.length === 0) return Promise.resolve([]);
    return db
      .select()
      .from(placeParameterValue)
      .where(
        and(
          eq(placeParameterValue.organizationId, args.organizationId),
          inArray(placeParameterValue.placeId, [...args.placeIds]),
        ),
      );
  },

  /**
   * A bulk assignment: every place and every value, checked as this organisation's and
   * written in one transaction - see `writeAssignments`. It used to be a statement per value
   * per place, so a failure part way left some tables carrying the new values and some not.
   */
  assign(args: Scope & { placeIds: readonly string[]; entries: readonly Assignment[] }) {
    return db.transaction((tx) => writeAssignments(tx, args));
  },
};
