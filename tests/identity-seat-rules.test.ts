/**
 * SOT: last-owner-rule-assertions, seat-change-assertions
 * WHAT   Plain assertions for the last-owner rule. Run with
 *        `pnpm tsx tests/identity-seat-rules.test.ts` - no runner, no config, no database.
 * WHY    Three operations can leave an organisation with nobody able to administer it: a role
 *        change, removing somebody, and leaving. They share this one rule, and it reads roles
 *        the way the gate does - so a comma-separated or unrecognised role must count here
 *        exactly as it counts there. The concurrency half (two owners at once) needs a
 *        database and is asserted in tests/service-transactions.test.ts.
 * WHERE  services/identity/src/seat-rules.ts, services/identity/src/identity.service.ts
 */
import assert from "node:assert/strict";

import { keepsAnOwner } from "../services/identity/src/seat-rules";

const seats = (...roles: string[]) => roles.map((role, index) => ({ id: `m${index}`, role }));

/* ── The last owner can be neither demoted nor removed ───────────────────── */

assert.equal(keepsAnOwner(seats("owner", "admin"), "m0", "admin"), false);
assert.equal(keepsAnOwner(seats("owner", "admin"), "m0", null), false);
assert.equal(keepsAnOwner(seats("owner"), "m0", "member"), false, "a lone owner cannot step down");

/* ── With a second owner, either may go ──────────────────────────────────── */

assert.equal(keepsAnOwner(seats("owner", "owner"), "m0", "admin"), true);
assert.equal(keepsAnOwner(seats("owner", "owner"), "m1", null), true);

/* ── Changes that cannot remove an owner are always allowed ──────────────── */

assert.equal(keepsAnOwner(seats("owner", "admin"), "m1", null), true, "removing a non-owner");
assert.equal(keepsAnOwner(seats("owner", "admin"), "m1", "member"), true);
assert.equal(keepsAnOwner(seats("owner"), "m0", "owner"), true, "re-granting owner to an owner");
assert.equal(keepsAnOwner(seats("owner"), "missing", null), true, "no such seat, nothing lost");

/* ── Roles are read the way the gate reads them ──────────────────────────── */

assert.equal(
  keepsAnOwner(seats("admin,owner", "member"), "m0", "admin"),
  false,
  "a comma-separated role holding owner is an owner",
);
assert.equal(
  keepsAnOwner(seats("owner", "superuser"), "m0", "admin"),
  false,
  "an unrecognised role is not an owner, so it cannot stand in for one",
);
assert.equal(
  keepsAnOwner(seats("owner", " owner "), "m0", null),
  true,
  "whitespace around a role does not stop it counting",
);
assert.equal(
  keepsAnOwner(seats("owner", "admin"), "m0", "member,owner"),
  true,
  "a new role that still includes owner keeps the seat an owner",
);

console.log("identity seat rules: ok");
