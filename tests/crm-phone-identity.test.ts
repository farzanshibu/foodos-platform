/**
 * SOT: crm-phone-identity-assertions, customer-merge-assertions, phone-search-assertions
 * WHAT   Plain assertions for one diner per phone number: the key a phone is stored under, how
 *        a staff search reaches it, and which diners the migration merges and what the one
 *        left holds. Run with `tsx --conditions=react-server tests/crm-phone-identity.test.ts` -
 *        no NATS, no database.
 * WHY    Two spellings of one number kept apart are one diner with two point balances; two
 *        numbers merged are two strangers sharing one. Both are silent, and the merge cannot be
 *        undone once the migration has run, so every rule it follows is pinned here.
 *        tests/crm-phone-sql.test.ts holds the SQL to the same `phoneKey`; the migration itself
 *        was proved against these rules on a throwaway Postgres.
 * WHERE  services/crm/src/crm-rules.ts, services/crm/src/customer-merge.ts,
 *        services/crm/drizzle/0004_one_diner_per_phone.sql
 */
import assert from "node:assert/strict";

import { containsPattern, phoneKey, phoneSearch } from "../services/crm/src/crm-rules";
import { type MergeCandidate, planCustomerMerges } from "../services/crm/src/customer-merge";

type Check = { name: string; run: () => void };

const diner = (
  id: string,
  phone: string | null,
  overrides: Partial<Omit<MergeCandidate, "id" | "phone">> = {},
): MergeCandidate => ({
  id,
  organizationId: "org-a",
  phone,
  name: null,
  email: null,
  notes: null,
  totalOrders: 0,
  totalSpendPaise: 0,
  lastVisitAt: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  ...overrides,
});

const at = (iso: string) => new Date(iso);

