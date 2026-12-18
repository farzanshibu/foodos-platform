/**
 * SOT: kitchen-display, kds, ticket-board
 * WHAT   The pass. Tickets, how long each has been waiting, and one button per ticket.
 * WHY    Read from two metres away by somebody with their hands full, so the order number is
 *        large, the age and the state are badges, a late ticket is outlined in red, and the
 *        one action is a full-width 44px button - as tall as the filters above the board.
 *        There is nothing on the screen that is not a ticket. A combo appears as its
 *        constituent dishes, never as its own name - a kitchen cannot plate a price.
 * WHY    Interval tickets - a cinema seat ordering for the break - sit in their own lane,
 *        folded to a count until somebody opens it, so a held order is never cooked in the
 *        middle of the film just because it was next on the board.
 * HOW    Lateness is decided by the server, because a tablet with a wrong clock would
 *        otherwise turn the whole board red or none of it. The board refetches every eight
 *        seconds, in the background too; only the ticket whose button was pressed shows a
 *        spinner, so a busy pass can keep tapping other tickets while one request is in flight.
 * HOW    The bell listens for new (pending) tickets whatever the filter shows: from the board
 *        itself on All and New, from a small poll of New on the other filters.
 * HOW    Where a ticket goes is named by its order's place kind - "Seat J12", "Table T12" - and
 *        a ticket from before kinds were recorded shows its label alone (station/place-name.ts).
 * WHERE  services/orders/src/kitchen.handlers.ts, apps/web/src/features/station/*
 */
"use client";

