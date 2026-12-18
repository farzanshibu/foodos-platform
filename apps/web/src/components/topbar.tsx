/**
 * SOT: topbar, app-header, page-title, mobile-header, breadcrumb
 * WHAT   The bar above every dashboard page: the sidebar toggle, where you are, the search
 *        that opens the command palette, and the theme switch.
 * WHY    A phone has no sidebar on screen, so without this there is nothing naming the
 *        current page or opening the nav. On a laptop it gives the content column a top edge,
 *        which is what stops a dense table from starting flush against the window.
 * WHY    The theme switch lives here, not in the account menu: a menu closes on Tab, so a
 *        three-way switch inside one could not be reached from the keyboard. Dim is what a
 *        pass tablet wants after dark, and the choice is per device.
 * HOW    The breadcrumb comes from the registry entry for the current path - its group, then
 *        its label - so it cannot disagree with the nav item that got you here. The overview is
 *        named by the registry's OVERVIEW, and any other route the registry does not own falls
 *        back to the product name rather than inventing one.
 * HOW    `data-shell="topbar"` is the hook station mode hides the bar by, and the theme switch
 *        sits in a slot the command palette presses, so a theme chosen from the palette
 *        goes through the switch's own handler and the switch shows it - do not rename either.
 * WHERE  packages/registry/src/derive.ts (NAV_ITEMS), apps/web/src/components/sidebar.tsx,
 *        apps/web/src/components/command-palette.tsx
 */
"use client";

import { OVERVIEW } from "@foodos/registry";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@foodos/ui/breadcrumb";
import { Separator } from "@foodos/ui/separator";
import { SidebarTrigger } from "@foodos/ui/sidebar";
import { usePathname } from "next/navigation";

import { CommandPalette } from "@/components/command-palette";
import { entryForPath, isCurrent } from "@/components/nav-links";
import { ThemeToggle } from "@/features/table/theme";

export function Topbar() {
  const pathname = usePathname();
  const entry = entryForPath(pathname);
  const title = isCurrent(pathname, OVERVIEW.href)
    ? OVERVIEW.label
    : entry === null
      ? "FoodOS"
      : entry.label;

  return (
    <header
      data-shell="topbar"
      className="sticky top-0 z-20 flex h-14 shrink-0 items-center gap-2 border-border border-b bg-background/80 px-4 backdrop-blur-xl backdrop-saturate-150 md:px-6"
    >
      <SidebarTrigger className="-ml-1" />
      <Separator
        orientation="vertical"
        className="mr-1 data-vertical:h-4 data-vertical:self-center"
      />
      <Breadcrumb className="min-w-0 flex-1">
        <BreadcrumbList className="flex-nowrap">
          {entry?.group === undefined ? null : (
            <>
              <BreadcrumbItem className="hidden md:inline-flex">{entry.group}</BreadcrumbItem>
              <BreadcrumbSeparator className="hidden md:block" />
            </>
          )}
          <BreadcrumbItem className="min-w-0">
            <BreadcrumbPage className="truncate font-medium">{title}</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>
      <CommandPalette />
      <ThemeToggle className="shrink-0" />
    </header>
  );
}
