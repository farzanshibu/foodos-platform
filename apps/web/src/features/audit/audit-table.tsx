/**
 * SOT: audit-toolbar, audit-filters, audit-table-ui, filter-options-from-data
 * WHAT   Search plus entity, action and role filters over the audit trail, with Clear.
 * WHY    A wall of rows is not an audit log you can answer questions with. The filters'
 *        options are derived from the fetched rows themselves, so a dropdown can never
 *        offer a choice that returns nothing - the option list and the data cannot drift.
 * WHY    Entities are shown by the registry's label ("Menu items"), not the key
 *        ("menuItem"), and each action is a badge whose tone says what kind of change it
 *        was, so the column can be scanned rather than read.
 * HOW    <AuditTable items={items} /> from the audit page. Filtering happens in the
 *        component over what the server already sent: the page's query is capped by the
 *        contract (200 rows), so no client-side paging fiction is created here.
 * HOW    Times render in UTC on the server and in the reader's own zone once the page is
 *        live: the server cannot know the zone, and printing its guess would be a wrong
 *        time stated confidently.
 * WHERE  apps/web/src/app/(dashboard)/audit/page.tsx, packages/contracts/src/resources/audit.contract.ts
 */
"use client";

import { isResourceKey, OPERATIONS, type Operation, RESOURCES } from "@foodos/registry";
import { Badge } from "@foodos/ui/badge";
import { Button } from "@foodos/ui/button";
import { Card } from "@foodos/ui/card";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@foodos/ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@foodos/ui/input-group";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@foodos/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@foodos/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@foodos/ui/toggle-group";
import { FilterRemoveIcon, ScrollTextIcon, Search01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useState, useSyncExternalStore } from "react";

export type AuditItem = {
  readonly id: string;
  readonly resource: string;
  readonly operation: string;
  readonly actorId: string;
  readonly actorRole: string;
  readonly outcome: string;
  readonly createdAt: Date;
};

/** The "no filter" value. No resource, operation or role is called this. */
const ALL = "*";

type BadgeTone = NonNullable<React.ComponentProps<typeof Badge>["variant"]>;

/** What kind of change an operation is, as a tone. Keyed by the registry's operations. */
const OPERATION_TONE: Readonly<Record<Operation, BadgeTone>> = {
  create: "success",
  read: "outline",
  update: "info",
  delete: "destructive",
  manage: "secondary",
};

function toneOf(operation: string): BadgeTone {
  const known = OPERATIONS.find((candidate) => candidate === operation);
  return known === undefined ? "outline" : OPERATION_TONE[known];
}

/** The registry's name for an entity, or the raw key for one it no longer declares. */
function entityLabel(resource: string): string {
  return isResourceKey(resource) ? RESOURCES[resource].label : resource;
}

function unique(values: readonly string[]): readonly string[] {
  return [...new Set(values)].sort();
}

const SERVER_TIME = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});
const LOCAL_TIME = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

const noSubscription = () => () => undefined;

/** False on the server and for the hydrating render, true once the page is live. */
function useLive(): boolean {
  return useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
}

