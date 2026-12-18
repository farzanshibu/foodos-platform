/**
 * SOT: loyalty-manager, points-programme, loyalty-ledger-ui
 * WHAT   The points programme: how fast they are earned, what they are worth, and the tiers.
 * WHY    A balance is never edited here, and there is no box to type one into. Adjustments
 *        post a ledger entry, so every point a diner holds can be explained to them - which
 *        is the only version of a loyalty balance anybody can argue about and win.
 * HOW    Before a programme exists the screen is its setup form, with the arithmetic spelled
 *        out as you type ("a guest spending ₹100 earns 10 points, worth ₹1"). Afterwards it
 *        is a summary card whose switch pauses and resumes earning.
 * WHERE  services/crm/src/marketing.handlers.ts
 */
"use client";

import type { OutputOf } from "@foodos/contracts";
import { Alert, AlertDescription } from "@foodos/ui/alert";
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
import { Field, FieldError, FieldGroup, FieldLabel } from "@foodos/ui/field";
import { Gate, useAccess } from "@foodos/ui/gate";
import { Input } from "@foodos/ui/input";
import { Label } from "@foodos/ui/label";
import { Skeleton } from "@foodos/ui/skeleton";
import { Spinner } from "@foodos/ui/spinner";
import { toast } from "@foodos/ui/toast";
import { GiftIcon, InformationCircleIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { AvailabilitySwitch } from "@/features/manage/inline-create";
import { Empty, PageShell } from "@/features/manage/page-shell";
import { money } from "@/features/table/money";
import { useTRPC } from "@/trpc/react";

type Restaurant = OutputOf<"restaurant", "read">["items"][number];
type Programme = NonNullable<OutputOf<"loyalty", "read">["programme"]>;

/** A whole number inside the range the contract accepts, or null. */
function whole(text: string, min: number, max: number): number | null {
  if (!/^\d+$/.test(text.trim())) return null;
  const value = Number(text.trim());
  return value >= min && value <= max ? value : null;
}

export function LoyaltyManager({ restaurants }: { restaurants: Restaurant[] }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const canCreate = useAccess("loyalty", "create").permitted;

  const loyalty = useQuery(trpc.loyalty.read.queryOptions({ limit: 20, cursor: null }));

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: trpc.loyalty.read.queryKey() });
  };

  const programme = loyalty.data?.programme ?? null;

  return (
    <PageShell
      title="Loyalty"
      description="Points earned on spend, redeemed against a bill. One programme per organisation."
    >
      {loyalty.error === null ? null : <Denial error={loyalty.error} resource="loyalty" />}

      {loyalty.data === undefined ? (
        <LoadingCard />
      ) : programme !== null ? (
        <ProgrammeCard programme={programme} onChanged={refresh} />
      ) : canCreate ? (
        <Gate resource="loyalty" operation="create">
          <StartProgramme restaurants={restaurants} onCreated={refresh} />
        </Gate>
      ) : (
        <Empty
          icon={GiftIcon}
          title="No programme running"
          detail="Points are earned automatically on every completed order once one exists."
        />
      )}
    </PageShell>
  );
}

function LoadingCard() {
  return (
    <Card className="max-w-2xl" aria-busy="true">
      <CardHeader>
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-4 w-64" />
      </CardHeader>
      <CardContent className="grid gap-4 sm:grid-cols-2">
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-14 w-full" />
      </CardContent>
    </Card>
  );
}

function NumberField({
  id,
  label,
  value,
  onChange,
  valid,
  hint,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (next: string) => void;
  valid: boolean;
  hint: string;
}) {
  return (
    <Field data-invalid={!valid}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        value={value}
        inputMode="numeric"
        aria-invalid={!valid}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
      {valid ? null : <FieldError>{hint}</FieldError>}
    </Field>
  );
}

