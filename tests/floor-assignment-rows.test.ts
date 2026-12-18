/**
 * SOT: floor-assignment-rows-assertions, parameter-batch-dedupe-assertions
 * WHAT   Plain assertions for the rows a parameter assignment writes. Run with
 *        `pnpm tsx tests/floor-assignment-rows.test.ts` - no runner, no config, no database.
 * WHY    A bulk assignment used to be one upsert per value per place, so a failure part way
 *        left some tables with the new values and some without. It is one statement now, and
 *        Postgres refuses a single upsert that names the same (place, definition) pair twice -
 *        so whether a duplicated id in a request still works, and which value survives, is
 *        decided entirely by the dedupe asserted here.
 * WHERE  services/floor/src/parameter-rows.ts, services/floor/src/floor.service.ts
 */
import assert from "node:assert/strict";

import { assignmentRows } from "../services/floor/src/parameter-rows";

const pairs = (rows: ReturnType<typeof assignmentRows>) =>
  rows.map((row) => `${row.placeId}:${row.definitionId}=${JSON.stringify(row.value)}`).sort();

/* ── Every place gets every value, once ──────────────────────────────────── */

{
  const rows = assignmentRows({
    organizationId: "org_1",
    placeIds: ["p1", "p2"],
    entries: [
      { definitionId: "window", value: true },
      { definitionId: "zone", value: "quiet" },
    ],
  });
  assert.deepEqual(pairs(rows), [
    "p1:window=true",
    'p1:zone="quiet"',
    "p2:window=true",
    'p2:zone="quiet"',
  ]);
  assert.ok(rows.every((row) => row.organizationId === "org_1"));
  assert.equal(new Set(rows.map((row) => row.id)).size, rows.length, "every row has its own id");
}

/* ── A definition named twice: the last value wins, as the old loop's last write did ── */

{
  const rows = assignmentRows({
    organizationId: "org_1",
    placeIds: ["p1"],
    entries: [
      { definitionId: "seats", value: 2 },
      { definitionId: "zone", value: "quiet" },
      { definitionId: "seats", value: 4 },
    ],
  });
  assert.deepEqual(pairs(rows), ["p1:seats=4", 'p1:zone="quiet"']);
}

/* ── A place named twice is written once, or the upsert would refuse the batch ── */

{
  const rows = assignmentRows({
    organizationId: "org_1",
    placeIds: ["p1", "p2", "p1"],
    entries: [{ definitionId: "tags", value: ["booth", "vip"] }],
  });
  assert.deepEqual(pairs(rows), ['p1:tags=["booth","vip"]', 'p2:tags=["booth","vip"]']);
  const keys = rows.map((row) => `${row.placeId}:${row.definitionId}`);
  assert.equal(new Set(keys).size, keys.length, "no conflict key appears twice");
}

/* ── Nothing to write is nothing, not an empty statement ─────────────────── */

assert.deepEqual(assignmentRows({ organizationId: "org_1", placeIds: [], entries: [] }), []);
assert.deepEqual(
  assignmentRows({
    organizationId: "org_1",
    placeIds: [],
    entries: [{ definitionId: "zone", value: "x" }],
  }),
  [],
);
assert.deepEqual(assignmentRows({ organizationId: "org_1", placeIds: ["p1"], entries: [] }), []);

console.log("floor assignment rows: ok");
