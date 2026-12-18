/**
 * SOT: seat-runner-plan-assertions, front-to-back-assertions
 * WHAT   Plain assertions for the runner's walk on the orders screen's By seat view. Run with
 *        `pnpm tsx tests/seat-runner-plan.test.ts`.
 * WHY    The walk is only useful if it is the order a runner passes the seats in. Each check
 *        is a way that order could quietly break: row "AA" sorted before "B", seat 10 before
 *        seat 2, an interval order mixed into the walk that goes out now, a delivered order
 *        still on the list, or a screen heading that only says "no screen".
 * WHERE  apps/web/src/features/station/seat-plan.ts
 */
import assert from "node:assert/strict";
import {
  planRunner,
  type ScreenInfo,
  type SeatSpot,
} from "../apps/web/src/features/station/seat-plan";
import type { OutputOf } from "../packages/contracts/src/contracts";

type Order = OutputOf<"order", "read">["items"][number];

const at = new Date("2026-12-18T19:00:00Z");

function order(
  id: string,
  placeId: string | null,
  overrides: Partial<Pick<Order, "status" | "serveTiming" | "orderType">> = {},
): Order {
  return {
    id,
    restaurantId: "r1",
    branchId: "b1",
    placeId,
    placeLabel: placeId,
    placeKind: null,
    customerId: null,
    guestName: null,
    guestPhone: null,
    orderNumber: id,
    orderType: overrides.orderType ?? "dine_in",
    source: "qr",
    status: overrides.status ?? "ready",
    paymentStatus: "pending",
    lines: [],
    subtotalPaise: 0,
    discountPaise: 0,
    taxPaise: 0,
    serviceChargePaise: 0,
    packagingPaise: 0,
    tipPaise: 0,
    totalPaise: 0,
    currency: "INR",
    couponCode: null,
    notes: null,
    serveTiming: overrides.serveTiming ?? "asap",
    cancellationReason: null,
    placedAt: at,
    acceptedAt: null,
    readyAt: null,
    completedAt: null,
    createdAt: at,
    updatedAt: at,
  };
}

const seat = (
  label: string,
  rowLabel: string | null,
  columnNumber: number | null,
  sectionId: string | null = "s1",
): SeatSpot => ({
  label,
  sectionId,
  rowLabel,
  columnNumber,
});

const SPOTS = new Map<string, SeatSpot>([
  ["B10", seat("B10", "B", 10)],
  ["B2", seat("B2", "B", 2)],
  ["AA1", seat("AA1", "AA", 1)],
  ["A5", seat("A5", "A", 5)],
  ["X1", seat("X1", null, null)],
  ["S2-A1", seat("S2-A1", "A", 1, "s2")],
]);

const SCREENS = new Map<string, ScreenInfo>([
  ["s2", { name: "Screen 2", floor: 1, sortOrder: 2 }],
  ["s1", { name: "Screen 1", floor: 1, sortOrder: 1 }],
]);

const labels = (plan: ReturnType<typeof planRunner>["now"]) =>
  plan.flatMap((screen) => screen.rows.flatMap((row) => row.stops.map((stop) => stop.spot.label)));

type Check = { name: string; run: () => void };

const checks: Check[] = [
  {
    name: "rows run front to back (Z before AA) and seats along a row by number",
    run: () => {
      const plan = planRunner(
        [
          order("1", "AA1"),
          order("2", "B10"),
          order("3", "A5"),
          order("4", "B2"),
          order("5", "X1"),
        ],
        SPOTS,
        SCREENS,
      );
      assert.deepEqual(labels(plan.now), ["A5", "B2", "B10", "AA1", "X1"]);
      assert.deepEqual(
        plan.now[0]?.rows.map((row) => row.label),
        ["A", "B", "AA", null],
      );
    },
  },
  {
    name: "screens follow the venue's own section order, each with its name",
    run: () => {
      const plan = planRunner([order("1", "S2-A1"), order("2", "A5")], SPOTS, SCREENS);
      assert.deepEqual(
        plan.now.map((screen) => screen.name),
        ["Screen 1", "Screen 2"],
      );
    },
  },
  {
    name: "interval orders are their own walk, never mixed into the one that goes out now",
    run: () => {
      const plan = planRunner(
        [order("1", "A5"), order("2", "B2", { serveTiming: "interval" })],
        SPOTS,
        SCREENS,
      );
      assert.deepEqual(labels(plan.now), ["A5"]);
      assert.deepEqual(labels(plan.interval), ["B2"]);
    },
  },
  {
    name: "delivered and cancelled orders leave the walk; tables and takeaway are counted apart",
    run: () => {
      const plan = planRunner(
        [
          order("1", "A5", { status: "served" }),
          order("2", "B2", { status: "cancelled_by_restaurant" }),
          order("3", "B10", { status: "preparing" }),
          order("4", "T12"),
          order("5", null, { orderType: "takeaway" }),
        ],
        SPOTS,
        SCREENS,
      );
      assert.deepEqual(labels(plan.now), ["B10"]);
      assert.equal(plan.elsewhere, 2);
    },
  },
  {
    name: "without section access the walk is by row alone, with no screen heading",
    run: () => {
      const plan = planRunner([order("1", "S2-A1"), order("2", "B2")], SPOTS, null);
      assert.equal(plan.now.length, 1);
      assert.equal(plan.now[0]?.name, null);
      assert.deepEqual(
        plan.now[0]?.rows.map((row) => row.label),
        ["A", "B"],
      );
    },
  },
  {
    name: "a venue with no screens set up gets one unheaded walk, not 'Other seats'",
    run: () => {
      const spots = new Map<string, SeatSpot>([["A1", seat("A1", "A", 1, null)]]);
      const plan = planRunner([order("1", "A1")], spots, new Map());
      assert.equal(plan.now[0]?.name, null);
    },
  },
];

let failures = 0;
for (const check of checks) {
  try {
    check.run();
    console.log(`PASS  ${check.name}`);
  } catch (error) {
    failures += 1;
    console.log(`FAIL  ${check.name}`);
    console.log(`      ${error instanceof Error ? error.message : String(error)}`);
  }
}

console.log(`\n${checks.length - failures}/${checks.length} passed`);
if (failures > 0) process.exit(1);
