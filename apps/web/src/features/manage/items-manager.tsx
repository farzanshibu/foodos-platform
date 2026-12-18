/**
 * SOT: items-manager, menu-item-editor, bulk-availability
 * WHAT   The screen a restaurant spends most of its time on: the dishes, their prices, and
 *        whether they are on today.
 * WHY    Availability is the action that matters during service - the kitchen runs out of
 *        something and it has to come off every phone in the room in one tap. So it is a
 *        switch on the row rather than something behind an edit form, it moves the instant
 *        it is tapped, and a search box finds the dish without scrolling. When the chicken
 *        runs out, ticking the six chicken dishes and pressing "Take off" is one request.
 * HOW    Prices are entered in rupees and sent in paise. That conversion happens once, here,
 *        at the edge - everything below this line is integers. The same rule holds for a whole
 *        spreadsheet: menu-import.tsx converts a CSV's rupee column once and sends paise. The
 *        importer is a rarely opened panel, so it is loaded only when somebody opens it.
 * WHERE  services/catalog/src/item.handlers.ts, apps/web/src/features/manage/menu-import.tsx
 */
"use client";

import type { OutputOf } from "@foodos/contracts";
import { Badge } from "@foodos/ui/badge";
import { Button } from "@foodos/ui/button";
import { Card, CardContent } from "@foodos/ui/card";
import { Checkbox } from "@foodos/ui/checkbox";
import { Denial } from "@foodos/ui/denial";
import { DropdownMenuGroup, DropdownMenuItem } from "@foodos/ui/dropdown-menu";
import { Field, FieldError, FieldLabel } from "@foodos/ui/field";
import { Gate, useAccess } from "@foodos/ui/gate";
import { Input } from "@foodos/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@foodos/ui/input-group";
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from "@foodos/ui/item";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@foodos/ui/sheet";
import { Skeleton } from "@foodos/ui/skeleton";
import { Spinner } from "@foodos/ui/spinner";
import { toast } from "@foodos/ui/toast";
import { ToggleGroup, ToggleGroupItem } from "@foodos/ui/toggle-group";
import {
  Add01Icon,
  Delete02Icon,
  FileImportIcon,
  Restaurant01Icon,
  Search01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import dynamic from "next/dynamic";
import { useState } from "react";

import {
  AvailabilitySwitch,
  ConfirmDialog,
  CreateRow,
  type DataColumn,
  DataList,
  type Option,
  OptionSelect,
  RowActions,
  SearchField,
  useConfirm,
} from "@/features/manage/inline-create";
import { Empty, PageShell } from "@/features/manage/page-shell";
import { money } from "@/features/table/money";
import { useTRPC } from "@/trpc/react";

/** The CSV importer: opened a few times a year, so it is not in this screen's bundle. */
const MenuImport = dynamic(
  () => import("@/features/manage/menu-import").then((module) => module.MenuImport),
  {
    loading: () => (
      <div className="flex flex-col gap-3">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
    ),
  },
);

type Menu = OutputOf<"menu", "read">["items"][number];
type Category = OutputOf<"menuCategory", "read">["items"][number];
type Dish = OutputOf<"menuItem", "read">["items"][number];

/** Rupees in the box, paise on the wire. One place, so nothing downstream sees a float. */
const toPaise = (rupees: string): number => Math.round(Number(rupees) * 100);
const RUPEES = /^\d+(\.\d{1,2})?$/;

const SHOWING = [
  { value: "all", label: "All" },
  { value: "on", label: "On" },
  { value: "off", label: "Off" },
] as const;
type Showing = (typeof SHOWING)[number]["value"];

/** The price a guest pays, with the struck-through original when a discount is running. */
function priceOf(item: Dish) {
  return item.discountPricePaise === null ? (
    money(item.pricePaise)
  ) : (
    <span className="flex items-baseline gap-1.5">
      {money(item.discountPricePaise)}
      <s className="text-muted-foreground text-xs">{money(item.pricePaise)}</s>
    </span>
  );
}

function extras(item: Dish): string {
  return [
    item.variants.length === 0 ? null : `${String(item.variants.length)} sizes`,
    item.modifiers.length === 0 ? null : `${String(item.modifiers.length)} add-on groups`,
  ]
    .filter((part) => part !== null)
    .join(" · ");
}

export function ItemsManager({
  menus,
  categories,
  initialItems,
}: {
  menus: Menu[];
  categories: Category[];
  initialItems: Dish[];
}) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [menuId, setMenuId] = useState(menus[0]?.id ?? "");
  const [search, setSearch] = useState("");
  const [showing, setShowing] = useState<Showing>("all");
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [importing, setImporting] = useState(false);
  const confirm = useConfirm<Dish>();
  const canToggle = useAccess("menuItem", "manage").allowed;
  const canImport = useAccess("menuItem", "manage").permitted;
  const canDelete = useAccess("menuItem", "delete").allowed;

  const items = useQuery(
    trpc.menuItem.list.queryOptions(
      { limit: 100, cursor: null, availableOnly: false },
      { initialData: { items: initialItems, nextCursor: null } },
    ),
  );

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: trpc.menuItem.list.queryKey() });
  };

  const bulk = useMutation(trpc.menuItem.bulk.mutationOptions({ onSuccess: refresh }));
  const remove = useMutation(
    trpc.menuItem.remove.mutationOptions({
      onSuccess: () => {
        toast.success("Dish deleted");
        refresh();
      },
      onSettled: () => {
        confirm.setOpen(false);
      },
    }),
  );

  const sectionName = new Map(categories.map((category) => [category.id, category.name]));
  const inMenu = items.data.items.filter((item) => menuId === "" || item.menuId === menuId);
  const needle = search.trim().toLowerCase();
  const shown = inMenu.filter(
    (item) =>
      (showing === "all" || item.isAvailable === (showing === "on")) &&
      (needle === "" || item.name.toLowerCase().includes(needle)),
  );
  const offCount = inMenu.filter((item) => !item.isAvailable).length;
  const picked = shown.filter((item) => selected.has(item.id));
  const sectionOptions = categories
    .filter((category) => menuId === "" || category.menuId === menuId)
    .map((category) => ({ value: category.id, label: category.name }));

  const setAvailability = (ids: string[], isAvailable: boolean) =>
    bulk.mutateAsync({ action: "set_availability", ids, isAvailable });

  const setMany = (isAvailable: boolean) => {
    const ids = picked.map((item) => item.id);
    void setAvailability(ids, isAvailable)
      .then(() => {
        setSelected(new Set());
        toast.success(
          `${String(ids.length)} ${ids.length === 1 ? "dish" : "dishes"} ${isAvailable ? "back on" : "taken off"}`,
        );
      })
      // The refusal is rendered by <Denial> below; the selection stays so it can be retried.
      .catch(() => undefined);
  };

  const availability = (item: Dish) =>
    canToggle ? (
      <AvailabilitySwitch
        label={`${item.name} on the menu`}
        checked={item.isAvailable}
        onCheckedChange={(isAvailable) =>
          setAvailability([item.id], isAvailable).then(() => {
            toast.success(
              isAvailable ? `${item.name} is back on` : `${item.name} is off every table`,
            );
          })
        }
      />
    ) : (
      <Badge variant={item.isAvailable ? "success" : "secondary"}>
        {item.isAvailable ? "On" : "Off"}
      </Badge>
    );

  const actions = (item: Dish) =>
    canDelete ? (
      <RowActions label={`Actions for ${item.name}`}>
        <DropdownMenuGroup>
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => {
              confirm.ask(item);
            }}
          >
            <HugeiconsIcon icon={Delete02Icon} strokeWidth={2} />
            Delete
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </RowActions>
    ) : null;

  return (
    <PageShell
      title="Items"
      description="Everything on the menu. Switch a dish off and it disappears from every table."
      {...(canImport
        ? {
            secondary: [
              {
                label: "Import or export",
                icon: FileImportIcon,
                onSelect: () => {
                  setImporting(true);
                },
                disabled: menuId === "",
              },
            ],
          }
        : {})}
      {...(menus.length <= 1
        ? {}
        : {
            action: (
              <OptionSelect
                label="Menu"
                className="w-auto min-w-44"
                value={menuId}
                onValueChange={(next) => {
                  setMenuId(next);
                  setSelected(new Set());
                }}
                options={menus.map((menu) => ({ value: menu.id, label: menu.name }))}
              />
            ),
          })}
      toolbar={
        inMenu.length === 0 ? undefined : (
          <ItemsToolbar
            search={search}
            onSearch={setSearch}
            showing={showing}
            onShowing={setShowing}
            offCount={offCount}
          />
        )
      }
    >
      {/* No fallback: <Gate> already renders the registry's own upgrade copy when the plan
          is the blocker, and passing one here would replace copy the registry owns. */}
      <Gate resource="menuItem" operation="create">
        <CreateDish key={menuId} menuId={menuId} sections={sectionOptions} onCreated={refresh} />
      </Gate>

      {bulk.error === null ? null : <Denial error={bulk.error} resource="menuItem" />}
      {remove.error === null ? null : <Denial error={remove.error} resource="menuItem" />}

      {canToggle && picked.length > 0 ? (
        <SelectionBar
          count={picked.length}
          pending={bulk.isPending}
          onSet={setMany}
          onClear={() => {
            setSelected(new Set());
          }}
        />
      ) : null}

      {inMenu.length === 0 || shown.length === 0 ? (
        <NoDishes
          filtered={inMenu.length > 0}
          query={search.trim()}
          showing={showing}
          {...(canImport && menuId !== ""
            ? {
                onImport: () => {
                  setImporting(true);
                },
              }
            : {})}
          onReset={() => {
            setSearch("");
            setShowing("all");
          }}
        />
      ) : (
        <DataList
          caption="Dishes"
          rows={shown}
          rowKey={(item) => item.id}
          columns={[
            ...(canToggle
              ? [
                  pickColumn({
                    shown,
                    selected,
                    onChange: setSelected,
                  }),
                ]
              : []),
            {
              key: "name",
              header: "Dish",
              cell: (item) => (
                <div className="flex min-w-0 flex-col">
                  <span className="truncate font-medium">{item.name}</span>
                  {extras(item) === "" ? null : (
                    <span className="text-muted-foreground text-xs">{extras(item)}</span>
                  )}
                </div>
              ),
            },
            {
              key: "section",
              header: "Section",
              cell: (item) => (
                <span className="text-muted-foreground">
                  {sectionName.get(item.categoryId) ?? "-"}
                </span>
              ),
            },
            {
              key: "price",
              header: "Price",
              className: "w-28 tabular-nums",
              cell: priceOf,
            },
            { key: "on", header: "On menu", className: "w-24", cell: availability },
            {
              key: "actions",
              header: <span className="sr-only">Actions</span>,
              className: "w-12 text-right",
              cell: actions,
            },
          ]}
          item={(item) => (
            <Item variant="outline" size="sm">
              <ItemContent className="min-w-0">
                <ItemTitle>{item.name}</ItemTitle>
                <ItemDescription>
                  {[sectionName.get(item.categoryId), extras(item)]
                    .filter((part) => part !== undefined && part !== "")
                    .join(" · ")}
                </ItemDescription>
              </ItemContent>
              <ItemActions>
                <span className="font-medium text-sm tabular-nums">{priceOf(item)}</span>
                {availability(item)}
                {actions(item)}
              </ItemActions>
            </Item>
          )}
        />
      )}

      <ConfirmDialog
        open={confirm.open}
        onOpenChange={confirm.setOpen}
        title={`Delete ${confirm.target?.name ?? "this dish"}?`}
        description="It comes off every menu at once, with its sizes and add-ons. To hide it for today, switch it off instead."
        pending={remove.isPending}
        onConfirm={() => {
          if (confirm.target !== null) remove.mutate({ id: confirm.target.id });
        }}
      />

      <ImportSheet
        open={importing}
        onOpenChange={setImporting}
        menuId={menuId}
        onImported={refresh}
      />
    </PageShell>
  );
}

