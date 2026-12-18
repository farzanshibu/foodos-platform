/**
 * SOT: customer-merge-rules, phone-collision-merge, one-diner-per-phone
 * WHAT   Which diners become one when their phones turn out to be the same number, and what
 *        the one left standing holds afterwards.
 * WHY    Before phones were normalised, "9876543210" and "+919876543210" were two diners in
 *        one restaurant, each with half the visits and half the points. Migration 0004 merges
 *        them in SQL. This is the same rule written where it can be asserted without a
 *        Postgres (tests/crm-phone-identity.test.ts), and the migration was proved against it
 *        on a throwaway Postgres with colliding rows.
 * HOW    Group by organisation and `phoneKey` - never across organisations, which would be a
 *        cross-tenant merge. The oldest row of a group is kept (created, then id, so a tie is
 *        still one answer). Counts and spend add up, the last visit is the latest, and each of
 *        name, email and notes is the oldest one anybody gave. Everything that points at a
 *        merged diner - ledger, visits, reviews, favourites - moves to the keeper, so the
 *        balance is the sum of both and no visit is lost or counted twice (a visit is unique
 *        per order, and an order has one phone). The review count is recounted from the
 *        moved reviews in SQL, since it is derived from them; it is not a field folded here.
 * WHERE  services/crm/drizzle/0004_one_diner_per_phone.sql, services/crm/src/crm-rules.ts
 */
import { phoneKey } from "./crm-rules";
import type { CustomerRow } from "./schema";

export type MergeCandidate = Pick<
  CustomerRow,
  | "id"
  | "organizationId"
  | "phone"
  | "name"
  | "email"
  | "notes"
  | "totalOrders"
  | "totalSpendPaise"
  | "lastVisitAt"
  | "createdAt"
>;

export type CustomerMerge = {
  readonly organizationId: string;
  /** The normalised phone the group shares, which the keeper is stored under afterwards. */
  readonly phone: string;
  readonly keeperId: string;
  /** Deleted once everything pointing at them has moved to the keeper. */
  readonly mergedIds: readonly string[];
  readonly name: string | null;
  readonly email: string | null;
  readonly notes: string | null;
  readonly totalOrders: number;
  readonly totalSpendPaise: number;
  readonly lastVisitAt: Date | null;
};

/** Oldest first; the id breaks a tie by code unit, which is what COLLATE "C" sorts by in SQL. */
function oldestFirst(left: MergeCandidate, right: MergeCandidate): number {
  const byAge = left.createdAt.getTime() - right.createdAt.getTime();
  if (byAge !== 0) return byAge;
  if (left.id === right.id) return 0;
  return left.id < right.id ? -1 : 1;
}

/** The first non-null value in the group's age order - the oldest anybody gave. */
function oldestGiven(
  group: readonly MergeCandidate[],
  field: "name" | "email" | "notes",
): string | null {
  return group.find((row) => row[field] !== null)?.[field] ?? null;
}

function latest(dates: readonly (Date | null)[]): Date | null {
  return dates.reduce<Date | null>((best, date) => {
    if (date === null) return best;
    return best === null || date.getTime() > best.getTime() ? date : best;
  }, null);
}

/**
 * Every merge a set of diners calls for: one per organisation and phone held by more than
 * one row. Diners with no phone, or a phone nobody else shares, are not in the answer.
 */
export function planCustomerMerges(rows: readonly MergeCandidate[]): CustomerMerge[] {
  const groups = new Map<string, { phone: string; rows: MergeCandidate[] }>();
  for (const row of rows) {
    const phone = phoneKey(row.phone);
    if (phone === null) continue;
    const key = JSON.stringify([row.organizationId, phone]);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, { phone, rows: [row] });
    else group.rows.push(row);
  }

  return [...groups.values()].flatMap(({ phone, rows: members }) => {
    const ordered = [...members].sort(oldestFirst);
    const [keeper, ...merged] = ordered;
    if (keeper === undefined || merged.length === 0) return [];
    return [
      {
        organizationId: keeper.organizationId,
        phone,
        keeperId: keeper.id,
        mergedIds: merged.map((row) => row.id),
        name: oldestGiven(ordered, "name"),
        email: oldestGiven(ordered, "email"),
        notes: oldestGiven(ordered, "notes"),
        totalOrders: ordered.reduce((total, row) => total + row.totalOrders, 0),
        totalSpendPaise: ordered.reduce((total, row) => total + row.totalSpendPaise, 0),
        lastVisitAt: latest(ordered.map((row) => row.lastVisitAt)),
      },
    ];
  });
}
