/**
 * SOT: command-palette-body, palette-groups, palette-search, palette-actions
 * WHAT   What the palette holds: every page the viewer may open, dishes and places found by
 *        name, and the account-wide actions - the theme and signing out.
 * WHY    Pages are the same `navFor` answer the sidebar draws, read off the shell context, so
 *        the palette can never offer a page the guard would refuse; a plan-locked page is
 *        offered the way the sidebar offers it, as the way to its upgrade. Dishes and places
 *        appear only when the viewer could open the page they lead to AND read the list.
 * WHY    Nothing is fetched until it is asked for: the dish and place lists are read only
 *        while the palette is open and somebody has typed two letters, after typing pauses,
 *        so opening it to jump to a page costs the bus nothing.
 * HOW    Dishes are searched by the catalog itself (`search` on menuItem.read). Places have no
 *        search on their contract, so one floor-sized page is read once and narrowed here.
 *        Results the server or this file already narrowed are not narrowed again by the list.
 * HOW    The theme is chosen by pressing the top bar's own switch, so the choice is stored and
 *        applied by the one place that owns it and the switch shows it at once.
 * WHERE  apps/web/src/components/command-palette.tsx, apps/web/src/components/shell-context.tsx,
 *        apps/web/src/features/table/theme.tsx
 */
"use client";

import { can, type NavEntryAccess, OVERVIEW } from "@foodos/registry";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@foodos/ui/command";
import { Spinner } from "@foodos/ui/spinner";
import { useViewer } from "@foodos/ui/viewer";
import {
  Logout01Icon,
  Moon02Icon,
  SquareLock02Icon,
  Sun03Icon,
  SunMoonIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";

import { hrefOf, navIcon, OVERVIEW_ICON } from "@/components/nav-link";
import { route } from "@/components/nav-links";
import { openEntry, useShell } from "@/components/shell-context";
import { leave } from "@/components/sign-out-button";
import { toneFor } from "@/features/manage/place-words";
import { money } from "@/features/table/money";
import { chooseTheme, THEMES, type Theme } from "@/features/table/theme";
import { useTRPC } from "@/trpc/react";

/** Fewer letters than this matches half the menu and tells nobody anything. */
const MIN_SEARCH = 2;
const SETTLE_MS = 250;
const RESULTS = 8;

/** Item value prefixes for results that were narrowed before they reached the list. */
const DISH = "dish:";
const PLACE = "place:";

const THEME_LOOK: Readonly<Record<Theme, { label: string; icon: IconSvgElement }>> = {
  light: { label: "Light theme", icon: Sun03Icon },
  dim: { label: "Dim theme", icon: SunMoonIcon },
  dark: { label: "Dark theme", icon: Moon02Icon },
};

/** The text once somebody stops typing, so a search is one read rather than one per key. */
function useSettled(value: string, delayMs: number): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSettled(value);
    }, delayMs);
    return () => {
      window.clearTimeout(timer);
    };
  }, [value, delayMs]);
  return settled;
}

function subscribeTheme(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
  return () => {
    observer.disconnect();
  };
}

function readTheme(): string | null {
  return document.documentElement.getAttribute("data-theme");
}

function contains(text: string, needle: string): boolean {
  return text.toLocaleLowerCase().includes(needle.toLocaleLowerCase());
}

/** Keeps results the server or this file already narrowed; narrows everything else by text. */
function keep(item: { value: string; label: string; keywords?: string[] }, typed: string): boolean {
  if (item.value.startsWith(DISH) || item.value.startsWith(PLACE)) return true;
  const needle = typed.trim();
  if (needle === "") return true;
  return [item.label, ...(item.keywords ?? [])].some((text) => contains(text, needle));
}

/**
 * Dishes and places for the settled search text - read only while the palette is open, only
 * once two letters are typed, and only where the viewer could open the page a result leads to.
 */
