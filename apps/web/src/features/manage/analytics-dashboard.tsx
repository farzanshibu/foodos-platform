/**
 * SOT: analytics-dashboard, revenue-view, sales-report-ui, qr-conversion
 * WHAT   What the restaurant made, what sold, and whether the codes on the tables are working.
 * WHY    Every number here was computed by the insights service from facts it built off the
 *        event stream. Nothing on this screen adds up an order list in the browser, which is
 *        why the totals here and the totals on a receipt cannot drift.
 * HOW    Six reports, each with its own shape, so a chart parses a known object rather than
 *        hunting for keys in a bag of numbers.
 * HOW    The period is fixed when it is chosen (and again on Refresh), not recomputed on every
 *        render: a `to: new Date()` built during render is a new query key each time, so the
 *        five reports would refetch in a loop. The trend chart is loaded with next/dynamic,
 *        so its code only ships with this route.
 * WHERE  services/insights/src/reports.ts, apps/web/src/features/manage/analytics-charts.tsx
 */
"use client";

import type { OutputOf } from "@foodos/contracts";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@foodos/ui/card";
import { Denial } from "@foodos/ui/denial";
import { Progress } from "@foodos/ui/progress";
import { Separator } from "@foodos/ui/separator";
import { Skeleton } from "@foodos/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@foodos/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@foodos/ui/toggle-group";
import { Refresh01Icon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import dynamic from "next/dynamic";
import { useState } from "react";

import { BranchPicker } from "@/features/manage/branch-picker";
import { PageShell } from "@/features/manage/page-shell";
import { duration, money } from "@/features/table/money";
import { useTRPC } from "@/trpc/react";

const TrendChart = dynamic(
  () => import("@/features/manage/analytics-charts").then((module) => module.TrendChart),
  { loading: () => <Skeleton className="h-60 w-full" /> },
);

type Branch = OutputOf<"branch", "read">["items"][number];
type Report = OutputOf<"analytics", "read">;
type SalesReport = Extract<Report, { report: "sales" }>;
type OrdersReport = Extract<Report, { report: "orders" }>;
type QrReport = Extract<Report, { report: "qr" }>;

const RANGES = [
  { key: "today", label: "Today", days: 0 },
  { key: "week", label: "7 days", days: 7 },
  { key: "month", label: "30 days", days: 30 },
] as const;
type Range = (typeof RANGES)[number];

function since(days: number): Date {
  const from = new Date();
  if (days === 0) from.setHours(0, 0, 0, 0);
  else from.setDate(from.getDate() - days);
  return from;
}

const periodOf = (range: Range) => ({ from: since(range.days), to: new Date() });

export function AnalyticsDashboard({ branches }: { branches: Branch[] }) {
  const trpc = useTRPC();
  const [branchId, setBranchId] = useState(branches[0]?.id ?? "");
  const [range, setRange] = useState<Range>(RANGES[0]);
  const [period, setPeriod] = useState(() => periodOf(RANGES[0]));

  const granularity = range.days === 0 ? ("hour" as const) : ("day" as const);
  const scope = {
    from: period.from,
    to: period.to,
    granularity,
    ...(branchId === "" ? {} : { branchId }),
  };

  const sales = useQuery(trpc.analytics.report.queryOptions({ report: "sales", ...scope }));
  const orders = useQuery(trpc.analytics.report.queryOptions({ report: "orders", ...scope }));
  const qr = useQuery(trpc.analytics.report.queryOptions({ report: "qr", ...scope }));
  const requests = useQuery(trpc.analytics.report.queryOptions({ report: "requests", ...scope }));
  const menu = useQuery(trpc.analytics.report.queryOptions({ report: "menu", ...scope, limit: 5 }));

  /**
   * Narrowed by comparing the SAME reference twice rather than through optional chaining,
   * which does not narrow a discriminated union. Each report has its own shape, and this is
   * where the screen picks the one it asked for.
   */
  const salesData = sales.data !== undefined && sales.data.report === "sales" ? sales.data : null;
  const orderData =
    orders.data !== undefined && orders.data.report === "orders" ? orders.data : null;
  const qrData = qr.data !== undefined && qr.data.report === "qr" ? qr.data : null;
  const requestData =
    requests.data !== undefined && requests.data.report === "requests" ? requests.data : null;
  const menuData = menu.data !== undefined && menu.data.report === "menu" ? menu.data : null;

  const fetching = [sales, orders, qr, requests, menu].some((report) => report.isFetching);

  return (
    <PageShell
      title="Analytics"
      description="Revenue, orders and how the codes on your tables are performing."
      action={<BranchPicker branches={branches} value={branchId} onChange={setBranchId} />}
      secondary={[
        {
          label: "Refresh",
          icon: Refresh01Icon,
          disabled: fetching,
          onSelect: () => {
            setPeriod(periodOf(range));
          },
        },
      ]}
      toolbar={
        <ToggleGroup
          aria-label="Period"
          variant="outline"
          deselectable={false}
          value={[range.key]}
          onValueChange={(value) => {
            const next = RANGES.find((entry) => entry.key === value[0]);
            if (next === undefined) return;
            setRange(next);
            setPeriod(periodOf(next));
          }}
        >
          {RANGES.map((entry) => (
            <ToggleGroupItem key={entry.key} value={entry.key}>
              {entry.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      }
    >
      {sales.error === null ? null : <Denial error={sales.error} resource="analytics" />}

      <KpiRow
        sales={salesData}
        orders={orderData}
        qr={qrData}
        pending={{ sales: sales.isPending, orders: orders.isPending, qr: qr.isPending }}
      />

      <TrendCard
        granularity={granularity}
        pending={sales.isPending || orders.isPending}
        sales={salesData}
        orders={orderData}
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <BestSellers pending={menu.isPending} rows={menuData === null ? [] : menuData.best} />
        <RequestHealth pending={requests.isPending} data={requestData} />
      </div>

      <SalesBreakdown data={salesData} />
    </PageShell>
  );
}

function KpiRow({
  sales,
  orders,
  qr,
  pending,
}: {
  sales: SalesReport | null;
  orders: OrdersReport | null;
  qr: QrReport | null;
  pending: { sales: boolean; orders: boolean; qr: boolean };
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <Kpi
        label="Net revenue"
        pending={pending.sales}
        value={sales === null ? "-" : money(sales.netPaise)}
        detail={sales === null ? null : `${money(sales.grossPaise)} gross`}
      />
      <Kpi
        label="Orders"
        pending={pending.orders}
        value={orders === null ? "-" : String(orders.total)}
        detail={
          orders === null
            ? null
            : `${String(orders.completed)} completed · ${String(orders.cancelled)} cancelled`
        }
      />
      <Kpi
        label="Average order"
        pending={pending.orders}
        value={orders === null ? "-" : money(orders.averageOrderPaise)}
        detail={null}
      />
      <Kpi
        label="Scan to order"
        pending={pending.qr}
        value={qr === null ? "-" : `${String(Math.round(qr.conversionRate * 100))}%`}
        detail={qr === null ? null : `${String(qr.orders)} orders from ${String(qr.scans)} scans`}
      />
    </div>
  );
}

function TrendCard({
  granularity,
  pending,
  sales,
  orders,
}: {
  granularity: "hour" | "day";
  pending: boolean;
  sales: SalesReport | null;
  orders: OrdersReport | null;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Over the period</CardTitle>
        <CardDescription>
          {granularity === "hour" ? "By the hour, since midnight." : "By the day."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {pending ? (
          <Skeleton className="h-60 w-full" />
        ) : sales === null || orders === null ? (
          <p className="text-muted-foreground text-sm">The trend could not be loaded.</p>
        ) : (
          <TrendChart
            granularity={granularity}
            series={[
              { key: "revenue", label: "Revenue", points: sales.series, format: money },
              {
                key: "orders",
                label: "Orders",
                points: orders.series,
                format: (value) => `${String(value)} order${value === 1 ? "" : "s"}`,
              },
            ]}
          />
        )}
      </CardContent>
    </Card>
  );
}

function BestSellers({
  rows,
  pending,
}: {
  rows: readonly { itemId: string; name: string; quantity: number; revenuePaise: number }[];
  pending: boolean;
}) {
  const top = Math.max(1, ...rows.map((row) => row.revenuePaise));
  return (
    <Card>
      <CardHeader>
        <CardTitle>Best sellers</CardTitle>
        <CardDescription>The five dishes that earned the most.</CardDescription>
      </CardHeader>
      <CardContent>
        {pending ? (
          <div className="flex flex-col gap-3">
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-full" />
          </div>
        ) : rows.length === 0 ? (
          <p className="text-muted-foreground text-sm">Nothing sold in this period yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-0">Dish</TableHead>
                <TableHead className="text-right">Sold</TableHead>
                <TableHead className="pr-0 text-right">Revenue</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.itemId}>
                  <TableCell className="pl-0">
                    <div className="flex min-w-0 flex-col gap-1.5">
                      <span className="truncate font-medium">{row.name}</span>
                      <Progress
                        aria-label={`${row.name} share of the top seller`}
                        value={(row.revenuePaise / top) * 100}
                      />
                    </div>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{row.quantity}</TableCell>
                  <TableCell className="pr-0 text-right tabular-nums">
                    {money(row.revenuePaise)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function RequestHealth({
  data,
  pending,
}: {
  data: {
    total: number;
    medianAcknowledgeSeconds: number | null;
    slaCompliance: number;
  } | null;
  pending: boolean;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Service requests</CardTitle>
        <CardDescription>Water, the bill, a charger - and how fast somebody came.</CardDescription>
      </CardHeader>
      <CardContent>
        {pending ? (
          <div className="flex flex-col gap-3">
            <Skeleton className="h-5 w-full" />
            <Skeleton className="h-5 w-full" />
            <Skeleton className="h-5 w-full" />
          </div>
        ) : data === null ? (
          <p className="text-muted-foreground text-sm">No requests in this period.</p>
        ) : (
          <dl className="flex flex-col gap-2 text-sm">
            <Row label="Total" value={String(data.total)} />
            <Row
              label="Median answer time"
              value={
                data.medianAcknowledgeSeconds === null
                  ? "-"
                  : duration(data.medianAcknowledgeSeconds)
              }
            />
            <Row
              label="Answered in time"
              value={`${String(Math.round(data.slaCompliance * 100))}%`}
            />
            <Progress
              aria-label="Requests answered in time"
              value={Math.round(data.slaCompliance * 100)}
            />
          </dl>
        )}
      </CardContent>
    </Card>
  );
}

function SalesBreakdown({
  data,
}: {
  data: {
    grossPaise: number;
    discountsPaise: number;
    refundsPaise: number;
    taxPaise: number;
    netPaise: number;
  } | null;
}) {
  if (data === null) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Where the money went</CardTitle>
        <CardDescription>From what was charged to what you keep.</CardDescription>
      </CardHeader>
      <CardContent>
        <dl className="flex flex-col gap-2 text-sm">
          <Row label="Gross" value={money(data.grossPaise)} />
          <Row label="Discounts" value={`− ${money(data.discountsPaise)}`} />
          <Row label="Refunds" value={`− ${money(data.refundsPaise)}`} />
          <Row label="Tax collected" value={money(data.taxPaise)} />
        </dl>
      </CardContent>
      <Separator />
      <CardFooter>
        <dl className="flex w-full justify-between font-semibold text-base">
          <dt>Net</dt>
          <dd className="tabular-nums">{money(data.netPaise)}</dd>
        </dl>
      </CardFooter>
    </Card>
  );
}

function Kpi({
  label,
  value,
  detail,
  pending,
}: {
  label: string;
  value: string;
  detail: string | null;
  pending: boolean;
}) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardDescription>{label}</CardDescription>
        <CardTitle>
          {pending ? (
            <Skeleton className="h-8 w-28" />
          ) : (
            <span className="font-semibold text-2xl tabular-nums">{value}</span>
          )}
        </CardTitle>
      </CardHeader>
      {detail === null ? null : (
        <CardFooter>
          <p className="text-muted-foreground text-xs">{detail}</p>
        </CardFooter>
      )}
    </Card>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between text-muted-foreground">
      <dt>{label}</dt>
      <dd className="text-foreground tabular-nums">{value}</dd>
    </div>
  );
}
