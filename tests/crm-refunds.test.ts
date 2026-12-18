/**
 * SOT: crm-refund-assertions, partial-refund-assertions, refund-idempotency-assertions
 * WHAT   Plain assertions for what a refund takes back from a diner: a part refund its share
 *        of the points and spend, a full one everything left, and a redelivered or late event
 *        nothing. Run with `tsx --conditions=react-server tests/crm-refunds.test.ts` - no NATS,
 *        no database.
 * WHY    The crm hears about a refund at least once, sometimes twice, and two refunds on one
 *        order can be read in either order. Points taken back twice are points stolen from a
 *        diner; points never taken back are a refund that paid twice. Both are silent, so the
 *        rule that decides each step is pinned here. The row lock that makes concurrent steps
 *        safe is Postgres's, and was proved against a real one; what is pinned here is every
 *        number that lock protects.
 * HOW    `apply` plays a step onto a visit the way visitService.takeBackRefunds and reverse
 *        write it, so a sequence of events can be replayed and the end state asserted.
 * WHERE  services/crm/src/visit-rules.ts, services/crm/src/crm.service.ts,
 *        services/crm/src/order-consumer.ts
 */
import assert from "node:assert/strict";

import {
  type CountedVisit,
  fullReversal,
  type RefundStep,
  refundedOf,
  refundStep,
} from "../services/crm/src/visit-rules";

type Check = { name: string; run: () => void };

/** A visit as `record` writes it: 450 points on ₹1,000 of spend, nothing taken back yet. */
const counted = (earnedPoints = 450, spendPaise = 100_000): CountedVisit => ({
  earnedPoints,
  spendPaise,
  refundedPaise: 0,
  reversedPoints: 0,
  reversedSpendPaise: 0,
  reversedAt: null,
});

type Ledger = { visit: CountedVisit; pointsBack: number; spendBack: number; visitEnded: boolean };

/** What the service writes for one step - the same arithmetic, without the database. */
function apply(ledger: Ledger, step: RefundStep): Ledger {
  switch (step.kind) {
    case "none":
      return ledger;
    case "full": {
      const owed = fullReversal(ledger.visit);
      return {
        visit: {
          ...ledger.visit,
          reversedAt: new Date(0),
          reversedPoints: ledger.visit.earnedPoints,
          reversedSpendPaise: ledger.visit.spendPaise,
        },
        pointsBack: ledger.pointsBack + owed.points,
        spendBack: ledger.spendBack + owed.spendPaise,
        visitEnded: true,
      };
    }
    case "partial":
      return {
        visit: {
          ...ledger.visit,
          refundedPaise: step.refundedPaise,
          reversedPoints: ledger.visit.reversedPoints + step.points,
          reversedSpendPaise: ledger.visit.reversedSpendPaise + step.spendPaise,
        },
        pointsBack: ledger.pointsBack + step.points,
        spendBack: ledger.spendBack + step.spendPaise,
        visitEnded: false,
      };
  }
}

/** Replay refunded totals, as the events would read them, against one order's visit. */
function replay(visit: CountedVisit, chargedPaise: number, totals: readonly number[]): Ledger {
  return totals.reduce<Ledger>(
    (ledger, refundedPaise) =>
      apply(ledger, refundStep(ledger.visit, { refundedPaise, chargedPaise })),
    { visit, pointsBack: 0, spendBack: 0, visitEnded: false },
  );
}

