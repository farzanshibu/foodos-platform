/**
 * SOT: role-home-assertions, home-for-assertions
 * WHAT   Plain assertions for `homeFor` - the page each grant starts on after signing in.
 *        Run with `pnpm tsx tests/role-home.test.ts` - no test runner, no config, no new
 *        dependency.
 * WHY    /home, the dashboard guard's "not yours" redirect and the phone's station-first bar
 *        all trust this one answer. Two things must never happen: a cook landing anywhere but
 *        the pass, and anybody being sent home to a page the guard would refuse again - that
 *        second one is a redirect loop, so it is asserted over every role, station set and plan
 *        rather than for a handful of examples.
 * HOW    Expected pages are looked up from NAV_ITEMS by resource, never typed as paths, so a
 *        page moving in the registry moves the expectation with it.
 * WHERE  packages/registry/src/derive.ts (homeFor), apps/web/src/app/home/route.ts
 */
import assert from "node:assert/strict";

import {
  type Entitlements,
  type Grant,
  homeFor,
  INVITABLE_ROLES,
  isStationGated,
  NAV_ITEMS,
  navFor,
  normalizeStations,
  type OrgRole,
  OVERVIEW,
  PLAN_KEYS,
  type ResourceKey,
  STATION_GATED_ROLE,
  STATIONS,
  type Station,
} from "../packages/registry/src/index";

type Check = { name: string; run: () => void };

const STARTER: Entitlements = { plan: "starter", usage: {} };

function grant(role: OrgRole, ...stations: readonly string[]): Grant {
  return { role, stations: normalizeStations(stations.join(",")) };
}

/** Where the registry put a resource's page. Throws if it has none, so a fixture cannot lie. */
function pageOf(resource: ResourceKey): string {
  const item = NAV_ITEMS.find((entry) => entry.resource === resource);
  if (item === undefined) throw new Error(`${resource} has no page in the registry`);
  return item.href;
}

/** Every subset of STATIONS, from none to all. */
function rosters(): readonly (readonly Station[])[] {
  const sets: Station[][] = [[]];
  for (const station of STATIONS) {
    for (const set of sets.slice()) sets.push([...set, station]);
  }
  return sets;
}

const MEMBER = STATION_GATED_ROLE;
const SUPERVISORS = INVITABLE_ROLES.filter((role) => !isStationGated(role));

const checks: Check[] = [
  {
    name: "a kitchen member starts on the kitchen display",
    run: () => assert.equal(homeFor(grant(MEMBER, "kitchen"), STARTER), pageOf("kitchenTicket")),
  },
  {
    name: "a service member starts on requests",
    run: () => assert.equal(homeFor(grant(MEMBER, "service"), STARTER), pageOf("serviceRequest")),
  },
  {
    name: "a till member starts on orders",
    run: () => assert.equal(homeFor(grant(MEMBER, "till"), STARTER), pageOf("order")),
  },
  {
    name: "kitchen + service starts on the kitchen - the first held station in STATIONS order",
    run: () => {
      assert.equal(homeFor(grant(MEMBER, "service", "kitchen"), STARTER), pageOf("kitchenTicket"));
      assert.equal(homeFor(grant(MEMBER, "kitchen", "service"), STARTER), pageOf("kitchenTicket"));
    },
  },
  {
    name: "a member on no station starts on the overview",
    run: () => assert.equal(homeFor(grant(MEMBER), STARTER), OVERVIEW.href),
  },
  {
    name: "admin and owner start on the overview, whatever stations their row happens to carry",
    run: () => {
      assert.ok(SUPERVISORS.length > 0, "there is at least one supervisory role");
      for (const role of SUPERVISORS) {
        assert.equal(homeFor(grant(role), STARTER), OVERVIEW.href, role);
        assert.equal(homeFor(grant(role, ...STATIONS), STARTER), OVERVIEW.href, role);
      }
    },
  },
  {
    name: "the overview is no resource's page, so the guard never refuses it",
    run: () =>
      assert.ok(
        NAV_ITEMS.every(
          (item) => OVERVIEW.href !== item.href && !OVERVIEW.href.startsWith(`${item.href}/`),
        ),
      ),
  },
  {
    name: "NO LOOP: every home, for every role, roster and plan, is open on that plan or is the overview",
    run: () => {
      for (const plan of PLAN_KEYS) {
        const entitlements: Entitlements = { plan, usage: {} };
        for (const role of INVITABLE_ROLES) {
          for (const roster of rosters()) {
            const subject = grant(role, ...roster);
            const home = homeFor(subject, entitlements);
            if (home === OVERVIEW.href) continue;
            const entry = navFor(subject, entitlements).find((item) => item.href === home);
            assert.ok(
              entry !== undefined,
              `${plan}/${role}/${roster.join("+")} -> ${home} is hidden`,
            );
            assert.equal(
              entry.locked,
              false,
              `${plan}/${role}/${roster.join("+")} -> ${home} is locked`,
            );
          }
        }
      }
    },
  },
  {
    name: "a plan-locked station home falls through to the next held station, then the overview",
    run: () => {
      // Asserted as a property over every plan rather than one example: no plan today locks a
      // station's home page, and the day one does, this is the check that it falls through.
      for (const plan of PLAN_KEYS) {
        const entitlements: Entitlements = { plan, usage: {} };
        for (const roster of rosters()) {
          const subject = grant(MEMBER, ...roster);
          const open = navFor(subject, entitlements).filter((item) => !item.locked);
          const expected =
            STATIONS.filter((station) => roster.includes(station))
              .map((station) => open.find((item) => item.homeOf?.includes(station) === true))
              .find((item) => item !== undefined)?.href ?? OVERVIEW.href;
          assert.equal(homeFor(subject, entitlements), expected, `${plan}/${roster.join("+")}`);
        }
      }
    },
  },
  {
    name: "every station claims exactly one home page today",
    run: () => {
      for (const station of STATIONS) {
        const homes = NAV_ITEMS.filter((item) => item.homeOf?.includes(station) === true);
        assert.equal(homes.length, 1, station);
      }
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
