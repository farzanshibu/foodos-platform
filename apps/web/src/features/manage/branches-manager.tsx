/**
 * SOT: branches-manager, opening-hours, branch-location
 * WHAT   The physical locations, their addresses and when they are open.
 * WHY    Hours are saved as a whole week at once, never a day at a time. A partial write is
 *        how a branch ends up open on a day nobody meant to open it, and "open now" on the
 *        customer side is computed from these seven rows in the branch's own timezone.
 * HOW    The week is edited in a side panel so the list stays where it was; it starts from
 *        what the branch holds each time it opens, and Save sends all seven days. Starting or
 *        stopping service rides on the same write, because the endpoint takes both together.
 * WHERE  services/catalog/src/restaurant.handlers.ts
 */
"use client";

import type { OutputOf } from "@foodos/contracts";
import { Badge } from "@foodos/ui/badge";
import { Button } from "@foodos/ui/button";
import { Denial } from "@foodos/ui/denial";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@foodos/ui/field";
import { Gate, useAccess } from "@foodos/ui/gate";
import { Input } from "@foodos/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from "@foodos/ui/item";
import { Spinner } from "@foodos/ui/spinner";
import { Switch } from "@foodos/ui/switch";
import { toast } from "@foodos/ui/toast";
import { Add01Icon, Clock01Icon, Location01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import {
  CreateRow,
  DataList,
  FormSheet,
  OptionSelect,
  useConfirm,
} from "@/features/manage/inline-create";
import { Empty, PageShell } from "@/features/manage/page-shell";
import { useTRPC } from "@/trpc/react";

type Restaurant = OutputOf<"restaurant", "read">["items"][number];
type Branch = OutputOf<"branch", "read">["items"][number];

const DAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

export function BranchesManager({
  restaurants,
  initialBranches,
}: {
  restaurants: Restaurant[];
  initialBranches: Branch[];
}) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [city, setCity] = useState("");
  const [restaurantId, setRestaurantId] = useState(restaurants[0]?.id ?? "");
  const editing = useConfirm<Branch>();
  const canManage = useAccess("branch", "manage").allowed;

  const branches = useQuery(
    trpc.branch.list.queryOptions(
      { limit: 50, cursor: null },
      { initialData: { items: initialBranches, nextCursor: null } },
    ),
  );

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: trpc.branch.list.queryKey() });
  };
  const create = useMutation(
    trpc.branch.create.mutationOptions({
      onSuccess: (created) => {
        setName("");
        setCity("");
        toast.success(`${created.name} added`, {
          description: "Set its hours, then start serving.",
        });
        refresh();
      },
    }),
  );
  const setHours = useMutation(
    trpc.branch.setHours.mutationOptions({
      onSuccess: (saved) => {
        editing.setOpen(false);
        toast.success(`${saved.name} saved`, {
          description: saved.isLive ? "Serving guests." : "Not serving guests.",
        });
        refresh();
      },
    }),
  );

  const submit = () => {
    if (name.trim() === "" || restaurantId === "") return;
    create.mutate({
      restaurantId,
      name: name.trim(),
      ...(city.trim() === "" ? {} : { city: city.trim() }),
    });
  };

  const where = (branch: Branch) =>
    `${branch.city ?? "No city set"} · ${branch.timezone}${branch.hours.length === 0 ? " · hours not set" : ""}`;

  const status = (branch: Branch) => (
    <div className="flex flex-wrap gap-1">
      <Badge variant={branch.isOpenNow ? "success" : "secondary"}>
        {branch.isOpenNow ? "Open now" : "Closed"}
      </Badge>
      <Badge variant={branch.isLive ? "info" : "outline"}>
        {branch.isLive ? "Serving" : "Not serving"}
      </Badge>
    </div>
  );

  const hoursButton = (branch: Branch) =>
    canManage ? (
      <Button
        variant="outline"
        size="sm"
        onClick={() => {
          editing.ask(branch);
        }}
      >
        <HugeiconsIcon icon={Clock01Icon} strokeWidth={2} data-icon="inline-start" />
        Hours
      </Button>
    ) : null;

  return (
    <PageShell
      title="Branches"
      description="Where you actually are. Each one has its own tables, codes and orders."
    >
      <Gate resource="branch" operation="create">
        <CreateRow onSubmit={submit}>
          <Field className="w-auto min-w-48 flex-1">
            <FieldLabel htmlFor="branch-name">Branch name</FieldLabel>
            <Input
              id="branch-name"
              value={name}
              onChange={(event) => {
                setName(event.target.value);
              }}
              placeholder="Trivandrum"
              autoComplete="off"
            />
          </Field>
          <Field className="w-full sm:w-44">
            <FieldLabel htmlFor="branch-city">City</FieldLabel>
            <Input
              id="branch-city"
              value={city}
              onChange={(event) => {
                setCity(event.target.value);
              }}
              autoComplete="address-level2"
            />
          </Field>
          {restaurants.length <= 1 ? null : (
            <Field className="w-full sm:w-48">
              <FieldLabel htmlFor="branch-restaurant">Restaurant</FieldLabel>
              <OptionSelect
                id="branch-restaurant"
                value={restaurantId}
                onValueChange={setRestaurantId}
                options={restaurants.map((restaurant) => ({
                  value: restaurant.id,
                  label: restaurant.name,
                }))}
              />
            </Field>
          )}
          <Button
            type="submit"
            disabled={create.isPending || name.trim() === "" || restaurantId === ""}
          >
            {create.isPending ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" />
            )}
            Add branch
          </Button>
        </CreateRow>
      </Gate>

      {create.error === null ? null : <Denial error={create.error} resource="branch" />}
      {setHours.error === null ? null : <Denial error={setHours.error} resource="branch" />}

      {branches.data.items.length === 0 ? (
        <Empty
          icon={Location01Icon}
          title="No branches yet"
          detail="A restaurant needs at least one before it can go live or take an order."
        />
      ) : (
        <DataList
          caption="Branches"
          rows={branches.data.items}
          rowKey={(branch) => branch.id}
          columns={[
            {
              key: "name",
              header: "Branch",
              cell: (branch) => <span className="font-medium">{branch.name}</span>,
            },
            {
              key: "where",
              header: "Where",
              cell: (branch) => <span className="text-muted-foreground">{where(branch)}</span>,
            },
            { key: "status", header: "Status", cell: status },
            {
              key: "hours",
              header: <span className="sr-only">Hours</span>,
              className: "w-24 text-right",
              cell: hoursButton,
            },
          ]}
          item={(branch) => (
            <Item variant="outline" size="sm">
              <ItemContent className="min-w-0">
                <ItemTitle>{branch.name}</ItemTitle>
                <ItemDescription>{where(branch)}</ItemDescription>
                {status(branch)}
              </ItemContent>
              <ItemActions>{hoursButton(branch)}</ItemActions>
            </Item>
          )}
        />
      )}

      {editing.target === null ? null : (
        <HoursSheet
          key={editing.target.id}
          branch={editing.target}
          open={editing.open}
          onOpenChange={editing.setOpen}
          pending={setHours.isPending}
          onSave={(hours, isLive) => {
            if (editing.target === null) return;
            setHours.mutate({ id: editing.target.id, hours, isLive });
          }}
        />
      )}
    </PageShell>
  );
}

