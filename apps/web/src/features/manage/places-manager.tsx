/**
 * SOT: places-manager, floor-plan, place-status, place-parameters-ui, venue-choice,
 *      screen-tabs
 * WHAT   The floor: every place a guest can be served at, what state it is in, the custom
 *        attributes this venue decided matter about it, and where it sits.
 * WHY    A table and a cinema seat are the same thing wearing different words. `kind` changes
 *        the label and nothing else - same QR, same parameters, same ordering, same requests -
 *        which is why this is one screen and not two parallel ones nobody keeps in step. Both
 *        kinds get both views for the same reason; only the default differs, because twenty
 *        tables read fine as a list and two hundred seats do not.
 * HOW    The venue is read, not configured: a branch holding seats and no tables opens on its
 *        seats, and a branch holding neither is asked which it is - tables on a floor, or a
 *        cinema screen - so the first action offered is the right one. Seats are shown one
 *        screen (section) at a time, because two screens drawn in one grid put both row As on
 *        the same line, and because one screen is what one page of the contract holds.
 * HOW    The attributes shown are not a fixed list. Whatever the venue defined (zone, window
 *        seat, screen, row, recliner) is rendered by data type, so a new one appears here the
 *        moment somebody creates it and nobody ships anything. Every word that differs between
 *        a restaurant and a cinema comes from place-words.ts; nothing here says "seat".
 * HOW    Editing, adding one and laying out a block of tables each happen in a side sheet, so
 *        the floor stays in view while it changes. A cinema screen is laid out in the wizard at
 *        /manage/places/cinema instead: rows, aisles and missing seats need a preview larger
 *        than a sheet. The seat map and the block form are loaded on demand.
 * HOW    `initial` comes from the URL (branch, kind, screen) so the wizard can finish on the
 *        screen it made. Each is a hint checked against what loaded; a stale id is ignored.
 * WHERE  services/floor/src/floor.handlers.ts, seat-map.tsx, place-editor.tsx,
 *        place-bulk-create.tsx, place-words.ts, cinema-wizard.tsx
 */
"use client";

import type { OutputOf } from "@foodos/contracts";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@foodos/ui/alert";
import { Badge } from "@foodos/ui/badge";
import { Button } from "@foodos/ui/button";
import { Card, CardDescription, CardFooter, CardHeader, CardTitle } from "@foodos/ui/card";
import { Denial } from "@foodos/ui/denial";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@foodos/ui/empty";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldSet,
} from "@foodos/ui/field";
import { Gate, useAccess } from "@foodos/ui/gate";
import { Input } from "@foodos/ui/input";
import { cn } from "@foodos/ui/lib/utils";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@foodos/ui/sheet";
import { Skeleton } from "@foodos/ui/skeleton";
import { Spinner } from "@foodos/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@foodos/ui/tabs";
import { toast } from "@foodos/ui/toast";
import { ToggleGroup, ToggleGroupItem } from "@foodos/ui/toggle-group";
import {
  Add01Icon,
  Chair01Icon,
  Film01Icon,
  GridViewIcon,
  InformationCircleIcon,
  LeftToRightListBulletIcon,
  QrCode01Icon,
  UserMultipleIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button as ButtonPrimitive } from "@ui-sdk/react/button";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useId, useState } from "react";

import { route } from "@/components/nav-links";
import { BranchPicker } from "@/features/manage/branch-picker";
import { PageShell } from "@/features/manage/page-shell";
import type { GridSpec } from "@/features/manage/place-bulk-create";
import {
  type Coordinate,
  PlaceEditor,
  readCoordinate,
  StatusLegend,
  StatusSwatch,
} from "@/features/manage/place-editor";
import type { Place, PlaceKind, PlaceWords } from "@/features/manage/place-words";
import {
  cinemaSetupHref,
  coordinateHint,
  PLACE_KIND_WORDS,
  qrCodesHref,
  toneFor,
  wordsFor,
} from "@/features/manage/place-words";
import { useTRPC } from "@/trpc/react";

type Branch = OutputOf<"branch", "read">["items"][number];
type Parameter = OutputOf<"parameterDefinition", "read">["items"][number];
type Section = OutputOf<"section", "read">["items"][number];

const SeatMap = dynamic(
  () => import("@/features/manage/seat-map").then((module) => module.SeatMap),
  { loading: () => <Skeleton className="h-80 w-full" /> },
);

const PlaceBulkCreate = dynamic(
  () => import("@/features/manage/place-bulk-create").then((module) => module.PlaceBulkCreate),
  { loading: () => <Skeleton className="h-96 w-full" /> },
);

const VIEWS = ["map", "list"] as const;
type View = (typeof VIEWS)[number];

