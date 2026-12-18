/**
 * SOT: order-rules-assertions, tip-assertions, serve-timing-assertions, guest-place-assertions
 * WHAT   Plain assertions for the tip formula, the total it produces, the rule that only a
 *        seat may hold an order for the interval, and which baskets prove a guest is sitting
 *        where their order says. Run with
 *        `tsx --conditions=react-server tests/order-rules.test.ts` - no NATS, no database.
 * WHY    The tip is money a payment provider is asked to charge, computed in two places (the
 *        guest's preview and the service) from one function. A rounding change, a tip on tax,
 *        or a tip left out of the total would each charge somebody the wrong amount without
 *        failing anything loudly. The interval rule is a refusal, and a refusal that quietly
 *        turns into a downgrade is food arriving in the middle of a film.
 * WHERE  packages/contracts/src/resources/orders.contract.ts, services/orders/src/order-rules.ts
 */
import assert from "node:assert/strict";

import {
  orderContract,
  SERVE_TIMINGS,
  ServiceError,
  TIP_PERCENTS,
  tipPaiseFor,
} from "../packages/contracts/src/index";
import {
  basketVouchesFor,
  orderTotals,
  serveTimingFor,
  wrongPlace,
} from "../services/orders/src/order-rules";

type Check = { name: string; run: () => void };

/** ₹500 of food, ₹50 off, ₹22.50 tax: the catalogue's total is ₹472.50. */
const priced = { subtotalPaise: 50_000, discountPaise: 5_000, totalPaise: 47_250 };

function refusal(run: () => unknown): ServiceError {
  try {
    run();
  } catch (error) {
    if (error instanceof ServiceError) return error;
    throw error;
  }
  throw new Error("expected a refusal, got an answer");
}