type Day = Branch["hours"][number];

function HoursSheet({
  branch,
  open,
  onOpenChange,
  onSave,
  pending,
}: {
  branch: Branch;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (hours: Day[], isLive: boolean) => void;
  pending: boolean;
}) {
  const [days, setDays] = useState<Day[]>(() =>
    DAYS.map((_, day) => {
      const held = branch.hours.find((entry) => entry.dayOfWeek === day);
      return {
        dayOfWeek: day,
        opensAt: held?.opensAt ?? "09:00",
        closesAt: held?.closesAt ?? "23:00",
        isClosed: held?.isClosed ?? false,
      };
    }),
  );
  const [tried, setTried] = useState(false);

  const edit = (index: number, change: Partial<Day>) => {
    setDays((current) =>
      current.map((entry, position) => (position === index ? { ...entry, ...change } : entry)),
    );
  };
  const valid = days.every(
    (day) => day.isClosed || (CLOCK.test(day.opensAt) && CLOCK.test(day.closesAt)),
  );
  const save = (isLive: boolean) => {
    setTried(true);
    if (valid) onSave(days, isLive);
  };

  return (
    <FormSheet
      open={open}
      onOpenChange={onOpenChange}
      title={`${branch.name} hours`}
      description={`In ${branch.timezone}. Closing earlier than opening means you trade past midnight - 22:00 to 02:00 is a late bar, not a mistake.`}
      onSubmit={() => {
        save(branch.isLive);
      }}
      submit={
        <>
          <Button
            type="button"
            variant="secondary"
            disabled={pending}
            onClick={() => {
              save(!branch.isLive);
            }}
          >
            {branch.isLive ? "Save and stop serving" : "Save and start serving"}
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? <Spinner data-icon="inline-start" /> : null}
            Save hours
          </Button>
        </>
      }
    >
      <FieldSet>
        <FieldLegend className="sr-only">Opening hours</FieldLegend>
        <FieldGroup className="gap-4">
          {days.map((day, index) => {
            const label = DAYS[day.dayOfWeek] ?? "";
            const bad =
              tried && !day.isClosed && !(CLOCK.test(day.opensAt) && CLOCK.test(day.closesAt));
            return (
              <Field
                key={day.dayOfWeek}
                orientation="horizontal"
                className="flex-wrap"
                data-invalid={bad}
              >
                <Switch
                  id={`open-${String(day.dayOfWeek)}`}
                  checked={!day.isClosed}
                  onCheckedChange={(isOpen) => {
                    edit(index, { isClosed: !isOpen });
                  }}
                />
                <FieldLabel htmlFor={`open-${String(day.dayOfWeek)}`} className="w-24 flex-none">
                  {label}
                </FieldLabel>
                {day.isClosed ? (
                  <FieldDescription className="flex-1">Closed all day</FieldDescription>
                ) : (
                  <div className="flex flex-1 items-center gap-2">
                    <Input
                      type="time"
                      aria-label={`${label} opens`}
                      aria-invalid={bad}
                      value={day.opensAt}
                      className="w-28"
                      onChange={(event) => {
                        edit(index, { opensAt: event.target.value });
                      }}
                    />
                    <span className="text-muted-foreground text-sm">to</span>
                    <Input
                      type="time"
                      aria-label={`${label} closes`}
                      aria-invalid={bad}
                      value={day.closesAt}
                      className="w-28"
                      onChange={(event) => {
                        edit(index, { closesAt: event.target.value });
                      }}
                    />
                  </div>
                )}
              </Field>
            );
          })}
        </FieldGroup>
        {tried && !valid ? (
          <FieldError>Give every open day both a time it opens and a time it closes.</FieldError>
        ) : null}
      </FieldSet>
    </FormSheet>
  );
}
