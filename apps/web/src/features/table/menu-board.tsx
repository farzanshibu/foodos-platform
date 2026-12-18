/**
 * SOT: menu-board, dish-list, combo-card, category-rail, menu-search, quick-add, basket-bar,
 *      saved-chip
 * WHAT   The menu a guest reads and taps: a search box, diet and allergen filters, a category
 *        rail that follows the scroll (led by a Saved chip), every dish with a heart and a
 *        one-tap Add, and a basket bar once anything is in it.
 * WHY    Every price on this screen came from the server. The combo cards show the hint the
 *        catalogue computed - a flat rate with its strike-through, or a percentage badge -
 *        and the basket bar's total is the server's too, from the shared basket or a quote.
 * HOW    A dish with nothing to decide - one size, no add-ons - goes straight into the basket
 *        from its Add button and says so in a toast. Anything with choices, and every combo,
 *        opens the one bottom drawer this screen owns; the drawer stays mounted so it slides
 *        rather than appears. Search filters the server's list in the browser and never asks
 *        again. The rail marks whichever section is under the header, and tapping a chip
 *        scrolls there.
 * HOW    Search, the diet and allergen filters and Saved all narrow the same list and stack.
 *        A combo carries no dietary labels of its own, so combos step aside while any filter
 *        is on rather than being shown as if they qualified. With nothing left, the empty
 *        state names what to undo and offers to undo all of it.
 * HOW    Every word is the diner's language through `useCopy`; dish, combo and category
 *        names, descriptions and allergens are the restaurant's and stay as typed. A combo's
 *        badge is rebuilt from its pricing (percent or saving) so it reads in that language
 *        too, rather than showing the catalogue's English hint text.
 * WHERE  apps/web/src/features/table/item-sheet.tsx, combo-sheet.tsx, table-cart-provider.tsx,
 *        menu-filters.tsx, favourites.tsx
 */
"use client";

