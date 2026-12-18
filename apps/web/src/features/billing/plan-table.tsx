/**
 * SOT: plan-table, pricing-table, checkout-ui, plan-picker
 * WHAT   The upgrade path, built from the registry and routed through the block.
 * WHY    This replaces Autumn's <PricingTable/>. That widget talked to the vendor's own
 *        endpoints, mounted under /api/auth/autumn/* by a better-auth plugin - no role
 *        gate, no per-org rate limit, no audit row, and a second way into the vendor
 *        beside the adapter. `billing.manage` already existed for this: owner-only,
 *        `audit: true`, rate limited per org, served straight into the same adapter. It
 *        had no caller. This is the caller.
 * WHY    The plans, their prices, their order and the current one all come from the
 *        registry, so adding a plan to `PLANS` puts a card here with no edit to this
 *        file - and no screen in the product can quote a price the registry disagrees with.
 * WHY    The yearly price is shown beside the monthly one rather than behind a
 *        monthly/yearly switch: checkout takes a plan, not a billing interval, so a switch
 *        would show a price the button does not charge.
 * HOW    <PlanTable current={entitlements.plan} /> from the billing page. The change-plan
 *        buttons render only for a role the registry lets run `billing:manage`, the same
 *        question the gateway asks of the checkout call.
 * WHERE  packages/registry/src/registry.ts, apps/web/src/gateway/routers/billing.router.ts
 */
"use client";

import { PLANS, PLANS_ASCENDING, type PlanKey, planRank, yearlySavings } from "@foodos/registry";
import { usePermission } from "@foodos/ui/access-gate";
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
import { cn } from "@foodos/ui/lib/utils";
import { Spinner } from "@foodos/ui/spinner";
import { ArrowDown01Icon, ArrowUp01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";

import { useTRPC } from "@/trpc/react";

/** The yearly line under a price, or null when the plan has no yearly price. */
function yearlyLine(plan: PlanKey): string | null {
  const yearly = PLANS[plan].priceYearlyUsd;
  if (yearly === null) return null;
  const savings = yearlySavings(plan);
  return savings === null || savings <= 0
    ? `$${String(yearly)} billed yearly`
    : `$${String(yearly)} billed yearly - save $${String(savings)}`;
}

export function PlanTable({ current }: { current: PlanKey }) {
  const trpc = useTRPC();
  const mayChange = usePermission("billing", "manage");
  const [pending, setPending] = useState<PlanKey | null>(null);

  const checkout = useMutation(
    trpc.billing.checkout.mutationOptions({
      onSuccess: (result) => {
        // A null url means the plan changed without a payment step - nothing to visit.
        if (result.url !== null) window.location.assign(result.url);
        else window.location.reload();
      },
      onSettled: () => {
        setPending(null);
      },
    }),
  );

  return (
    <section aria-labelledby="plans-heading" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 id="plans-heading" className="font-heading font-medium text-base">
          Plans
        </h2>
        <p className="text-muted-foreground text-sm">
          {mayChange
            ? "Choosing a plan takes you to checkout."
            : "Your role can see the plan but not change it."}
        </p>
      </div>
      {/* Four plans, four equal columns. sm:grid-cols-3 left the fourth stranded on its own
          row looking like an afterthought, which is not how you show the top tier. */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {PLANS_ASCENDING.map((plan) => (
          <PlanCard
            key={plan}
            plan={plan}
            current={current}
            mayChange={mayChange}
            busy={checkout.isPending}
            starting={pending === plan && checkout.isPending}
            onChoose={() => {
              setPending(plan);
              checkout.mutate({ plan, successUrl: window.location.href });
            }}
          />
        ))}
      </div>
      {/* The structured refusal, not error.message painted red. A rate limit gets its retry
          seconds; anything the mirror missed still arrives as the gateway's own words. */}
      <Denial error={checkout.error} resource="billing" />
    </section>
  );
}

function buttonLabel(plan: PlanKey, isCurrent: boolean, isDowngrade: boolean, starting: boolean) {
  if (isCurrent) return "Current plan";
  if (starting) return "Starting checkout…";
  return isDowngrade ? `Switch to ${PLANS[plan].label}` : `Upgrade to ${PLANS[plan].label}`;
}

function PlanCard({
  plan,
  current,
  mayChange,
  busy,
  starting,
  onChoose,
}: {
  plan: PlanKey;
  current: PlanKey;
  mayChange: boolean;
  /** Any checkout in flight: one at a time, whichever card started it. */
  busy: boolean;
  /** This card's checkout is the one in flight. */
  starting: boolean;
  onChoose: () => void;
}) {
  const isCurrent = plan === current;
  const isDowngrade = planRank(plan) < planRank(current);
  const price = PLANS[plan].priceMonthlyUsd;
  const yearly = yearlyLine(plan);

  return (
    <Card className={cn(isCurrent && "ring-2 ring-primary")}>
      <CardHeader>
        <CardTitle>{PLANS[plan].label}</CardTitle>
        <CardDescription>{PLANS[plan].tagline}</CardDescription>
        {/* Not the ring alone: the current plan says so in words too. */}
        {isCurrent ? (
          <CardAction>
            <Badge>Current</Badge>
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-1">
        <p className="font-heading font-semibold text-3xl tabular-nums tracking-tight">
          {price === 0 ? "Free" : `$${String(price)}`}
          {price === 0 ? null : (
            <span className="font-normal text-muted-foreground text-sm"> /month</span>
          )}
        </p>
        {yearly === null ? null : <p className="text-muted-foreground text-xs">{yearly}</p>}
      </CardContent>
      {mayChange ? (
        <CardFooter>
          <Button
            className="w-full"
            variant={isCurrent || isDowngrade ? "outline" : "default"}
            disabled={isCurrent || busy}
            onClick={onChoose}
          >
            {starting ? <Spinner data-icon="inline-start" /> : null}
            {starting || isCurrent ? null : (
              <HugeiconsIcon
                icon={isDowngrade ? ArrowDown01Icon : ArrowUp01Icon}
                strokeWidth={2}
                data-icon="inline-start"
              />
            )}
            {buttonLabel(plan, isCurrent, isDowngrade, starting)}
          </Button>
        </CardFooter>
      ) : null}
    </Card>
  );
}
