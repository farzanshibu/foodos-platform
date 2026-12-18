/**
 * SOT: crm-guest-scope-assertions, guest-identify-assertions, favourite-owner-assertions
 * WHAT   Plain assertions for what a guest may learn and change through the crm service.
 *        Run with `tsx --conditions=react-server tests/crm-guest-scope.test.ts` - no NATS,
 *        no database.
 * WHY    A guest is a QR session holding an unverified phone number. Each rule here closes a
 *        way that number could be used on somebody else: reading their profile back from
 *        checkout, renaming them, pointing their email elsewhere, reading their points, or
 *        deleting a favourite that is not yours. None of those fail loudly when they regress -
 *        they just quietly work for the wrong person.
 * WHERE  services/crm/src/crm-rules.ts, services/crm/src/crm.handlers.ts,
 *        services/crm/src/marketing.handlers.ts
 */
import assert from "node:assert/strict";

import { customerContract } from "../packages/contracts/src/index";
import {
  favoriteOwner,
  guestCustomerView,
  identifyWrite,
  mayReadLoyaltyAccount,
} from "../services/crm/src/crm-rules";
import type { CustomerRow } from "../services/crm/src/schema";

type Check = { name: string; run: () => void };

const guest = { role: "guest", userId: "session_guest" } as const;
const waiter = { role: "member", userId: "user_waiter" } as const;

/** A diner the restaurant has known for a year, with a history worth protecting. */
const stranger: CustomerRow = {
  id: "cus_stranger",
  organizationId: "org_1",
  name: "Meera Iyer",
  phone: "+919800000001",
  email: "meera@example.com",
  totalOrders: 42,
  totalSpendPaise: 6_400_000,
  lastVisitAt: new Date("2026-12-01T19:00:00Z"),
  favouriteItems: [{ itemId: "item_dosa", name: "Masala dosa", count: 30 }],
  reviewCount: 7,
  notes: "Allergic to peanuts. Prefers the window table.",
  createdAt: new Date("2025-11-02T12:00:00Z"),
  updatedAt: new Date("2026-12-01T19:00:00Z"),
};

/** What somebody else types at checkout: the stranger's phone, their own name and email. */
const claim = { name: "Not Meera", phone: "+919800000001", email: "someone@else.test" };

const checks: Check[] = [
  /* ── naming yourself at checkout ──────────────────────────────────────── */
  {
    name: "a guest typing a stranger's phone gets back only what they sent, plus the id",
    run: () => {
      const now = new Date("2026-12-18T10:00:00Z");
      const view = guestCustomerView(stranger, claim, now);
      assert.equal(view.id, stranger.id);
      assert.equal(view.name, claim.name);
      assert.equal(view.phone, claim.phone);
      assert.equal(view.email, claim.email);
      const leaked = JSON.stringify(view);
      for (const secret of ["Meera Iyer", "meera@example.com", "peanuts", "Masala dosa"]) {
        assert.ok(!leaked.includes(secret), `the reply leaked "${secret}"`);
      }
    },
  },
  {
    name: "the guest reply cannot tell a known phone from a new one",
    run: () => {
      const now = new Date("2026-12-18T10:00:00Z");
      const known = guestCustomerView(stranger, claim, now);
      const fresh = guestCustomerView({ id: stranger.id }, claim, now);
      assert.deepEqual(known, fresh);
      assert.equal(known.totalOrders, 0);
      assert.equal(known.totalSpendPaise, 0);
      assert.equal(known.loyaltyPoints, 0);
      assert.equal(known.segment, "new");
      assert.equal(known.lastVisitAt, null);
      assert.equal(known.notes, null);
      assert.equal(known.createdAt.getTime(), now.getTime(), "not the row's own first-seen date");
    },
  },
  {
    name: "the guest reply still satisfies the contract the gateway validates it against",
    run: () => {
      const view = guestCustomerView(stranger, { name: "Asha" }, new Date());
      assert.ok(customerContract.create.output.safeParse(view).success);
      assert.equal(view.phone, null);
      assert.equal(view.email, null);
    },
  },
  {
    name: "a guest matching a stranger's phone rewrites nothing about them",
    run: () => {
      assert.deepEqual(identifyWrite(guest, stranger, claim), { kind: "none" });
    },
  },
  {
    name: "a guest with a phone nobody holds yet is created from what they sent",
    run: () => {
      assert.deepEqual(identifyWrite(guest, null, claim), { kind: "create" });
    },
  },
  {
    name: "staff still correct the name and email of the diner in front of them",
    run: () => {
      assert.deepEqual(identifyWrite(waiter, stranger, claim), {
        kind: "update",
        patch: { name: claim.name, email: claim.email },
      });
      assert.deepEqual(identifyWrite(waiter, stranger, { name: "Meera I." }), {
        kind: "update",
        patch: { name: "Meera I." },
      });
    },
  },

  /* ── favourites ───────────────────────────────────────────────────────── */
  {
    name: "a guest's favourites are their own session's, so a delete reaches only those",
    run: () => {
      assert.equal(favoriteOwner(guest), guest.userId);
      assert.notEqual(favoriteOwner(guest), favoriteOwner({ role: "guest", userId: "other" }));
    },
  },
  {
    name: "staff are not narrowed to an owner",
    run: () => {
      assert.equal(favoriteOwner(waiter), null);
      assert.equal(favoriteOwner({ role: "owner", userId: "user_owner" }), null);
    },
  },

  /* ── loyalty ──────────────────────────────────────────────────────────── */
  {
    name: "a guest may read the programme but not a diner's account",
    run: () => {
      assert.equal(mayReadLoyaltyAccount(guest, undefined), true);
      assert.equal(mayReadLoyaltyAccount(guest, stranger.id), false);
    },
  },
  {
    name: "staff may read any diner's account",
    run: () => {
      assert.equal(mayReadLoyaltyAccount(waiter, stranger.id), true);
      assert.equal(mayReadLoyaltyAccount(waiter, undefined), true);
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