import type { OutputOf } from "@foodos/contracts";
import { Alert, AlertDescription, AlertTitle } from "@foodos/ui/alert";
import { Badge } from "@foodos/ui/badge";
import { Button } from "@foodos/ui/button";
import {
  Card,
  CardAction,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@foodos/ui/card";
import { Drawer, DrawerContent } from "@foodos/ui/drawer";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@foodos/ui/empty";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@foodos/ui/input-group";
import { Item, ItemContent, ItemSeparator } from "@foodos/ui/item";
import { cn } from "@foodos/ui/lib/utils";
import { Separator } from "@foodos/ui/separator";
import { Toggle } from "@foodos/ui/toggle";
import { ToggleGroup, ToggleGroupItem } from "@foodos/ui/toggle-group";
import {
  Add01Icon,
  Cancel01Icon,
  Clock01Icon,
  FavouriteIcon,
  FilterRemoveIcon,
  FireIcon,
  InformationCircleIcon,
  MenuRestaurantIcon,
  Search01Icon,
  SearchRemoveIcon,
  ShoppingBasket01Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { type CartLine, useCartStore } from "@/features/table/cart-store";
import { ComboSheet } from "@/features/table/combo-sheet";
import {
  FavouritesProvider,
  FavouriteToggle,
  useFavouritesState,
} from "@/features/table/favourites";
import { guestToast } from "@/features/table/guest-toast";
import { useCopy } from "@/features/table/i18n/locale-provider";
import type { Copy } from "@/features/table/i18n/translate";
import { ItemSheet, spiceKey } from "@/features/table/item-sheet";
import {
  allergensOn,
  dietBadge,
  dietsOn,
  isFiltering,
  MenuFilterBar,
  type MenuFilters,
  NO_FILTERS,
  suits,
} from "@/features/table/menu-filters";
import {
  type BasketEntry,
  basketCount,
  useBasketEntries,
  useTableCart,
} from "@/features/table/table-cart-provider";
import { useTRPC } from "@/trpc/react";

type Category = OutputOf<"menuCategory", "read">["items"][number];
type Dish = OutputOf<"menuItem", "read">["items"][number];
type Combo = OutputOf<"combo", "read">["items"][number];

type Picked = { kind: "item"; item: Dish } | { kind: "combo"; combo: Combo };

const COMBOS_SECTION = "menu-combos";
const NOTHING_SAVED: ReadonlySet<string> = new Set();
const sectionId = (categoryId: string) => `menu-${categoryId}`;

/** Nothing to decide: one size at most and no add-ons, so Add can add without asking. */
const isQuickAdd = (item: Dish) => item.variants.length <= 1 && item.modifiers.length === 0;

/** One of a dish with nothing to decide: its only size, if it has one, and no add-ons. */
function quickLine(item: Dish): CartLine {
  const variantId = item.variants[0]?.id;
  return {
    kind: "item",
    itemId: item.id,
    ...(variantId === undefined ? {} : { variantId }),
    quantity: 1,
    modifiers: [],
  };
}

/** The figure a row shows: the default size's price when there are sizes, else the dish's. */
function listPrice(item: Dish): { paise: number; from: boolean; was: number | null } {
  if (item.variants.length > 1) {
    return {
      paise: Math.min(...item.variants.map((variant) => variant.pricePaise)),
      from: true,
      was: null,
    };
  }
  const variant = item.variants[0];
  if (variant !== undefined) return { paise: variant.pricePaise, from: false, was: null };
  return {
    paise: item.discountPricePaise ?? item.pricePaise,
    from: false,
    was: item.discountPricePaise === null ? null : item.pricePaise,
  };
}

/**
 * The combo card's badge in the diner's words. The catalogue decides WHETHER there is one
 * (`hint.badge`); its English text is rebuilt here from the same facts it was made from - the
 * flat percentage, or what the cheapest pick saves.
 */
function comboBadge(combo: Combo, copy: Copy): string | null {
  if (combo.hint.badge === null) return null;
  if (combo.pricingMode === "flat_percentage" && combo.flatPercentage !== null) {
    return copy.t("combo.percentOff", { percent: copy.percent(combo.flatPercentage) });
  }
  if (combo.hint.savingsPaise > 0) {
    return copy.t("combo.save", { amount: copy.money(combo.hint.savingsPaise) });
  }
  return combo.hint.badge;
}

/** How many of each dish are already in the basket, for the tick on its row. */
function heldCounts(entries: readonly BasketEntry[]): ReadonlyMap<string, number> {
  const held = new Map<string, number>();
  for (const entry of entries) {
    if (entry.itemId === null) continue;
    held.set(entry.itemId, (held.get(entry.itemId) ?? 0) + entry.quantity);
  }
  return held;
}

/**
 * The menu after search and filters, still in the server's order. Search is the words; the
 * filters are diet, allergens and Saved. Combos carry no dietary labels, so they step aside
 * while any filter is on rather than appearing to qualify.
 */
function narrowMenu(args: {
  categories: readonly Category[];
  items: readonly Dish[];
  combos: readonly Combo[];
  query: string;
  filters: MenuFilters;
  saved: ReadonlySet<string>;
}): {
  shownCombos: Combo[];
  sections: { category: Category; items: Dish[] }[];
  shownDishes: number;
} {
  const needle = args.query.trim().toLowerCase();
  const matches = (name: string, description: string | null) =>
    needle === "" ||
    name.toLowerCase().includes(needle) ||
    (description ?? "").toLowerCase().includes(needle);

  const shownCombos = isFiltering(args.filters)
    ? []
    : args.combos.filter((combo) => matches(combo.name, combo.description));
  const sections = args.categories
    .map((category) => ({
      category,
      items: args.items.filter(
        (item) =>
          item.categoryId === category.id &&
          matches(item.name, item.description) &&
          suits(item, args.filters, args.saved),
      ),
    }))
    .filter((section) => section.items.length > 0);
  const shownDishes = sections.reduce((total, section) => total + section.items.length, 0);
  return { shownCombos, sections, shownDishes };
}

export function MenuBoard({
  categories,
  items,
  combos,
  branchId,
  orderingEnabled,
}: {
  categories: Category[];
  items: Dish[];
  combos: Combo[];
  branchId: string;
  orderingEnabled: boolean;
}) {
  const router = useRouter();
  const { t } = useCopy();
  const { add } = useTableCart();
  const entries = useBasketEntries();
  const favourites = useFavouritesState();

  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<MenuFilters>(NO_FILTERS);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [open, setOpen] = useState(false);

  const searching = query.trim() !== "";
  const filtering = isFiltering(filters);
  const saved = favourites?.saved ?? NOTHING_SAVED;

  /** Only what is actually on this menu is offered as a filter. */
  const onMenu = items.filter((item) =>
    categories.some((category) => category.id === item.categoryId),
  );

  const { shownCombos, sections, shownDishes } = narrowMenu({
    categories,
    items,
    combos,
    query,
    filters,
    saved,
  });
  const nothingShown = shownDishes === 0 && shownCombos.length === 0;

  const clearAll = () => {
    setQuery("");
    setFilters(NO_FILTERS);
  };

  const rail = [
    ...(shownCombos.length === 0 ? [] : [{ id: COMBOS_SECTION, label: t("menu.combos") }]),
    ...sections.map((section) => ({
      id: sectionId(section.category.id),
      label: section.category.name,
    })),
  ];
  const [active, jump] = useScrollSpy(rail.map((entry) => entry.id));

  const held = heldCounts(entries);

  const openSheet = (next: Picked) => {
    setPicked(next);
    setOpen(true);
  };

  const quickAdd = (item: Dish) => {
    add(quickLine(item));
    guestToast.success(t("menu.added", { name: item.name }), {
      action: {
        label: t("common.viewBasket"),
        onAction: () => {
          router.push("/t/cart");
        },
      },
    });
  };

  /** Nothing on the menu at all, as opposed to nothing matching a search. */
  const empty =
    combos.length === 0 &&
    !categories.some((category) => items.some((item) => item.categoryId === category.id));

  return (
    <FavouritesProvider value={favourites}>
      <div className="flex flex-col gap-6">
        {orderingEnabled ? null : <BrowsingOnly />}

        {empty ? (
          <MenuNotReady />
        ) : (
          <>
            <MenuSearch query={query} onQuery={setQuery} />

            <MenuFilterBar
              diets={dietsOn(onMenu)}
              allergens={allergensOn(onMenu)}
              filters={filters}
              onFilters={setFilters}
              onClear={() => {
                setFilters({ ...NO_FILTERS, savedOnly: filters.savedOnly });
              }}
            />

            {searching ? null : (
              <CategoryRail
                entries={rail}
                active={active}
                onPick={jump}
                leading={
                  favourites === null ? null : (
                    <SavedChip
                      count={saved.size}
                      pressed={filters.savedOnly}
                      onPressed={(savedOnly) => {
                        setFilters({ ...filters, savedOnly });
                      }}
                    />
                  )
                }
              />
            )}

            {filtering && !nothingShown ? (
              <FilterSummary
                count={shownDishes}
                savedOnly={filters.savedOnly}
                onShowAll={() => {
                  setFilters({ ...filters, savedOnly: false });
                }}
              />
            ) : null}

            <CombosSection
              combos={shownCombos}
              orderingEnabled={orderingEnabled}
              onOpen={(combo) => {
                openSheet({ kind: "combo", combo });
              }}
            />

            {sections.map((section) => (
              <section
                key={section.category.id}
                id={sectionId(section.category.id)}
                aria-labelledby={`${sectionId(section.category.id)}-title`}
                className="flex scroll-mt-32 flex-col gap-1"
              >
                <SectionTitle
                  id={`${sectionId(section.category.id)}-title`}
                  count={section.items.length}
                >
                  {section.category.name}
                </SectionTitle>
                <ul className="flex flex-col">
                  {section.items.map((item, index) => (
                    <DishRow
                      key={item.id}
                      item={item}
                      first={index === 0}
                      inBasket={held.get(item.id) ?? 0}
                      orderingEnabled={orderingEnabled}
                      onOpen={() => {
                        openSheet({ kind: "item", item });
                      }}
                      onQuickAdd={() => {
                        quickAdd(item);
                      }}
                    />
                  ))}
                </ul>
              </section>
            ))}

            {nothingShown && (searching || filtering) ? (
              <NothingShown
                query={query.trim()}
                filtered={filtering}
                nothingSaved={filters.savedOnly && saved.size === 0}
                onShowAll={() => {
                  setFilters({ ...filters, savedOnly: false });
                }}
                onClear={clearAll}
              />
            ) : null}
          </>
        )}

        {orderingEnabled ? <BasketBar branchId={branchId} count={basketCount(entries)} /> : null}

        <MenuDrawer
          picked={picked}
          open={open}
          branchId={branchId}
          orderingEnabled={orderingEnabled}
          onOpenChange={setOpen}
          onClosed={() => {
            setPicked(null);
          }}
        />
      </div>
    </FavouritesProvider>
  );
}

function BrowsingOnly() {
  const { t } = useCopy();
  return (
    <Alert variant="info">
      <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={2} />
      <AlertTitle>{t("menu.browsingOnlyTitle")}</AlertTitle>
      <AlertDescription>{t("menu.browsingOnly")}</AlertDescription>
    </Alert>
  );
}

function MenuNotReady() {
  const { t } = useCopy();
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <HugeiconsIcon icon={MenuRestaurantIcon} strokeWidth={2} />
        </EmptyMedia>
        <EmptyTitle>{t("menu.notReadyTitle")}</EmptyTitle>
        <EmptyDescription>{t("menu.notReady")}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

/** Filters what the server already sent; it never asks again. */
function MenuSearch({ query, onQuery }: { query: string; onQuery: (next: string) => void }) {
  const { t } = useCopy();
  return (
    <InputGroup className="h-11">
      <InputGroupAddon>
        <HugeiconsIcon icon={Search01Icon} strokeWidth={2} />
      </InputGroupAddon>
      <InputGroupInput
        aria-label={t("menu.searchLabel")}
        placeholder={t("menu.searchPlaceholder")}
        autoComplete="off"
        enterKeyHint="search"
        value={query}
        onChange={(event) => {
          onQuery(event.target.value);
        }}
      />
      {query === "" ? null : (
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            size="icon-sm"
            aria-label={t("menu.clearSearch")}
            onClick={() => {
              onQuery("");
            }}
          >
            <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} />
          </InputGroupButton>
        </InputGroupAddon>
      )}
    </InputGroup>
  );
}

/**
 * Nothing left to show. It says which of the two narrowed it - the words, the filters, or
 * both - and one button undoes all of it, because hunting for which chip to switch off is
 * the chore the empty state is there to save.
 */
function NoMatches({
  query,
  filtered,
  onClear,
}: {
  query: string | null;
  filtered: boolean;
  onClear: () => void;
}) {
  const { t } = useCopy();
  const description =
    query === null
      ? t("menu.noFilterMatch")
      : filtered
        ? t("menu.noSearchMatchFiltered")
        : t("menu.noSearchMatch");
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <HugeiconsIcon
            icon={query === null ? FilterRemoveIcon : SearchRemoveIcon}
            strokeWidth={2}
          />
        </EmptyMedia>
        <EmptyTitle>
          {query === null ? t("menu.noFilterMatchTitle") : t("menu.noSearchMatchTitle", { query })}
        </EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" size="touch" onClick={onClear}>
          {filtered ? t("filter.clear") : t("menu.clearSearch")}
        </Button>
      </EmptyContent>
    </Empty>
  );
}

/** Which empty state: Saved with nothing saved explains the heart; anything else is "no match". */
function NothingShown({
  query,
  filtered,
  nothingSaved,
  onShowAll,
  onClear,
}: {
  query: string;
  filtered: boolean;
  nothingSaved: boolean;
  onShowAll: () => void;
  onClear: () => void;
}) {
  if (query === "" && nothingSaved) return <NothingSaved onShowAll={onShowAll} />;
  return <NoMatches query={query === "" ? null : query} filtered={filtered} onClear={onClear} />;
}

/** Saved is on and nothing has been saved yet: say how, rather than showing a blank menu. */
function NothingSaved({ onShowAll }: { onShowAll: () => void }) {
  const { t } = useCopy();
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <HugeiconsIcon icon={FavouriteIcon} strokeWidth={2} />
        </EmptyMedia>
        <EmptyTitle>{t("menu.nothingSavedTitle")}</EmptyTitle>
        <EmptyDescription>{t("menu.nothingSaved")}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" size="touch" onClick={onShowAll}>
          {t("menu.showWholeMenu")}
        </Button>
      </EmptyContent>
    </Empty>
  );
}