function CreateDish({
  menuId,
  sections,
  onCreated,
}: {
  menuId: string;
  sections: readonly Option[];
  onCreated: () => void;
}) {
  const trpc = useTRPC();
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [categoryId, setCategoryId] = useState(sections[0]?.value ?? "");

  const create = useMutation(
    trpc.menuItem.create.mutationOptions({
      onSuccess: (created) => {
        setName("");
        setPrice("");
        toast.success(`${created.name} added`, {
          description: "It is on every table's menu now.",
        });
        onCreated();
      },
    }),
  );

  const priceInvalid = price.trim() !== "" && !RUPEES.test(price.trim());
  const ready = name.trim() !== "" && RUPEES.test(price.trim()) && categoryId !== "";

  return (
    <div className="flex flex-col gap-3">
      <CreateRow
        onSubmit={() => {
          if (!ready) return;
          create.mutate({
            menuId,
            categoryId,
            name: name.trim(),
            pricePaise: toPaise(price.trim()),
          });
        }}
      >
        <Field className="w-auto min-w-48 flex-1">
          <FieldLabel htmlFor="dish-name">Dish</FieldLabel>
          <Input
            id="dish-name"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
            }}
            placeholder="Chicken Biryani"
            autoComplete="off"
          />
        </Field>
        <Field className="w-32" data-invalid={priceInvalid}>
          <FieldLabel htmlFor="dish-price">Price</FieldLabel>
          <InputGroup>
            <InputGroupAddon>₹</InputGroupAddon>
            <InputGroupInput
              id="dish-price"
              value={price}
              inputMode="decimal"
              aria-invalid={priceInvalid}
              onChange={(event) => {
                setPrice(event.target.value);
              }}
              placeholder="220"
            />
          </InputGroup>
        </Field>
        <Field className="w-full sm:w-48">
          <FieldLabel htmlFor="dish-section">Section</FieldLabel>
          <OptionSelect
            id="dish-section"
            placeholder="Pick a section"
            value={categoryId}
            onValueChange={setCategoryId}
            options={sections}
          />
        </Field>
        <Button type="submit" disabled={create.isPending || !ready}>
          {create.isPending ? (
            <Spinner data-icon="inline-start" />
          ) : (
            <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" />
          )}
          Add dish
        </Button>
        {priceInvalid ? (
          <FieldError className="basis-full">
            A price is a number of rupees, like 220 or 189.50.
          </FieldError>
        ) : null}
      </CreateRow>
      {create.error === null ? null : <Denial error={create.error} resource="menuItem" />}
    </div>
  );
}

