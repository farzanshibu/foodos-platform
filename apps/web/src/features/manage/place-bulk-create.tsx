/**
 * SOT: place-bulk-create, seat-grid-generator, row-range
 * WHAT   The form that lays out a whole screen: a range of rows, a count per row, a preview of
 *        exactly what it will make, and one button that makes it.
 * WHY    Two hundred seats created one at a time is not a workflow anybody runs twice, and two
 *        hundred mutations fired from a browser is the same mistake with a loop around it. The
 *        rows are expanded here and sent as a list, so what the operator approved in the
 *        preview is literally the payload - the service does not re-derive it and cannot
 *        disagree.
 * HOW    Re-running the same range is safe: the service inserts on the label's unique index and
 *        reports what was already there, so an operator who is unsure whether the first attempt
 *        landed can simply press it again.
 * HOW    Rendered inside the side sheet places-manager.tsx owns, and loaded on demand
 *        (next/dynamic): it is opened once per venue, so it does not belong in the bundle every
 *        shift loads. The sheet owns the title and the open state; this owns the form. A block
 *        of tables is a plain rectangle; a cinema screen, with aisles and missing seats, is
 *        laid out in the wizard (cinema-wizard.tsx) instead.
 * NOTE   The plan check here is a MIRROR, not the gate. `useResourceDecision` is the same pure
 *        function the gateway calls, asked about the same grid, so the button greys out on the
 *        registry's numbers and the refusal is worded by the registry - but the enforcement is
 *        `dispatch` step 6, and this file could be deleted without opening a hole.
 * WHERE  apps/web/src/features/manage/places-manager.tsx
 */
"use client";

import { GRID_MAX_PLACES, GRID_MAX_ROWS } from "@foodos/contracts";
import { DEFAULT_UNITS, refusalMessage } from "@foodos/registry";
import { Alert, AlertDescription, AlertTitle } from "@foodos/ui/alert";
import { Button } from "@foodos/ui/button";
import { useResourceDecision } from "@foodos/ui/feature-gate";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldSet,
} from "@foodos/ui/field";
import { Input } from "@foodos/ui/input";
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@foodos/ui/item";
import { Spinner } from "@foodos/ui/spinner";
import { Alert02Icon, GridViewIcon, LockIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useId, useState } from "react";

import type { PlaceWords } from "@/features/manage/place-words";

/** The contract's own ceilings, imported rather than copied: one call lays out one block. */
const MAX_PLACES = GRID_MAX_PLACES;
const MAX_ROWS = GRID_MAX_ROWS;

export type GridSpec = {
  rows: readonly string[];
  columns: number;
  labelPrefix: string;
  capacity: number;
};

/** "A" is 1, "Z" is 26, "AA" is 27 - spreadsheet order, which is also cinema row order. */
function indexOfRow(label: string): number | null {
  if (!/^[A-Z]{1,2}$/.test(label)) return null;
  let index = 0;
  for (const letter of label) index = index * 26 + (letter.charCodeAt(0) - 64);
  return index;
}

/** The inverse: 1 is "A", 27 is "AA". Exported for the cinema wizard's row letters. */
export function labelOfRow(index: number): string {
  let remaining = index;
  let label = "";
  while (remaining > 0) {
    const position = (remaining - 1) % 26;
    label = String.fromCharCode(65 + position) + label;
    remaining = Math.floor((remaining - 1) / 26);
  }
  return label;
}

function rowRange(from: string, to: string): readonly string[] {
  const start = indexOfRow(from.trim().toUpperCase());
  const end = indexOfRow(to.trim().toUpperCase());
  if (start === null || end === null || end < start || end - start + 1 > MAX_ROWS) return [];
  return Array.from({ length: end - start + 1 }, (_, offset) => labelOfRow(start + offset));
}

const positive = (value: string): boolean => (Number.parseInt(value, 10) || 0) >= 1;

