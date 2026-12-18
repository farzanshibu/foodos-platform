/**
 * SOT: today-board, overview-page, today-gating, today-date
 * WHAT   The overview: today's date, the branch it is about, the setup checklist while there is
 *        setup left, and one card per live number the viewer is allowed to watch.
 * WHY    A supervisor's first screen. Every number on it lives on another page already; this
 *        page exists so nobody has to open six pages to learn that one of them needs them.
 *        It is also where a member on no station lands, so for them it says so first, and what
 *        puts them on one.
 * HOW    A card is rendered only when the viewer could open its page - the same `navFor` entry
 *        the sidebar draws, which already answered rank, station and plan - AND holds the read
 *        its query makes. A card that fails either is absent, not disabled, so the grid closes
 *        up around it. Every href is the registry's, from that entry; none is typed here.
 * HOW    The date is read in the browser (the server does not know the viewer's day), through
 *        useSyncExternalStore so the server render and hydration agree on the plain title and
 *        the date arrives straight after. It re-reads each minute, so a tab left open across
 *        midnight moves to the new day, and so does the sales range built from it.
 * WHERE  apps/web/src/features/today/kpi-cards.tsx, apps/web/src/features/today/setup-checklist.tsx,
 *        apps/web/src/components/shell-context.tsx, apps/web/src/app/(dashboard)/today/page.tsx
 */
"use client";

import type { OutputOf } from "@foodos/contracts";
import {
  can,
  isStationGated,
  type NavEntryAccess,
  type OperationOf,
  OVERVIEW,
  type Permission,
  type ResourceKey,
  STATIONS,
} from "@foodos/registry";
import { Alert, AlertDescription, AlertTitle } from "@foodos/ui/alert";
import { useViewer } from "@foodos/ui/viewer";
import { InformationCircleIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState, useSyncExternalStore } from "react";

import { OVERVIEW_ICON } from "@/components/nav-link";
import { openEntry, useShell } from "@/components/shell-context";
import { BranchPicker } from "@/features/manage/branch-picker";
import { Empty, PageShell } from "@/features/manage/page-shell";
import {
  type Day,
  LateTicketsCard,
  OpenOrdersCard,
  OverdueRequestsCard,
  PlacesCard,
  SalesCard,
  UnrepliedReviewsCard,
} from "@/features/today/kpi-cards";
import { SetupChecklist, setupStepsFor } from "@/features/today/setup-checklist";

type Branch = OutputOf<"branch", "read">["items"][number];

const MINUTE_MS = 60_000;

function subscribeMinute(onChange: () => void): () => void {
  const timer = window.setInterval(onChange, MINUTE_MS);
  return () => {
    window.clearInterval(timer);
  };
}

/** The local calendar day as "YYYY-M-D" - a string, so the store's snapshot is stable. */
function readDayKey(): string {
  const now = new Date();
  return `${String(now.getFullYear())}-${String(now.getMonth())}-${String(now.getDate())}`;
}

/** Local midnight on the given day, and the one after it. */
function dayOf(key: string): Day | null {
  const [year, month, date] = key.split("-").map(Number);
  if (year === undefined || month === undefined || date === undefined) return null;
  return { from: new Date(year, month, date), to: new Date(year, month, date + 1) };
}

function useToday(): Day | null {
  const key = useSyncExternalStore(subscribeMinute, readDayKey, () => null);
  return key === null ? null : dayOf(key);
}

const DATE_FORMAT = new Intl.DateTimeFormat(undefined, {
  weekday: "long",
  day: "numeric",
  month: "long",
});

const capitalised = (word: string): string => `${word.charAt(0).toUpperCase()}${word.slice(1)}`;

/** The page each card leads to, or null when the card is not this viewer's to see. */
type Watchable = Readonly<
  Record<"orders" | "kitchen" | "requests" | "places" | "sales" | "reviews", NavEntryAccess | null>
>;

