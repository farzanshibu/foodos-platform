/**
 * SOT: sign-out, logout-button, end-session-ui, user-menu, sidebar-account
 * WHAT   The account menu at the foot of the sidebar - who you are here as, your plan, the
 *        way to billing - and the one control that ends a staff session.
 * WHY    The auth client could sign out, but no screen offered it: the only way to stop being
 *        an owner was to clear cookies. That also made the customer view impossible to test
 *        from the same browser, because staff identity wins over a guest ticket.
 * WHY    Rank is shown in the registry's own words because it is what explains a missing
 *        control. It lives in the menu rather than the header so a phone's header keeps room
 *        for the page name; on a phone the sidebar sheet carries this menu.
 * HOW    Signs out through the auth client, then does a full navigation to /sign-in rather
 *        than a router push, so every server-rendered page and the cached viewer context are
 *        dropped with the cookie instead of lingering on screen. The menu item returns that
 *        promise, so it shows as pending until the page leaves.
 * HOW    Billing appears only when the caller passes the registry's billing entry, i.e. when
 *        `navFor` already decided this role may see it.
 * WHERE  apps/web/src/components/sidebar.tsx, apps/web/src/components/command-palette-body.tsx
 */
"use client";

import { signOut } from "@foodos/auth/client";
import { type NavEntryAccess, type OrgRole, PLANS, type PlanKey } from "@foodos/registry";
import { Avatar, AvatarFallback } from "@foodos/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@foodos/ui/dropdown-menu";
import { PlanBadge } from "@foodos/ui/plan-badge";
import { SidebarMenuButton, useSidebar } from "@foodos/ui/sidebar";
import { CreditCardIcon, Logout01Icon, UnfoldMoreIcon, UserIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import Link from "next/link";

import { route } from "@/components/nav-links";

/** The one way a staff session ends - the account menu and the command palette both call it. */
export async function leave(): Promise<void> {
  try {
    await signOut();
  } finally {
    window.location.assign("/sign-in");
  }
}

export function UserMenu({
  role,
  plan,
  billing,
}: {
  readonly role: OrgRole;
  readonly plan: PlanKey;
  readonly billing: NavEntryAccess | null;
}) {
  const { isMobile, state } = useSidebar();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<SidebarMenuButton size="lg" tooltip="Account" aria-label="Account menu" />}
      >
        <Avatar>
          <AvatarFallback>
            <HugeiconsIcon icon={UserIcon} strokeWidth={2} />
          </AvatarFallback>
        </Avatar>
        <span className="grid min-w-0 flex-1 text-left leading-tight">
          <span className="truncate font-medium capitalize">{role}</span>
          <span className="truncate text-muted-foreground text-xs">{PLANS[plan].label} plan</span>
        </span>
        <HugeiconsIcon icon={UnfoldMoreIcon} strokeWidth={2} className="ml-auto" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side={isMobile ? "top" : state === "collapsed" ? "right" : "top"}
        align={isMobile || state !== "collapsed" ? "start" : "end"}
        className="min-w-56"
      >
        <DropdownMenuGroup>
          <DropdownMenuLabel className="flex items-center justify-between gap-2">
            <span>
              Signed in as <span className="font-medium text-foreground capitalize">{role}</span>
            </span>
            <PlanBadge plan={plan} />
          </DropdownMenuLabel>
        </DropdownMenuGroup>
        {billing === null ? null : (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem render={<Link prefetch={false} href={route(billing.href)} />}>
                <HugeiconsIcon icon={CreditCardIcon} strokeWidth={2} />
                {billing.label}
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem variant="destructive" onSelect={leave}>
            <HugeiconsIcon icon={Logout01Icon} strokeWidth={2} />
            Sign out
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
