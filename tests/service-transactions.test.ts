/**
 * SOT: service-transaction-assertions, multi-write-rollback-assertions, catalog-floor-qr-atomicity
 * WHAT   Proves the catalog, floor and qr writes that span several statements land together or
 *        not at all, against a real Postgres. Each case makes the LAST write of a group fail -
 *        a foreign key, a unique index, or a constraint added here for the purpose - and then
 *        asserts that nothing the earlier statements wrote survived.
 * WHY    A missing transaction is invisible until a write fails half way, and then it is a
 *        combo with no groups, a dish with no sizes, a table without the parameters its retry
 *        can never restore. None of that shows up in a typecheck, so it is asserted here -
 *        together with the races a transaction alone does not close (two default menus, two
 *        owners removing each other), each forced deterministically by holding a lock open.
 * HOW    Opt-in, because it needs a database: point DATABASE_URL at a DISPOSABLE, EMPTY one.
 *          DATABASE_URL=postgres://user:pass@localhost:5432/scratch \
 *            pnpm tsx --conditions=react-server tests/service-transactions.test.ts
 *        It applies the catalog, floor and qr migrations and @foodos/auth's (identity's
 *        tables), checks the one-default-menu migration's clean-up on seeded duplicates,
 *        refuses to start if `public` already holds
 *        a table (so the development database, or any real one, is never touched), and drops
 *        exactly the tables it created when it finishes, pass or fail. The variable is read by
 *        the services' own `db` modules through @foodos/env, so this file never reads it.
 * WHERE  services/catalog/src/{menu,combo,restaurant}.service.ts,
 *        services/catalog/drizzle/0001_one_default_menu.sql, services/floor/src/floor.service.ts,
 *        services/qr/src/qr.service.ts, services/identity/src/identity.service.ts
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { ServiceError } from "../packages/contracts/src/errors";
import { closeDatabases, eq, getTableName, sql } from "../packages/db/src/index";
import { comboService } from "../services/catalog/src/combo.service";
import { db } from "../services/catalog/src/db";
import {
  categoryService,
  itemService,
  menuService,
  modifierService,
} from "../services/catalog/src/menu.service";
import { branchService, restaurantService } from "../services/catalog/src/restaurant.service";
import { menu, menuItem, menuItemVariant, restaurant } from "../services/catalog/src/schema";
import { parameterService, placeService } from "../services/floor/src/floor.service";
import { place } from "../services/floor/src/schema";
import { db as identityDb } from "../services/identity/src/db";
import { identityService } from "../services/identity/src/identity.service";
import { member, user } from "../services/identity/src/schema";
import { cardService, qrService, sessionService } from "../services/qr/src/qr.service";
import { qrScan } from "../services/qr/src/schema";

/* ── Schema: the owners' own migrations, into an empty database ───────────── */

const MIGRATION_FOLDERS = [
  ["services", "catalog", "drizzle"],
  ["services", "floor", "drizzle"],
  ["services", "qr", "drizzle"],
  /** identity owns no DDL: its tables are Better Auth's, migrated by @foodos/auth. */
  ["packages", "auth", "drizzle"],
] as const;

function migrationFiles() {
  const files: Array<{ name: string; statements: string[] }> = [];
  const tables: string[] = [];
  for (const parts of MIGRATION_FOLDERS) {
    const folder = join(import.meta.dirname, "..", ...parts);
    for (const name of readdirSync(folder)
      .filter((file) => file.endsWith(".sql"))
      .sort()) {
      const text = readFileSync(join(folder, name), "utf8");
      for (const match of text.matchAll(/CREATE TABLE "([a-z_]+)"/g)) {
        if (match[1] !== undefined) tables.push(match[1]);
      }
      files.push({
        name,
        statements: text
          .split("--> statement-breakpoint")
          .map((statement) => statement.trim())
          .filter((statement) => statement.length > 0),
      });
    }
  }
  return { files, tables };
}

