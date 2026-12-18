/**
 * SOT: usage-meter, allowance-bar, usage-display, headroom
 * WHAT   How much of a resource's allowance is spent, phrased by the registry.
 * WHY    The billing page printed a bare string per row and the team page printed
 *        "Seats 3" - two hand-written renderings of a number the registry already knows how
 *        to say. `usageLabel` produces "3 of 10", "12 used" or "Not included" from the plan
 *        and the usage snapshot, so a plan whose limit changes changes every screen at once.
 * HOW    <UsageMeter resource="member" /> - reads the viewer context the layout populated,
 *        so it costs no request.
 * HOW    The bar is drawn only when the limit is a number. "unlimited" has no fraction to
 *        show and "not included" has no allowance at all; inventing a full or empty bar for
 *        either would be a claim the registry never made.
 * WHERE  apps/web/src/app/(dashboard)/billing/page.tsx, apps/web/src/features/team/*
 */
"use client";

import { limitFor, RESOURCES, type ResourceKey } from "@foodos/registry";

import { cn } from "../lib/utils";
import { useUsageLabel } from "./price-gate";
import { Progress } from "./ui/progress";
import { useViewer } from "./viewer";

export function UsageMeter({
  resource,
  className,
}: {
  readonly resource: ResourceKey;
  readonly className?: string;
}) {
  const { entitlements } = useViewer();
  const label = useUsageLabel(resource);
  const limit = limitFor(resource, entitlements.plan);
  // `?? 0` is required by noUncheckedIndexedAccess, and is what checkResourceAccess does.
  const used = entitlements.usage[resource] ?? 0;

  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="truncate">{RESOURCES[resource].label}</span>
        <span className="shrink-0 font-mono text-muted-foreground text-xs tabular-nums">
          {label}
        </span>
      </div>
      {typeof limit === "number" ? (
        <Progress
          value={Math.min(100, Math.round((used / limit) * 100))}
          aria-label={`${RESOURCES[resource].label}: ${label}`}
          // Near the ceiling is a warning, at it is a refusal waiting to happen. Colour is a
          // second signal here; the label beside it already says the numbers.
          className={cn(
            used >= limit
              ? "**:data-[slot=progress-indicator]:bg-destructive"
              : used / limit >= 0.85
                ? "**:data-[slot=progress-indicator]:bg-warning"
                : undefined,
          )}
        />
      ) : null}
    </div>
  );
}
