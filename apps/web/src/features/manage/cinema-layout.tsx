/**
 * SOT: cinema-layout, seat-draft, screen-preview, aisle-picker, removed-seats, cinema-plan-hint
 * WHAT   The "Seats" step of the cinema wizard: how many rows, how many seats a row, where the
 *        aisles run, which positions have no seat - drawn live as the screen it will become,
 *        with the count and what it costs against the plan.
 * WHY    A real screen is not a rectangle. The front rows are short, there is a wheelchair
 *        space on row J, an aisle splits every row - and a manager knows all of that by
 *        looking, not by typing coordinates. So the preview is the editor: tap a seat to
 *        remove it, tap the gap to put it back.
 * HOW    The draft is plain form state; `checkDraft` turns it into the contract's grid shape
 *        and the contract's own `gridSpots` expands it - the same function the floor service
 *        writes with - so every label and column drawn here is the one that will be stored.
 *        Rows are letters from A, optionally without I and O (they read as 1 and 0 on a seat
 *        back). Aisles are "after position N", counted before any seat is removed.
 * HOW    The plan line is the mirror, not the gate: `unitsOf` over the exact payload, asked of
 *        the same pure function the gateway asks, so the number here is the number charged.
 * WHERE  apps/web/src/features/manage/cinema-wizard.tsx, seat-map.tsx,
 *        packages/contracts/src/resources/floor.contract.ts
 */
"use client";

import {
  GRID_MAX_AISLES,
  GRID_MAX_COLUMNS,
  GRID_MAX_PLACES,
  GRID_MAX_ROWS,
  type GridShape,
  gridSeatCount,
  gridSpots,
  type InputOf,
} from "@foodos/contracts";
import { DEFAULT_UNITS, refusalMessage, unitsOf } from "@foodos/registry";
import { Alert, AlertDescription, AlertTitle } from "@foodos/ui/alert";
import { Button } from "@foodos/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@foodos/ui/card";
import { useResourceDecision } from "@foodos/ui/feature-gate";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@foodos/ui/field";
import { Input } from "@foodos/ui/input";
import { Switch } from "@foodos/ui/switch";
import { toast } from "@foodos/ui/toast";
import { ToggleGroup, ToggleGroupItem } from "@foodos/ui/toggle-group";
import { LockIcon, Undo02Icon, WheelchairIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useId } from "react";

import { labelOfRow } from "@/features/manage/place-bulk-create";
import { type GridCell, type GridRow, SeatGrid, seatNumberOf } from "@/features/manage/seat-map";

type Gap = { readonly row: string; readonly position: number };

/** What the operator has typed and tapped so far. Strings, because inputs hold strings. */
export type SeatDraft = {
  readonly rows: string;
  readonly skipIO: boolean;
  readonly perRow: string;
  readonly aisles: readonly number[];
  readonly gaps: readonly Gap[];
  readonly prefix: string;
};

export const defaultDraft = (prefix: string): SeatDraft => ({
  rows: "10",
  skipIO: true,
  perRow: "14",
  aisles: [],
  gaps: [],
  prefix,
});

export type DraftProblems = {
  readonly rows?: string;
  readonly perRow?: string;
  readonly size?: string;
  readonly gaps?: string;
};

export type DraftCheck = {
  /** Null while the counts cannot make a grid at all. */
  readonly grid: GridShape | null;
  readonly seats: number;
  readonly problems: DraftProblems;
  readonly ok: boolean;
};

/** Row letters from A. Without I and O when asked, because both read as digits in the dark. */
export function rowLetters(count: number, skipIO: boolean): readonly string[] {
  const letters: string[] = [];
  for (let index = 1; letters.length < count && index <= 2000; index += 1) {
    const label = labelOfRow(index);
    if (skipIO && /[IO]/.test(label)) continue;
    letters.push(label);
  }
  return letters;
}

const whole = (text: string): number | null => {
  const value = Number(text.trim());
  return text.trim() !== "" && Number.isInteger(value) ? value : null;
};

/**
 * The draft as the contract will see it, and what is wrong with it in the operator's words.
 * Aisles and removed seats that fall outside the current size are dropped rather than refused:
 * shrinking a row should not leave an error about a seat that is no longer there.
 */
