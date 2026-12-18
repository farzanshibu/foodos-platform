/**
 * SOT: staff-place-name, place-noun-on-staff-screens
 * WHAT   How a staff screen names where an order is going: "Seat J12", "Table T12", or "J12".
 * WHY    The kitchen display called every place a table, so a cinema's pass read "Table J12"
 *        for a seat in row J. The order now carries the kind the floor service gave its place
 *        (`placeKind`), and the noun comes from place-words, the one table of words that
 *        changes between a restaurant and a cinema.
 * HOW    No label: null, and the caller says what an order with no place is on its screen. A
 *        label with no kind - an order placed before kinds were recorded - is the label alone:
 *        a missing noun reads fine, a wrong one sends a runner to the wrong place.
 * WHERE  apps/web/src/features/manage/kitchen-display.tsx, orders-console.tsx,
 *        apps/web/src/features/station/seat-runner.tsx, apps/web/src/features/manage/place-words.ts
 */
import { type PlaceKind, wordsFor } from "@/features/manage/place-words";

export function placeName(label: string | null, kind: PlaceKind | null): string | null {
  if (label === null) return null;
  return kind === null ? label : `${wordsFor(kind).labelField} ${label}`;
}
