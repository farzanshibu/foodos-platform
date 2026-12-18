/**
 * SOT: orders-sql-assertions, guest-phone-migration-assertions, ticket-counter-assertions,
 *      order-transaction-assertions
 * WHAT   Assertions that need a real Postgres: the guest-phone migration rewrites every stored
 *        number exactly as normalizePhone would, the ticket counter hands out distinct numbers
 *        under concurrency and carries on from deploy day, captured payments are summed the
 *        way the cash rule needs, placing an order from a basket that changed rolls the whole
 *        order back, and two refunds at once cannot both hold the same money - with a split
 *        order counted refunded only once every payment is.
 * WHY    The phone SQL is a second implementation of a TypeScript function, and two
 *        implementations of one rule drift unless something holds them together. The counter's
 *        whole point is what happens when two requests race, which no pure test can show.
 * HOW    Needs an EMPTY throwaway Postgres 16 - it applies the orders migrations from scratch
 *        and refuses to run if ord_order already exists. For example:
 *          docker run --rm -d --name orders-sql -p 55439:5432 -e POSTGRES_PASSWORD=test postgres:16
 *          DATABASE_URL=postgres://postgres:test@localhost:55439/postgres \
 *            tsx --conditions=react-server tests/orders-sql.test.ts
 *          docker rm -f orders-sql
 *        Not part of the root `test` script, which runs without a database.
 * WHERE  services/orders/drizzle/*.sql, services/orders/src/order.service.ts,
 *        packages/contracts/src/phone.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { normalizePhone, ServiceError } from "../packages/contracts/src/index";
import { db } from "../services/orders/src/db";
import {
  cartService,
  inTransaction,
  kitchenService,
  orderService,
  paymentService,
} from "../services/orders/src/order.service";
import { businessDayOf } from "../services/orders/src/ticket-rules";

const pool = db.$client;
const DRIZZLE = join(import.meta.dirname, "..", "services", "orders", "drizzle");
const ORG = "org_sql_test";
const BRANCH = "branch_sql_test";

/** The migrations in journal order, each split into the statements drizzle runs one by one. */
function migrations(): { tag: string; statements: string[] }[] {
  const journal: { entries: { tag: string }[] } = JSON.parse(
    readFileSync(join(DRIZZLE, "meta", "_journal.json"), "utf8"),
  );
  return journal.entries.map(({ tag }) => ({
    tag,
    statements: readFileSync(join(DRIZZLE, `${tag}.sql`), "utf8")
      .split("--> statement-breakpoint")
      .map((statement) => statement.trim())
      .filter((statement) => statement !== ""),
  }));
}

async function apply(statements: readonly string[]) {
  for (const statement of statements) await pool.query(statement);
}

async function insertOrder(id: string, guestPhone: string | null) {
  await pool.query(
    `insert into ord_order (id, organization_id, restaurant_id, branch_id, order_number,
       order_type, subtotal_paise, total_paise, guest_phone)
     values ($1, $2, 'r1', $3, $1, 'dine_in', 0, 0, $4)`,
    [id, ORG, BRANCH, guestPhone],
  );
}

/** Every shape phone.test.ts pins, and the edges of the trim and the digit filter. */
const PHONE_VECTORS = [
  "+919876543210",
  "919876543210",
  "09876543210",
  "9876543210",
  "0091 98765 43210",
  " +91-98765-43210 ",
  "+447700900123",
  "00447700900123",
  "4842345",
  "123456789012345",
  "9123456789",
  "",
  "  -  ",
  "+",
  "00",
  "+00",
  "0919876543210",
  "091234567890",
  "(+91) 98765 43210",
  " +91 98765 43210",
  "﻿+91 98765 43210",
  " +1 555 0100",
  "\t\n+1 555 0100\r",
  "\u0085+1 555 0100",
  "+٩٩ 98765 43210",
  "９８ 98765 43210",
  "abc",
  "91 98765 43210 ext 5",
];

const results: { name: string; ok: boolean; detail?: string }[] = [];

async function check(name: string, run: () => Promise<void>) {
  try {
    await run();
    results.push({ name, ok: true });
  } catch (error) {
    results.push({
      name,
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
    });
  }
}

