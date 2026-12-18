/**
 * SOT: seat-map, seat-grid, place-grid-view, row-occupancy, seat-grid-keyboard, seat-number
 * WHAT   A screen's seating drawn as it is laid out: the screen at the front, rows down, seats
 *        across, every aisle and missing seat a real gap, plus everything that has no
 *        coordinate yet. `SeatGrid` is the drawing alone, shared with the cinema wizard's
 *        preview; `SeatMap` is that drawing fed from stored places.
 * WHY    Two hundred seats as a list is a list nobody can find H14 in, and a row that is
 *        entirely sold is invisible in it. A grid answers both questions without a click: the
 *        shape is the information. Tables get the same view because a table and a seat are the
 *        same record - a banquet hall is laid out in rows too - only the default differs.
 * HOW    A real table, one column per PHYSICAL column, so an aisle or a removed seat is an
 *        empty cell in the right place and a screen reader can say "row H, column 6" without
 *        any ARIA re-describing what the table already is. A screen is at most 400 positions,
 *        so the empty cells cost nothing. The number drawn in a cell is the seat's own number
 *        from its label, not its column, because a seat after a gap is J3 in column 4. Row
 *        letters sit on both sides and stay put while the seats scroll sideways.
 * HOW    Keyboard: the seats are one tab stop (a roving tabindex). Arrows move between seats -
 *        up and down land on the nearest seat of the next row - Home and End go to the ends of
 *        a row, Ctrl+Home and Ctrl+End to the first and last seat. Cells are 44px on a touch
 *        screen and tighter under a mouse, where a 44px target only costs scrolling.
 * HOW    Loaded on demand (next/dynamic) by places-manager.tsx and the wizard. Selecting a cell
 *        only reports its key; whoever owns the sheet or the draft decides what that means.
 *        Cells are the headless UI SDK button: no styled primitive carries a per-status fill,
 *        and the fill is the whole point of a cell.
 * WHERE  apps/web/src/features/manage/places-manager.tsx, cinema-wizard.tsx, place-words.ts
 */
"use client";

import { Badge } from "@foodos/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@foodos/ui/card";
import { cn } from "@foodos/ui/lib/utils";
import { Button as ButtonPrimitive } from "@ui-sdk/react/button";
import { useId, useRef, useState } from "react";

import { StatusLegend } from "@/features/manage/place-editor";
import type { Place, PlaceWords } from "@/features/manage/place-words";
import { toneFor } from "@/features/manage/place-words";

/** One drawable cell. `key` is whatever its owner needs back when it is pressed. */
export type GridCell = {
  readonly key: string;
  readonly rowLabel: string;
  /** Physical column: where it stands, gaps and aisles included. */
  readonly columnNumber: number;
  /** What is printed in the cell - the seat's own number. */
  readonly text: string;
  /** The accessible name, which says everything the fill and mark say. */
  readonly name: string;
  readonly tone: string;
  readonly mark: string;
  /** Present only when the cell is a toggle; absent leaves aria-pressed off entirely. */
  readonly pressed?: boolean;
};

export type GridRow = {
  readonly label: string;
  readonly cells: readonly GridCell[];
  /** Beside the row letter on the left: occupancy, a "Full" badge. */
  readonly aside?: React.ReactNode;
};

/** "A" before "B" before "AA": shorter first, then alphabetical, which is how rows run. */
export const compareRows = (a: string, b: string): number =>
  a.length - b.length || a.localeCompare(b);

/**
 * The number on the seat. Grid labels end in the seat's number ("S2-H14" is 14), and a label
 * typed by hand that does not is shown whole rather than guessed at.
 */
export function seatNumberOf(label: string): string {
  return /(\d+)$/.exec(label)?.[1] ?? label;
}

/** Focus ring and hover shared by every cell; the fill comes from the tone. */
const CELL_CLASS =
  "flex h-11 w-full flex-col items-center justify-center rounded-lg border leading-none outline-none transition-[filter,box-shadow] duration-150 hover:brightness-95 focus-visible:ring-3 focus-visible:ring-ring/50 aria-pressed:ring-2 aria-pressed:ring-ring aria-pressed:ring-offset-1 aria-pressed:ring-offset-background motion-reduce:transition-none pointer-fine:h-9";

type Located = { readonly row: number; readonly index: number };

