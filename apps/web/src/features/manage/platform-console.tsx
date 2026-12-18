/**
 * SOT: platform-console, platform-admin-ui, cross-tenant-console, operator-console,
 *      platform-pagination-ui, platform-action-boundary
 * WHAT   The screen behind /manage/platform: which organisations are actually running on this
 *        deployment, and what the platform took in over a window.
 * WHY    This is the only surface in the product that reads across tenants, so every number on
 *        it has to say where it came from. The organisation list is derived from ORDER
 *        ACTIVITY, not from a directory: insights owns no restaurants, so "live" here means
 *        "placed an order in the window the picker names". The names beside those ids are
 *        denormalised into the insights service as events arrive - a restaurant whose orders
 *        predate that is shown as its id, because echoing an id back as a name is the one
 *        thing an operator console must never do.
 * HOW    The date range drives BOTH arms. `totals` and `restaurants` each take from/to now, so
 *        moving the picker moves everything on the screen rather than half of it.
 * HOW    Search, plan, ordering and paging are the SERVER's. The list is a keyset page: Next
 *        carries the cursor the service handed back and Back pops the stack, so what is on
 *        screen is a page of the whole platform rather than a slice sorted in the browser.
 *        Wide screens get a table, phones a list of rows; both read the same page.
 * HOW    NOTHING ON THIS SCREEN ACTS. `platformAdmin.manage` exists and the insights service
 *        refuses every call to it, because a downstream call carries the CALLING
 *        organisation - the platform's own - so this console can read across tenants but not
 *        write across them. A Suspend button here would be a button that returns success and
 *        changes nothing, so there is not one; the section says so instead, and
 *        services/insights/src/insights.handlers.ts says exactly what it would take.
 * WHERE  apps/web/src/app/(dashboard)/manage/platform/page.tsx,
 *        services/insights/src/insights.handlers.ts
 */
"use client";

