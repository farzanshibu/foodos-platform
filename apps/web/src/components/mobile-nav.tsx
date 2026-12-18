/**
 * SOT: mobile-nav, manage-bottom-nav, one-handed, station-first-nav
 * WHAT   The bottom bar the management app uses on a phone.
 * WHY    A waiter is walking, holding a phone in one hand, and the sidebar is a sheet behind a
 *        button at the top of the screen - the one place a thumb cannot reach. This is not
 *        the sidebar shrunk - it is the few things somebody actually does mid-shift, with
 *        everything else behind More.
 * WHY    Station first. A member works a post, so their bar is the overview and the page their
 *        post starts on - a cook gets Kitchen, a cashier Orders - rather than a fixed four that
 *        happens to include theirs. Everybody above member rank works no single post, so they
 *        keep the shift-time four, after the overview.
 * HOW    Which pages is decided by what the grant and plan already allow: the station pages are
 *        the nav entries whose registry `homeOf` names a station this seat holds, and the four
 *        are looked up in the same `navFor` the sidebar draws, so nothing here redirects on
 *        arrival. The glyphs are the ones the sidebar draws for each resource, so a page looks
 *        the same in both places.
 * HOW    Each target is 56px tall and the bar carries the home-indicator inset, because the
 *        bottom 34px of an iPhone belongs to the system, not to us. Icon plus label, since a
 *        bar of words alone is unreadable at a glance mid-service. `data-shell="mobile-nav"` is
 *        the hook station mode hides it by - do not rename it.
 * WHERE  apps/web/src/components/sidebar.tsx, apps/web/src/components/nav-link.tsx,
 *        packages/registry/src/derive.ts (navFor, isStationGated, homeFor)
 */
"use client";

import {
  isStationGated,
  type NavEntryAccess,
  type OrgRole,
  OVERVIEW,
  type ResourceKey,
  type Station,
} from "@foodos/registry";
import { cn } from "@foodos/ui/lib/utils";
import { MoreHorizontalIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { navIcon, OVERVIEW_ICON } from "@/components/nav-link";
import { isCurrent, route } from "@/components/nav-links";

/** The shift-time four for a supervisor, in the order a phone should offer them. */
const PRIMARY: readonly ResourceKey[] = ["order", "kitchenTicket", "place", "serviceRequest"];

const MORE_HREF = "/manage/more";

/** The pages this grant's bar carries between the overview and More. */
function barItems(
  items: readonly NavEntryAccess[],
  role: OrgRole,
  stations: readonly Station[],
): readonly NavEntryAccess[] {
  const open = items.filter((item) => !item.locked);
  if (isStationGated(role)) {
    return open.filter(
      (item) => item.homeOf?.some((station) => stations.includes(station)) === true,
    );
  }
  return PRIMARY.flatMap((resource) => {
    const found = open.find((item) => item.resource === resource);
    return found === undefined ? [] : [found];
  });
}

export function MobileNav({
  items,
  role,
  stations,
}: {
  items: readonly NavEntryAccess[];
  role: OrgRole;
  stations: readonly Station[];
}) {
  const pathname = usePathname();
  const primary = barItems(items, role, stations);

  return (
    <nav
      data-shell="mobile-nav"
      aria-label="Shift"
      className="fixed inset-x-0 bottom-0 z-30 border-border border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden"
    >
      <ul className="flex">
        <li className="min-w-0 flex-1">
          <BarLink
            href={OVERVIEW.href}
            label={OVERVIEW.label}
            active={isCurrent(pathname, OVERVIEW.href)}
            icon={OVERVIEW_ICON}
          />
        </li>
        {primary.map((item) => (
          <li key={item.href} className="min-w-0 flex-1">
            <BarLink
              href={item.href}
              label={item.label}
              active={isCurrent(pathname, item.href)}
              icon={navIcon(item.resource)}
            />
          </li>
        ))}
        <li className="min-w-0 flex-1">
          <BarLink
            href={MORE_HREF}
            label="More"
            active={isCurrent(pathname, MORE_HREF)}
            icon={MoreHorizontalIcon}
          />
        </li>
      </ul>
    </nav>
  );
}

function BarLink({
  href,
  label,
  active,
  icon,
}: {
  href: string;
  label: string;
  active: boolean;
  icon: IconSvgElement;
}) {
  return (
    <Link
      prefetch={false}
      href={route(href)}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex h-14 flex-col items-center justify-center gap-1 outline-none transition-colors duration-(--duration-hover) focus-visible:bg-muted",
        active ? "text-primary" : "text-muted-foreground active:text-foreground",
      )}
    >
      <HugeiconsIcon
        icon={icon}
        strokeWidth={active ? 2.25 : 1.75}
        className="size-5"
        aria-hidden="true"
      />
      <span
        className={cn("max-w-full truncate px-1 text-2xs leading-none", active && "font-medium")}
      >
        {label}
      </span>
    </Link>
  );
}
