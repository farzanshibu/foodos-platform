/**
 * SOT: modifiers-manager, add-on-groups, modifier-rules
 * WHAT   The add-on and size groups hung off a dish, with the rules for choosing from them.
 * WHY    The min/max rules are what stop "choose a base" being optional and "extra toppings"
 *        being unlimited. They are enforced in the catalogue when a cart is priced, so what
 *        is set here is the real rule, not a hint the checkout can ignore.
 * HOW    The dish is picked from a searchable list, because a hundred dishes in a plain
 *        dropdown is a scroll. A new group is written in a side panel, and the options box
 *        is read back as you type - each line shown as the option a guest will see - so a
 *        typo in a price is caught before it is saved, not after a guest is charged it.
 * WHERE  services/catalog/src/item.handlers.ts
 */
"use client";

import type { OutputOf } from "@foodos/contracts";
import { Badge } from "@foodos/ui/badge";
import { Button } from "@foodos/ui/button";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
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
} from "@foodos/ui/field";
import { Gate, useAccess } from "@foodos/ui/gate";
import { Input } from "@foodos/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from "@foodos/ui/item";
import { Spinner } from "@foodos/ui/spinner";
import { Switch } from "@foodos/ui/switch";
import { Textarea } from "@foodos/ui/textarea";
import { toast } from "@foodos/ui/toast";
import { Add01Icon, Delete02Icon, Restaurant01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";

import {
  ConfirmDialog,
  DataList,
  FormSheet,
  ListSkeleton,
  RowActions,
  useConfirm,
} from "@/features/manage/inline-create";
import { Empty, PageShell } from "@/features/manage/page-shell";
import { money } from "@/features/table/money";
import { useTRPC } from "@/trpc/react";

type Dish = OutputOf<"menuItem", "read">["items"][number];
type Modifier = OutputOf<"menuModifier", "read">["items"][number];

const STARTER_OPTIONS = "Cheese +20\nMushroom +30";

/**
 * One option per line, "Name +price". A textarea rather than a repeating form because a
 * chef typing eight toppings should type eight lines, not press "add" eight times.
 */
function parseOptions(text: string) {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .map((line, index) => {
      const match = /^(.*?)\s*\+\s*([0-9]+(?:\.[0-9]{1,2})?)$/.exec(line);
      return {
        name: (match?.[1] ?? line).trim(),
        priceDeltaPaise: Math.round(Number(match?.[2] ?? 0) * 100),
        isDefault: false,
        isAvailable: true,
        sortOrder: index,
      };
    });
}

const optionSummary = (modifier: Modifier) =>
  modifier.options
    .map((option) =>
      option.priceDeltaPaise === 0
        ? option.name
        : `${option.name} +${money(option.priceDeltaPaise)}`,
    )
    .join(" · ");

const ruleOf = (modifier: Modifier) =>
  `${modifier.isRequired ? "Required" : "Optional"}${
    modifier.maxSelections === null ? "" : ` · up to ${String(modifier.maxSelections)}`
  }`;

export function ModifiersManager({ items }: { items: Dish[] }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [itemId, setItemId] = useState(items[0]?.id ?? "");
  const [creating, setCreating] = useState(false);
  const confirm = useConfirm<Modifier>();
  const canCreate = useAccess("menuModifier", "create").allowed;
  const canDelete = useAccess("menuModifier", "delete").allowed;

  const modifiers = useQuery(
    trpc.menuModifier.list.queryOptions(
      { limit: 50, cursor: null, ...(itemId === "" ? {} : { itemId }) },
      { enabled: itemId !== "" },
    ),
  );

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: trpc.menuModifier.list.queryKey() });
  };
  const remove = useMutation(
    trpc.menuModifier.remove.mutationOptions({
      onSuccess: () => {
        toast.success("Add-on group deleted");
        refresh();
      },
      onSettled: () => {
        confirm.setOpen(false);
      },
    }),
  );

  const dishName = items.find((item) => item.id === itemId)?.name ?? "this dish";

  const actions = (modifier: Modifier) =>
    canDelete ? (
      <RowActions label={`Actions for ${modifier.name}`}>
        <DropdownMenuGroup>
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => {
              confirm.ask(modifier);
            }}
          >
            <HugeiconsIcon icon={Delete02Icon} strokeWidth={2} />
            Delete
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </RowActions>
    ) : null;

  const newGroup =
    canCreate && itemId !== "" ? (
      <Button
        onClick={() => {
          setCreating(true);
        }}
      >
        <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" />
        New group
      </Button>
    ) : undefined;

  if (items.length === 0) {
    return (
      <PageShell
        title="Add-ons"
        description="Sizes, toppings and extras, with the rules for picking from them."
      >
        <Empty
          icon={Restaurant01Icon}
          title="No dishes to add to"
          detail="Add-ons hang off a dish. Add a dish first, then come back to give it sizes or toppings."
          action={
            <Button variant="outline" render={<Link href="/manage/items" />}>
              Go to items
            </Button>
          }
        />
      </PageShell>
    );
  }

  return (
    <PageShell
      title="Add-ons"
      description="Sizes, toppings and extras, with the rules for picking from them."
      {...(newGroup === undefined ? {} : { action: newGroup })}
      toolbar={
        <Combobox
          value={itemId === "" ? null : itemId}
          autoHighlight
          itemToLabel={(id: string) => items.find((item) => item.id === id)?.name ?? ""}
          onValueChange={(next) => {
            if (typeof next === "string") setItemId(next);
          }}
        >
          <ComboboxInput aria-label="Dish" placeholder="Find a dish" className="w-full sm:w-80" />
          <ComboboxContent>
            <ComboboxEmpty>No dish by that name.</ComboboxEmpty>
            <ComboboxList>
              {items.map((item) => (
                <ComboboxItem key={item.id} value={item.id} label={item.name}>
                  {item.name}
                </ComboboxItem>
              ))}
            </ComboboxList>
          </ComboboxContent>
        </Combobox>
      }
    >
      {/* The form lives in a side panel, but its gate sits here, at the top of the page:
          when the plan is the blocker, the registry's upgrade copy shows where the create
          used to be rather than under the list. */}
      <Gate resource="menuModifier" operation="create">
        <NewGroupSheet
          open={creating}
          onOpenChange={setCreating}
          itemId={itemId}
          dishName={dishName}
          sortOrder={modifiers.data?.items.length ?? 0}
          onCreated={() => {
            setCreating(false);
            refresh();
          }}
        />
      </Gate>
      {remove.error === null ? null : <Denial error={remove.error} resource="menuModifier" />}

      {modifiers.data === undefined ? (
        <ListSkeleton rows={3} />
      ) : modifiers.data.items.length === 0 ? (
        <Empty
          icon={Add01Icon}
          title={`No add-ons on ${dishName}`}
          detail="Sizes, toppings, sides - anything a guest picks alongside it."
          {...(newGroup === undefined ? {} : { action: newGroup })}
        />
      ) : (
        <DataList
          caption={`Add-on groups on ${dishName}`}
          rows={modifiers.data.items}
          rowKey={(modifier) => modifier.id}
          columns={[
            {
              key: "name",
              header: "Group",
              cell: (modifier) => <span className="font-medium">{modifier.name}</span>,
            },
            {
              key: "options",
              header: "Options",
              className: "whitespace-normal",
              cell: (modifier) => (
                <span className="text-muted-foreground">{optionSummary(modifier)}</span>
              ),
            },
            {
              key: "rule",
              header: "Rule",
              cell: (modifier) => (
                <Badge variant={modifier.isRequired ? "info" : "outline"}>{ruleOf(modifier)}</Badge>
              ),
            },
            {
              key: "actions",
              header: <span className="sr-only">Actions</span>,
              className: "w-12 text-right",
              cell: actions,
            },
          ]}
          item={(modifier) => (
            <Item variant="outline" size="sm">
              <ItemContent className="min-w-0">
                <ItemTitle>
                  {modifier.name}
                  <Badge variant={modifier.isRequired ? "info" : "outline"}>
                    {ruleOf(modifier)}
                  </Badge>
                </ItemTitle>
                <ItemDescription>{optionSummary(modifier)}</ItemDescription>
              </ItemContent>
              <ItemActions>{actions(modifier)}</ItemActions>
            </Item>
          )}
        />
      )}

      <ConfirmDialog
        open={confirm.open}
        onOpenChange={confirm.setOpen}
        title={`Delete ${confirm.target?.name ?? "this group"}?`}
        description={`Guests stop being offered it on ${dishName}. Orders already placed keep what was chosen.`}
        pending={remove.isPending}
        onConfirm={() => {
          if (confirm.target !== null) remove.mutate({ id: confirm.target.id });
        }}
      />
    </PageShell>
  );
}

