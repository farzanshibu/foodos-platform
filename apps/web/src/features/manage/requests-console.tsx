/**
 * SOT: requests-console, request-inbox, sla-countdown
 * WHAT   The live inbox of everything guests have asked for, grouped by who should answer it.
 * WHY    A request is only useful if somebody sees it within a minute, so this screen is
 *        sorted by what is closest to breaching its SLA rather than by what arrived first -
 *        and a breach is shown as a fact from the server, not a countdown a tablet computed.
 * HOW    Whatever a guest filled in is rendered from the summary the requests service built
 *        against that type's own form. This screen knows no request types either. How long a
 *        request has waited is measured against the moment the list was last fetched, so the
 *        number moves with every poll instead of freezing at first render.
 * HOW    Where a request came from is said in the venue's own noun - "Table T12", "Seat J12" -
 *        from the place kind the requests service copied off the guest's QR session, with the
 *        nouns from place-words.ts. A request older than that field shows its bare label.
 * HOW    The bell and the tab title count new (submitted) requests. Changing the branch or
 *        the "who it is for" filter starts a fresh baseline, so switching filters never
 *        chimes. The list keeps polling in the background so a hidden tab keeps counting.
 * WHERE  services/requests/src/request.handlers.ts, apps/web/src/features/station/*,
 *        apps/web/src/features/manage/place-words.ts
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
import { Denial } from "@foodos/ui/denial";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@foodos/ui/dropdown-menu";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@foodos/ui/empty";
import { Gate } from "@foodos/ui/gate";
import { cn } from "@foodos/ui/lib/utils";
import { Skeleton } from "@foodos/ui/skeleton";
import { Spinner } from "@foodos/ui/spinner";
import { toast } from "@foodos/ui/toast";
import { ToggleGroup, ToggleGroupItem } from "@foodos/ui/toggle-group";
import {
  Alert02Icon,
  Cancel01Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  MoreVerticalIcon,
  Notification01Icon,
  PlayIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { BranchPicker } from "@/features/manage/branch-picker";
import { PageShell } from "@/features/manage/page-shell";
import { wordsFor } from "@/features/manage/place-words";
import { StationControls } from "@/features/station/station-controls";
import { useArrivalAlert } from "@/features/station/use-arrival-alert";
import { duration } from "@/features/table/money";
import { useTRPC } from "@/trpc/react";

type Branch = OutputOf<"branch", "read">["items"][number];
type ServiceRequest = OutputOf<"serviceRequest", "read">["items"][number];
/** The actions that move a request forward a step - a subset of the contract's, so a renamed action breaks here. */
type Step = Extract<
  InputOf<"serviceRequest", "manage">["action"],
  "acknowledge" | "start" | "complete"
>;
type Tone = NonNullable<React.ComponentProps<typeof Badge>["variant"]>;

/** "all" stands for no destination filter; it is never sent. */
const DESTINATIONS = [
  { key: "all", label: "Everything" },
  { key: "waiter", label: "Waiters" },
  { key: "kitchen", label: "Kitchen" },
  { key: "manager", label: "Manager" },
  { key: "counter", label: "Counter" },
] as const;

const POLL_MS = 8_000;

const STEPS = {
  acknowledge: { label: "On it", icon: Tick02Icon },
  start: { label: "Start", icon: PlayIcon },
  complete: { label: "Done", icon: CheckmarkCircle02Icon },
} as const satisfies Record<Step, { label: string; icon: IconSvgElement }>;

/**
 * Each status's badge, and what the toast says when the service answers with it. A switch
 * with no default over the contract's union, so a new status is a compile error here.
 */
function lookOf(status: ServiceRequest["status"]): { label: string; tone: Tone; done: string } {
  switch (status) {
    case "submitted":
      return { label: "New", tone: "info", done: "is waiting" };
    case "acknowledged":
      return { label: "Acknowledged", tone: "secondary", done: "acknowledged" };
    case "in_progress":
      return { label: "In progress", tone: "warning", done: "started" };
    case "completed":
      return { label: "Done", tone: "success", done: "done" };
    case "rejected":
      return { label: "Declined", tone: "outline", done: "declined" };
    case "cancelled":
      return { label: "Cancelled", tone: "outline", done: "cancelled" };
  }
}

