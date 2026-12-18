/**
 * SOT: today-kpis, overview-cards, open-orders-kpi, late-tickets-kpi, overdue-requests-kpi,
 *      occupancy-kpi, today-sales-kpi, unreplied-reviews-kpi
 * WHAT   The six numbers the overview is made of - each one a card that reads one list through
 *        the block and links to the page where you act on it.
 * WHY    Each card owns its own query, so a card the viewer may not read is a card that is not
 *        rendered and a request that is never made: the gating lives in today-board.tsx and a
 *        card here never asks the question again. No card adds money or counts the server
 *        already counted - sales come from the insights report the Analytics page reads.
 * HOW    Counts are read off one page of the list (no contract returns a total), so a full page
 *        with more behind it says "100+" rather than pretending to be exact. Every card polls on
 *        the same interval; a card whose number means somebody is waiting turns the number to
 *        the destructive token, and says so in words too, so it survives greyscale.
 * WHERE  apps/web/src/features/today/today-board.tsx,
 *        apps/web/src/features/manage/analytics-dashboard.tsx (the same sales report)
 */
"use client";

import { placeHoldsAParty } from "@foodos/contracts";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@foodos/ui/card";
import { cn } from "@foodos/ui/lib/utils";
import { Skeleton } from "@foodos/ui/skeleton";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";

import { navIcon } from "@/components/nav-link";
import { route } from "@/components/nav-links";
import { STATUS_TONE } from "@/features/manage/place-words";
import { duration, money } from "@/features/table/money";
import { useTRPC } from "@/trpc/react";

/** How often the overview re-reads. Slower than a console: it is glanced at, not worked from. */
export const POLL_MS = 15_000;

/** The largest page every list here may ask for, and therefore the most a card can count. */
const PAGE = 100;

/** Optional branch scope, built conditionally so no `undefined` crosses the wire. */
function scoped(branchId: string): { branchId?: string } {
  return branchId === "" ? {} : { branchId };
}

/** "12", or "100+" when the page was full and there is more behind it. */
function countOf(count: number, nextCursor: string | null): string {
  return nextCursor === null ? String(count) : `${String(count)}+`;
}

type Tone = "calm" | "alert";

/** One number, its words, and the page it leads to. The whole card is the link. */
function KpiCard({
  href,
  icon,
  label,
  value,
  detail,
  tone = "calm",
  pending,
  failed,
}: {
  href: string;
  icon: IconSvgElement;
  label: string;
  value: string;
  detail: string;
  tone?: Tone;
  pending: boolean;
  failed: boolean;
}) {
  return (
    <Link
      prefetch={false}
      href={route(href)}
      className="group/kpi flex rounded-[min(var(--radius-4xl),24px)] outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <Card
        size="sm"
        className="flex-1 transition-shadow duration-(--duration-hover) group-hover/kpi:shadow-md group-hover/kpi:ring-foreground/15 motion-reduce:transition-none"
      >
        <CardHeader>
          <CardDescription className="flex min-w-0 items-center gap-1.5">
            <HugeiconsIcon icon={icon} strokeWidth={2} className="size-4 shrink-0" />
            <span className="truncate">{label}</span>
          </CardDescription>
          <CardTitle
            className={cn(
              "font-semibold text-2xl tabular-nums tracking-tight sm:text-3xl",
              tone === "alert" && !pending && !failed && "text-destructive",
            )}
          >
            {pending ? <Skeleton className="h-8 w-16" /> : failed ? "–" : value}
          </CardTitle>
        </CardHeader>
        <CardContent className="text-muted-foreground text-xs leading-snug">
          {pending ? (
            <Skeleton className="h-3 w-24" />
          ) : failed ? (
            "Could not load. Retrying."
          ) : (
            detail
          )}
        </CardContent>
      </Card>
    </Link>
  );
}

export type KpiProps = { readonly href: string; readonly label: string; readonly branchId: string };