import type { InputOf, OutputOf } from "@foodos/contracts";
import { Badge } from "@foodos/ui/badge";
import { Button } from "@foodos/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@foodos/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@foodos/ui/collapsible";
import { Denial } from "@foodos/ui/denial";
import { cn } from "@foodos/ui/lib/utils";
import { Separator } from "@foodos/ui/separator";
import { Skeleton } from "@foodos/ui/skeleton";
import { Spinner } from "@foodos/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@foodos/ui/toggle-group";
import {
  ArrowDown01Icon,
  CheckmarkCircle02Icon,
  ChefHatIcon,
  Clock01Icon,
  FireIcon,
  HourglassIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { BranchPicker } from "@/features/manage/branch-picker";
import { Empty, PageShell } from "@/features/manage/page-shell";
import { IntervalBadge, isInterval } from "@/features/station/interval-badge";
import { placeName } from "@/features/station/place-name";
import { StationControls } from "@/features/station/station-controls";
import { useArrivalAlert } from "@/features/station/use-arrival-alert";
import { duration } from "@/features/table/money";
import { useTRPC } from "@/trpc/react";

type Branch = OutputOf<"branch", "read">["items"][number];
type Ticket = OutputOf<"kitchenTicket", "read">["items"][number];
/** The actions that move a ticket forward a step - a subset of the contract's, so a renamed action breaks here. */
type Step = Extract<InputOf<"kitchenTicket", "manage">["action"], "accept" | "start" | "ready">;

const BUCKETS = [
  { key: "new", label: "New" },
  { key: "preparing", label: "Cooking" },
  { key: "ready", label: "Ready" },
  { key: "delayed", label: "Late" },
  { key: "all", label: "All" },
] as const;

type Bucket = (typeof BUCKETS)[number]["key"];

const POLL_MS = 8_000;

function nextStep(status: string): { action: Step; label: string } | null {
  switch (status) {
    case "pending":
      return { action: "accept", label: "Accept" };
    case "accepted":
      return { action: "start", label: "Start cooking" };
    case "preparing":
      return { action: "ready", label: "Mark ready" };
    default:
      return null;
  }
}

const STATUS = {
  pending: { label: "New", tone: "info" },
  accepted: { label: "Accepted", tone: "secondary" },
  preparing: { label: "Cooking", tone: "warning" },
  ready: { label: "Ready", tone: "success" },
  served: { label: "Served", tone: "outline" },
  cancelled: { label: "Cancelled", tone: "outline" },
} as const satisfies Record<
  Ticket["status"],
  { label: string; tone: "info" | "secondary" | "warning" | "success" | "outline" }
>;

export function KitchenDisplay({ branches }: { branches: Branch[] }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [branchId, setBranchId] = useState(branches[0]?.id ?? "");
  const [bucket, setBucket] = useState<Bucket>("all");
  const [moving, setMoving] = useState<ReadonlySet<string>>(new Set());

  const tickets = useQuery(
    trpc.kitchenTicket.list.queryOptions(
      { limit: 60, cursor: null, branchId, bucket },
      { enabled: branchId !== "", refetchInterval: POLL_MS, refetchIntervalInBackground: true },
    ),
  );

  /** All and New already hold every new ticket; any other filter needs its own small poll. */
  const boardHoldsNew = bucket === "all" || bucket === "new";
  const incoming = useQuery(
    trpc.kitchenTicket.list.queryOptions(
      { limit: 60, cursor: null, branchId, bucket: "new" },
      {
        enabled: branchId !== "" && !boardHoldsNew,
        refetchInterval: POLL_MS,
        refetchIntervalInBackground: true,
      },
    ),
  );
  const watched = boardHoldsNew ? tickets.data : incoming.data;
  const alert = useArrivalAlert({
    screen: "kitchen",
    label: "New tickets",
    scope: branchId,
    ids: watched?.items.filter((ticket) => ticket.status === "pending").map((ticket) => ticket.id),
  });

  const move = useMutation(
    trpc.kitchenTicket.ticketAction.mutationOptions({
      onSuccess: () => {
        void queryClient.invalidateQueries({ queryKey: trpc.kitchenTicket.list.queryKey() });
      },
    }),
  );

  const act = (ticket: Ticket, action: Step) => {
    setMoving((current) => new Set(current).add(ticket.id));
    // Per call, not per hook: two tickets tapped in a row each clear their own spinner. A
    // refusal is rendered by <Denial> above the board.
    void move
      .mutateAsync({ action, id: ticket.id })
      .catch(() => undefined)
      .finally(() => {
        setMoving((current) => {
          const next = new Set(current);
          next.delete(ticket.id);
          return next;
        });
      });
  };

  return (
    <PageShell
      title="Kitchen"
      description="Oldest ticket first. Tap once when it moves on."
      action={
        <>
          <StationControls alert={alert} />
          <BranchPicker branches={branches} value={branchId} onChange={setBranchId} />
        </>
      }
      toolbar={
        <>
          <ToggleGroup
            aria-label="Show tickets"
            variant="outline"
            className="flex-wrap"
            deselectable={false}
            value={[bucket]}
            onValueChange={(value) => {
              const chosen = BUCKETS.find((entry) => entry.key === value[0]);
              if (chosen !== undefined) setBucket(chosen.key);
            }}
          >
            {BUCKETS.map((entry) => (
              <ToggleGroupItem key={entry.key} value={entry.key} className="h-11 min-w-20 px-4">
                {entry.key === "delayed" ? (
                  <HugeiconsIcon icon={FireIcon} strokeWidth={2} data-icon="inline-start" />
                ) : null}
                {entry.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <span
            className="ml-auto flex items-center gap-1.5 text-muted-foreground text-xs"
            role="status"
          >
            {tickets.isFetching ? (
              <Spinner />
            ) : (
              <HugeiconsIcon icon={Clock01Icon} strokeWidth={2} className="size-4" />
            )}
            Live - updates every few seconds
          </span>
        </>
      }
    >
      {move.error === null ? null : <Denial error={move.error} resource="kitchenTicket" />}
      {tickets.error === null ? null : <Denial error={tickets.error} resource="kitchenTicket" />}

      {tickets.data === undefined ? (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4" aria-busy="true">
          {["one", "two", "three", "four"].map((key) => (
            <li key={key}>
              <Skeleton className="h-64 w-full rounded-3xl" />
            </li>
          ))}
        </ul>
      ) : (
        <Board
          tickets={tickets.data.items}
          bucket={bucket}
          moving={moving}
          isNew={alert.isNew}
          onAction={act}
        />
      )}
    </PageShell>
  );
}

/** The pass itself: interval tickets folded into their lane, everything else as a grid. */
function Board({
  tickets,
  bucket,
  moving,
  isNew,
  onAction,
}: {
  tickets: readonly Ticket[];
  bucket: Bucket;
  moving: ReadonlySet<string>;
  isNew: (id: string) => boolean;
  onAction: (ticket: Ticket, action: Step) => void;
}) {
  const [intervalOpen, setIntervalOpen] = useState(false);

  if (tickets.length === 0) {
    return (
      <Empty
        icon={ChefHatIcon}
        title={bucket === "all" ? "Nothing on the pass" : "Nothing here right now"}
        detail={
          bucket === "all"
            ? "Accepted orders land here the moment they are placed."
            : "Tickets show up here as they move. Switch to All to see the whole pass."
        }
      />
    );
  }

  const asap = tickets.filter((ticket) => !isInterval(ticket.serveTiming));
  const held = tickets.filter((ticket) => isInterval(ticket.serveTiming));

  return (
    <>
      {held.length === 0 ? null : (
        <IntervalLane count={held.length} open={intervalOpen} onOpenChange={setIntervalOpen}>
          <TicketGrid tickets={held} moving={moving} isNew={isNew} onAction={onAction} />
        </IntervalLane>
      )}
      {asap.length === 0 ? (
        <Empty
          icon={ChefHatIcon}
          title="Nothing to cook right now"
          detail="Only interval orders are waiting. Open the interval lane when the break is close."
        />
      ) : (
        <TicketGrid tickets={asap} moving={moving} isNew={isNew} onAction={onAction} />
      )}
    </>
  );
}

function TicketGrid({
  tickets,
  moving,
  isNew,
  onAction,
}: {
  tickets: readonly Ticket[];
  moving: ReadonlySet<string>;
  isNew: (id: string) => boolean;
  onAction: (ticket: Ticket, action: Step) => void;
}) {
  return (
    <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
      {tickets.map((ticket) => (
        <li key={ticket.id} data-arrived={isNew(ticket.id)}>
          <TicketCard
            ticket={ticket}
            pending={moving.has(ticket.id)}
            onAction={(action) => {
              onAction(ticket, action);
            }}
          />
        </li>
      ))}
    </ul>
  );
}

/**
 * Folded to a count by default: the lane exists so the pass knows what is coming at the
 * break, not so it competes with what has to go out now.
 */
function IntervalLane({
  count,
  open,
  onOpenChange,
  children,
}: {
  count: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} className="flex flex-col gap-4">
      <CollapsibleTrigger
        render={
          <Button
            variant="outline"
            size="touch"
            className="group/lane w-full justify-between rounded-3xl"
          />
        }
      >
        <span className="flex items-center gap-2">
          <HugeiconsIcon icon={HourglassIcon} strokeWidth={2} className="size-5" />
          Held for the interval
          <Badge variant="info" className="tabular-nums">
            {count}
          </Badge>
        </span>
        <span className="flex items-center gap-1.5 text-muted-foreground text-sm">
          {open ? "Hide" : "Show"}
          <HugeiconsIcon
            icon={ArrowDown01Icon}
            strokeWidth={2}
            className="size-4 transition-transform group-data-open/lane:rotate-180"
          />
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent>{children}</CollapsibleContent>
    </Collapsible>
  );
}

function TicketCard({
  ticket,
  onAction,
  pending,
}: {
  ticket: Ticket;
  onAction: (action: Step) => void;
  pending: boolean;
}) {
  const step = nextStep(ticket.status);
  const status = STATUS[ticket.status];

  return (
    // The red outline is the one signal meant to be read from across the kitchen, so it is
    // a state of the card itself rather than another badge competing with the dishes.
    <Card className={cn("h-full", ticket.isDelayed && "ring-2 ring-destructive")}>
      <CardHeader>
        <CardTitle>
          <span className="font-bold text-3xl tabular-nums leading-none">
            #{ticket.orderNumber}
          </span>
        </CardTitle>
        <CardDescription>
          <span className="font-medium text-base">
            {placeName(ticket.placeLabel, ticket.placeKind) ?? "Takeaway"}
          </span>
          {ticket.stationName === null ? "" : ` · ${ticket.stationName}`}
        </CardDescription>
        <CardAction className="flex flex-col items-end gap-1.5">
          <Badge variant={ticket.isDelayed ? "destructive" : "secondary"}>
            <HugeiconsIcon icon={ticket.isDelayed ? FireIcon : Clock01Icon} strokeWidth={2} />
            {duration(ticket.ageSeconds)}
          </Badge>
          <Badge variant={status.tone}>{status.label}</Badge>
          {isInterval(ticket.serveTiming) ? <IntervalBadge /> : null}
          {ticket.priority === "high" ? <Badge variant="destructive">Priority</Badge> : null}
        </CardAction>
      </CardHeader>
      <Separator />
      <CardContent className="flex-1">
        <ul className="flex flex-col gap-3">
          {ticket.lines.map((line, index) => (
            <li key={`${line.nameSnapshot}-${String(index)}`} className="flex gap-3">
              <span className="w-8 shrink-0 font-bold text-foreground text-lg tabular-nums">
                {line.quantity}×
              </span>
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="font-medium text-foreground text-lg leading-snug">
                  {line.nameSnapshot}
                  {line.variantNameSnapshot === null ? null : (
                    <span className="font-normal text-muted-foreground">
                      {" "}
                      ({line.variantNameSnapshot})
                    </span>
                  )}
                </span>
                {line.modifiers.length === 0 ? null : (
                  <span className="text-muted-foreground text-sm">{line.modifiers.join(", ")}</span>
                )}
                {line.comboNameSnapshot === null ? null : (
                  <span className="text-muted-foreground text-xs">
                    part of {line.comboNameSnapshot}
                  </span>
                )}
                {line.notes === null ? null : (
                  <span className="font-semibold text-destructive text-sm">{line.notes}</span>
                )}
              </div>
            </li>
          ))}
        </ul>
      </CardContent>
      <CardFooter>
        {step === null ? (
          <p className="flex w-full items-center justify-center gap-2 py-2.5 text-muted-foreground text-sm">
            <HugeiconsIcon icon={CheckmarkCircle02Icon} strokeWidth={2} className="size-4" />
            Nothing left to do here
          </p>
        ) : (
          <Button
            size="touch"
            variant={step.action === "ready" ? "default" : "secondary"}
            className="w-full"
            disabled={pending}
            onClick={() => {
              onAction(step.action);
            }}
          >
            {pending ? <Spinner data-icon="inline-start" /> : null}
            {step.label}
          </Button>
        )}
      </CardFooter>
    </Card>
  );
}