import type { InputOf, OutputOf } from "@foodos/contracts";
import { PLAN_KEYS, PLANS } from "@foodos/registry";
import { Alert, AlertDescription, AlertTitle } from "@foodos/ui/alert";
import { Badge } from "@foodos/ui/badge";
import { Button } from "@foodos/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@foodos/ui/card";
import { Denial, type DenialError } from "@foodos/ui/denial";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@foodos/ui/empty";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@foodos/ui/input-group";
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemFooter,
  ItemGroup,
  ItemTitle,
} from "@foodos/ui/item";
import { cn } from "@foodos/ui/lib/utils";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@foodos/ui/select";
import { Skeleton } from "@foodos/ui/skeleton";
import { Spinner } from "@foodos/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@foodos/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@foodos/ui/toggle-group";
import {
  ArrowLeft01Icon,
  ArrowRight01Icon,
  Building03Icon,
  InformationCircleIcon,
  Search01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";

import { PageShell } from "@/features/manage/page-shell";
import { money } from "@/features/table/money";
import { useTRPC } from "@/trpc/react";

type PlatformView = OutputOf<"platformAdmin", "read">;
type PlatformAsk = InputOf<"platformAdmin", "read">;
type Totals = Extract<PlatformView, { view: "totals" }>;
type Page = Extract<PlatformView, { view: "restaurants" }>;
type Organisation = Page["items"][number];
type SortKey = Extract<PlatformAsk, { view: "restaurants" }>["sort"];

/** One screen of organisations. The service pages beyond it; it is not a ceiling any more. */
const PAGE_SIZE = 25;

const RANGES = [
  { key: "week", label: "7 days", days: 7 },
  { key: "month", label: "30 days", days: 30 },
  { key: "quarter", label: "90 days", days: 90 },
] as const;

type Range = (typeof RANGES)[number];
type Span = { readonly from: Date; readonly to: Date };

const DEFAULT_RANGE = RANGES[1];

/** The plan picker's "no filter" entry. Never sent: it becomes the empty string. */
const EVERY_PLAN = "every";

/**
 * Computed when the range CHANGES, never in the render body. `to: new Date()` inline would
 * mint a fresh timestamp on every render, which is a fresh query key, which is a refetch that
 * causes the next render.
 */
function spanOf(days: number): Span {
  const to = new Date();
  const from = new Date(to);
  from.setDate(from.getDate() - days);
  return { from, to };
}

/**
 * `satisfies` rather than an annotation, so a key that is not one of the orderings the
 * contract offers is a compile error here rather than an INVALID_INPUT at the service.
 */
const SORTS = [
  { key: "orders", label: "Most orders" },
  { key: "revenue", label: "Most revenue" },
  { key: "recent", label: "Most recent order" },
  { key: "name", label: "Name" },
] as const satisfies readonly { key: SortKey; label: string }[];

function day(value: Date): string {
  return value.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/** What the console asks for, in one place, because the query key is this object. */
type Filters = {
  readonly search: string;
  readonly plan: string;
  readonly sort: SortKey;
};

const NO_FILTERS: Filters = { search: "", plan: "", sort: "orders" };

export function PlatformConsole() {
  const trpc = useTRPC();
  const [range, setRange] = useState<Range>(DEFAULT_RANGE);
  const [span, setSpan] = useState<Span>(() => spanOf(DEFAULT_RANGE.days));
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  /**
   * The cursors of the pages already visited, deepest last. A keyset cursor names where the
   * next page starts and nothing else, so walking back is remembering rather than arithmetic.
   */
  const [trail, setTrail] = useState<readonly string[]>([]);

  const cursor = trail.at(-1) ?? null;

  const totals = useQuery(
    trpc.platformAdmin.view.queryOptions({ view: "totals", from: span.from, to: span.to }),
  );
  const organisations = useQuery(
    trpc.platformAdmin.view.queryOptions({
      view: "restaurants",
      from: span.from,
      to: span.to,
      limit: PAGE_SIZE,
      cursor,
      sort: filters.sort,
      ...(filters.search === "" ? {} : { search: filters.search }),
      ...(filters.plan === "" ? {} : { plan: filters.plan }),
    }),
  );

  /**
   * Narrowed by testing the SAME reference twice rather than through optional chaining, which
   * does not narrow a discriminated union. Two arms, two shapes, one endpoint.
   */
  const totalsData =
    totals.data !== undefined && totals.data.view === "totals" ? totals.data : null;
  const orgData =
    organisations.data !== undefined && organisations.data.view === "restaurants"
      ? organisations.data
      : null;

  /** Any change to what is being asked for invalidates where we were in the answer. */
  const refilter = (next: Filters) => {
    setFilters(next);
    setTrail([]);
  };

  return (
    <PageShell
      title="Platform"
      description="Every organisation running on this deployment. Reachable only by the organisation that runs it, which is why it is not in the navigation."
      action={
        <RangePicker
          range={range}
          onChange={(next) => {
            setRange(next);
            setSpan(spanOf(next.days));
            setTrail([]);
          }}
        />
      }
    >
      <Denial error={totals.error} resource="platformAdmin" />

      <TotalsRow totals={totalsData} asking={totals.error === null} span={range.label} />

      <OrganisationsSection
        page={orgData}
        error={organisations.error}
        fetching={organisations.isFetching}
        filters={filters}
        depth={trail.length}
        span={range.label}
        onFilter={refilter}
        onNext={(next) => {
          setTrail((pages) => [...pages, next]);
        }}
        onBack={() => {
          setTrail((pages) => pages.slice(0, -1));
        }}
      />
    </PageShell>
  );
}

function RangePicker({ range, onChange }: { range: Range; onChange: (next: Range) => void }) {
  return (
    <ToggleGroup
      variant="outline"
      spacing={0}
      aria-label="Window"
      deselectable={false}
      value={[range.key]}
      onValueChange={(next) => {
        const chosen = RANGES.find((entry) => entry.key === next[0]);
        if (chosen !== undefined) onChange(chosen);
      }}
    >
      {RANGES.map((entry) => (
        <ToggleGroupItem key={entry.key} value={entry.key}>
          {entry.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

function TotalsRow({
  totals,
  asking,
  span,
}: {
  totals: Totals | null;
  /** False once the totals arm was refused: a dash then, not a shimmer that never ends. */
  asking: boolean;
  span: string;
}) {
  const value = (pick: (data: Totals) => string): string | null =>
    totals === null ? null : pick(totals);
  return (
    <section className="flex flex-col gap-2">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <Total
          label="Organisations"
          value={value((data) => String(data.organizations))}
          asking={asking}
          detail={`took an order in the last ${span}`}
        />
        <Total
          label="Restaurants"
          value={value((data) => String(data.restaurants))}
          asking={asking}
          detail={`served in the last ${span}`}
        />
        <Total
          label="Diners"
          value={value((data) => String(data.customers))}
          asking={asking}
          detail="distinct customers named on an order"
        />
        <Total
          label="Orders"
          value={value((data) => String(data.orders))}
          asking={asking}
          detail={`placed in the last ${span}`}
        />
        <Total
          label="Gross volume"
          value={value((data) => money(data.gmvPaise))}
          asking={asking}
          detail={`taken in the last ${span}`}
        />
      </div>
      <p className="text-muted-foreground text-xs">
        Counted from the order facts the insights service owns, over the window above. Recurring
        revenue is not here because it belongs to the billing service, and a service that reads
        across tenants cannot ask billing on a tenant's behalf.
      </p>
    </section>
  );
}

function Total({
  label,
  value,
  asking,
  detail,
}: {
  label: string;
  value: string | null;
  asking: boolean;
  detail: string;
}) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardDescription>{label}</CardDescription>
        <CardTitle className="text-2xl tabular-nums">
          {value ?? (asking ? <Skeleton className="h-8 w-20" /> : "—")}
        </CardTitle>
      </CardHeader>
      <CardContent className="text-muted-foreground text-xs">{detail}</CardContent>
    </Card>
  );
}

function OrganisationsSection({
  page,
  error,
  fetching,
  filters,
  depth,
  span,
  onFilter,
  onNext,
  onBack,
}: {
  page: Page | null;
  error: DenialError | null;
  fetching: boolean;
  filters: Filters;
  depth: number;
  span: string;
  onFilter: (next: Filters) => void;
  onNext: (cursor: string) => void;
  onBack: () => void;
}) {
  const rows = page?.items ?? null;
  const nextCursor = page?.nextCursor ?? null;
  const filtered = filters.search !== "" || filters.plan !== "";

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 className="font-semibold text-foreground text-lg">Organisations</h2>
        <p className="max-w-3xl text-muted-foreground text-sm">
          Every organisation that took an order in the last {span}, busiest first — there is no
          directory of restaurants to read instead. Searching, filtering, ordering and paging all
          happen in the service, so what is below is a page of the whole platform.
        </p>
      </div>

      {/* Keyed on the applied search, so clearing it from the empty state clears the box too. */}
      <FilterBar key={filters.search} filters={filters} fetching={fetching} onFilter={onFilter} />

      {rows === null ? (
        <Waiting error={error} />
      ) : rows.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <HugeiconsIcon icon={Building03Icon} strokeWidth={2} />
            </EmptyMedia>
            <EmptyTitle>
              {filtered ? "Nothing matches that" : "Nobody has ordered in this window"}
            </EmptyTitle>
            <EmptyDescription>
              {filtered
                ? "Clear the search box and the plan filter to see every organisation again."
                : "An organisation appears here the moment one of its restaurants takes an order. Widen the date range if you expected somebody."}
            </EmptyDescription>
          </EmptyHeader>
          {filtered ? (
            <EmptyContent>
              <Button
                variant="outline"
                onClick={() => {
                  onFilter({ ...filters, search: "", plan: "" });
                }}
              >
                Clear filters
              </Button>
            </EmptyContent>
          ) : null}
        </Empty>
      ) : (
        <OrganisationList rows={rows} />
      )}

      {rows === null ? null : (
        <Pager
          depth={depth}
          nextCursor={nextCursor}
          fetching={fetching}
          onBack={onBack}
          onNext={onNext}
        />
      )}

      <Alert>
        <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={2} />
        <AlertTitle>Suspending a restaurant is not available here</AlertTitle>
        <AlertDescription>
          The catalogue already models it, but a call from one service to another carries the
          calling organisation, so insights can read across tenants and cannot write across them —
          and a control that reported success without changing anything would be worse than its
          absence.
        </AlertDescription>
      </Alert>
    </section>
  );
}

/** Search, plan and order - all three sent to the service, none applied here. */
function FilterBar({
  filters,
  fetching,
  onFilter,
}: {
  filters: Filters;
  fetching: boolean;
  onFilter: (next: Filters) => void;
}) {
  const id = useId();
  /** Typed here, applied on submit: a query per keystroke is a query per keystroke. */
  const [draft, setDraft] = useState(filters.search);

  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        onFilter({ ...filters, search: draft.trim() });
      }}
    >
      <InputGroup className="w-full sm:max-w-72">
        <InputGroupAddon>
          {fetching ? <Spinner /> : <HugeiconsIcon icon={Search01Icon} strokeWidth={2} />}
        </InputGroupAddon>
        <InputGroupInput
          id={`${id}-search`}
          aria-label="Search names and ids"
          value={draft}
          placeholder="Search names and ids"
          onChange={(event) => {
            setDraft(event.target.value);
          }}
        />
        <InputGroupAddon align="inline-end">
          <InputGroupButton type="submit" size="xs">
            Search
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>

      <Select
        items={[
          { label: "Every plan", value: EVERY_PLAN },
          ...PLAN_KEYS.map((key) => ({ label: PLANS[key].label, value: key })),
        ]}
        value={filters.plan === "" ? EVERY_PLAN : filters.plan}
        onValueChange={(next) => {
          const plan = PLAN_KEYS.find((key) => key === next) ?? "";
          onFilter({ ...filters, plan });
        }}
      >
        <SelectTrigger aria-label="Plan" className="w-40">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectItem value={EVERY_PLAN}>Every plan</SelectItem>
            {PLAN_KEYS.map((key) => (
              <SelectItem key={key} value={key}>
                {PLANS[key].label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>

      <Select
        items={SORTS.map((entry) => ({ label: entry.label, value: entry.key }))}
        value={filters.sort}
        onValueChange={(next) => {
          const chosen = SORTS.find((entry) => entry.key === next);
          if (chosen !== undefined) onFilter({ ...filters, sort: chosen.key });
        }}
      >
        <SelectTrigger aria-label="Order by" className="w-44">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {SORTS.map((entry) => (
              <SelectItem key={entry.key} value={entry.key}>
                {entry.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </form>
  );
}

/** A name, or the id in monospace when no name has been recorded - never an id dressed as one. */
function Named({ name, id, muted }: { name: string | null; id: string; muted?: boolean }) {
  return (
    <span
      className={cn(
        "truncate",
        name === null && "font-mono text-xs",
        muted === true ? "text-muted-foreground" : "font-medium text-foreground",
      )}
    >
      {name ?? id}
    </span>
  );
}

function OrganisationBadges({ row }: { row: Organisation }) {
  return (
    <span className="flex flex-wrap gap-1">
      {row.isLive === null ? null : (
        <Badge variant={row.isLive ? "success" : "outline"}>
          {row.isLive ? "Live" : "Offline"}
        </Badge>
      )}
      {row.plan === null ? null : <Badge variant="secondary">{PLANS[row.plan].label}</Badge>}
      {row.branchCount === null ? null : (
        <Badge variant="outline">
          {row.branchCount} {row.branchCount === 1 ? "branch" : "branches"}
        </Badge>
      )}
      {row.openedAt === null ? null : <Badge variant="outline">since {day(row.openedAt)}</Badge>}
    </span>
  );
}

function OrganisationList({ rows }: { rows: readonly Organisation[] }) {
  /** Either half can be missing on its own: the organisation's name is learned from any
   *  audited change, the restaurant's only from an order the projector has since caught up on. */
  const unnamed = rows.some((row) => row.organizationName === null || row.restaurantName === null);
  const keyOf = (row: Organisation) => `${row.organizationId}:${row.restaurantId}`;

  return (
    <>
      {unnamed ? (
        <p className="text-muted-foreground text-xs">
          Ids in monospace have no name recorded yet — the insights service learns one from that
          organisation&apos;s next audited change.
        </p>
      ) : null}

      <Card className="hidden py-0 md:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-5">Organisation</TableHead>
              <TableHead className="text-right">Orders</TableHead>
              <TableHead className="text-right">Volume</TableHead>
              <TableHead>Last order</TableHead>
              <TableHead className="pr-5">About</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={keyOf(row)}>
                <TableCell className="max-w-72 pl-5">
                  <span className="flex min-w-0 flex-col">
                    <Named name={row.organizationName} id={row.organizationId} />
                    <Named name={row.restaurantName} id={row.restaurantId} muted />
                  </span>
                </TableCell>
                <TableCell className="text-right tabular-nums">{row.orders}</TableCell>
                <TableCell className="text-right tabular-nums">{money(row.gmvPaise)}</TableCell>
                <TableCell className="text-muted-foreground">{day(row.lastOrderAt)}</TableCell>
                <TableCell className="pr-5">
                  <OrganisationBadges row={row} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>

      <ItemGroup className="gap-2 md:hidden">
        {rows.map((row) => (
          <Item key={keyOf(row)} variant="outline" size="sm" role="listitem">
            <ItemContent className="min-w-0">
              <ItemTitle className="flex w-full min-w-0 flex-col items-start gap-0">
                <Named name={row.organizationName} id={row.organizationId} />
              </ItemTitle>
              <ItemDescription className="flex min-w-0 flex-col">
                <Named name={row.restaurantName} id={row.restaurantId} muted />
                <span>
                  {row.orders} orders · {money(row.gmvPaise)} · last {day(row.lastOrderAt)}
                </span>
              </ItemDescription>
            </ItemContent>
            <ItemFooter>
              <OrganisationBadges row={row} />
            </ItemFooter>
          </Item>
        ))}
      </ItemGroup>
    </>
  );
}

/**
 * A section with no rows yet is either still asking or was refused, and those are different
 * answers. Without this the refusal of one arm reads as a list that never finishes loading.
 */
function Waiting({ error }: { error: DenialError | null }) {
  return error === null ? (
    <div className="flex flex-col gap-2">
      {[0, 1, 2, 3].map((index) => (
        <Skeleton key={index} className="h-12 w-full" />
      ))}
    </div>
  ) : (
    <Denial error={error} resource="platformAdmin" />
  );
}

/** Keyset paging: Back pops the trail, Next pushes the cursor the service handed back. */
function Pager({
  depth,
  nextCursor,
  fetching,
  onBack,
  onNext,
}: {
  depth: number;
  nextCursor: string | null;
  fetching: boolean;
  onBack: () => void;
  onNext: (cursor: string) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" variant="outline" disabled={depth === 0 || fetching} onClick={onBack}>
        <HugeiconsIcon icon={ArrowLeft01Icon} strokeWidth={2} data-icon="inline-start" />
        Back
      </Button>
      <Button
        size="sm"
        variant="outline"
        disabled={nextCursor === null || fetching}
        onClick={() => {
          if (nextCursor !== null) onNext(nextCursor);
        }}
      >
        Next
        <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} data-icon="inline-end" />
      </Button>
      <p className="text-muted-foreground text-xs">
        {depth === 0 ? "First page" : `Page ${String(depth + 1)}`}
        {nextCursor === null ? " · nothing after this one" : ""}
      </p>
    </div>
  );
}