/**
 * Each card needs the page it opens (rank, station and plan, as the sidebar decided) AND the
 * read its query makes. Either missing and the card is not rendered.
 */
function watchableFor(
  nav: readonly NavEntryAccess[],
  permissions: readonly Permission[],
): Watchable {
  const gated = <K extends ResourceKey>(resource: K, operation: OperationOf<K>) =>
    can(permissions, resource, operation) ? openEntry(nav, resource) : null;
  return {
    orders: gated("order", "read"),
    kitchen: gated("kitchenTicket", "read"),
    requests: gated("serviceRequest", "read"),
    places: gated("place", "read"),
    sales: gated("analytics", "read"),
    reviews: gated("review", "read"),
  };
}

export function TodayBoard({ branches }: { branches: Branch[] }) {
  const { nav, stations } = useShell();
  const { permissions, role } = useViewer();
  const [branchId, setBranchId] = useState(branches[0]?.id ?? "");
  const day = useToday();

  const pages = watchableFor(nav, permissions);
  const setup = setupStepsFor(nav, permissions);
  const { reviews, ...perBranch } = pages;
  const branchScoped = Object.values(perBranch).some((page) => page !== null);
  const unrostered = isStationGated(role) && stations.length === 0;

  return (
    <PageShell
      title={day === null ? OVERVIEW.label : `${OVERVIEW.label} · ${DATE_FORMAT.format(day.from)}`}
      description="What needs somebody right now, across the floor, the pass and the till."
      action={
        branchScoped ? (
          <BranchPicker branches={branches} value={branchId} onChange={setBranchId} />
        ) : undefined
      }
    >
      {unrostered ? <NoStationYet /> : null}
      <SetupChecklist pages={setup} />
      {branchScoped || reviews !== null ? (
        <LiveNumbers pages={pages} branchId={branchId} day={day} />
      ) : setup.size > 0 || unrostered ? null : (
        <NothingToWatch />
      )}
    </PageShell>
  );
}

/** The cards this viewer may watch, in one grid that closes up around the ones they may not. */
function LiveNumbers({
  pages,
  branchId,
  day,
}: {
  pages: Watchable;
  branchId: string;
  day: Day | null;
}) {
  const { orders, kitchen, requests, places, sales, reviews } = pages;
  return (
    <section aria-label="Live numbers" className="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-3">
      {orders === null ? null : (
        <OpenOrdersCard href={orders.href} label={orders.label} branchId={branchId} />
      )}
      {kitchen === null ? null : (
        <LateTicketsCard href={kitchen.href} label={kitchen.label} branchId={branchId} />
      )}
      {requests === null ? null : (
        <OverdueRequestsCard href={requests.href} label={requests.label} branchId={branchId} />
      )}
      {places === null ? null : (
        <PlacesCard href={places.href} label={places.label} branchId={branchId} />
      )}
      {sales === null ? null : (
        <SalesCard href={sales.href} label={sales.label} branchId={branchId} day={day} />
      )}
      {reviews === null ? null : <UnrepliedReviewsCard href={reviews.href} label={reviews.label} />}
    </section>
  );
}

/**
 * Why a member is looking at the overview instead of a station's page: nobody has put them on
 * one. Said in the registry's own station names, with what fixes it.
 */
function NoStationYet() {
  return (
    <Alert variant="info">
      <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={2} />
      <AlertTitle>You are not on a station yet</AlertTitle>
      <AlertDescription>
        Once a manager puts you on one - {STATIONS.map(capitalised).join(", ")} - its page opens
        first when you sign in, and its live numbers appear here.
      </AlertDescription>
    </Alert>
  );
}

/** A real empty state, for a grant that may watch nothing and set up nothing. */
function NothingToWatch() {
  return (
    <Empty
      icon={OVERVIEW_ICON}
      title="Nothing to watch here yet"
      detail="The pages your role can open are in the menu. Numbers you are allowed to watch will appear here."
    />
  );
}