const occupied = await db.execute<{ tables: number }>(
  sql`select count(*)::int as tables from pg_tables where schemaname = 'public'`,
);
if ((occupied.rows[0]?.tables ?? 0) > 0) {
  console.error("service transactions: refusing to run - this database already has tables.");
  await closeDatabases();
  process.exit(1);
}

const { files, tables } = migrationFiles();
const ONE_DEFAULT_MIGRATION = "0001_one_default_menu.sql";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A constraint that refuses one value, added for one case and removed after it. NOT VALID, so
 * rows written by earlier cases are not re-checked - only the writes this case makes are.
 */
async function refusing(table: string, check: string, run: () => Promise<void>) {
  const name = `test_refuse_${crypto.randomUUID().slice(0, 8)}`;
  await db.execute(
    sql.raw(`alter table "${table}" add constraint "${name}" check (${check}) not valid`),
  );
  try {
    await run();
  } finally {
    await db.execute(sql.raw(`alter table "${table}" drop constraint "${name}"`));
  }
}

/* ── Fixtures ────────────────────────────────────────────────────────────── */

const organizationId = `org_${crypto.randomUUID()}`;
const id = () => crypto.randomUUID();

async function catalogFixture() {
  const restaurantId = id();
  await restaurantService.create({
    id: restaurantId,
    organizationId,
    createdById: "user_1",
    name: "Test Kitchen",
    slug: `test-${restaurantId.slice(0, 8)}`,
  });
  const branchId = id();
  await branchService.create({ id: branchId, organizationId, restaurantId, name: "Main" });
  const menuId = id();
  await menuService.create({ id: menuId, organizationId, restaurantId, name: "All day" });
  const categoryId = id();
  await categoryService.create({ id: categoryId, organizationId, menuId, name: "Mains" });
  const item = async (name: string, pricePaise: number, sortOrder: number) => {
    const itemId = id();
    await itemService.create({
      id: itemId,
      organizationId,
      menuId,
      categoryId,
      name,
      pricePaise,
      sortOrder,
    });
    return itemId;
  };
  return { restaurantId, branchId, menuId, categoryId, item };
}

/**
 * Restaurants that already hold several default menus - what a race, or the old hundred-menu
 * demotion loop, could leave behind - seeded just before the migration that adds the index.
 * The migration must keep the most recently written default and demote the rest.
 */
async function seedDuplicateDefaults() {
  const hour = 60 * 60 * 1000;
  const at = (hoursAgo: number) => new Date(Date.now() - hoursAgo * hour);
  const crowded = id();
  const tidy = id();
  for (const restaurantId of [crowded, tidy]) {
    await db.insert(restaurant).values({
      id: restaurantId,
      organizationId,
      createdById: "user_1",
      name: "Seeded",
      slug: `seeded-${restaurantId.slice(0, 8)}`,
    });
  }
  const seeded = {
    oldest: { createdAt: at(5), updatedAt: at(4), isDefault: true },
    newestWrite: { createdAt: at(6), updatedAt: at(1), isDefault: true },
    newestRow: { createdAt: at(2), updatedAt: at(2), isDefault: true },
    plain: { createdAt: at(1), updatedAt: at(0), isDefault: false },
  };
  const ids = { oldest: id(), newestWrite: id(), newestRow: id(), plain: id(), tidy: id() };
  for (const key of ["oldest", "newestWrite", "newestRow", "plain"] as const) {
    await db
      .insert(menu)
      .values({ id: ids[key], organizationId, restaurantId: crowded, name: key, ...seeded[key] });
  }
  await db
    .insert(menu)
    .values({ id: ids.tidy, organizationId, restaurantId: tidy, name: "only", isDefault: true });
  return ids;
}

