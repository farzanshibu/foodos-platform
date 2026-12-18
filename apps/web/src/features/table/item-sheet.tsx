/**
 * SOT: item-sheet, dish-picker, modifier-picker
 * WHAT   Picking a dish: its size, its add-ons, how many, and a note for the kitchen - or,
 *        when this code cannot order, just reading about it.
 * WHY    The min/max rules on a modifier group are enforced here so the sheet explains itself
 *        before anything is sent - but they are enforced again in the catalogue when the
 *        cart is priced, because a rule only in a browser is not a rule.
 * HOW    Rendered inside the menu's one `Drawer`, keyed by dish so every open starts fresh.
 *        A group that must be answered says so in its legend; pressing Add with one still
 *        open marks that group and scrolls it into view instead of refusing silently. The
 *        figure on the button is the menu's price plus the add-ons' listed deltas, times the
 *        quantity - a preview of numbers the server sent, re-priced by the server in the
 *        basket. The heart in the corner is the same save as the one on the menu row.
 * HOW    Every word is the catalogue's, in the diner's language; the rule under a group and
 *        its error are separate whole sentences, never a rule with "to continue." glued on.
 *        Dish, size and add-on names are the restaurant's and stay as typed.
 * WHERE  services/catalog/src/quote.handlers.ts, apps/web/src/features/table/menu-board.tsx,
 *        favourites.tsx
 */
"use client";