/** Where an arrow key lands, or null when it would leave the grid. */
function nextCell(rows: readonly GridRow[], from: Located, key: string, jump: boolean) {
  const row = rows[from.row];
  const here = row?.cells[from.index];
  if (row === undefined || here === undefined) return null;
  const nearest = (target: GridRow | undefined) => {
    if (target === undefined || target.cells.length === 0) return null;
    let best = target.cells[0] ?? null;
    for (const cell of target.cells) {
      if (
        best === null ||
        Math.abs(cell.columnNumber - here.columnNumber) <
          Math.abs(best.columnNumber - here.columnNumber)
      ) {
        best = cell;
      }
    }
    return best;
  };
  switch (key) {
    case "ArrowLeft":
      return row.cells[from.index - 1] ?? null;
    case "ArrowRight":
      return row.cells[from.index + 1] ?? null;
    case "ArrowUp":
      return nearest(rows[from.row - 1]);
    case "ArrowDown":
      return nearest(rows[from.row + 1]);
    case "Home":
      return jump ? (rows[0]?.cells[0] ?? null) : (row.cells[0] ?? null);
    case "End":
      return jump ? (rows.at(-1)?.cells.at(-1) ?? null) : (row.cells.at(-1) ?? null);
    default:
      return null;
  }
}

/**
 * The drawing. Rows are drawn in the order given; columns span the lowest to the highest
 * physical column any row uses, so a short row and an aisle are both simply empty space.
 */
