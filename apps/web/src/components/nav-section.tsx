/**
 * SOT: nav-section, sidebar-group, collapsible-nav, nav-group-state, nav-flyout
 * WHAT   One sidebar group: an accent heading that folds its rows away, or - with the sidebar
 *        collapsed to icons - a single glyph that opens the group's rows beside it.
 * WHY    The registry derives every group, and a full owner sees all of them. Folding keeps a
 *        twenty-item nav a screenful of headings rather than a scroll, while every page stays
 *        one click away. Collapsed to icons, a fold would hide its rows entirely, so the
 *        group becomes a flyout menu instead of a dead button.
 * HOW    A group opens by default when it holds the current page, or when it is the first
 *        group, so the page you are on is never hidden and a new visit is not a wall of
 *        closed headings. Navigating into a group opens it, even if it was folded, and it
 *        stays open after you leave, so the rows you just used do not slide away under the
 *        cursor. The choice lives in component state, which the layout keeps across
 *        navigations; it
 *        is not read back from storage after paint, because that re-folds the sidebar under
 *        the cursor on every load.
 * WHERE  apps/web/src/components/sidebar.tsx, apps/web/src/components/nav-link.tsx
 */
"use client";

import type { NavEntryAccess } from "@foodos/registry";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@foodos/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@foodos/ui/dropdown-menu";
import { SidebarMenuButton, SidebarMenuItem, SidebarMenuSub, useSidebar } from "@foodos/ui/sidebar";
import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { usePathname } from "next/navigation";
import { useState } from "react";

import { groupIcon, NavFlyoutItem, NavLink, NavTopLink } from "@/components/nav-link";
import { entryForPath } from "@/components/nav-links";

export function NavSection({
  group,
  items,
  first,
}: {
  group: string | null;
  items: readonly NavEntryAccess[];
  first: boolean;
}) {
  const pathname = usePathname();
  const { state, isMobile } = useSidebar();
  const current = entryForPath(pathname)?.resource ?? null;
  const holdsCurrent = items.some((item) => item.resource === current);

  const [chosen, setChosen] = useState<boolean | null>(holdsCurrent ? true : null);
  const [heldCurrent, setHeldCurrent] = useState(holdsCurrent);
  // Arriving in this group opens it, whatever was chosen before, and leaving keeps it open.
  if (holdsCurrent !== heldCurrent) {
    setHeldCurrent(holdsCurrent);
    if (holdsCurrent) setChosen(true);
  }
  const open = chosen ?? (holdsCurrent || first);

  if (group === null) {
    return items.map((item) => (
      <NavTopLink key={item.href} item={item} current={item.resource === current} />
    ));
  }

  if (state === "collapsed" && !isMobile) {
    return (
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<SidebarMenuButton isActive={holdsCurrent} tooltip={group} />}
          >
            <HugeiconsIcon icon={groupIcon(group)} strokeWidth={2} />
            <span>{group}</span>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="right" align="start" className="w-auto min-w-52">
            <DropdownMenuGroup>
              <DropdownMenuLabel>{group}</DropdownMenuLabel>
              {items.map((item) => (
                <NavFlyoutItem key={item.href} item={item} current={item.resource === current} />
              ))}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    );
  }

  return (
    <Collapsible
      open={open}
      onOpenChange={(next) => {
        setChosen(next);
      }}
      render={<SidebarMenuItem />}
    >
      <CollapsibleTrigger render={<SidebarMenuButton />}>
        {/* The accent heading: a group is a place to look, its rows are where you go. */}
        <HugeiconsIcon icon={groupIcon(group)} strokeWidth={2} className="text-primary" />
        <span className="truncate font-medium text-primary">{group}</span>
        <HugeiconsIcon
          icon={ArrowRight01Icon}
          strokeWidth={2}
          className="ml-auto transition-transform duration-(--duration-hover) group-data-open/menu-button:rotate-90"
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <SidebarMenuSub>
          {items.map((item) => (
            <NavLink key={item.href} item={item} current={item.resource === current} />
          ))}
        </SidebarMenuSub>
      </CollapsibleContent>
    </Collapsible>
  );
}