/** New and in-progress orders. The two buckets overlap, so they are counted by id, once. */
export function OpenOrdersCard({ href, label, branchId }: KpiProps) {
  const trpc = useTRPC();
  const options = { refetchInterval: POLL_MS };
  const fresh = useQuery(
    trpc.order.list.queryOptions(
      { bucket: "new", limit: PAGE, cursor: null, ...scoped(branchId) },
      options,
    ),
  );
  const active = useQuery(
    trpc.order.list.queryOptions(
      { bucket: "active", limit: PAGE, cursor: null, ...scoped(branchId) },
      options,
    ),
  );

  const freshItems = fresh.data?.items ?? [];
  const open = new Set([...freshItems, ...(active.data?.items ?? [])].map((order) => order.id));
  const more = fresh.data?.nextCursor ?? active.data?.nextCursor ?? null;
  const inProgress = open.size - freshItems.length;

  return (
    <KpiCard
      href={href}
      icon={navIcon("order")}
      label={`Open ${label.toLowerCase()}`}
      value={countOf(open.size, more)}
      detail={
        open.size === 0
          ? "Nothing open right now."
          : `${String(freshItems.length)} new · ${String(inProgress)} in progress`
      }
      pending={fresh.isPending || active.isPending}
      failed={fresh.isError || active.isError}
    />
  );
}

/** Tickets past the kitchen's delay threshold. The pass is per branch, so it needs one. */
export function LateTicketsCard({ href, label, branchId }: KpiProps) {
  const trpc = useTRPC();
  const late = useQuery(
    trpc.kitchenTicket.list.queryOptions(
      { branchId, bucket: "delayed", limit: PAGE, cursor: null },
      { enabled: branchId !== "", refetchInterval: POLL_MS },
    ),
  );

  if (branchId === "") {
    return (
      <KpiCard
        href={href}
        icon={navIcon("kitchenTicket")}
        label={`Late in ${label.toLowerCase()}`}
        value="–"
        detail="No branch yet, so no pass to watch."
        pending={false}
        failed={false}
      />
    );
  }

  const items = late.data?.items ?? [];
  const oldest = items.reduce((max, ticket) => Math.max(max, ticket.ageSeconds), 0);

  return (
    <KpiCard
      href={href}
      icon={navIcon("kitchenTicket")}
      label={`Late in ${label.toLowerCase()}`}
      value={countOf(items.length, late.data?.nextCursor ?? null)}
      tone={items.length > 0 ? "alert" : "calm"}
      detail={
        items.length === 0
          ? "Nothing running late."
          : `Running late · oldest waiting ${duration(oldest)}`
      }
      pending={late.isPending}
      failed={late.isError}
    />
  );
}

/** Guest requests that have breached their SLA, out of everything still open. */
export function OverdueRequestsCard({ href, label, branchId }: KpiProps) {
  const trpc = useTRPC();
  const requests = useQuery(
    trpc.serviceRequest.list.queryOptions(
      { bucket: "active", limit: PAGE, cursor: null, mineOnly: false, ...scoped(branchId) },
      { refetchInterval: POLL_MS },
    ),
  );

  const items = requests.data?.items ?? [];
  const more = requests.data?.nextCursor ?? null;
  const overdue = items.filter((request) => request.slaBreached).length;
  const open = countOf(items.length, more);

  return (
    <KpiCard
      href={href}
      icon={navIcon("serviceRequest")}
      label={`Overdue ${label.toLowerCase()}`}
      value={overdue === 0 ? "0" : countOf(overdue, more)}
      tone={overdue > 0 ? "alert" : "calm"}
      detail={
        items.length === 0
          ? "No guest is waiting on anything."
          : overdue === 0
            ? `None overdue · ${open} open`
            : `Past their time · ${open} open`
      }
      pending={requests.isPending}
      failed={requests.isError}
    />
  );
}