function usePaletteSearch(open: boolean, query: string) {
  const trpc = useTRPC();
  const { nav } = useShell();
  const { permissions } = useViewer();
  const term = useSettled(query.trim(), SETTLE_MS);
  const searching = open && term.length >= MIN_SEARCH;

  const dishesPage = can(permissions, "menuItem", "read") ? openEntry(nav, "menuItem") : null;
  const placesPage = can(permissions, "place", "read") ? openEntry(nav, "place") : null;

  const dishes = useQuery(
    trpc.menuItem.list.queryOptions(
      { search: term, limit: RESULTS, cursor: null },
      { enabled: searching && dishesPage !== null, placeholderData: keepPreviousData },
    ),
  );
  // The whole floor in one read, kept for a minute: narrowing it again is free, re-reading is not.
  const places = useQuery(
    trpc.place.list.queryOptions(
      { limit: 400, cursor: null },
      { enabled: searching && placesPage !== null, staleTime: 60_000 },
    ),
  );

  const placeHits = (places.data?.items ?? [])
    .filter((place) => contains(place.label, term) || contains(place.sectionName ?? "", term))
    .slice(0, RESULTS);

  return {
    dishesPage,
    placesPage,
    dishHits: searching ? (dishes.data?.items ?? []) : [],
    placeHits: searching ? placeHits : [],
    fetching: searching && (dishes.isFetching || places.isFetching),
  };
}

export function CommandPaletteBody({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const { nav } = useShell();
  const [query, setQuery] = useState("");
  const [wasOpen, setWasOpen] = useState(open);
  // However it closed - Escape, a choice, or the shortcut pressed again - it reopens empty.
  if (open !== wasOpen) {
    setWasOpen(open);
    if (!open) setQuery("");
  }
  const search = usePaletteSearch(open, query);
  const { dishesPage, placesPage, fetching } = search;

  function go(href: string): void {
    onOpenChange(false);
    router.push(route(href));
  }

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Search FoodOS"
      description="Jump to a page, a dish or a place, or change how the app looks."
      className="sm:max-w-lg"
    >
      <Command
        loop
        query={query}
        onQueryChange={(next) => {
          setQuery(next);
        }}
        filter={keep}
      >
        <CommandInput placeholder="Search pages, dishes, places…" />
        {query.trim().length < MIN_SEARCH ? (
          <SearchHint dishes={dishesPage !== null} places={placesPage !== null} />
        ) : null}
        {fetching ? (
          <p
            role="status"
            className="flex items-center gap-2 px-3 pt-2 text-muted-foreground text-xs"
          >
            <Spinner className="size-3" aria-hidden="true" />
            Searching…
          </p>
        ) : null}
        <CommandEmpty>{fetching ? "Still looking…" : "Nothing matches that."}</CommandEmpty>
        <CommandList className="max-h-[min(24rem,60dvh)]">
          <CommandGroup heading="Pages">
            <CommandItem
              value={`page:${OVERVIEW.href}`}
              label={OVERVIEW.label}
              onSelect={() => {
                go(OVERVIEW.href);
              }}
            >
              <HugeiconsIcon icon={OVERVIEW_ICON} strokeWidth={2} />
              <span className="truncate">{OVERVIEW.label}</span>
            </CommandItem>
            {nav.map((item) => (
              <PageItem key={item.href} item={item} onGo={go} />
            ))}
          </CommandGroup>
          <SearchResults search={search} onGo={go} />
          <CommandSeparator />
          <ActionsGroup
            onThemeChosen={() => {
              onOpenChange(false);
            }}
          />
        </CommandList>
      </Command>
    </CommandDialog>
  );
}

/** Says what typing will find, naming only the lists this viewer may search. */
function SearchHint({ dishes, places }: { dishes: boolean; places: boolean }) {
  const lists = [...(dishes ? ["dishes"] : []), ...(places ? ["places"] : [])];
  if (lists.length === 0) return null;
  return (
    <p className="px-3 pt-2 text-muted-foreground text-xs">
      Type two letters to search {lists.join(" and ")}.
    </p>
  );
}

