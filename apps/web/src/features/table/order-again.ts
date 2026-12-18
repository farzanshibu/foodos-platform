/**
 * SOT: order-again, reorder, rebuild-order-lines
 * WHAT   Turning a placed order back into basket lines - dish, size, add-ons, quantity, note,
 *        and combos - checked against the menu as it is right now.
 * WHY    An order line is a priced SNAPSHOT and a basket line is a CHOICE; they are not the
 *        same shape. Most of a dish line survives pricing (its option ids come back), so it
 *        rebuilds exactly. A combo's children do not say which group they were picked in, so
 *        each is matched to the one group of the combo that offers it - and when two groups
 *        offer the same dish, which one it came from cannot be known, so that combo is left
 *        out with a reason rather than guessed at. The same goes for a dish whose sizes or
 *        add-ons have changed since: re-adding it would be ordering something the diner did
 *        not choose.
 * HOW    Pure. The caller fetches the menu, hands it in, and adds `lines` through the same
 *        `add` every other screen uses; `unavailable` and `changed` are the names to tell the
 *        diner about.
 * WHERE  apps/web/src/features/table/order-tracker.tsx, cart-store.ts, modifier-rules.ts,
 *        packages/contracts/src/resources/pricing.contract.ts (pricedLineDto, cartLineInput)
 */
import type { OutputOf } from "@foodos/contracts";

import type { CartLine } from "@/features/table/cart-store";

// Relative, so tests/order-again.test.ts can load this file without the app's path alias.
import { isUnmet } from "./modifier-rules";

type Order = OutputOf<"order", "read">["items"][number];
type OrderLine = Order["lines"][number];
type ItemLine = Extract<OrderLine, { kind: "item" }>;
type ComboLine = Extract<OrderLine, { kind: "combo" }>;
type Dish = OutputOf<"menuItem", "read">["items"][number];
type Combo = OutputOf<"combo", "read">["items"][number];
type Selection = Extract<CartLine, { kind: "combo" }>["selections"][number];

/** Why a line could not come back. */
type Skip = "unavailable" | "changed";

export type Rebuilt = {
  readonly lines: readonly CartLine[];
  /** Off the menu or sold out right now. */
  readonly unavailable: readonly string[];
  /** Still on the menu, but its sizes, add-ons or combo choices no longer line up. */
  readonly changed: readonly string[];
};

export function rebuildOrder(
  lines: readonly OrderLine[],
  dishes: readonly Dish[],
  combos: readonly Combo[] | null,
): Rebuilt {
  const rebuilt: CartLine[] = [];
  const unavailable: string[] = [];
  const changed: string[] = [];

  for (const line of lines) {
    const result =
      line.kind === "item" ? rebuildItem(line, dishes) : rebuildCombo(line, combos ?? []);
    if (result === "unavailable") unavailable.push(line.nameSnapshot);
    else if (result === "changed") changed.push(line.nameSnapshot);
    else rebuilt.push(result);
  }

  return { lines: rebuilt, unavailable, changed };
}

function rebuildItem(line: ItemLine, dishes: readonly Dish[]): CartLine | Skip {
  const dish = dishes.find((candidate) => candidate.id === line.itemId);
  if (dish === undefined || !dish.isAvailable) return "unavailable";

  // A size that has gone, or sizes that arrived since: which one is not ours to pick.
  if (line.variantId === null ? dish.variants.length > 0 : !hasVariant(dish, line.variantId)) {
    return "changed";
  }

  const groups = new Map<string, string[]>();
  for (const picked of line.modifiers) {
    const modifier = dish.modifiers.find((candidate) => candidate.id === picked.modifierId);
    const option = modifier?.options.find((candidate) => candidate.id === picked.optionId);
    if (option === undefined || !option.isAvailable) return "changed";
    groups.set(picked.modifierId, [...(groups.get(picked.modifierId) ?? []), picked.optionId]);
  }
  // A group that became required, or whose limits moved, would be refused at pricing.
  if (dish.modifiers.some((modifier) => isUnmet(modifier, groups.get(modifier.id)?.length ?? 0))) {
    return "changed";
  }

  return {
    kind: "item",
    itemId: dish.id,
    ...(line.variantId === null ? {} : { variantId: line.variantId }),
    quantity: line.quantity,
    modifiers: [...groups].map(([modifierId, optionIds]) => ({ modifierId, optionIds })),
    ...(line.notes === null ? {} : { notes: line.notes }),
  };
}

function hasVariant(dish: Dish, variantId: string): boolean {
  return dish.variants.some((variant) => variant.id === variantId);
}

function rebuildCombo(line: ComboLine, combos: readonly Combo[]): CartLine | Skip {
  const combo = combos.find((candidate) => candidate.id === line.comboId);
  if (combo === undefined || !combo.isAvailable) return "unavailable";
  if (line.children.length === 0) return "changed";

  const selections: Selection[] = [];
  for (const child of line.children) {
    const offers = (group: Combo["groups"][number]) =>
      group.items.find(
        (option) => option.itemId === child.itemId && option.variantId === child.variantId,
      );
    const homes = combo.groups.filter((group) => offers(group) !== undefined);
    const home = homes[0];
    // No group offers it any more, or two do and the snapshot cannot say which.
    if (home === undefined || homes.length > 1) return "changed";
    if (offers(home)?.isAvailable !== true) return "unavailable";
    selections.push({
      groupId: home.id,
      itemId: child.itemId,
      ...(child.variantId === null ? {} : { variantId: child.variantId }),
      quantity: child.quantity,
    });
  }

  const fits = combo.groups.every((group) => {
    const held = selections.filter((selection) => selection.groupId === group.id).length;
    return (
      held >= group.minSelections && (group.maxSelections === null || held <= group.maxSelections)
    );
  });
  if (!fits) return "changed";

  return {
    kind: "combo",
    comboId: combo.id,
    quantity: line.quantity,
    selections,
    ...(line.notes === null ? {} : { notes: line.notes }),
  };
}
