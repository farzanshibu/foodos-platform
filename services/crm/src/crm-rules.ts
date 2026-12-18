/**
 * SOT: crm-rules, guest-identify, guest-customer-view, favourite-owner, guest-scope-crm,
 *      crm-phone-key, customer-phone-search
 * WHAT   What a guest may learn and change through the crm service: whose favourites they
 *        own, what naming themselves at checkout writes, and what it hands back. And the one
 *        form a diner's phone is stored, matched and searched in.
 * WHY    A guest is a QR session, not a verified person. The phone number they type at
 *        checkout is a claim nobody has checked, so it must not unlock somebody else's name,
 *        email or points, and it must not overwrite them either. Staff are a different case -
 *        the registry already decided they may read and edit every diner - so each rule here
 *        narrows the guest path and leaves the staff path as it was.
 *        A phone is how a diner is recognised, so "98765 43210" and "+919876543210" have to be
 *        one key or they are two diners with two point balances.
 * HOW    Pure functions over rows and inputs, no database import, so the rules can be asserted
 *        without a Postgres (tests/crm-guest-scope.test.ts, tests/crm-phone-identity.test.ts).
 *        The role check is the same `role === "guest"` every handler in the platform narrows
 *        on. `phoneKey` is `normalizePhone` plus "no digits is no phone", and the crm's storage
 *        layer applies it to every phone it writes or looks up.
 * WHERE  services/crm/src/crm.handlers.ts, services/crm/src/marketing.handlers.ts,
 *        services/crm/src/crm.service.ts, packages/contracts/src/phone.ts,
 *        services/crm/drizzle/0004_one_diner_per_phone.sql
 */
import { type InputOf, normalizePhone, type OutputOf, type RequestMeta } from "@foodos/contracts";

import type { CustomerRow } from "./schema";

/* ── Phones ──────────────────────────────────────────────────────────────── */

/**
 * The form a diner's phone is stored and matched in, or null when there is no number to keep.
 *
 * `normalizePhone` decides the spelling. Null covers what it hands back with no digit in it -
 * nothing typed at all, or a lone "+" - because an empty key would be a key: every diner who
 * typed a dash would share one profile and one balance. Migration 0004's `crm_phone_key` is
 * this function in SQL, and the two are run over the same vectors (tests/crm-phone-sql.test.ts).
 */
export function phoneKey(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const normalised = normalizePhone(raw);
  return /[0-9]/.test(normalised) ? normalised : null;
}

/** Only the characters a person writes a phone number with. */
const PHONE_SHAPED = /^[+0-9\s().-]+$/;

/**
 * How a staff search term reaches a stored phone, or null when the term is not a number.
 *
 * Stored phones are normalised, so a term typed with spaces or a trunk 0 would match nothing
 * by substring. `digits` finds a fragment anywhere ("98765" or "+91 98765"), and `exact` finds
 * the whole number however it was written ("098765 43210" is the stored "+919876543210").
 */
export function phoneSearch(term: string): { digits: string; exact: string | null } | null {
  if (!PHONE_SHAPED.test(term)) return null;
  const digits = term.replace(/[^0-9]/g, "");
  if (digits === "") return null;
  return { digits, exact: phoneKey(term) };
}

/** A search term as an ILIKE substring pattern, its own % and _ taken literally. */
export function containsPattern(term: string): string {
  return `%${term.replace(/[\\%_]/g, "\\$&")}%`;
}

type Caller = { readonly role: RequestMeta["role"]; readonly userId: string };
type IdentifyInput = InputOf<"customer", "create">;
type CustomerDto = OutputOf<"customer", "create">;

/**
 * Whose favourites these are. A guest owns the ones their session saved and nothing else;
 * staff are not narrowed, which is the same split `favorite.read` has always made.
 */
export function favoriteOwner(caller: Caller): string | null {
  return caller.role === "guest" ? caller.userId : null;
}

/**
 * What `customer.create` should write.
 *
 * Nobody new: create the diner from what was sent. Somebody already holding that phone:
 * staff may correct the name and email, as before - they can see the person in front of
 * them. A guest may not. Their phone number is unverified, so a guest typing a stranger's
 * number would otherwise rename that stranger, or point the stranger's receipts at their own
 * inbox. Nothing is written for them; the match still happens, it just changes nothing.
 */
export type IdentifyWrite =
  | { readonly kind: "create" }
  | { readonly kind: "update"; readonly patch: { name: string; email?: string } }
  | { readonly kind: "none" };

export function identifyWrite(
  caller: Caller,
  existing: CustomerRow | null,
  input: IdentifyInput,
): IdentifyWrite {
  if (existing === null) return { kind: "create" };
  if (caller.role === "guest") return { kind: "none" };
  return {
    kind: "update",
    patch: { name: input.name, ...(input.email === undefined ? {} : { email: input.email }) },
  };
}

/**
 * The reply a guest gets after naming themselves: the id, and back exactly what they sent.
 *
 * Every other field is the value a brand-new diner would have, whoever the phone actually
 * belongs to, so the reply cannot tell a guest whether that number has eaten here before -
 * let alone what they are called, what they spent or how many points they hold. `createdAt`
 * is now for the same reason: the row's own date would say how long that diner has been
 * known.
 */
export function guestCustomerView(
  row: Pick<CustomerRow, "id">,
  input: IdentifyInput,
  now: Date,
): CustomerDto {
  return {
    id: row.id,
    name: input.name,
    phone: input.phone ?? null,
    email: input.email ?? null,
    totalOrders: 0,
    totalSpendPaise: 0,
    averageOrderPaise: 0,
    lastVisitAt: null,
    segment: "new",
    favouriteItems: [],
    reviewCount: 0,
    loyaltyPoints: 0,
    notes: null,
    createdAt: now,
  };
}

/**
 * A guest may read the loyalty programme - what a point is worth, what the tiers are - but
 * not a diner's account. The customer id they would have to send is exactly the kind of
 * claim a QR session cannot back up, so naming one is refused outright rather than answered
 * with an empty account that would read as "you have no points".
 */
export function mayReadLoyaltyAccount(caller: Caller, customerId: string | undefined): boolean {
  return customerId === undefined || caller.role !== "guest";
}
