/**
 * SOT: menu-filters, diet-filter, allergen-filter, dietary-label-words, saved-filter-state
 * WHAT   The ways a guest narrows the menu beyond a search: "suitable for" chips for the
 *        dietary labels this menu actually uses, an "Avoid allergens" picker for the allergens
 *        it actually lists, and the words every dietary badge on the guest surface reads.
 * WHY    A chip for a label no dish carries is a filter that can only ever empty the menu, so
 *        only labels and allergens present on THIS menu are offered. Diets combine with AND -
 *        somebody vegan and gluten-free needs both - and allergens with "none of these".
 *        `contains_alcohol` is the one label that is a warning rather than a suitability, so
 *        its chip reads "Alcohol-free" and keeps the dishes WITHOUT it.
 * HOW    Pure predicates over the menu the server already sent; nothing here asks again. The
 *        allergen list is free text written by the restaurant, so it is matched trimmed and
 *        case-folded and shown in the first spelling the menu used - and, being the
 *        restaurant's words, never translated. The dietary labels are a closed vocabulary, so
 *        each has a catalogue key and reads in the diner's language. The picker says plainly
 *        that it is only as good as what the restaurant listed.
 * WHERE  apps/web/src/features/table/menu-board.tsx, item-sheet.tsx,
 *        packages/contracts/src/resources/catalog.contract.ts (DIETARY_LABELS)
 */
"use client";

import { DIETARY_LABELS, type OutputOf } from "@foodos/contracts";
import { Alert, AlertDescription } from "@foodos/ui/alert";
import { Badge } from "@foodos/ui/badge";
import { Button } from "@foodos/ui/button";
import { Checkbox } from "@foodos/ui/checkbox";
import { Drawer, DrawerContent } from "@foodos/ui/drawer";
import { cn } from "@foodos/ui/lib/utils";
import { ToggleGroup, ToggleGroupItem } from "@foodos/ui/toggle-group";
import {
  Alert02Icon,
  ArrowDown01Icon,
  FilterRemoveIcon,
  InformationCircleIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState } from "react";

import { ChoiceOption, DrawerFrame } from "@/features/table/drawer-parts";
import { useCopy } from "@/features/table/i18n/locale-provider";
import type { PlainKey } from "@/features/table/i18n/translate";

type Dish = OutputOf<"menuItem", "read">["items"][number];
export type DietaryLabel = (typeof DIETARY_LABELS)[number];

/**
 * What a dish's badge says about it: one whole word or phrase per label, as a catalogue key.
 * No default, so a label added to the contract is a compile error here until it has words.
 */
export function dietBadge(label: DietaryLabel): PlainKey {
  switch (label) {
    case "vegetarian":
      return "diet.vegetarian";
    case "vegan":
      return "diet.vegan";
    case "halal":
      return "diet.halal";
    case "jain":
      return "diet.jain";
    case "gluten_free":
      return "diet.glutenFree";
    case "egg_free":
      return "diet.eggFree";
    case "contains_alcohol":
      return "diet.containsAlcohol";
  }
}

/** What a filter chip says: what the diner needs the dish to be suitable for. */
function dietChip(label: DietaryLabel): PlainKey {
  return label === "contains_alcohol" ? "diet.alcoholFree" : dietBadge(label);
}

export type MenuFilters = {
  readonly diets: readonly DietaryLabel[];
  /** Allergen keys - see `allergenKey`. */
  readonly avoid: readonly string[];
  readonly savedOnly: boolean;
};

export const NO_FILTERS: MenuFilters = { diets: [], avoid: [], savedOnly: false };

export const isFiltering = (filters: MenuFilters): boolean =>
  filters.diets.length > 0 || filters.avoid.length > 0 || filters.savedOnly;

/** The restaurant types allergens freely: "Nuts", "nuts " and "NUTS" are one allergen. */
const allergenKey = (raw: string): string => raw.trim().toLowerCase();

function isDietaryLabel(value: string): value is DietaryLabel {
  return DIETARY_LABELS.some((label) => label === value);
}

/** The dietary labels at least one dish on this menu carries, in the vocabulary's order. */
export function dietsOn(dishes: readonly Dish[]): DietaryLabel[] {
  return DIETARY_LABELS.filter((label) =>
    dishes.some((dish) => dish.dietaryLabels.includes(label)),
  );
}

export type AllergenChoice = { readonly key: string; readonly label: string };

/** The allergens this menu lists, each once, in the first spelling the menu used. */
export function allergensOn(dishes: readonly Dish[]): AllergenChoice[] {
  const seen = new Map<string, string>();
  for (const dish of dishes) {
    for (const raw of dish.allergens) {
      const key = allergenKey(raw);
      if (key !== "" && !seen.has(key)) seen.set(key, raw.trim());
    }
  }
  return [...seen]
    .map(([key, label]) => ({ key, label }))
    .sort((left, right) => left.label.localeCompare(right.label));
}