async function main() {
  const existing = await pool.query("select to_regclass('public.ord_order') as found");
  if (existing.rows[0]?.found !== null) {
    throw new Error("ord_order already exists. Point DATABASE_URL at an empty throwaway database.");
  }

  // Applied in journal order, stopping at the phone migration to put the vectors in first -
  // the rows it rewrites are the ones that existed before it ran.
  const all = migrations();
  const phoneAt = all.findIndex((entry) => entry.tag.endsWith("normalise_guest_phone"));
  const phoneMigration = all[phoneAt];
  const counterMigration = all.find((entry) => entry.tag.endsWith("ticket_counter"));
  if (phoneMigration === undefined || counterMigration === undefined) {
    throw new Error("The phone or counter migration is missing from the journal.");
  }
  await apply(all.slice(0, phoneAt).flatMap((entry) => entry.statements));

  /* ── the guest-phone migration ────────────────────────────────────────── */
  await check(
    "the phone migration writes every vector exactly as normalizePhone does",
    async () => {
      for (const [index, raw] of PHONE_VECTORS.entries()) {
        await insertOrder(`phone_${String(index)}`, raw);
      }
      await insertOrder("phone_null", null);
      await apply(phoneMigration.statements);
      await apply(all.slice(phoneAt + 1).flatMap((entry) => entry.statements));

      const stored = await pool.query<{ id: string; guestPhone: string | null }>(
        "select id, guest_phone as \"guestPhone\" from ord_order where id like 'phone_%'",
      );
      const byId = new Map(stored.rows.map((row) => [row.id, row.guestPhone]));
      for (const [index, raw] of PHONE_VECTORS.entries()) {
        const expected = normalizePhone(raw);
        assert.equal(
          byId.get(`phone_${String(index)}`),
          expected === "" ? null : expected,
          JSON.stringify(raw),
        );
      }
      assert.equal(byId.get("phone_null"), null);
    },
  );

  /**
   * A second run is normalizePhone applied to what the first run wrote - which is the same
   * value for every vector but one. normalizePhone("00") is "+", and normalizePhone("+") is "",
   * so that one shape is not idempotent in the TypeScript either; the SQL follows it exactly.
   * The contract's pattern (7-15 digits) means no request can store "00" - only a legacy row.
   */
  await check("a second run is normalizePhone applied to the first run's output", async () => {
    const before = await pool.query<{ id: string; guestPhone: string | null }>(
      'select id, guest_phone as "guestPhone" from ord_order where guest_phone is not null',
    );
    await apply(phoneMigration.statements);
    const after = await pool.query<{ id: string; guestPhone: string | null }>(
      "select id, guest_phone as \"guestPhone\" from ord_order where id like 'phone_%'",
    );
    const byId = new Map(after.rows.map((row) => [row.id, row.guestPhone]));
    const moved: string[] = [];
    for (const row of before.rows) {
      const again = normalizePhone(row.guestPhone ?? "");
      const expected = again === "" ? null : again;
      assert.equal(byId.get(row.id), expected, JSON.stringify(row.guestPhone));
      if (expected !== row.guestPhone) moved.push(String(row.guestPhone));
    }
    assert.deepEqual(moved, ["+"], 'only the output of "00" moves on a second run');
  });

  /* ── the ticket counter ───────────────────────────────────────────────── */
  await check("forty tickets accepted at once get forty different numbers", async () => {
    const day = "2026-12-25";
    const numbers = await Promise.all(
      Array.from({ length: 40 }, () =>
        kitchenService.nextTicketNumber(db, {
          organizationId: ORG,
          branchId: BRANCH,
          businessDay: day,
        }),
      ),
    );
    assert.deepEqual(
      [...numbers].sort((left, right) => left - right),
      Array.from({ length: 40 }, (_, index) => index + 1),
    );
  });

  await check("each branch and each day counts from one", async () => {
    const next = (branchId: string, businessDay: string) =>
      kitchenService.nextTicketNumber(db, { organizationId: ORG, branchId, businessDay });
    assert.equal(await next(BRANCH, "2026-12-26"), 1);
    assert.equal(await next("another_branch", "2026-12-25"), 1);
    assert.equal(await next(BRANCH, "2026-12-26"), 2);
  });

  await check("a ticket that is rolled back does not burn its number", async () => {
    const args = { organizationId: ORG, branchId: BRANCH, businessDay: "2026-12-27" };
    await assert.rejects(
      inTransaction(async (tx) => {
        await kitchenService.nextTicketNumber(tx, args);
        throw new Error("the ticket insert failed");
      }),
    );
    assert.equal(await kitchenService.nextTicketNumber(db, args), 1);
  });

  await check("deploy day carries on from the tickets already numbered", async () => {
    const branch = "branch_deploy_day";
    await pool.query(
      `insert into ord_order (id, organization_id, restaurant_id, branch_id, order_number,
         order_type, subtotal_paise, total_paise) values ('deploy_order', $1, 'r1', $2, 'D1',
         'dine_in', 0, 0)`,
      [ORG, branch],
    );
    for (const ticketNumber of [1, 2, 2, 3]) {
      await pool.query(
        `insert into ord_kitchen_ticket (id, organization_id, branch_id, order_id, ticket_number)
         values (gen_random_uuid()::text, $1, $2, 'deploy_order', $3)`,
        [ORG, branch, ticketNumber],
      );
    }
    const seed = counterMigration.statements.find((statement) =>
      statement.includes('INSERT INTO "ord_ticket_counter"'),
    );
    if (seed === undefined) throw new Error("The counter migration has no seed statement.");
    await pool.query(seed);
    const today = businessDayOf(new Date(), "Asia/Kolkata");
    assert.equal(
      await kitchenService.nextTicketNumber(db, {
        organizationId: ORG,
        branchId: branch,
        businessDay: today,
      }),
      4,
    );
  });

  /* ── what earlier payments cover ──────────────────────────────────────── */
  await check(
    "captured and since-refunded payments cover the bill; pending ones do not",
    async () => {
      await insertOrder("cash_order", null);
      for (const [status, amount] of [
        ["captured", 30_000],
        ["refunded", 20_000],
        ["pending", 50_000],
        ["failed", 10_000],
      ] as const) {
        await pool.query(
          `insert into ord_payment (id, organization_id, order_id, provider, amount_paise, status)
         values (gen_random_uuid()::text, $1, 'cash_order', 'cash', $2, $3)`,
          [ORG, amount, status],
        );
      }
      assert.equal(
        await paymentService.coveredFor(db, { organizationId: ORG, orderId: "cash_order" }),
        50_000,
      );
      assert.equal(
        await paymentService.coveredFor(db, {
          organizationId: "someone_else",
          orderId: "cash_order",
        }),
        0,
        "another organisation's payments never count",
      );
    },
  );

  /* ── placing an order is one transaction ──────────────────────────────── */
  await check("an order from a basket that changed is rolled back, lines and all", async () => {
    await pool.query(
      `insert into ord_cart (id, organization_id, branch_id, place_id, version)
       values ('cart_changed', $1, $2, 'seat_j12', 3)`,
      [ORG, BRANCH],
    );
    const values = {
      id: "order_rolled_back",
      organizationId: ORG,
      restaurantId: "r1",
      branchId: BRANCH,
      orderType: "dine_in",
      subtotalPaise: 10_000,
      totalPaise: 10_000,
      placeKind: "seat" as const,
    };
    const popcorn = {
      id: "line_rolled_back",
      organizationId: ORG,
      orderId: "order_rolled_back",
      nameSnapshot: "Popcorn",
      quantity: 1,
    };
    const lines = { parents: [popcorn], children: [], modifiers: [] };
    const error = await orderService
      .place({ values, lines, basket: { id: "cart_changed", version: 2 } })
      .then(
        () => null,
        (failure: unknown) => failure,
      );
    assert.ok(error instanceof ServiceError && error.code === "CONFLICT", String(error));
    const left = await pool.query(
      "select (select count(*) from ord_order where id = 'order_rolled_back')::int as orders, (select count(*) from ord_order_item where id = 'line_rolled_back')::int as lines",
    );
    assert.deepEqual(left.rows[0], { orders: 0, lines: 0 });
    const basket = await cartService.byId({ organizationId: ORG, id: "cart_changed" });
    assert.equal(basket?.status, "active", "the basket stays open to be ordered again");

    const placed = await orderService.place({
      values: { ...values, id: "order_placed" },
      lines: { ...lines, parents: [{ ...popcorn, id: "line_placed", orderId: "order_placed" }] },
      basket: { id: "cart_changed", version: 3 },
    });
    assert.equal(placed.placeKind, "seat");
    const spent = await cartService.byId({ organizationId: ORG, id: "cart_changed" });
    assert.equal(spent?.status, "converted");

    const twice = await orderService
      .place({
        values: { ...values, id: "order_twice" },
        lines: { parents: [], children: [], modifiers: [] },
        basket: { id: "cart_changed", version: 4 },
      })
      .then(
        () => null,
        (failure: unknown) => failure,
      );
    assert.ok(twice instanceof ServiceError && /already been ordered/.test(twice.message));
  });

  /* ── refunds: hold, then finish or release ────────────────────────────── */
  await check("two refunds asked at once: one holds the money, the other is refused", async () => {
    await insertOrder("refund_race", null);
    await insertPayment("pay_race", "refund_race", 10_000);
    const asks = await Promise.all(
      [1, 2].map(() =>
        paymentService.reserveRefund({
          organizationId: ORG,
          paymentId: "pay_race",
          amountPaise: 6_000,
          reason: "cold food",
        }),
      ),
    );
    const kinds = asks.map((ask) => ask.kind).sort();
    assert.deepEqual(kinds, ["held", "refused"]);
    const refused = asks.find((ask) => ask.kind === "refused");
    assert.equal(refused?.kind === "refused" ? refused.refundablePaise : -1, 4_000);
  });

  await check("a hold blocks only its own amount, and counts as refunded nowhere", async () => {
    const payment = await paymentService.byId({ organizationId: ORG, id: "pay_race" });
    assert.equal(payment?.refundedPaise, 0, "the payment's refunded figure is untouched");
    assert.equal(payment?.status, "captured");
    const rest = await paymentService.reserveRefund({
      organizationId: ORG,
      paymentId: "pay_race",
      amountPaise: 4_000,
      reason: "the rest",
    });
    assert.equal(rest.kind, "held", "what the hold does not cover can still be refunded");
    if (rest.kind === "held") {
      assert.equal(
        await paymentService.releaseRefund({ organizationId: ORG, refundId: rest.refundId }),
        true,
      );
    }
  });

  await check("a release frees the money; a released hold cannot be finished", async () => {
    const [held] = (
      await pool.query<{ id: string }>(
        "select id from ord_refund where payment_id = 'pay_race' and status = 'pending'",
      )
    ).rows;
    if (held === undefined) throw new Error("no hold to release");
    assert.equal(
      await paymentService.releaseRefund({ organizationId: ORG, refundId: held.id }),
      true,
    );
    assert.equal(
      await paymentService.releaseRefund({ organizationId: ORG, refundId: held.id }),
      false,
    );
    assert.equal(
      await paymentService.finishRefund({
        organizationId: ORG,
        refundId: held.id,
        orderId: "refund_race",
        providerRefundId: null,
      }),
      null,
    );
    const again = await paymentService.reserveRefund({
      organizationId: ORG,
      paymentId: "pay_race",
      amountPaise: 10_000,
      reason: "all of it",
    });
    assert.equal(again.kind, "held");
  });

  await check(
    "card and cash split: refunding the card in full is a part refund of the order",
    async () => {
      await insertOrder("refund_split", null);
      await insertPayment("pay_card", "refund_split", 30_000);
      await insertPayment("pay_cash", "refund_split", 70_000);
      const refundAll = async (paymentId: string, amountPaise: number) => {
        const hold = await paymentService.reserveRefund({
          organizationId: ORG,
          paymentId,
          amountPaise,
          reason: "split",
        });
        if (hold.kind !== "held") throw new Error(`${paymentId} was not held`);
        const done = await paymentService.finishRefund({
          organizationId: ORG,
          refundId: hold.refundId,
          orderId: "refund_split",
          providerRefundId: `rfnd_${paymentId}`,
        });
        const finishedTwice = await paymentService.finishRefund({
          organizationId: ORG,
          refundId: hold.refundId,
          orderId: "refund_split",
          providerRefundId: `rfnd_${paymentId}`,
        });
        assert.equal(finishedTwice, null, "a hold is finished once");
        return done;
      };

      const card = await refundAll("pay_card", 30_000);
      assert.equal(card?.status, "refunded");
      assert.equal(card?.refundedPaise, 30_000);
      let order = await orderService.byId({ organizationId: ORG, id: "refund_split" });
      assert.equal(order?.paymentStatus, "partially_refunded");

      const cash = await refundAll("pay_cash", 70_000);
      assert.equal(cash?.status, "refunded");
      order = await orderService.byId({ organizationId: ORG, id: "refund_split" });
      assert.equal(order?.paymentStatus, "refunded");
      assert.equal(order?.status, "created", "the order's own status is left alone");
    },
  );

  await check("a fully refunded payment refuses another refund", async () => {
    const ask = await paymentService.reserveRefund({
      organizationId: ORG,
      paymentId: "pay_card",
      amountPaise: 1,
      reason: "once more",
    });
    assert.equal(ask.kind, "refused");
  });
}

async function insertPayment(id: string, orderId: string, amountPaise: number) {
  await pool.query(
    `insert into ord_payment (id, organization_id, order_id, provider, amount_paise, status)
     values ($1, $2, $3, 'cash', $4, 'captured')`,
    [id, ORG, orderId, amountPaise],
  );
}

await main()
  .catch((error: unknown) => {
    results.push({
      name: "setup",
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
    });
  })
  .finally(() => pool.end());

for (const result of results) {
  if (result.ok) console.log(`PASS  ${result.name}`);
  else console.error(`FAIL  ${result.name}\n${result.detail ?? ""}`);
}
const failed = results.filter((result) => !result.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
if (failed > 0) process.exit(1);
