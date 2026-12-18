/**
 * SOT: menu-service, menu-queries, item-queries, modifier-queries, catalog-storage
 * WHAT   The only code that reads or writes the menu tree: menus, categories, items,
 *        variants, modifiers and their options.
 * WHY    Handlers hold rules, this holds storage. Every signature takes organizationId, so
 *        there is no function here that could be called without a tenant.
 * WHERE  services/catalog/src/menu.handlers.ts, services/catalog/src/combo.service.ts
 */
import "server-only";

import { ServiceError } from "@foodos/contracts";
import { and, asc, count, desc, eq, ilike, inArray, lt, ne } from "drizzle-orm";

import { db, type Executor, type Tx } from "./db";
import {
  combo,
  comboGroup,
  comboGroupItem,
  menu,
  menuCategory,
  menuItem,
  menuItemVariant,
  menuModifier,
  menuModifierOption,
  ONE_DEFAULT_MENU_INDEX,
  taxRate,
} from "./schema";
import { planVariantSync } from "./variant-sync";

type Scope = { organizationId: string };

function page<T extends { createdAt: Date }>(rows: readonly T[], limit: number) {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : [...rows];
  return { items, nextCursor: hasMore ? (items.at(-1)?.createdAt.toISOString() ?? null) : null };
}

/**
 * "Default" is a property of the restaurant, not of the row being written: promoting one menu
 * has to demote the others, or a branch resolving its menu finds two and picks arbitrarily.
 * One statement over every sibling, inside the promoting write's transaction and BEFORE the
 * promotion itself - the partial unique index refuses a second default the moment it is
 * written, so the old one has to be gone first. It used to be a loop over the first hundred
 * menus after the promotion had committed, so a failure part way left two defaults standing.
 */
async function demoteOtherDefaults(tx: Tx, args: Scope & { restaurantId: string; keepId: string }) {
  await tx
    .update(menu)
    .set({ isDefault: false, updatedAt: new Date() })
    .where(
      and(
        eq(menu.organizationId, args.organizationId),
        eq(menu.restaurantId, args.restaurantId),
        eq(menu.isDefault, true),
        ne(menu.id, args.keepId),
      ),
    );
}

/** Postgres 23505 on the one-default index, whether thrown directly or wrapped as the cause. */
function isDefaultClash(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  if (
    "code" in error &&
    error.code === "23505" &&
    "constraint" in error &&
    error.constraint === ONE_DEFAULT_MENU_INDEX
  ) {
    return true;
  }
  return "cause" in error && isDefaultClash(error.cause);
}

/** Enough for a burst of simultaneous promotions; past it, the caller is told to retry. */
const PROMOTION_ATTEMPTS = 3;

/**
 * A promotion, in a transaction that is run again if it loses a race. Two promotions in one
 * restaurant at the same instant each demote what they can see, and the second to write its
 * default meets the first's in the unique index and fails. Running it again is the right
 * answer rather than an error: the new attempt sees the winner, demotes it, and promotes - the
 * same outcome as if the two requests had arrived a moment apart. The whole transaction
 * rolled back, so nothing is written twice.
 */
async function promoting<T>(write: (tx: Tx) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await db.transaction(write);
    } catch (error) {
      if (!isDefaultClash(error)) throw error;
      if (attempt >= PROMOTION_ATTEMPTS) {
        throw new ServiceError(
          "CONFLICT",
          "Another menu was made the default at the same moment. Try again.",
        );
      }
    }
  }
}

async function insertMenu(run: Executor, values: typeof menu.$inferInsert) {
  const [row] = await run.insert(menu).values(values).returning();
  return row ?? null;
}

async function updateMenu(
  run: Executor,
  args: Scope & { id: string; patch: Partial<typeof menu.$inferInsert> },
) {
  const [row] = await run
    .update(menu)
    .set({ ...args.patch, updatedAt: new Date() })
    .where(and(eq(menu.organizationId, args.organizationId), eq(menu.id, args.id)))
    .returning();
  return row ?? null;
}

