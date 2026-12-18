/**
 * SOT: order-again-assertions, reorder-rebuild-assertions
 * WHAT   Plain assertions for "Order again": a placed order's priced lines turned back into
 *        basket lines against the menu as it is now. Run with
 *        `tsx tests/order-again.test.ts` - no runner, no config, no new dependency.
 * WHY    The rebuild must never guess. A dish that is gone, a size that has changed, an add-on
 *        that is sold out, or a combo child that two groups could have come from must be left
 *        out and named - re-adding any of them would put something in the basket the diner
 *        did not choose. None of those mistakes throws, so they are pinned here.
 * WHERE  apps/web/src/features/table/order-again.ts, modifier-rules.ts
 */
import assert from "node:assert/strict";

import { rebuildOrder } from "../apps/web/src/features/table/order-again";
import type { OutputOf } from "../packages/contracts/src";

type Check = { name: string; run: () => void };
type Dish = OutputOf<"menuItem", "read">["items"][number];
type Combo = OutputOf<"combo", "read">["items"][number];
type OrderLine = OutputOf<"order", "read">["items"][number]["lines"][number];

const WHEN = new Date("2026-12-01T12:00:00.000Z");

function dish(overrides: Partial<Dish> & { id: string; name: string }): Dish {
  return {
    menuId: "menu-1",
    categoryId: "cat-1",
    description: null,
    imageUrl: null,
    pricePaise: 20_000,
    discountPricePaise: null,
    sku: null,
    prepTimeMinutes: null,
    calories: null,
    ingredients: null,
    allergens: [],
    spiceLevel: null,
    dietaryLabels: [],
    isAvailable: true,
    availableFrom: null,
    availableTo: null,
    taxRateId: null,
    taxPercent: null,
    sortOrder: 0,
    variants: [],
    modifiers: [],
    createdAt: WHEN,
    ...overrides,
  };
}

const PANEER = dish({
  id: "paneer",
  name: "Paneer tikka",
  variants: [
    { id: "half", name: "Half", pricePaise: 18_000, isDefault: true, sortOrder: 0 },
    { id: "full", name: "Full", pricePaise: 30_000, isDefault: false, sortOrder: 1 },
  ],
  modifiers: [
    {
      id: "dip",
      itemId: "paneer",
      name: "Dip",
      isRequired: true,
      minSelections: 1,
      maxSelections: 1,
      sortOrder: 0,
      options: [
        {
          id: "mint",
          name: "Mint",
          priceDeltaPaise: 0,
          isDefault: true,
          isAvailable: true,
          sortOrder: 0,
        },
        {
          id: "chilli",
          name: "Chilli",
          priceDeltaPaise: 0,
          isDefault: false,
          isAvailable: false,
          sortOrder: 1,
        },
      ],
    },
  ],
});
const NAAN = dish({ id: "naan", name: "Butter naan" });
const LASSI = dish({ id: "lassi", name: "Lassi" });

function itemLine(overrides: Partial<Extract<OrderLine, { kind: "item" }>>): OrderLine {
  return {
    kind: "item",
    itemId: "naan",
    variantId: null,
    nameSnapshot: "Butter naan",
    variantNameSnapshot: null,
    quantity: 1,
    unitPricePaise: 6_000,
    lineTotalPaise: 6_000,
    modifiers: [],
    taxPercent: 5,
    taxPaise: 300,
    notes: null,
    ...overrides,
  };
}

function comboLine(children: { itemId: string; quantity?: number }[]): OrderLine {
  return {
    kind: "combo",
    comboId: "thali",
    nameSnapshot: "Thali",
    quantity: 2,
    unitPricePaise: 40_000,
    lineTotalPaise: 80_000,
    referencePricePaise: 45_000,
    savingsPaise: 5_000,
    taxPercent: 5,
    taxPaise: 4_000,
    notes: "No onion",
    children: children.map((child) => ({
      itemId: child.itemId,
      variantId: null,
      nameSnapshot: child.itemId,
      variantNameSnapshot: null,
      quantity: child.quantity ?? 1,
      unitPriceSnapshotPaise: 10_000,
      lineTotalPaise: 0,
    })),
  };
}

function option(itemId: string, isAvailable = true) {
  return {
    itemId,
    variantId: null,
    name: itemId,
    variantName: null,
    unitPricePaise: 10_000,
    isAvailable,
    sortOrder: 0,
  };
}

function thali(groups: Combo["groups"]): Combo {
  return {
    id: "thali",
    restaurantId: "r-1",
    branchId: null,
    name: "Thali",
    description: null,
    imageUrl: null,
    pricingMode: "flat_rate",
    flatRatePaise: 40_000,
    flatPercentage: null,
    taxRateId: null,
    isAvailable: true,
    sortOrder: 0,
    groups,
    hint: {
      displayPricePaise: 40_000,
      referencePricePaise: 45_000,
      savingsPaise: 5_000,
      badge: null,
    },
    createdAt: WHEN,
  };
}

const MAINS = {
  id: "mains",
  name: "Main",
  minSelections: 1,
  maxSelections: 1,
  sortOrder: 0,
  items: [option("paneer"), option("dal")],
};
const BREADS = {
  id: "breads",
  name: "Bread",
  minSelections: 1,
  maxSelections: 2,
  sortOrder: 1,
  items: [option("naan"), option("roti")],
};

