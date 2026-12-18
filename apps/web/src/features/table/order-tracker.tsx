/**
 * SOT: order-tracker, guest-order-status, order-timeline
 * WHAT   Where a guest watches their order move from placed to on the table.
 * WHY    The whole reason somebody tolerates ordering from a phone is not having to wonder.
 *        The states shown are the order's real ones, and the labels are the only thing this
 *        screen adds - it never infers a step the server did not report.
 * HOW    Polled rather than pushed, at the interval the server hands out in the QR session,
 *        so staff can slow it down for a busy branch without anybody shipping a client. Each
 *        card leads with where the order is now, then the six steps with the times the
 *        server recorded for them, and says when it last checked so a quiet page still reads
 *        as a live one.
 * HOW    "Order again" rebuilds a past order's lines against the menu as it is now and adds
 *        them through the basket's own `add`; anything that cannot come back faithfully is
 *        named in the toast rather than guessed at. A cinema seat's order held for the
 *        interval wears an "Interval" badge, and a seat reads "seat" wherever a table would.
 *        The order this phone just placed says roughly what it earns, when there is a
 *        loyalty programme.
 * HOW    Status words, times and money are in the diner's language and its clock format. The
 *        steps sit three to a row on a phone - six in one row left 43px a step, narrower than
 *        "Accepted", let alone "ஏற்கப்பட்டது" - and six across from `sm` up. Dish names and a cancellation reason are the restaurant's words.
 * WHERE  services/orders/src/constants.ts, order-again.ts, loyalty.tsx
 */
"use client";

