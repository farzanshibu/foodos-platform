/**
 * SOT: nav-link, sidebar-link, active-nav-item, nav-icons, locked-nav-item, overview-link
 * WHAT   One row of the sidebar: label, current-page marking, and the lock a plan puts on it -
 *        plus the one map from a registry resource to the glyph the shell draws for it, and
 *        the pinned overview row that sits above every group.
 * WHY    Split out of the sidebar because knowing the current page needs `usePathname`, and
 *        that would drag the whole nav - and the registry derivations behind it - into the
 *        client bundle. This is the smallest thing that has to be a client component.
 * WHY    The current page is marked three ways - the filled row, a larger filled point on the
 *        guide line, and `aria-current` - so it survives greyscale and a screen reader.
 * WHY    A locked item is still a link: it points at billing with `?locked=<resource>`, which
 *        the billing page reads to render that resource's own upgrade copy. It is not
 *        `aria-disabled`, because it goes somewhere useful.
 * HOW    Icons are keyed by ResourceKey, so a typo or a removed resource fails the build; a
 *        resource with no entry gets the neutral glyph rather than nothing. The icon is the
 *        only thing decided here - labels, hrefs, order and groups all come from the registry.
 * HOW    The overview is not a resource, so it has no nav entry to derive from: its label and
 *        path are the registry's OVERVIEW, and only its glyph is chosen here, once, for the
 *        sidebar, the phone bar and the command palette alike.
 * WHERE  apps/web/src/components/nav-section.tsx, apps/web/src/components/mobile-nav.tsx
 */
"use client";

import { NAV_ITEMS, type NavEntryAccess, OVERVIEW, type ResourceKey } from "@foodos/registry";
import { DropdownMenuItem } from "@foodos/ui/dropdown-menu";
import { cn } from "@foodos/ui/lib/utils";
import {
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  useSidebar,
} from "@foodos/ui/sidebar";
import {
  Analytics01Icon,
  ChefHatIcon,
  CouponPercentIcon,
  CreditCardIcon,
  DashboardSquare01Icon,
  Dish01Icon,
  Folder01Icon,
  Home01Icon,
  IdCardLanyardIcon,
  Layers01Icon,
  LoyaltyCardIcon,
  Megaphone01Icon,
  MenuRestaurantIcon,
  Notification01Icon,
  PaintBoardIcon,
  QrCodeIcon,
  ReceiptTextIcon,
  RestaurantTableIcon,
  ScrollTextIcon,
  ServingFoodIcon,
  SlidersHorizontalIcon,
  SquareLock02Icon,
  StarIcon,
  Store01Icon,
  StoreLocation01Icon,
  TablePropertiesIcon,
  TagsIcon,
  Tick02Icon,
  UserGroupIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { billingHref, isCurrent, route } from "@/components/nav-links";

const NAV_ICONS: Readonly<Partial<Record<ResourceKey, IconSvgElement>>> = {
  order: ReceiptTextIcon,
  kitchenTicket: ChefHatIcon,
  place: RestaurantTableIcon,
  serviceRequest: ServingFoodIcon,
  menu: MenuRestaurantIcon,
  menuCategory: TagsIcon,
  menuItem: Dish01Icon,
  menuModifier: SlidersHorizontalIcon,
  combo: Layers01Icon,
  customer: UserGroupIcon,
  review: StarIcon,
  loyalty: LoyaltyCardIcon,
  promotion: Megaphone01Icon,
  coupon: CouponPercentIcon,
  analytics: Analytics01Icon,
  restaurant: Store01Icon,
  member: IdCardLanyardIcon,
  branch: StoreLocation01Icon,
  parameterDefinition: TablePropertiesIcon,
  qrCode: QrCodeIcon,
  cardDesign: PaintBoardIcon,
  auditLog: ScrollTextIcon,
  requestType: Notification01Icon,
  billing: CreditCardIcon,
  project: Folder01Icon,
};

export function navIcon(resource: ResourceKey): IconSvgElement {
  return NAV_ICONS[resource] ?? DashboardSquare01Icon;
}

/**
 * A group is drawn with the glyph of its first item in registry order - over the whole nav,
 * not the viewer's slice of it - so a group looks the same to every role that can see it.
 */
export function groupIcon(group: string): IconSvgElement {
  const first = NAV_ITEMS.find((item) => item.group === group);
  return first === undefined ? DashboardSquare01Icon : navIcon(first.resource);
}

/** The overview's glyph, wherever the shell draws a way back to it. */
export const OVERVIEW_ICON: IconSvgElement = Home01Icon;

/** Where a row goes: its page, or billing with the reason when the plan does not include it. */
export function hrefOf(item: NavEntryAccess): string {
  return item.locked && billingHref !== undefined
    ? `${billingHref}?locked=${item.resource}`
    : item.href;
}

function LockMark() {
  return (
    <>
      <HugeiconsIcon icon={SquareLock02Icon} strokeWidth={2} className="ml-auto" />
      <span className="sr-only">Not included in your plan</span>
    </>
  );
}

/** Closes the phone's sheet once a row is chosen; on a laptop the sidebar stays put. */
function useCloseOnNavigate(): () => void {
  const { isMobile, setOpenMobile } = useSidebar();
  return () => {
    if (isMobile) setOpenMobile(false);
  };
}

/** A row under a group heading, sitting on the group's guide line. */
export function NavLink({ item, current }: { item: NavEntryAccess; current: boolean }) {
  const close = useCloseOnNavigate();

  return (
    <SidebarMenuSubItem>
      {/* The point on the guide line. Not colour alone: the current one is also larger and
          filled, and the ring in the sidebar's own colour cuts the line around it. */}
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute top-1/2 left-[-10.5px] -translate-x-1/2 -translate-y-1/2 rounded-full transition-all duration-(--duration-hover)",
          current
            ? "size-2 bg-primary ring-4 ring-sidebar"
            : "size-1.5 bg-border-strong group-hover/menu-sub-item:bg-primary/60",
        )}
      />
      <SidebarMenuSubButton
        isActive={current}
        aria-current={current ? "page" : undefined}
        onClick={close}
        // Each prefetch of a dynamic page is a server render, and each server instance holds
        // its own bus connection; a free-tier bus caps those, so nav links load on click.
        render={<Link prefetch={false} href={route(hrefOf(item))} />}
      >
        <span className={cn("truncate", item.locked && !current && "text-muted-foreground")}>
          {item.label}
        </span>
        {item.locked ? <LockMark /> : null}
      </SidebarMenuSubButton>
    </SidebarMenuSubItem>
  );
}

