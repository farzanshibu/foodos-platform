/**
 * SOT: orders-console, order-list-ui, order-status-actions
 * WHAT   The screen a manager works the floor from: what came in, what stage it is at, and
 *        the one button that moves it on.
 * WHY    Exactly one action is offered per order, because the state machine only permits one
 *        next step - offering five and letting four of them fail is a console that teaches
 *        people to ignore errors. The transition rules live in the orders service; this
 *        screen renders the step that service would accept. Cancelling is the only other
 *        thing an order can do, so it lives behind the card's menu and asks first: it is the
 *        one tap on this screen a guest finds out about.
 * WHY    A branch with seats also gets a By seat view of In progress: the runner's walk for a
 *        cinema, screen by screen and row by row, interval orders apart. It is offered only
 *        where there are seats, because a restaurant would see one empty view and a toggle that
 *        does nothing.
 * HOW    Polled, not pushed. New orders appear on their own; nobody has to remember to refresh.
 *        How long an order has been waiting is measured against the moment the list was last
 *        fetched, not the moment the card rendered, so it moves with every poll.
 * HOW    The New tab and the waiting list are watched from every tab - one poll each, shared
 *        with the tab that shows them - so the bell, the title count and the tabs' own counts
 *        hear a new order or a party at the door whatever is on screen. Polls continue while
 *        the tab is in the background so that count is true when somebody looks back.
 * HOW    A card names its place with the order's own kind ("Seat H14", "Table 12"). An order
 *        from before kinds were recorded borrows "Seat" from the seat directory when that place
 *        is a known seat, and otherwise shows its label alone rather than guess "Table".
 * HOW    Collect sends the order's total as the cash taken. The service refuses less than what
 *        is still due, or anything once nothing is due (another device already collected);
 *        that refusal is drawn on the card that was tapped, and the list is re-read so the
 *        card shows what the order really owes - see useCollect.
 * WHERE  services/orders/src/constants.ts, services/orders/src/order.handlers.ts,
 *        apps/web/src/features/station/*
 */
"use client";