export function AuditTable({ items }: { items: readonly AuditItem[] }) {
  const live = useLive();
  const [query, setQuery] = useState("");
  const [entity, setEntity] = useState(ALL);
  const [action, setAction] = useState(ALL);
  const [role, setRole] = useState(ALL);

  // Options come from the data, so every choice a filter offers has at least one row.
  const entities = unique(items.map((item) => item.resource)).map((value) => ({
    value,
    label: entityLabel(value),
  }));
  const actions = unique(
    items
      .filter((item) => entity === ALL || item.resource === entity)
      .map((item) => item.operation),
  );
  const roles = unique(items.map((item) => item.actorRole));

  const entityItems = [{ value: ALL, label: "All entities" }, ...entities];
  const actionItems = [
    { value: ALL, label: "All actions" },
    ...actions.map((value) => ({ value, label: value })),
  ];

  const needle = query.trim().toLowerCase();
  const visible = items.filter((item) => {
    if (entity !== ALL && item.resource !== entity) return false;
    if (action !== ALL && item.operation !== action) return false;
    if (role !== ALL && item.actorRole !== role) return false;
    if (needle === "") return true;
    const haystack = `${entityLabel(item.resource)} ${item.resource}.${item.operation} ${item.actorRole} ${item.outcome}`;
    return haystack.toLowerCase().includes(needle);
  });

  const dirty = query !== "" || entity !== ALL || action !== ALL || role !== ALL;

  function clear(): void {
    setQuery("");
    setEntity(ALL);
    setAction(ALL);
    setRole(ALL);
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <InputGroup className="w-full sm:w-64">
          <InputGroupInput
            type="search"
            aria-label="Search the audit log"
            placeholder="Search the audit log"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <InputGroupAddon>
            <HugeiconsIcon icon={Search01Icon} strokeWidth={2} />
          </InputGroupAddon>
        </InputGroup>

        <Select
          items={entityItems}
          value={entity}
          onValueChange={(value) => {
            setEntity(value ?? ALL);
            setAction(ALL);
          }}
        >
          <SelectTrigger aria-label="Filter by entity" className="w-full sm:w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {entityItems.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>

        <Select
          items={actionItems}
          value={action}
          onValueChange={(value) => {
            setAction(value ?? ALL);
          }}
        >
          <SelectTrigger aria-label="Filter by action" className="w-full capitalize sm:w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {actionItems.map((option) => (
                <SelectItem key={option.value} value={option.value} className="capitalize">
                  {option.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>

        {/* Who did it, by rank. Only worth a control once there is more than one rank. */}
        {roles.length > 1 ? (
          <ToggleGroup
            variant="outline"
            spacing={0}
            aria-label="Filter by role"
            value={role === ALL ? [] : [role]}
            onValueChange={(next) => {
              setRole(next[0] ?? ALL);
            }}
          >
            {roles.map((value) => (
              <ToggleGroupItem key={value} value={value} className="capitalize">
                {value}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        ) : null}

        {dirty ? (
          <Button variant="ghost" onClick={clear}>
            <HugeiconsIcon icon={FilterRemoveIcon} strokeWidth={2} data-icon="inline-start" />
            Clear
          </Button>
        ) : null}

        <span className="ml-auto text-muted-foreground text-sm tabular-nums" aria-live="polite">
          {String(visible.length)} of {String(items.length)}
        </span>
      </div>

      <Card className="py-0">
        {visible.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <HugeiconsIcon icon={ScrollTextIcon} strokeWidth={2} />
              </EmptyMedia>
              <EmptyTitle>{dirty ? "Nothing matches those filters" : "No activity yet"}</EmptyTitle>
              <EmptyDescription>
                {dirty
                  ? "Clear the filters to see everything the log holds."
                  : "Every change anybody makes is recorded here, with who made it and whether it was allowed."}
              </EmptyDescription>
            </EmptyHeader>
            {dirty ? (
              <EmptyContent>
                <Button variant="outline" onClick={clear}>
                  Clear filters
                </Button>
              </EmptyContent>
            ) : null}
          </Empty>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-5">Action</TableHead>
                <TableHead>Actor</TableHead>
                <TableHead>Outcome</TableHead>
                <TableHead className="pr-5 text-right">When</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((entry) => (
                <TableRow key={entry.id}>
                  <TableCell className="pl-5">
                    <div className="flex items-center gap-2">
                      <Badge variant={toneOf(entry.operation)} className="capitalize">
                        {entry.operation}
                      </Badge>
                      <span className="font-medium">{entityLabel(entry.resource)}</span>
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-col">
                      <span className="capitalize">{entry.actorRole}</span>
                      <span
                        className="font-mono text-muted-foreground text-xs"
                        title={entry.actorId}
                      >
                        {entry.actorId.slice(0, 8)}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell>
                    {/* The bus only ever writes "success": a refusal never reaches a
                        consumer, so it never becomes a row here. Anything else is a value
                        this column has not seen before and is worth flagging rather than
                        quietly painting green. */}
                    <Badge
                      variant={entry.outcome === "success" ? "success" : "warning"}
                      className="capitalize"
                    >
                      {entry.outcome}
                    </Badge>
                  </TableCell>
                  <TableCell className="pr-5 text-right text-muted-foreground tabular-nums">
                    <time dateTime={entry.createdAt.toISOString()}>
                      {live
                        ? LOCAL_TIME.format(entry.createdAt)
                        : `${SERVER_TIME.format(entry.createdAt)} UTC`}
                    </time>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
    </div>
  );
}
