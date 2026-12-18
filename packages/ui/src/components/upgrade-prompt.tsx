/**
 * SOT: upgrade-prompt, upsell, upsell-copy, sales-moment
 * WHAT   The one upsell in the UI, rendered from the denial the registry produced.
 * WHY    A plan denial is a sales moment, and the words for it are written once - next to
 *        the limit that caused them. A component that invents its own copy, or names a
 *        plan, becomes a second source of truth for pricing that nobody updates.
 * WHY    It looks like an offer, not an error: a tinted note with the accent, a lock, and a
 *        real button to the place that resolves it. The previous underlined sentence read as
 *        a broken link at every size.
 * HOW    <UpgradePrompt decision={decision} /> - the default fallback of FeatureGate and
 *        PriceGate, and usable directly wherever a denial is already in hand.
 * WHERE  ./feature-gate, ./price-gate, apps/web/src/features/*
 */
"use client";

import { type AccessDecision, BILLING_HREF, PLANS } from "@foodos/registry";
import { SquareLock02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";

import { cn } from "../lib/utils";
import { Alert, AlertAction, AlertTitle } from "./ui/alert";
import { Button } from "./ui/button";

/** The refused half of a decision - the only half that carries copy worth showing. */
export type AccessDenial = Extract<AccessDecision, { allowed: false }>;

export function UpgradePrompt({
  decision,
  className,
}: {
  decision: AccessDenial;
  className?: string;
}) {
  const next = decision.nextPlan;

  // Top of the ladder: there is nothing left to sell, so do not offer a way to buy it.
  if (next === null || BILLING_HREF === undefined) {
    return (
      <p className={cn("text-muted-foreground text-sm", className)}>{decision.upgradeMessage}</p>
    );
  }

  return (
    <Alert variant="info" className={className}>
      <HugeiconsIcon icon={SquareLock02Icon} strokeWidth={2} />
      <AlertTitle className="pr-2">{decision.upgradeMessage}</AlertTitle>
      <AlertAction>
        <Button size="sm" title={PLANS[next].tagline} render={<a href={BILLING_HREF} />}>
          See {PLANS[next].label}
        </Button>
      </AlertAction>
    </Alert>
  );
}
