/**
 * SOT: role-words, station-words, role-explainer, what-a-role-opens
 * WHAT   Plain sentences for what a role or a station gives somebody: which pages they open,
 *        what a rank adds over the one below it, and what changing somebody's rank changes.
 * WHY    "Member", "admin" and "kitchen" mean nothing to the person choosing between them. The
 *        honest explanation is the nav that grant would draw - so it is computed, from the same
 *        `visibleNav` and `permissionsFor` the sidebar and the gateway use, and cannot describe
 *        a permission the registry does not grant or miss one it does. No page, permission or
 *        role is named in this file.
 * HOW    Each rank is compared with the rank below it at its widest - every station held - so
 *        what an admin "adds" is what no member on any post could reach. Station words compare a
 *        station-gated seat on one post with the same seat on none. A rank that adds no page is
 *        described by the actions it adds instead, and which pages those act on.
 * WHERE  apps/web/src/features/team/member-list.tsx, packages/registry/src/derive.ts
 */
import {
  can,
  type Entitlements,
  grantOf,
  INVITABLE_ROLES,
  isStationGated,
  NAV_ITEMS,
  type OrgRole,
  operationsOf,
  permissionsFor,
  RESOURCE_KEYS,
  RESOURCES,
  type ResourceKey,
  STATION_GATED_ROLE,
  STATIONS,
  type Station,
  visibleNav,
} from "@foodos/registry";

/** How many page names a sentence lists before it says "and N more". */
const NAMED = 3;

export const capitalised = (word: string): string =>
  `${word.charAt(0).toUpperCase()}${word.slice(1)}`;

/** "a member", "an admin" - the article for a role name read aloud. */
export function aRole(role: OrgRole): string {
  return /^[aeiou]/i.test(role) ? `an ${role}` : `a ${role}`;
}

/** "A", "A and B", "A, B and C". */
function listed(words: readonly string[]): string {
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words.at(-1) ?? ""}`;
}

/** "A, B, C and 12 more pages" - long lists are a count, not a paragraph. */
function someOf(words: readonly string[]): string {
  if (words.length <= NAMED + 1) return listed(words);
  return `${words.slice(0, NAMED).join(", ")} and ${String(words.length - NAMED)} more pages`;
}

function minus<T>(from: readonly T[], taken: readonly T[]): readonly T[] {
  return from.filter((value) => !taken.includes(value));
}

/** The nav a grant would draw, as page names in nav order. */
function pagesOf(role: OrgRole, stations: readonly Station[], entitlements: Entitlements) {
  return visibleNav(grantOf(role, stations), entitlements).map((item) => item.label);
}

/**
 * What one rank may do that the rank below it may not, both at their widest - every station
 * held - so a station never counts as something a rank adds. One entry per action, naming the
 * resource it acts on.
 */
function actionsAdded(role: OrgRole, below: OrgRole): readonly ResourceKey[] {
  const held = permissionsFor(grantOf(role, STATIONS));
  const before = permissionsFor(grantOf(below, STATIONS));
  return RESOURCE_KEYS.flatMap((resource) =>
    operationsOf(resource)
      .filter((operation) => can(held, resource, operation) && !can(before, resource, operation))
      .map(() => resource),
  );
}

/** The page name a resource goes by, or its registry label when it has no page. */
function nameOf(resource: ResourceKey): string {
  return NAV_ITEMS.find((item) => item.resource === resource)?.label ?? RESOURCES[resource].label;
}

/** The pages one station opens for a station-gated seat that holds no other. */
export function stationOpens(station: Station, entitlements: Entitlements): readonly string[] {
  return minus(
    pagesOf(STATION_GATED_ROLE, [station], entitlements),
    pagesOf(STATION_GATED_ROLE, [], entitlements),
  );
}

/** "Kitchen station - opens Kitchen". */
export function stationSentence(station: Station, entitlements: Entitlements): string {
  const opens = stationOpens(station, entitlements);
  return opens.length === 0
    ? `${capitalised(station)} station - opens no extra page on this plan`
    : `${capitalised(station)} station - opens ${listed(opens)}`;
}

export type RoleWords = {
  /** One line, for a menu option. */
  readonly short: string;
  /** The full sentence, under the field. */
  readonly long: string;
};

export function roleWords(role: OrgRole, entitlements: Entitlements): RoleWords {
  const index = INVITABLE_ROLES.indexOf(role);
  const below = index > 0 ? (INVITABLE_ROLES[index - 1] ?? null) : null;

  if (below === null) {
    const pages = pagesOf(role, [], entitlements);
    const gated = isStationGated(role);
    return {
      short: `${String(pages.length)} pages${gated ? ", the floor by station" : ""}`,
      long: gated
        ? `Opens ${someOf(pages)}. Floor pages come with a station, set once they join.`
        : `Opens ${someOf(pages)}.`,
    };
  }

  const pages = minus(
    pagesOf(role, STATIONS, entitlements),
    pagesOf(below, STATIONS, entitlements),
  );
  const actions = actionsAdded(role, below);
  const on = [...new Set(actions.map(nameOf))];
  const baseline = isStationGated(below)
    ? `Everything ${aRole(below)} on every station sees`
    : `Everything ${aRole(below)} sees`;

  if (pages.length > 0) {
    const more = actions.length === 0 ? "" : ` - and ${String(actions.length)} more actions`;
    return {
      short: `Adds ${someOf(pages)}`,
      long: `${baseline}, plus ${listed(pages)}${more}.`,
    };
  }
  return {
    short: `Adds ${String(actions.length)} actions`,
    long:
      actions.length === 0
        ? `${baseline}, and nothing more on this plan.`
        : `${baseline}, plus ${String(actions.length)} actions only this role may take, on ${listed(on)}.`,
  };
}

/** The pages somebody gains and loses when their rank changes, with their stations as they are. */
export function pagesChanged(
  from: OrgRole,
  to: OrgRole,
  stations: readonly Station[],
  entitlements: Entitlements,
): { readonly gains: readonly string[]; readonly loses: readonly string[] } {
  const before = pagesOf(from, stations, entitlements);
  const after = pagesOf(to, stations, entitlements);
  return { gains: minus(after, before), loses: minus(before, after) };
}

/** "They will open A and B, and no longer see C." - or that nothing they see changes. */
export function changeSentence(
  from: OrgRole,
  to: OrgRole,
  stations: readonly Station[],
  entitlements: Entitlements,
): string {
  const { gains, loses } = pagesChanged(from, to, stations, entitlements);
  const parts = [
    ...(gains.length === 0 ? [] : [`open ${someOf(gains)}`]),
    ...(loses.length === 0 ? [] : [`no longer see ${someOf(loses)}`]),
  ];
  const pages =
    parts.length === 0 ? "The pages they see stay the same" : `They will ${parts.join(", and ")}`;
  const unrostered =
    isStationGated(to) && stations.length === 0
      ? " They are on no station yet, so put them on one for the floor pages."
      : "";
  return `${pages}.${unrostered}`;
}