function StartProgramme({
  restaurants,
  onCreated,
}: {
  restaurants: Restaurant[];
  onCreated: () => void;
}) {
  const trpc = useTRPC();
  const [name, setName] = useState("Rewards");
  const [earn, setEarn] = useState("10");
  const [redeem, setRedeem] = useState("10");
  const [minimum, setMinimum] = useState("100");

  const create = useMutation(
    trpc.loyalty.createProgramme.mutationOptions({
      onSuccess: (created) => {
        toast.success(`${created.name} is running`, {
          description: "Points are earned on every completed order from now on.",
        });
        onCreated();
      },
    }),
  );

  const earnValue = whole(earn, 1, 1000);
  const redeemValue = whole(redeem, 1, 10_000);
  const minimumValue = whole(minimum, 1, 1_000_000);
  const nameValid = name.trim() !== "" && name.trim().length <= 80;
  const restaurantId = restaurants[0]?.id;

  const submit = () => {
    if (
      !nameValid ||
      earnValue === null ||
      redeemValue === null ||
      minimumValue === null ||
      restaurantId === undefined
    ) {
      return;
    }
    create.mutate({
      restaurantId,
      name: name.trim(),
      pointsPerHundred: earnValue,
      redeemPaisePerPoint: redeemValue,
      minimumRedeemPoints: minimumValue,
      tiers: [],
    });
  };

  const ready =
    nameValid &&
    earnValue !== null &&
    redeemValue !== null &&
    minimumValue !== null &&
    restaurantId !== undefined;

  return (
    <Card className="max-w-2xl">
      <form
        className="flex flex-col gap-(--card-spacing)"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <CardHeader>
          <CardTitle>Start a programme</CardTitle>
          <CardDescription>
            Points are earned automatically on every completed order once one exists.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-6">
          <FieldGroup className="grid gap-4 sm:grid-cols-2">
            <Field data-invalid={!nameValid} className="sm:col-span-2">
              <FieldLabel htmlFor="loyalty-name">Called</FieldLabel>
              <Input
                id="loyalty-name"
                value={name}
                aria-invalid={!nameValid}
                onChange={(event) => {
                  setName(event.target.value);
                }}
              />
              {nameValid ? null : <FieldError>Give the programme a name.</FieldError>}
            </Field>
            <NumberField
              id="loyalty-earn"
              label="Points per ₹100 spent"
              value={earn}
              onChange={setEarn}
              valid={earnValue !== null}
              hint="A whole number from 1 to 1000."
            />
            <NumberField
              id="loyalty-redeem"
              label="Paise each point is worth"
              value={redeem}
              onChange={setRedeem}
              valid={redeemValue !== null}
              hint="A whole number from 1 to 10000."
            />
            <NumberField
              id="loyalty-minimum"
              label="Redeem from (points)"
              value={minimum}
              onChange={setMinimum}
              valid={minimumValue !== null}
              hint="At least 1 point."
            />
          </FieldGroup>
          {earnValue === null || redeemValue === null ? null : (
            <Alert variant="info">
              <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={2} />
              <AlertDescription>
                A guest spending {money(10_000)} earns {earnValue} points, worth{" "}
                {money(earnValue * redeemValue)} back.
              </AlertDescription>
            </Alert>
          )}
          {create.error === null ? null : <Denial error={create.error} resource="loyalty" />}
        </CardContent>
        <CardFooter className="border-t">
          <Button type="submit" disabled={create.isPending || !ready}>
            {create.isPending ? <Spinner data-icon="inline-start" /> : null}
            Start the programme
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}

function ProgrammeCard({ programme, onChanged }: { programme: Programme; onChanged: () => void }) {
  const trpc = useTRPC();
  const canUpdate = useAccess("loyalty", "update").allowed;
  const update = useMutation(
    trpc.loyalty.updateProgramme.mutationOptions({ onSuccess: onChanged }),
  );

  return (
    <div className="flex max-w-2xl flex-col gap-4">
      {update.error === null ? null : <Denial error={update.error} resource="loyalty" />}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            {programme.name}
            <Badge variant={programme.isActive ? "success" : "secondary"}>
              {programme.isActive ? "Running" : "Paused"}
            </Badge>
          </CardTitle>
          <CardDescription>
            {programme.isActive
              ? "Guests earn points on every completed order."
              : "Nobody earns points while it is paused. Balances are kept."}
          </CardDescription>
          {canUpdate ? (
            <CardAction className="flex items-center gap-2">
              <Label htmlFor="loyalty-running">Running</Label>
              <AvailabilitySwitch
                id="loyalty-running"
                label="Programme running"
                checked={programme.isActive}
                onCheckedChange={(isActive) =>
                  update.mutateAsync({ id: programme.id, isActive }).then(() => {
                    toast.success(isActive ? "Programme resumed" : "Programme paused");
                  })
                }
              />
            </CardAction>
          ) : null}
        </CardHeader>
        <CardContent>
          <dl className="grid gap-3 sm:grid-cols-2">
            <Stat
              label="Earn"
              value={`${String(programme.pointsPerHundred)} pts per ${money(10_000)}`}
            />
            <Stat label="Each point is worth" value={money(programme.redeemPaisePerPoint)} />
            <Stat label="Redeem from" value={`${String(programme.minimumRedeemPoints)} points`} />
            <Stat
              label="Points expire"
              value={
                programme.expiryDays === null
                  ? "Never"
                  : `After ${String(programme.expiryDays)} days`
              }
            />
          </dl>
        </CardContent>
        {programme.tiers.length === 0 ? null : (
          <CardFooter className="flex-wrap gap-2 border-t">
            <span className="text-muted-foreground text-sm">Tiers</span>
            {programme.tiers.map((tier) => (
              <Badge key={tier.name} variant="outline">
                {tier.name} · {tier.minPoints}+ pts
              </Badge>
            ))}
          </CardFooter>
        )}
      </Card>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-2xl bg-muted/50 px-4 py-3">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="font-medium text-base tabular-nums">{value}</dd>
    </div>
  );
}