/**
 * One variant as the editor sends it. `id` is there for a variant it loaded and absent for one
 * it added; it is matched against this dish's stored variants and never trusted as a new key.
 */
type VariantWrite = Pick<
  typeof menuItemVariant.$inferInsert,
  "name" | "pricePaise" | "isDefault" | "sortOrder"
> & { id?: string | undefined };

/**
 * Refuses to remove a variant that a combo still offers, naming the sizes and the combos.
 * Taking the choice out quietly would change what a combo sells, and could leave a pick-group
 * with nothing to pick, without anybody having looked at the combo.
 */
async function refuseIfOffered(tx: Tx, args: Scope & { variantIds: readonly string[] }) {
  if (args.variantIds.length === 0) return;
  const offered = await tx
    .selectDistinct({ comboName: combo.name, variantName: menuItemVariant.name })
    .from(comboGroupItem)
    .innerJoin(comboGroup, eq(comboGroup.id, comboGroupItem.groupId))
    .innerJoin(combo, eq(combo.id, comboGroup.comboId))
    .innerJoin(menuItemVariant, eq(menuItemVariant.id, comboGroupItem.variantId))
    .where(
      and(
        eq(comboGroupItem.organizationId, args.organizationId),
        inArray(comboGroupItem.variantId, [...args.variantIds]),
      ),
    );
  if (offered.length === 0) return;
  const sizes = [...new Set(offered.map((row) => `"${row.variantName}"`))];
  const combos = [...new Set(offered.map((row) => row.comboName))];
  const them = sizes.length === 1 ? "it" : "them";
  throw new ServiceError(
    "CONFLICT",
    `${sizes.join(", ")} ${sizes.length === 1 ? "is" : "are"} offered in ${combos.join(", ")}. Take ${them} out of ${combos.length === 1 ? "that combo" : "those combos"} before removing ${them} here.`,
    { combos },
  );
}

/** The columns a variant write sets, built so an absent field is left at its stored value. */
const variantFields = (row: VariantWrite) => ({
  name: row.name,
  pricePaise: row.pricePaise,
  ...(row.isDefault === undefined ? {} : { isDefault: row.isDefault }),
  ...(row.sortOrder === undefined ? {} : { sortOrder: row.sortOrder }),
});

/**
 * A dish's variants made to match the list the editor sent, in place: a variant that is still
 * there keeps its row and its id, a new one is inserted, and only a variant that was taken out
 * is deleted. It used to delete every variant and insert the list again, and because a combo
 * choice names a variant with ON DELETE CASCADE, every save of a dish - even one that left its
 * sizes alone - silently took those sizes out of every combo that offered them.
 *
 * A variant a combo still offers is not removed: the save is REFUSED - see `refuseIfOffered`.
 * The variants are locked `FOR UPDATE` first, which a combo save naming one of them (its
 * foreign-key check takes a share lock on the variant) has to wait behind - so no combo can
 * start offering a variant between the check and the delete.
 */
async function syncVariants(
  tx: Tx,
  args: Scope & { itemId: string; rows: readonly VariantWrite[] },
) {
  const stored = await tx
    .select({ id: menuItemVariant.id })
    .from(menuItemVariant)
    .where(
      and(
        eq(menuItemVariant.organizationId, args.organizationId),
        eq(menuItemVariant.itemId, args.itemId),
      ),
    )
    .orderBy(asc(menuItemVariant.id))
    .for("update");

  const plan = planVariantSync({
    current: stored.map((row) => row.id),
    wanted: args.rows.map((row) => row.id),
    freshId: () => crypto.randomUUID(),
  });
  if (!plan.ok) {
    throw new ServiceError("INVALID_INPUT", "The same variant appears twice in this list.");
  }

  await refuseIfOffered(tx, { organizationId: args.organizationId, variantIds: plan.removed });
  if (plan.removed.length > 0) {
    await tx
      .delete(menuItemVariant)
      .where(
        and(
          eq(menuItemVariant.organizationId, args.organizationId),
          inArray(menuItemVariant.id, [...plan.removed]),
        ),
      );
  }

  const now = new Date();
  const additions: Array<typeof menuItemVariant.$inferInsert> = [];
  for (const [index, row] of args.rows.entries()) {
    const id = plan.ids[index];
    if (id === undefined) continue;
    if (!plan.kept.has(id)) {
      additions.push({
        ...variantFields(row),
        id,
        organizationId: args.organizationId,
        itemId: args.itemId,
      });
      continue;
    }
    await tx
      .update(menuItemVariant)
      .set({ ...variantFields(row), updatedAt: now })
      .where(
        and(eq(menuItemVariant.organizationId, args.organizationId), eq(menuItemVariant.id, id)),
      );
  }
  if (additions.length > 0) await tx.insert(menuItemVariant).values(additions);
}