/** What to do with the ticked rows. Laptop only: on a phone each row has its own switch. */
function SelectionBar({
  count,
  pending,
  onSet,
  onClear,
}: {
  count: number;
  pending: boolean;
  onSet: (isAvailable: boolean) => void;
  onClear: () => void;
}) {
  return (
    <Card size="sm" className="hidden md:flex">
      <CardContent className="flex flex-wrap items-center gap-2">
        <span className="mr-auto font-medium text-sm">
          {count} {count === 1 ? "dish" : "dishes"} selected
        </span>
        <Button
          variant="outline"
          disabled={pending}
          onClick={() => {
            onSet(true);
          }}
        >
          Put on
        </Button>
        <Button
          disabled={pending}
          onClick={() => {
            onSet(false);
          }}
        >
          {pending ? <Spinner data-icon="inline-start" /> : null}
          Take off
        </Button>
        <Button variant="ghost" onClick={onClear}>
          Clear
        </Button>
      </CardContent>
    </Card>
  );
}

function ItemsToolbar({
  search,
  onSearch,
  showing,
  onShowing,
  offCount,
}: {
  search: string;
  onSearch: (value: string) => void;
  showing: Showing;
  onShowing: (value: Showing) => void;
  offCount: number;
}) {
  return (
    <>
      <SearchField
        label="Search dishes"
        placeholder="Find a dish"
        value={search}
        onValueChange={onSearch}
      />
      <ToggleGroup
        aria-label="Show"
        variant="outline"
        deselectable={false}
        value={[showing]}
        onValueChange={(value) => {
          const next = SHOWING.find((entry) => entry.value === value[0]);
          if (next !== undefined) onShowing(next.value);
        }}
      >
        {SHOWING.map((entry) => (
          <ToggleGroupItem key={entry.value} value={entry.value}>
            {entry.label}
            {entry.value === "off" && offCount > 0 ? (
              <Badge variant="secondary">{offCount}</Badge>
            ) : null}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </>
  );
}

/** The tick-box column: one per row, and one in the header for every row shown. */
function pickColumn({
  shown,
  selected,
  onChange,
}: {
  shown: readonly Dish[];
  selected: ReadonlySet<string>;
  onChange: (next: ReadonlySet<string>) => void;
}): DataColumn<Dish> {
  const count = shown.filter((item) => selected.has(item.id)).length;
  const all: boolean | "indeterminate" =
    count === 0 ? false : count === shown.length ? true : "indeterminate";
  return {
    key: "pick",
    className: "w-10",
    header: (
      <Checkbox
        aria-label="Select every dish shown"
        checked={all}
        onCheckedChange={(checked) => {
          onChange(checked === true ? new Set(shown.map((item) => item.id)) : new Set());
        }}
      />
    ),
    cell: (item) => (
      <Checkbox
        aria-label={`Select ${item.name}`}
        checked={selected.has(item.id)}
        onCheckedChange={(checked) => {
          const next = new Set(selected);
          if (checked === true) next.add(item.id);
          else next.delete(item.id);
          onChange(next);
        }}
      />
    ),
  };
}

function ImportSheet({
  open,
  onOpenChange,
  menuId,
  onImported,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  menuId: string;
  onImported: () => void;
}) {
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
      }}
    >
      <SheetContent className="w-full data-[side=right]:sm:max-w-3xl">
        <SheetHeader className="border-b pr-14">
          <SheetTitle>Import or export the menu</SheetTitle>
          <SheetDescription>
            Export first to get a file in exactly the format the import reads.
          </SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto p-6">
          <MenuImport menuId={menuId} onImported={onImported} />
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** Either the menu is empty, or the search and filter hid every dish - two different fixes. */
function NoDishes({
  filtered,
  query,
  showing,
  onImport,
  onReset,
}: {
  filtered: boolean;
  query: string;
  showing: Showing;
  onImport?: () => void;
  onReset: () => void;
}) {
  if (filtered) {
    return (
      <Empty
        icon={Search01Icon}
        title="No dishes match"
        detail={
          query === ""
            ? `Nothing is ${showing === "on" ? "on" : "off"} right now.`
            : `Nothing called "${query}" in this view.`
        }
        action={
          <Button variant="outline" onClick={onReset}>
            Show every dish
          </Button>
        }
      />
    );
  }
  return (
    <Empty
      icon={Restaurant01Icon}
      title="No dishes yet"
      detail="Add the first one above - it appears on every table's menu straight away. Or bring a whole menu in from a spreadsheet."
      {...(onImport === undefined
        ? {}
        : {
            action: (
              <Button variant="outline" onClick={onImport}>
                <HugeiconsIcon icon={FileImportIcon} strokeWidth={2} data-icon="inline-start" />
                Import from a spreadsheet
              </Button>
            ),
          })}
    />
  );
}
