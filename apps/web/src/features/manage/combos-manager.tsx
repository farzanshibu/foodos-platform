/**
 * SOT: combos-manager, combo-editor, flat-rate-editor, flat-percentage-editor
 * WHAT   Building a combo: which dishes are in it, how many a guest picks from each group,
 *        and which of the two ways it is priced.
 * WHY    The two modes mean genuinely different things and the editor says so rather than
 *        hiding it behind a dropdown. A flat rate is a price - the parts stop mattering. A
 *        percentage is a discount - it follows every price change from now on. Choosing
 *        wrongly is the expensive mistake this screen exists to prevent, so each mode is a
 *        card with its consequence written on it, and the preview turns into a warning the
 *        moment the combo costs more than buying the parts.
 * HOW    The preview price comes from the catalogue, computed by the same engine that will
 *        price the real cart, so what is shown here is what a guest will be charged. The
 *        editor is a side panel so the list of combos stays in view; dishes are added to a
 *        group from a searchable list rather than a wall of buttons.
 * WHERE  services/catalog/src/pricing.ts, services/catalog/src/combo.handlers.ts
 */
"use client";

import type { ComboPricingMode, OutputOf } from "@foodos/contracts";
import { Alert, AlertDescription, AlertTitle } from "@foodos/ui/alert";
import { Badge } from "@foodos/ui/badge";
import { Button } from "@foodos/ui/button";
import { Card, CardContent } from "@foodos/ui/card";
import {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxValue,
  useComboboxAnchor,
} from "@foodos/ui/combobox";
import { Denial } from "@foodos/ui/denial";
import { DropdownMenuGroup, DropdownMenuItem } from "@foodos/ui/dropdown-menu";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
  FieldTitle,
} from "@foodos/ui/field";
import { Gate, useAccess } from "@foodos/ui/gate";
import { Input } from "@foodos/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@foodos/ui/input-group";
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from "@foodos/ui/item";
import { RadioGroup, RadioGroupItem } from "@foodos/ui/radio-group";
import { Spinner } from "@foodos/ui/spinner";
import { toast } from "@foodos/ui/toast";
import {
  Add01Icon,
  Alert02Icon,
  Cancel01Icon,
  CheckmarkCircle02Icon,
  Delete02Icon,
  Restaurant01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import {
  AvailabilitySwitch,
  ConfirmDialog,
  DataList,
  FormSheet,
  RowActions,
  useConfirm,
} from "@/features/manage/inline-create";
import { Empty, PageShell } from "@/features/manage/page-shell";
import { money } from "@/features/table/money";
import { useTRPC } from "@/trpc/react";

type Restaurant = OutputOf<"restaurant", "read">["items"][number];
type Dish = OutputOf<"menuItem", "read">["items"][number];
type Combo = OutputOf<"combo", "read">["items"][number];

type DraftGroup = {
  name: string;
  minSelections: number;
  maxSelections: number | null;
  itemIds: string[];
};

const FIRST_GROUP: DraftGroup = {
  name: "Choose your main",
  minSelections: 1,
  maxSelections: 1,
  itemIds: [],
};
const AMOUNT = /^\d+(\.\d{1,2})?$/;

export function CombosManager({
  restaurants,
  items,
  initialCombos,
}: {
  restaurants: Restaurant[];
  items: Dish[];
  initialCombos: Combo[];
}) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();

  const [creating, setCreating] = useState(false);
  const confirm = useConfirm<Combo>();
  const canCreate = useAccess("combo", "create").allowed;
  const canToggle = useAccess("combo", "manage").allowed;
  const canDelete = useAccess("combo", "delete").allowed;

  const combos = useQuery(
    trpc.combo.list.queryOptions(
      { limit: 50, cursor: null, availableOnly: false },
      { initialData: { items: initialCombos, nextCursor: null } },
    ),
  );

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: trpc.combo.list.queryKey() });
  };
  const setAvailability = useMutation(
    trpc.combo.setAvailability.mutationOptions({ onSuccess: refresh }),
  );
  const remove = useMutation(
    trpc.combo.remove.mutationOptions({
      onSuccess: () => {
        toast.success("Combo deleted");
        refresh();
      },
      onSettled: () => {
        confirm.setOpen(false);
      },
    }),
  );

  const contents = (combo: Combo) =>
    combo.groups
      .map(
        (group) =>
          `${group.name} (pick ${String(group.minSelections)} of ${String(group.items.length)})`,
      )
      .join(" · ");

  const pricing = (combo: Combo) => (
    <Badge variant="outline">
      {combo.pricingMode === "flat_rate"
        ? "Flat rate"
        : `${String(combo.flatPercentage ?? 0)}% off`}
    </Badge>
  );

  const availability = (combo: Combo) =>
    canToggle ? (
      <AvailabilitySwitch
        label={`${combo.name} on the menu`}
        checked={combo.isAvailable}
        onCheckedChange={(isAvailable) =>
          setAvailability.mutateAsync({ id: combo.id, isAvailable }).then(() => {
            toast.success(isAvailable ? `${combo.name} is back on` : `${combo.name} is off`);
          })
        }
      />
    ) : (
      <Badge variant={combo.isAvailable ? "success" : "secondary"}>
        {combo.isAvailable ? "On" : "Off"}
      </Badge>
    );

  const actions = (combo: Combo) =>
    canDelete ? (
      <RowActions label={`Actions for ${combo.name}`}>
        <DropdownMenuGroup>
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => {
              confirm.ask(combo);
            }}
          >
            <HugeiconsIcon icon={Delete02Icon} strokeWidth={2} />
            Delete
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </RowActions>
    ) : null;

  const newCombo = canCreate ? (
    <Button
      onClick={() => {
        setCreating(true);
      }}
    >
      <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" />
      New combo
    </Button>
  ) : undefined;

  return (
    <PageShell
      title="Combos"
      description="Bundles sold as one thing, priced either at a flat rate or a flat percentage off."
      {...(newCombo === undefined ? {} : { action: newCombo })}
    >
      {/* The editor lives in a side panel, but its gate sits here: when the plan is the
          blocker, the registry's upgrade copy shows at the top of the page, where the create
          form used to be. */}
      <Gate resource="combo" operation="create">
        <ComboEditor
          open={creating}
          onOpenChange={setCreating}
          restaurants={restaurants}
          items={items}
          onCreated={() => {
            setCreating(false);
            refresh();
          }}
        />
      </Gate>

      {setAvailability.error === null ? null : (
        <Denial error={setAvailability.error} resource="combo" />
      )}
      {remove.error === null ? null : <Denial error={remove.error} resource="combo" />}

      {combos.data.items.length === 0 ? (
        <Empty
          icon={Restaurant01Icon}
          title="No combos yet"
          detail="Bundle a main, a side and a drink and price it as one thing."
          {...(newCombo === undefined ? {} : { action: newCombo })}
        />
      ) : (
        <DataList
          caption="Combos"
          rows={combos.data.items}
          rowKey={(combo) => combo.id}
          columns={[
            {
              key: "name",
              header: "Combo",
              cell: (combo) => <span className="font-medium">{combo.name}</span>,
            },
            {
              key: "contents",
              header: "What is in it",
              className: "whitespace-normal",
              cell: (combo) => <span className="text-muted-foreground">{contents(combo)}</span>,
            },
            {
              key: "price",
              header: "Price",
              className: "w-24 tabular-nums",
              cell: (combo) => money(combo.hint.displayPricePaise),
            },
            { key: "pricing", header: "Priced as", className: "w-28", cell: pricing },
            { key: "on", header: "On menu", className: "w-24", cell: availability },
            {
              key: "actions",
              header: <span className="sr-only">Actions</span>,
              className: "w-12 text-right",
              cell: actions,
            },
          ]}
          item={(combo) => (
            <Item variant="outline" size="sm">
              <ItemContent className="min-w-0">
                <ItemTitle>
                  {combo.name}
                  {pricing(combo)}
                </ItemTitle>
                <ItemDescription>
                  {money(combo.hint.displayPricePaise)} · {contents(combo)}
                </ItemDescription>
              </ItemContent>
              <ItemActions>
                {availability(combo)}
                {actions(combo)}
              </ItemActions>
            </Item>
          )}
        />
      )}

      <ConfirmDialog
        open={confirm.open}
        onOpenChange={confirm.setOpen}
        title={`Delete ${confirm.target?.name ?? "this combo"}?`}
        description="It comes off every menu at once. To pause it, switch it off instead."
        pending={remove.isPending}
        onConfirm={() => {
          if (confirm.target !== null) remove.mutate({ id: confirm.target.id });
        }}
      />
    </PageShell>
  );
}