/** A modifier group's options, replaced as a set - in a transaction, for the same reason. */
async function writeOptions(
  tx: Tx,
  args: Scope & {
    modifierId: string;
    rows: ReadonlyArray<typeof menuModifierOption.$inferInsert>;
  },
) {
  await tx
    .delete(menuModifierOption)
    .where(
      and(
        eq(menuModifierOption.organizationId, args.organizationId),
        eq(menuModifierOption.modifierId, args.modifierId),
      ),
    );
  if (args.rows.length > 0) await tx.insert(menuModifierOption).values([...args.rows]);
}

export const menuService = {
  async list(
    args: Scope & {
      limit: number;
      cursor: string | null;
      restaurantId?: string;
      branchId?: string;
      id?: string;
    },
  ) {
    const filters = [eq(menu.organizationId, args.organizationId)];
    if (args.restaurantId !== undefined) filters.push(eq(menu.restaurantId, args.restaurantId));
    if (args.branchId !== undefined) filters.push(eq(menu.branchId, args.branchId));
    if (args.id !== undefined) filters.push(eq(menu.id, args.id));
    if (args.cursor !== null) filters.push(lt(menu.createdAt, new Date(args.cursor)));
    const rows = await db
      .select()
      .from(menu)
      .where(and(...filters))
      .orderBy(desc(menu.createdAt))
      .limit(args.limit + 1);
    return page(rows, args.limit);
  },

  async byId(args: Scope & { id: string }) {
    const [row] = await db
      .select()
      .from(menu)
      .where(and(eq(menu.organizationId, args.organizationId), eq(menu.id, args.id)))
      .limit(1);
    return row ?? null;
  },

  /** A new menu, and - when it is the default - its siblings demoted in the same transaction. */
  create(values: typeof menu.$inferInsert) {
    if (values.isDefault !== true) return insertMenu(db, values);
    return promoting(async (tx) => {
      await demoteOtherDefaults(tx, {
        organizationId: values.organizationId,
        restaurantId: values.restaurantId,
        keepId: values.id,
      });
      return insertMenu(tx, values);
    });
  },

  /** An edit, and - when it promotes the menu - its siblings demoted in the same transaction. */
  update(args: Scope & { id: string; patch: Partial<typeof menu.$inferInsert> }) {
    if (args.patch.isDefault !== true) return updateMenu(db, args);
    return promoting(async (tx) => {
      const [target] = await tx
        .select({ restaurantId: menu.restaurantId })
        .from(menu)
        .where(and(eq(menu.organizationId, args.organizationId), eq(menu.id, args.id)))
        .limit(1);
      if (target === undefined) return null;
      await demoteOtherDefaults(tx, {
        organizationId: args.organizationId,
        restaurantId: target.restaurantId,
        keepId: args.id,
      });
      return updateMenu(tx, args);
    });
  },

  async remove(args: Scope & { id: string }) {
    const [row] = await db
      .delete(menu)
      .where(and(eq(menu.organizationId, args.organizationId), eq(menu.id, args.id)))
      .returning({ id: menu.id });
    return row ?? null;
  },
};