const checks: Check[] = [
  /* ── the key ──────────────────────────────────────────────────────────── */
  {
    name: "every spelling of one number is one key",
    run: () => {
      for (const spelling of ["9876543210", "09876543210", "919876543210", "+91 98765-43210"]) {
        assert.equal(phoneKey(spelling), "+919876543210", spelling);
      }
    },
  },
  {
    name: "no digit is no phone, so diners who typed a dash do not become one person",
    run: () => {
      for (const blank of [null, undefined, "", " - ", "+", "00"]) {
        assert.equal(phoneKey(blank), null, String(blank));
      }
    },
  },
  {
    name: "a key is its own key, so a stored phone matches a freshly typed one directly",
    run: () => {
      for (const raw of ["9876543210", "+447700900123", "4842345", "0000000000"]) {
        const key = phoneKey(raw);
        assert.equal(phoneKey(key), key, raw);
      }
    },
  },

  /* ── staff search ─────────────────────────────────────────────────────── */
  {
    name: "a typed number searches by its digits and by its whole normalised form",
    run: () => {
      assert.deepEqual(phoneSearch("098765 43210"), {
        digits: "09876543210",
        exact: "+919876543210",
      });
      assert.deepEqual(phoneSearch("98765"), { digits: "98765", exact: "98765" });
      assert.deepEqual(phoneSearch("+91 98765"), { digits: "9198765", exact: "+9198765" });
    },
  },
  {
    name: "a name or an email is not a phone search",
    run: () => {
      assert.equal(phoneSearch("Meera"), null);
      assert.equal(phoneSearch("meera@x.test"), null);
      assert.equal(phoneSearch(" - "), null);
    },
  },
  {
    name: "a search term's own % and _ are matched literally",
    run: () => {
      assert.equal(containsPattern("50%_off"), "%50\\%\\_off%");
      assert.equal(containsPattern("a\\b"), "%a\\\\b%");
    },
  },

  /* ── who merges ───────────────────────────────────────────────────────── */
  {
    name: "diners whose phones normalise alike merge into the oldest",
    run: () => {
      const plan = planCustomerMerges([
        diner("c2", "+919876543210", { createdAt: at("2026-02-01T00:00:00Z") }),
        diner("c1", "9876543210", { createdAt: at("2026-01-01T00:00:00Z") }),
        diner("c3", "09876543210", { createdAt: at("2026-03-01T00:00:00Z") }),
      ]);
      assert.equal(plan.length, 1);
      assert.equal(plan[0]?.keeperId, "c1");
      assert.deepEqual(plan[0]?.mergedIds, ["c2", "c3"]);
      assert.equal(plan[0]?.phone, "+919876543210");
    },
  },
  {
    name: "a tie on age is broken by id, so it has exactly one answer",
    run: () => {
      const plan = planCustomerMerges([diner("b", "9876543210"), diner("a", "+919876543210")]);
      assert.equal(plan[0]?.keeperId, "a");
    },
  },
  {
    name: "the same number in two organisations is two diners, never merged",
    run: () => {
      const plan = planCustomerMerges([
        diner("a1", "9876543210", { organizationId: "org-a" }),
        diner("b1", "+919876543210", { organizationId: "org-b" }),
      ]);
      assert.deepEqual(plan, []);
    },
  },
  {
    name: "diners with no number, or a number nobody shares, are left alone",
    run: () => {
      const plan = planCustomerMerges([
        diner("x", null),
        diner("y", "-"),
        diner("z", "+"),
        diner("solo", "4842345"),
      ]);
      assert.deepEqual(plan, []);
    },
  },

  /* ── what the keeper holds ────────────────────────────────────────────── */
  {
    name: "counts and spend add up and the last visit is the latest",
    run: () => {
      const [merge] = planCustomerMerges([
        diner("c1", "9876543210", {
          totalOrders: 2,
          totalSpendPaise: 100_000,
          lastVisitAt: at("2026-03-01T00:00:00Z"),
        }),
        diner("c2", "+919876543210", {
          createdAt: at("2026-02-01T00:00:00Z"),
          totalOrders: 3,
          totalSpendPaise: 200_000,
          lastVisitAt: at("2026-05-01T00:00:00Z"),
        }),
        diner("c3", "09876543210", { createdAt: at("2026-03-01T00:00:00Z"), lastVisitAt: null }),
      ]);
      assert.equal(merge?.totalOrders, 5);
      assert.equal(merge?.totalSpendPaise, 300_000);
      assert.deepEqual(merge?.lastVisitAt, at("2026-05-01T00:00:00Z"));
    },
  },
  {
    name: "name, email and notes are each the oldest one anybody gave",
    run: () => {
      const [merge] = planCustomerMerges([
        diner("c1", "9876543210", { email: "first@x.test" }),
        diner("c2", "+919876543210", {
          createdAt: at("2026-02-01T00:00:00Z"),
          name: "Meera",
          email: "second@x.test",
          notes: "likes the window",
        }),
        diner("c3", "09876543210", {
          createdAt: at("2026-03-01T00:00:00Z"),
          name: "Meera K",
          notes: "allergic to nuts",
        }),
      ]);
      assert.equal(merge?.name, "Meera", "the keeper had none, so the next oldest");
      assert.equal(merge?.email, "first@x.test", "the keeper's own wins");
      assert.equal(merge?.notes, "likes the window");
    },
  },
  {
    name: "a group with no lasting visits has no last visit",
    run: () => {
      const [merge] = planCustomerMerges([diner("c1", "9876543210"), diner("c2", "9876543210")]);
      assert.equal(merge?.lastVisitAt, null);
    },
  },
];

let failed = 0;
for (const check of checks) {
  try {
    check.run();
    console.log(`PASS  ${check.name}`);
  } catch (error) {
    failed += 1;
    console.error(`FAIL  ${check.name}`);
    console.error(error instanceof Error ? error.message : error);
  }
}
console.log(`\n${checks.length - failed}/${checks.length} passed`);
if (failed > 0) process.exit(1);