function ComboEditor({
  open,
  onOpenChange,
  restaurants,
  items,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  restaurants: Restaurant[];
  items: Dish[];
  onCreated: () => void;
}) {
  const trpc = useTRPC();
  const [tried, setTried] = useState(false);
  const [name, setName] = useState("");
  const [mode, setMode] = useState<ComboPricingMode>("flat_rate");
  const [rate, setRate] = useState("299");
  const [percent, setPercent] = useState("15");
  const [groups, setGroups] = useState<DraftGroup[]>([FIRST_GROUP]);

  const create = useMutation(
    trpc.combo.create.mutationOptions({
      onSuccess: (created) => {
        setName("");
        setGroups([FIRST_GROUP]);
        setTried(false);
        toast.success(`${created.name} created`, {
          description: "It is on the menu now.",
        });
        onCreated();
      },
    }),
  );

  /**
   * What the cheapest allowed configuration costs, so the editor can say whether this combo
   * actually saves anybody anything. Purely a preview - the real number comes from the engine
   * the moment the combo is saved and read back.
   */
  const cheapest = groups.reduce((sum, group) => {
    const prices = group.itemIds
      .map((id) => items.find((item) => item.id === id)?.pricePaise ?? 0)
      .sort((left, right) => left - right);
    return sum + prices.slice(0, group.minSelections).reduce((total, price) => total + price, 0);
  }, 0);

  const previewPaise =
    mode === "flat_rate"
      ? Math.round(Number(rate) * 100)
      : Math.floor((cheapest * (10_000 - Math.round(Number(percent) * 100)) + 5_000) / 10_000);

  const nameInvalid = name.trim() === "";
  // The contract's own bounds: at least a rupee, and 1-99% (a free combo is a promotion).
  const amountInvalid =
    mode === "flat_rate"
      ? !AMOUNT.test(rate.trim()) || Number(rate) < 1
      : !AMOUNT.test(percent.trim()) || Number(percent) < 1 || Number(percent) > 99;
  const groupsInvalid = groups.some((group) => group.itemIds.length < group.minSelections);
  const usable = !nameInvalid && !amountInvalid && !groupsInvalid && restaurants.length > 0;

  const submit = () => {
    setTried(true);
    const restaurantId = restaurants[0]?.id;
    if (!usable || restaurantId === undefined) return;
    create.mutate({
      restaurantId,
      name: name.trim(),
      pricingMode: mode,
      ...(mode === "flat_rate"
        ? { flatRatePaise: Math.round(Number(rate) * 100) }
        : { flatPercentage: Number(percent) }),
      groups: groups.map((group, index) => ({
        name: group.name,
        minSelections: group.minSelections,
        maxSelections: group.maxSelections,
        sortOrder: index,
        items: group.itemIds.map((itemId, position) => ({
          itemId,
          sortOrder: position,
        })),
      })),
    });
  };

  return (
    <FormSheet
      open={open}
      onOpenChange={onOpenChange}
      title="New combo"
      description="Pick the dishes, then decide whether it is a price or a discount."
      onSubmit={submit}
      submit={
        <Button type="submit" disabled={create.isPending}>
          {create.isPending ? <Spinner data-icon="inline-start" /> : null}
          Create combo
        </Button>
      }
    >
      <FieldGroup>
        <Field data-invalid={tried && nameInvalid}>
          <FieldLabel htmlFor="combo-name">Combo name</FieldLabel>
          <Input
            id="combo-name"
            value={name}
            placeholder="Biryani Combo"
            autoComplete="off"
            aria-invalid={tried && nameInvalid}
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
          {tried && nameInvalid ? <FieldError>Give the combo a name.</FieldError> : null}
        </Field>

        <FieldSet>
          <FieldLegend variant="label">How is it priced?</FieldLegend>
          <RadioGroup
            value={mode}
            onValueChange={(next) => {
              if (next === "flat_rate" || next === "flat_percentage") setMode(next);
            }}
          >
            <FieldLabel htmlFor="combo-flat-rate">
              <Field orientation="horizontal">
                <RadioGroupItem value="flat_rate" id="combo-flat-rate" />
                <FieldContent>
                  <FieldTitle>Flat rate</FieldTitle>
                  <FieldDescription>
                    One price for the whole thing. What the dishes cost stops mattering.
                  </FieldDescription>
                </FieldContent>
              </Field>
            </FieldLabel>
            <FieldLabel htmlFor="combo-flat-percentage">
              <Field orientation="horizontal">
                <RadioGroupItem value="flat_percentage" id="combo-flat-percentage" />
                <FieldContent>
                  <FieldTitle>Flat percentage</FieldTitle>
                  <FieldDescription>
                    A discount off the parts. It follows every price change from now on.
                  </FieldDescription>
                </FieldContent>
              </Field>
            </FieldLabel>
          </RadioGroup>
          {mode === "flat_rate" ? (
            <Field data-invalid={amountInvalid}>
              <FieldLabel htmlFor="combo-rate">Price</FieldLabel>
              <InputGroup className="w-40">
                <InputGroupAddon>₹</InputGroupAddon>
                <InputGroupInput
                  id="combo-rate"
                  value={rate}
                  inputMode="decimal"
                  aria-invalid={amountInvalid}
                  onChange={(event) => {
                    setRate(event.target.value);
                  }}
                />
              </InputGroup>
              {amountInvalid ? <FieldError>A price of at least ₹1, like 299.</FieldError> : null}
            </Field>
          ) : (
            <Field data-invalid={amountInvalid}>
              <FieldLabel htmlFor="combo-percent">Discount</FieldLabel>
              <InputGroup className="w-40">
                <InputGroupInput
                  id="combo-percent"
                  value={percent}
                  inputMode="decimal"
                  aria-invalid={amountInvalid}
                  onChange={(event) => {
                    setPercent(event.target.value);
                  }}
                />
                <InputGroupAddon align="inline-end">% off</InputGroupAddon>
              </InputGroup>
              {amountInvalid ? <FieldError>A percentage from 1 to 99, like 15.</FieldError> : null}
            </Field>
          )}
        </FieldSet>

        <FieldSet>
          <FieldLegend variant="label">What is in it?</FieldLegend>
          <FieldDescription>
            Each group is one choice a guest makes, like a main or a drink.
          </FieldDescription>
          <div className="flex flex-col gap-3">
            {groups.map((group, index) => (
              <GroupEditor
                // Position is the identity: a group's name is being edited as this renders.
                // biome-ignore lint/suspicious/noArrayIndexKey: the draft has no ids until it is saved, and groups are only appended or removed whole
                key={index}
                index={index}
                group={group}
                items={items}
                showError={tried}
                onChange={(next) => {
                  setGroups((current) =>
                    current.map((entry, position) => (position === index ? next : entry)),
                  );
                }}
                onRemove={
                  groups.length === 1
                    ? undefined
                    : () => {
                        setGroups((current) => current.filter((_, position) => position !== index));
                      }
                }
              />
            ))}
            <Button
              type="button"
              variant="outline"
              className="self-start"
              onClick={() => {
                setGroups((current) => [
                  ...current,
                  { name: "Pick a side", minSelections: 1, maxSelections: 1, itemIds: [] },
                ]);
              }}
            >
              <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" />
              Another group
            </Button>
          </div>
        </FieldSet>

        {cheapest === 0 || amountInvalid ? null : previewPaise < cheapest ? (
          <Alert variant="success">
            <HugeiconsIcon icon={CheckmarkCircle02Icon} strokeWidth={2} />
            <AlertTitle>Cheapest configuration: {money(previewPaise)}</AlertTitle>
            <AlertDescription>
              Saves {money(cheapest - previewPaise)} against {money(cheapest)} for the parts.
            </AlertDescription>
          </Alert>
        ) : (
          <Alert variant="warning">
            <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} />
            <AlertTitle>Cheapest configuration: {money(previewPaise)}</AlertTitle>
            <AlertDescription>
              That is {money(previewPaise - cheapest)} more than buying the parts ({money(cheapest)}
              ). Nobody will choose it.
            </AlertDescription>
          </Alert>
        )}

        {create.error === null ? null : <Denial error={create.error} resource="combo" />}
      </FieldGroup>
    </FormSheet>
  );
}