const checks: Check[] = [
  {
    name: "a dish line comes back exactly: size, add-ons, quantity and note",
    run: () => {
      const rebuilt = rebuildOrder(
        [
          itemLine({
            itemId: "paneer",
            variantId: "full",
            nameSnapshot: "Paneer tikka",
            quantity: 3,
            modifiers: [
              { modifierId: "dip", optionId: "mint", nameSnapshot: "Mint", priceDeltaPaise: 0 },
            ],
            notes: "Extra crisp",
          }),
        ],
        [PANEER],
        null,
      );
      assert.deepEqual(rebuilt.lines, [
        {
          kind: "item",
          itemId: "paneer",
          variantId: "full",
          quantity: 3,
          modifiers: [{ modifierId: "dip", optionIds: ["mint"] }],
          notes: "Extra crisp",
        },
      ]);
      assert.deepEqual(rebuilt.unavailable, []);
      assert.deepEqual(rebuilt.changed, []);
    },
  },
  {
    name: "a dish no longer on the menu, or sold out, is named as unavailable",
    run: () => {
      const rebuilt = rebuildOrder(
        [itemLine({}), itemLine({ itemId: "lassi", nameSnapshot: "Lassi" })],
        [{ ...LASSI, isAvailable: false }],
        null,
      );
      assert.deepEqual(rebuilt.lines, []);
      assert.deepEqual(rebuilt.unavailable, ["Butter naan", "Lassi"]);
    },
  },
  {
    name: "a size that is gone, or sizes added since, is a change - never a guessed size",
    run: () => {
      const gone = rebuildOrder(
        [itemLine({ itemId: "paneer", variantId: "quarter", nameSnapshot: "Paneer tikka" })],
        [PANEER],
        null,
      );
      assert.deepEqual(gone.changed, ["Paneer tikka"]);
      const added = rebuildOrder([itemLine({})], [{ ...NAAN, variants: PANEER.variants }], null);
      assert.deepEqual(added.changed, ["Butter naan"]);
      assert.deepEqual(added.lines, []);
    },
  },
  {
    name: "a sold-out add-on, or a required group left unanswered, is a change",
    run: () => {
      const soldOut = rebuildOrder(
        [
          itemLine({
            itemId: "paneer",
            variantId: "half",
            nameSnapshot: "Paneer tikka",
            modifiers: [
              {
                modifierId: "dip",
                optionId: "chilli",
                nameSnapshot: "Chilli",
                priceDeltaPaise: 0,
              },
            ],
          }),
        ],
        [PANEER],
        null,
      );
      assert.deepEqual(soldOut.changed, ["Paneer tikka"]);
      const unanswered = rebuildOrder(
        [itemLine({ itemId: "paneer", variantId: "half", nameSnapshot: "Paneer tikka" })],
        [PANEER],
        null,
      );
      assert.deepEqual(unanswered.changed, ["Paneer tikka"]);
    },
  },
  {
    name: "a combo's children are matched to the one group that offers each",
    run: () => {
      const rebuilt = rebuildOrder(
        [comboLine([{ itemId: "paneer" }, { itemId: "naan", quantity: 2 }])],
        [],
        [thali([MAINS, BREADS])],
      );
      assert.deepEqual(rebuilt.lines, [
        {
          kind: "combo",
          comboId: "thali",
          quantity: 2,
          selections: [
            { groupId: "mains", itemId: "paneer", quantity: 1 },
            { groupId: "breads", itemId: "naan", quantity: 2 },
          ],
          notes: "No onion",
        },
      ]);
    },
  },
  {
    name: "a combo child two groups could have come from is not guessed",
    run: () => {
      const both = { ...BREADS, items: [...BREADS.items, option("paneer")] };
      const rebuilt = rebuildOrder(
        [comboLine([{ itemId: "paneer" }, { itemId: "naan" }])],
        [],
        [thali([MAINS, both])],
      );
      assert.deepEqual(rebuilt.lines, []);
      assert.deepEqual(rebuilt.changed, ["Thali"]);
    },
  },
  {
    name: "a combo whose groups' rules no longer hold, or whose part sold out, is left out",
    run: () => {
      const stricter = { ...BREADS, minSelections: 2 };
      const rules = rebuildOrder(
        [comboLine([{ itemId: "paneer" }, { itemId: "naan" }])],
        [],
        [thali([MAINS, stricter])],
      );
      assert.deepEqual(rules.changed, ["Thali"]);
      const soldOut = { ...MAINS, items: [option("paneer", false), option("dal")] };
      const part = rebuildOrder(
        [comboLine([{ itemId: "paneer" }, { itemId: "naan" }])],
        [],
        [thali([soldOut, BREADS])],
      );
      assert.deepEqual(part.unavailable, ["Thali"]);
    },
  },
  {
    name: "combos are unavailable when the combo list could not be read",
    run: () => {
      const rebuilt = rebuildOrder(
        [comboLine([{ itemId: "paneer" }, { itemId: "naan" }]), itemLine({})],
        [NAAN],
        null,
      );
      assert.equal(rebuilt.lines.length, 1);
      assert.deepEqual(rebuilt.unavailable, ["Thali"]);
    },
  },
];

let failures = 0;
for (const check of checks) {
  try {
    check.run();
    console.log(`PASS  ${check.name}`);
  } catch (error) {
    failures += 1;
    console.log(`FAIL  ${check.name}`);
    console.log(`      ${error instanceof Error ? error.message : String(error)}`);
  }
}

console.log(`\n${checks.length - failures}/${checks.length} passed`);
if (failures > 0) process.exit(1);
