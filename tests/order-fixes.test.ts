/**
 * SOT: order-fixes-assertions, cash-due-assertions, interval-move-assertions,
 *      ticket-business-day-assertions, place-kind-contract-assertions
 * WHAT   Plain assertions for the rules behind the order fixes: cash below what is due is
 *        refused and cash above it records only what was due, a refund holds its money and an
 *        order is refunded only when every payment is, an interval order cannot be moved off
 *        a seat, a ticket's business day is the branch's own date, and orders and tickets
 *        carry their place's kind. Run with
 *        `tsx --conditions=react-server tests/order-fixes.test.ts` - no NATS, no database.
 * WHY    Each was a silent failure before: one rupee settled a whole bill, a held order moved to
 *        a table and was never sent, two tickets shared a number, and a cinema seat was called
 *        "Table J12" on the pass. The atomic counter and the phone migration need a Postgres and
 *        are proved by tests/orders-sql.test.ts instead.
 * WHERE  services/orders/src/payment-rules.ts, services/orders/src/order-rules.ts,
 *        services/orders/src/ticket-rules.ts, packages/contracts/src/resources/orders.contract.ts
 */
import assert from "node:assert/strict";

import {
  kitchenTicketDto,
  ORDER_STATUSES,
  orderContract,
  orderDto,
  paymentContract,
  ServiceError,
} from "../packages/contracts/src/index";
import {
  assertMoveKeepsTiming,
  serveTimingFor,
  storedPhone,
} from "../services/orders/src/order-rules";
import {
  amountDue,
  cashSettlement,
  orderRefundState,
  paymentStateAfterRefund,
  refundable,
  rupees,
  settlementFor,
} from "../services/orders/src/payment-rules";
import {
  businessDayOf,
  DEFAULT_BRANCH_TIME_ZONE,
  knownTimeZone,
} from "../services/orders/src/ticket-rules";

type Check = { name: string; run: () => void };

function refusal(run: () => unknown): ServiceError {
  try {
    run();
  } catch (error) {
    if (error instanceof ServiceError) return error;
    throw error;
  }
  throw new Error("expected a refusal, got an answer");
}

const accepts = (run: () => unknown) => {
  assert.doesNotThrow(run);
};

