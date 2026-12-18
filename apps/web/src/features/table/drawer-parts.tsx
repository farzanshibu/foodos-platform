/**
 * SOT: guest-drawer-frame, quantity-stepper, choice-option
 * WHAT   The pieces every guest bottom sheet is built from: the frame (title, a scrolling
 *        body, a footer that stays under the thumb), one row of a choice, and the − n +
 *        stepper the sheets and the basket share.
 * WHY    The dish sheet, the combo sheet and the request sheet are the same shape, and the
 *        basket's quantity control is the same control as the sheets'. Written once, they
 *        cannot drift into three slightly different 44px targets.
 * HOW    The frame sits inside `DrawerContent`; the drawer owns opening, dragging and focus.
 *        Close is top right and an optional `leading` control (the dish's heart) top left.
 *        The footer carries the home-indicator inset, because that is where the confirm
 *        button lives. A choice row is a whole-row label, so the target is the row and not
 *        the 16px circle inside it. Close, Fewer, More and Remove are named in the diner's
 *        language; the stepper's group name is the caller's, already translated.
 * WHERE  apps/web/src/features/table/item-sheet.tsx, combo-sheet.tsx, request-cards.tsx,
 *        cart-page.tsx
 */
"use client";

import { Button } from "@foodos/ui/button";
import { ButtonGroup, ButtonGroupText } from "@foodos/ui/button-group";
import { DrawerClose, DrawerDescription, DrawerHeader, DrawerTitle } from "@foodos/ui/drawer";
import { Field, FieldContent, FieldDescription, FieldLabel, FieldTitle } from "@foodos/ui/field";
import { Separator } from "@foodos/ui/separator";
import { Add01Icon, Cancel01Icon, Delete02Icon, MinusSignIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";

import { useCopy } from "@/features/table/i18n/locale-provider";

/** Title, a body that scrolls on its own, and a footer pinned above the home indicator. */
export function DrawerFrame({
  title,
  description,
  leading,
  children,
  footer,
}: {
  title: string;
  description?: React.ReactNode;
  /** A 44px control opposite Close, such as the dish's heart. */
  leading?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  const { t } = useCopy();
  return (
    <div className="mx-auto flex min-h-0 w-full max-w-2xl flex-1 flex-col">
      <DrawerHeader className="relative px-14 pb-3">
        {leading === undefined ? null : <div className="absolute top-1 left-1">{leading}</div>}
        <DrawerTitle>{title}</DrawerTitle>
        {description === undefined ? null : <DrawerDescription>{description}</DrawerDescription>}
        <DrawerClose
          render={
            <Button
              variant="ghost"
              size="icon-touch"
              aria-label={t("common.close")}
              className="absolute top-1 right-1"
            />
          }
        >
          <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} />
        </DrawerClose>
      </DrawerHeader>
      <Separator />
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4">{children}</div>
      {footer === undefined ? null : (
        <>
          <Separator />
          <div className="flex shrink-0 flex-col gap-2 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
            {footer}
          </div>
        </>
      )}
    </div>
  );
}

/**
 * − n +, at 44px. With `onRemove`, the minus at the floor becomes a bin, so taking the last
 * one out is the same gesture as taking one out rather than a hunt for a separate button.
 */
export function QuantityStepper({
  value,
  min = 1,
  max,
  onChange,
  onRemove,
  label,
  disabled = false,
}: {
  value: number;
  min?: number;
  max: number;
  onChange: (next: number) => void;
  onRemove?: () => void;
  /** The group's spoken name; "Quantity" in the diner's language when omitted. */
  label?: string;
  disabled?: boolean;
}) {
  const { t } = useCopy();
  const atFloor = value <= min;
  const removes = atFloor && onRemove !== undefined;
  return (
    <ButtonGroup aria-label={label ?? t("stepper.quantity")}>
      <Button
        variant="outline"
        size="icon-touch"
        aria-label={removes ? t("stepper.remove") : t("stepper.fewer")}
        disabled={disabled || (atFloor && !removes)}
        onClick={() => {
          if (removes) onRemove();
          else onChange(value - 1);
        }}
      >
        <HugeiconsIcon icon={removes ? Delete02Icon : MinusSignIcon} strokeWidth={2} />
      </Button>
      <ButtonGroupText aria-live="polite" className="min-w-10 justify-center tabular-nums">
        {value}
      </ButtonGroupText>
      <Button
        variant="outline"
        size="icon-touch"
        aria-label={t("stepper.more")}
        disabled={disabled || value >= max}
        onClick={() => {
          onChange(value + 1);
        }}
      >
        <HugeiconsIcon icon={Add01Icon} strokeWidth={2} />
      </Button>
    </ButtonGroup>
  );
}

/**
 * One option in a group of choices, as a full-width row: the control, the name, and what it
 * adds to the price. `control` is the radio or checkbox, so the row does not decide which.
 */
export function ChoiceOption({
  control,
  title,
  hint,
  meta,
  disabled = false,
}: {
  control: React.ReactNode;
  title: React.ReactNode;
  hint?: React.ReactNode;
  meta?: React.ReactNode;
  disabled?: boolean;
}) {
  return (
    <FieldLabel>
      <Field orientation="horizontal" data-disabled={disabled ? "true" : undefined}>
        {control}
        <FieldContent>
          <FieldTitle>{title}</FieldTitle>
          {hint === undefined ? null : <FieldDescription>{hint}</FieldDescription>}
        </FieldContent>
        {meta === undefined ? null : (
          <span className="shrink-0 font-normal text-muted-foreground text-sm tabular-nums">
            {meta}
          </span>
        )}
      </Field>
    </FieldLabel>
  );
}