export function PlaceBulkCreate({
  words,
  pending,
  disabled,
  onCreate,
}: {
  words: PlaceWords;
  pending: boolean;
  disabled: boolean;
  onCreate: (spec: GridSpec) => void;
}) {
  const id = useId();
  const [from, setFrom] = useState("A");
  const [to, setTo] = useState("J");
  const [perRow, setPerRow] = useState("20");
  const [prefix, setPrefix] = useState("");
  const [capacity, setCapacity] = useState(words.key === "seat" ? "1" : "4");

  const rows = rowRange(from, to);
  const columns = Math.max(0, Number.parseInt(perRow, 10) || 0);
  const total = rows.length * columns;
  /**
   * The plan's own arithmetic, asked the same way the gateway will ask it: the same pure
   * function, over the same entitlements, about the same number of places. This is a mirror
   * and not the enforcement - the gate that matters refuses on the server - so what it owes
   * the operator is agreement, which it can only have by asking rather than by re-deriving.
   * The refusal sentence comes back from the registry for the same reason.
   */
  const decision = useResourceDecision("place", Math.max(total, DEFAULT_UNITS));

  const tooMany = total > MAX_PLACES;
  /** Null while the plan fits, and while the size refusal below is already saying enough. */
  const refusal = tooMany || decision.allowed ? null : refusalMessage("place", decision);
  const badRange = rows.length === 0;
  const badCount = columns === 0;
  const badCapacity = !positive(capacity);
  const ready = total > 0 && !tooMany && decision.allowed && !disabled && !badCapacity;
  const row = words.row.toLowerCase();

  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready) return;
        onCreate({
          rows,
          columns,
          labelPrefix: prefix.trim(),
          capacity: Math.max(1, Number.parseInt(capacity, 10) || 1),
        });
      }}
    >
      <FieldGroup>
        <FieldSet>
          <div className="grid grid-cols-2 gap-3">
            <Field data-invalid={badRange}>
              <FieldLabel htmlFor={`${id}-from`}>{words.row} from</FieldLabel>
              <Input
                id={`${id}-from`}
                value={from}
                maxLength={2}
                autoComplete="off"
                aria-invalid={badRange}
                onChange={(event) => {
                  setFrom(event.target.value);
                }}
              />
            </Field>
            <Field data-invalid={badRange}>
              <FieldLabel htmlFor={`${id}-to`}>{words.row} to</FieldLabel>
              <Input
                id={`${id}-to`}
                value={to}
                maxLength={2}
                autoComplete="off"
                aria-invalid={badRange}
                onChange={(event) => {
                  setTo(event.target.value);
                }}
              />
            </Field>
          </div>
          {badRange ? (
            <FieldError>
              Use letters A to ZZ, the first {row} before the last, at most {MAX_ROWS} {row}s.
            </FieldError>
          ) : null}
        </FieldSet>

        <div className="grid grid-cols-2 gap-3">
          <Field data-invalid={badCount}>
            <FieldLabel htmlFor={`${id}-per-row`}>Per {row}</FieldLabel>
            <Input
              id={`${id}-per-row`}
              value={perRow}
              inputMode="numeric"
              autoComplete="off"
              aria-invalid={badCount}
              onChange={(event) => {
                setPerRow(event.target.value);
              }}
            />
            {badCount ? <FieldError>At least one.</FieldError> : null}
          </Field>
          <Field data-invalid={badCapacity}>
            <FieldLabel htmlFor={`${id}-capacity`}>{words.capacity}</FieldLabel>
            <Input
              id={`${id}-capacity`}
              value={capacity}
              inputMode="numeric"
              autoComplete="off"
              aria-invalid={badCapacity}
              onChange={(event) => {
                setCapacity(event.target.value);
              }}
            />
            {badCapacity ? <FieldError>At least one.</FieldError> : null}
          </Field>
        </div>

        <Field>
          <FieldLabel htmlFor={`${id}-prefix`}>Label prefix</FieldLabel>
          <Input
            id={`${id}-prefix`}
            value={prefix}
            maxLength={8}
            placeholder="S3-"
            autoComplete="off"
            onChange={(event) => {
              setPrefix(event.target.value);
            }}
          />
          <FieldDescription>Optional. Put in front of every label, like S3-A1.</FieldDescription>
        </Field>
      </FieldGroup>

      <GridPreview rows={rows} columns={columns} prefix={prefix} words={words} />

      {tooMany ? (
        <Alert variant="destructive">
          <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} />
          <AlertTitle>Too many at once</AlertTitle>
          <AlertDescription>
            That is {total} {words.many.toLowerCase()}, more than the {MAX_PLACES} one call may lay
            out. Do one {words.front.toLowerCase()} at a time.
          </AlertDescription>
        </Alert>
      ) : null}

      {refusal === null ? null : (
        <Alert variant="warning">
          <HugeiconsIcon icon={LockIcon} strokeWidth={2} />
          <AlertTitle>Your plan stops short of this</AlertTitle>
          <AlertDescription>{refusal}</AlertDescription>
        </Alert>
      )}

      <Button type="submit" size="lg" disabled={pending || !ready}>
        {pending ? (
          <Spinner data-icon="inline-start" />
        ) : (
          <HugeiconsIcon icon={GridViewIcon} strokeWidth={2} data-icon="inline-start" />
        )}
        {words.bulkAction}
      </Button>
    </form>
  );
}

/** What the button is about to do, in the labels it will actually write. */
function GridPreview({
  rows,
  columns,
  prefix,
  words,
}: {
  rows: readonly string[];
  columns: number;
  prefix: string;
  words: PlaceWords;
}) {
  const firstRow = rows.at(0);
  const lastRow = rows.at(-1);
  const row = words.row.toLowerCase();
  if (firstRow === undefined || lastRow === undefined || columns === 0) {
    return (
      <Item variant="muted">
        <ItemContent>
          <ItemDescription>
            Give a {row} range like A to J, and how many {words.many.toLowerCase()} each {row}{" "}
            holds.
          </ItemDescription>
        </ItemContent>
      </Item>
    );
  }
  const trimmed = prefix.trim();
  return (
    <Item variant="outline">
      <ItemMedia variant="icon">
        <HugeiconsIcon icon={GridViewIcon} strokeWidth={2} />
      </ItemMedia>
      <ItemContent>
        <ItemTitle>
          {rows.length} {rows.length === 1 ? row : `${row}s`} × {columns} = {rows.length * columns}{" "}
          {words.many.toLowerCase()}
        </ItemTitle>
        <ItemDescription>
          {trimmed}
          {firstRow}1 through {trimmed}
          {lastRow}
          {columns}. Any label that already exists is left exactly as it is.
        </ItemDescription>
      </ItemContent>
    </Item>
  );
}
