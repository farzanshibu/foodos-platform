/**
 * SOT: upgrade-modal, fullscreen-upgrade, useUpgradeModal, feature-comparison-table,
 *      plan-cards, sales-moment
 * WHAT   The one upgrade surface, mounted once for the whole app: plan cards, a feature
 *        comparison, and checkout - opened from anywhere.
 * WHY    Every gate refusal is a sales moment, and each feature inventing its own prompt
 *        meant N places to style, word and wire checkout. One modal means a feature added
 *        tomorrow gets the full pricing experience for free: it names only its resource,
 *        and this file does the rest from the registry.
 * HOW    <UpgradeModalProvider current={plan} onCheckout={...}> around the app; any
 *        component calls useUpgradeModal().open("project") and the modal opens with that
 *        resource's row highlighted. Plans, prices, order and copy come from PLANS and
 *        featureRows() - never typed here - so no screen can quote what the gates refuse.
 * HOW    Checkout is injected as `onCheckout` because packages/ui cannot see AppRouter;
 *        apps/web wires the billing.checkout mutation in one file (see features/billing).
 * WHERE  apps/web/src/app/(dashboard)/layout.tsx, @foodos/ui/denial (auto-open)
 */
"use client";

import {
  featureRows,
  formatLimit,
  NAV_ITEMS,
  PLANS,
  PLANS_ASCENDING,
  type PlanKey,
  planRank,
  type ResourceKey,
  yearlySavings,
} from "@foodos/registry";
import { AlertCircleIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { createContext, useCallback, useContext, useMemo, useState } from "react";

import { cn } from "../lib/utils";
import { Alert, AlertTitle } from "./ui/alert";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "./ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/dialog";
import { Spinner } from "./ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/table";

const billingHref = NAV_ITEMS.find((item) => item.resource === "billing")?.href;

/** The result of starting a checkout for a plan. A null url means nothing to visit. */
export type CheckoutResult = { readonly url: string | null };

type UpgradeModalState = {
  /** Opens the modal. The resource, when named, is highlighted in the comparison. */
  open: (resource?: ResourceKey) => void;
  close: () => void;
};

/**
 * The floor is a no-op, so a Denial rendered outside a provider - an auth page, a story -
 * degrades to doing nothing instead of crashing. Inside the dashboard there is always a
 * provider, which is where every denial lives anyway.
 */
const UpgradeModalContext = createContext<UpgradeModalState>({
  open: () => undefined,
  close: () => undefined,
});

export function useUpgradeModal(): UpgradeModalState {
  return useContext(UpgradeModalContext);
}

function priceLabel(plan: PlanKey): string {
  const price = PLANS[plan].priceMonthlyUsd;
  return price === 0 ? "Free" : `$${String(price)}/mo`;
}

function savingsLabel(plan: PlanKey): string | null {
  const savings = yearlySavings(plan);
  return savings === null || savings <= 0 ? null : `Save $${String(savings)} a year`;
}

type PlanCardProps = {
  readonly plan: PlanKey;
  readonly current: PlanKey;
  /** The refused feature, when the modal was opened by a denial: highlight what fixes it. */
  readonly highlighted: boolean;
  readonly pending: boolean;
  readonly onStart: (plan: PlanKey) => void;
};

function ModalPlanCard({ plan, current, highlighted, pending, onStart }: PlanCardProps) {
  const isCurrent = plan === current;
  const isDowngrade = planRank(plan) < planRank(current);
  const savings = savingsLabel(plan);
  const label = isCurrent
    ? "Current plan"
    : pending
      ? "Starting…"
      : isDowngrade
        ? `Switch to ${PLANS[plan].label}`
        : `Upgrade to ${PLANS[plan].label}`;
  return (
    <Card
      size="sm"
      className={cn(
        isCurrent && "ring-2 ring-primary",
        highlighted && !isCurrent && !isDowngrade && "ring-2 ring-primary/40",
      )}
    >
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {PLANS[plan].label}
          {isCurrent ? <Badge variant="secondary">Current</Badge> : null}
        </CardTitle>
        <CardDescription>{PLANS[plan].tagline}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-0.5">
        <p className="font-semibold text-2xl tabular-nums">{priceLabel(plan)}</p>
        {savings === null ? null : <p className="text-muted-foreground text-xs">{savings}</p>}
      </CardContent>
      <CardFooter className="mt-auto">
        <Button
          className="w-full"
          variant={isCurrent || isDowngrade ? "outline" : "default"}
          disabled={isCurrent || pending}
          onClick={() => onStart(plan)}
        >
          {pending && !isCurrent ? <Spinner data-icon="inline-start" /> : null}
          {label}
        </Button>
      </CardFooter>
    </Card>
  );
}

export function UpgradeModalProvider({
  current,
  onCheckout,
  children,
}: {
  readonly current: PlanKey;
  /** Starts checkout. Rejecting throws the denial the caller already knows how to render. */
  readonly onCheckout: (plan: PlanKey) => Promise<CheckoutResult>;
  readonly children: React.ReactNode;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [trigger, setTrigger] = useState<ResourceKey | null>(null);
  const [pending, setPending] = useState<PlanKey | null>(null);
  /** A refused checkout, described in place. The modal is the surface, so the denial
   *  renders here rather than wherever the click came from. */
  const [refusal, setRefusal] = useState<string | null>(null);

  const open = useCallback((resource?: ResourceKey) => {
    setTrigger(resource ?? null);
    setRefusal(null);
    setIsOpen(true);
  }, []);
  const close = useCallback(() => setIsOpen(false), []);
  const state = useMemo(() => ({ open, close }), [open, close]);

  const rows = featureRows();

  async function start(plan: PlanKey): Promise<void> {
    setPending(plan);
    setRefusal(null);
    try {
      const result = await onCheckout(plan);
      if (result.url !== null) window.location.assign(result.url);
      else window.location.reload();
    } catch (error) {
      // The refusal (downgrade blocked, rate limited, permission denied) is described
      // where the customer is looking - never an unhandled rejection in the console.
      setRefusal(error instanceof Error ? error.message : "That did not work. Try again.");
    } finally {
      setPending(null);
    }
  }

  return (
    <UpgradeModalContext.Provider value={state}>
      {children}
      <Dialog open={isOpen} onOpenChange={(next) => setIsOpen(next)}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle className="text-xl">Choose your plan</DialogTitle>
            <DialogDescription>
              {trigger === null
                ? "Every limit in one place."
                : `You have reached the ${PLANS[current].label} plan's ${rows.find((row) => row.resource === trigger)?.label ?? trigger} limit.`}
            </DialogDescription>
          </DialogHeader>

          {refusal === null ? null : (
            <Alert variant="destructive">
              <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={2} />
              <AlertTitle>{refusal}</AlertTitle>
            </Alert>
          )}

          {/* Capped and centred, so two plans and four plans both look deliberate. */}
          <div className="grid gap-3 sm:grid-cols-3">
            {PLANS_ASCENDING.map((plan) => (
              <ModalPlanCard
                key={plan}
                plan={plan}
                current={current}
                highlighted={trigger !== null}
                pending={pending === plan}
                onStart={(target) => void start(target)}
              />
            ))}
          </div>

          <div className="flex flex-col gap-2">
            <h3 className="font-medium">What each plan includes</h3>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Feature</TableHead>
                  {PLANS_ASCENDING.map((plan) => (
                    <TableHead key={plan} className="text-right">
                      {PLANS[plan].label}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow
                    key={row.resource}
                    data-state={trigger === row.resource ? "selected" : undefined}
                  >
                    <TableCell>{row.label}</TableCell>
                    {PLANS_ASCENDING.map((plan) => (
                      <TableCell key={plan} className="text-right tabular-nums">
                        {formatLimit(row.limits[plan])}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          {billingHref === undefined ? null : (
            <p className="text-muted-foreground text-sm">
              Prefer to look around first?{" "}
              <a className="underline underline-offset-3 hover:text-foreground" href={billingHref}>
                See usage per feature
              </a>
            </p>
          )}
        </DialogContent>
      </Dialog>
    </UpgradeModalContext.Provider>
  );
}
