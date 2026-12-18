/**
 * SOT: parameter-assignment-rows, assignment-dedupe, parameter-upsert-batch
 * WHAT   The rows one parameter assignment writes: every (place, definition) pair exactly
 *        once, the last value given for a definition winning.
 * WHY    An assignment is ONE upsert statement now, so a bulk edit is all applied or none of
 *        it. Postgres refuses an upsert that names the same conflict key twice in a statement
 *        ("ON CONFLICT DO UPDATE command cannot affect row a second time"), so this dedupe is
 *        what decides whether a batch works at all - and "last value wins" is exactly what
 *        the old statement-per-value loop left behind. Pure, so it is asserted without a
 *        database.
 * WHERE  services/floor/src/floor.service.ts, tests/floor-assignment-rows.test.ts
 */
import type { placeParameterValue } from "./schema";

type Row = typeof placeParameterValue.$inferInsert;

/** One parameter value to hold on a place. The value's type is the column's own. */
export type Assignment = { definitionId: string; value: Row["value"] };

export function assignmentRows(args: {
  organizationId: string;
  placeIds: readonly string[];
  entries: readonly Assignment[];
}): Row[] {
  const latest = new Map<string, Row["value"]>();
  for (const entry of args.entries) latest.set(entry.definitionId, entry.value);
  return [...new Set(args.placeIds)].flatMap((placeId) =>
    [...latest].map(([definitionId, value]) => ({
      id: crypto.randomUUID(),
      organizationId: args.organizationId,
      placeId,
      definitionId,
      value,
    })),
  );
}
