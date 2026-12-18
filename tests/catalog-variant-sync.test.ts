/**
 * SOT: variant-sync-assertions, variant-identity-assertions
 * WHAT   Plain assertions for how a dish's variant list is matched against what is stored. Run
 *        with `pnpm tsx tests/catalog-variant-sync.test.ts` - no runner, no config, no database.
 * WHY    Saving a dish used to delete and re-insert every variant, and the cascade from combo
 *        choices to variants took each saved size out of every combo that offered it. Whether a
 *        size keeps its row - and so its combo choices - is decided entirely by this plan.
 * WHERE  services/catalog/src/variant-sync.ts, services/catalog/src/menu.service.ts
 */
import assert from "node:assert/strict";

import { planVariantSync } from "../services/catalog/src/variant-sync";

function counter() {
  let next = 0;
  return () => {
    next += 1;
    return `new_${next}`;
  };
}

/* ── An unchanged list keeps every row: nothing inserted, nothing removed ── */

{
  const plan = planVariantSync({
    current: ["s", "l"],
    wanted: ["s", "l"],
    freshId: counter(),
  });
  assert.ok(plan.ok);
  assert.deepEqual(plan.ids, ["s", "l"]);
  assert.deepEqual([...plan.kept].sort(), ["l", "s"]);
  assert.deepEqual(plan.removed, []);
}

/* ── Added sizes get fresh ids, dropped ones are the only removals ────────── */

{
  const plan = planVariantSync({
    current: ["s", "m", "l"],
    wanted: ["l", undefined, "s"],
    freshId: counter(),
  });
  assert.ok(plan.ok);
  assert.deepEqual(plan.ids, ["l", "new_1", "s"], "order follows the list the editor sent");
  assert.deepEqual([...plan.kept].sort(), ["l", "s"]);
  assert.deepEqual(plan.removed, ["m"]);
}

/* ── An id that is not this dish's is a new row, never a chosen primary key ── */

{
  const plan = planVariantSync({
    current: ["s"],
    wanted: ["s", "someone-elses-variant"],
    freshId: counter(),
  });
  assert.ok(plan.ok);
  assert.deepEqual(plan.ids, ["s", "new_1"]);
  assert.equal(plan.kept.has("someone-elses-variant"), false);
}

/* ── A new dish: every variant is inserted, whatever ids the client sent ──── */

{
  const plan = planVariantSync({
    current: [],
    wanted: ["client-made-up", undefined],
    freshId: counter(),
  });
  assert.ok(plan.ok);
  assert.deepEqual(plan.ids, ["new_1", "new_2"]);
  assert.equal(plan.kept.size, 0);
}

/* ── The same stored variant twice is refused, not guessed at ───────────── */

{
  const plan = planVariantSync({ current: ["s", "l"], wanted: ["s", "s"], freshId: counter() });
  assert.deepEqual(plan, { ok: false, repeated: "s" });
}

/* ── An empty list removes every size ────────────────────────────────────── */

{
  const plan = planVariantSync({ current: ["s", "l"], wanted: [], freshId: counter() });
  assert.ok(plan.ok);
  assert.deepEqual(plan.removed, ["s", "l"]);
}

console.log("catalog variant sync: ok");
