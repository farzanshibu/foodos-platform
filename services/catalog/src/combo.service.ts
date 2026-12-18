/**
 * SOT: combo-service, combo-queries, combo-definition-loader
 * WHAT   The only code that reads or writes combos, their pick-groups and the items in them,
 *        plus the loader that turns a stored combo into the shape the pricing engine takes.
 * WHY    The engine is pure so it can be tested without a database; something still has to
 *        fetch the combo with the prices its items carry *right now*, and that is this file.
 *        A percentage combo priced from stale numbers is a percentage combo priced wrongly.
 * WHERE  services/catalog/src/pricing.ts, services/catalog/src/combo.handlers.ts
 */
import "server-only";

import { and, asc, desc, eq, inArray, lt } from "drizzle-orm";

import { db, type Executor, type Tx } from "./db";
import type { ComboDef, ComboGroupDef, PricedItemRef } from "./pricing";
import { combo, comboGroup, comboGroupItem, menuItem, menuItemVariant } from "./schema";

type Scope = { organizationId: string };

/** One pick-group as the editor sends it, already normalised by the handler. */
type GroupWrite = {
  name: string;
  minSelections: number;
  maxSelections: number | null;
  sortOrder: number;
  items: ReadonlyArray<{ itemId: string; variantId: string | null; sortOrder: number }>;
};

/**
 * Groups and their members, replaced as a set: a partial edit is a combo nobody can price.
 * Takes a transaction, never the pool - the delete and the two inserts are one fact, and a
 * failure between them used to leave a combo with its old groups gone and no new ones.
 * Every group is one insert and every member another, rather than two statements per group.
 */
async function writeGroups(
  tx: Tx,
  args: Scope & { comboId: string; groups: readonly GroupWrite[] },
) {
  await tx
    .delete(comboGroup)
    .where(
      and(eq(comboGroup.organizationId, args.organizationId), eq(comboGroup.comboId, args.comboId)),
    );
  if (args.groups.length === 0) return;

  const planned = args.groups.map((group) => ({ group, id: crypto.randomUUID() }));
  await tx.insert(comboGroup).values(
    planned.map(({ group, id }) => ({
      id,
      organizationId: args.organizationId,
      comboId: args.comboId,
      name: group.name,
      minSelections: group.minSelections,
      maxSelections: group.maxSelections,
      sortOrder: group.sortOrder,
    })),
  );

  const members = planned.flatMap(({ group, id }) =>
    group.items.map((entry) => ({
      id: crypto.randomUUID(),
      organizationId: args.organizationId,
      groupId: id,
      itemId: entry.itemId,
      variantId: entry.variantId,
      sortOrder: entry.sortOrder,
    })),
  );
  if (members.length > 0) await tx.insert(comboGroupItem).values(members);
}