const isView = (value: unknown): value is View => VIEWS.some((view) => view === value);
const isKind = (value: unknown): value is PlaceKind =>
  PLACE_KIND_WORDS.some((entry) => entry.key === value);

/** A list is fine for a floor. A screen needs its shape, so that is what it opens as. */
const defaultView = (kind: PlaceKind): View => (kind === "seat" ? "map" : "list");
const defaultCapacity = (kind: PlaceKind): string => (kind === "seat" ? "1" : "4");

/** A seat is drawn round and a table square, unless somebody says otherwise. */
const shapeFor = (kind: PlaceKind) => (kind === "seat" ? "circle" : "rect");

/** The branch the URL asked for when it is one of these, else the first. */
const firstBranch = (branches: readonly Branch[], wanted: string | null): string =>
  branches.find((branch) => branch.id === wanted)?.id ?? branches[0]?.id ?? "";

/** A kind named in the URL, or seats when the URL names a screen, or null to let the venue say. */
function initialKind(initial: { kind: string | null; screenId: string | null }): PlaceKind | null {
  if (isKind(initial.kind)) return initial.kind;
  return initial.screenId === null ? null : "seat";
}

/** What the add sheet says about where the new place goes. */
function joining(screen: { readonly value: string; readonly label: string } | null): string {
  return screen === null || screen.value === UNASSIGNED
    ? "It can be served the moment it exists. Print its code from the QR codes screen."
    : `It joins ${screen.label} and can be served the moment it exists.`;
}

/** The screen choice for seats that belong to no screen - the contract's `sectionId: null`. */
const UNASSIGNED = "unassigned";

type ScreenOption = { readonly value: string; readonly label: string };

/** Mirrors the tile's click target and the cell's: the same tone, the same ring when chosen. */
const TILE_CLASS =
  "flex h-full w-full flex-col items-start gap-2 rounded-2xl border p-3 text-left outline-none transition-[filter,box-shadow] duration-150 hover:brightness-95 focus-visible:ring-3 focus-visible:ring-ring/50 aria-pressed:ring-2 aria-pressed:ring-ring aria-pressed:ring-offset-2 aria-pressed:ring-offset-background motion-reduce:transition-none";

/** What a create made, said once: by name for one, by count for a block, plainly for none. */
function announceCreated(made: readonly Place[], words: PlaceWords): void {
  const first = made[0];
  if (first === undefined) {
    toast.warning("Nothing new to add", { description: "Every label already existed." });
  } else if (made.length === 1) {
    toast.success(`${first.label} added`);
  } else {
    toast.success(`Added ${String(made.length)} ${words.many.toLowerCase()}`);
  }
}

/** The query every "is there any of this here" question shares: one row, no parameters. */
const presence = (branchId: string, kind: PlaceKind, sectionId?: null) => ({
  limit: 1,
  cursor: null,
  kind,
  branchId,
  parameterFilters: [],
  customerVisibleParametersOnly: false,
  ...(sectionId === undefined ? {} : { sectionId }),
});

