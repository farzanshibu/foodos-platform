/**
 * SOT: analytics-trend-chart, revenue-trend, orders-trend
 * WHAT   The bar chart on the analytics screen: revenue or orders per hour (today) or per day.
 * WHY    A total says how the period went; the bars say when. "Lunch was dead on Tuesday" is
 *        the sentence an owner acts on, and no single number on the screen can say it.
 * WHY    Drawn from the kit's tokens and Tooltip rather than through @foodos/ui/chart: that
 *        wrapper needs recharts' BarChart in the importing package, and apps/web does not
 *        depend on recharts. One series of bars does not justify adding it. The module is
 *        still loaded with next/dynamic by analytics-dashboard.tsx, so swapping the body for
 *        <ChartContainer> later changes nothing for any other route.
 * HOW    Bars are scaled to the period's own peak. The visual is hidden from screen readers
 *        and a plain table of the same numbers is read instead.
 * WHERE  apps/web/src/features/manage/analytics-dashboard.tsx
 */
"use client";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@foodos/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@foodos/ui/tooltip";

type Point = { readonly at: Date; readonly value: number };

export type TrendSeries = {
  readonly key: string;
  readonly label: string;
  readonly points: readonly Point[];
  readonly format: (value: number) => string;
};

function Bars({ series, granularity }: { series: TrendSeries; granularity: "hour" | "day" }) {
  const tick = (at: Date) =>
    granularity === "hour"
      ? new Date(at).toLocaleTimeString([], { hour: "numeric" })
      : new Date(at).toLocaleDateString([], { day: "numeric", month: "short" });
  const peak = Math.max(1, ...series.points.map((point) => point.value));
  const first = series.points[0];
  const last = series.points[series.points.length - 1];

  if (series.points.length === 0 || series.points.every((point) => point.value === 0)) {
    return (
      <p className="flex h-48 items-center justify-center text-muted-foreground text-sm">
        Nothing in this period yet.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <div aria-hidden="true" className="flex h-48 items-end gap-1">
        {series.points.map((point) => (
          <Tooltip key={new Date(point.at).toISOString()}>
            <TooltipTrigger render={<div className="group flex h-full min-w-0 flex-1 items-end" />}>
              <div
                className="w-full rounded-t-md bg-chart-1 opacity-80 transition-opacity group-hover:opacity-100"
                style={{ height: `${String(Math.max(2, (point.value / peak) * 100))}%` }}
              />
            </TooltipTrigger>
            <TooltipContent>
              {tick(point.at)}: {series.format(point.value)}
            </TooltipContent>
          </Tooltip>
        ))}
      </div>
      <div aria-hidden="true" className="flex justify-between text-muted-foreground text-xs">
        <span>{first === undefined ? "" : tick(first.at)}</span>
        <span>{last === undefined ? "" : tick(last.at)}</span>
      </div>
      <table className="sr-only">
        <caption>
          {series.label} by {granularity}
        </caption>
        <tbody>
          {series.points.map((point) => (
            <tr key={new Date(point.at).toISOString()}>
              <th scope="row">{tick(point.at)}</th>
              <td>{series.format(point.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Revenue and orders over the period, one tab each. */
export function TrendChart({
  series,
  granularity,
}: {
  series: readonly TrendSeries[];
  granularity: "hour" | "day";
}) {
  const first = series[0];
  if (first === undefined) return null;
  return (
    <Tabs defaultValue={first.key} className="gap-4">
      <TabsList>
        {series.map((entry) => (
          <TabsTrigger key={entry.key} value={entry.key}>
            {entry.label}
          </TabsTrigger>
        ))}
      </TabsList>
      {series.map((entry) => (
        <TabsContent key={entry.key} value={entry.key}>
          <Bars series={entry} granularity={granularity} />
        </TabsContent>
      ))}
    </Tabs>
  );
}
