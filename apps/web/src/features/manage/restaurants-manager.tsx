/**
 * SOT: restaurants-manager, go-live-switch, restaurant-profile
 * WHAT   The restaurants this organisation runs, and the switch that starts service.
 * WHY    Going live is the moment scans resolve and orders start arriving, so it is its own
 *        audited action rather than a checkbox - and it asks first, in both directions, saying
 *        what will change for guests. The catalogue refuses to take one live with no branch:
 *        there is nowhere for a guest to be sitting and nothing for an order to belong to.
 *        There is no public directory any more, so nothing here is a listing - "live" means
 *        the floor is open, and that is all it has ever needed to mean.
 * WHERE  services/catalog/src/restaurant.handlers.ts
 */
"use client";

import type { OutputOf } from "@foodos/contracts";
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
import { Card } from "@foodos/ui/card";
import { Denial } from "@foodos/ui/denial";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@foodos/ui/dialog";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@foodos/ui/empty";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@foodos/ui/field";
import { Gate, useAccess } from "@foodos/ui/gate";
import { Input } from "@foodos/ui/input";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "@foodos/ui/item";
import { Spinner } from "@foodos/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@foodos/ui/table";
import { toast } from "@foodos/ui/toast";
import { Add01Icon, PlayIcon, StopCircleIcon, Store01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";

import { PageShell } from "@/features/manage/page-shell";
import { useTRPC } from "@/trpc/react";

type Restaurant = OutputOf<"restaurant", "read">["items"][number];

/** The slug is not a URL any more; the QR service prints it into every code it makes. */
const slugify = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);

const branchesOf = (restaurant: Restaurant): string =>
  `${String(restaurant.branchCount)} branch${restaurant.branchCount === 1 ? "" : "es"}`;