export function PlacesManager({
  branches,
  parameters,
  initial,
}: {
  branches: Branch[];
  parameters: Parameter[];
  initial: { branchId: string | null; kind: string | null; screenId: string | null };
}) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [branchId, setBranchId] = useState(firstBranch(branches, initial.branchId));
  /** Null until somebody picks a tab: until then the venue's own contents decide. */
  const [chosenKind, setChosenKind] = useState<PlaceKind | null>(initialKind(initial));
  const [chosenScreen, setChosenScreen] = useState<string | null>(initial.screenId);
  const [chosenView, setChosenView] = useState<View | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [laying, setLaying] = useState(false);
  const [label, setLabel] = useState("");
  const [capacity, setCapacity] = useState<string | null>(null);
  const [row, setRow] = useState("");
  const [number, setNumber] = useState("");

  const ready = branchId !== "";
  const venue = useVenue(branchId);
  const kind: PlaceKind = chosenKind ?? (venue.hasSeats && !venue.hasTables ? "seat" : "table");
  const words = wordsFor(kind);
  const view = chosenView ?? defaultView(kind);
  const screens = useScreens({ branchId, kind, chosen: chosenScreen });
  const places = usePlaces({ branchId, kind, screen: screens.active, enabled: screens.scoped });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: trpc.place.list.queryKey() });
    void queryClient.invalidateQueries({ queryKey: trpc.section.list.queryKey() });
  };
  const create = useMutation(
    trpc.place.create.mutationOptions({
      onSuccess: (result) => {
        setLabel("");
        setRow("");
        setNumber("");
        setLaying(false);
        refresh();
        announceCreated(result.places, words);
      },
    }),
  );
  const act = useMutation(trpc.place.floorAction.mutationOptions({ onSuccess: refresh }));
  const move = useMutation(
    trpc.place.update.mutationOptions({
      onSuccess: () => {
        refresh();
        toast.success("Position saved");
      },
    }),
  );

  const canCreate = useAccess("place", "create").allowed;
  const coordinate = readCoordinate(row, number);
  const activeSectionId = sectionOf(screens.active);
  const shown = places.data?.items ?? [];
  const selected = shown.find((place) => place.id === selectedId) ?? null;
  const pending = act.isPending || move.isPending;
  const seatsCapacity = capacity ?? defaultCapacity(kind);

  const chooseKind = (next: PlaceKind) => {
    setChosenKind(next);
    setChosenView(null);
    setCapacity(null);
    setSelectedId(null);
    /** The last create's summary was about the other kind. Carrying it over would be a lie. */
    create.reset();
  };

  const setUpScreen = (
    <Button render={<Link href={route(cinemaSetupHref({ branchId: ready ? branchId : null }))} />}>
      <HugeiconsIcon icon={Film01Icon} strokeWidth={2} data-icon="inline-start" />
      Set up a cinema screen
    </Button>
  );
  const addOne = (
    <Button
      variant={kind === "seat" ? "outline" : "default"}
      disabled={!ready}
      onClick={() => {
        setAdding(true);
      }}
    >
      <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" />
      Add {words.one}
    </Button>
  );
  const addBlock = (
    <Button
      variant="outline"
      disabled={!ready}
      onClick={() => {
        setLaying(true);
      }}
    >
      <HugeiconsIcon icon={GridViewIcon} strokeWidth={2} data-icon="inline-start" />
      {words.bulkTitle}
    </Button>
  );

  const nothingHere = venue.known && !venue.hasSeats && !venue.hasTables;

  return (
    <PageShell
      title="Places"
      description="Tables on a floor, seats in a screen. Both are served the same way."
      action={
        <BranchPicker
          branches={branches}
          value={branchId}
          onChange={(next) => {
            setBranchId(next);
            setChosenScreen(null);
            setSelectedId(null);
          }}
        />
      }
    >
      {create.data === undefined ? null : <CreateSummary result={create.data} words={words} />}
      <Refusals
        inSheet={adding || laying}
        editing={selected !== null}
        create={create.error}
        act={act.error}
        move={move.error}
        read={places.error}
      />

      {nothingHere ? (
        <VenueChoice
          canCreate={canCreate}
          setUpScreen={setUpScreen}
          addTables={
            <>
              <Button
                disabled={!ready}
                onClick={() => {
                  chooseKind("table");
                  setAdding(true);
                }}
              >
                <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" />
                Add a table
              </Button>
              <Button
                variant="outline"
                disabled={!ready}
                onClick={() => {
                  chooseKind("table");
                  setLaying(true);
                }}
              >
                {wordsFor("table").bulkTitle}
              </Button>
            </>
          }
        />
      ) : (
        <Tabs
          className="gap-4"
          value={kind}
          onValueChange={(next) => {
            if (isKind(next)) chooseKind(next);
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <TabsList>
              {PLACE_KIND_WORDS.map((entry) => (
                <TabsTrigger key={entry.key} value={entry.key} className="px-3">
                  {entry.many}
                </TabsTrigger>
              ))}
            </TabsList>

            <div className="flex flex-wrap items-center gap-2">
              <ViewToggle view={view} words={words} onChange={setChosenView} />
              <Gate resource="place" operation="create">
                {kind === "seat" ? setUpScreen : addBlock}
                {addOne}
              </Gate>
            </div>
          </div>

          <FloorAttributes parameters={parameters} />

          {PLACE_KIND_WORDS.map((entry) => (
            <TabsContent key={entry.key} value={entry.key} className="flex flex-col gap-4">
              {entry.key === kind ? (
                <KindPanel
                  words={words}
                  view={view}
                  branchId={branchId}
                  screens={screens}
                  canCreate={canCreate}
                  asking={places.data === undefined && places.error === null}
                  places={shown}
                  selectedId={selectedId}
                  onSelect={setSelectedId}
                  onScreen={(value) => {
                    setChosenScreen(value);
                    setSelectedId(null);
                  }}
                  actions={kind === "seat" ? [setUpScreen, addOne] : [addOne, addBlock]}
                />
              ) : null}
            </TabsContent>
          ))}
        </Tabs>
      )}

      {/* The one editor, for whichever view the place was picked from. */}
      <Sheet
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedId(null);
        }}
      >
        {selected === null ? null : (
          <PlaceSheet
            place={selected}
            words={words}
            pending={pending}
            errors={
              <>
                <Denial error={act.error} resource="place" />
                <Denial error={move.error} resource="place" />
              </>
            }
            onStatus={(id, status) => {
              act.mutate(
                { action: "set_status", id, status },
                {
                  onSuccess: () => {
                    toast.success(`${selected.label} is now ${toneFor(status).word.toLowerCase()}`);
                  },
                },
              );
            }}
            onCoordinates={(id, next) => {
              move.mutate({ id, ...next });
            }}
          />
        )}
      </Sheet>

      <Sheet open={adding} onOpenChange={setAdding}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>Add {words.one}</SheetTitle>
            <SheetDescription>{joining(screens.active)}</SheetDescription>
          </SheetHeader>
          {create.error === null ? null : (
            <div className="px-6">
              <Denial error={create.error} resource="place" />
            </div>
          )}
          <AddPlaceForm
            words={words}
            label={label}
            capacity={seatsCapacity}
            row={row}
            number={number}
            onLabel={setLabel}
            onCapacity={setCapacity}
            onRow={setRow}
            onNumber={setNumber}
            pending={create.isPending}
            disabled={!ready}
            onSubmit={() => {
              if (coordinate === null || label.trim() === "") return;
              create.mutate({
                mode: "one",
                branchId,
                kind,
                label: label.trim(),
                capacity: Math.max(1, Number.parseInt(seatsCapacity, 10) || 1),
                shape: shapeFor(kind),
                ...coordinate,
                ...(activeSectionId === null ? {} : { sectionId: activeSectionId }),
                parameters: [],
              });
            }}
          />
        </SheetContent>
      </Sheet>

      <Sheet open={laying} onOpenChange={setLaying}>
        <SheetContent className="sm:max-w-md">
          <SheetHeader>
            <SheetTitle>{words.bulkTitle}</SheetTitle>
            <SheetDescription>{words.bulkHint}</SheetDescription>
          </SheetHeader>
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 pb-6">
            <Denial error={create.error} resource="place" />
            <PlaceBulkCreate
              key={kind}
              words={words}
              pending={create.isPending}
              disabled={!ready}
              onCreate={(spec: GridSpec) => {
                create.mutate({
                  mode: "grid",
                  branchId,
                  kind,
                  rows: [...spec.rows],
                  columns: spec.columns,
                  capacity: spec.capacity,
                  labelPrefix: spec.labelPrefix,
                  shape: shapeFor(kind),
                  aisles: [],
                  gaps: [],
                  parameters: [],
                });
              }}
            />
          </div>
        </SheetContent>
      </Sheet>
    </PageShell>
  );
}

