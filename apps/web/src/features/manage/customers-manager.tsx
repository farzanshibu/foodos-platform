/**
 * SOT: customers-manager, crm-list, customer-segments
 * WHAT   Who has eaten here, what they spent, and when they were last in.
 * WHY    Segments are derived by the crm service from the numbers, never stored - a stored
 *        segment is wrong the moment somebody orders again, and every screen reading it is
 *        wrong with it. This one just renders what it is told.
 * HOW    Search, segment and sort all go to the server as the list's input. While a new
 *        answer is on its way the previous rows stay on screen, dimmed, rather than the list
 *        blinking to a skeleton on every keystroke.
 * WHERE  services/crm/src/crm.handlers.ts
 */
"use client";

import type { OutputOf } from "@foodos/contracts";
import { Badge } from "@foodos/ui/badge";
import { Denial } from "@foodos/ui/denial";
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from "@foodos/ui/item";
import { cn } from "@foodos/ui/lib/utils";
import { ToggleGroup, ToggleGroupItem } from "@foodos/ui/toggle-group";
import { UserGroupIcon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { useDeferredValue, useState } from "react";

import { DataList, ListSkeleton, OptionSelect, SearchField } from "@/features/manage/inline-create";
import { Empty, PageShell } from "@/features/manage/page-shell";
import { money } from "@/features/table/money";
import { useTRPC } from "@/trpc/react";

type Customer = OutputOf<"customer", "read">["items"][number];

const SEGMENTS = ["new", "returning", "vip", "inactive", "high_value"] as const;
const SORTS = [
  { key: "recent", label: "Newest" },
  { key: "spend", label: "Biggest spend" },
  { key: "orders", label: "Most orders" },
  { key: "name", label: "Name" },
] as const;
const EVERY = "all";

/** One tone per segment, so "VIP" reads the same here as on any other screen. */
function toneOf(
  segment: Customer["segment"],
): "info" | "secondary" | "warning" | "outline" | "success" {
  switch (segment) {
    case "new":
      return "info";
    case "returning":
      return "secondary";
    case "vip":
      return "warning";
    case "inactive":
      return "outline";
    case "high_value":
      return "success";
  }
}

const segmentLabel = (segment: string) => {
  const words = segment.replace(/_/g, " ");
  return segment === "vip" ? "VIP" : words.charAt(0).toUpperCase() + words.slice(1);
};

const lastIn = (customer: Customer) =>
  customer.lastVisitAt === null ? "-" : new Date(customer.lastVisitAt).toLocaleDateString();

export function CustomersManager() {
  const trpc = useTRPC();
  const [search, setSearch] = useState("");
  const [segment, setSegment] = useState<(typeof SEGMENTS)[number] | "">("");
  const [sort, setSort] = useState<(typeof SORTS)[number]["key"]>("recent");
  // Typing stays instant; the request follows the deferred copy.
  const query = useDeferredValue(search.trim());

  const customers = useQuery(
    trpc.customer.list.queryOptions(
      {
        limit: 50,
        cursor: null,
        sort,
        ...(query === "" ? {} : { search: query }),
        ...(segment === "" ? {} : { segment }),
      },
      { placeholderData: (previous) => previous },
    ),
  );

  const segmentBadge = (customer: Customer) => (
    <Badge variant={toneOf(customer.segment)}>{segmentLabel(customer.segment)}</Badge>
  );

  return (
    <PageShell
      title="Customers"
      description="Everyone who has left a name or a number, and what they are worth."
      action={
        <OptionSelect
          label="Sort by"
          className="w-auto min-w-40"
          value={sort}
          onValueChange={(next) => {
            const chosen = SORTS.find((entry) => entry.key === next);
            if (chosen !== undefined) setSort(chosen.key);
          }}
          options={SORTS.map((entry) => ({ value: entry.key, label: entry.label }))}
        />
      }
      toolbar={
        <>
          <SearchField
            label="Search customers"
            placeholder="Name, phone or email"
            value={search}
            onValueChange={setSearch}
          />
          <ToggleGroup
            aria-label="Segment"
            variant="outline"
            className="flex-wrap"
            deselectable={false}
            value={[segment === "" ? EVERY : segment]}
            onValueChange={(value) => {
              const chosen = SEGMENTS.find((entry) => entry === value[0]);
              setSegment(chosen ?? "");
            }}
          >
            <ToggleGroupItem value={EVERY}>Everyone</ToggleGroupItem>
            {SEGMENTS.map((entry) => (
              <ToggleGroupItem key={entry} value={entry}>
                {segmentLabel(entry)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </>
      }
    >
      {customers.error === null ? null : <Denial error={customers.error} resource="customer" />}

      {customers.data === undefined ? (
        <ListSkeleton rows={6} />
      ) : customers.data.items.length === 0 ? (
        <Empty
          icon={UserGroupIcon}
          title={query === "" && segment === "" ? "Nobody yet" : "Nobody matches"}
          detail={
            query === "" && segment === ""
              ? "A diner appears here the first time they give a name at checkout."
              : "Try another name or number, or look at everyone."
          }
        />
      ) : (
        <div
          className={cn(
            "flex flex-col gap-2 transition-opacity",
            customers.isPlaceholderData && "opacity-60",
          )}
          aria-busy={customers.isFetching}
        >
          <DataList
            caption="Customers"
            rows={customers.data.items}
            rowKey={(customer) => customer.id}
            columns={[
              {
                key: "who",
                header: "Customer",
                cell: (customer) => (
                  <div className="flex min-w-0 flex-col">
                    <span className="truncate font-medium">
                      {customer.name ?? customer.phone ?? "Guest"}
                    </span>
                    {customer.name === null ? null : (
                      <span className="truncate text-muted-foreground text-xs">
                        {customer.phone ?? customer.email ?? ""}
                      </span>
                    )}
                  </div>
                ),
              },
              { key: "segment", header: "Segment", cell: segmentBadge },
              {
                key: "orders",
                header: "Orders",
                className: "text-right tabular-nums",
                cell: (customer) => customer.totalOrders,
              },
              {
                key: "spend",
                header: "Spend",
                className: "text-right tabular-nums",
                cell: (customer) => money(customer.totalSpendPaise),
              },
              {
                key: "average",
                header: "Average",
                className: "text-right tabular-nums",
                cell: (customer) => (
                  <span className="text-muted-foreground">{money(customer.averageOrderPaise)}</span>
                ),
              },
              {
                key: "last",
                header: "Last in",
                cell: (customer) => (
                  <span className="text-muted-foreground">{lastIn(customer)}</span>
                ),
              },
              {
                key: "points",
                header: "Points",
                className: "text-right tabular-nums",
                cell: (customer) =>
                  customer.loyaltyPoints === 0 ? (
                    <span className="text-muted-foreground">-</span>
                  ) : (
                    customer.loyaltyPoints
                  ),
              },
            ]}
            item={(customer) => (
              <Item variant="outline" size="sm">
                <ItemContent className="min-w-0">
                  <ItemTitle>{customer.name ?? customer.phone ?? "Guest"}</ItemTitle>
                  <ItemDescription>
                    {customer.totalOrders} order{customer.totalOrders === 1 ? "" : "s"} ·{" "}
                    {money(customer.totalSpendPaise)}
                    {customer.lastVisitAt === null ? "" : ` · last in ${lastIn(customer)}`}
                  </ItemDescription>
                </ItemContent>
                <ItemActions className="flex-col items-end gap-1">
                  {segmentBadge(customer)}
                  {customer.loyaltyPoints === 0 ? null : (
                    <Badge variant="outline">{customer.loyaltyPoints} pts</Badge>
                  )}
                </ItemActions>
              </Item>
            )}
          />
        </div>
      )}
    </PageShell>
  );
}