const checks: Check[] = [
  /* ── a part refund ────────────────────────────────────────────────────── */
  {
    name: "a part refund takes back the refunded share of points and spend, and keeps the visit",
    run: () => {
      const step = refundStep(counted(), { refundedPaise: 25_000, chargedPaise: 100_000 });
      assert.deepEqual(step, {
        kind: "partial",
        refundedPaise: 25_000,
        points: 112,
        spendPaise: 25_000,
      });
    },
  },
  {
    name: "the share is of the bill, so a tip refunded with it is refunded in proportion too",
    run: () => {
      /** ₹1,100 charged of which ₹100 tip: spend 1,000. A ₹550 refund is half of everything. */
      const step = refundStep(counted(400, 100_000), {
        refundedPaise: 55_000,
        chargedPaise: 110_000,
      });
      assert.equal(step.kind, "partial");
      if (step.kind !== "partial") return;
      assert.equal(step.points, 200);
      assert.equal(step.spendPaise, 50_000);
    },
  },
  {
    name: "what is taken back is rounded down, so a one-paisa refund costs nobody a point",
    run: () => {
      assert.deepEqual(refundStep(counted(), { refundedPaise: 1, chargedPaise: 100_000 }), {
        kind: "partial",
        refundedPaise: 1,
        points: 0,
        spendPaise: 1,
      });
    },
  },

  /* ── idempotency ──────────────────────────────────────────────────────── */
  {
    name: "the same refund delivered twice takes back once",
    run: () => {
      const once = replay(counted(), 100_000, [25_000]);
      const twice = replay(counted(), 100_000, [25_000, 25_000, 25_000]);
      assert.deepEqual(twice, once);
      assert.equal(
        refundStep(once.visit, { refundedPaise: 25_000, chargedPaise: 100_000 }).kind,
        "none",
      );
    },
  },
  {
    name: "an older refunded total read after a newer one takes nothing more",
    run: () => {
      const inOrder = replay(counted(), 100_000, [10_000, 40_000]);
      const late = replay(counted(), 100_000, [40_000, 10_000]);
      assert.deepEqual(late, inOrder);
      assert.equal(late.pointsBack, 180);
    },
  },
  {
    name: "several part refunds never drift from one refund of their sum",
    run: () => {
      const visit = counted(7, 3_333);
      const steps = replay(visit, 3_333, [1_000, 1_111, 2_222, 3_000]);
      const single = replay(visit, 3_333, [3_000]);
      assert.equal(steps.pointsBack, single.pointsBack, "floor(7 x 3000 / 3333) either way");
      assert.equal(steps.spendBack, single.spendBack);
      assert.equal(steps.pointsBack, 6);
    },
  },

  /* ── a full refund ────────────────────────────────────────────────────── */
  {
    name: "refunding the whole bill reverses the visit and every point, exactly once",
    run: () => {
      const ledger = replay(counted(), 100_000, [100_000, 100_000]);
      assert.equal(ledger.visitEnded, true);
      assert.equal(ledger.pointsBack, 450);
      assert.equal(ledger.spendBack, 100_000);
    },
  },
  {
    name: "a full refund after part refunds takes back only what is left",
    run: () => {
      const ledger = replay(counted(), 100_000, [25_000, 60_000, 100_000]);
      assert.equal(ledger.visitEnded, true);
      assert.equal(ledger.pointsBack, 450, "never more than the visit earned");
      assert.equal(ledger.spendBack, 100_000);
    },
  },
  {
    name: "part refunds that add up to the bill end the visit like one full refund",
    run: () => {
      const ledger = replay(counted(), 100_000, [50_000, 100_000]);
      assert.equal(ledger.visitEnded, true);
      assert.equal(ledger.pointsBack, 450);
    },
  },
  {
    name: "a cancellation after a part refund takes the rest, and a refund after it nothing",
    run: () => {
      const part = replay(counted(), 100_000, [25_000]);
      const cancelled = apply(part, { kind: "full" });
      assert.equal(cancelled.pointsBack, 450);
      assert.deepEqual(fullReversal(cancelled.visit), { points: 0, spendPaise: 0 });
      assert.equal(
        refundStep(cancelled.visit, { refundedPaise: 50_000, chargedPaise: 100_000 }).kind,
        "none",
        "a reversed visit is never touched again",
      );
    },
  },
  {
    name: "an order that charged nothing is fully refunded by any refund",
    run: () => {
      assert.equal(refundStep(counted(0, 0), { refundedPaise: 1, chargedPaise: 0 }).kind, "full");
    },
  },

  /* ── the figures fed in ───────────────────────────────────────────────── */
  {
    name: "the refunded total is summed across every payment on the order",
    run: () => {
      assert.equal(
        refundedOf([{ refundedPaise: 1_000 }, { refundedPaise: 0 }, { refundedPaise: 250 }]),
        1_250,
      );
      assert.equal(refundedOf([]), 0);
    },
  },
  {
    name: "large bills keep integer precision where a float product would not",
    run: () => {
      /** 9e10 x 9e10 is far past 2^53; the share must still be exact. */
      const step = refundStep(counted(90_000_000_000, 90_000_000_000), {
        refundedPaise: 30_000_000_001,
        chargedPaise: 90_000_000_000,
      });
      assert.equal(step.kind, "partial");
      if (step.kind !== "partial") return;
      assert.equal(step.points, 30_000_000_001);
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
