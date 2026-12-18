/**
 * SOT: dashboard-layout, route-guard, nav-gate, the-gap, over-plan-banner-mount,
 *      upgrade-modal-mount, sidebar-nudge, denied-redirect, shell-context-mount
 * WHAT   The guard for the gap the gateway cannot cover - and the one place the plan's
 *        product surfaces are computed and mounted.
 * WHY    A page that renders a third-party widget - Autumn's pricing table, an embedded
 *        provider component - makes no tRPC call, so no envelope is ever built and the URL
 *        is otherwise open. This layout applies the same registry rules to the route.
 * WHY    Over-plan state, the upgrade modal and the sidebar nudge are derived here because
 *        this is the only component every page passes through: computed once per
 *        navigation, they cannot disagree between pages or make their own billing calls.
 * HOW    proxy.ts sets x-pathname; the registry maps path to resource; the same functions
 *        the gateway uses decide whether to render. A page the grant may not see sends the
 *        person to their own start page (`homeFor`) with `?denied=<resource>`, which
 *        DeniedNotice turns into one sentence; a page the plan does not include sends them to
 *        billing to see why. `homeFor` only answers with a page `navFor` shows unlocked, or
 *        the overview, which no resource owns, so the guard can never bounce somebody home
 *        to a page it would refuse again. The nudge is composed from registry
 *        derivations only - next plan, trial offer, yearly savings - so no copy here can
 *        quote a price or a length the registry does not declare.
 * HOW    The frame is the kit's SidebarProvider: AppSidebar (a rail on a laptop, a sheet on a
 *        phone), then SidebarInset holding the bar, the over-plan banner and the page. `navFor`
 *        is computed once here and is the only thing the sidebar, the phone bar, the command
 *        palette and the overview read - the last two through ShellProvider, beside the
 *        viewer's stations and user id, which the kit's viewer context does not carry.
 * HOW    Cache Components: the exported layout is static and prerenders a skeleton frame that
 *        is served instantly; everything that reads the request (session, entitlements, the
 *        sidebar's collapse cookie) streams in behind one Suspense boundary. The guard still
 *        runs before any page content renders, because the page is a child of the guarded
 *        shell, not a sibling of it.
 */
import { identify } from "@foodos/auth";
import {
  type Grant,
  homeFor,
  navAccess,
  navFor,
  PLANS,
  type PlanKey,
  permissionsFor,
  planOverages,
  resourceForPath,
  trialOffer,
  yearlySavings,
} from "@foodos/registry";
import { OverPlanBanner } from "@foodos/ui/over-plan-banner";
import { SidebarInset, SidebarProvider } from "@foodos/ui/sidebar";
import { ViewerProvider } from "@foodos/ui/viewer";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { DashboardSkeleton } from "@/components/dashboard-skeleton";
import { DeniedNotice } from "@/components/denied-notice";
import { MobileNav } from "@/components/mobile-nav";
import { DENIED_PARAM, route } from "@/components/nav-links";
import { ShellProvider } from "@/components/shell-context";
import { AppSidebar } from "@/components/sidebar";
import { Topbar } from "@/components/topbar";
import { AppUpgradeModal } from "@/features/billing/upgrade-modal";
import { gatewayDeps } from "@/gateway/deps";

/** What the sidebar card says. Null means say nothing at all. */
type Nudge = { readonly title: string; readonly detail: string | null };

function nudgeFor(plan: PlanKey): Nudge | null {
  // Top of the ladder: nothing left to sell, so not even a muted line.
  const offer = trialOffer(plan);
  if (offer === null) return null;
  const savings = yearlySavings(offer.plan);
  const detail =
    savings === null
      ? null
      : `${PLANS[offer.plan].label} is $${String(savings)} cheaper billed yearly.`;
  return {
    title: `Try ${PLANS[offer.plan].label} free for ${String(offer.days)} days`,
    detail,
  };
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<DashboardSkeleton />}>
      <GuardedShell>{children}</GuardedShell>
    </Suspense>
  );
}

/** The sidebar's own cookie, read on the server so a collapsed rail renders collapsed. */
const SIDEBAR_COOKIE = "sidebar_state";

async function GuardedShell({ children }: { children: React.ReactNode }) {
  const requestHeaders = await headers();
  const identity = await identify(requestHeaders);

  if (!identity) redirect("/sign-in");

  const entitlements = await gatewayDeps.entitlements(identity.orgId);
  /**
   * Rank and roster together. `identify` read both off the membership row, and every gate
   * below takes the pair, so a page guard, a sidebar entry and the gateway itself all answer
   * the station question from the same grant instead of three of them answering half of it.
   */
  const grant: Grant = { role: identity.role, stations: identity.stations };
  const permissions = permissionsFor(grant);

  const pathname = requestHeaders.get("x-pathname") ?? "/";
  const resource = resourceForPath(pathname);
  if (resource) {
    const access = navAccess(resource, grant, entitlements);
    if (!access.visible) {
      redirect(route(`${homeFor(grant, entitlements)}?${DENIED_PARAM}=${resource}`));
    }
    if (access.locked) redirect(`/billing?locked=${resource}`);
  }

  const nav = navFor(grant, entitlements);
  const sidebarOpen = (await cookies()).get(SIDEBAR_COOKIE)?.value !== "false";

  return (
    <ViewerProvider value={{ entitlements, permissions, role: identity.role }}>
      <ShellProvider value={{ nav, stations: identity.stations, userId: identity.userId }}>
        <AppUpgradeModal current={entitlements.plan} />
        {/* Its own boundary: the notice reads the query string, and nothing else should wait
            on that. */}
        <Suspense fallback={null}>
          <DeniedNotice />
        </Suspense>
        {/* The rail renders in whatever state it was left, from the cookie the sidebar writes,
            so the server and the first client paint agree and nothing moves. */}
        <SidebarProvider defaultOpen={sidebarOpen}>
          <AppSidebar
            items={nav}
            plan={entitlements.plan}
            role={identity.role}
            nudge={nudgeFor(entitlements.plan)}
          />
          <SidebarInset className="min-w-0">
            <Topbar />
            {/* Under the bar rather than above it, so it scrolls away once it has been read
                instead of permanently costing a row of a phone's screen. */}
            <OverPlanBanner rows={planOverages(entitlements).map((row) => row.label)} />
            <div className="flex min-w-0 flex-1 flex-col px-4 py-6 md:px-8 md:py-8">{children}</div>
          </SidebarInset>
          {/* The same access decisions the sidebar made, rendered where a thumb can reach -
              station first for somebody who works one post. */}
          <MobileNav items={nav} role={identity.role} stations={identity.stations} />
        </SidebarProvider>
      </ShellProvider>
    </ViewerProvider>
  );
}