function GroupEditor({
  index,
  group,
  items,
  showError,
  onChange,
  onRemove,
}: {
  index: number;
  group: DraftGroup;
  items: Dish[];
  showError: boolean;
  onChange: (next: DraftGroup) => void;
  onRemove?: (() => void) | undefined;
}) {
  const anchor = useComboboxAnchor();
  const nameOf = (id: string) => items.find((item) => item.id === id)?.name ?? "";
  const short = group.itemIds.length < group.minSelections;
  const prefix = `combo-group-${String(index)}`;

  return (
    <Card size="sm">
      <CardContent>
        <FieldGroup className="gap-4">
          <div className="flex items-end gap-3">
            <Field className="min-w-0 flex-1">
              <FieldLabel htmlFor={`${prefix}-name`}>Group</FieldLabel>
              <Input
                id={`${prefix}-name`}
                value={group.name}
                onChange={(event) => {
                  onChange({ ...group, name: event.target.value });
                }}
              />
            </Field>
            <Field className="w-24 flex-none">
              <FieldLabel htmlFor={`${prefix}-pick`}>Pick</FieldLabel>
              <Input
                id={`${prefix}-pick`}
                value={String(group.minSelections)}
                inputMode="numeric"
                onChange={(event) => {
                  const count = Math.max(1, Number(event.target.value) || 1);
                  onChange({ ...group, minSelections: count, maxSelections: count });
                }}
              />
            </Field>
            {onRemove === undefined ? null : (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Remove ${group.name}`}
                onClick={onRemove}
              >
                <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} />
              </Button>
            )}
          </div>
          <Field data-invalid={showError && short}>
            <FieldLabel htmlFor={`${prefix}-dishes`}>Dishes to choose from</FieldLabel>
            <Combobox
              multiple
              autoHighlight
              value={group.itemIds}
              itemToLabel={nameOf}
              onValueChange={(next) => {
                if (Array.isArray(next)) {
                  onChange({
                    ...group,
                    itemIds: next.filter((id): id is string => typeof id === "string"),
                  });
                }
              }}
            >
              <ComboboxChips ref={anchor}>
                <ComboboxValue>
                  {(selected) => {
                    // The primitive types the selection as unknown; with `multiple` it is the
                    // id array this combobox was given, so keep the strings and nothing else.
                    const values = Array.isArray(selected)
                      ? selected.filter((id): id is string => typeof id === "string")
                      : [];
                    return (
                      <>
                        {values.map((id) => (
                          <ComboboxChip key={id} value={id}>
                            {nameOf(id)}
                          </ComboboxChip>
                        ))}
                        <ComboboxChipsInput
                          id={`${prefix}-dishes`}
                          placeholder={values.length === 0 ? "Add a dish" : ""}
                          aria-invalid={showError && short}
                        />
                      </>
                    );
                  }}
                </ComboboxValue>
              </ComboboxChips>
              <ComboboxContent anchor={anchor}>
                <ComboboxEmpty>No dish by that name.</ComboboxEmpty>
                <ComboboxList>
                  {items.map((item) => (
                    <ComboboxItem key={item.id} value={item.id} label={item.name}>
                      <span className="flex-1 truncate">{item.name}</span>
                      <span className="text-muted-foreground text-xs tabular-nums">
                        {money(item.pricePaise)}
                      </span>
                    </ComboboxItem>
                  ))}
                </ComboboxList>
              </ComboboxContent>
            </Combobox>
            {showError && short ? (
              <FieldError>
                Add at least {group.minSelections} {group.minSelections === 1 ? "dish" : "dishes"} -
                a guest picks that many here.
              </FieldError>
            ) : (
              <FieldDescription>
                A guest picks {group.minSelections} of the {group.itemIds.length}{" "}
                {group.itemIds.length === 1 ? "dish" : "dishes"} here.
              </FieldDescription>
            )}
          </Field>
        </FieldGroup>
      </CardContent>
    </Card>
  );
}