const checks: Check[] = [
  /* ── the formula ──────────────────────────────────────────────────────── */
  {
    name: "a tip is a percentage of the food after discount, not of the bill",
    run: () => {
      assert.equal(tipPaiseFor(50_000, 5_000, 10), 4_500);
      assert.equal(tipPaiseFor(50_000, 0, 15), 7_500);
      assert.equal(tipPaiseFor(50_000, 5_000, 5), 2_250);
    },
  },
  {
    name: "zero percent is zero paise, whatever the bill",
    run: () => {
      assert.equal(tipPaiseFor(123_457, 999, 0), 0);
      assert.equal(tipPaiseFor(0, 0, 0), 0);
    },
  },
  {
    name: "a tip rounds to the nearest whole paise, half up",
    run: () => {
      assert.equal(tipPaiseFor(333, 0, 5), 17, "16.65 rounds up");
      assert.equal(tipPaiseFor(310, 0, 5), 16, "15.5 rounds up");
      assert.equal(tipPaiseFor(301, 0, 5), 15, "15.05 rounds down");
      for (const percent of TIP_PERCENTS) {
        assert.ok(Number.isInteger(tipPaiseFor(98_765, 4_321, percent)));
      }
    },
  },
  {
    name: "a discount larger than the food tips on nothing rather than going negative",
    run: () => {
      assert.equal(tipPaiseFor(10_000, 12_000, 15), 0);
    },
  },

  /* ── the total ────────────────────────────────────────────────────────── */
  {
    name: "the total is the catalogue's total plus the tip, with no tax on the tip",
    run: () => {
      const { tipPaise, totalPaise } = orderTotals(priced, 10);
      assert.equal(tipPaise, 4_500);
      assert.equal(totalPaise, 47_250 + 4_500);
    },
  },
  {
    name: "an omitted tip changes nothing - the order costs what the catalogue said",
    run: () => {
      assert.deepEqual(orderTotals(priced, undefined), { tipPaise: 0, totalPaise: 47_250 });
      assert.deepEqual(orderTotals(priced, 0), { tipPaise: 0, totalPaise: 47_250 });
    },
  },
  {
    name: "the service and the guest's preview cannot disagree: both are tipPaiseFor",
    run: () => {
      for (const percent of TIP_PERCENTS) {
        assert.equal(
          orderTotals(priced, percent).tipPaise,
          tipPaiseFor(priced.subtotalPaise, priced.discountPaise, percent),
        );
      }
    },
  },
  {
    name: "the contract accepts only the four percentages, never an amount",
    run: () => {
      const base = { branchId: "b1", orderType: "takeaway", lines: [], cartId: "c1" };
      for (const percent of TIP_PERCENTS) {
        assert.ok(orderContract.create.input.safeParse({ ...base, tipPercent: percent }).success);
      }
      for (const percent of [1, 12, 20, 100, -5, 7.5]) {
        assert.equal(
          orderContract.create.input.safeParse({ ...base, tipPercent: percent }).success,
          false,
          `${percent}% should be refused`,
        );
      }
    },
  },

  /* ── serve timing ─────────────────────────────────────────────────────── */
  {
    name: "nothing asked, or asap asked, is asap - at a table, a seat, or nowhere",
    run: () => {
      for (const kind of ["table", "seat", null] as const) {
        assert.equal(serveTimingFor(undefined, kind), "asap");
        assert.equal(serveTimingFor("asap", kind), "asap");
      }
    },
  },
  {
    name: "a seat may hold its order for the interval",
    run: () => {
      assert.equal(serveTimingFor("interval", "seat"), "interval");
    },
  },
  {
    name: "a table asking for the interval is refused, not downgraded to asap",
    run: () => {
      const error = refusal(() => serveTimingFor("interval", "table"));
      assert.equal(error.code, "INVALID_INPUT");
    },
  },
  {
    name: "an order with no place cannot be held for the interval",
    run: () => {
      const error = refusal(() => serveTimingFor("interval", null));
      assert.equal(error.code, "INVALID_INPUT");
    },
  },
  /* ── a guest's place ──────────────────────────────────────────────────── */
  {
    name: "the table's shared basket proves the place it is at, and no other",
    run: () => {
      const shared = { sessionId: null, placeId: "table_5", status: "active" };
      assert.equal(basketVouchesFor(shared, "me", "table_5"), true);
      assert.equal(basketVouchesFor(shared, "me", "table_9"), false);
    },
  },
  {
    name: "a walk-in basket proves a place only once staff have allocated it",
    run: () => {
      const mine = (status: string) => ({ sessionId: "me", placeId: "table_7", status });
      assert.equal(basketVouchesFor(mine("allocated"), "me", "table_7"), true);
      assert.equal(basketVouchesFor(mine("converted"), "me", "table_7"), true);
      assert.equal(basketVouchesFor(mine("active"), "me", "table_7"), false);
      assert.equal(basketVouchesFor(mine("awaiting_place"), "me", "table_7"), false);
    },
  },
  {
    name: "a cleared table's basket proves nothing any more",
    run: () => {
      assert.equal(
        basketVouchesFor(
          { sessionId: null, placeId: "table_5", status: "abandoned" },
          "me",
          "table_5",
        ),
        false,
      );
      assert.equal(
        basketVouchesFor(
          { sessionId: "me", placeId: "table_7", status: "abandoned" },
          "me",
          "table_7",
        ),
        false,
      );
    },
  },
  {
    name: "somebody else's allocated basket proves nothing about me",
    run: () => {
      const theirs = { sessionId: "them", placeId: "table_7", status: "allocated" };
      assert.equal(basketVouchesFor(theirs, "me", "table_7"), false);
    },
  },
  {
    name: "ordering for the wrong place is a permission refusal a diner can act on",
    run: () => {
      const error = wrongPlace();
      assert.equal(error.code, "PERMISSION_DENIED");
      assert.match(error.message, /scan/i);
    },
  },
  {
    name: "every serve timing the contract allows has an answer",
    run: () => {
      for (const timing of SERVE_TIMINGS) {
        assert.ok(SERVE_TIMINGS.includes(serveTimingFor(timing, "seat")));
      }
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
