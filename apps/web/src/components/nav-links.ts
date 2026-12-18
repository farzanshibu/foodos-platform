/**
 * SOT: nav-href, billing-href-client, route-cast, registry-route, nav-sections, nav-label,
 *      denied-param, home-entry
 * WHAT   The one place a registry href becomes a route Next's typed router accepts - and the
 *        pure helpers every piece of the shell shares to read the derived nav.
 * WHY    `typedRoutes` narrows <Link href> to the literal union of routes it found on disk,
 *        and every href in this app comes from the registry as a plain string. That is a
 *        real parse boundary, not a convenience cast: the registry is the source of truth
 *        for where a resource lives, and `resourceForPath` in the dashboard layout is what
 *        proves the two agree - a registry href with no page behind it redirects rather than
 *        rendering. So the cast lives here, once, named, instead of at every call site.
 * WHY    Sections and labels are read off the registry's own derivations (NAV_GROUPS,
 *        NAV_ITEMS). A hand-written section list or page title beside a derived nav is the
 *        second source of truth the registry exists to prevent.
 * HOW    <Link href={route(item.href)} />. Nothing else in the app may cast an href. This
 *        module stays free of React and icons: the guest app imports `route` from here too.
 * WHERE  packages/registry/src/derive.ts (NAV_ITEMS, NAV_GROUPS, BILLING_HREF)
 */
import {
  BILLING_HREF,
  NAV_GROUPS,
  NAV_ITEMS,
  type NavEntryAccess,
  type NavItem,
  type ResourceKey,
  resourceForPath,
} from "@foodos/registry";
import type { Route } from "next";

/** The boundary. A registry-declared path, admitted to the typed router. */
export function route(href: string): Route {
  return href as Route;
}

export const billingHref: string | undefined = BILLING_HREF;

/**
 * The role-home entry every way into the app points at - sign-in, sign-up, an accepted
 * invitation, onboarding, the landing page. It is a route handler that redirects to `homeFor`,
 * so it is reached with a full page load, never a router push.
 */
export const HOME_ENTRY = "/home";

/**
 * The query parameter the dashboard guard leaves on the start page it sends somebody to when
 * the page they asked for is not theirs. Here, not beside the notice that reads it, because the
 * guard is a server component and a value exported from a client module is not a value there.
 */
export const DENIED_PARAM = "denied";

/** Longest-prefix match against the current URL, so /manage/orders/42 still marks Orders. */
export function isCurrent(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** The registry entry that owns this URL, longest prefix first. Null off the nav. */
export function entryForPath(pathname: string): NavItem | null {
  const resource = resourceForPath(pathname);
  return resource === null ? null : (NAV_ITEMS.find((item) => item.resource === resource) ?? null);
}

/** What the registry calls a resource's page, so a heading cannot disagree with the nav. */
export function navLabel(resource: ResourceKey, fallback: string): string {
  return NAV_ITEMS.find((item) => item.resource === resource)?.label ?? fallback;
}

export type NavSectionData = {
  readonly group: string | null;
  readonly items: readonly NavEntryAccess[];
};

/** Grouped in the registry's own group order; anything ungrouped sits loose at the end. */
export function sectionsOf(items: readonly NavEntryAccess[]): readonly NavSectionData[] {
  const grouped: NavSectionData[] = NAV_GROUPS.map((group) => ({
    group,
    items: items.filter((item) => item.group === group),
  })).filter((section) => section.items.length > 0);

  const loose = items.filter((item) => item.group === undefined);
  return loose.length === 0 ? grouped : [...grouped, { group: null, items: loose }];
}