export const categoryService = {
  async list(args: Scope & { limit: number; cursor: string | null; menuId?: string; id?: string }) {
    const filters = [eq(menuCategory.organizationId, args.organizationId)];
    if (args.menuId !== undefined) filters.push(eq(menuCategory.menuId, args.menuId));
    if (args.id !== undefined) filters.push(eq(menuCategory.id, args.id));
    if (args.cursor !== null) filters.push(lt(menuCategory.createdAt, new Date(args.cursor)));
    const rows = await db
      .select()
      .from(menuCategory)
      .where(and(...filters))
      .orderBy(asc(menuCategory.sortOrder), desc(menuCategory.createdAt))
      .limit(args.limit + 1);
    return page(rows, args.limit);
  },

  async byId(args: Scope & { id: string }) {
    const [row] = await db
      .select()
      .from(menuCategory)
      .where(
        and(eq(menuCategory.organizationId, args.organizationId), eq(menuCategory.id, args.id)),
      )
      .limit(1);
    return row ?? null;
  },

  /**
   * Every category in one menu, unpaged. The importer has to know the whole set before it
   * can tell a manager that "Deserts" is not a section - a page of it would let a row that
   * names a real category be rejected for being on the wrong page.
   */
  allIn(args: Scope & { menuId: string }) {
    return db
      .select()
      .from(menuCategory)
      .where(
        and(
          eq(menuCategory.organizationId, args.organizationId),
          eq(menuCategory.menuId, args.menuId),
        ),
      )
      .orderBy(asc(menuCategory.sortOrder));
  },

  async itemCounts(args: Scope & { categoryIds: readonly string[] }) {
    if (args.categoryIds.length === 0) return new Map<string, number>();
    const rows = await db
      .select({ categoryId: menuItem.categoryId, value: count() })
      .from(menuItem)
      .where(
        and(
          eq(menuItem.organizationId, args.organizationId),
          inArray(menuItem.categoryId, [...args.categoryIds]),
        ),
      )
      .groupBy(menuItem.categoryId);
    return new Map(rows.map((row) => [row.categoryId, row.value]));
  },

  async create(values: typeof menuCategory.$inferInsert) {
    const [row] = await db.insert(menuCategory).values(values).returning();
    return row ?? null;
  },

  async update(args: Scope & { id: string; patch: Partial<typeof menuCategory.$inferInsert> }) {
    const [row] = await db
      .update(menuCategory)
      .set({ ...args.patch, updatedAt: new Date() })
      .where(
        and(eq(menuCategory.organizationId, args.organizationId), eq(menuCategory.id, args.id)),
      )
      .returning();
    return row ?? null;
  },

  async remove(args: Scope & { id: string }) {
    const [row] = await db
      .delete(menuCategory)
      .where(
        and(eq(menuCategory.organizationId, args.organizationId), eq(menuCategory.id, args.id)),
      )
      .returning({ id: menuCategory.id });
    return row ?? null;
  },
};

