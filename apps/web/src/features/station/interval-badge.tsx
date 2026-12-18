/**
 * SOT: interval-badge, serve-timing-ui
 * WHAT   The one mark for an order a cinema seat placed for the interval.
 * WHY    The pass holds these and the runner carries them at the break, so the kitchen card,
 *        the orders card and the runner's seat card must all say it the same way - one
 *        component, one word, one icon. An hourglass rather than a film: it says "held",
 *        which is the instruction, not where it came from.
 * WHERE  packages/contracts/src/resources/orders.contract.ts (SERVE_TIMINGS),
 *        apps/web/src/features/manage/{kitchen-display,orders-console}.tsx, seat-runner.tsx
 */
import type { ServeTiming } from "@foodos/contracts";
import { Badge } from "@foodos/ui/badge";
import { HourglassIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";

export const isInterval = (timing: ServeTiming): boolean => timing === "interval";

export function IntervalBadge() {
  return (
    <Badge variant="info">
      <HugeiconsIcon icon={HourglassIcon} strokeWidth={2} data-icon="inline-start" />
      Interval
    </Badge>
  );
}