type Refusal = React.ComponentProps<typeof Denial>["error"];

/**
 * A refusal shows where the action was taken: inside the sheet while it is open, here once
 * it is closed, so it is never hidden behind the sheet's backdrop.
 */
function Refusals(props: {
  inSheet: boolean;
  editing: boolean;
  create: Refusal;
  act: Refusal;
  move: Refusal;
  read: Refusal;
}) {
  return (
    <>
      <Denial error={props.inSheet ? null : props.create} resource="place" />
      <Denial error={props.editing ? null : props.act} resource="place" />
      <Denial error={props.editing ? null : props.move} resource="place" />
      <Denial error={props.read} resource="place" />
    </>
  );
}

/** Whether the branch holds seats, tables, both or neither - the venue, read from its places. */
function useVenue(branchId: string) {
  const trpc = useTRPC();
  const enabled = branchId !== "";
  const seats = useQuery(trpc.place.list.queryOptions(presence(branchId, "seat"), { enabled }));
  const tables = useQuery(trpc.place.list.queryOptions(presence(branchId, "table"), { enabled }));
  return {
    hasSeats: (seats.data?.items.length ?? 0) > 0,
    hasTables: (tables.data?.items.length ?? 0) > 0,
    known: seats.data !== undefined && tables.data !== undefined,
  };
}

type Screens = {
  readonly options: readonly ScreenOption[];
  readonly active: ScreenOption | null;
  /** Sections that hold nothing yet: screens whose setup stopped before the seats. */
  readonly unfinished: readonly Section[];
  /** False while the screens are still loading - seats wait, so one screen is drawn, once. */
  readonly scoped: boolean;
};

const sectionOf = (screen: ScreenOption | null): string | null =>
  screen === null || screen.value === UNASSIGNED ? null : screen.value;

/**
 * The screens of a branch, for seats. A screen is a section holding seats; seats that belong
 * to none get a choice of their own, offered only when there are some.
 */
