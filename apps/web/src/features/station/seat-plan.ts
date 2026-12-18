/**
 * SOT: seat-runner-plan, in-seat-delivery-order, front-to-back
 * WHAT   Turns the orders in progress into a runner's walk: screen by screen, row by row from
 *        the front, seat by seat along the row - with interval orders in a walk of their own.
 * WHY    A runner carrying a tray down a dark aisle needs the list in the order they will pass
 *        the seats, not the order the tickets were printed. Interval orders are a separate
 *        walk because they go out at a different moment; mixed in, they invite somebody to
 *        deliver popcorn into the middle of the film.
 * HOW    Pure, so the grouping is the same wherever it is drawn. Rows run front to back the
 *        way the seat grid was laid out - "A" before "B", "Z" before "AA" - and seats along a
 *        row by their number. With no section access (`screens` null), or a venue with no
 *        screens set up, everything is one unheaded walk by row alone. Anything that is not
 *        a dine-in order at a known seat is counted as `elsewhere`, so the view can say how
 *        much it is not showing.
 * WHERE  apps/web/src/features/station/seat-runner.tsx, use-seat-directory.ts
 */
import type { OutputOf } from "@foodos/contracts";

type Order = OutputOf<"order", "read">["items"][number];

export type SeatSpot = {
  readonly label: string;
  readonly sectionId: string | null;
  readonly rowLabel: string | null;
  readonly columnNumber: number | null;
};

export type ScreenInfo = {
  readonly name: string;
  readonly floor: number;
  readonly sortOrder: number;
};

export type Stop = { readonly order: Order; readonly spot: SeatSpot };
export type RunnerRow = {
  readonly key: string;
  readonly label: string | null;
  readonly stops: readonly Stop[];
};
export type RunnerScreen = {
  readonly key: string;
  /** Null when the walk is by row alone, so there is no screen heading to draw. */
  readonly name: string | null;
  readonly rows: readonly RunnerRow[];
};
export type RunnerPlan = {
  readonly now: readonly RunnerScreen[];
  readonly interval: readonly RunnerScreen[];
  readonly elsewhere: number;
};

/**
 * Whether an order still has to be carried to somebody. A switch over the contract's union
 * with no default, so a new status is a compile error here rather than a guess.
 */
function awaitingDelivery(status: Order["status"]): boolean {
  switch (status) {
    case "created":
    case "payment_pending":
    case "paid":
    case "accepted":
    case "preparing":
    case "ready":
      return true;
    case "served":
    case "completed":
    case "cancelled_by_customer":
    case "cancelled_by_restaurant":
    case "payment_failed":
    case "refunded":
      return false;
  }
}

/** Front to back: shorter labels first so "Z" comes before "AA", then alphabetical. */
function compareRows(left: string | null, right: string | null): number {
  if (left === right) return 0;
  if (left === null) return 1;
  if (right === null) return -1;
  return (
    left.length - right.length ||
    left.localeCompare(right, undefined, { numeric: true, sensitivity: "base" })
  );
}

function compareSeats(left: Stop, right: Stop): number {
  const a = left.spot.columnNumber;
  const b = right.spot.columnNumber;
  if (a !== b) {
    if (a === null) return 1;
    if (b === null) return -1;
    return a - b;
  }
  return left.spot.label.localeCompare(right.spot.label, undefined, { numeric: true });
}

function rowsOf(stops: readonly Stop[]): RunnerRow[] {
  const byRow = new Map<string | null, Stop[]>();
  for (const stop of stops) {
    const row = stop.spot.rowLabel;
    byRow.set(row, [...(byRow.get(row) ?? []), stop]);
  }
  return [...byRow.entries()]
    .sort(([left], [right]) => compareRows(left, right))
    .map(([label, list]) => ({
      key: label ?? "no-row",
      label,
      stops: [...list].sort(compareSeats),
    }));
}

const NO_SCREEN = "no-screen";
const ONE_WALK = "all-seats";

function arrange(stops: readonly Stop[], screens: ReadonlyMap<string, ScreenInfo> | null) {
  const byScreen = new Map<string, Stop[]>();
  for (const stop of stops) {
    const key = screens === null ? ONE_WALK : (stop.spot.sectionId ?? NO_SCREEN);
    byScreen.set(key, [...(byScreen.get(key) ?? []), stop]);
  }

  // A venue that never set up screens has one walk, and a heading over it would only say so.
  const headed = screens !== null && !(byScreen.size === 1 && byScreen.has(NO_SCREEN));
  const ranked = [...byScreen.entries()].map(([key, list]) => {
    const info = screens?.get(key);
    return {
      key,
      info,
      name: headed ? (info?.name ?? "Other seats") : null,
      rows: rowsOf(list),
    };
  });

  // Screens in the order the venue sorted its sections; seats with no known screen go last.
  ranked.sort((left, right) => {
    if (left.info === undefined || right.info === undefined) {
      return Number(left.info === undefined) - Number(right.info === undefined);
    }
    return (
      left.info.floor - right.info.floor ||
      left.info.sortOrder - right.info.sortOrder ||
      left.info.name.localeCompare(right.info.name, undefined, { numeric: true })
    );
  });

  return ranked.map(({ key, name, rows }): RunnerScreen => ({ key, name, rows }));
}

export function planRunner(
  orders: readonly Order[],
  spots: ReadonlyMap<string, SeatSpot>,
  screens: ReadonlyMap<string, ScreenInfo> | null,
): RunnerPlan {
  const now: Stop[] = [];
  const interval: Stop[] = [];
  let elsewhere = 0;

  for (const order of orders) {
    if (!awaitingDelivery(order.status)) continue;
    const spot =
      order.orderType === "dine_in" && order.placeId !== null
        ? spots.get(order.placeId)
        : undefined;
    if (spot === undefined) {
      elsewhere += 1;
      continue;
    }
    if (order.serveTiming === "interval") interval.push({ order, spot });
    else now.push({ order, spot });
  }

  return { now: arrange(now, screens), interval: arrange(interval, screens), elsewhere };
}