/**
 * How many dishes are left once filtered, read out as it changes. With Saved on it says
 * whose list this is - this phone's, for this visit - and offers the way back, because the
 * Saved chip itself steps aside while a search is typed.
 */
function FilterSummary({
  count,
  savedOnly,
  onShowAll,
}: {
  count: number;
  savedOnly: boolean;
  onShowAll: () => void;
}) {
  const { t } = useCopy();
  return (
    <div className="-mt-2 flex items-start justify-between gap-3 text-sm">
      <div className="flex flex-col gap-1" aria-live="polite">
        <p className="font-medium text-foreground">{t("menu.matches", { count })}</p>
        {savedOnly ? <p className="text-muted-foreground">{t("menu.showingSaved")}</p> : null}
      </div>
      {savedOnly ? (
        <Button variant="ghost" size="touch" className="-my-2 shrink-0" onClick={onShowAll}>
          {t("menu.showAll")}
        </Button>
      ) : null}
    </div>
  );
}

/**
 * The first chip on the rail. Unlike the section chips it does not scroll anywhere: it is a
 * filter, so it is a toggle of its own, set apart by a rule.
 */
function SavedChip({
  count,
  pressed,
  onPressed,
}: {
  count: number;
  pressed: boolean;
  onPressed: (pressed: boolean) => void;
}) {
  const { t } = useCopy();
  return (
    <Toggle
      variant="outline"
      size="lg"
      pressed={pressed}
      onPressedChange={onPressed}
      aria-label={t("menu.savedCount", { count })}
      className="relative px-3.5 after:absolute after:inset-x-0 after:-inset-y-1 aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary"
    >
      <HugeiconsIcon
        icon={FavouriteIcon}
        strokeWidth={2}
        data-icon="inline-start"
        className={cn(pressed && "fill-current")}
      />
      {t("menu.saved")}
      {count > 0 ? <span className="tabular-nums opacity-70">{count}</span> : null}
    </Toggle>
  );
}