function useScreens(args: { branchId: string; kind: PlaceKind; chosen: string | null }): Screens {
  const trpc = useTRPC();
  const enabled = args.branchId !== "";
  const sections = useQuery(
    trpc.section.list.queryOptions(
      { limit: 100, cursor: null, branchId: args.branchId },
      { enabled },
    ),
  );
  const items = sections.data?.items ?? [];
  const screens = items.filter((section) => section.countsByKind.seat > 0);
  const strays = useQuery(
    trpc.place.list.queryOptions(presence(args.branchId, "seat", null), {
      enabled: enabled && args.kind === "seat" && screens.length > 0,
    }),
  );
  const hasStrays = (strays.data?.items.length ?? 0) > 0;
  const options: readonly ScreenOption[] = [
    ...screens.map((section) => ({ value: section.id, label: section.name })),
    ...(hasStrays
      ? [{ value: UNASSIGNED, label: `Not in a ${wordsFor("seat").section.toLowerCase()}` }]
      : []),
  ];
  const active =
    args.kind === "seat"
      ? (options.find((option) => option.value === args.chosen) ?? options[0] ?? null)
      : null;
  return {
    options,
    active,
    unfinished: items.filter((section) => section.placeCount === 0),
    scoped: args.kind === "table" || sections.data !== undefined,
  };
}

/**
 * One kind, one branch, one screen, one page. The kind and the screen are filtered in the
 * service so a screen's seats never share a page with anything else - the contract's ceiling
 * is one screen, and a map that silently stops at row F is worse than no map at all.
 */
function usePlaces(args: {
  branchId: string;
  kind: PlaceKind;
  screen: ScreenOption | null;
  enabled: boolean;
}) {
  const trpc = useTRPC();
  return useQuery(
    trpc.place.list.queryOptions(
      {
        limit: 400,
        cursor: null,
        kind: args.kind,
        branchId: args.branchId,
        parameterFilters: [],
        customerVisibleParametersOnly: false,
        ...(args.screen === null ? {} : { sectionId: sectionOf(args.screen) }),
      },
      { enabled: args.branchId !== "" && args.enabled },
    ),
  );
}

/** One kind's tab: for seats the screen choice first, then the places, or the empty floor. */
function KindPanel({
  words,
  view,
  branchId,
  screens,
  canCreate,
  asking,
  places,
  selectedId,
  onSelect,
  onScreen,
  actions,
}: {
  words: PlaceWords;
  view: View;
  branchId: string;
  screens: Screens;
  canCreate: boolean;
  asking: boolean;
  places: readonly Place[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onScreen: (value: string) => void;
  /** The empty floor's first actions, in order. Shown only to somebody who may create. */
  actions: readonly [React.ReactNode, React.ReactNode];
}) {
  const seats = words.key === "seat";
  return (
    <>
      {seats ? (
        <ScreenBar
          options={screens.options}
          active={screens.active}
          branchId={branchId}
          sectionId={sectionOf(screens.active)}
          unfinished={canCreate ? screens.unfinished : []}
          onChoose={onScreen}
        />
      ) : null}
      <PlacesBody
        asking={asking}
        places={places}
        words={words}
        view={view}
        mapLabel={
          screens.active === null
            ? words.many
            : `${screens.active.label} ${words.many.toLowerCase()}`
        }
        selectedId={selectedId}
        onSelect={onSelect}
        empty={
          <EmptyPlaces words={words}>
            {canCreate ? (
              <>
                {actions[0]}
                {actions[1]}
              </>
            ) : null}
          </EmptyPlaces>
        }
      />
    </>
  );
}

/**
 * A branch with nothing in it yet is asked what it is, because the first useful action is
 * different: a restaurant adds tables one at a time or in a block, a cinema lays out a whole
 * screen. Neither choice is stored - the places themselves are the answer from then on.
 */
function VenueChoice({
  canCreate,
  addTables,
  setUpScreen,
}: {
  canCreate: boolean;
  addTables: React.ReactNode;
  setUpScreen: React.ReactNode;
}) {
  const tables = wordsFor("table");
  const seats = wordsFor("seat");
  return (
    <section aria-labelledby="venue-choice" className="flex flex-col gap-3">
      <h2 id="venue-choice" className="font-medium text-foreground">
        Nothing here yet. What are guests served at?
      </h2>
      <div className="grid gap-3 md:grid-cols-2">
        <Card>
          <CardHeader>
            <HugeiconsIcon
              icon={Chair01Icon}
              strokeWidth={2}
              className="size-6 text-muted-foreground"
            />
            <CardTitle>Tables on a floor</CardTitle>
            <CardDescription>
              A restaurant, a café, a bar. Add tables one at a time, or a block of them at once.
            </CardDescription>
          </CardHeader>
          <CardFooter className="mt-auto flex-wrap gap-2">
            {canCreate ? addTables : <NeedsAdmin />}
          </CardFooter>
        </Card>
        <Card>
          <CardHeader>
            <HugeiconsIcon
              icon={Film01Icon}
              strokeWidth={2}
              className="size-6 text-muted-foreground"
            />
            <CardTitle>{seats.many} in a cinema</CardTitle>
            <CardDescription>
              Lay out a {seats.section.toLowerCase()}: its rows, its aisles and the spaces with no
              seat. Every seat gets its own code, so guests order from where they sit.
            </CardDescription>
          </CardHeader>
          <CardFooter className="mt-auto flex-wrap gap-2">
            {canCreate ? setUpScreen : <NeedsAdmin />}
          </CardFooter>
        </Card>
      </div>
      <p className="sr-only">
        {tables.many} and {seats.many.toLowerCase()} can live side by side in one branch.
      </p>
    </section>
  );
}

function NeedsAdmin() {
  return <p className="text-muted-foreground text-sm">An admin sets this up.</p>;
}

function EmptyPlaces({ words, children }: { words: PlaceWords; children: React.ReactNode }) {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <HugeiconsIcon icon={words.emptyIcon} strokeWidth={2} />
        </EmptyMedia>
        <EmptyTitle>No {words.many.toLowerCase()} yet</EmptyTitle>
        <EmptyDescription>{words.emptyDetail}</EmptyDescription>
      </EmptyHeader>
      {children === null ? null : (
        <EmptyContent className="flex-row flex-wrap justify-center">{children}</EmptyContent>
      )}
    </Empty>
  );
}