export const itemService = {
  async list(
    args: Scope & {
      limit: number;
      cursor: string | null;
      menuId?: string;
      categoryId?: string;
      id?: string;
      search?: string;
      availableOnly: boolean;
    },
  ) {
    const filters = [eq(menuItem.organizationId, args.organizationId)];
    if (args.menuId !== undefined) filters.push(eq(menuItem.menuId, args.menuId));
    if (args.categoryId !== undefined) filters.push(eq(menuItem.categoryId, args.categoryId));
    if (args.id !== undefined) filters.push(eq(menuItem.id, args.id));
    if (args.search !== undefined) filters.push(ilike(menuItem.name, `%${args.search}%`));
    if (args.availableOnly) filters.push(eq(menuItem.isAvailable, true));
    if (args.cursor !== null) filters.push(lt(menuItem.createdAt, new Date(args.cursor)));
    const rows = await db
      .select()
      .from(menuItem)
      .where(and(...filters))
      .orderBy(asc(menuItem.sortOrder), desc(menuItem.createdAt))
      .limit(args.limit + 1);
    return page(rows, args.limit);
  },

  async byId(args: Scope & { id: string }) {
    const [row] = await db
      .select()
      .from(menuItem)
      .where(and(eq(menuItem.organizationId, args.organizationId), eq(menuItem.id, args.id)))
      .limit(1);
    return row ?? null;
  },

  byIds(args: Scope & { ids: readonly string[] }) {
    if (args.ids.length === 0) return Promise.resolve([]);
    return db
      .select()
      .from(menuItem)
      .where(
        and(eq(menuItem.organizationId, args.organizationId), inArray(menuItem.id, [...args.ids])),
      );
  },

  /**
   * Every item in one menu, unpaged. Both the exporter and the importer need the whole menu:
   * an import that matched against one page would create a duplicate of every dish on the
   * next one.
   */
  allIn(args: Scope & { menuId: string }) {
    return db
      .select()
      .from(menuItem)
      .where(
        and(eq(menuItem.organizationId, args.organizationId), eq(menuItem.menuId, args.menuId)),
      )
      .orderBy(asc(menuItem.sortOrder), asc(menuItem.name));
  },

  /**
   * The whole import, or none of it. Every row was validated before this is called, so the
   * transaction is not there to catch a bad row - it is there so that a connection dropped
   * halfway through cannot leave a menu half-replaced, which is indistinguishable from an
   * importer that silently drops rows.
   */
  applyImport(
    args: Scope & {
      creates: ReadonlyArray<typeof menuItem.$inferInsert>;
      updates: ReadonlyArray<{ id: string; patch: Partial<typeof menuItem.$inferInsert> }>;
    },
  ) {
    return db.transaction(async (tx) => {
      if (args.creates.length > 0) await tx.insert(menuItem).values([...args.creates]);
      for (const row of args.updates) {
        await tx
          .update(menuItem)
          .set({ ...row.patch, updatedAt: new Date() })
          .where(and(eq(menuItem.organizationId, args.organizationId), eq(menuItem.id, row.id)));
      }
      return args.creates.length + args.updates.length;
    });
  },

  async countIn(args: Scope & { menuId: string }) {
    const [row] = await db
      .select({ value: count() })
      .from(menuItem)
      .where(
        and(eq(menuItem.organizationId, args.organizationId), eq(menuItem.menuId, args.menuId)),
      );
    return row?.value ?? 0;
  },

  async create(values: typeof menuItem.$inferInsert, run: Executor = db) {
    const [row] = await run.insert(menuItem).values(values).returning();
    return row ?? null;
  },

  async update(
    args: Scope & { id: string; patch: Partial<typeof menuItem.$inferInsert> },
    run: Executor = db,
  ) {
    const [row] = await run
      .update(menuItem)
      .set({ ...args.patch, updatedAt: new Date() })
      .where(and(eq(menuItem.organizationId, args.organizationId), eq(menuItem.id, args.id)))
      .returning();
    return row ?? null;
  },

  /** A dish and, when given, its variants: together or not at all. */
  createWithVariants(
    values: typeof menuItem.$inferInsert,
    variants: readonly VariantWrite[] | undefined,
  ) {
    if (variants === undefined) return itemService.create(values);
    return db.transaction(async (tx) => {
      const row = await itemService.create(values, tx);
      if (row === null) return null;
      await syncVariants(tx, {
        organizationId: row.organizationId,
        itemId: row.id,
        rows: variants,
      });
      return row;
    });
  },

  /**
   * A dish's fields and, when given, its variant list, in one transaction - so a variant list
   * that is refused (a combo still offers a size it drops) leaves the dish exactly as it was,
   * new price and all. See `syncVariants`.
   */
  updateWithVariants(
    args: Scope & {
      id: string;
      patch: Partial<typeof menuItem.$inferInsert>;
      variants?: readonly VariantWrite[];
    },
  ) {
    const { variants } = args;
    if (variants === undefined) return itemService.update(args);
    return db.transaction(async (tx) => {
      const row = await itemService.update(args, tx);
      if (row === null) return null;
      await syncVariants(tx, {
        organizationId: args.organizationId,
        itemId: row.id,
        rows: variants,
      });
      return row;
    });
  },

  /**
   * New prices for many dishes, all or none. Every price is decided and checked by the caller
   * before this runs; the transaction is what stops a dropped connection from leaving half a
   * menu repriced. Returns how many rows were written.
   */
  setPrices(args: Scope & { prices: ReadonlyArray<{ id: string; pricePaise: number }> }) {
    return db.transaction(async (tx) => {
      let changed = 0;
      for (const entry of args.prices) {
        const row = await itemService.update(
          {
            organizationId: args.organizationId,
            id: entry.id,
            patch: { pricePaise: entry.pricePaise },
          },
          tx,
        );
        if (row !== null) changed += 1;
      }
      return changed;
    });
  },

  /**
   * Each dish's position is its index in `ids`, written as one transaction: a reorder that
   * died part way used to leave two dishes sharing a position and the list in neither order.
   * Returns how many of the ids named a dish in this organisation.
   */
  reorder(args: Scope & { ids: readonly string[] }) {
    return db.transaction(async (tx) => {
      let changed = 0;
      for (const [index, id] of args.ids.entries()) {
        const row = await itemService.update(
          { organizationId: args.organizationId, id, patch: { sortOrder: index } },
          tx,
        );
        if (row !== null) changed += 1;
      }
      return changed;
    });
  },

  async updateMany(
    args: Scope & { ids: readonly string[]; patch: Partial<typeof menuItem.$inferInsert> },
  ) {
    if (args.ids.length === 0) return 0;
    const rows = await db
      .update(menuItem)
      .set({ ...args.patch, updatedAt: new Date() })
      .where(
        and(eq(menuItem.organizationId, args.organizationId), inArray(menuItem.id, [...args.ids])),
      )
      .returning({ id: menuItem.id });
    return rows.length;
  },

  async remove(args: Scope & { id: string }) {
    const [row] = await db
      .delete(menuItem)
      .where(and(eq(menuItem.organizationId, args.organizationId), eq(menuItem.id, args.id)))
      .returning({ id: menuItem.id });
    return row ?? null;
  },

  variantsFor(args: Scope & { itemIds: readonly string[] }) {
    if (args.itemIds.length === 0) return Promise.resolve([]);
    return db
      .select()
      .from(menuItemVariant)
      .where(
        and(
          eq(menuItemVariant.organizationId, args.organizationId),
          inArray(menuItemVariant.itemId, [...args.itemIds]),
        ),
      )
      .orderBy(asc(menuItemVariant.sortOrder));
  },

  async variantById(args: Scope & { id: string }) {
    const [row] = await db
      .select()
      .from(menuItemVariant)
      .where(
        and(
          eq(menuItemVariant.organizationId, args.organizationId),
          eq(menuItemVariant.id, args.id),
        ),
      )
      .limit(1);
    return row ?? null;
  },

  /** Several variants in one query - a basket's worth, rather than one query per line. */
  variantsByIds(args: Scope & { ids: readonly string[] }) {
    if (args.ids.length === 0) return Promise.resolve([]);
    return db
      .select()
      .from(menuItemVariant)
      .where(
        and(
          eq(menuItemVariant.organizationId, args.organizationId),
          inArray(menuItemVariant.id, [...args.ids]),
        ),
      );
  },
};