try {
  let seededDefaults: Awaited<ReturnType<typeof seedDuplicateDefaults>> | null = null;
  for (const file of files) {
    if (file.name === ONE_DEFAULT_MIGRATION) seededDefaults = await seedDuplicateDefaults();
    for (const statement of file.statements) await db.execute(sql.raw(statement));
  }

  /* ── migration: duplicates demoted to the newest write, then the index ──── */
  {
    assert.ok(seededDefaults !== null, `${ONE_DEFAULT_MIGRATION} was not among the migrations`);
    const defaults = async (menuId: string) =>
      (await menuService.byId({ organizationId, id: menuId }))?.isDefault;
    assert.equal(
      await defaults(seededDefaults.newestWrite),
      true,
      "the latest write stays default",
    );
    assert.equal(await defaults(seededDefaults.oldest), false);
    assert.equal(await defaults(seededDefaults.newestRow), false);
    assert.equal(await defaults(seededDefaults.plain), false);
    assert.equal(await defaults(seededDefaults.tidy), true, "a restaurant with one is untouched");
  }

  const kitchen = await catalogFixture();

  /* ── combo: create and update write the combo and its groups together ─── */
  {
    const burger = await kitchen.item("Burger", 25_000, 0);
    const comboId = id();
    const combo = {
      id: comboId,
      organizationId,
      restaurantId: kitchen.restaurantId,
      name: "Lunch deal",
      pricingMode: "flat_rate",
      flatRatePaise: 30_000,
    };
    const group = (itemId: string) => ({
      name: "Main",
      minSelections: 1,
      maxSelections: 1,
      sortOrder: 0,
      items: [{ itemId, variantId: null, sortOrder: 0 }],
    });

    assert.notEqual(await comboService.createWithGroups(combo, [group(burger)]), null);

    await assert.rejects(
      comboService.updateWithGroups({
        organizationId,
        id: comboId,
        patch: { name: "Renamed" },
        groups: [group("no-such-item")],
      }),
    );
    assert.equal((await comboService.byId({ organizationId, id: comboId }))?.name, "Lunch deal");
    const structure = await comboService.structureFor({ organizationId, comboIds: [comboId] });
    assert.equal(structure.groups.length, 1, "the old groups survive a refused replacement");
    assert.deepEqual(
      structure.members.map((member) => member.itemId),
      [burger],
    );

    const orphanId = id();
    await assert.rejects(
      comboService.createWithGroups({ ...combo, id: orphanId }, [group("no-such-item")]),
    );
    assert.equal(await comboService.byId({ organizationId, id: orphanId }), null);
  }

  /* ── item: fields and variants together, variants updated in place ───── */
  {
    const itemId = id();
    await itemService.createWithVariants(
      {
        id: itemId,
        organizationId,
        menuId: kitchen.menuId,
        categoryId: kitchen.categoryId,
        name: "Pizza",
        pricePaise: 40_000,
      },
      [
        { name: "Small", pricePaise: 10_000, sortOrder: 0 },
        { name: "Large", pricePaise: 20_000, sortOrder: 1 },
      ],
    );
    const sized = async () =>
      new Map(
        (await itemService.variantsFor({ organizationId, itemIds: [itemId] })).map((row) => [
          row.name,
          row,
        ]),
      );
    const before = await sized();
    const small = before.get("Small")?.id;
    const large = before.get("Large")?.id;
    assert.ok(small !== undefined && large !== undefined);

    /** A combo offers the large size: its choice names the variant row by id. */
    const dealId = id();
    await comboService.createWithGroups(
      {
        id: dealId,
        organizationId,
        restaurantId: kitchen.restaurantId,
        name: "Pizza night",
        pricingMode: "flat_rate",
        flatRatePaise: 25_000,
      },
      [
        {
          name: "Pizza",
          minSelections: 1,
          maxSelections: 1,
          sortOrder: 0,
          items: [{ itemId, variantId: large, sortOrder: 0 }],
        },
      ],
    );
    const offered = async () =>
      (await comboService.structureFor({ organizationId, comboIds: [dealId] })).members.map(
        (row) => row.variantId,
      );

    /** Saving the dish - repricing one size, adding one - keeps every row and every choice. */
    await itemService.updateWithVariants({
      organizationId,
      id: itemId,
      patch: { name: "Pizza Margherita" },
      variants: [
        { id: small, name: "Small", pricePaise: 12_000, sortOrder: 0 },
        { id: large, name: "Large", pricePaise: 20_000, sortOrder: 2 },
        { name: "Medium", pricePaise: 16_000, sortOrder: 1 },
      ],
    });
    const after = await sized();
    assert.equal(after.get("Small")?.id, small, "a kept variant keeps its id");
    assert.equal(after.get("Small")?.pricePaise, 12_000, "and is updated in place");
    assert.equal(after.get("Large")?.id, large);
    assert.equal(after.get("Large")?.sortOrder, 2);
    assert.ok(after.has("Medium"));
    assert.deepEqual(await offered(), [large], "the combo still offers the large size");

    /** Dropping a size a combo offers is refused, naming the combo, and changes nothing. */
    await assert.rejects(
      itemService.updateWithVariants({
        organizationId,
        id: itemId,
        patch: { pricePaise: 99_900 },
        variants: [{ id: small, name: "Small", pricePaise: 12_000 }],
      }),
      (error: unknown) =>
        error instanceof ServiceError &&
        error.code === "CONFLICT" &&
        error.message.includes("Pizza night") &&
        error.message.includes('"Large"'),
    );
    assert.equal((await itemService.byId({ organizationId, id: itemId }))?.pricePaise, 40_000);
    assert.equal((await sized()).size, 3);
    assert.deepEqual(await offered(), [large]);

    /** Dropping a size nobody offers just removes that one row. */
    const medium = after.get("Medium")?.id;
    await itemService.updateWithVariants({
      organizationId,
      id: itemId,
      patch: {},
      variants: [
        { id: medium, name: "Medium", pricePaise: 16_000 },
        { id: large, name: "Large", pricePaise: 20_000 },
      ],
    });
    assert.deepEqual([...(await sized()).keys()].sort(), ["Large", "Medium"]);
    assert.deepEqual(await offered(), [large]);

    /** The same variant twice is refused before anything is written. */
    await assert.rejects(
      itemService.updateWithVariants({
        organizationId,
        id: itemId,
        patch: { pricePaise: 99_900 },
        variants: [
          { id: large, name: "Large", pricePaise: 20_000 },
          { id: large, name: "Large again", pricePaise: 21_000 },
        ],
      }),
      (error: unknown) => error instanceof ServiceError && error.code === "INVALID_INPUT",
    );
    assert.equal((await itemService.byId({ organizationId, id: itemId }))?.pricePaise, 40_000);

    /** A dish whose variants the database refuses is not created at all. */
    const orphanId = id();
    await refusing(getTableName(menuItemVariant), "price_paise <> 777", async () => {
      await assert.rejects(
        itemService.createWithVariants(
          {
            id: orphanId,
            organizationId,
            menuId: kitchen.menuId,
            categoryId: kitchen.categoryId,
            name: "Calzone",
            pricePaise: 30_000,
          },
          [{ name: "Refused", pricePaise: 777 }],
        ),
      );
    });
    assert.equal(await itemService.byId({ organizationId, id: orphanId }), null);
  }

  /* ── modifier: group and options together ──────────────────────────────── */
  {
    const itemId = await kitchen.item("Fries", 9_000, 0);
    const modifierId = id();
    const clash = id();
    const option = (name: string) => ({ id: clash, organizationId, modifierId, name });
    await assert.rejects(
      modifierService.createWithOptions({ id: modifierId, organizationId, itemId, name: "Dip" }, [
        option("Ketchup"),
        option("Mayo"),
      ]),
    );
    assert.equal(await modifierService.byId({ organizationId, id: modifierId }), null);
  }

  /* ── bulk price and reorder: all rows or none ──────────────────────────── */
  {
    const a = await kitchen.item("A", 1_000, 5);
    const b = await kitchen.item("B", 2_000, 6);
    const c = await kitchen.item("C", 3_000, 7);

    await refusing(getTableName(menuItem), "price_paise <> 777", async () => {
      await assert.rejects(
        itemService.setPrices({
          organizationId,
          prices: [
            { id: a, pricePaise: 1_500 },
            { id: b, pricePaise: 777 },
          ],
        }),
      );
    });
    assert.equal((await itemService.byId({ organizationId, id: a }))?.pricePaise, 1_000);

    await refusing(getTableName(menuItem), "sort_order <> 2", async () => {
      await assert.rejects(itemService.reorder({ organizationId, ids: [c, b, a] }));
    });
    const orders = await itemService.byIds({ organizationId, ids: [a, b, c] });
    assert.deepEqual(
      orders.map((row) => [row.name, row.sortOrder]).sort(),
      [
        ["A", 5],
        ["B", 6],
        ["C", 7],
      ],
      "a reorder refused at its third row leaves the first two where they were",
    );

    assert.equal(await itemService.reorder({ organizationId, ids: [c, b, a, "missing"] }), 3);
    const reordered = await itemService.byIds({ organizationId, ids: [a, b, c] });
    assert.deepEqual(reordered.map((row) => [row.name, row.sortOrder]).sort(), [
      ["A", 2],
      ["B", 1],
      ["C", 0],
    ]);
  }

  /* ── menu: promoting one default demotes every other, in one write ─────── */
  {
    const first = id();
    const second = id();
    const base = { organizationId, restaurantId: kitchen.restaurantId, name: "Menu" };
    await menuService.create({ ...base, id: first, isDefault: true });
    await menuService.create({ ...base, id: second, isDefault: true });
    assert.equal((await menuService.byId({ organizationId, id: first }))?.isDefault, false);
    assert.equal((await menuService.byId({ organizationId, id: second }))?.isDefault, true);

    await menuService.update({ organizationId, id: first, patch: { isDefault: true } });
    assert.equal((await menuService.byId({ organizationId, id: first }))?.isDefault, true);
    assert.equal((await menuService.byId({ organizationId, id: second }))?.isDefault, false);

    /**
     * The race, forced: a promotion is held open, uncommitted, while a second one runs. The
     * second cannot see the first's default to demote it, so its own write meets it in the
     * unique index and waits; when the first commits, the second fails, runs again, demotes
     * it and wins - one default, both requests answered.
     */
    const held = id();
    const racer = id();
    let second$: Promise<unknown> = Promise.resolve();
    await db.transaction(async (tx) => {
      await tx.update(menu).set({ isDefault: false }).where(eq(menu.id, first));
      await tx.insert(menu).values({ ...base, id: held, isDefault: true });
      second$ = menuService.create({ ...base, id: racer, isDefault: true });
      await sleep(300);
    });
    await second$;
    const standing = (
      await menuService.list({
        organizationId,
        limit: 100,
        cursor: null,
        restaurantId: kitchen.restaurantId,
      })
    ).items.filter((row) => row.isDefault);
    assert.deepEqual(
      standing.map((row) => row.id),
      [racer],
      "two promotions at once leave exactly one default - the later one",
    );

    await assert.rejects(
      db.insert(menu).values({ ...base, id: id(), isDefault: true }),
      "the database itself refuses a second default",
    );
  }

  /* ── branch: the week and the live switch together ─────────────────────── */
  {
    const week = (opensAt: string, days: readonly number[]) =>
      days.map((dayOfWeek) => ({
        id: id(),
        organizationId,
        branchId: kitchen.branchId,
        dayOfWeek,
        opensAt,
        closesAt: "22:00",
      }));

    assert.notEqual(
      await branchService.setWeek({
        organizationId,
        branchId: kitchen.branchId,
        rows: week("09:00", [0, 1, 2, 3, 4, 5, 6]),
        isLive: true,
      }),
      null,
    );

    await assert.rejects(
      branchService.setWeek({
        organizationId,
        branchId: kitchen.branchId,
        rows: week("11:00", [0, 1, 2, 3, 4, 5, 5]),
        isLive: false,
      }),
    );
    const hours = await branchService.hoursFor({ organizationId, branchIds: [kitchen.branchId] });
    assert.equal(hours.length, 7, "a refused week leaves the old week standing");
    assert.ok(hours.every((row) => row.opensAt.startsWith("09:00")));
    assert.equal(
      (await branchService.byId({ organizationId, id: kitchen.branchId }))?.isLive,
      true,
    );
  }

  /* ── floor: places and their parameter values together ─────────────────── */
  {
    const branchId = id();
    const zone = id();
    const seats = id();
    for (const [definitionId, key] of [
      [zone, "zone"],
      [seats, "seats"],
    ] as const) {
      await parameterService.create({
        id: definitionId,
        organizationId,
        key,
        label: key,
        dataType: "text",
      });
    }
    const values = (label: string) => ({ id: id(), organizationId, branchId, label });

    const lonely = values("T1");
    await assert.rejects(
      placeService.createWithParameters(lonely, [{ definitionId: "missing", value: "x" }]),
    );
    assert.equal(await placeService.byId({ organizationId, id: lonely.id }), null);

    const grid = [values("A1"), values("A2")];
    await assert.rejects(
      placeService.createManyWithParameters({
        organizationId,
        values: grid,
        entries: [{ definitionId: "missing", value: "x" }],
      }),
    );
    assert.deepEqual(
      await placeService.byLabels({ organizationId, branchId, labels: ["A1", "A2"] }),
      [],
    );

    const created = await placeService.createManyWithParameters({
      organizationId,
      values: grid,
      entries: [{ definitionId: zone, value: "window" }],
    });
    assert.equal(created.length, 2);
    const placeIds = created.map((row) => row.id);

    /** One statement for every place and value: a repeated definition takes its last value. */
    await parameterService.assign({
      organizationId,
      placeIds: [...placeIds, ...placeIds],
      entries: [
        { definitionId: zone, value: "aisle" },
        { definitionId: seats, value: "two" },
        { definitionId: zone, value: "booth" },
      ],
    });
    const stored = await parameterService.valuesFor({ organizationId, placeIds });
    assert.equal(stored.length, 4, "an upsert, not a second row per value");
    assert.ok(
      stored.filter((row) => row.definitionId === zone).every((row) => row.value === "booth"),
    );

    await assert.rejects(
      parameterService.assign({
        organizationId,
        placeIds: [...placeIds, "no-such-place"],
        entries: [{ definitionId: seats, value: "six" }],
      }),
    );
    const untouched = await parameterService.valuesFor({ organizationId, placeIds });
    assert.ok(
      untouched.filter((row) => row.definitionId === seats).every((row) => row.value === "two"),
      "a bulk assignment refused for one place writes nothing to the others",
    );

    /**
     * Text that looks like JSON reads back as the text it is. drizzle's jsonb used to parse
     * the driver's already-parsed value a second time, so "2" came back as the number 2.
     */
    await parameterService.assign({
      organizationId,
      placeIds,
      entries: [
        { definitionId: zone, value: "2" },
        { definitionId: seats, value: "true" },
      ],
    });
    const lookalikes = await parameterService.valuesFor({ organizationId, placeIds });
    assert.ok(lookalikes.every((row) => row.value === "2" || row.value === "true"));
    assert.ok(lookalikes.every((row) => typeof row.value === "string"));
    const storedTypes = await db.execute<{ kind: string }>(
      sql`select distinct jsonb_typeof(value) as kind from flr_place_parameter_value
          where organization_id = ${organizationId}`,
    );
    assert.deepEqual(
      storedTypes.rows.map((row) => row.kind),
      ["string"],
      "and it was always stored as a JSON string - nothing already written needs migrating",
    );
    await parameterService.assign({
      organizationId,
      placeIds,
      entries: [{ definitionId: seats, value: 2 }],
    });
    assert.ok(
      (await parameterService.valuesFor({ organizationId, placeIds }))
        .filter((row) => row.definitionId === seats)
        .every((row) => row.value === 2),
      "a real number still reads back as a number",
    );

    /** Another organisation's place, or definition, is refused - and nothing is written. */
    const elsewhere = `org_${id()}`;
    const theirPlace = await placeService.create({
      id: id(),
      organizationId: elsewhere,
      branchId,
      label: "Theirs",
    });
    const theirDefinition = id();
    await parameterService.create({
      id: theirDefinition,
      organizationId: elsewhere,
      key: "theirs",
      label: "Theirs",
      dataType: "text",
    });
    assert.ok(theirPlace !== null);
    await assert.rejects(
      parameterService.assign({
        organizationId,
        placeIds: [...placeIds, theirPlace.id],
        entries: [{ definitionId: zone, value: "mine now" }],
      }),
      (error: unknown) => error instanceof ServiceError && error.code === "NOT_FOUND",
    );
    await assert.rejects(
      parameterService.assign({
        organizationId,
        placeIds,
        entries: [{ definitionId: theirDefinition, value: "x" }],
      }),
      (error: unknown) => error instanceof ServiceError && error.code === "NOT_FOUND",
    );
    assert.deepEqual(
      await parameterService.valuesFor({ organizationId: elsewhere, placeIds: [theirPlace.id] }),
      [],
    );
    assert.ok(
      (await parameterService.valuesFor({ organizationId, placeIds })).every(
        (row) => row.value !== "mine now" && row.definitionId !== theirDefinition,
      ),
    );

    const [first] = placeIds;
    assert.ok(first !== undefined);
    await assert.rejects(
      placeService.updateWithParameters({
        organizationId,
        id: first,
        patch: { capacity: 8 },
        entries: [{ definitionId: "missing", value: "x" }],
      }),
    );
    assert.notEqual((await placeService.byId({ organizationId, id: first }))?.capacity, 8);

    await refusing(getTableName(place), "position_x <> 999", async () => {
      await assert.rejects(
        placeService.moveMany({
          organizationId,
          positions: placeIds.map((placeId, index) => ({
            id: placeId,
            positionX: index === 0 ? "10" : "999",
            positionY: "10",
          })),
        }),
      );
    });
    assert.equal((await placeService.byId({ organizationId, id: first }))?.positionX, null);
  }

  /* ── qr: a scan's session, scan row and counters together ──────────────── */
  {
    const codeId = id();
    await qrService.create({
      id: codeId,
      organizationId,
      restaurantId: kitchen.restaurantId,
      type: "table",
      token: `tok_${codeId.slice(0, 8)}`,
    });
    const open = (anonymousId: string) =>
      sessionService.open({
        id: id(),
        organizationId,
        qrCodeId: codeId,
        restaurantId: kitchen.restaurantId,
        anonymousId,
      });

    assert.notEqual(await open("device-1"), null);
    assert.notEqual(await open("device-1"), null);
    let code = await qrService.byId({ organizationId, id: codeId });
    assert.equal(code?.scanCount, 2);
    assert.equal(code?.uniqueScanCount, 1, "the same device twice is one unique scan");

    const refusedSession = id();
    await refusing(getTableName(qrScan), "anonymous_id <> 'refused'", async () => {
      await assert.rejects(
        sessionService.open({
          id: refusedSession,
          organizationId,
          qrCodeId: codeId,
          restaurantId: kitchen.restaurantId,
          anonymousId: "refused",
        }),
      );
    });
    assert.equal(await sessionService.byId({ organizationId, id: refusedSession }), null);
    code = await qrService.byId({ organizationId, id: codeId });
    assert.equal(code?.scanCount, 2, "a refused scan moves no counter");

    /** A design the database refuses takes the code minted for it down with it. */
    const design = {
      organizationId,
      name: "Tent",
      slug: "tent",
      template: "table_tent",
      theme: {},
      slots: {},
    };
    await cardService.create({ ...design, id: id(), qrCodeId: null });
    const mintedId = id();
    await assert.rejects(
      cardService.createWithCode(
        { ...design, id: id() },
        {
          id: mintedId,
          organizationId,
          restaurantId: "",
          type: "request",
          token: `tok_${mintedId.slice(0, 8)}`,
        },
      ),
    );
    assert.equal(await qrService.byId({ organizationId, id: mintedId }), null);

    /** A print run is one statement: a clashing token refuses every code in it. */
    const run = [id(), id()];
    await assert.rejects(
      qrService.createMany(
        run.map((codeRunId) => ({
          id: codeRunId,
          organizationId,
          restaurantId: "",
          type: "table",
          token: "same-token",
        })),
      ),
    );
    assert.deepEqual(await qrService.byIds({ organizationId, ids: run }), []);
  }

  /* ── identity: two owners at once can never leave none ─────────────────── */
  {
    const people = [id(), id(), id()];
    for (const [index, userId] of people.entries()) {
      await identityDb
        .insert(user)
        .values({ id: userId, name: `Person ${index}`, email: `${userId}@example.test` });
    }
    const [ana, ben, cai] = people;
    assert.ok(ana !== undefined && ben !== undefined && cai !== undefined);
    const created = await identityService.createOrganization({
      name: "Two owners",
      slug: `two-owners-${id().slice(0, 8)}`,
      ownerId: ana,
      ownerRole: "owner",
    });
    assert.ok(created !== null);
    const tenant = created.id;
    const seatOf = async (userId: string) => {
      const own = await identityService.membershipOf({ organizationId: tenant, userId });
      assert.ok(own !== null);
      return own.id;
    };
    await identityDb.insert(member).values([
      { id: id(), organizationId: tenant, userId: ben, role: "owner" },
      { id: id(), organizationId: tenant, userId: cai, role: "admin" },
    ]);
    const anaSeat = await seatOf(ana);
    const benSeat = await seatOf(ben);
    const owners = async () =>
      (await identityService.members(tenant)).filter((row) => row.role === "owner").length;

    /**
     * Held open: a transaction has the roster locked, as a slow seat change would. Both owners
     * try to demote each other behind it; once it commits they run one after the other, and
     * the second sees one owner left. Without the lock both read "two owners" and both went.
     */
    const contested = async (
      changes: () => [Promise<{ outcome: string }>, Promise<{ outcome: string }>],
    ) => {
      let raced: Promise<Array<{ outcome: string }>> = Promise.resolve([]);
      await identityDb.transaction(async (tx) => {
        await tx.select().from(member).where(eq(member.organizationId, tenant)).for("update");
        raced = Promise.all(changes());
        await sleep(300);
      });
      return (await raced).map((result) => result.outcome).sort();
    };

    assert.deepEqual(
      await contested(() => [
        identityService.setMemberRole({ organizationId: tenant, memberId: anaSeat, role: "admin" }),
        identityService.setMemberRole({ organizationId: tenant, memberId: benSeat, role: "admin" }),
      ]),
      ["changed", "last_owner"],
    );
    assert.equal(await owners(), 1, "two owners demoting each other leave one");

    await identityService.setMemberRole({
      organizationId: tenant,
      memberId: anaSeat,
      role: "owner",
    });
    await identityService.setMemberRole({
      organizationId: tenant,
      memberId: benSeat,
      role: "owner",
    });
    assert.equal(await owners(), 2);
    assert.deepEqual(
      await contested(() => [
        identityService.removeMember({ organizationId: tenant, memberId: anaSeat }),
        identityService.removeMember({ organizationId: tenant, memberId: benSeat }),
      ]),
      ["last_owner", "removed"],
    );
    assert.equal(await owners(), 1, "two owners removing each other leave one");

    const lastSeat = (await identityService.members(tenant)).find((row) => row.role === "owner");
    assert.ok(lastSeat !== undefined);
    assert.deepEqual(
      await identityService.removeMember({ organizationId: tenant, memberId: lastSeat.id }),
      { outcome: "last_owner" },
      "the last owner cannot be removed, even by their own seat id",
    );
    assert.deepEqual(
      await identityService.removeMember({ organizationId: `org_${id()}`, memberId: lastSeat.id }),
      { outcome: "missing" },
      "a seat from another organisation is simply not there",
    );
  }

  console.log("service transactions: ok");
} finally {
  await db.execute(
    sql.raw(`drop table if exists ${tables.map((table) => `"${table}"`).join(", ")} cascade`),
  );
  await closeDatabases();
}