function NewGroupSheet({
  open,
  onOpenChange,
  itemId,
  dishName,
  sortOrder,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  itemId: string;
  dishName: string;
  sortOrder: number;
  onCreated: () => void;
}) {
  const trpc = useTRPC();
  const [name, setName] = useState("");
  const [required, setRequired] = useState(false);
  const [max, setMax] = useState("1");
  const [options, setOptions] = useState(STARTER_OPTIONS);
  const [tried, setTried] = useState(false);
  const create = useMutation(
    trpc.menuModifier.create.mutationOptions({
      onSuccess: (created) => {
        setName("");
        setRequired(false);
        setMax("1");
        setOptions(STARTER_OPTIONS);
        setTried(false);
        toast.success(`${created.name} added`, {
          description: "Guests see it the next time they open this dish.",
        });
        onCreated();
      },
    }),
  );

  const parsed = parseOptions(options);
  const nameInvalid = tried && name.trim() === "";
  const maxInvalid = !/^\d+$/.test(max.trim()) || Number(max) < 1;
  const optionsInvalid = parsed.length === 0;

  const submit = () => {
    setTried(true);
    if (name.trim() === "" || itemId === "" || maxInvalid || optionsInvalid) return;
    create.mutate({
      itemId,
      name: name.trim(),
      isRequired: required,
      minSelections: required ? 1 : 0,
      maxSelections: Math.max(1, Number(max) || 1),
      sortOrder,
      options: parsed,
    });
  };

  return (
    <FormSheet
      open={open}
      onOpenChange={onOpenChange}
      title="New add-on group"
      description={`On ${dishName}.`}
      onSubmit={submit}
      submit={
        <Button type="submit" disabled={create.isPending}>
          {create.isPending ? <Spinner data-icon="inline-start" /> : null}
          Add group
        </Button>
      }
    >
      <FieldGroup>
        <Field data-invalid={nameInvalid}>
          <FieldLabel htmlFor="modifier-name">Group name</FieldLabel>
          <Input
            id="modifier-name"
            value={name}
            placeholder="Toppings"
            autoComplete="off"
            aria-invalid={nameInvalid}
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
          {nameInvalid ? <FieldError>Name the group, like Toppings or Size.</FieldError> : null}
        </Field>
        <Field orientation="horizontal">
          <FieldContent>
            <FieldLabel htmlFor="modifier-required">Required</FieldLabel>
            <FieldDescription>
              Guests must pick at least one before adding the dish.
            </FieldDescription>
          </FieldContent>
          <Switch id="modifier-required" checked={required} onCheckedChange={setRequired} />
        </Field>
        <Field data-invalid={maxInvalid}>
          <FieldLabel htmlFor="modifier-max">Choose up to</FieldLabel>
          <Input
            id="modifier-max"
            className="w-28"
            value={max}
            inputMode="numeric"
            aria-invalid={maxInvalid}
            onChange={(event) => {
              setMax(event.target.value);
            }}
          />
          {maxInvalid ? <FieldError>At least 1.</FieldError> : null}
        </Field>
        <Field data-invalid={tried && optionsInvalid}>
          <FieldLabel htmlFor="modifier-options">Options</FieldLabel>
          <Textarea
            id="modifier-options"
            rows={5}
            value={options}
            aria-invalid={tried && optionsInvalid}
            onChange={(event) => {
              setOptions(event.target.value);
            }}
          />
          <FieldDescription>
            One per line, a name then the extra price: "Extra cheese +20". Leave the price off for a
            free option.
          </FieldDescription>
          {tried && optionsInvalid ? <FieldError>Add at least one option.</FieldError> : null}
          {parsed.length === 0 ? null : (
            <div className="flex flex-wrap gap-1.5">
              {parsed.map((option) => (
                <Badge key={`${option.name}-${String(option.sortOrder)}`} variant="secondary">
                  {option.name}
                  {option.priceDeltaPaise === 0 ? "" : ` +${money(option.priceDeltaPaise)}`}
                </Badge>
              ))}
            </div>
          )}
        </Field>
        {create.error === null ? null : <Denial error={create.error} resource="menuModifier" />}
      </FieldGroup>
    </FormSheet>
  );
}