export function RestaurantsManager({ initialRestaurants }: { initialRestaurants: Restaurant[] }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [switching, setSwitching] = useState<Restaurant | null>(null);

  const restaurants = useQuery(
    trpc.restaurant.list.queryOptions(
      { limit: 20, cursor: null },
      { initialData: { items: initialRestaurants, nextCursor: null } },
    ),
  );

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: trpc.restaurant.list.queryKey() });
  };
  const create = useMutation(
    trpc.restaurant.create.mutationOptions({
      onSuccess: (restaurant) => {
        setCreating(false);
        refresh();
        toast.success(`${restaurant.name} created`, {
          description: "Add a branch next, so it has somewhere to serve.",
        });
      },
    }),
  );
  const setLive = useMutation(
    trpc.restaurant.setLive.mutationOptions({
      onSuccess: (restaurant) => {
        refresh();
        toast.success(
          restaurant.isLive ? `${restaurant.name} is live` : `${restaurant.name} is offline`,
        );
      },
    }),
  );

  const canCreate = useAccess("restaurant", "create").allowed;
  const items = restaurants.data.items;
  const busyId = setLive.isPending ? (switching?.id ?? null) : null;

  const rowProps = (restaurant: Restaurant): RowProps => ({
    restaurant,
    busy: busyId === restaurant.id,
    disabled: setLive.isPending,
    onSwitch: () => {
      setSwitching(restaurant);
    },
  });

  const addButton = (
    <Button
      onClick={() => {
        setCreating(true);
      }}
    >
      <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" />
      New restaurant
    </Button>
  );

  return (
    <PageShell
      title="Restaurants"
      description="Going live opens the floor: table codes resolve and orders start arriving."
      action={
        <Gate resource="restaurant" operation="create">
          {addButton}
        </Gate>
      }
    >
      <Denial error={creating ? null : create.error} resource="restaurant" />
      <Denial error={setLive.error} resource="restaurant" />

      {items.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <HugeiconsIcon icon={Store01Icon} strokeWidth={2} />
            </EmptyMedia>
            <EmptyTitle>No restaurant yet</EmptyTitle>
            <EmptyDescription>
              Create one, add a branch, build a menu, print the codes. About fifteen minutes.
            </EmptyDescription>
          </EmptyHeader>
          {canCreate ? <EmptyContent>{addButton}</EmptyContent> : null}
        </Empty>
      ) : (
        <>
          <Card className="hidden py-0 md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-5">Restaurant</TableHead>
                  <TableHead>Branches</TableHead>
                  <TableHead>Service</TableHead>
                  <TableHead className="pr-5 text-right">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((restaurant) => (
                  <RestaurantTableRow key={restaurant.id} {...rowProps(restaurant)} />
                ))}
              </TableBody>
            </Table>
          </Card>
          <ItemGroup className="gap-2 md:hidden">
            {items.map((restaurant) => (
              <RestaurantItem key={restaurant.id} {...rowProps(restaurant)} />
            ))}
          </ItemGroup>
        </>
      )}

      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent>
          <CreateForm
            pending={create.isPending}
            error={<Denial error={create.error} resource="restaurant" />}
            onCreate={(name) => {
              create.mutate({ name, slug: slugify(name) });
            }}
          />
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={switching !== null && !setLive.isPending}
        onOpenChange={(open) => {
          if (!open) setSwitching(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {switching?.isLive
                ? `Take ${switching.name} offline?`
                : `Go live with ${switching?.name ?? ""}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {switching?.isLive
                ? "Table codes stop resolving and no new orders arrive. Orders already placed carry on."
                : "Table codes start resolving and guests can order straight away."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Not now</AlertDialogCancel>
            <AlertDialogAction
              variant={switching?.isLive ? "destructive" : "default"}
              onClick={() => {
                if (switching === null) return;
                setLive.mutate(
                  {
                    action: switching.isLive ? "take_offline" : "go_live",
                    id: switching.id,
                  },
                  {
                    onSettled: () => {
                      setSwitching(null);
                    },
                  },
                );
              }}
            >
              {switching?.isLive ? "Take offline" : "Go live"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageShell>
  );
}

function CreateForm({
  pending,
  error,
  onCreate,
}: {
  pending: boolean;
  error: React.ReactNode;
  onCreate: (name: string) => void;
}) {
  const id = useId();
  const [name, setName] = useState("");
  const [tried, setTried] = useState(false);
  const short = name.trim().length < 2;
  const slug = slugify(name);

  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        setTried(true);
        if (!short) onCreate(name.trim());
      }}
    >
      <DialogHeader>
        <DialogTitle>New restaurant</DialogTitle>
        <DialogDescription>It stays offline until you take it live.</DialogDescription>
      </DialogHeader>
      {error}
      <FieldGroup>
        <Field data-invalid={tried && short}>
          <FieldLabel htmlFor={`${id}-name`}>Restaurant name</FieldLabel>
          <Input
            id={`${id}-name`}
            value={name}
            placeholder="Paradise Biryani"
            autoComplete="off"
            aria-invalid={tried && short}
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
          {tried && short ? (
            <FieldError>At least two characters.</FieldError>
          ) : (
            <FieldDescription>
              {slug === ""
                ? "Printed into every table code it makes."
                : `Printed into every table code as ${slug}.`}
            </FieldDescription>
          )}
        </Field>
      </FieldGroup>
      <DialogFooter>
        <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
        <Button type="submit" disabled={pending}>
          {pending ? (
            <Spinner data-icon="inline-start" />
          ) : (
            <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" />
          )}
          Create
        </Button>
      </DialogFooter>
    </form>
  );
}

type RowProps = {
  restaurant: Restaurant;
  busy: boolean;
  disabled: boolean;
  onSwitch: () => void;
};

function LiveBadge({ restaurant }: { restaurant: Restaurant }) {
  return (
    <Badge variant={restaurant.isLive ? "success" : "outline"}>
      {restaurant.isLive ? "Live" : "Not serving"}
    </Badge>
  );
}

function SwitchButton({ restaurant, busy, disabled, onSwitch }: RowProps) {
  return (
    <Gate resource="restaurant" operation="manage">
      <Button
        size="sm"
        variant={restaurant.isLive ? "outline" : "default"}
        disabled={disabled}
        onClick={onSwitch}
      >
        {busy ? (
          <Spinner data-icon="inline-start" />
        ) : (
          <HugeiconsIcon
            icon={restaurant.isLive ? StopCircleIcon : PlayIcon}
            strokeWidth={2}
            data-icon="inline-start"
          />
        )}
        {restaurant.isLive ? "Take offline" : "Go live"}
      </Button>
    </Gate>
  );
}

function RestaurantTableRow(props: RowProps) {
  const { restaurant } = props;
  return (
    <TableRow>
      <TableCell className="pl-5">
        <span className="flex flex-col">
          <span className="font-medium">{restaurant.name}</span>
          <span className="font-mono text-muted-foreground text-xs">{restaurant.slug}</span>
        </span>
      </TableCell>
      <TableCell className="text-muted-foreground">{branchesOf(restaurant)}</TableCell>
      <TableCell>
        <LiveBadge restaurant={restaurant} />
      </TableCell>
      <TableCell className="pr-5 text-right">
        <SwitchButton {...props} />
      </TableCell>
    </TableRow>
  );
}

function RestaurantItem(props: RowProps) {
  const { restaurant } = props;
  return (
    <Item variant="outline" size="sm" role="listitem">
      <ItemContent>
        <ItemTitle>
          {restaurant.name}
          <LiveBadge restaurant={restaurant} />
        </ItemTitle>
        <ItemDescription>
          {branchesOf(restaurant)} · {restaurant.slug}
        </ItemDescription>
      </ItemContent>
      <ItemActions>
        <SwitchButton {...props} />
      </ItemActions>
    </Item>
  );
}