export const modifierService = {
  async list(args: Scope & { limit: number; cursor: string | null; itemId?: string; id?: string }) {
    const filters = [eq(menuModifier.organizationId, args.organizationId)];
    if (args.itemId !== undefined) filters.push(eq(menuModifier.itemId, args.itemId));
    if (args.id !== undefined) filters.push(eq(menuModifier.id, args.id));
    if (args.cursor !== null) filters.push(lt(menuModifier.createdAt, new Date(args.cursor)));
    const rows = await db
      .select()
      .from(menuModifier)
      .where(and(...filters))
      .orderBy(asc(menuModifier.sortOrder), desc(menuModifier.createdAt))
      .limit(args.limit + 1);
    return page(rows, args.limit);
  },

  async forItems(args: Scope & { itemIds: readonly string[] }) {
    if (args.itemIds.length === 0) return { modifiers: [], options: [] };
    const modifiers = await db
      .select()
      .from(menuModifier)
      .where(
        and(
          eq(menuModifier.organizationId, args.organizationId),
          inArray(menuModifier.itemId, [...args.itemIds]),
        ),
      )
      .orderBy(asc(menuModifier.sortOrder));
    const ids = modifiers.map((row) => row.id);
    const options =
      ids.length === 0
        ? []
        : await db
            .select()
            .from(menuModifierOption)
            .where(
              and(
                eq(menuModifierOption.organizationId, args.organizationId),
                inArray(menuModifierOption.modifierId, ids),
              ),
            )
            .orderBy(asc(menuModifierOption.sortOrder));
    return { modifiers, options };
  },

  async byId(args: Scope & { id: string }) {
    const [row] = await db
      .select()
      .from(menuModifier)
      .where(
        and(eq(menuModifier.organizationId, args.organizationId), eq(menuModifier.id, args.id)),
      )
      .limit(1);
    return row ?? null;
  },

  async create(values: typeof menuModifier.$inferInsert, run: Executor = db) {
    const [row] = await run.insert(menuModifier).values(values).returning();
    return row ?? null;
  },

  async update(
    args: Scope & { id: string; patch: Partial<typeof menuModifier.$inferInsert> },
    run: Executor = db,
  ) {
    const [row] = await run
      .update(menuModifier)
      .set({ ...args.patch, updatedAt: new Date() })
      .where(
        and(eq(menuModifier.organizationId, args.organizationId), eq(menuModifier.id, args.id)),
      )
      .returning();
    return row ?? null;
  },

  async remove(args: Scope & { id: string }) {
    const [row] = await db
      .delete(menuModifier)
      .where(
        and(eq(menuModifier.organizationId, args.organizationId), eq(menuModifier.id, args.id)),
      )
      .returning({ id: menuModifier.id });
    return row ?? null;
  },

  /** A modifier group and its options, together: a required group with no options blocks the dish. */
  createWithOptions(
    values: typeof menuModifier.$inferInsert,
    options: ReadonlyArray<typeof menuModifierOption.$inferInsert>,
  ) {
    return db.transaction(async (tx) => {
      const row = await modifierService.create(values, tx);
      if (row === null) return null;
      await writeOptions(tx, {
        organizationId: row.organizationId,
        modifierId: row.id,
        rows: options,
      });
      return row;
    });
  },

  /** A modifier group's fields and, when given, its option set, in one transaction. */
  updateWithOptions(
    args: Scope & {
      id: string;
      patch: Partial<typeof menuModifier.$inferInsert>;
      options?: ReadonlyArray<typeof menuModifierOption.$inferInsert>;
    },
  ) {
    const { options } = args;
    if (options === undefined) return modifierService.update(args);
    return db.transaction(async (tx) => {
      const row = await modifierService.update(args, tx);
      if (row === null) return null;
      await writeOptions(tx, {
        organizationId: args.organizationId,
        modifierId: row.id,
        rows: options,
      });
      return row;
    });
  },
};

export const taxService = {
  async byIds(args: Scope & { ids: readonly string[] }) {
    if (args.ids.length === 0) return new Map<string, number>();
    const rows = await db
      .select()
      .from(taxRate)
      .where(
        and(eq(taxRate.organizationId, args.organizationId), inArray(taxRate.id, [...args.ids])),
      );
    return new Map(rows.map((row) => [row.id, Number(row.percent)]));
  },
};