/** Whether a dish survives the diner's filters. Search is applied separately by the board. */
export function suits(dish: Dish, filters: MenuFilters, saved: ReadonlySet<string>): boolean {
  if (filters.savedOnly && !saved.has(dish.id)) return false;
  const dietOk = filters.diets.every((label) =>
    label === "contains_alcohol"
      ? !dish.dietaryLabels.includes("contains_alcohol")
      : dish.dietaryLabels.includes(label),
  );
  if (!dietOk) return false;
  if (filters.avoid.length === 0) return true;
  return !dish.allergens.some((raw) => filters.avoid.includes(allergenKey(raw)));
}

/**
 * The chip row under the search box. It scrolls sideways rather than wrapping, so it costs
 * one row however many labels a menu uses, and it carries its own Clear once anything is on.
 */
export function MenuFilterBar({
  diets,
  allergens,
  filters,
  onFilters,
  onClear,
}: {
  diets: readonly DietaryLabel[];
  allergens: readonly AllergenChoice[];
  filters: MenuFilters;
  onFilters: (next: MenuFilters) => void;
  onClear: () => void;
}) {
  const { t } = useCopy();
  const [picking, setPicking] = useState(false);
  if (diets.length === 0 && allergens.length === 0) return null;

  const avoiding = filters.avoid.length;
  const active = filters.diets.length > 0 || avoiding > 0;

  return (
    <div className="-mx-4 -mt-3 overflow-x-auto px-4 py-1 [scrollbar-width:none]">
      <div className="flex w-max items-center gap-2">
        {diets.length === 0 ? null : (
          <ToggleGroup
            aria-label={t("filter.suitableFor")}
            variant="outline"
            size="lg"
            multiple
            value={[...filters.diets]}
            onValueChange={(values) => {
              onFilters({ ...filters, diets: values.filter(isDietaryLabel) });
            }}
          >
            {diets.map((label) => (
              <ToggleGroupItem
                key={label}
                value={label}
                className="relative px-3.5 after:absolute after:inset-x-0 after:-inset-y-1 aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary"
              >
                {t(dietChip(label))}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        )}

        {allergens.length === 0 ? null : (
          <Button
            variant="outline"
            size="lg"
            aria-haspopup="dialog"
            className={cn(
              "relative after:absolute after:inset-x-0 after:-inset-y-1",
              avoiding > 0 && "border-primary bg-primary/10 text-primary hover:text-primary",
            )}
            onClick={() => {
              setPicking(true);
            }}
          >
            <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} data-icon="inline-start" />
            {t("filter.avoidAllergens")}
            {avoiding > 0 ? (
              <Badge className="h-4 min-w-4 px-1 tabular-nums">{avoiding}</Badge>
            ) : (
              <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} data-icon="inline-end" />
            )}
          </Button>
        )}

        {active ? (
          <Button
            variant="ghost"
            size="lg"
            className="relative after:absolute after:inset-x-0 after:-inset-y-1"
            onClick={onClear}
          >
            <HugeiconsIcon icon={FilterRemoveIcon} strokeWidth={2} data-icon="inline-start" />
            {t("filter.clear")}
          </Button>
        ) : null}
      </div>

      <AllergenDrawer
        open={picking}
        onOpenChange={setPicking}
        allergens={allergens}
        avoid={filters.avoid}
        onAvoid={(avoid) => {
          onFilters({ ...filters, avoid });
        }}
      />
    </div>
  );
}

/**
 * Ticking an allergen hides every dish that lists it, at once - the menu behind the sheet is
 * already filtered when it closes. The caveat is not small print: an allergen the kitchen did
 * not write down is an allergen this cannot hide.
 */
function AllergenDrawer({
  open,
  onOpenChange,
  allergens,
  avoid,
  onAvoid,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  allergens: readonly AllergenChoice[];
  avoid: readonly string[];
  onAvoid: (next: string[]) => void;
}) {
  const { t } = useCopy();
  return (
    <Drawer open={open} onOpenChange={onOpenChange} showSwipeHandle>
      <DrawerContent>
        <DrawerFrame
          title={t("filter.avoidAllergens")}
          description={t("filter.allergenHint")}
          footer={
            <div className="flex items-center gap-3">
              {avoid.length === 0 ? null : (
                <Button
                  variant="outline"
                  size="touch"
                  onClick={() => {
                    onAvoid([]);
                  }}
                >
                  {t("common.clear")}
                </Button>
              )}
              <Button
                size="touch"
                className="flex-1"
                onClick={() => {
                  onOpenChange(false);
                }}
              >
                {t("common.done")}
              </Button>
            </div>
          }
        >
          <div className="flex flex-col gap-4">
            <Alert variant="warning">
              <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={2} />
              <AlertDescription>{t("filter.allergenCaveat")}</AlertDescription>
            </Alert>
            <div data-slot="checkbox-group" className="flex flex-col gap-3">
              {allergens.map((allergen) => {
                const checked = avoid.includes(allergen.key);
                return (
                  <ChoiceOption
                    key={allergen.key}
                    control={
                      <Checkbox
                        checked={checked}
                        onCheckedChange={(next) => {
                          onAvoid(
                            next === true
                              ? [...avoid, allergen.key]
                              : avoid.filter((key) => key !== allergen.key),
                          );
                        }}
                      />
                    }
                    title={allergen.label}
                  />
                );
              })}
            </div>
          </div>
        </DrawerFrame>
      </DrawerContent>
    </Drawer>
  );
}