export const comboService = {
  async list(
    args: Scope & {
      limit: number;
      cursor: string | null;
      restaurantId?: string;
      branchId?: string;
      id?: string;
      availableOnly: boolean;
    },
  ) {
    const filters = [eq(combo.organizationId, args.organizationId)];
    if (args.restaurantId !== undefined) filters.push(eq(combo.restaurantId, args.restaurantId));
    if (args.branchId !== undefined) filters.push(eq(combo.branchId, args.branchId));
    if (args.id !== undefined) filters.push(eq(combo.id, args.id));
    if (args.availableOnly) filters.push(eq(combo.isAvailable, true));
    if (args.cursor !== null) filters.push(lt(combo.createdAt, new Date(args.cursor)));

    const rows = await db
      .select()
      .from(combo)
      .where(and(...filters))
      .orderBy(asc(combo.sortOrder), desc(combo.createdAt))
      .limit(args.limit + 1);

    const hasMore = rows.length > args.limit;
    const items = hasMore ? rows.slice(0, args.limit) : rows;
    return { items, nextCursor: hasMore ? (items.at(-1)?.createdAt.toISOString() ?? null) : null };
  },

  async byId(args: Scope & { id: string }) {
    const [row] = await db
      .select()
      .from(combo)
      .where(and(eq(combo.organizationId, args.organizationId), eq(combo.id, args.id)))
      .limit(1);
    return row ?? null;
  },

  /** Several combos in one query, for a basket that holds more than one. */
  byIds(args: Scope & { ids: readonly string[] }) {
    if (args.ids.length === 0) return Promise.resolve([]);
    return db
      .select()
      .from(combo)
      .where(and(eq(combo.organizationId, args.organizationId), inArray(combo.id, [...args.ids])));
  },

  async create(values: typeof combo.$inferInsert, run: Executor = db) {
    const [row] = await run.insert(combo).values(values).returning();
    return row ?? null;
  },

  async update(
    args: Scope & { id: string; patch: Partial<typeof combo.$inferInsert> },
    run: Executor = db,
  ) {
    const [row] = await run
      .update(combo)
      .set({ ...args.patch, updatedAt: new Date() })
      .where(and(eq(combo.organizationId, args.organizationId), eq(combo.id, args.id)))
      .returning();
    return row ?? null;
  },

  async remove(args: Scope & { id: string }) {
    const [row] = await db
      .delete(combo)
      .where(and(eq(combo.organizationId, args.organizationId), eq(combo.id, args.id)))
      .returning({ id: combo.id });
    return row ?? null;
  },

  /** A combo and its groups, together or not at all: a combo with no groups prices nothing. */
  createWithGroups(values: typeof combo.$inferInsert, groups: readonly GroupWrite[]) {
    return db.transaction(async (tx) => {
      const row = await comboService.create(values, tx);
      if (row === null) return null;
      await writeGroups(tx, { organizationId: row.organizationId, comboId: row.id, groups });
      return row;
    });
  },

  /**
   * The combo's own fields and, when given, its whole group set, in one transaction. Without
   * it a rejected group insert left the new price on a combo whose groups had been deleted.
   */
  updateWithGroups(
    args: Scope & {
      id: string;
      patch: Partial<typeof combo.$inferInsert>;
      groups?: readonly GroupWrite[];
    },
  ) {
    return db.transaction(async (tx) => {
      const row = await comboService.update(args, tx);
      if (row === null || args.groups === undefined) return row;
      await writeGroups(tx, {
        organizationId: args.organizationId,
        comboId: row.id,
        groups: args.groups,
      });
      return row;
    });
  },

  /**
   * Every group and member of a set of combos, joined to the menu so each option carries the
   * price it has right now. Unavailable items are dropped here rather than filtered later:
   * an option nobody can order is not an option the engine should be able to price.
   */
  async structureFor(args: Scope & { comboIds: readonly string[] }) {
    if (args.comboIds.length === 0) return { groups: [], members: [] };
    const groups = await db
      .select()
      .from(comboGroup)
      .where(
        and(
          eq(comboGroup.organizationId, args.organizationId),
          inArray(comboGroup.comboId, [...args.comboIds]),
        ),
      )
      .orderBy(asc(comboGroup.sortOrder));

    const groupIds = groups.map((row) => row.id);
    const members =
      groupIds.length === 0
        ? []
        : await db
            .select({
              groupId: comboGroupItem.groupId,
              itemId: comboGroupItem.itemId,
              variantId: comboGroupItem.variantId,
              sortOrder: comboGroupItem.sortOrder,
              itemName: menuItem.name,
              itemPricePaise: menuItem.pricePaise,
              itemAvailable: menuItem.isAvailable,
              variantName: menuItemVariant.name,
              variantPricePaise: menuItemVariant.pricePaise,
            })
            .from(comboGroupItem)
            .innerJoin(menuItem, eq(menuItem.id, comboGroupItem.itemId))
            .leftJoin(menuItemVariant, eq(menuItemVariant.id, comboGroupItem.variantId))
            .where(
              and(
                eq(comboGroupItem.organizationId, args.organizationId),
                inArray(comboGroupItem.groupId, groupIds),
              ),
            )
            .orderBy(asc(comboGroupItem.sortOrder));

    return { groups, members };
  },
};

export type ComboMember = Awaited<ReturnType<typeof comboService.structureFor>>["members"][number];

export type ComboGroupRowWithCombo = Awaited<
  ReturnType<typeof comboService.structureFor>
>["groups"][number];

const optionKey = (itemId: string, variantId: string | null): string =>
  `${itemId}:${variantId ?? ""}`;

/** Turns stored rows into the pure shape the engine takes. No pricing decision happens here. */
export function toComboDef(
  row: typeof combo.$inferSelect,
  groups: readonly ComboGroupRowWithCombo[],
  members: readonly ComboMember[],
): ComboDef {
  const mine: ComboGroupDef[] = groups
    .filter((group) => group.comboId === row.id)
    .map((group) => {
      const allowed = new Map<string, PricedItemRef>();
      for (const member of members) {
        if (member.groupId !== group.id || !member.itemAvailable) continue;
        allowed.set(optionKey(member.itemId, member.variantId), {
          itemId: member.itemId,
          variantId: member.variantId,
          name: member.itemName,
          variantName: member.variantName,
          unitPricePaise: member.variantPricePaise ?? member.itemPricePaise,
        });
      }
      return {
        id: group.id,
        name: group.name,
        minSelections: group.minSelections,
        maxSelections: group.maxSelections,
        allowed,
      };
    });

  return {
    id: row.id,
    name: row.name,
    pricingMode: row.pricingMode === "flat_percentage" ? "flat_percentage" : "flat_rate",
    flatRatePaise: row.flatRatePaise,
    flatPercentage: row.flatPercentage === null ? null : Number(row.flatPercentage),
    groups: mine,
  };
}
