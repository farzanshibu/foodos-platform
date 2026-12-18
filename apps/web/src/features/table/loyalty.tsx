/**
 * SOT: guest-loyalty, points-preview, earn-estimate
 * WHAT   "This order earns about N points" - in the basket before ordering and on the
 *        confirmation after - when the restaurant runs an active loyalty programme.
 * WHY    Points nobody is told about change nobody's mind. But a guest is anonymous: the
 *        programme is read WITHOUT a customer id, so this surface can only ever learn the
 *        restaurant's earn rate, never a balance - and never another diner's. Where the
 *        points land is the mobile number given with the order, so that is what it says.
 * HOW    The estimate is the programme's base rate (`pointsPerHundred` per ₹100) on the food
 *        after discount - the same base the tip is taken on, so tax, service charge and the
 *        tip itself earn nothing. A tier may multiply it and this phone cannot know the tier,
 *        hence "about". Not in the plan, no programme, or an inactive one: nothing renders.
 *        The sentences are the catalogue's, plural by `Intl.PluralRules` for the language.
 * WHERE  packages/contracts/src/resources/crm.contract.ts (loyaltyProgrammeDto),
 *        apps/web/src/features/table/cart-page.tsx, order-tracker.tsx
 */
"use client";

import { loyaltyPointsFor, type OutputOf } from "@foodos/contracts";
import { cn } from "@foodos/ui/lib/utils";
import { Award01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQuery } from "@tanstack/react-query";

import { useCopy } from "@/features/table/i18n/locale-provider";
import type { Translate } from "@/features/table/i18n/translate";
import { useTRPC } from "@/trpc/react";

type Programme = NonNullable<OutputOf<"loyalty", "read">["programme"]>;

/**
 * The restaurant's active programme, or null. Asked with no customer id on purpose: with one
 * it would be somebody's account, and a guest surface has no business asking for that.
 */
export function useLoyaltyProgramme(): Programme | null {
  const trpc = useTRPC();
  const read = useQuery(
    trpc.loyalty.read.queryOptions({}, { retry: false, staleTime: 5 * 60_000 }),
  );
  const programme = read.data?.programme ?? null;
  return programme?.isActive === true ? programme : null;
}

/**
 * About how many points this much food earns at the programme's base rate. The formula is the
 * crm consumer's own (`loyaltyPointsFor`), so the promise and the credit cannot disagree; it
 * is "about" only because the diner's tier multiplier is applied when the order completes.
 */
export function pointsFor(
  programme: Programme,
  subtotalPaise: number,
  discountPaise: number,
): number {
  return loyaltyPointsFor(subtotalPaise, discountPaise, programme.pointsPerHundred);
}

/**
 * Where the points go, said once, in the words that fit what the diner has done so far.
 * `unknown` is a shared basket that is not this phone's to edit: no promise either way.
 */
export type PhoneState = "given" | "missing" | "unknown";

function destinationSentence(t: Translate, phone: PhoneState): string | null {
  switch (phone) {
    case "given":
      return t("loyalty.toPhoneBelow");
    case "missing":
      return t("loyalty.addPhone");
    case "unknown":
      return null;
  }
}

/** The basket's line about points. Renders nothing when there is no programme or no points. */
export function BasketPoints({
  subtotalPaise,
  discountPaise,
  phone,
  className,
}: {
  subtotalPaise: number;
  discountPaise: number;
  phone: PhoneState;
  className?: string;
}) {
  const { t } = useCopy();
  const programme = useLoyaltyProgramme();
  if (programme === null) return null;
  const points = pointsFor(programme, subtotalPaise, discountPaise);
  if (points <= 0) return null;
  const where = destinationSentence(t, phone);
  return (
    <PointsLine className={className}>
      <span className="font-medium text-foreground">{t("loyalty.earns", { count: points })}</span>
      {where === null ? null : <span className="text-muted-foreground">{where}</span>}
    </PointsLine>
  );
}

/** The confirmation's line about points, for the order this phone just placed. */
export function OrderPoints({
  subtotalPaise,
  discountPaise,
  phoneGiven,
  className,
}: {
  subtotalPaise: number;
  discountPaise: number;
  phoneGiven: boolean;
  className?: string;
}) {
  const { t } = useCopy();
  const programme = useLoyaltyProgramme();
  if (programme === null) return null;
  const points = pointsFor(programme, subtotalPaise, discountPaise);
  if (points <= 0) return null;
  return (
    <PointsLine className={className}>
      {phoneGiven ? (
        <>
          <span className="font-medium text-foreground">
            {t("loyalty.earns", { count: points })}
          </span>
          <span className="text-muted-foreground">{t("loyalty.toPhoneGiven")}</span>
        </>
      ) : (
        <span className="text-muted-foreground">{t("loyalty.noPhone")}</span>
      )}
    </PointsLine>
  );
}

function PointsLine({
  className,
  children,
}: {
  className: string | undefined;
  children: React.ReactNode;
}) {
  return (
    <p className={cn("flex items-start gap-2 text-sm", className)}>
      <HugeiconsIcon
        icon={Award01Icon}
        strokeWidth={2}
        className="mt-0.5 size-4 shrink-0 text-primary"
        aria-hidden="true"
      />
      <span className="flex flex-col gap-0.5">{children}</span>
    </p>
  );
}
