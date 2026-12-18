/**
 * SOT: waiting-queue, place-allocation, walk-in-seating
 * WHAT   Baskets sent from the door that still need somewhere to sit.
 * WHY    This is the other half of the walk-in flow. Somebody ordered before being seated;
 *        until staff give them a place there is no order, no kitchen ticket and nothing to
 *        carry anywhere. Allocating is the act that makes it real.
 * HOW    Only free places are offered, and allocating marks the place occupied in the same
 *        breath - so two members of staff cannot seat two parties at the same table. The
 *        free places open in one dialog for the party being seated, as large targets, because
 *        this is done standing at the door with a tablet in one hand.
 * HOW    The orders screen polls the same list (`waitingQueueInput`, one cache entry) from
 *        every tab so its bell and the Waiting tab's count hear a party arrive; a card that
 *        just arrived is outlined for a few seconds (`isNew`).
 * WHERE  services/orders/src/cart.handlers.ts, services/floor/src/floor.handlers.ts,
 *        apps/web/src/features/manage/orders-console.tsx
 */
"use client";

import type { OutputOf } from "@foodos/contracts";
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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@foodos/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@foodos/ui/empty";
import { Gate } from "@foodos/ui/gate";
import { Skeleton } from "@foodos/ui/skeleton";
import { Spinner } from "@foodos/ui/spinner";
import { toast } from "@foodos/ui/toast";
import { Chair01Icon, DoorIcon, UserMultipleIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { money } from "@/features/table/money";
import { useTRPC } from "@/trpc/react";

type Cart = OutputOf<"cart", "read">["items"][number];
type Place = OutputOf<"place", "read">["items"][number];

export const WAITING_POLL_MS = 8_000;

/** The one input for the waiting list, so the console's watcher and this view share a cache. */
export const waitingQueueInput = (branchId: string) => ({
  limit: 50,
  cursor: null,
  status: "awaiting_place",
  ...(branchId === "" ? {} : { branchId }),
});

export function WaitingQueue({
  branchId,
  isNew,
}: {
  branchId: string;
  /** Arrived within the last few seconds - outlined so the door sees who is new. */
  isNew: (cartId: string) => boolean;
}) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [opening, setOpening] = useState<string | null>(null);
  /** The place just picked, so its button is the one that spins. */
  const [picked, setPicked] = useState<Place | null>(null);

  const carts = useQuery(
    trpc.cart.get.queryOptions(waitingQueueInput(branchId), {
      refetchInterval: WAITING_POLL_MS,
      refetchIntervalInBackground: true,
    }),
  );

  const places = useQuery(
    trpc.place.list.queryOptions(
      {
        limit: 200,
        cursor: null,
        status: "available",
        parameterFilters: [],
        customerVisibleParametersOnly: false,
        ...(branchId === "" ? {} : { branchId }),
      },
      { enabled: branchId !== "" },
    ),
  );

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: trpc.cart.get.queryKey() });
    void queryClient.invalidateQueries({ queryKey: trpc.place.list.queryKey() });
  };

  const allocate = useMutation(
    trpc.cart.update.mutationOptions({
      onSuccess: () => {
        setOpening(null);
        if (picked !== null) toast.success(`Seated at ${picked.label}`);
        setPicked(null);
        refresh();
      },
    }),
  );

  /** Marking the place occupied is what stops two people seating the same table at once. */
  const occupy = useMutation(trpc.place.floorAction.mutationOptions({ onSuccess: refresh }));

  if (carts.data === undefined) {
    return (
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {[0, 1, 2].map((index) => (
          <Skeleton key={index} className="h-44 w-full" />
        ))}
      </div>
    );
  }

  if (carts.data.items.length === 0) {
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <HugeiconsIcon icon={DoorIcon} strokeWidth={2} />
          </EmptyMedia>
          <EmptyTitle>Nobody waiting</EmptyTitle>
          <EmptyDescription>
            Orders placed at the door appear here until you give them somewhere to sit.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  const seating = carts.data.items.find((cart) => cart.id === opening) ?? null;
  const free = places.data?.items ?? [];
  const pending = allocate.isPending || occupy.isPending;

  return (
    <div className="flex flex-col gap-3">
      {allocate.error === null ? null : <Denial error={allocate.error} resource="cart" />}
      {occupy.error === null ? null : <Denial error={occupy.error} resource="place" />}
      <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {carts.data.items.map((cart) => (
          <li key={cart.id} data-arrived={isNew(cart.id)}>
            <WaitingCard
              cart={cart}
              pending={pending}
              onOpen={() => {
                setOpening(cart.id);
              }}
            />
          </li>
        ))}
      </ul>

      <Dialog
        open={seating !== null}
        onOpenChange={(open) => {
          if (!open) setOpening(null);
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Seat {seating?.guestName ?? "this party"}</DialogTitle>
            <DialogDescription>
              Pick a free place. It is marked occupied as soon as you choose it.
            </DialogDescription>
          </DialogHeader>
          {places.data === undefined ? (
            <div className="grid grid-cols-3 gap-2">
              {[0, 1, 2, 3, 4, 5].map((index) => (
                <Skeleton key={index} className="h-14 w-full" />
              ))}
            </div>
          ) : free.length === 0 ? (
            <Empty className="border p-6">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <HugeiconsIcon icon={Chair01Icon} strokeWidth={2} />
                </EmptyMedia>
                <EmptyTitle>Nothing free right now</EmptyTitle>
                <EmptyDescription>
                  Free a place on the Places screen, or try again in a moment.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <ul className="grid max-h-80 grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-4">
              {free.map((place) => (
                <li key={place.id}>
                  <Button
                    variant="outline"
                    className="h-14 w-full flex-col gap-0.5"
                    disabled={pending || seating === null}
                    onClick={() => {
                      if (seating === null) return;
                      setPicked(place);
                      allocate.mutate({ id: seating.id, placeId: place.id, status: "allocated" });
                      occupy.mutate({ action: "set_status", id: place.id, status: "occupied" });
                    }}
                  >
                    {pending && picked?.id === place.id ? (
                      <Spinner />
                    ) : (
                      <span className="font-semibold">{place.label}</span>
                    )}
                    <span className="flex items-center gap-1 text-muted-foreground text-xs">
                      <HugeiconsIcon icon={UserMultipleIcon} strokeWidth={2} className="size-3" />
                      {place.capacity}
                    </span>
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function WaitingCard({
  cart,
  pending,
  onOpen,
}: {
  cart: Cart;
  pending: boolean;
  onOpen: () => void;
}) {
  const items = cart.priced.lines.reduce((total, line) => total + line.quantity, 0);

  return (
    <Card size="sm" className="h-full">
      <CardHeader>
        <CardTitle>{cart.guestName ?? "Walk-in"}</CardTitle>
        <CardDescription>
          {items} item{items === 1 ? "" : "s"} · {money(cart.priced.totalPaise)}
        </CardDescription>
        <CardAction>
          <Badge variant="warning">Waiting</Badge>
        </CardAction>
      </CardHeader>

      <CardContent className="flex-1">
        <ul className="flex flex-col gap-0.5 text-muted-foreground text-sm">
          {cart.priced.lines.map((line, index) => (
            <li key={`${line.kind}-${String(index)}`}>
              <span className="font-medium text-foreground tabular-nums">{line.quantity}×</span>{" "}
              {line.nameSnapshot}
            </li>
          ))}
        </ul>
      </CardContent>

      <CardFooter>
        <Gate resource="cart" operation="update">
          <Button size="touch" className="w-full" disabled={pending} onClick={onOpen}>
            <HugeiconsIcon icon={Chair01Icon} strokeWidth={2} data-icon="inline-start" />
            Seat them
          </Button>
        </Gate>
      </CardFooter>
    </Card>
  );
}
