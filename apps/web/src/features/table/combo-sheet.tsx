/**
 * SOT: combo-sheet, combo-picker, live-combo-price
 * WHAT   Picking a combo: one choice per group, within that group's rules, with the price
 *        updating as the choices change.
 * WHY    The price shown while picking is the SERVER'S price. Every change asks the catalogue
 *        to price that exact selection and renders what comes back - which is why a
 *        flat-rate combo does not move when a dearer main is chosen, and a percentage one
 *        does. Reimplementing that here would be two engines that eventually disagree.
 * HOW    Each group opens on its cheapest available options, so the sheet starts with a real
 *        price. A group left short is marked once somebody tries to add, and scrolled into
 *        view; the same rules are enforced again in the engine, because a rule only in a
 *        browser is not one.
 * HOW    The words are the diner's language. The percentage badge is rebuilt from the combo's
 *        own `flatPercentage` rather than shown as the catalogue's English hint text.
 * WHERE  services/catalog/src/pricing.ts, apps/web/src/features/table/menu-board.tsx
 */
"use client";

import type { InputOf, OutputOf } from "@foodos/contracts";
import { Badge } from "@foodos/ui/badge";
import { Button } from "@foodos/ui/button";
import { Checkbox } from "@foodos/ui/checkbox";
import { FieldDescription, FieldError, FieldGroup, FieldLegend, FieldSet } from "@foodos/ui/field";
import { RadioGroup, RadioGroupItem } from "@foodos/ui/radio-group";
import { Spinner } from "@foodos/ui/spinner";
import { DiscountTag01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { ChoiceOption, DrawerFrame, QuantityStepper } from "@/features/table/drawer-parts";
import { guestToast } from "@/features/table/guest-toast";
import { useCopy } from "@/features/table/i18n/locale-provider";
import type { Translate } from "@/features/table/i18n/translate";
import { useTableCart } from "@/features/table/table-cart-provider";
import { useTRPC } from "@/trpc/react";

type Combo = OutputOf<"combo", "read">["items"][number];
type Group = Combo["groups"][number];
type Selection = Extract<
  InputOf<"quote", "read">["lines"][number],
  { kind: "combo" }
>["selections"][number];

/** The contract's ceiling on one combo line. */
const MAX_QUANTITY = 20;

function isShort(group: Group, held: number): boolean {
  if (held < group.minSelections) return true;
  return group.maxSelections !== null && held > group.maxSelections;
}

/** "Pick 2", "Pick 1 or more", "Pick 1 to 3" - or the sentence that asks for it. */
function ruleOf(t: Translate, group: Group, asError: boolean): string {
  const min = group.minSelections;
  const max = group.maxSelections;
  if (max === min) return t(asError ? "combo.exactError" : "combo.exact", { count: min });
  return max === null
    ? t(asError ? "combo.orMoreError" : "combo.orMore", { min })
    : t(asError ? "combo.rangeError" : "combo.range", { min, max });
}

export function ComboSheet({
  combo,
  branchId,
  onAdded,
}: {
  combo: Combo;
  branchId: string;
  onAdded: () => void;
}) {
  const trpc = useTRPC();
  const router = useRouter();
  const { t, money, percent } = useCopy();
  const { add } = useTableCart();
  const [quantity, setQuantity] = useState(1);
  const [attempted, setAttempted] = useState(false);

  const [picked, setPicked] = useState<Record<string, string[]>>(() =>
    Object.fromEntries(
      combo.groups.map((group) => [
        group.id,
        group.items
          .filter((item) => item.isAvailable)
          .sort((left, right) => left.unitPricePaise - right.unitPricePaise)
          .slice(0, group.minSelections)
          .map((item) => item.itemId),
      ]),
    ),
  );

  const selections: Selection[] = combo.groups.flatMap((group) =>
    (picked[group.id] ?? []).map((itemId) => ({ groupId: group.id, itemId, quantity: 1 })),
  );

  const unmet = combo.groups.find((group) => isShort(group, (picked[group.id] ?? []).length));

  /**
   * The live price. Only asked once the selection is valid, because an invalid one is
   * something the engine correctly refuses and a refusal is not a price to render. The last
   * answer stays on screen while the next is asked, so the figure changes rather than blinks.
   */
  const quote = useQuery(
    trpc.quote.price.queryOptions(
      {
        branchId,
        lines: [{ kind: "combo", comboId: combo.id, quantity: 1, selections }],
        orderType: "dine_in",
      },
      {
        enabled: unmet === undefined && selections.length > 0,
        placeholderData: (previous) => previous,
      },
    ),
  );

  const line = quote.data?.lines[0];
  const priced = unmet === undefined && line?.kind === "combo" ? line : null;

  const toggle = (group: Group, itemId: string) => {
    setPicked((current) => {
      const held = current[group.id] ?? [];
      if (held.includes(itemId)) {
        return { ...current, [group.id]: held.filter((id) => id !== itemId) };
      }
      if (group.maxSelections === 1) return { ...current, [group.id]: [itemId] };
      if (group.maxSelections !== null && held.length >= group.maxSelections) {
        /** At the cap, the newest choice replaces the oldest rather than being ignored. */
        return { ...current, [group.id]: [...held.slice(1), itemId] };
      }
      return { ...current, [group.id]: [...held, itemId] };
    });
  };

  const submit = () => {
    if (unmet !== undefined) {
      setAttempted(true);
      document
        .getElementById(`combo-group-${unmet.id}`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    add({ kind: "combo", comboId: combo.id, quantity, selections });
    guestToast.success(
      quantity === 1
        ? t("menu.added", { name: combo.name })
        : t("menu.addedMany", { count: quantity, name: combo.name }),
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

  return (
    <DrawerFrame
      title={combo.name}
      description={
        priced === null ? (
          t("common.fromPrice", { price: money(combo.hint.displayPricePaise) })
        ) : (
          <span className="inline-flex flex-wrap items-baseline justify-center gap-x-2">
            <span className="font-medium text-foreground tabular-nums">
              {money(priced.unitPricePaise)}
            </span>
            {priced.savingsPaise > 0 ? (
              <>
                <s className="tabular-nums">{money(priced.referencePricePaise)}</s>
                <span className="text-success">
                  {t("combo.youSave", { amount: money(priced.savingsPaise) })}
                </span>
              </>
            ) : null}
          </span>
        )
      }
      footer={
        <div className="flex items-center gap-3">
          <QuantityStepper value={quantity} max={MAX_QUANTITY} onChange={setQuantity} />
          <Button size="touch" className="min-w-0 flex-1" onClick={submit}>
            {priced === null && quote.isFetching ? <Spinner data-icon="inline-start" /> : null}
            <span className="truncate leading-normal">
              {priced === null
                ? t("common.add")
                : t("common.addWithPrice", { price: money(priced.unitPricePaise * quantity) })}
            </span>
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-6">
        {combo.description === null ? null : (
          <p className="text-muted-foreground text-sm leading-relaxed">{combo.description}</p>
        )}

        {combo.pricingMode === "flat_percentage" &&
        combo.hint.badge !== null &&
        combo.flatPercentage !== null ? (
          <Badge variant="success" className="self-start">
            <HugeiconsIcon icon={DiscountTag01Icon} strokeWidth={2} data-icon="inline-start" />
            {t("combo.percentOnEverything", { percent: percent(combo.flatPercentage) })}
          </Badge>
        ) : null}

        <FieldGroup>
          {combo.groups.map((group) => (
            <ComboGroup
              key={group.id}
              group={group}
              held={picked[group.id] ?? []}
              showError={attempted}
              onToggle={(itemId) => {
                toggle(group, itemId);
              }}
            />
          ))}
        </FieldGroup>
      </div>
    </DrawerFrame>
  );
}

function ComboGroup({
  group,
  held,
  showError,
  onToggle,
}: {
  group: Group;
  held: readonly string[];
  showError: boolean;
  onToggle: (itemId: string) => void;
}) {
  const { t, money } = useCopy();
  const short = isShort(group, held.length);
  const invalid = showError && short;
  const legendId = `combo-group-${group.id}-legend`;
  const single = group.maxSelections === 1;

  return (
    <FieldSet id={`combo-group-${group.id}`} className="scroll-mt-4">
      <FieldLegend variant="label" id={legendId} className="flex w-full items-center gap-2">
        {group.name}
        {short ? (
          <Badge variant={invalid ? "destructive" : "outline"}>
            {t("combo.progress", { held: held.length, min: group.minSelections })}
          </Badge>
        ) : (
          <Badge variant="success">
            <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} data-icon="inline-start" />
            {t("common.done")}
          </Badge>
        )}
      </FieldLegend>
      <FieldDescription>{ruleOf(t, group, false)}</FieldDescription>

      {single ? (
        <RadioGroup
          aria-labelledby={legendId}
          aria-invalid={invalid || undefined}
          value={held[0] ?? null}
          onValueChange={(value) => {
            if (value !== null) onToggle(value);
          }}
        >
          {group.items.map((option) => (
            <ChoiceOption
              key={`${option.itemId}:${option.variantId ?? ""}`}
              disabled={!option.isAvailable}
              control={<RadioGroupItem value={option.itemId} disabled={!option.isAvailable} />}
              title={option.name}
              hint={
                option.isAvailable ? (option.variantName ?? undefined) : t("common.notAvailableNow")
              }
              meta={money(option.unitPricePaise)}
            />
          ))}
        </RadioGroup>
      ) : (
        <div data-slot="checkbox-group" className="flex flex-col gap-3">
          {group.items.map((option) => {
            const checked = held.includes(option.itemId);
            return (
              <ChoiceOption
                key={`${option.itemId}:${option.variantId ?? ""}`}
                disabled={!option.isAvailable}
                control={
                  <Checkbox
                    checked={checked}
                    disabled={!option.isAvailable}
                    aria-invalid={invalid || undefined}
                    onCheckedChange={() => {
                      onToggle(option.itemId);
                    }}
                  />
                }
                title={option.name}
                hint={
                  option.isAvailable
                    ? (option.variantName ?? undefined)
                    : t("common.notAvailableNow")
                }
                meta={money(option.unitPricePaise)}
              />
            );
          })}
        </div>
      )}

      {invalid ? <FieldError>{ruleOf(t, group, true)}</FieldError> : null}
    </FieldSet>
  );
}