/** A row the registry put in no group: a top-level entry with its own glyph. */
export function NavTopLink({ item, current }: { item: NavEntryAccess; current: boolean }) {
  const close = useCloseOnNavigate();

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={current}
        tooltip={item.label}
        aria-current={current ? "page" : undefined}
        onClick={close}
        render={<Link prefetch={false} href={route(hrefOf(item))} />}
      >
        <HugeiconsIcon icon={navIcon(item.resource)} strokeWidth={2} />
        <span className="truncate">{item.label}</span>
        {item.locked ? <LockMark /> : null}
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

/**
 * The overview, pinned above every group. Not a NavTopLink: it has no resource, no lock and no
 * group, and it is open to every grant the layout lets in.
 */
export function OverviewLink() {
  const close = useCloseOnNavigate();
  const current = isCurrent(usePathname(), OVERVIEW.href);

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={current}
        tooltip={OVERVIEW.label}
        aria-current={current ? "page" : undefined}
        onClick={close}
        render={<Link prefetch={false} href={route(OVERVIEW.href)} />}
      >
        <HugeiconsIcon icon={OVERVIEW_ICON} strokeWidth={2} />
        <span className="truncate font-medium">{OVERVIEW.label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

/** A row in a collapsed group's flyout, where there is no guide line to sit on. */
export function NavFlyoutItem({ item, current }: { item: NavEntryAccess; current: boolean }) {
  return (
    <DropdownMenuItem
      aria-current={current ? "page" : undefined}
      render={<Link prefetch={false} href={route(hrefOf(item))} />}
    >
      <HugeiconsIcon icon={navIcon(item.resource)} strokeWidth={2} />
      <span className={cn("truncate", current && "font-medium")}>{item.label}</span>
      {item.locked ? (
        <LockMark />
      ) : current ? (
        <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} className="ml-auto" />
      ) : null}
    </DropdownMenuItem>
  );
}