export function checkDraft(draft: SeatDraft): DraftCheck {
  const rows = whole(draft.rows);
  const perRow = whole(draft.perRow);
  const problems: { -readonly [K in keyof DraftProblems]: DraftProblems[K] } = {};
  if (rows === null || rows < 1 || rows > GRID_MAX_ROWS) {
    problems.rows = `Between 1 and ${String(GRID_MAX_ROWS)} rows.`;
  }
  if (perRow === null || perRow < 1 || perRow > GRID_MAX_COLUMNS) {
    problems.perRow = `Between 1 and ${String(GRID_MAX_COLUMNS)} seats.`;
  }
  if (
    rows === null ||
    perRow === null ||
    problems.rows !== undefined ||
    problems.perRow !== undefined
  ) {
    return { grid: null, seats: 0, problems, ok: false };
  }
  if (rows * perRow > GRID_MAX_PLACES) {
    problems.size = `${String(rows)} rows of ${String(perRow)} is ${String(rows * perRow)} positions - one screen is at most ${String(GRID_MAX_PLACES)}.`;
  }
  const letters = rowLetters(rows, draft.skipIO);
  const inRows = new Set(letters);
  const grid: GridShape = {
    rows: letters,
    columns: perRow,
    startColumn: 1,
    labelPrefix: draft.prefix.trim(),
    aisles: [...new Set(draft.aisles)].filter((after) => after < perRow).sort((a, b) => a - b),
    gaps: draft.gaps.filter((gap) => inRows.has(gap.row) && gap.position <= perRow),
  };
  const seats = gridSeatCount(grid);
  if (seats < 1) problems.gaps = "Leave at least one seat.";
  return { grid, seats, problems, ok: Object.keys(problems).length === 0 };
}

/** The exact body `place.create` will receive - also what the plan line counts. */
export function gridPayload(
  grid: GridShape,
  branchId: string,
  sectionId: string,
): Extract<InputOf<"place", "create">, { mode: "grid" }> {
  return {
    mode: "grid",
    branchId,
    sectionId,
    kind: "seat",
    rows: [...grid.rows],
    columns: grid.columns,
    startColumn: grid.startColumn,
    labelPrefix: grid.labelPrefix,
    aisles: [...grid.aisles],
    gaps: grid.gaps.map((gap) => ({ row: gap.row, position: gap.position })),
    capacity: 1,
    shape: "circle",
    parameters: [],
  };
}

/** The first and last label a grid writes, for "A1 … N14". */
export function labelRange(grid: GridShape): { first: string; last: string } | null {
  const labels = gridSpots(grid).flatMap((spot) => (spot.label === null ? [] : [spot.label]));
  const first = labels.at(0);
  const last = labels.at(-1);
  return first === undefined || last === undefined ? null : { first, last };
}

const SEAT_TONE = "border-border bg-card text-foreground";
const GAP_TONE = "border-border border-dashed bg-transparent text-muted-foreground";

function previewRows(grid: GridShape): readonly GridRow[] {
  const spots = gridSpots(grid);
  return grid.rows.map((row) => ({
    label: row,
    cells: spots
      .filter((spot) => spot.rowLabel === row)
      .map(
        (spot): GridCell =>
          spot.label === null
            ? {
                key: `${row}|${String(spot.position)}`,
                rowLabel: row,
                columnNumber: spot.columnNumber,
                text: "",
                name: `Row ${row}, position ${String(spot.position)}: no seat. Put a seat back.`,
                tone: GAP_TONE,
                mark: "✕",
              }
            : {
                key: `${row}|${String(spot.position)}`,
                rowLabel: row,
                columnNumber: spot.columnNumber,
                text: seatNumberOf(spot.label),
                name: `${spot.label}. Remove this seat.`,
                tone: SEAT_TONE,
                mark: "",
              },
      ),
  }));
}

/**
 * The plan line under a layout. Allowed: how much of the allowance it uses. Refused: the
 * registry's own sentence. A mirror - the gateway's step 6 is what actually refuses.
 */
export function PlanHint({ payload }: { payload: unknown }) {
  const units = unitsOf("place", "create", payload);
  const decision = useResourceDecision("place", Math.max(units, DEFAULT_UNITS));
  if (!decision.allowed) {
    return (
      <Alert variant="warning">
        <HugeiconsIcon icon={LockIcon} strokeWidth={2} />
        <AlertTitle>Your plan stops short of this screen</AlertTitle>
        <AlertDescription>{refusalMessage("place", decision)}</AlertDescription>
      </Alert>
    );
  }
  return (
    <p className="text-muted-foreground text-sm">
      {decision.remaining === "unlimited"
        ? "Your plan has no limit on places."
        : `Counts as ${String(units)} of the ${String(decision.remaining)} places left on your plan.`}
    </p>
  );
}

/** Whether the plan admits this payload - the review step disables Create on it. */
export function usePlanAllows(payload: unknown): boolean {
  const units = unitsOf("place", "create", payload);
  return useResourceDecision("place", Math.max(units, DEFAULT_UNITS)).allowed;
}