import type { OutputOf } from "@foodos/contracts";
import { Alert, AlertDescription, AlertTitle } from "@foodos/ui/alert";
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
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@foodos/ui/empty";
import { cn } from "@foodos/ui/lib/utils";
import { Progress } from "@foodos/ui/progress";
import { Skeleton } from "@foodos/ui/skeleton";
import { Spinner } from "@foodos/ui/spinner";
import {
  CheckmarkCircle02Icon,
  ChefHatIcon,
  DiningTableIcon,
  PopcornIcon,
  ReceiptTextIcon,
  RepeatIcon,
  SeatSelectorIcon,
  ServingFoodIcon,
  Tick02Icon,
  Timer02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

import { guestToast } from "@/features/table/guest-toast";
import { useCopy } from "@/features/table/i18n/locale-provider";
import type { Copy, PlainKey, Translate } from "@/features/table/i18n/translate";
import { OrderPoints } from "@/features/table/loyalty";
import { type Rebuilt, rebuildOrder } from "@/features/table/order-again";
import { useTableCart } from "@/features/table/table-cart-provider";
import { useTRPC } from "@/trpc/react";

type Order = OutputOf<"order", "read">["items"][number];
type Status = Order["status"];
type PlaceKind = Order["placeKind"];

/** The happy path, in order. Anything not on it is shown on its own as an exception. */
const STEPS = [
  { status: "payment_pending", label: "status.placed", icon: ReceiptTextIcon },
  { status: "accepted", label: "status.accepted", icon: CheckmarkCircle02Icon },
  { status: "preparing", label: "status.cooking", icon: ChefHatIcon },
  { status: "ready", label: "status.ready", icon: ServingFoodIcon },
  { status: "served", label: "status.atTable", icon: DiningTableIcon },
  { status: "completed", label: "status.done", icon: Tick02Icon },
] as const satisfies readonly { status: Status; label: PlainKey; icon: IconSvgElement }[];

/** "At your table", or "At your seat" in a cinema - the one step whose words depend on where. */
function stepLabel(step: (typeof STEPS)[number], placeKind: PlaceKind): PlainKey {
  return step.status === "served" && placeKind === "seat" ? "status.atSeat" : step.label;
}

function stepIcon(step: (typeof STEPS)[number], placeKind: PlaceKind): IconSvgElement {
  return step.status === "served" && placeKind === "seat" ? SeatSelectorIcon : step.icon;
}

function stepIndex(status: Status): number {
  // A prepaid order is "paid" until the kitchen accepts it; for the diner that is still "Placed".
  return STEPS.findIndex(
    (step) => step.status === (status === "paid" ? "payment_pending" : status),
  );
}

/** The order's way off the happy path, if it took one. A reason staff typed is shown as typed. */
function exceptionOf(t: Translate, order: Order): string | null {
  if (order.status.startsWith("cancelled") || order.status === "payment_failed") {
    return order.cancellationReason ?? t("orders.failed");
  }
  if (order.status === "refunded") return t("orders.refunded");
  return null;
}

/** What the diner reads in the badge: never the internal payment state while food is on its way. */
function badgeOf(
  order: Order,
  placeKind: PlaceKind,
): {
  label: PlainKey;
  variant: "secondary" | "info" | "success" | "outline" | "destructive";
} {
  switch (order.status) {
    case "created":
    case "payment_pending":
    case "paid":
      return { label: "status.placed", variant: "secondary" };
    case "accepted":
      return { label: "status.accepted", variant: "info" };
    case "preparing":
      return { label: "status.cooking", variant: "info" };
    case "ready":
      return { label: "status.ready", variant: "success" };
    case "served":
      return {
        label: placeKind === "seat" ? "status.atSeat" : "status.atTable",
        variant: "success",
      };
    case "completed":
      return { label: "status.done", variant: "outline" };
    case "refunded":
      return { label: "status.refunded", variant: "outline" };
    case "payment_failed":
      return { label: "status.paymentFailed", variant: "destructive" };
    case "cancelled_by_customer":
    case "cancelled_by_restaurant":
      return { label: "status.cancelled", variant: "destructive" };
  }
}

/** The time the server recorded for a step, where it records one. */
function stampOf(order: Order, status: Status): Date | null {
  switch (status) {
    case "payment_pending":
      return order.placedAt;
    case "accepted":
      return order.acceptedAt;
    case "ready":
      return order.readyAt;
    case "completed":
      return order.completedAt;
    default:
      return null;
  }
}

export function OrderTracker() {
  const trpc = useTRPC();
  const { t, time } = useCopy();
  const placed = useSearchParams().get("placed");

  const session = useQuery(trpc.qrSession.current.queryOptions({}));
  const interval = (session.data?.pollIntervalSeconds ?? 10) * 1000;
  const placeKind = session.data?.context.placeKind ?? null;
  const orderingEnabled = session.data?.context.orderingEnabled ?? false;
  const reorder = useOrderAgain(session.data?.context.menuId ?? null);

  const orders = useQuery(
    trpc.order.list.queryOptions(
      { limit: 20, cursor: null, bucket: "all" },
      { refetchInterval: interval },
    ),
  );

  if (orders.data === undefined) {
    return (
      <div className="flex flex-col gap-4" aria-busy="true">
        <Skeleton className="h-7 w-36" />
        <Skeleton className="h-56 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  if (orders.data.items.length === 0) {
    return (
      <Empty className="py-16">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <HugeiconsIcon icon={Timer02Icon} strokeWidth={2} />
          </EmptyMedia>
          <EmptyTitle>
            {placeKind === "seat" ? t("orders.noneSeat") : t("orders.noneTable")}
          </EmptyTitle>
          <EmptyDescription>{t("orders.none")}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button size="touch" render={<Link href="/t" />}>
            {t("common.browseMenu")}
          </Button>
        </EmptyContent>
      </Empty>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-baseline justify-between gap-3">
        <h1 className="font-semibold text-foreground text-xl">{t("orders.title")}</h1>
        <span className="text-right text-muted-foreground text-xs" aria-live="polite">
          {t("orders.checked", { time: time(orders.dataUpdatedAt) })}
        </span>
      </div>

      {placed === null ? null : (
        <PlacedNotice
          orderNumber={placed}
          order={orders.data.items.find((order) => order.orderNumber === placed) ?? null}
        />
      )}

      {orders.data.items.map((order) => (
        <OrderCard
          key={order.id}
          order={order}
          placeKind={placeKind}
          reorder={
            orderingEnabled && order.lines.length > 0
              ? {
                  busy: reorder.busy === order.id,
                  blocked: reorder.busy !== null,
                  run: () => {
                    void reorder.run(order);
                  },
                }
              : null
          }
        />
      ))}
    </div>
  );
}

/**
 * The confirmation after ordering. It reads the order it names from the list, so the points
 * line is about the order this phone just placed and nobody else's.
 */
function PlacedNotice({ orderNumber, order }: { orderNumber: string; order: Order | null }) {
  const { t } = useCopy();
  return (
    <Alert variant="success">
      <HugeiconsIcon icon={CheckmarkCircle02Icon} strokeWidth={2} />
      <AlertTitle>{t("orders.placedTitle", { number: orderNumber })}</AlertTitle>
      <AlertDescription className="flex flex-col gap-2">
        <p>{t("orders.placedLive")}</p>
        {order === null ? null : (
          <OrderPoints
            subtotalPaise={order.subtotalPaise}
            discountPaise={order.discountPaise}
            phoneGiven={order.guestPhone !== null}
          />
        )}
      </AlertDescription>
    </Alert>
  );
}

type Reorder = {
  /** This card's Order again is running. */
  busy: boolean;
  /** Another card's is, so this one waits rather than interleaving two orders' lines. */
  blocked: boolean;
  run: () => void;
};

/** Statuses before the food reaches the guest, when an interval hold still means something. */
const BEFORE_SERVED: readonly Status[] = [
  "created",
  "payment_pending",
  "paid",
  "accepted",
  "preparing",
  "ready",
];

function OrderCard({
  order,
  placeKind,
  reorder,
}: {
  order: Order;
  placeKind: PlaceKind;
  /** Null when this code cannot order, so there is nothing to order again into. */
  reorder: Reorder | null;
}) {
  const { t, money, time } = useCopy();
  const reached = stepIndex(order.status);
  const exception = exceptionOf(t, order);
  const badge = badgeOf(order, placeKind);
  const current = STEPS[Math.max(0, reached)];
  const count = order.lines.reduce((total, line) => total + line.quantity, 0);
  const placedAt = time(order.placedAt);
  const forInterval = order.serveTiming === "interval";

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("orders.number", { number: order.orderNumber })}</CardTitle>
        <CardDescription>{t("orders.placedAt", { time: placedAt, count })}</CardDescription>
        <CardAction className="flex flex-col items-end gap-1">
          <Badge variant={badge.variant}>{t(badge.label)}</Badge>
          {forInterval ? (
            <Badge variant="info">
              <HugeiconsIcon icon={PopcornIcon} strokeWidth={2} data-icon="inline-start" />
              {t("orders.interval")}
            </Badge>
          ) : null}
        </CardAction>
      </CardHeader>

      <CardContent className="flex flex-col gap-4">
        {exception !== null ? (
          <p className="text-muted-foreground text-sm">{exception}</p>
        ) : (
          <div className="flex flex-col gap-3">
            {current === undefined ? null : (
              <p className="flex items-center gap-2 font-medium text-foreground">
                <HugeiconsIcon
                  icon={stepIcon(current, placeKind)}
                  strokeWidth={2}
                  className="size-5 text-primary"
                />
                {t(stepLabel(current, placeKind))}
              </p>
            )}
            {forInterval && BEFORE_SERVED.includes(order.status) ? (
              <p className="text-muted-foreground text-sm">{t("orders.intervalHeld")}</p>
            ) : null}
            <Progress
              aria-label={t("orders.progress")}
              value={Math.round(((Math.max(0, reached) + 1) / STEPS.length) * 100)}
            />
            <ol className="grid grid-cols-3 gap-x-2 gap-y-2 sm:grid-cols-6 sm:gap-1">
              {STEPS.map((step, index) => {
                const stamp = stampOf(order, step.status);
                return (
                  <li
                    key={step.status}
                    aria-current={index === reached ? "step" : undefined}
                    className={cn(
                      "flex min-w-0 flex-col gap-0.5 break-words text-2xs leading-snug",
                      index <= reached ? "text-foreground" : "text-muted-foreground",
                    )}
                  >
                    <span className={cn(index === reached && "font-semibold")}>
                      {t(stepLabel(step, placeKind))}
                    </span>
                    {stamp === null || index > reached ? null : (
                      <span className="text-muted-foreground tabular-nums">{time(stamp)}</span>
                    )}
                  </li>
                );
              })}
            </ol>
            {order.paymentStatus === "paid" ? null : (
              <p className="text-muted-foreground text-xs">
                {placeKind === "seat" ? t("orders.payAtSeat") : t("orders.payAtTable")}
              </p>
            )}
          </div>
        )}

        <ul className="flex flex-col gap-1 text-sm">
          {order.lines.map((line, index) => (
            <li
              key={`${line.kind}-${String(index)}`}
              className="flex justify-between gap-3 text-muted-foreground"
            >
              <span className="min-w-0">
                <span className="tabular-nums">{line.quantity}×</span> {line.nameSnapshot}
              </span>
              <span className="shrink-0 tabular-nums">{money(line.lineTotalPaise)}</span>
            </li>
          ))}
        </ul>
      </CardContent>

      <CardFooter className="flex-col items-stretch gap-3 border-t">
        <div className="flex flex-col gap-0.5">
          <p className="flex justify-between font-semibold text-foreground">
            <span>{t("common.total")}</span>
            <span className="tabular-nums">{money(order.totalPaise)}</span>
          </p>
          {order.tipPaise > 0 ? (
            <p className="text-muted-foreground text-xs">
              {t("orders.tipIncluded", { amount: money(order.tipPaise) })}
            </p>
          ) : null}
        </div>
        {reorder === null ? null : (
          <Button
            variant="outline"
            size="touch"
            className="w-full"
            disabled={reorder.blocked}
            aria-busy={reorder.busy || undefined}
            onClick={reorder.run}
          >
            {reorder.busy ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <HugeiconsIcon icon={RepeatIcon} strokeWidth={2} data-icon="inline-start" />
            )}
            {t("orders.again")}
          </Button>
        )}
      </CardFooter>
    </Card>
  );
}