function SearchResults({
  search,
  onGo,
}: {
  search: ReturnType<typeof usePaletteSearch>;
  onGo: (href: string) => void;
}) {
  const { dishesPage, placesPage, dishHits, placeHits } = search;
  return (
    <>
      {dishesPage === null || dishHits.length === 0 ? null : (
        <CommandGroup heading="Dishes">
          {dishHits.map((dish) => (
            <CommandItem
              key={dish.id}
              value={`${DISH}${dish.id}`}
              label={dish.name}
              onSelect={() => {
                onGo(dishesPage.href);
              }}
            >
              <HugeiconsIcon icon={navIcon("menuItem")} strokeWidth={2} />
              <span className="min-w-0 flex-1 truncate">{dish.name}</span>
              <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
                {dish.isAvailable ? money(dish.pricePaise) : "Unavailable"}
              </span>
            </CommandItem>
          ))}
        </CommandGroup>
      )}
      {placesPage === null || placeHits.length === 0 ? null : (
        <CommandGroup heading={placesPage.label}>
          {placeHits.map((place) => (
            <CommandItem
              key={place.id}
              value={`${PLACE}${place.id}`}
              label={place.label}
              onSelect={() => {
                onGo(placesPage.href);
              }}
            >
              <HugeiconsIcon icon={navIcon("place")} strokeWidth={2} />
              <span className="min-w-0 flex-1 truncate">
                {place.label}
                {place.sectionName === null ? null : (
                  <span className="text-muted-foreground"> · {place.sectionName}</span>
                )}
              </span>
              <span className="shrink-0 text-muted-foreground text-xs">
                {toneFor(place.status).word}
              </span>
            </CommandItem>
          ))}
        </CommandGroup>
      )}
    </>
  );
}

/** The theme, through the top bar's own switch, and signing out. */
function ActionsGroup({ onThemeChosen }: { onThemeChosen: () => void }) {
  const theme = useSyncExternalStore(subscribeTheme, readTheme, () => null);
  return (
    <CommandGroup heading="Actions">
      {THEMES.map((option) => (
        <CommandItem
          key={option}
          value={`theme:${option}`}
          label={THEME_LOOK[option].label}
          keywords={["theme", "appearance", option]}
          data-checked={theme === option}
          onSelect={() => {
            chooseTheme(option);
            onThemeChosen();
          }}
        >
          <HugeiconsIcon icon={THEME_LOOK[option].icon} strokeWidth={2} />
          <span className="truncate">{THEME_LOOK[option].label}</span>
        </CommandItem>
      ))}
      <CommandItem
        value="sign-out"
        label="Sign out"
        keywords={["log out", "leave"]}
        onSelect={() => leave()}
      >
        <HugeiconsIcon icon={Logout01Icon} strokeWidth={2} />
        <span className="truncate">Sign out</span>
      </CommandItem>
    </CommandGroup>
  );
}

/** One page, as the sidebar draws it: its glyph, its group, and a lock when the plan says so. */
function PageItem({ item, onGo }: { item: NavEntryAccess; onGo: (href: string) => void }) {
  return (
    <CommandItem
      value={`page:${item.href}`}
      label={item.label}
      keywords={item.group === undefined ? [] : [item.group]}
      onSelect={() => {
        onGo(hrefOf(item));
      }}
    >
      <HugeiconsIcon icon={navIcon(item.resource)} strokeWidth={2} />
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
      {item.locked ? (
        <HugeiconsIcon
          icon={SquareLock02Icon}
          strokeWidth={2}
          aria-label="Not included in your plan"
          className="text-muted-foreground"
        />
      ) : item.group === undefined ? null : (
        <span className="shrink-0 text-muted-foreground text-xs">{item.group}</span>
      )}
    </CommandItem>
  );
}