/**
 * Which screen's seats are drawn, and the two things a manager does next with one: print its
 * codes, or finish a screen that was started and never laid out.
 */
function ScreenBar({
  options,
  active,
  branchId,
  sectionId,
  unfinished,
  onChoose,
}: {
  options: readonly ScreenOption[];
  active: ScreenOption | null;
  branchId: string;
  sectionId: string | null;
  unfinished: readonly Section[];
  onChoose: (value: string) => void;
}) {
  const words = wordsFor("seat");
  return (
    <>
      {options.length === 0 ? null : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <ToggleGroup
            variant="outline"
            className="flex-wrap"
            aria-label={words.section}
            deselectable={false}
            value={active === null ? [] : [active.value]}
            onValueChange={(next) => {
              const chosen = next[0];
              if (typeof chosen === "string") onChoose(chosen);
            }}
          >
            {options.map((option) => (
              <ToggleGroupItem key={option.value} value={option.value} size="lg">
                {option.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          {sectionId === null ? null : (
            <Button
              variant="outline"
              render={<Link href={route(qrCodesHref({ branchId, sectionId }))} />}
            >
              <HugeiconsIcon icon={QrCode01Icon} strokeWidth={2} data-icon="inline-start" />
              Codes for this {words.section.toLowerCase()}
            </Button>
          )}
        </div>
      )}
      {unfinished.map((section) => (
        <Alert key={section.id} variant="info">
          <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={2} />
          <AlertTitle>{section.name} has no seats yet</AlertTitle>
          <AlertDescription>Pick up its setup where it stopped.</AlertDescription>
          <AlertAction>
            <Button
              size="sm"
              render={<Link href={route(cinemaSetupHref({ branchId, screenId: section.id }))} />}
            >
              Continue setup
            </Button>
          </AlertAction>
        </Alert>
      ))}
    </>
  );
}

/**
 * One place, added by hand. The sheet stays open after a save so the next one can be typed
 * straight in - adding a floor of tables is a run of these, not one.
 */
function AddPlaceForm({
  words,
  label,
  capacity,
  row,
  number,
  onLabel,
  onCapacity,
  onRow,
  onNumber,
  pending,
  disabled,
  onSubmit,
}: {
  words: PlaceWords;
  label: string;
  capacity: string;
  row: string;
  number: string;
  onLabel: (value: string) => void;
  onCapacity: (value: string) => void;
  onRow: (value: string) => void;
  onNumber: (value: string) => void;
  pending: boolean;
  disabled: boolean;
  onSubmit: () => void;
}) {
  const id = useId();
  /** Errors wait for the first attempt: a form that opens already red reads as a scolding. */
  const [tried, setTried] = useState(false);
  const missingLabel = label.trim() === "";
  const badCapacity = (Number.parseInt(capacity, 10) || 0) < 1;
  const badCoordinate = readCoordinate(row, number) === null;

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        setTried(true);
        if (missingLabel || badCapacity || badCoordinate) return;
        onSubmit();
        setTried(false);
      }}
    >
      <div className="min-h-0 flex-1 overflow-y-auto px-6">
        <FieldGroup>
          <div className="grid grid-cols-2 gap-3">
            <Field data-invalid={tried && missingLabel}>
              <FieldLabel htmlFor={`${id}-label`}>{words.labelField}</FieldLabel>
              <Input
                id={`${id}-label`}
                value={label}
                placeholder={words.labelPlaceholder}
                autoComplete="off"
                aria-invalid={tried && missingLabel}
                onChange={(event) => {
                  onLabel(event.target.value);
                }}
              />
              {tried && missingLabel ? <FieldError>Give it a name.</FieldError> : null}
            </Field>
            <Field data-invalid={tried && badCapacity}>
              <FieldLabel htmlFor={`${id}-capacity`}>{words.capacity}</FieldLabel>
              <Input
                id={`${id}-capacity`}
                value={capacity}
                inputMode="numeric"
                autoComplete="off"
                aria-invalid={tried && badCapacity}
                onChange={(event) => {
                  onCapacity(event.target.value);
                }}
              />
              {tried && badCapacity ? <FieldError>At least one.</FieldError> : null}
            </Field>
          </div>

          <FieldSet>
            <div className="grid grid-cols-2 gap-3">
              <Field data-invalid={badCoordinate}>
                <FieldLabel htmlFor={`${id}-row`}>{words.row}</FieldLabel>
                <Input
                  id={`${id}-row`}
                  value={row}
                  maxLength={4}
                  placeholder="H"
                  autoComplete="off"
                  aria-invalid={badCoordinate}
                  onChange={(event) => {
                    onRow(event.target.value);
                  }}
                />
              </Field>
              <Field data-invalid={badCoordinate}>
                <FieldLabel htmlFor={`${id}-number`}>{words.number}</FieldLabel>
                <Input
                  id={`${id}-number`}
                  value={number}
                  inputMode="numeric"
                  placeholder="14"
                  autoComplete="off"
                  aria-invalid={badCoordinate}
                  onChange={(event) => {
                    onNumber(event.target.value);
                  }}
                />
              </Field>
            </div>
            {badCoordinate ? (
              <FieldError>{coordinateHint(words)}</FieldError>
            ) : (
              <FieldDescription>
                Optional. Leave both blank to put it on the grid later.
              </FieldDescription>
            )}
          </FieldSet>
        </FieldGroup>
      </div>
      <SheetFooter>
        <Button type="submit" size="lg" disabled={pending || disabled}>
          {pending ? (
            <Spinner data-icon="inline-start" />
          ) : (
            <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" />
          )}
          Add {words.one}
        </Button>
        <SheetClose render={<Button variant="outline" size="lg" />}>Close</SheetClose>
      </SheetFooter>
    </form>
  );
}