export function CinemaLayout({
  draft,
  check,
  tried,
  onDraft,
  front,
  sharesLetters,
  payload,
}: {
  draft: SeatDraft;
  check: DraftCheck;
  /** Errors wait for the first Next: a form that opens red reads as a scolding. */
  tried: boolean;
  onDraft: (next: SeatDraft) => void;
  front: string;
  /** Another screen in this branch already has seats, so its letters are taken. */
  sharesLetters: boolean;
  payload: unknown;
}) {
  const { grid, problems } = check;
  return (
    <div className="flex flex-col gap-6">
      <SizeFields
        draft={draft}
        check={check}
        tried={tried}
        onDraft={onDraft}
        sharesLetters={sharesLetters}
      />
      {grid !== null && grid.columns > 1 ? (
        <AisleField draft={draft} perRow={grid.columns} onDraft={onDraft} />
      ) : null}
      {problems.size === undefined ? null : (
        <Alert variant="destructive">
          <AlertTitle>Too big for one screen</AlertTitle>
          <AlertDescription>{problems.size}</AlertDescription>
        </Alert>
      )}
      {grid === null || problems.size !== undefined ? null : (
        <Preview
          draft={draft}
          check={check}
          grid={grid}
          front={front}
          payload={payload}
          onDraft={onDraft}
        />
      )}
    </div>
  );
}

/** How many rows, how many seats, which letters, and what goes in front of every label. */
function SizeFields({
  draft,
  check,
  tried,
  onDraft,
  sharesLetters,
}: {
  draft: SeatDraft;
  check: DraftCheck;
  tried: boolean;
  onDraft: (next: SeatDraft) => void;
  sharesLetters: boolean;
}) {
  const id = useId();
  const { grid, problems } = check;
  const rowsWrong = tried && problems.rows !== undefined;
  const perRowWrong = tried && problems.perRow !== undefined;
  return (
    <FieldGroup className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <Field data-invalid={rowsWrong}>
        <FieldLabel htmlFor={`${id}-rows`}>Rows</FieldLabel>
        <Input
          id={`${id}-rows`}
          value={draft.rows}
          inputMode="numeric"
          autoComplete="off"
          aria-invalid={rowsWrong}
          onChange={(event) => {
            onDraft({ ...draft, rows: event.target.value });
          }}
        />
        {rowsWrong ? (
          <FieldError>{problems.rows}</FieldError>
        ) : (
          <FieldDescription>
            {grid === null ? "Lettered from A, front to back." : rowSpan(grid.rows)}
          </FieldDescription>
        )}
      </Field>
      <Field data-invalid={perRowWrong}>
        <FieldLabel htmlFor={`${id}-per-row`}>Seats per row</FieldLabel>
        <Input
          id={`${id}-per-row`}
          value={draft.perRow}
          inputMode="numeric"
          autoComplete="off"
          aria-invalid={perRowWrong}
          onChange={(event) => {
            onDraft({ ...draft, perRow: event.target.value });
          }}
        />
        {perRowWrong ? (
          <FieldError>{problems.perRow}</FieldError>
        ) : (
          <FieldDescription>The longest row. Shorten others below.</FieldDescription>
        )}
      </Field>
      <Field orientation="horizontal" className="self-start sm:pt-7">
        <Switch
          id={`${id}-skip`}
          checked={draft.skipIO}
          onCheckedChange={(checked) => {
            onDraft({ ...draft, skipIO: checked });
          }}
        />
        <FieldContent>
          <FieldLabel htmlFor={`${id}-skip`}>Skip I and O</FieldLabel>
          <FieldDescription>They read as 1 and 0 on a seat back.</FieldDescription>
        </FieldContent>
      </Field>
      <Field>
        <FieldLabel htmlFor={`${id}-prefix`}>Label prefix</FieldLabel>
        <Input
          id={`${id}-prefix`}
          value={draft.prefix}
          maxLength={8}
          placeholder="S2-"
          autoComplete="off"
          onChange={(event) => {
            onDraft({ ...draft, prefix: event.target.value });
          }}
        />
        <FieldDescription>{prefixHint(draft, grid, sharesLetters)}</FieldDescription>
      </Field>
    </FieldGroup>
  );
}

function prefixHint(draft: SeatDraft, grid: GridShape | null, sharesLetters: boolean): string {
  if (sharesLetters && draft.prefix.trim() === "") {
    return "Another screen here already starts at row A. A prefix keeps every label unique.";
  }
  const range = grid === null ? null : labelRange(grid);
  return range === null
    ? "Optional. Put in front of every label."
    : `Labels run ${range.first} to ${range.last}.`;
}

