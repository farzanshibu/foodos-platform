/**
 * SOT: seat-runner, by-seat-view, in-seat-delivery
 * WHAT   The orders screen's By seat view: what a cinema runner carries, laid out in the order
 *        they will walk past it - screen, then row from the front, then seat along the row -
 *        with interval orders as a separate walk.
 * WHY    One card per seat, read at arm's length in a dark aisle: the seat label is the
 *        biggest thing on it, then what to hand over. "Delivered" is offered only once the
 *        kitchen has marked the order ready, because that is the only moment the orders service
 *        accepts it - a button that fails four times out of five is one people stop trusting.
 * HOW    Grouping is seat-plan.ts; seats and screens come from use-seat-directory.ts. The
 *        transition, its spinner, its toast and its refusal all stay with the orders console
 *        that owns the mutation - this only says which order was delivered.
 * HOW    The nouns - "Seat" on each card, "Row" over each row - are place-words' seat words,
 *        the same ones the floor screens use. Orders this walk cannot place are counted
 *        without guessing what they are: an order at a seat the directory does not hold is
 *        not "at a table".
 * WHERE  apps/web/src/features/manage/orders-console.tsx, seat-plan.ts, use-seat-directory.ts
 */
"use client";

import type { OutputOf } from "@foodos/contracts";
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
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@foodos/ui/empty";
import { Gate } from "@foodos/ui/gate";
import { cn } from "@foodos/ui/lib/utils";
import { Skeleton } from "@foodos/ui/skeleton";
import { Spinner } from "@foodos/ui/spinner";
import {
  Clock01Icon,
  HourglassIcon,
  SeatSelectorIcon,
  ServingFoodIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { useId } from "react";

import { wordsFor } from "@/features/manage/place-words";
import { duration } from "@/features/table/money";

import { IntervalBadge, isInterval } from "./interval-badge";
import { planRunner, type RunnerScreen, type Stop } from "./seat-plan";
import type { SeatDirectory } from "./use-seat-directory";

type Order = OutputOf<"order", "read">["items"][number];

/** Every card and row heading on this view is a seat's, so the words are fixed to seats. */
const SEAT_WORDS = wordsFor("seat");

type StopActions = {
  /** When the list was fetched, so ages move with each poll. */
  readonly now: number;
  /** The status badge, drawn by the console so it reads exactly as it does on the cards. */
  readonly status: (order: Order) => React.ReactNode;
  readonly isNew: (orderId: string) => boolean;
  readonly deliveringId: string | null;
  readonly disabled: boolean;
  readonly onDelivered: (order: Order) => void;
};

export function SeatRunner({
  orders,
  directory,
  ...actions
}: StopActions & { orders: readonly Order[]; directory: SeatDirectory }) {
  if (directory.loading) {
    return (
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-busy="true">
        {[0, 1, 2].map((index) => (
          <Skeleton key={index} className="h-44 w-full" />
        ))}
      </div>
    );
  }

  const plan = planRunner(orders, directory.spots, directory.screens);
  const elsewhere =
    plan.elsewhere === 0 ? null : (
      <p className="text-muted-foreground text-sm">
        {plan.elsewhere} more {plan.elsewhere === 1 ? "order is" : "orders are"} in progress away
        from these {SEAT_WORDS.many.toLowerCase()}. Switch to Cards to see{" "}
        {plan.elsewhere === 1 ? "it" : "them"}.
      </p>
    );

  if (plan.now.length === 0 && plan.interval.length === 0) {
    return (
      <div className="flex flex-col gap-3">
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <HugeiconsIcon icon={SeatSelectorIcon} strokeWidth={2} />
            </EmptyMedia>
            <EmptyTitle>Nothing to carry to a seat</EmptyTitle>
            <EmptyDescription>
              Orders placed from a seat appear here in walking order, front row first.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
        {elsewhere}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      {plan.now.length === 0 ? null : (
        <Walk
          title="Now"
          detail="Front row first, then along each row in seat order."
          icon={SeatSelectorIcon}
          screens={plan.now}
          actions={actions}
        />
      )}
      {plan.interval.length === 0 ? null : (
        <Walk
          title="For the interval"
          detail="The kitchen holds these until the break. Carry them when the interval starts."
          icon={HourglassIcon}
          screens={plan.interval}
          actions={actions}
        />
      )}
      {elsewhere}
    </div>
  );
}

function Walk({
  title,
  detail,
  icon,
  screens,
  actions,
}: {
  title: string;
  detail: string;
  icon: IconSvgElement;
  screens: readonly RunnerScreen[];
  actions: StopActions;
}) {
  const id = useId();
  const count = screens.reduce(
    (total, screen) => total + screen.rows.reduce((sum, row) => sum + row.stops.length, 0),
    0,
  );
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h2
          id={id}
          className="flex items-center gap-2 font-heading font-semibold text-foreground text-lg"
        >
          <HugeiconsIcon icon={icon} strokeWidth={2} className="size-5 text-muted-foreground" />
          {title}
          <span className="font-normal text-muted-foreground text-sm tabular-nums">{count}</span>
        </h2>
        <p className="text-muted-foreground text-sm">{detail}</p>
      </header>
      {screens.map((screen) => (
        <div key={screen.key} className="flex flex-col gap-4">
          {screen.name === null ? null : (
            <h3 className="font-medium text-base text-foreground">{screen.name}</h3>
          )}
          {screen.rows.map((row) => (
            <div key={row.key} className="flex flex-col gap-2">
              <p className="font-medium text-muted-foreground text-xs uppercase tracking-wide">
                {row.label === null
                  ? `No ${SEAT_WORDS.row.toLowerCase()}`
                  : `${SEAT_WORDS.row} ${row.label}`}
              </p>
              <ol className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                {row.stops.map((stop) => (
                  <li key={stop.order.id} data-arrived={actions.isNew(stop.order.id)}>
                    <SeatStop stop={stop} actions={actions} />
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </div>
      ))}
    </section>
  );
}

function SeatStop({ stop, actions }: { stop: Stop; actions: StopActions }) {
  const { order, spot } = stop;
  const ready = order.status === "ready";
  const delivering = actions.deliveringId === order.id;
  const age = duration((actions.now - new Date(order.placedAt).getTime()) / 1000);
  const summary = order.lines
    .map((line) => `${String(line.quantity)}× ${line.nameSnapshot}`)
    .join(", ");

  return (
    <Card size="sm" className={cn("h-full", ready && "ring-2 ring-success")}>
      <CardHeader>
        <CardTitle className="flex items-baseline gap-1.5 leading-none">
          {/* The noun small, the label large: the label is what a runner reads down an aisle. */}
          <span className="font-medium text-muted-foreground text-sm">{SEAT_WORDS.labelField}</span>
          <span className="font-bold text-2xl tabular-nums">{spot.label}</span>
        </CardTitle>
        <CardDescription className="tabular-nums">
          #{order.orderNumber} · {age}
        </CardDescription>
        <CardAction className="flex flex-col items-end gap-1">
          {actions.status(order)}
          {isInterval(order.serveTiming) ? <IntervalBadge /> : null}
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-1">
        <p className="text-foreground text-sm">{summary}</p>
        {order.notes === null ? null : (
          <p className="text-muted-foreground text-xs italic">{order.notes}</p>
        )}
      </CardContent>
      <CardFooter>
        {ready ? (
          <Gate resource="order" operation="manage">
            <Button
              size="touch"
              className="w-full"
              disabled={actions.disabled}
              onClick={() => {
                actions.onDelivered(order);
              }}
            >
              {delivering ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <HugeiconsIcon icon={ServingFoodIcon} strokeWidth={2} data-icon="inline-start" />
              )}
              Delivered
            </Button>
          </Gate>
        ) : (
          <p className="flex w-full items-center justify-center gap-2 py-2.5 text-muted-foreground text-sm">
            <HugeiconsIcon icon={Clock01Icon} strokeWidth={2} className="size-4" />
            Not ready yet
          </p>
        )}
      </CardFooter>
    </Card>
  );
}