/**
 * Where a request came from, in the venue's own noun. A request made before the kind was kept
 * shows its bare label: "J12" is still true, where guessing "Table J12" for a cinema seat is
 * the mistake this exists to stop.
 */
function placeOf(request: ServiceRequest): string {
  if (request.placeLabel === null) return "No table or seat";
  if (request.placeKind === null) return request.placeLabel;
  return `${wordsFor(request.placeKind).labelField} ${request.placeLabel}`;
}

function nextStep(status: ServiceRequest["status"]): Step | null {
  switch (status) {
    case "submitted":
      return "acknowledge";
    case "acknowledged":
      return "start";
    case "in_progress":
      return "complete";
    default:
      return null;
  }
}

export function RequestsConsole({ branches }: { branches: Branch[] }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [branchId, setBranchId] = useState(branches[0]?.id ?? "");
  const [destination, setDestination] = useState<string>("all");
  /** The card whose button was pressed, so only that one spins. */
  const [acting, setActing] = useState<string | null>(null);

  const requests = useQuery(
    trpc.serviceRequest.list.queryOptions(
      {
        limit: 60,
        cursor: null,
        bucket: "active",
        mineOnly: false,
        ...(branchId === "" ? {} : { branchId }),
        ...(destination === "all" ? {} : { destination }),
      },
      { refetchInterval: POLL_MS, refetchIntervalInBackground: true },
    ),
  );

  const alert = useArrivalAlert({
    screen: "requests",
    label: "New requests",
    scope: `${branchId}|${destination}`,
    ids: requests.data?.items
      .filter((request) => request.status === "submitted")
      .map((request) => request.id),
  });

  const act = useMutation(
    trpc.serviceRequest.staffAction.mutationOptions({
      onSuccess: (request) => {
        void queryClient.invalidateQueries({ queryKey: trpc.serviceRequest.list.queryKey() });
        toast.success(`${request.requestTypeName} ${lookOf(request.status).done}`);
      },
      onSettled: () => {
        setActing(null);
      },
    }),
  );

  /** Closest to breaching first. A queue sorted by arrival is a queue that lets one go cold. */
  const ordered = [...(requests.data?.items ?? [])].sort((left, right) => {
    if (left.slaBreached !== right.slaBreached) return left.slaBreached ? -1 : 1;
    return new Date(left.submittedAt).getTime() - new Date(right.submittedAt).getTime();
  });
  const breached = ordered.filter((request) => request.slaBreached).length;

  return (
    <PageShell
      title="Requests"
      description="What guests have asked for, most urgent first."
      action={
        <>
          <StationControls alert={alert} />
          <BranchPicker branches={branches} value={branchId} onChange={setBranchId} />
        </>
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="-mx-1 max-w-full overflow-x-auto px-1 pb-1">
          <ToggleGroup
            variant="outline"
            aria-label="Who it is for"
            deselectable={false}
            value={[destination]}
            onValueChange={(next) => {
              const chosen = next[0];
              if (chosen !== undefined) setDestination(chosen);
            }}
          >
            {DESTINATIONS.map((entry) => (
              <ToggleGroupItem key={entry.key} value={entry.key}>
                {entry.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
        <div className="flex items-center gap-3">
          {breached === 0 ? null : (
            <Badge variant="destructive">
              <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} data-icon="inline-start" />
              {breached} overdue
            </Badge>
          )}
          <p className="flex items-center gap-1.5 text-muted-foreground text-xs">
            {requests.isFetching ? (
              <Spinner aria-hidden="true" className="size-3" />
            ) : (
              <span aria-hidden="true" className="size-2 rounded-full bg-success" />
            )}
            Live · updates every {POLL_MS / 1000}s
          </p>
        </div>
      </div>

      {act.error === null ? null : <Denial error={act.error} resource="serviceRequest" />}

      {requests.data === undefined ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((index) => (
            <Skeleton key={index} className="h-44 w-full" />
          ))}
        </div>
      ) : ordered.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <HugeiconsIcon icon={Notification01Icon} strokeWidth={2} />
            </EmptyMedia>
            <EmptyTitle>Nothing outstanding</EmptyTitle>
            <EmptyDescription>
              Requests from tables and seats show up here the moment somebody taps a card.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {ordered.map((request) => (
            <li key={request.id} data-arrived={alert.isNew(request.id)}>
              <RequestCard
                request={request}
                now={requests.dataUpdatedAt}
                busy={act.isPending && acting === request.id}
                disabled={act.isPending}
                onAction={(action) => {
                  setActing(request.id);
                  act.mutate(
                    action === "reject"
                      ? { action: "reject", id: request.id, reason: "Cannot do this right now" }
                      : { action, id: request.id },
                  );
                }}
              />
            </li>
          ))}
        </ul>
      )}
    </PageShell>
  );
}

function RequestCard({
  request,
  now,
  busy,
  disabled,
  onAction,
}: {
  request: ServiceRequest;
  now: number;
  busy: boolean;
  disabled: boolean;
  onAction: (action: Step | "reject") => void;
}) {
  const step = nextStep(request.status);
  const status = lookOf(request.status);
  const waiting = (now - new Date(request.submittedAt).getTime()) / 1000;

  return (
    <Card size="sm" className={cn("h-full", request.slaBreached && "ring-2 ring-destructive/60")}>
      <CardHeader>
        <CardTitle>{request.requestTypeName}</CardTitle>
        <CardDescription>
          {placeOf(request)}
          {request.guestName === null ? "" : ` · ${request.guestName}`}
        </CardDescription>
        <CardAction className="flex flex-col items-end gap-1">
          <Badge variant={request.slaBreached ? "destructive" : "secondary"}>
            <HugeiconsIcon
              icon={request.slaBreached ? Alert02Icon : Clock01Icon}
              strokeWidth={2}
              data-icon="inline-start"
            />
            {duration(waiting)}
            {request.slaBreached ? " · overdue" : ""}
          </Badge>
          <Badge variant={status.tone}>{status.label}</Badge>
        </CardAction>
      </CardHeader>

      <CardContent className="flex-1">
        {request.formSummary.length === 0 ? null : (
          <dl className="flex flex-col gap-1 text-sm">
            {request.formSummary.map((entry) => (
              <div key={entry.label} className="flex gap-2">
                <dt className="text-muted-foreground">{entry.label}:</dt>
                <dd className="text-foreground">{entry.value}</dd>
              </div>
            ))}
          </dl>
        )}
      </CardContent>

      <CardFooter>
        <Gate resource="serviceRequest" operation="manage">
          <div className="flex w-full gap-2">
            {step === null ? null : (
              <Button
                size="touch"
                className="flex-1"
                disabled={disabled}
                onClick={() => {
                  onAction(step);
                }}
              >
                {busy ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <HugeiconsIcon icon={STEPS[step].icon} strokeWidth={2} data-icon="inline-start" />
                )}
                {STEPS[step].label}
              </Button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    size="icon-touch"
                    variant="outline"
                    aria-label={`More for ${request.requestTypeName}`}
                    className={cn(step === null && "ml-auto")}
                  />
                }
              >
                <HugeiconsIcon icon={MoreVerticalIcon} strokeWidth={2} />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuGroup>
                  <DropdownMenuItem
                    variant="destructive"
                    disabled={disabled}
                    onSelect={() => {
                      onAction("reject");
                    }}
                  >
                    <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} />
                    Can&apos;t do this
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </Gate>
      </CardFooter>
    </Card>
  );
}
