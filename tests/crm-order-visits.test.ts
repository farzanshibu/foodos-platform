/**
 * SOT: crm-order-visit-assertions, loyalty-earn-assertions, visit-decision-assertions
 * WHAT   Plain assertions for what a finished order does to its diner: when it counts, what
 *        it adds to their spend, and how many points it earns. Run with
 *        `tsx --conditions=react-server tests/crm-order-visits.test.ts` - no NATS, no database.
 * WHY    Every figure here is read back to a diner across the counter. The earn formula is
 *        also shown to the guest before they order, so the posted number and the promised one
 *        must come from the same function. The decision is what keeps a cancelled order from
 *        ever earning and a refund from keeping its points. The once-only guarantee itself is
 *        a unique key in Postgres (crm_order_visit), which no pure test can stand in for -
 *        what is pinned here is everything that decides what that key protects.
 * WHERE  packages/contracts/src/resources/crm.contract.ts, services/crm/src/visit-rules.ts,
 *        services/crm/src/order-consumer.ts
 */
import assert from "node:assert/strict";

import {
  loyaltyPointsFor,
  ORDER_STATUSES,
  PAYMENT_STATUSES,
} from "../packages/contracts/src/index";
import {
  pointsEarned,
  readTiers,
  spendOf,
  type Tier,
  tierAt,
  visitDecision,
} from "../services/crm/src/visit-rules";

type Check = { name: string; run: () => void };

const tiers: Tier[] = [
  { name: "Gold", minPoints: 500, earnMultiplier: 2 },
  { name: "Bronze", minPoints: 0, earnMultiplier: 1 },
  { name: "Silver", minPoints: 100, earnMultiplier: 1.15 },
];

/** The guest app's estimate, copied as it stands today, so the two can be held together. */
function guestEstimate(subtotalPaise: number, discountPaise: number, pointsPerHundred: number) {
  const spend = Math.max(0, subtotalPaise - discountPaise);
  return Math.floor((spend * pointsPerHundred) / 10_000);
}

