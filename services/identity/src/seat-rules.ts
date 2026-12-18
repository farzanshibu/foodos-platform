/**
 * SOT: last-owner-rule, seat-change-rule, owner-count
 * WHAT   Whether one seat change - a new role, or the seat removed - still leaves the
 *        organisation at least one owner.
 * WHY    An organisation whose last owner leaves or is demoted is a tenant nobody can
 *        administer: no invitations, no billing, no way back without a database. Three
 *        operations can cause it - a role change, removing somebody, leaving - so the rule is
 *        one function. It is pure so it is asserted without a database; what makes it hold
 *        under concurrency is that identity.service.ts evaluates it over the organisation's
 *        seats read FOR UPDATE, inside the transaction that then writes the change.
 * HOW    Roles are read through the registry's `normalizeRole`, exactly as everything else
 *        reads them, so a comma-separated or unrecognised role counts the same way here as it
 *        does at the gate.
 * WHERE  services/identity/src/identity.service.ts, tests/identity-seat-rules.test.ts
 */
import { HIGHEST_ROLE, normalizeRole } from "@foodos/registry";

const isOwner = (role: string): boolean => normalizeRole(role) === HIGHEST_ROLE;

/**
 * `nextRole` is the role the seat will hold, or null when the seat is being removed. A change
 * to a seat that is not an owner, or that keeps it an owner, can never remove the last one.
 */
export function keepsAnOwner(
  seats: ReadonlyArray<{ id: string; role: string }>,
  memberId: string,
  nextRole: string | null,
): boolean {
  const target = seats.find((seat) => seat.id === memberId);
  if (target === undefined || !isOwner(target.role)) return true;
  if (nextRole !== null && isOwner(nextRole)) return true;
  return seats.filter((seat) => isOwner(seat.role)).length > 1;
}
