/**
 * SOT: place-words, place-vocabulary, place-status-tone, place-links, screen-prefix
 * WHAT   Every word the floor screens change between a restaurant and a cinema, the one
 *        description of how a place's status is drawn, and the links between the floor
 *        screens - Places, the cinema wizard, QR codes - with the scope they carry.
 * WHY    A seat and a table are the same record wearing different nouns. Keeping the nouns in
 *        one table means a venue type is a row here rather than a hunt through the UI for
 *        every string that said "table". The status tones sit beside them because a status has
 *        to read identically in the list and in the map, and two copies of that drift.
 * HOW    `wordsFor(kind)` for the nouns and the empty state's icon, `STATUS_TONE` for the
 *        drawing. Design tokens only - the map has to survive light, dim and dark - and every
 *        status differs by fill, border style AND a mark, never by hue alone, because a
 *        colour-blind manager still has to see from across the room that row J is full.
 * HOW    Links are built from the registry's nav href for the resource that owns the page,
 *        so a moved page moves every link to it. They carry scope as query parameters, which
 *        each page treats as a hint and checks against what it loaded.
 * WHERE  apps/web/src/features/manage/places-manager.tsx, seat-map.tsx, place-editor.tsx,
 *        place-bulk-create.tsx, cinema-wizard.tsx, qr-manager.tsx
 */
import type { OutputOf } from "@foodos/contracts";
import { NAV_ITEMS, type ResourceKey } from "@foodos/registry";
import { Chair01Icon, Film01Icon } from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";

export type Place = OutputOf<"place", "read">["items"][number];
export type PlaceStatus = Place["status"];
export type PlaceKind = Place["kind"];

type StatusTone = {
  /** The cell or card treatment: fill and border style, both meaningful without colour. */
  readonly cell: string;
  /** A mark that says the same thing as the fill for anyone who cannot see the fill. */
  readonly mark: string;
  readonly word: string;
};

/**
 * Typed as a total map of the contract's statuses, so a status added to the floor contract is
 * a compile error here rather than a place that silently draws as "available".
 */
export const STATUS_TONE = {
  available: { cell: "border-border bg-card text-foreground", mark: "○", word: "Available" },
  occupied: {
    cell: "border-primary bg-primary text-primary-foreground",
    mark: "●",
    word: "Occupied",
  },
  reserved: {
    cell: "border-primary border-dashed bg-primary/15 text-foreground",
    mark: "◑",
    word: "Reserved",
  },
  cleaning: {
    cell: "border-border border-dotted bg-muted text-muted-foreground",
    mark: "◌",
    word: "Cleaning",
  },
  disabled: {
    cell: "border-border bg-transparent text-muted-foreground line-through",
    mark: "✕",
    word: "Out of use",
  },
} as const satisfies Record<PlaceStatus, StatusTone>;

/** The order the status buttons are offered in - deliberate, so it is written out. */
export const STATUSES = [
  "available",
  "occupied",
  "reserved",
  "cleaning",
  "disabled",
] as const satisfies readonly PlaceStatus[];

export const toneFor = (status: PlaceStatus): StatusTone => STATUS_TONE[status];

export type PlaceWords = {
  readonly key: PlaceKind;
  /** Tab label, plural. */
  readonly many: string;
  /** "Add a seat", "No seat here yet". */
  readonly one: string;
  /** The field that names it: "Table", "Seat". */
  readonly labelField: string;
  readonly labelPlaceholder: string;
  readonly capacity: string;
  readonly row: string;
  readonly number: string;
  /** What a section of this kind of place is called: a floor has sections, a cinema screens. */
  readonly section: string;
  readonly mapView: string;
  readonly listView: string;
  /** What the top of the grid faces, so a manager knows which way round it is drawn. */
  readonly front: string;
  readonly unplaced: string;
  readonly unplacedHint: string;
  readonly bulkTitle: string;
  readonly bulkHint: string;
  readonly bulkAction: string;
  /** A line icon, never an emoji: an emoji is a different picture on every phone. */
  readonly emptyIcon: IconSvgElement;
  readonly emptyDetail: string;
};