/** Aisles as toggles: one per gap between two positions, the same in every row. */
function AisleField({
  draft,
  perRow,
  onDraft,
}: {
  draft: SeatDraft;
  perRow: number;
  onDraft: (next: SeatDraft) => void;
}) {
  return (
    <FieldSet>
      <FieldLegend variant="label">Aisles</FieldLegend>
      <FieldDescription>
        Press a number to run an aisle after that seat, in every row. Up to {GRID_MAX_AISLES}.
      </FieldDescription>
      <ToggleGroup
        multiple
        variant="outline"
        spacing={1}
        className="flex-wrap"
        aria-label="Aisle after seat"
        value={draft.aisles.filter((after) => after < perRow).map(String)}
        onValueChange={(next) => {
          const aisles = next.map(Number).filter((after) => Number.isInteger(after));
          if (aisles.length > GRID_MAX_AISLES) {
            toast.warning(`At most ${String(GRID_MAX_AISLES)} aisles`);
            return;
          }
          onDraft({ ...draft, aisles });
        }}
      >
        {Array.from({ length: perRow - 1 }, (_, index) => index + 1).map((after) => (
          <ToggleGroupItem
            key={after}
            value={String(after)}
            size="lg"
            className="min-w-11 tabular-nums"
            aria-label={`Aisle after seat ${String(after)}`}
          >
            {after}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </FieldSet>
  );
}

/** The screen as it will be built, editable by tapping: remove a seat, put it back. */
function Preview({
  draft,
  check,
  grid,
  front,
  payload,
  onDraft,
}: {
  draft: SeatDraft;
  check: DraftCheck;
  grid: GridShape;
  front: string;
  payload: unknown;
  onDraft: (next: SeatDraft) => void;
}) {
  const removed = grid.gaps.length;

  const toggleGap = (key: string) => {
    const [row, at] = key.split("|");
    const position = Number(at);
    if (row === undefined || !Number.isInteger(position)) return;
    const present = draft.gaps.some((gap) => gap.row === row && gap.position === position);
    if (!present && check.seats <= 1) {
      toast.warning("Leave at least one seat");
      return;
    }
    onDraft({
      ...draft,
      gaps: present
        ? draft.gaps.filter((gap) => !(gap.row === row && gap.position === position))
        : [...draft.gaps, { row, position }],
    });
  };

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle className="tabular-nums">{summaryOf(check.seats, grid)}</CardTitle>
        <CardDescription className="flex items-center gap-1.5">
          <HugeiconsIcon icon={WheelchairIcon} strokeWidth={2} className="size-4 shrink-0" />
          Tap a seat to remove it - a wheelchair space, a short front row. Tap the gap to put it
          back.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <SeatGrid
          rows={previewRows(grid)}
          front={front}
          label="Screen preview"
          onActivate={toggleGap}
          footer={
            <div className="flex flex-wrap items-center justify-between gap-3">
              <PreviewLegend />
              {removed === 0 ? null : (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    onDraft({ ...draft, gaps: [] });
                  }}
                >
                  <HugeiconsIcon icon={Undo02Icon} strokeWidth={2} data-icon="inline-start" />
                  Put every seat back
                </Button>
              )}
            </div>
          }
        />
        {check.problems.gaps === undefined ? null : <FieldError>{check.problems.gaps}</FieldError>}
        <PlanHint payload={payload} />
      </CardContent>
    </Card>
  );
}

/** "140 seats in 10 rows · 2 aisles · 3 removed". */
function summaryOf(seats: number, grid: GridShape): string {
  const plural = (count: number, noun: string) =>
    `${String(count)} ${noun}${count === 1 ? "" : "s"}`;
  return [
    `${plural(seats, "seat")} in ${plural(grid.rows.length, "row")}`,
    ...(grid.aisles.length === 0 ? [] : [plural(grid.aisles.length, "aisle")]),
    ...(grid.gaps.length === 0 ? [] : [`${String(grid.gaps.length)} removed`]),
  ].join(" · ");
}

/** "A to N, no I" - the rows in the words a manager would say them. */
function rowSpan(rows: readonly string[]): string {
  const first = rows.at(0);
  const last = rows.at(-1);
  if (first === undefined || last === undefined) return "";
  return first === last ? `Row ${first}.` : `${first} to ${last}, front to back.`;
}

function PreviewLegend() {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-2 text-muted-foreground text-xs" aria-label="Key">
      <li className="flex items-center gap-1.5">
        <span aria-hidden="true" className={`size-6 rounded-md border ${SEAT_TONE}`} />A seat
      </li>
      <li className="flex items-center gap-1.5">
        <span
          aria-hidden="true"
          className={`flex size-6 items-center justify-center rounded-md border text-[0.6rem] ${GAP_TONE}`}
        >
          ✕
        </span>
        Removed - no seat here
      </li>
      <li className="flex items-center gap-1.5">
        <span aria-hidden="true" className="flex h-6 items-center gap-2">
          <span className="size-2.5 rounded-sm border border-border bg-card" />
          <span className="size-2.5 rounded-sm border border-border bg-card" />
        </span>
        An aisle
      </li>
    </ul>
  );
}