/** How full the floor is. One floor-sized page, the same ceiling the places screen reads. */
export function PlacesCard({ href, label, branchId }: KpiProps) {
  const trpc = useTRPC();
  const places = useQuery(
    trpc.place.list.queryOptions(
      { limit: 400, cursor: null, ...scoped(branchId) },
      { refetchInterval: POLL_MS },
    ),
  );

  const items = places.data?.items ?? [];
  const occupied = items.filter((place) => placeHoldsAParty(place.status)).length;
  const free = items.filter((place) => place.status === "available").length;
  const total = countOf(items.length, places.data?.nextCursor ?? null);

  return (
    <KpiCard
      href={href}
      icon={navIcon("place")}
      label={`${label} occupied`}
      value={items.length === 0 ? "0" : `${String(occupied)}/${total}`}
      detail={
        items.length === 0
          ? "None set up for this branch yet."
          : `${String(free)} ${STATUS_TONE.available.word.toLowerCase()}`
      }
      pending={places.isPending}
      failed={places.isError}
    />
  );
}

/** Local midnight to the next one: what "today" means where the person is standing. */
export type Day = { readonly from: Date; readonly to: Date };

const SALES_LABEL = "Today's sales";

/**
 * Today's takings and order count - the insights service's own report over local midnight to
 * midnight, the range the Analytics page calls "Today". Held as a skeleton until the browser
 * has said what day it is here, which the server cannot know.
 */
export function SalesCard({ href, branchId, day }: KpiProps & { readonly day: Day | null }) {
  if (day === null) {
    return (
      <KpiCard
        href={href}
        icon={navIcon("analytics")}
        label={SALES_LABEL}
        value=""
        detail=""
        pending
        failed={false}
      />
    );
  }
  return <SalesNumbers href={href} branchId={branchId} day={day} />;
}

function SalesNumbers({ href, branchId, day }: { href: string; branchId: string; day: Day }) {
  const trpc = useTRPC();
  const range = { from: day.from, to: day.to, granularity: "hour" as const, ...scoped(branchId) };
  const options = { refetchInterval: POLL_MS };
  const sales = useQuery(
    trpc.analytics.report.queryOptions({ report: "sales", ...range }, options),
  );
  const orders = useQuery(
    trpc.analytics.report.queryOptions({ report: "orders", ...range }, options),
  );

  const salesData = sales.data !== undefined && sales.data.report === "sales" ? sales.data : null;
  const orderData =
    orders.data !== undefined && orders.data.report === "orders" ? orders.data : null;

  return (
    <KpiCard
      href={href}
      icon={navIcon("analytics")}
      label={SALES_LABEL}
      value={salesData === null ? "–" : money(salesData.netPaise)}
      detail={
        orderData === null
          ? "Net of discounts and refunds."
          : orderData.total === 0
            ? "No orders yet today."
            : `${String(orderData.total)} order${orderData.total === 1 ? "" : "s"} · ${money(orderData.averageOrderPaise)} average`
      }
      pending={sales.isPending || orders.isPending}
      failed={sales.isError || orders.isError}
    />
  );
}

/** Reviews nobody has answered. The contract filters only for replied ones, so this counts. */
export function UnrepliedReviewsCard({ href, label }: Omit<KpiProps, "branchId">) {
  const trpc = useTRPC();
  const reviews = useQuery(
    trpc.review.list.queryOptions(
      { limit: PAGE, cursor: null, withReplyOnly: false },
      { refetchInterval: POLL_MS },
    ),
  );

  const items = reviews.data?.items ?? [];
  const more = reviews.data?.nextCursor ?? null;
  const waiting = items.filter((review) => review.reply === null).length;

  return (
    <KpiCard
      href={href}
      icon={navIcon("review")}
      label={`${label} to answer`}
      value={countOf(waiting, more)}
      detail={
        more !== null
          ? `Among the latest ${String(PAGE)}.`
          : waiting === 0
            ? "Every review has a reply."
            : "Waiting for a reply."
      }
      pending={reviews.isPending}
      failed={reviews.isError}
    />
  );
}
