/**
 * SOT: modifier-rules, modifier-min-max
 * WHAT   Whether a dish's add-on group is answered: required groups need at least one (or
 *        their minimum), and no group may hold more than its maximum.
 * WHY    The dish sheet asks it before Add, and "Order again" asks it of a past order's
 *        add-ons against today's menu. One answer, so the two cannot disagree - and the
 *        catalogue asks it once more when the basket is priced, because a rule only in a
 *        browser is not a rule.
 * HOW    Pure, and free of React, so the reorder rebuild that uses it can be tested alone.
 * WHERE  apps/web/src/features/table/item-sheet.tsx, order-again.ts,
 *        services/catalog/src/quote.handlers.ts
 */
import type { OutputOf } from "@foodos/contracts";

type Modifier = OutputOf<"menuItem", "read">["items"][number]["modifiers"][number];

export function isUnmet(modifier: Modifier, held: number): boolean {
  if (modifier.isRequired && held < Math.max(1, modifier.minSelections)) return true;
  return modifier.maxSelections !== null && held > modifier.maxSelections;
}