/**
 * What the last create actually did. A grid that skipped everything is the normal answer to
 * running it twice, and saying so is the difference between idempotent and broken. The toast
 * says what was made; this stays on screen because it says what was not.
 */
function CreateSummary({
  result,
  words,
}: {
  result: { places: readonly Place[]; skipped: readonly string[] };
  words: PlaceWords;
}) {
  if (result.skipped.length === 0) return null;
  return (
    <Alert variant="info">
      <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={2} />
      <AlertTitle>
        Created {result.places.length} {words.many.toLowerCase()}, left {result.skipped.length}{" "}
        alone
      </AlertTitle>
      <AlertDescription>
        These already existed and were left as they were: {result.skipped.slice(0, 8).join(", ")}
        {result.skipped.length > 8 ? "…" : ""}
      </AlertDescription>
    </Alert>
  );
}

function PlaceSummary({ place, words }: { place: Place; words: PlaceWords }) {
  return (
    <>
      {toneFor(place.status).word} · {place.capacity} {words.capacity.toLowerCase()}
      {place.rowLabel === null || place.columnNumber === null
        ? ` · not on the ${words.mapView.toLowerCase()} yet`
        : ` · ${words.row} ${place.rowLabel}, ${String(place.columnNumber)}`}
    </>
  );
}