const checks: Check[] = [
  /* ── cash ─────────────────────────────────────────────────────────────── */
  {
    name: "what is due is the total less what earlier captured payments cover, never negative",
    run: () => {
      assert.equal(amountDue(100_000, 0), 100_000);
      assert.equal(amountDue(100_000, 30_000), 70_000);
      assert.equal(amountDue(100_000, 100_000), 0);
      assert.equal(amountDue(100_000, 120_000), 0);
    },
  },
  {
    name: "cash below the total is refused, and the refusal says how much is due",
    run: () => {
      const error = refusal(() =>
        cashSettlement({ amountPaise: 100, totalPaise: 200_000, coveredPaise: 0 }),
      );
      assert.equal(error.code, "CONFLICT");
      assert.match(error.message, /₹2000\.00/);
    },
  },
  {
    name: "cash exactly at, or above, what is due is accepted - a cashier hands back change",
    run: () => {
      accepts(() => cashSettlement({ amountPaise: 48_000, totalPaise: 48_000, coveredPaise: 0 }));
      accepts(() => cashSettlement({ amountPaise: 50_000, totalPaise: 48_000, coveredPaise: 0 }));
    },
  },
  {
    name: "part on a card, the rest in cash: only the remainder is due",
    run: () => {
      const split = { totalPaise: 100_000, coveredPaise: 30_000 };
      accepts(() => cashSettlement({ ...split, amountPaise: 70_000 }));
      const error = refusal(() => cashSettlement({ ...split, amountPaise: 69_999 }));
      assert.match(error.message, /₹700\.00/, "the message names the remainder, not the total");
    },
  },
  {
    name: "nothing left to pay is refused, so a second Collect is not a second payment",
    run: () => {
      const error = refusal(() =>
        cashSettlement({ amountPaise: 48_000, totalPaise: 48_000, coveredPaise: 48_000 }),
      );
      assert.equal(error.code, "CONFLICT");
      assert.match(error.message, /nothing is left/i);
    },
  },
  {
    name: "cash above what is due records the due amount; the rest is change, not revenue",
    run: () => {
      assert.deepEqual(
        cashSettlement({ amountPaise: 50_000, totalPaise: 48_000, coveredPaise: 0 }),
        { recordPaise: 48_000, changePaise: 2_000 },
      );
      assert.deepEqual(
        cashSettlement({ amountPaise: 48_000, totalPaise: 48_000, coveredPaise: 0 }),
        { recordPaise: 48_000, changePaise: 0 },
      );
      // The console sends the total; a card already covered ₹300 of ₹1000.
      assert.deepEqual(
        cashSettlement({ amountPaise: 100_000, totalPaise: 100_000, coveredPaise: 30_000 }),
        { recordPaise: 70_000, changePaise: 30_000 },
      );
    },
  },
  {
    name: "what is recorded plus what was covered is never more than the bill",
    run: () => {
      for (const covered of [0, 1, 25_000, 47_999]) {
        for (const extra of [0, 1, 99_999]) {
          const due = amountDue(48_000, covered);
          const { recordPaise, changePaise } = cashSettlement({
            amountPaise: due + extra,
            totalPaise: 48_000,
            coveredPaise: covered,
          });
          assert.equal(recordPaise + covered, 48_000);
          assert.equal(changePaise, extra);
        }
      }
    },
  },

  /* ── refunds ──────────────────────────────────────────────────────────── */
  {
    name: "a payment can give back its amount less what is refunded and what is held",
    run: () => {
      assert.equal(refundable({ amountPaise: 10_000, refundedPaise: 0, heldPaise: 0 }), 10_000);
      assert.equal(refundable({ amountPaise: 10_000, refundedPaise: 3_000, heldPaise: 0 }), 7_000);
      assert.equal(
        refundable({ amountPaise: 10_000, refundedPaise: 3_000, heldPaise: 6_000 }),
        1_000,
        "a refund in flight holds its money",
      );
      assert.equal(refundable({ amountPaise: 10_000, refundedPaise: 8_000, heldPaise: 6_000 }), 0);
    },
  },
  {
    name: "two refunds of 60% each: once the first is held, the second does not fit",
    run: () => {
      const payment = { amountPaise: 10_000, refundedPaise: 0 };
      const first = refundable({ ...payment, heldPaise: 0 });
      assert.ok(6_000 <= first);
      const second = refundable({ ...payment, heldPaise: 6_000 });
      assert.ok(6_000 > second, "the second is refused while the first is held");
    },
  },
  {
    name: "a payment is refunded once nothing is left in it",
    run: () => {
      assert.equal(
        paymentStateAfterRefund({ amountPaise: 10_000, refundedPaise: 10_000 }),
        "refunded",
      );
      assert.equal(
        paymentStateAfterRefund({ amountPaise: 10_000, refundedPaise: 9_999 }),
        "captured",
      );
    },
  },
  {
    name: "card and cash split, card refunded in full: the order is only partly refunded",
    run: () => {
      assert.equal(
        orderRefundState([
          { status: "refunded", amountPaise: 30_000, refundedPaise: 30_000 },
          { status: "captured", amountPaise: 70_000, refundedPaise: 0 },
        ]),
        "partially_refunded",
      );
    },
  },
  {
    name: "the order is refunded once every payment that paid it is refunded in full",
    run: () => {
      assert.equal(
        orderRefundState([
          { status: "refunded", amountPaise: 30_000, refundedPaise: 30_000 },
          { status: "refunded", amountPaise: 70_000, refundedPaise: 70_000 },
        ]),
        "refunded",
      );
      assert.equal(
        orderRefundState([{ status: "refunded", amountPaise: 48_000, refundedPaise: 48_000 }]),
        "refunded",
        "a single payment refunded in full is still the whole order",
      );
    },
  },
  {
    name: "a payment that never captured does not count towards the order",
    run: () => {
      assert.equal(
        orderRefundState([
          { status: "refunded", amountPaise: 48_000, refundedPaise: 48_000 },
          { status: "failed", amountPaise: 48_000, refundedPaise: 0 },
          { status: "pending", amountPaise: 48_000, refundedPaise: 0 },
        ]),
        "refunded",
      );
    },
  },
  {
    name: "nothing given back leaves the order's payment status alone",
    run: () => {
      assert.equal(
        orderRefundState([{ status: "captured", amountPaise: 48_000, refundedPaise: 0 }]),
        null,
      );
      assert.equal(orderRefundState([]), null);
    },
  },
  {
    name: "rupees are written the way the refund message already wrote them",
    run: () => {
      assert.equal(rupees(123_450), "₹1234.50");
      assert.equal(rupees(5), "₹0.05");
    },
  },
  {
    name: "a payment before the kitchen starts makes the order paid",
    run: () => {
      assert.deepEqual(settlementFor("payment_pending", "captured"), {
        status: "paid",
        paymentStatus: "paid",
      });
      assert.deepEqual(settlementFor("created", "captured"), {
        status: "paid",
        paymentStatus: "paid",
      });
    },
  },
  {
    name: "a payment after a declined card makes the order paid, through the retry",
    run: () => {
      assert.deepEqual(settlementFor("payment_failed", "captured"), {
        status: "paid",
        paymentStatus: "paid",
      });
    },
  },
  {
    name: "no captured payment is ever refused, so a webhook never retries against a paid order",
    run: () => {
      for (const from of ORDER_STATUSES) {
        accepts(() => settlementFor(from, "captured"));
        accepts(() => settlementFor(from, "failed"));
      }
    },
  },
  {
    name: "a payment at the end of the meal settles the money and leaves the status alone",
    run: () => {
      for (const from of ["accepted", "preparing", "ready", "served", "completed"] as const) {
        assert.deepEqual(settlementFor(from, "captured"), { paymentStatus: "paid" }, from);
      }
      assert.equal(settlementFor("paid", "captured"), null);
    },
  },
  {
    name: "a declined card fails a waiting order and leaves a served one alone",
    run: () => {
      assert.deepEqual(settlementFor("payment_pending", "failed"), {
        status: "payment_failed",
        paymentStatus: "failed",
      });
      assert.equal(settlementFor("served", "failed"), null);
      assert.equal(settlementFor("payment_failed", "failed"), null);
    },
  },
  {
    name: "the contract refuses a zero or negative cash amount before the service sees it",
    run: () => {
      const cash = (amountPaise: number) =>
        paymentContract.manage.input.safeParse({
          action: "record_cash",
          orderId: "o1",
          amountPaise,
        }).success;
      assert.equal(cash(0), false);
      assert.equal(cash(-500), false);
      assert.equal(cash(1), true, "the due-amount rule is the service's, not the contract's");
    },
  },

  /* ── moving an interval order ─────────────────────────────────────────── */
  {
    name: "an asap order may move anywhere",
    run: () => {
      for (const kind of ["table", "seat", null] as const) {
        accepts(() => assertMoveKeepsTiming("asap", kind));
      }
    },
  },
  {
    name: "an interval order may move to another seat",
    run: () => {
      accepts(() => assertMoveKeepsTiming("interval", "seat"));
    },
  },
  {
    name: "an interval order moved to a table is refused, not quietly made asap",
    run: () => {
      const error = refusal(() => assertMoveKeepsTiming("interval", "table"));
      assert.equal(error.code, "INVALID_INPUT");
      assert.match(error.message, /interval/i);
      assert.match(error.message, /seat/i);
    },
  },
  {
    name: "an interval order moved to no place at all is refused",
    run: () => {
      const error = refusal(() => assertMoveKeepsTiming("interval", null));
      assert.equal(error.code, "INVALID_INPUT");
    },
  },
  {
    name: "the move rule and the placing rule agree on every kind of place",
    run: () => {
      for (const kind of ["table", "seat", null] as const) {
        let placeable = true;
        try {
          serveTimingFor("interval", kind);
        } catch {
          placeable = false;
        }
        let movable = true;
        try {
          assertMoveKeepsTiming("interval", kind);
        } catch {
          movable = false;
        }
        assert.equal(movable, placeable, String(kind));
      }
    },
  },

  /* ── phone ────────────────────────────────────────────────────────────── */
  {
    name: "the contract's phone pattern refuses separators, so the guest app strips them",
    run: () => {
      const phone = (guestPhone: string) =>
        orderContract.update.input.safeParse({ id: "o1", guestPhone }).success;
      assert.equal(phone("98765 43210"), false);
      assert.equal(phone("98765-43210"), false);
      assert.equal(phone("9876543210"), true);
      assert.equal(phone("+919876543210"), true);
    },
  },
  {
    name: "a guest phone is stored normalised, and nothing typed is stored as null",
    run: () => {
      assert.equal(storedPhone("98765 43210"), "+919876543210");
      assert.equal(storedPhone("+91-98765-43210"), "+919876543210");
      assert.equal(storedPhone("09876543210"), "+919876543210");
      assert.equal(storedPhone("+447700900123"), "+447700900123");
      assert.equal(storedPhone(""), null);
      assert.equal(storedPhone(" - "), null);
    },
  },

  /* ── the ticket's business day ────────────────────────────────────────── */
  {
    name: "the business day is the date at the branch, not at the server",
    run: () => {
      // 18:45 UTC is 00:15 the next morning in India.
      const lateEvening = new Date("2026-12-18T18:45:00Z");
      assert.equal(businessDayOf(lateEvening, "Asia/Kolkata"), "2026-12-19");
      assert.equal(businessDayOf(lateEvening, "UTC"), "2026-12-18");
      // 18:15 UTC is 23:45 the same evening in India.
      assert.equal(businessDayOf(new Date("2026-12-18T18:15:00Z"), "Asia/Kolkata"), "2026-12-18");
    },
  },
  {
    name: "an unknown or missing timezone falls back to the platform default, never throws",
    run: () => {
      assert.equal(DEFAULT_BRANCH_TIME_ZONE, "Asia/Kolkata");
      assert.equal(knownTimeZone(null), DEFAULT_BRANCH_TIME_ZONE);
      assert.equal(knownTimeZone(undefined), DEFAULT_BRANCH_TIME_ZONE);
      assert.equal(knownTimeZone(""), DEFAULT_BRANCH_TIME_ZONE);
      assert.equal(knownTimeZone("Mars/Olympus_Mons"), DEFAULT_BRANCH_TIME_ZONE);
      assert.equal(knownTimeZone("Europe/London"), "Europe/London");
      const at = new Date("2026-12-18T18:45:00Z");
      assert.equal(businessDayOf(at, "Mars/Olympus_Mons"), businessDayOf(at, "Asia/Kolkata"));
    },
  },
  {
    name: "the business day is always YYYY-MM-DD, the shape the counter's date column takes",
    run: () => {
      for (const zone of ["Asia/Kolkata", "UTC", "America/Los_Angeles", "Pacific/Kiritimati"]) {
        assert.match(businessDayOf(new Date("2026-01-05T03:00:00Z"), zone), /^\d{4}-\d{2}-\d{2}$/);
      }
    },
  },

  /* ── the place kind on the wire ───────────────────────────────────────── */
  {
    name: "an order and a ticket carry their place's kind, or null for an old order",
    run: () => {
      const kind = orderDto.shape.placeKind;
      assert.ok(kind.safeParse("seat").success);
      assert.ok(kind.safeParse("table").success);
      assert.ok(kind.safeParse(null).success, "orders from before kinds were kept");
      assert.equal(kind.safeParse("booth").success, false);
      assert.ok(kitchenTicketDto.shape.placeKind.safeParse("seat").success);
      assert.ok(kitchenTicketDto.shape.placeKind.safeParse(null).success);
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
