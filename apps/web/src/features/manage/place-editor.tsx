/**
 * SOT: place-editor, place-status-change, place-grid-coordinate-edit, place-coordinate-rule,
 *      status-swatch, status-legend
 * WHAT   The one thing that edits a place: its state, and where it sits in the grid. Also the
 *        rule that a coordinate is both halves or neither, and the status swatch and key that
 *        the list, the map and this editor all draw a status with.
 * WHY    There is exactly one of these because there are two ways to reach a place - a tile in
 *        the list and a cell in the seat map - and a second editor would be the copy that stops
 *        matching. Both views open the same side sheet with this inside; neither knows what it
 *        contains.
 * HOW    Mount it with `key={place.id}`. The coordinate inputs start from the place they were
 *        given, so remounting is what makes selecting a different seat show that seat's row
 *        rather than the previous one's. `readCoordinate` is exported because the create form
 *        asks the same question of the same two boxes. Statuses are a vertical toggle list
 *        drawn with the same swatch as the map, so the editor and the floor read alike.
 * WHERE  apps/web/src/features/manage/places-manager.tsx, seat-map.tsx
 */
"use client";

import { Button } from "@foodos/ui/button";
import { Field, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@foodos/ui/field";
import { Gate } from "@foodos/ui/gate";
import { Input } from "@foodos/ui/input";
import { cn } from "@foodos/ui/lib/utils";
import { Spinner } from "@foodos/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@foodos/ui/toggle-group";
import { Location01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useId, useState } from "react";

import type { Place, PlaceStatus, PlaceWords } from "@/features/manage/place-words";
import { coordinateHint, STATUSES, toneFor, wordsFor } from "@/features/manage/place-words";

export type Coordinate = { rowLabel: string | null; columnNumber: number | null };

/**
 * Both halves or neither. A row with no number is not a position, it is half of one, and the
 * map would quietly file it under unplaced without ever saying why. `null` means the pair is
 * half-filled, which is what both callers disable their button on.
 */
export function readCoordinate(row: string, number: string): Coordinate | null {
  const rowLabel = row.trim().toUpperCase();
  const digits = number.trim();
  if (rowLabel === "" && digits === "") return { rowLabel: null, columnNumber: null };
  const columnNumber = Number.parseInt(digits, 10);
  if (rowLabel === "" || !Number.isFinite(columnNumber) || columnNumber < 1) return null;
  return { rowLabel, columnNumber };
}

const isStatus = (value: unknown): value is PlaceStatus =>
  STATUSES.some((status) => status === value);

/** The status drawn as the map draws it: fill, border style and mark, never colour alone. */
export function StatusSwatch({ status, className }: { status: PlaceStatus; className?: string }) {
  const tone = toneFor(status);
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-6 shrink-0 items-center justify-center rounded-md border text-[0.6rem]",
        tone.cell,
        className,
      )}
    >
      {tone.mark}
    </span>
  );
}

/**
 * The key. Every status is a fill, a border and a mark, so none of them is only a colour.
 * `gaps` adds the one thing a map shows that a list cannot: an empty column is an aisle or a
 * position with no seat, never a seat drawn in a colour somebody cannot see.
 */
export function StatusLegend({ gaps = false }: { gaps?: boolean }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-2" aria-label="Status key">
      {STATUSES.map((status) => (
        <li key={status} className="flex items-center gap-1.5">
          <StatusSwatch status={status} />
          <span className="text-muted-foreground text-xs">{toneFor(status).word}</span>
        </li>
      ))}
      {gaps ? (
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="flex h-6 shrink-0 items-center gap-2">
            <span className="size-2.5 rounded-sm border border-border bg-card" />
            <span className="size-2.5 rounded-sm border border-border bg-card" />
          </span>
          <span className="text-muted-foreground text-xs">Gap: an aisle, or no seat there</span>
        </li>
      ) : null}
    </ul>
  );
}

export function PlaceEditor({
  place,
  pending,
  onStatus,
  onCoordinates,
}: {
  place: Place;
  pending: boolean;
  onStatus: (id: string, status: PlaceStatus) => void;
  onCoordinates: (id: string, coordinate: Coordinate) => void;
}) {
  return (
    <FieldGroup>
      <Gate resource="place" operation="manage">
        <FieldSet>
          <FieldLegend variant="label">Status</FieldLegend>
          <ToggleGroup
            orientation="vertical"
            variant="outline"
            spacing={1}
            className="w-full"
            deselectable={false}
            disabled={pending}
            value={[place.status]}
            onValueChange={(next) => {
              const chosen = next[0];
              if (isStatus(chosen) && chosen !== place.status) onStatus(place.id, chosen);
            }}
          >
            {STATUSES.map((status) => (
              <ToggleGroupItem
                key={status}
                value={status}
                size="lg"
                className="h-11 justify-start gap-3"
              >
                <StatusSwatch status={status} />
                {toneFor(status).word}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </FieldSet>
      </Gate>

      <Gate resource="place" operation="update">
        <CoordinateForm
          place={place}
          pending={pending}
          words={wordsFor(place.kind)}
          onCoordinates={onCoordinates}
        />
      </Gate>
    </FieldGroup>
  );
}

/**
 * How a place gets onto the grid, and the only way one gets off it: clearing both boxes sends
 * null for each, which is a place that still exists and is still served but is no longer drawn.
 * Deleting it would have been the alternative, and that is not the same thing.
 */
function CoordinateForm({
  place,
  pending,
  words,
  onCoordinates,
}: {
  place: Place;
  pending: boolean;
  words: PlaceWords;
  onCoordinates: (id: string, coordinate: Coordinate) => void;
}) {
  const id = useId();
  const [row, setRow] = useState(place.rowLabel ?? "");
  const [column, setColumn] = useState(
    place.columnNumber === null ? "" : String(place.columnNumber),
  );
  const coordinate = readCoordinate(row, column);
  const invalid = coordinate === null;
  const unchanged =
    coordinate !== null &&
    coordinate.rowLabel === place.rowLabel &&
    coordinate.columnNumber === place.columnNumber;

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (coordinate !== null) onCoordinates(place.id, coordinate);
      }}
    >
      <FieldSet>
        <FieldLegend variant="label">Position</FieldLegend>
        <div className="grid grid-cols-2 gap-3">
          <Field data-invalid={invalid}>
            <FieldLabel htmlFor={`${id}-row`}>{words.row}</FieldLabel>
            <Input
              id={`${id}-row`}
              value={row}
              maxLength={4}
              autoComplete="off"
              aria-invalid={invalid}
              onChange={(event) => {
                setRow(event.target.value);
              }}
            />
          </Field>
          <Field data-invalid={invalid}>
            <FieldLabel htmlFor={`${id}-number`}>{words.number}</FieldLabel>
            <Input
              id={`${id}-number`}
              value={column}
              inputMode="numeric"
              autoComplete="off"
              aria-invalid={invalid}
              onChange={(event) => {
                setColumn(event.target.value);
              }}
            />
          </Field>
        </div>
        {invalid ? <FieldError>{coordinateHint(words)}</FieldError> : null}
        <Button
          type="submit"
          variant="outline"
          className="w-fit"
          disabled={pending || invalid || unchanged}
        >
          {pending ? (
            <Spinner data-icon="inline-start" />
          ) : (
            <HugeiconsIcon icon={Location01Icon} strokeWidth={2} data-icon="inline-start" />
          )}
          Save position
        </Button>
      </FieldSet>
    </form>
  );
}