export function SeatGrid({
  rows,
  front,
  label,
  onActivate,
  footer,
}: {
  rows: readonly GridRow[];
  /** What the front of the room faces: "Screen", "Entrance". */
  front: string;
  /** Names the grid for assistive technology: "Screen 1 seats". */
  label: string;
  onActivate: (key: string) => void;
  /** The legend, under the grid. */
  footer?: React.ReactNode;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [focusKey, setFocusKey] = useState<string | null>(null);

  const columns = rows.flatMap((row) => row.cells.map((cell) => cell.columnNumber));
  const first = columns.length === 0 ? 1 : Math.min(...columns);
  const last = columns.length === 0 ? 1 : Math.max(...columns);
  const span = last - first + 1;
  /** Every physical column the seating spans, gaps included: one table column each. */
  const physical = Array.from({ length: span }, (_, offset) => first + offset);
  const hintId = useId();
  /** The left header carries occupancy ("12/14", "Full") when any row has it. */
  const lead = rows.some((row) => row.aside !== undefined) ? "4.75rem" : "2.25rem";

  const all = rows.flatMap((row) => row.cells);
  const tabbable =
    all.find((cell) => cell.key === focusKey) ??
    all.find((cell) => cell.pressed === true) ??
    all[0] ??
    null;

  const locate = (key: string): Located | null => {
    for (const [row, entry] of rows.entries()) {
      const index = entry.cells.findIndex((cell) => cell.key === key);
      if (index >= 0) return { row, index };
    }
    return null;
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLTableElement>) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const key = target.getAttribute("data-cell");
    if (key === null) return;
    const from = locate(key);
    if (from === null) return;
    const next = nextCell(rows, from, event.key, event.ctrlKey || event.metaKey);
    if (next === null) return;
    event.preventDefault();
    setFocusKey(next.key);
    const element = container.current?.querySelector<HTMLElement>(
      `[data-cell="${CSS.escape(next.key)}"]`,
    );
    element?.focus();
  };

  return (
    <div className="flex flex-col gap-4">
      <div
        ref={container}
        className="overflow-x-auto pb-1 [--seat-cell:2.75rem] pointer-fine:[--seat-cell:2.25rem]"
      >
        <p id={hintId} className="sr-only">
          {front} at the front. Arrow keys move between seats; gaps are aisles or places with no
          seat.
        </p>
        <table
          aria-label={label}
          aria-describedby={hintId}
          className="w-max table-fixed border-separate border-spacing-1"
          onKeyDown={onKeyDown}
        >
          <colgroup>
            <col style={{ width: lead }} />
            {physical.map((column) => (
              <col key={column} className="w-(--seat-cell)" />
            ))}
            <col className="w-9" />
          </colgroup>
          <thead aria-hidden="true">
            <tr>
              <td />
              <td colSpan={span} className="pb-3">
                <div className="flex flex-col items-center gap-1">
                  <div className="h-1.5 w-full rounded-[100%] bg-primary/60" />
                  <span className="text-muted-foreground text-xs uppercase tracking-[0.3em]">
                    {front}
                  </span>
                </div>
              </td>
              <td />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const byColumn = new Map(row.cells.map((cell) => [cell.columnNumber, cell]));
              return (
                <tr key={row.label}>
                  <th scope="row" className="sticky left-0 z-10 bg-card pr-1 text-left font-normal">
                    <span className="flex items-center gap-1.5">
                      <span className="font-semibold text-foreground text-sm">{row.label}</span>
                      {row.aside}
                    </span>
                  </th>
                  {physical.map((column) => {
                    const cell = byColumn.get(column);
                    return (
                      <td key={column} className="p-0">
                        {cell === undefined ? null : (
                          <ButtonPrimitive
                            data-cell={cell.key}
                            tabIndex={cell.key === tabbable?.key ? 0 : -1}
                            title={cell.name}
                            aria-label={cell.name}
                            {...(cell.pressed === undefined
                              ? {}
                              : { "aria-pressed": cell.pressed })}
                            onFocus={() => {
                              setFocusKey(cell.key);
                            }}
                            onClick={() => {
                              onActivate(cell.key);
                            }}
                            className={cn(CELL_CLASS, cell.tone)}
                          >
                            <span className="font-semibold text-xs tabular-nums">{cell.text}</span>
                            <span aria-hidden="true" className="text-[0.6rem]">
                              {cell.mark}
                            </span>
                          </ButtonPrimitive>
                        )}
                      </td>
                    );
                  })}
                  <td
                    aria-hidden="true"
                    className="sticky right-0 z-10 bg-card pl-1 text-right font-semibold text-muted-foreground text-sm"
                  >
                    {row.label}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {footer}
    </div>
  );
}

/* ── Stored places, drawn ────────────────────────────────────────────────── */

/** A place that has both halves of a coordinate. Narrowed once, here, never re-checked. */
type Placed = Place & { rowLabel: string; columnNumber: number };

const isPlaced = (place: Place): place is Placed =>
  place.rowLabel !== null && place.columnNumber !== null;

function rowsOf(placed: readonly Placed[], selectedId: string | null): readonly GridRow[] {
  const byRow = new Map<string, Placed[]>();
  for (const seat of placed) {
    const seats = byRow.get(seat.rowLabel);
    if (seats === undefined) byRow.set(seat.rowLabel, [seat]);
    else seats.push(seat);
  }
  return [...byRow.entries()]
    .sort(([a], [b]) => compareRows(a, b))
    .map(([label, seats]) => {
      const sorted = [...seats].sort((a, b) => a.columnNumber - b.columnNumber);
      const taken = sorted.filter((seat) => seat.status === "occupied").length;
      return {
        label,
        aside:
          taken === sorted.length ? (
            <Badge>Full</Badge>
          ) : (
            <span className="text-muted-foreground text-xs tabular-nums">
              {taken}/{sorted.length}
            </span>
          ),
        cells: sorted.map((seat) => {
          const tone = toneFor(seat.status);
          return {
            key: seat.id,
            rowLabel: seat.rowLabel,
            columnNumber: seat.columnNumber,
            text: seatNumberOf(seat.label),
            name: `${seat.label}, ${tone.word}`,
            tone: tone.cell,
            mark: tone.mark,
            pressed: seat.id === selectedId,
          };
        }),
      };
    });
}

export function SeatMap({
  places,
  words,
  label,
  selectedId,
  onSelect,
}: {
  places: readonly Place[];
  words: PlaceWords;
  /** Names the grid: the screen's name, or the kind when there is no screen. */
  label: string;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const placed = places.filter(isPlaced);
  const unplaced = places.filter((place) => !isPlaced(place));
  const rows = rowsOf(placed, selectedId);

  return (
    <div className="flex flex-col gap-4">
      {rows.length === 0 ? null : (
        <Card size="sm">
          <CardContent>
            <SeatGrid
              rows={rows}
              front={words.front}
              label={label}
              onActivate={onSelect}
              footer={<StatusLegend gaps />}
            />
          </CardContent>
        </Card>
      )}

      {unplaced.length === 0 ? null : (
        <Unplaced places={unplaced} words={words} selectedId={selectedId} onSelect={onSelect} />
      )}
    </div>
  );
}

/**
 * Created but not on the map. Shown rather than filtered out, because a seat that exists,
 * carries a QR code and can be ordered from is not something a manager should have to find out
 * about from a report. Selecting one opens the same editor, which is where it gets a row.
 */
function Unplaced({
  places,
  words,
  selectedId,
  onSelect,
}: {
  places: readonly Place[];
  words: PlaceWords;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>
          {words.unplaced} ({places.length})
        </CardTitle>
        <CardDescription>{words.unplacedHint}</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="flex flex-wrap gap-1.5">
          {places.map((place) => {
            const tone = toneFor(place.status);
            return (
              <li key={place.id}>
                <ButtonPrimitive
                  aria-label={`${place.label}, ${tone.word}`}
                  aria-pressed={place.id === selectedId}
                  onClick={() => {
                    onSelect(place.id);
                  }}
                  className={cn(CELL_CLASS, "w-auto flex-row gap-1.5 px-3 text-xs", tone.cell)}
                >
                  <span className="font-semibold">{place.label}</span>
                  <span aria-hidden="true">{tone.mark}</span>
                </ButtonPrimitive>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