/**
 * Order again: read the menu as it is NOW (not as the page last saw it - a dish may have sold
 * out since), rebuild what can be rebuilt, add it through the basket's own `add`, and say
 * what was left out and why.
 */
function useOrderAgain(menuId: string | null): {
  busy: string | null;
  run: (order: Order) => Promise<void>;
} {
  const trpc = useTRPC();
  const copy = useCopy();
  const queryClient = useQueryClient();
  const router = useRouter();
  const { add } = useTableCart();
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (order: Order) => {
    if (busy !== null) return;
    setBusy(order.id);
    try {
      const wantsCombos = order.lines.some((line) => line.kind === "combo");
      const [menu, comboPage] = await Promise.all([
        queryClient.fetchQuery(
          trpc.menuItem.list.queryOptions(
            {
              limit: 100,
              cursor: null,
              availableOnly: true,
              ...(menuId === null ? {} : { menuId }),
            },
            { staleTime: 0 },
          ),
        ),
        // A refused combo read leaves the combos out (as unavailable), not the whole order.
        wantsCombos
          ? queryClient
              .fetchQuery(
                trpc.combo.list.queryOptions(
                  { limit: 50, cursor: null, availableOnly: true },
                  { staleTime: 0 },
                ),
              )
              .catch(() => null)
          : Promise.resolve(null),
      ]);
      const rebuilt = rebuildOrder(order.lines, menu.items, comboPage?.items ?? null);
      for (const line of rebuilt.lines) add(line);
      announce(copy, order, rebuilt, () => {
        router.push("/t/cart");
      });
    } catch {
      guestToast.error(copy.t("orders.againLoadFailed"), {
        description: copy.t("orders.againLoadFailedHint"),
      });
    } finally {
      setBusy(null);
    }
  };

  return { busy, run };
}

/** One toast: everything came back, some of it did, or none of it - with the names left out. */
function announce(copy: Copy, order: Order, rebuilt: Rebuilt, openBasket: () => void): void {
  const { t, list } = copy;
  const left = [
    rebuilt.unavailable.length === 0
      ? null
      : t("orders.againUnavailable", { names: list(rebuilt.unavailable) }),
    rebuilt.changed.length === 0
      ? null
      : t("orders.againChanged", { names: list(rebuilt.changed) }),
  ]
    .filter((sentence): sentence is string => sentence !== null)
    .join(" ");
  const view = { action: { label: t("common.viewBasket"), onAction: openBasket } };
  const number = order.orderNumber;

  if (rebuilt.lines.length === 0) {
    guestToast.error(t("orders.againNothing", { number }), {
      description: left,
      duration: 8000,
    });
    return;
  }
  if (left === "") {
    guestToast.success(t("orders.againAll", { number }), view);
    return;
  }
  guestToast.warning(
    t("orders.againSome", { added: rebuilt.lines.length, total: order.lines.length, number }),
    { ...view, description: left, duration: 8000 },
  );
}