import type { OutputOf } from "@foodos/contracts";
import { Badge } from "@foodos/ui/badge";
import { Button } from "@foodos/ui/button";
import { Checkbox } from "@foodos/ui/checkbox";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@foodos/ui/field";
import { Input } from "@foodos/ui/input";
import { RadioGroup, RadioGroupItem } from "@foodos/ui/radio-group";
import { Clock01Icon, FireIcon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { ChoiceOption, DrawerFrame, QuantityStepper } from "@/features/table/drawer-parts";
import { FavouriteToggle } from "@/features/table/favourites";
import { guestToast } from "@/features/table/guest-toast";
import { useCopy } from "@/features/table/i18n/locale-provider";
import type { PlainKey, Translate } from "@/features/table/i18n/translate";
import { dietBadge } from "@/features/table/menu-filters";
import { isUnmet } from "@/features/table/modifier-rules";
import { useTableCart } from "@/features/table/table-cart-provider";

type Item = OutputOf<"menuItem", "read">["items"][number];
type Modifier = Item["modifiers"][number];

/** The contract's ceiling on one line. */
const MAX_QUANTITY = 50;

/** How hot, as a catalogue key; level 0 (or none) says nothing. */
export function spiceKey(level: number | null): PlainKey | null {
  switch (level) {
    case 1:
      return "spice.mild";
    case 2:
      return "spice.spicy";
    case 3:
      return "spice.verySpicy";
    default:
      return null;
  }
}

/**
 * "Choose 1", "Choose up to 3", "Choose 2 to 4" - the group's rule in a person's words, or
 * the same rule as the sentence that asks for it ("Choose 1 to continue.").
 */
function ruleOf(t: Translate, modifier: Modifier, asError: boolean): string {
  const min = modifier.isRequired ? Math.max(1, modifier.minSelections) : modifier.minSelections;
  const max = modifier.maxSelections;
  if (max !== null && min === max) {
    return t(asError ? "modifier.exactError" : "modifier.exact", { count: min });
  }
  if (min === 0) {
    // Nothing required and no cap can never be unmet, so "any" has no error sentence.
    if (max === null) return t("modifier.any");
    return t(asError ? "modifier.upToError" : "modifier.upTo", { max });
  }
  return max === null
    ? t(asError ? "modifier.atLeastError" : "modifier.atLeast", { min })
    : t(asError ? "modifier.rangeError" : "modifier.range", { min, max });
}

export function ItemSheet({
  item,
  orderingEnabled,
  onAdded,
}: {
  item: Item;
  orderingEnabled: boolean;
  onAdded: () => void;
}) {
  const { add } = useTableCart();
  const { t, money } = useCopy();
  const router = useRouter();
  const [variantId, setVariantId] = useState<string | undefined>(
    item.variants.find((variant) => variant.isDefault)?.id ?? item.variants[0]?.id,
  );
  const [chosen, setChosen] = useState<Record<string, string[]>>(() =>
    Object.fromEntries(
      item.modifiers.map((modifier) => [
        modifier.id,
        modifier.options.filter((option) => option.isDefault).map((option) => option.id),
      ]),
    ),
  );
  const [quantity, setQuantity] = useState(1);
  const [notes, setNotes] = useState("");
  /** Errors show once somebody has tried to add, not while they are still reading. */
  const [attempted, setAttempted] = useState(false);

  const pick = (modifier: Modifier, optionId: string, on: boolean) => {
    setChosen((current) => {
      const held = current[modifier.id] ?? [];
      if (!on) return { ...current, [modifier.id]: held.filter((id) => id !== optionId) };
      // One allowed: the new choice replaces the old rather than being refused.
      if (modifier.maxSelections === 1) return { ...current, [modifier.id]: [optionId] };
      return { ...current, [modifier.id]: [...held, optionId] };
    });
  };

  const unmet = item.modifiers.find((modifier) =>
    isUnmet(modifier, (chosen[modifier.id] ?? []).length),
  );

  const base =
    item.variants.find((variant) => variant.id === variantId)?.pricePaise ??
    item.discountPricePaise ??
    item.pricePaise;
  const extras = item.modifiers.reduce(
    (sum, modifier) =>
      sum +
      modifier.options
        .filter((option) => (chosen[modifier.id] ?? []).includes(option.id))
        .reduce((total, option) => total + option.priceDeltaPaise, 0),
    0,
  );

  const submit = () => {
    if (unmet !== undefined) {
      setAttempted(true);
      document
        .getElementById(`modifier-${unmet.id}`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    add({
      kind: "item",
      itemId: item.id,
      ...(variantId === undefined ? {} : { variantId }),
      quantity,
      modifiers: Object.entries(chosen)
        .filter(([, optionIds]) => optionIds.length > 0)
        .map(([modifierId, optionIds]) => ({ modifierId, optionIds })),
      ...(notes.trim() === "" ? {} : { notes: notes.trim() }),
    });
    guestToast.success(
      quantity === 1
        ? t("menu.added", { name: item.name })
        : t("menu.addedMany", { count: quantity, name: item.name }),
      {
        action: {
          label: t("common.viewBasket"),
          onAction: () => {
            router.push("/t/cart");
          },
        },
      },
    );
    onAdded();
  };

  const meta = [
    money(base),
    item.calories === null ? null : t("dish.kcal", { count: item.calories }),
  ]
    .filter((part): part is string => part !== null)
    .join(" · ");

  return (
    <DrawerFrame
      title={item.name}
      description={meta}
      leading={<FavouriteToggle dish={item} />}
      footer={
        orderingEnabled ? (
          <div className="flex items-center gap-3">
            <QuantityStepper value={quantity} max={MAX_QUANTITY} onChange={setQuantity} />
            <Button size="touch" className="min-w-0 flex-1" onClick={submit}>
              <span className="truncate leading-normal">
                {t("common.addWithPrice", { price: money((base + extras) * quantity) })}
              </span>
            </Button>
          </div>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-6">
        <ItemDetails item={item} />

        {orderingEnabled ? (
          <FieldGroup>
            {item.variants.length > 1 ? (
              <FieldSet>
                <FieldLegend variant="label">{t("dish.size")}</FieldLegend>
                <RadioGroup
                  aria-label={t("dish.size")}
                  value={variantId ?? null}
                  onValueChange={(value) => {
                    if (value !== null) setVariantId(value);
                  }}
                >
                  {item.variants.map((variant) => (
                    <ChoiceOption
                      key={variant.id}
                      control={<RadioGroupItem value={variant.id} />}
                      title={variant.name}
                      meta={money(variant.pricePaise)}
                    />
                  ))}
                </RadioGroup>
              </FieldSet>
            ) : null}

            {item.modifiers.map((modifier) => (
              <ModifierGroup
                key={modifier.id}
                modifier={modifier}
                held={chosen[modifier.id] ?? []}
                showError={attempted}
                onPick={(optionId, on) => {
                  pick(modifier, optionId, on);
                }}
              />
            ))}

            <Field>
              <FieldLabel htmlFor={`notes-${item.id}`}>{t("dish.noteLabel")}</FieldLabel>
              <Input
                id={`notes-${item.id}`}
                value={notes}
                maxLength={200}
                autoComplete="off"
                enterKeyHint="done"
                placeholder={t("dish.notePlaceholder")}
                className="h-11"
                onChange={(event) => {
                  setNotes(event.target.value);
                }}
              />
            </Field>
          </FieldGroup>
        ) : null}
      </div>
    </DrawerFrame>
  );
}

/** Photo, description and the facts somebody with an allergy needs before they choose. */
function ItemDetails({ item }: { item: Item }) {
  const { t, minutes } = useCopy();
  const spiceWord = spiceKey(item.spiceLevel);
  const spice = spiceWord === null ? "" : t(spiceWord);
  return (
    <div className="flex flex-col gap-3">
      {item.imageUrl === null ? null : (
        // biome-ignore lint/performance/noImgElement: menu photos are remote, with no remote pattern configured for next/image
        <img
          src={item.imageUrl}
          alt=""
          width={640}
          height={360}
          loading="lazy"
          decoding="async"
          className="aspect-video w-full rounded-2xl bg-muted object-cover"
        />
      )}
      {item.description === null ? null : (
        <p className="text-muted-foreground text-sm leading-relaxed">{item.description}</p>
      )}
      {spice === "" && item.dietaryLabels.length === 0 && item.prepTimeMinutes === null ? null : (
        <div className="flex flex-wrap gap-1.5">
          {spice === "" ? null : (
            <Badge variant="warning">
              <HugeiconsIcon icon={FireIcon} strokeWidth={2} data-icon="inline-start" />
              {spice}
            </Badge>
          )}
          {item.dietaryLabels.map((label) => (
            <Badge key={label} variant="outline">
              {t(dietBadge(label))}
            </Badge>
          ))}
          {item.prepTimeMinutes === null ? null : (
            <Badge variant="secondary">
              <HugeiconsIcon icon={Clock01Icon} strokeWidth={2} data-icon="inline-start" />
              {t("dish.prepAbout", { time: minutes(item.prepTimeMinutes) })}
            </Badge>
          )}
        </div>
      )}
      {item.allergens.length === 0 ? null : (
        <p className="text-muted-foreground text-xs">
          <span className="font-medium text-foreground">{t("common.contains")}</span>{" "}
          {item.allergens.join(", ")}
        </p>
      )}
    </div>
  );
}

/**
 * One modifier group. A single required choice is a radio group, because it always has an
 * answer; everything else is checkboxes, so an optional single choice can be cleared again.
 * At the cap, the rest of the options wait rather than one being swapped out unseen.
 */
function ModifierGroup({
  modifier,
  held,
  showError,
  onPick,
}: {
  modifier: Modifier;
  held: readonly string[];
  showError: boolean;
  onPick: (optionId: string, on: boolean) => void;
}) {
  const { t, money } = useCopy();
  const unmet = isUnmet(modifier, held.length);
  const invalid = showError && unmet;
  const radio = modifier.isRequired && modifier.maxSelections === 1;
  const full =
    modifier.maxSelections !== null &&
    modifier.maxSelections > 1 &&
    held.length >= modifier.maxSelections;
  const legendId = `modifier-${modifier.id}-legend`;

  const delta = (paise: number) => (paise === 0 ? undefined : `+${money(paise)}`);

  return (
    <FieldSet id={`modifier-${modifier.id}`} className="scroll-mt-4">
      <FieldLegend variant="label" id={legendId} className="flex w-full items-center gap-2">
        {modifier.name}
        {modifier.isRequired ? (
          unmet ? (
            <Badge variant={invalid ? "destructive" : "outline"}>{t("common.required")}</Badge>
          ) : (
            <Badge variant="success">
              <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} data-icon="inline-start" />
              {t("common.done")}
            </Badge>
          )
        ) : null}
      </FieldLegend>
      <FieldDescription>{ruleOf(t, modifier, false)}</FieldDescription>

      {radio ? (
        <RadioGroup
          aria-labelledby={legendId}
          aria-invalid={invalid || undefined}
          value={held[0] ?? null}
          onValueChange={(value) => {
            if (value !== null) onPick(value, true);
          }}
        >
          {modifier.options.map((option) => (
            <ChoiceOption
              key={option.id}
              disabled={!option.isAvailable}
              control={<RadioGroupItem value={option.id} disabled={!option.isAvailable} />}
              title={option.name}
              hint={option.isAvailable ? undefined : t("common.notAvailableNow")}
              meta={delta(option.priceDeltaPaise)}
            />
          ))}
        </RadioGroup>
      ) : (
        <div data-slot="checkbox-group" className="flex flex-col gap-3">
          {modifier.options.map((option) => {
            const checked = held.includes(option.id);
            const blocked = !option.isAvailable || (full && !checked);
            return (
              <ChoiceOption
                key={option.id}
                disabled={blocked}
                control={
                  <Checkbox
                    checked={checked}
                    disabled={blocked}
                    aria-invalid={invalid || undefined}
                    onCheckedChange={(next) => {
                      onPick(option.id, next === true);
                    }}
                  />
                }
                title={option.name}
                hint={option.isAvailable ? undefined : t("common.notAvailableNow")}
                meta={delta(option.priceDeltaPaise)}
              />
            );
          })}
        </div>
      )}

      {invalid ? <FieldError>{ruleOf(t, modifier, true)}</FieldError> : null}
    </FieldSet>
  );
}