const checks: Check[] = [
  /* ── the shared formula ───────────────────────────────────────────────── */
  {
    name: "points are pointsPerHundred per ₹100 of food after discount, rounded down",
    run: () => {
      assert.equal(loyaltyPointsFor(50_000, 5_000, 10), 45, "₹450 at 10 per ₹100");
      assert.equal(loyaltyPointsFor(19_999, 0, 10), 19, "₹199.99 is not yet ₹200");
      assert.equal(loyaltyPointsFor(9_999, 0, 1), 0);
    },
  },
  {
    name: "a discount larger than the food earns zero, never a negative number",
    run: () => {
      assert.equal(loyaltyPointsFor(10_000, 25_000, 50), 0);
    },
  },
  {
    name: "the posted points and the guest's estimate are the same number",
    run: () => {
      for (const [subtotal, discount, rate] of [
        [50_000, 5_000, 10],
        [123_456, 7_890, 7],
        [0, 0, 100],
        [99, 0, 1000],
        [10_000, 20_000, 10],
      ] as const) {
        assert.equal(
          loyaltyPointsFor(subtotal, discount, rate),
          guestEstimate(subtotal, discount, rate),
        );
      }
    },
  },

  /* ── tiers ────────────────────────────────────────────────────────────── */
  {
    name: "a balance sits in the highest tier it clears, whatever order the tiers were saved in",
    run: () => {
      assert.equal(tierAt(tiers, 0)?.name, "Bronze");
      assert.equal(tierAt(tiers, 99)?.name, "Bronze");
      assert.equal(tierAt(tiers, 100)?.name, "Silver");
      assert.equal(tierAt(tiers, 10_000)?.name, "Gold");
      assert.equal(tierAt([], 10_000), null);
    },
  },
  {
    name: "tiers read out of jsonb keep the clean entries and default the multiplier to 1",
    run: () => {
      const read = readTiers([
        { name: "Bronze", minPoints: 0 },
        { name: "Broken" },
        "nonsense",
        { name: "Gold", minPoints: 500, earnMultiplier: 2 },
      ]);
      assert.deepEqual(read, [
        { name: "Bronze", minPoints: 0, earnMultiplier: 1 },
        { name: "Gold", minPoints: 500, earnMultiplier: 2 },
      ]);
      assert.deepEqual(readTiers(null), []);
    },
  },

  /* ── earning ──────────────────────────────────────────────────────────── */
  {
    name: "with no tiers an order earns exactly the shared formula",
    run: () => {
      const earned = pointsEarned({
        subtotalPaise: 50_000,
        discountPaise: 5_000,
        pointsPerHundred: 10,
        tiers: [],
        balanceBefore: 0,
      });
      assert.equal(earned, loyaltyPointsFor(50_000, 5_000, 10));
    },
  },
  {
    name: "the tier multiplier applies, at the tier held BEFORE this order",
    run: () => {
      const order = { subtotalPaise: 100_000, discountPaise: 0, pointsPerHundred: 10, tiers };
      assert.equal(pointsEarned({ ...order, balanceBefore: 0 }), 100, "Bronze x1");
      assert.equal(pointsEarned({ ...order, balanceBefore: 499 }), 115, "Silver x1.15");
      assert.equal(pointsEarned({ ...order, balanceBefore: 500 }), 200, "Gold x2");
    },
  },
  {
    name: "a fractional multiplier does not lose a point to floating point",
    run: () => {
      /** 100 x 1.15 is 114.99999999999999 in floating point; a diner is owed 115. */
      assert.ok(100 * 1.15 < 115);
      const earned = pointsEarned({
        subtotalPaise: 100_000,
        discountPaise: 0,
        pointsPerHundred: 10,
        tiers: [{ name: "Silver", minPoints: 0, earnMultiplier: 1.15 }],
        balanceBefore: 0,
      });
      assert.equal(earned, 115);
    },
  },
  {
    name: "a negative balance (points clawed back) earns at the lowest tier, not none",
    run: () => {
      const earned = pointsEarned({
        subtotalPaise: 10_000,
        discountPaise: 0,
        pointsPerHundred: 10,
        tiers,
        balanceBefore: -40,
      });
      assert.equal(earned, 10);
    },
  },

  /* ── when an order counts ─────────────────────────────────────────────── */
  {
    name: "a completed order is a visit, paid yet or not (pay-at-the-end settles after)",
    run: () => {
      assert.equal(visitDecision({ status: "completed", paymentStatus: "paid" }), "count");
      assert.equal(visitDecision({ status: "completed", paymentStatus: "pending" }), "count");
      assert.equal(
        visitDecision({ status: "completed", paymentStatus: "partially_refunded" }),
        "count",
      );
    },
  },
  {
    name: "a completed order whose payment failed is not a visit",
    run: () => {
      assert.equal(visitDecision({ status: "completed", paymentStatus: "failed" }), "ignore");
    },
  },
  {
    name: "a refund or a cancellation takes the visit back - never counts it",
    run: () => {
      assert.equal(visitDecision({ status: "completed", paymentStatus: "refunded" }), "reverse");
      assert.equal(visitDecision({ status: "refunded", paymentStatus: "refunded" }), "reverse");
      for (const status of [
        "cancelled_by_customer",
        "cancelled_by_restaurant",
        "payment_failed",
      ] as const) {
        assert.equal(visitDecision({ status, paymentStatus: "pending" }), "reverse");
        assert.equal(visitDecision({ status, paymentStatus: "paid" }), "reverse");
      }
    },
  },
  {
    name: "every status on the way to completed is ignored, so nothing counts twice early",
    run: () => {
      for (const status of [
        "created",
        "payment_pending",
        "paid",
        "accepted",
        "preparing",
        "ready",
        "served",
      ] as const) {
        assert.equal(visitDecision({ status, paymentStatus: "paid" }), "ignore", status);
      }
    },
  },
  {
    name: "no status and payment pairing the contract allows is left without a decision",
    run: () => {
      for (const status of ORDER_STATUSES) {
        for (const paymentStatus of PAYMENT_STATUSES) {
          assert.ok(
            ["count", "reverse", "ignore"].includes(visitDecision({ status, paymentStatus })),
          );
          if (visitDecision({ status, paymentStatus }) === "count") {
            assert.equal(status, "completed", "only a completed order is ever counted");
          }
        }
      }
    },
  },

  /* ── spend ────────────────────────────────────────────────────────────── */
  {
    name: "spend is everything paid except the tip, the same line insights draws",
    run: () => {
      assert.equal(spendOf({ totalPaise: 51_750, tipPaise: 4_500 }), 47_250);
      assert.equal(spendOf({ totalPaise: 47_250, tipPaise: 0 }), 47_250);
      assert.equal(spendOf({ totalPaise: 100, tipPaise: 500 }), 0);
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