/** A place in the list. The whole tile opens the editor, so the target is the card itself. */
function PlaceTile({
  place,
  words,
  selected,
  onSelect,
}: {
  place: Place;
  words: PlaceWords;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  const tone = toneFor(place.status);
  return (
    <ButtonPrimitive
      aria-pressed={selected}
      aria-label={`${place.label}, ${tone.word}. Change`}
      onClick={() => {
        onSelect(place.id);
      }}
      className={cn(TILE_CLASS, tone.cell)}
    >
      <span className="flex w-full items-baseline justify-between gap-2">
        <span className="font-semibold text-lg">{place.label}</span>
        <span className="flex items-center gap-1 text-xs opacity-80">
          <HugeiconsIcon icon={UserMultipleIcon} strokeWidth={2} className="size-3.5" />
          {place.capacity}
        </span>
      </span>

      <span className="flex items-center gap-1 font-medium text-xs">
        <span aria-hidden="true">{tone.mark}</span>
        {tone.word}
      </span>

      {place.rowLabel === null || place.columnNumber === null ? null : (
        <span className="text-xs opacity-80">
          {words.row} {place.rowLabel} · {place.columnNumber}
        </span>
      )}

      {place.parameters.length === 0 ? null : (
        <span className="flex flex-col gap-0.5 text-xs opacity-80">
          {place.parameters.map((parameter) => (
            <span key={parameter.definitionId}>
              {parameter.label}:{" "}
              {Array.isArray(parameter.value)
                ? parameter.value.join(", ")
                : String(parameter.value)}
            </span>
          ))}
        </span>
      )}
    </ButtonPrimitive>
  );
}

function ViewToggle({
  view,
  words,
  onChange,
}: {
  view: View;
  words: PlaceWords;
  onChange: (next: View) => void;
}) {
  return (
    <ToggleGroup
      variant="outline"
      spacing={0}
      aria-label="View"
      deselectable={false}
      value={[view]}
      onValueChange={(next) => {
        const chosen = next[0];
        if (isView(chosen)) onChange(chosen);
      }}
    >
      <ToggleGroupItem value="map" aria-label={words.mapView}>
        <HugeiconsIcon icon={GridViewIcon} strokeWidth={2} data-icon="inline-start" />
        <span className="hidden sm:inline">{words.mapView}</span>
      </ToggleGroupItem>
      <ToggleGroupItem value="list" aria-label={words.listView}>
        <HugeiconsIcon icon={LeftToRightListBulletIcon} strokeWidth={2} data-icon="inline-start" />
        <span className="hidden sm:inline">{words.listView}</span>
      </ToggleGroupItem>
    </ToggleGroup>
  );
}

function PlacesBody({
  asking,
  places,
  words,
  view,
  mapLabel,
  selectedId,
  onSelect,
  empty,
}: {
  asking: boolean;
  places: readonly Place[];
  words: PlaceWords;
  view: View;
  /** Names the seat map for assistive technology: which screen this is. */
  mapLabel: string;
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** What an empty floor offers - already gated on who may create. */
  empty: React.ReactNode;
}) {
  if (asking) {
    return (
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {[0, 1, 2, 3, 4].map((index) => (
          <Skeleton key={index} className="h-28 w-full" />
        ))}
      </div>
    );
  }
  if (places.length === 0) return empty;
  return view === "map" ? (
    <SeatMap
      places={places}
      words={words}
      label={mapLabel}
      selectedId={selectedId}
      onSelect={onSelect}
    />
  ) : (
    <div className="flex flex-col gap-4">
      <StatusLegend />
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {places.map((place) => (
          <li key={place.id}>
            <PlaceTile
              place={place}
              words={words}
              selected={place.id === selectedId}
              onSelect={onSelect}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}

function PlaceSheet({
  place,
  words,
  pending,
  errors,
  onStatus,
  onCoordinates,
}: {
  place: Place;
  words: PlaceWords;
  pending: boolean;
  /** Refusals for this place, shown in the sheet so the backdrop never hides them. */
  errors: React.ReactNode;
  onStatus: (id: string, status: Place["status"]) => void;
  onCoordinates: (id: string, coordinate: Coordinate) => void;
}) {
  return (
    <SheetContent>
      <SheetHeader>
        <SheetTitle className="flex items-center gap-2">
          <StatusSwatch status={place.status} />
          {place.label}
        </SheetTitle>
        <SheetDescription>
          <PlaceSummary place={place} words={words} />
        </SheetDescription>
      </SheetHeader>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6">
        {errors}
        <PlaceEditor
          key={place.id}
          place={place}
          pending={pending}
          onStatus={onStatus}
          onCoordinates={onCoordinates}
        />
      </div>
      <SheetFooter>
        <SheetClose render={<Button variant="outline" />}>Done</SheetClose>
      </SheetFooter>
    </SheetContent>
  );
}

/** Which custom attributes this venue tracks, so the tiles' extra lines have a legend too. */
function FloorAttributes({ parameters }: { parameters: readonly Parameter[] }) {
  if (parameters.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground text-sm">
      <span>Attributes on this floor:</span>
      {parameters.map((parameter) => (
        <Badge key={parameter.id} variant="outline">
          {parameter.label}
        </Badge>
      ))}
    </div>
  );
}