import type { OutputOf } from "@foodos/contracts";
import { usePermission } from "@foodos/ui/access-gate";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@foodos/ui/alert-dialog";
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
import { Denial, type DenialError } from "@foodos/ui/denial";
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
import { Separator } from "@foodos/ui/separator";
import { Skeleton } from "@foodos/ui/skeleton";
import { Spinner } from "@foodos/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@foodos/ui/tabs";
import { toast } from "@foodos/ui/toast";
import { ToggleGroup, ToggleGroupItem } from "@foodos/ui/toggle-group";
import {
  Cancel01Icon,
  Cash01Icon,
  CheckmarkCircle02Icon,
  ChefHatIcon,
  Dish01Icon,
  GridViewIcon,
  Invoice01Icon,
  MoreVerticalIcon,
  SeatSelectorIcon,
  SpoonAndForkIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { BranchPicker } from "@/features/manage/branch-picker";
import { PageShell } from "@/features/manage/page-shell";
import { type PlaceKind, wordsFor } from "@/features/manage/place-words";
import { WAITING_POLL_MS, WaitingQueue, waitingQueueInput } from "@/features/manage/waiting-queue";
import { IntervalBadge, isInterval } from "@/features/station/interval-badge";
import { placeName } from "@/features/station/place-name";
import { SeatRunner } from "@/features/station/seat-runner";
import { StationControls } from "@/features/station/station-controls";
import { preferenceKey, readPreference, writePreference } from "@/features/station/station-storage";
import { useArrivalAlert } from "@/features/station/use-arrival-alert";
import { type SeatDirectory, useSeatDirectory } from "@/features/station/use-seat-directory";
import { duration, money } from "@/features/table/money";
import { useTRPC } from "@/trpc/react";

type Branch = OutputOf<"branch", "read">["items"][number];
type Order = OutputOf<"order", "read">["items"][number];
type Action = "accept" | "start_preparing" | "mark_ready" | "mark_served" | "complete";
type Tone = NonNullable<React.ComponentProps<typeof Badge>["variant"]>;

const BUCKETS = [
  { key: "waiting", label: "Waiting" },
  { key: "new", label: "New" },
  { key: "active", label: "In progress" },
  { key: "completed", label: "Completed" },
  { key: "cancelled", label: "Cancelled" },
] as const;

type Bucket = (typeof BUCKETS)[number]["key"];

/** How In progress is laid out. "seats" is only offered where the branch has seats. */
const ARRANGEMENTS = [
  { key: "cards", label: "Cards", icon: GridViewIcon },
  { key: "seats", label: "By seat", icon: SeatSelectorIcon },
] as const;

type Arrangement = (typeof ARRANGEMENTS)[number]["key"];

const POLL_MS = 10_000;

/** Arrivals are watched across two lists, so each id says which one it came from. */
const orderArrival = (id: string) => `order:${id}`;
const partyArrival = (id: string) => `cart:${id}`;

type Look = { label: string; tone: Tone; done: string };

/**
 * Every status the contract can send, drawn once: its badge, and what the toast says when the
 * service answers with it. A switch over the contract's union with no default, so a new
 * status is a compile error here rather than an order that renders with no badge at all.
 */
function lookOf(status: Order["status"]): Look {
  switch (status) {
    case "created":
    case "payment_pending":
      return { label: "New", tone: "info", done: "is new" };
    case "paid":
      return { label: "New", tone: "info", done: "is paid" };
    case "accepted":
      return { label: "Accepted", tone: "secondary", done: "accepted" };
    case "preparing":
      return { label: "Cooking", tone: "warning", done: "is cooking" };
    case "ready":
      return { label: "Ready", tone: "success", done: "is ready" };
    case "served":
      return { label: "Served", tone: "secondary", done: "served" };
    case "completed":
      return { label: "Completed", tone: "outline", done: "completed" };
    case "cancelled_by_customer":
      return { label: "Cancelled by guest", tone: "destructive", done: "cancelled by the guest" };
    case "cancelled_by_restaurant":
      return { label: "Cancelled", tone: "destructive", done: "cancelled" };
    case "payment_failed":
      return { label: "Payment failed", tone: "destructive", done: "payment failed" };
    case "refunded":
      return { label: "Refunded", tone: "outline", done: "refunded" };
  }
}

type Step = { action: Action; label: string; icon: IconSvgElement };

/**
 * The one step the orders service will accept from here. Null means this order is waiting on
 * something else - a payment, or nothing at all because it is finished.
 */
function nextStep(status: Order["status"]): Step | null {
  switch (status) {
    // Unpaid is fine: payment is taken at the end, so an order can be accepted on arrival.
    case "payment_pending":
    case "paid":
      return { action: "accept", label: "Accept", icon: Tick02Icon };
    case "accepted":
      return { action: "start_preparing", label: "Start cooking", icon: ChefHatIcon };
    case "preparing":
      return { action: "mark_ready", label: "Mark ready", icon: Dish01Icon };
    case "ready":
      return { action: "mark_served", label: "Mark served", icon: SpoonAndForkIcon };
    case "served":
      return { action: "complete", label: "Complete", icon: CheckmarkCircle02Icon };
    default:
      return null;
  }
}

const isBucket = (value: unknown): value is Bucket => BUCKETS.some((entry) => entry.key === value);

export function OrdersConsole({ branches }: { branches: Branch[] }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [branchId, setBranchId] = useState(branches[0]?.id ?? "");
  const [bucket, setBucket] = useState<Bucket>("active");
  const [cancelling, setCancelling] = useState<Order | null>(null);
  const [arrangement, arrange] = useArrangement();
  const seats = useSeatDirectory(branchId);
  const { alert, countFor } = useArrivals(branchId);

  const orders = useQuery(
    trpc.order.list.queryOptions(
      {
        limit: 50,
        cursor: null,
        bucket: bucket === "waiting" ? "active" : bucket,
        ...(branchId === "" ? {} : { branchId }),
      },
      {
        enabled: bucket !== "waiting",
        refetchInterval: POLL_MS,
        refetchIntervalInBackground: true,
      },
    ),
  );

  const offersSeats = seats.hasSeats && bucket === "active";
  const bySeat = offersSeats && arrangement === "seats";

  /** Which card's button was pressed, so only that one spins while every card waits. */
  const [acting, setActing] = useState<{ id: string; what: "step" | "collect" } | null>(null);

  const move = useMutation(
    trpc.order.setStatus.mutationOptions({
      onSuccess: (order) => {
        void queryClient.invalidateQueries({ queryKey: trpc.order.list.queryKey() });
        toast.success(`#${order.orderNumber} ${lookOf(order.status).done}`);
      },
      onSettled: () => {
        setActing(null);
      },
    }),
  );

  const collect = useCollect(() => {
    setActing(null);
  });

  const busy = move.isPending || collect.isPending;
  const steppingId = acting?.what === "step" ? acting.id : null;
  const collectingId = acting?.what === "collect" ? acting.id : null;
  const step = (order: Order, action: Action) => {
    setActing({ id: order.id, what: "step" });
    move.mutate({ action, id: order.id });
  };
  const settle = (order: Order) => {
    setActing({ id: order.id, what: "collect" });
    collect.run(order);
  };

  const list =
    orders.data === undefined ? (
      <CardsSkeleton />
    ) : orders.data.items.length === 0 ? (
      <NoOrders hasSeats={seats.hasSeats} />
    ) : bySeat ? (
      <SeatRunner
        orders={orders.data.items}
        directory={seats}
        now={orders.dataUpdatedAt}
        status={(order) => (
          <Badge variant={lookOf(order.status).tone}>{lookOf(order.status).label}</Badge>
        )}
        isNew={(orderId) => alert.isNew(orderArrival(orderId))}
        deliveringId={steppingId}
        disabled={busy}
        onDelivered={(order) => {
          step(order, "mark_served");
        }}
      />
    ) : (
      <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {orders.data.items.map((order) => (
          <li key={order.id} data-arrived={alert.isNew(orderArrival(order.id))}>
            <OrderCard
              order={order}
              placeKind={placeKindOf(order, seats)}
              now={orders.dataUpdatedAt}
              stepping={steppingId === order.id}
              collecting={collectingId === order.id}
              refusal={collect.refusalFor(order.id)}
              disabled={busy}
              onStep={(action) => {
                step(order, action);
              }}
              onCancel={() => {
                setCancelling(order);
              }}
              onCollect={() => {
                settle(order);
              }}
            />
          </li>
        ))}
      </ul>
    );

  // Baskets sent from the door are not orders yet, so they get their own view.
  const body =
    bucket === "waiting" ? (
      <WaitingQueue branchId={branchId} isNew={(cartId) => alert.isNew(partyArrival(cartId))} />
    ) : (
      list
    );

  return (
    <PageShell
      title="Orders"
      description="Everything on the floor right now, oldest first."
      action={
        <>
          <StationControls alert={alert} />
          <BranchPicker branches={branches} value={branchId} onChange={setBranchId} />
        </>
      }
    >
      <Tabs
        value={bucket}
        onValueChange={(next) => {
          if (isBucket(next)) setBucket(next);
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="-mx-1 max-w-full overflow-x-auto px-1 pb-1">
            <TabsList>
              {BUCKETS.map((entry) => (
                <TabsTrigger key={entry.key} value={entry.key} className="px-3">
                  {entry.label}
                  <TabCount count={countFor(entry.key)} />
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {offersSeats ? <ArrangementToggle value={arrangement} onChange={arrange} /> : null}
            {bucket === "waiting" ? null : <LiveHint fetching={orders.isFetching} />}
          </div>
        </div>

        {move.error === null ? null : <Denial error={move.error} resource="order" />}

        {BUCKETS.map((entry) => (
          <TabsContent key={entry.key} value={entry.key} className="pt-2">
            {entry.key === bucket ? body : null}
          </TabsContent>
        ))}
      </Tabs>

      <AlertDialog
        open={cancelling !== null}
        onOpenChange={(open) => {
          if (!open) setCancelling(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel order #{cancelling?.orderNumber}?</AlertDialogTitle>
            <AlertDialogDescription>
              The guest is told the restaurant cancelled it, and the kitchen stops working on it.
              This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep the order</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (cancelling === null) return;
                move.mutate({
                  action: "cancel",
                  id: cancelling.id,
                  reason: "Cancelled by the restaurant",
                });
                setCancelling(null);
              }}
            >
              Cancel order
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageShell>
  );
}

/**
 * The bill, settled at the end of the meal: records the cash and leaves the status alone.
 *
 * Sends the order's total; the service refuses less than what is still due, or anything once
 * nothing is due, and records only what was due - when an earlier payment covered part of the
 * bill, the toast says how much of the total to hand back as change. That refusal belongs to the card that was tapped, so it is drawn there
 * (`refusalFor`) rather than above a list the cashier may have scrolled. The list is re-read
 * whether it worked or not - a refusal usually means the money moved under this screen
 * (another device collected it), and the card should show what the order really owes.
 */
function useCollect(onSettled: () => void) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [collectedFor, setCollectedFor] = useState<string | null>(null);

  const collect = useMutation(
    trpc.payment.paymentAction.mutationOptions({
      onSettled: () => {
        void queryClient.invalidateQueries({ queryKey: trpc.order.list.queryKey() });
        onSettled();
      },
    }),
  );

  return {
    isPending: collect.isPending,
    run: (order: Order) => {
      setCollectedFor(order.id);
      collect.mutate(
        { action: "record_cash", orderId: order.id, amountPaise: order.totalPaise },
        {
          // The service records only what was due; whatever the total was above that is change.
          onSuccess: (payment) => {
            const change = order.totalPaise - payment.amountPaise;
            toast.success(
              change > 0 ? `Payment recorded · change ${money(change)}` : "Payment recorded",
            );
          },
        },
      );
    },
    refusalFor: (orderId: string): DenialError | null =>
      orderId === collectedFor ? collect.error : null,
  };
}

/**
 * The noun for a card: the order's own kind. An order from before kinds were recorded borrows
 * "seat" when the seat directory knows its place as one, and otherwise has no noun at all.
 */
function placeKindOf(order: Order, seats: SeatDirectory): PlaceKind | null {
  return order.placeKind ?? (seats.spots.has(order.placeId ?? "") ? "seat" : null);
}

/** Cards or By seat, remembered per device: a runner's tablet stays a runner's tablet. */
function useArrangement(): readonly [Arrangement, (next: Arrangement) => void] {
  const [arrangement, setArrangement] = useState<Arrangement>("cards");

  useEffect(() => {
    const held = readPreference("device", preferenceKey("orders", "view"));
    const chosen = ARRANGEMENTS.find((entry) => entry.key === held);
    if (chosen !== undefined) setArrangement(chosen.key);
  }, []);

  const arrange = (next: Arrangement) => {
    setArrangement(next);
    writePreference("device", preferenceKey("orders", "view"), next === "cards" ? null : next);
  };
  return [arrangement, arrange];
}

/**
 * New orders and parties at the door, watched from every tab - one poll each, the same cache
 * entry the New and Waiting tabs read - so the bell, the title and the tab counts hear them
 * whatever is on screen.
 */
function useArrivals(branchId: string) {
  const trpc = useTRPC();
  const canReadCarts = usePermission("cart", "read");

  const incoming = useQuery(
    trpc.order.list.queryOptions(
      { limit: 50, cursor: null, bucket: "new", ...(branchId === "" ? {} : { branchId }) },
      { refetchInterval: POLL_MS, refetchIntervalInBackground: true },
    ),
  );
  const waiting = useQuery(
    trpc.cart.get.queryOptions(waitingQueueInput(branchId), {
      enabled: canReadCarts,
      refetchInterval: WAITING_POLL_MS,
      refetchIntervalInBackground: true,
    }),
  );

  const orders = incoming.data?.items;
  const parties = waiting.data?.items;
  const alert = useArrivalAlert({
    screen: "orders",
    label: "New orders and waiting parties",
    // Each list joins the baseline the moment it first loads, rather than arriving all at once.
    scope: [
      branchId,
      orders === undefined ? "" : "orders",
      parties === undefined ? "" : "door",
    ].join("|"),
    ids:
      orders === undefined && parties === undefined
        ? undefined
        : [
            ...(orders ?? []).map((order) => orderArrival(order.id)),
            ...(parties ?? []).map((cart) => partyArrival(cart.id)),
          ],
  });

  const countFor = (key: Bucket): number => {
    if (key === "new") return orders?.length ?? 0;
    if (key === "waiting") return parties?.length ?? 0;
    return 0;
  };

  return { alert, countFor };
}

function ArrangementToggle({
  value,
  onChange,
}: {
  value: Arrangement;
  onChange: (next: Arrangement) => void;
}) {
  return (
    <ToggleGroup
      aria-label="Arrange orders"
      variant="outline"
      deselectable={false}
      value={[value]}
      onValueChange={(next) => {
        const chosen = ARRANGEMENTS.find((entry) => entry.key === next[0]);
        if (chosen !== undefined) onChange(chosen.key);
      }}
    >
      {ARRANGEMENTS.map((entry) => (
        <ToggleGroupItem key={entry.key} value={entry.key} className="h-9 px-3">
          <HugeiconsIcon icon={entry.icon} strokeWidth={2} data-icon="inline-start" />
          {entry.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

/** How many are waiting in a tab, so the till sees the door and the new pile from any tab. */
function TabCount({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <span className="ml-1.5 inline-flex min-w-5 items-center justify-center rounded-full bg-info/15 px-1.5 font-medium text-info text-xs tabular-nums">
      {count}
    </span>
  );
}

/** Says the screen keeps itself current, so nobody reaches for the browser's refresh. */
function LiveHint({ fetching }: { fetching: boolean }) {
  return (
    <p className="flex items-center gap-1.5 text-muted-foreground text-xs">
      {/* Hidden from screen readers: a poll every few seconds is not news worth announcing. */}
      {fetching ? (
        <Spinner aria-hidden="true" className="size-3" />
      ) : (
        <span aria-hidden="true" className="size-2 rounded-full bg-success" />
      )}
      Live · updates every {POLL_MS / 1000}s
    </p>
  );
}

/** The empty list, worded for the venue: a cinema's orders come from seats, not tables. */
function NoOrders({ hasSeats }: { hasSeats: boolean }) {
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <HugeiconsIcon icon={Invoice01Icon} strokeWidth={2} />
        </EmptyMedia>
        <EmptyTitle>Nothing here</EmptyTitle>
        <EmptyDescription>
          Orders placed from a {wordsFor(hasSeats ? "seat" : "table").one} appear on this screen
          within a few seconds.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

function CardsSkeleton() {
  return (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      {[0, 1, 2].map((index) => (
        <Skeleton key={index} className="h-56 w-full" />
      ))}
    </div>
  );
}

/** The bill's badge: settled, due now that the food is out, or due at the end of the meal. */
function paymentLook(order: Order, owesBill: boolean): { label: string; tone: Tone } {
  if (order.paymentStatus === "paid") return { label: "Paid", tone: "success" };
  return owesBill
    ? { label: "Bill due", tone: "warning" }
    : { label: "Pay at end", tone: "outline" };
}

function OrderCard({
  order,
  placeKind,
  now,
  stepping,
  collecting,
  refusal,
  disabled,
  onStep,
  onCancel,
  onCollect,
}: {
  order: Order;
  /** "Seat H14" or "Table 12"; null shows the label alone. */
  placeKind: PlaceKind | null;
  /** When the list was fetched, so the age moves with each poll rather than freezing. */
  now: number;
  /** This card's own step, or its own payment, is the request in flight. */
  stepping: boolean;
  collecting: boolean;
  /** Why this card's last Collect was refused, drawn beside the button that was tapped. */
  refusal: DenialError | null;
  disabled: boolean;
  onStep: (action: Action) => void;
  onCancel: () => void;
  onCollect: () => void;
}) {
  const status = lookOf(order.status);
  /** Pay-at-the-end: the bill is due once the food is out, and stays visible until settled. */
  const owesBill =
    order.paymentStatus !== "paid" &&
    (order.status === "ready" || order.status === "served" || order.status === "completed");
  const payment = paymentLook(order, owesBill);
  const where = placeName(order.placeLabel, placeKind) ?? order.orderType.replace(/_/g, " ");
  const age = duration((now - new Date(order.placedAt).getTime()) / 1000);

  return (
    <Card size="sm" className="h-full">
      <CardHeader>
        <CardTitle className="text-lg tabular-nums">#{order.orderNumber}</CardTitle>
        <CardDescription>
          {where}
          {order.guestName === null ? "" : ` · ${order.guestName}`} · {age}
        </CardDescription>
        <CardAction className="flex flex-col items-end gap-1">
          <Badge variant={status.tone}>{status.label}</Badge>
          <Badge variant={payment.tone}>{payment.label}</Badge>
          {isInterval(order.serveTiming) ? <IntervalBadge /> : null}
        </CardAction>
      </CardHeader>

      <CardContent className="flex flex-1 flex-col gap-3">
        <ul className="flex flex-1 flex-col gap-1.5 text-sm">
          {order.lines.map((line, index) => (
            <li key={`${line.kind}-${String(index)}`} className="flex gap-2">
              <span className="w-7 shrink-0 font-medium text-foreground tabular-nums">
                {line.quantity}×
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="text-foreground">{line.nameSnapshot}</span>
                {line.kind === "combo" ? (
                  <span className="text-muted-foreground text-xs">
                    {line.children
                      .map((child) => `${String(child.quantity)}× ${child.nameSnapshot}`)
                      .join(", ")}
                  </span>
                ) : null}
                {line.notes === null ? null : (
                  <span className="text-muted-foreground text-xs italic">{line.notes}</span>
                )}
              </span>
            </li>
          ))}
        </ul>

        <Separator />
        {order.tipPaise > 0 ? (
          // Already inside the total; shown so whoever collects knows it is the guest's tip.
          <p className="flex justify-between text-muted-foreground text-sm">
            <span>Tip</span>
            <span className="tabular-nums">{money(order.tipPaise)}</span>
          </p>
        ) : null}
        <p className="flex justify-between font-medium text-foreground text-sm">
          <span>Total</span>
          <span className="tabular-nums">{money(order.totalPaise)}</span>
        </p>
      </CardContent>

      <OrderActions
        order={order}
        owesBill={owesBill}
        stepping={stepping}
        collecting={collecting}
        refusal={refusal}
        disabled={disabled}
        onStep={onStep}
        onCancel={onCancel}
        onCollect={onCollect}
      />
    </Card>
  );
}

/** The card's footer: settle the bill, take the next step, or - behind the menu - cancel. */
function OrderActions({
  order,
  owesBill,
  stepping,
  collecting,
  refusal,
  disabled,
  onStep,
  onCancel,
  onCollect,
}: {
  order: Order;
  owesBill: boolean;
  stepping: boolean;
  collecting: boolean;
  refusal: DenialError | null;
  disabled: boolean;
  onStep: (action: Action) => void;
  onCancel: () => void;
  onCollect: () => void;
}) {
  const step = nextStep(order.status);
  const cancellable = !(order.status === "completed" || order.status.startsWith("cancelled"));
  if (!owesBill && step === null && !cancellable && refusal === null) return null;

  return (
    <CardFooter className="flex-col gap-2">
      {/* Stays after the re-read too: "nothing is left to pay" explains why Collect vanished. */}
      {refusal === null ? null : <Denial error={refusal} resource="payment" className="w-full" />}
      {owesBill ? (
        <Gate resource="payment" operation="manage">
          <Button
            size="touch"
            variant="outline"
            className="w-full"
            disabled={disabled}
            onClick={onCollect}
          >
            {collecting ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <HugeiconsIcon icon={Cash01Icon} strokeWidth={2} data-icon="inline-start" />
            )}
            Collect {money(order.totalPaise)}
          </Button>
        </Gate>
      ) : null}

      <Gate resource="order" operation="manage">
        <div className="flex w-full gap-2">
          {step === null ? null : (
            <Button
              size="touch"
              className="flex-1"
              disabled={disabled}
              onClick={() => {
                onStep(step.action);
              }}
            >
              {stepping ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <HugeiconsIcon icon={step.icon} strokeWidth={2} data-icon="inline-start" />
              )}
              {step.label}
            </Button>
          )}
          {cancellable ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    size="icon-touch"
                    variant="outline"
                    aria-label={`More for order ${order.orderNumber}`}
                    className={cn(step === null && "ml-auto")}
                  />
                }
              >
                <HugeiconsIcon icon={MoreVerticalIcon} strokeWidth={2} />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuGroup>
                  <DropdownMenuItem variant="destructive" disabled={disabled} onSelect={onCancel}>
                    <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} />
                    Cancel order…
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
      </Gate>
    </CardFooter>
  );
}
