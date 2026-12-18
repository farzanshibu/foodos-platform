/**
 * SOT: sidebar, app-sidebar, nav-ui, locked-nav, plan-badge-usage, sidebar-nudge,
 *      nav-active-state, sidebar-overview
 * WHAT   The navigation, with the plan half of each item's access actually rendered - and
 *        the one nudge card the whole app is allowed.
 * WHY    `navAccess` returns {visible, locked} and the sidebar used only `visible`, so an
 *        item the plan does not include looked exactly like one it does. Clicking it hit
 *        the layout's redirect and dropped the user on /billing with no explanation. A
 *        locked item is an upgrade prompt; hiding the difference wastes both the prompt and
 *        the click.
 * WHY    The nudge lives here because it sits above the account menu where eyes already go.
 *        Its copy arrives fully composed from the layout's registry derivations - trial
 *        length, next tier, real yearly savings - so this file cannot invent a number. It is
 *        null on the top plan and simply does not render.
 * WHY    Sections come from NAV_GROUPS, which the registry derives from the group each
 *        resource declares. A hand-written section list beside a derived nav is the second
 *        source of truth the registry exists to prevent.
 * HOW    The kit's sidebar: `collapsible="icon"` folds to a rail of group glyphs on a laptop
 *        and becomes a sheet on a phone by itself. The header and footer stay pinned while
 *        the nav scrolls between them, so the plan and the account never fall below the fold.
 * HOW    The overview (the registry's OVERVIEW) is pinned above the first group, so the way
 *        back to the day's summary is always the top row, whichever groups the grant sees.
 * HOW    This file stays a server component; the parts that need the URL or the sidebar's
 *        open state (NavSection, NavLink, OverviewLink, UserMenu) are the client leaves.
 * WHERE  packages/registry/src/derive.ts (navFor, NAV_GROUPS), apps/web/src/app/(dashboard)/layout.tsx
 */
import type { NavEntryAccess, OrgRole, PlanKey } from "@foodos/registry";
import { Button } from "@foodos/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@foodos/ui/card";
import { PlanBadge } from "@foodos/ui/plan-badge";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuItem,
  SidebarRail,
} from "@foodos/ui/sidebar";
import { ArrowUpRight01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import Link from "next/link";
import { OverviewLink } from "@/components/nav-link";
import { billingHref, route, sectionsOf } from "@/components/nav-links";
import { NavSection } from "@/components/nav-section";
import { UserMenu } from "@/components/sign-out-button";

export type SidebarNudge = { readonly title: string; readonly detail: string | null };

export function AppSidebar({
  items,
  plan,
  role,
  nudge,
}: {
  items: readonly NavEntryAccess[];
  plan: PlanKey;
  role: OrgRole;
  nudge: SidebarNudge | null;
}) {
  const billing = items.find((item) => item.href === billingHref) ?? null;

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <div className="flex h-12 items-center gap-2.5 px-1.5 group-data-[collapsible=icon]:px-0">
          <span aria-hidden="true" className="size-8 shrink-0 rounded-xl bg-primary" />
          <span className="flex min-w-0 flex-1 items-center justify-between gap-2 group-data-[collapsible=icon]:hidden">
            <span className="truncate font-heading font-semibold text-base tracking-tight">
              FoodOS
            </span>
            <PlanBadge plan={plan} />
          </span>
        </div>
      </SidebarHeader>

      <SidebarContent>
        <nav aria-label="Main">
          {/* The overview sits above every group, on its own, because it is where the day
              starts for everyone the guard lets in - not a page inside one of the sections. */}
          <SidebarGroup className="pb-0">
            <SidebarMenu>
              <OverviewLink />
            </SidebarMenu>
          </SidebarGroup>
          <SidebarGroup>
            <SidebarMenu>
              {sectionsOf(items).map((section, index) => (
                <NavSection
                  key={section.group ?? "_"}
                  group={section.group}
                  items={section.items}
                  first={index === 0}
                />
              ))}
            </SidebarMenu>
          </SidebarGroup>
        </nav>
      </SidebarContent>

      <SidebarFooter>
        {nudge === null ? null : (
          <Card size="sm" className="group-data-[collapsible=icon]:hidden">
            <CardHeader>
              <CardTitle>{nudge.title}</CardTitle>
              {nudge.detail === null ? null : <CardDescription>{nudge.detail}</CardDescription>}
            </CardHeader>
            {billingHref === undefined ? null : (
              <CardContent>
                <Button
                  size="sm"
                  className="w-full"
                  render={<Link prefetch={false} href={route(billingHref)} />}
                >
                  See plans
                  <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={2} data-icon="inline-end" />
                </Button>
              </CardContent>
            )}
          </Card>
        )}
        <SidebarMenu>
          <SidebarMenuItem>
            <UserMenu role={role} plan={plan} billing={billing} />
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
