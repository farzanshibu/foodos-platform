/**
 * SOT: grant-permissions, permission-memo
 * WHAT   `permissionsFor`, remembered per distinct grant.
 * WHY    The permission list is a pure function of a role and a roster, and computing it walks
 *        every operation the registry declares. The gateway did that walk on every request and
 *        `serviceCall` on every downstream call, to arrive each time at one of a handful of
 *        answers - there are only so many roles, and only so many subsets of three stations.
 * HOW    Keyed on the role and the SORTED, de-duplicated roster, so two spellings of one grant
 *        share an entry. Bounded by construction: roles times subsets of a closed station list,
 *        both from the registry, so nothing a caller sends can grow it. The registry stays the
 *        only thing that decides; this only stops asking it the same question twice.
 * WHERE  packages/core/src/gateway.ts, packages/core/src/service-call.ts
 */
import { type Grant, type Permission, permissionsFor } from "@foodos/registry";

const remembered = new Map<string, readonly Permission[]>();

export function grantPermissions(grant: Grant): readonly Permission[] {
  const key = `${grant.role}|${[...new Set(grant.stations)].sort().join(",")}`;
  const known = remembered.get(key);
  if (known !== undefined) return known;
  const computed = permissionsFor(grant);
  remembered.set(key, computed);
  return computed;
}