/**
 * The one bottom drawer this screen owns. It stays mounted so opening it slides rather than
 * appears, and what it shows is cleared only once it has slid away, so it never empties
 * mid-exit. Each dish or combo is keyed, so every open starts from that dish's defaults.
 */
function MenuDrawer({
  picked,
  open,
  branchId,
  orderingEnabled,
  onOpenChange,
  onClosed,
}: {
  picked: Picked | null;
  open: boolean;
  branchId: string;
  orderingEnabled: boolean;
  onOpenChange: (open: boolean) => void;
  onClosed: () => void;
}) {
  const close = () => {
    onOpenChange(false);
  };
  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) onClosed();
      }}
      showSwipeHandle
    >
      <DrawerContent>
        {picked === null ? null : picked.kind === "item" ? (
          <ItemSheet
            key={picked.item.id}
            item={picked.item}
            orderingEnabled={orderingEnabled}
            onAdded={close}
          />
        ) : (
          <ComboSheet
            key={picked.combo.id}
            combo={picked.combo}
            branchId={branchId}
            onAdded={close}
          />
        )}
      </DrawerContent>
    </Drawer>
  );
}

/** The combos, as a sideways strip of cards ahead of the dishes. Nothing when none are shown. */
function CombosSection({
  combos,
  orderingEnabled,
  onOpen,
}: {
  combos: readonly Combo[];
  orderingEnabled: boolean;
  onOpen: (combo: Combo) => void;
}) {
  const { t } = useCopy();
  if (combos.length === 0) return null;
  return (
    <section
      id={COMBOS_SECTION}
      aria-labelledby={`${COMBOS_SECTION}-title`}
      className="flex scroll-mt-32 flex-col gap-3"
    >
      <SectionTitle id={`${COMBOS_SECTION}-title`} count={combos.length}>
        {t("menu.combos")}
      </SectionTitle>
      <ul className="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 pb-1">
        {combos.map((combo) => (
          <li key={combo.id} className="flex w-64 shrink-0 snap-start">
            <ComboCard
              combo={combo}
              orderingEnabled={orderingEnabled}
              onOpen={() => {
                onOpen(combo);
              }}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

function SectionTitle({
  id,
  count,
  children,
}: {
  id: string;
  count: number;
  children: React.ReactNode;
}) {
  return (
    <h2 id={id} className="flex items-baseline gap-2 font-semibold text-foreground text-lg">
      {children}
      <span className="font-normal text-muted-foreground text-sm tabular-nums">{count}</span>
    </h2>
  );
}

/**
 * The sticky row of categories under the header. It follows the scroll, and keeps the
 * marked chip in view on a rail wider than the phone.
 */
function CategoryRail({
  entries,
  active,
  onPick,
  leading,
}: {
  entries: readonly { id: string; label: string }[];
  active: string | null;
  onPick: (id: string) => void;
  /** The Saved chip, when favourites are on. */
  leading: React.ReactNode;
}) {
  const { t } = useCopy();
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const rail = scroller.current;
    if (rail === null || active === null) return;
    const chip = rail.querySelector<HTMLElement>(`[data-section="${active}"]`);
    if (chip === null) return;
    rail.scrollTo({ left: Math.max(0, chip.offsetLeft - 16), behavior: "smooth" });
  }, [active]);

  // One section and no Saved chip leaves nothing to jump between or switch.
  if (leading === null && entries.length <= 1) return null;

  return (
    <nav
      aria-label={t("menu.sections")}
      className="sticky top-16 z-10 -mx-4 -my-3 border-border border-b bg-background/95 backdrop-blur-md"
    >
      <div
        ref={scroller}
        className="relative flex w-full items-center gap-2 overflow-x-auto px-4 py-2 [scrollbar-width:none]"
      >
        {leading === null ? null : (
          <>
            {leading}
            {entries.length === 0 ? null : (
              <Separator orientation="vertical" className="h-6 shrink-0" />
            )}
          </>
        )}
        {entries.length === 0 ? null : (
          <ToggleGroup
            aria-label={t("menu.jumpTo")}
            variant="outline"
            size="lg"
            deselectable={false}
            value={active === null ? [] : [active]}
            onValueChange={(values) => {
              const next = values[0];
              if (next !== undefined) onPick(next);
            }}
            className="w-max shrink-0"
          >
            {entries.map((entry) => (
              <ToggleGroupItem
                key={entry.id}
                value={entry.id}
                data-section={entry.id}
                className="relative px-4 after:absolute after:inset-x-0 after:-inset-y-1"
              >
                {entry.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        )}
      </div>
    </nav>
  );
}

function ComboCard({
  combo,
  orderingEnabled,
  onOpen,
}: {
  combo: Combo;
  orderingEnabled: boolean;
  onOpen: () => void;
}) {
  const copy = useCopy();
  const { t, money } = copy;
  const badge = comboBadge(combo, copy);
  return (
    <Card size="sm" className="relative w-full">
      {combo.imageUrl === null ? null : (
        // biome-ignore lint/performance/noImgElement: menu photos are remote, with no remote pattern configured for next/image
        <img
          src={combo.imageUrl}
          alt=""
          width={256}
          height={144}
          loading="lazy"
          decoding="async"
          className="aspect-video w-full bg-muted object-cover"
        />
      )}
      <CardHeader>
        <CardTitle>
          {orderingEnabled ? (
            <button
              type="button"
              onClick={onOpen}
              className="text-left outline-none after:absolute after:inset-0 focus-visible:after:ring-3 focus-visible:after:ring-ring/30 active:after:bg-foreground/5"
            >
              {combo.name}
            </button>
          ) : (
            combo.name
          )}
        </CardTitle>
        {combo.description === null ? null : (
          <CardDescription className="line-clamp-2">{combo.description}</CardDescription>
        )}
        {badge === null ? null : (
          <CardAction>
            <Badge variant="success">{badge}</Badge>
          </CardAction>
        )}
      </CardHeader>
      <CardFooter className="mt-auto justify-between gap-2">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-semibold text-foreground tabular-nums">
            {money(combo.hint.displayPricePaise)}
          </span>
          {combo.hint.savingsPaise > 0 ? (
            <s className="text-muted-foreground text-xs tabular-nums">
              {money(combo.hint.referencePricePaise)}
            </s>
          ) : null}
        </p>
        {orderingEnabled ? (
          <Button
            size="touch"
            variant="secondary"
            className="relative"
            onClick={onOpen}
            aria-label={t("menu.chooseCombo", { name: combo.name })}
          >
            {t("menu.choose")}
          </Button>
        ) : null}
      </CardFooter>
    </Card>
  );
}

/**
 * One dish. The name is the row's button - its pseudo-element stretches over the whole row,
 * so the row is the target without nesting a button in a button - and Add sits above it.
 */
function DishRow({
  item,
  first,
  inBasket,
  orderingEnabled,
  onOpen,
  onQuickAdd,
}: {
  item: Dish;
  first: boolean;
  inBasket: number;
  orderingEnabled: boolean;
  onOpen: () => void;
  onQuickAdd: () => void;
}) {
  const { t } = useCopy();
  const pictured = item.imageUrl !== null;
  return (
    <li className="flex flex-col">
      {first ? null : <ItemSeparator className="my-0" />}
      <Item size="sm" className="relative -mx-3.5 flex-nowrap items-start">
        <ItemContent className="min-w-0 gap-1.5">
          <div className="flex items-start gap-1">
            <h3 className="min-w-0 flex-1 font-medium text-foreground leading-snug">
              <button
                type="button"
                onClick={onOpen}
                className="text-left outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:ring-3 focus-visible:after:ring-ring/30 active:after:bg-foreground/5"
              >
                {item.name}
              </button>
            </h3>
            {/* Above the row's stretched button, and pulled into the margin so 44px of
                target does not make the name's line 44px tall. */}
            <FavouriteToggle dish={item} className="-my-2.5 -mr-1" />
          </div>
          {item.description === null ? null : (
            <p className="line-clamp-2 text-muted-foreground text-sm">{item.description}</p>
          )}
          <DishPrice item={item} />
          <DishBadges item={item} inBasket={inBasket} />
          {item.allergens.length === 0 ? null : (
            <p className="text-muted-foreground text-xs">
              <span className="font-medium text-foreground">{t("common.contains")}</span>{" "}
              {item.allergens.join(", ")}
            </p>
          )}
        </ItemContent>

        <div className={cn("flex shrink-0 flex-col items-center gap-2", pictured && "w-24")}>
          {item.imageUrl === null ? null : (
            // biome-ignore lint/performance/noImgElement: menu photos are remote, with no remote pattern configured for next/image
            <img
              src={item.imageUrl}
              alt=""
              width={96}
              height={96}
              loading="lazy"
              decoding="async"
              className="size-24 rounded-2xl bg-muted object-cover"
            />
          )}
          {orderingEnabled && item.isAvailable ? (
            <DishAdd item={item} wide={pictured} onOpen={onOpen} onQuickAdd={onQuickAdd} />
          ) : null}
        </div>
      </Item>
    </li>
  );
}

function DishPrice({ item }: { item: Dish }) {
  const { t, money, minutes } = useCopy();
  const price = listPrice(item);
  return (
    <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
      <span className="font-medium text-foreground tabular-nums">
        {price.from ? t("common.fromPrice", { price: money(price.paise) }) : money(price.paise)}
      </span>
      {price.was === null ? null : (
        <s className="text-muted-foreground text-xs tabular-nums">{money(price.was)}</s>
      )}
      {item.prepTimeMinutes === null ? null : (
        <span className="inline-flex items-center gap-1 text-muted-foreground text-xs">
          <HugeiconsIcon icon={Clock01Icon} strokeWidth={2} className="size-3.5" />
          {minutes(item.prepTimeMinutes)}
        </span>
      )}
    </p>
  );
}

/** Sold out, already in the basket, how hot, and what it is suitable for. */
function DishBadges({ item, inBasket }: { item: Dish; inBasket: number }) {
  const { t } = useCopy();
  const spiceWord = spiceKey(item.spiceLevel);
  const spice = spiceWord === null ? "" : t(spiceWord);
  const soldOut = !item.isAvailable;
  if (spice === "" && item.dietaryLabels.length === 0 && inBasket === 0 && !soldOut) return null;
  return (
    <div className="flex flex-wrap gap-1">
      {soldOut ? <Badge variant="outline">{t("menu.soldOut")}</Badge> : null}
      {inBasket > 0 ? (
        <Badge variant="info">
          <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} data-icon="inline-start" />
          {t("menu.inBasket", { count: inBasket })}
        </Badge>
      ) : null}
      {spice === "" ? null : (
        <Badge variant="warning">
          <HugeiconsIcon icon={FireIcon} strokeWidth={2} data-icon="inline-start" />
          {spice}
        </Badge>
      )}
      {item.dietaryLabels.map((label) => (
        <Badge key={label} variant="outline">
          {t(dietBadge(label))}
        </Badge>
      ))}
    </div>
  );
}

/**
 * Add, the same button on every row. With nothing to decide it adds there and then; with
 * choices it opens the sheet, and says so underneath so the difference is not a surprise.
 * Positioned, so it sits above the row's stretched button.
 */
function DishAdd({
  item,
  wide,
  onOpen,
  onQuickAdd,
}: {
  item: Dish;
  wide: boolean;
  onOpen: () => void;
  onQuickAdd: () => void;
}) {
  const { t } = useCopy();
  const quick = isQuickAdd(item);
  return (
    <>
      <Button
        size="touch"
        variant="secondary"
        // Under a photo the button is the photo's 96px. Tighter padding keeps "जोड़ें" and
        // "சேர்" beside their +; Malayalam's "ചേർക്കുക" (71px) fills it alone, so there the +
        // is dropped rather than the word clipped.
        className={cn(
          "relative",
          wide && "w-full gap-1.5 px-2 has-data-[icon=inline-start]:pl-2 [&:lang(ml)>svg]:hidden",
        )}
        aria-label={
          quick
            ? t("menu.addDish", { name: item.name })
            : t("menu.chooseOptions", { name: item.name })
        }
        onClick={quick ? onQuickAdd : onOpen}
      >
        <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" />
        {t("common.add")}
      </Button>
      {quick ? null : (
        <span className="text-center text-2xs text-muted-foreground leading-snug">
          {t("menu.customisable")}
        </span>
      )}
    </>
  );
}

/**
 * Pinned above the tab bar once anything is in the basket: how many, what it comes to, and
 * the way to it. Fixed, not in the flow, and the layout already reserves its height - so it
 * arriving never pushes the menu.
 *
 * The total is the server's either way: the shared basket arrives priced, and a basket this
 * phone holds alone is quoted - the same query the basket page asks, so opening it is instant.
 */
function BasketBar({ branchId, count }: { branchId: string; count: number }) {
  const trpc = useTRPC();
  const { t, money } = useCopy();
  const table = useTableCart();
  const lines = useCartStore((state) => state.lines);

  const quote = useQuery(
    trpc.quote.price.queryOptions(
      { branchId, lines, orderType: "dine_in" },
      {
        enabled: !table.isShared && lines.length > 0,
        placeholderData: (previous) => previous,
      },
    ),
  );

  if (count === 0) return null;
  const total = table.isShared
    ? (table.priced?.totalPaise ?? null)
    : (quote.data?.totalPaise ?? null);

  return (
    <div className="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-20 px-4 pb-3 animate-in fade-in slide-in-from-bottom-2 motion-reduce:animate-none">
      <div className="mx-auto max-w-2xl">
        <Button size="touch" className="w-full justify-between" render={<Link href="/t/cart" />}>
          <span className="flex min-w-0 items-center gap-2">
            <HugeiconsIcon icon={ShoppingBasket01Icon} strokeWidth={2} />
            <span className="truncate leading-normal">{t("menu.basketBar", { count })}</span>
          </span>
          {total === null ? null : <span className="tabular-nums">{money(total)}</span>}
        </Button>
      </div>
    </div>
  );
}

/**
 * Which section is under the header right now, and a way to scroll to one.
 *
 * A tap scrolls smoothly past every section between here and there; the observer would mark
 * each in turn, so it is held off until the scroll has had time to land.
 */
function useScrollSpy(ids: readonly string[]): [string | null, (id: string) => void] {
  const [active, setActive] = useState<string | null>(ids[0] ?? null);
  const quietUntil = useRef(0);
  const signature = ids.join(" ");

  useEffect(() => {
    const order = signature === "" ? [] : signature.split(" ");
    const sections = order
      .map((id) => document.getElementById(id))
      .filter((element): element is HTMLElement => element !== null);
    if (sections.length === 0) return;

    const visible = new Set<string>();
    const observer = new IntersectionObserver(
      (records) => {
        for (const record of records) {
          if (record.isIntersecting) visible.add(record.target.id);
          else visible.delete(record.target.id);
        }
        if (Date.now() < quietUntil.current) return;
        const first = order.find((id) => visible.has(id));
        if (first !== undefined) setActive(first);
      },
      // The band just under the header and the rail, down to a little under halfway.
      { rootMargin: "-128px 0px -55% 0px" },
    );
    for (const section of sections) observer.observe(section);
    return () => {
      observer.disconnect();
    };
  }, [signature]);

  const jump = (id: string) => {
    quietUntil.current = Date.now() + 900;
    setActive(id);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    document
      .getElementById(id)
      ?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
  };

  return [active, jump];
}