const WORDS = [
  {
    key: "table",
    many: "Tables",
    one: "table",
    labelField: "Table",
    labelPlaceholder: "T12",
    capacity: "Seats",
    row: "Row",
    number: "Table number",
    section: "Section",
    mapView: "Floor grid",
    listView: "List",
    front: "Entrance",
    unplaced: "Tables not on the grid",
    unplacedHint: "They exist and can be served - they just have no row yet. Open one to place it.",
    bulkTitle: "Add a block of tables",
    bulkHint: "Rows A to D with 6 tables each becomes A1 through D6.",
    bulkAction: "Create these tables",
    emptyIcon: Chair01Icon,
    emptyDetail: "Add them here, then print a code for each one from the QR codes screen.",
  },
  {
    key: "seat",
    many: "Seats",
    one: "seat",
    labelField: "Seat",
    labelPlaceholder: "H14",
    capacity: "Capacity",
    row: "Row",
    number: "Seat number",
    section: "Screen",
    mapView: "Seat map",
    listView: "List",
    front: "Screen",
    unplaced: "Seats not on the map",
    unplacedHint:
      "They exist and can be served - they just have no row and number yet. Open one to place it.",
    bulkTitle: "Add a screen of seats",
    bulkHint: "Rows A to J with 20 seats each becomes A1 through J20.",
    bulkAction: "Create these seats",
    emptyIcon: Film01Icon,
    emptyDetail:
      "Set up a screen: its rows, its aisles and any spaces without a seat, then a code for every seat.",
  },
] as const satisfies readonly PlaceWords[];

export const PLACE_KIND_WORDS: readonly PlaceWords[] = WORDS;

/** Total over the contract's kinds, so a third kind of venue cannot be half-translated. */
const BY_KIND = {
  table: WORDS[0],
  seat: WORDS[1],
} as const satisfies Record<PlaceKind, PlaceWords>;

export const wordsFor = (kind: PlaceKind): PlaceWords => BY_KIND[kind];

/** The one sentence that explains a half-filled coordinate, wherever the pair is asked for. */
export const coordinateHint = (words: PlaceWords): string =>
  `Give both a ${words.row.toLowerCase()} and a ${words.number.toLowerCase()}, or neither.`;

/* ── Links between the floor screens ─────────────────────────────────────── */

/** Where a resource's page lives, read off the registry's nav rather than typed here. */
export function pageOf(resource: ResourceKey): string {
  return NAV_ITEMS.find((item) => item.resource === resource)?.href ?? "/";
}

/** A path with only the parameters that have a value; an empty query leaves no "?" behind. */
function withQuery(path: string, query: Readonly<Record<string, string | null>>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== null && value !== "") params.set(key, value);
  }
  const text = params.toString();
  return text === "" ? path : `${path}?${text}`;
}

/** The Places screen, opened on a branch and, for seats, on one screen's map. */
export function placesHref(args: {
  branchId: string | null;
  kind?: PlaceKind;
  screenId?: string | null;
}): string {
  return withQuery(pageOf("place"), {
    branch: args.branchId,
    kind: args.kind ?? null,
    screen: args.screenId ?? null,
  });
}

/**
 * The cinema wizard. It sits under the Places page's own path so the dashboard guard treats it
 * as that page - same permission to see it, same plan lock - without a registry entry of its own.
 */
export function cinemaSetupHref(args: {
  branchId: string | null;
  screenId?: string | null;
}): string {
  return withQuery(`${pageOf("place")}/cinema`, {
    branch: args.branchId,
    screen: args.screenId ?? null,
  });
}

/** The QR codes screen, narrowed to one branch and, optionally, one section's places. */
export function qrCodesHref(args: { branchId: string | null; sectionId?: string | null }): string {
  return withQuery(pageOf("qrCode"), { branch: args.branchId, section: args.sectionId ?? null });
}

/**
 * A label prefix for a screen whose row letters another screen in the branch already uses:
 * "Screen 2" becomes "S2-", "Gold Class" becomes "GC-". A suggestion the operator can change -
 * the service refuses a real collision either way.
 */
export function prefixFor(screenName: string): string {
  const words = screenName
    .trim()
    .split(/\s+/)
    .filter((word) => word !== "");
  const digits = /(\d+)$/.exec(screenName.trim())?.[1] ?? "";
  const letters = words
    .filter((word) => !/^\d+$/.test(word))
    .map((word) => word.charAt(0).toUpperCase())
    .join("")
    .slice(0, digits === "" ? 3 : 1);
  const stem = `${letters}${digits}`.slice(0, 7);
  return stem === "" ? "" : `${stem}-`;
}
