/**
 * SOT: categories-manager, menu-sections, category-order
 * WHAT   The sections a menu is divided into, the order they appear in, and whether guests
 *        can see each one.
 * WHY    Order matters more than it looks: it is the order a guest reads the menu in, and
 *        starters below desserts is a menu nobody scrolls. Reordering is two buttons rather
 *        than a drag, because this screen is used on a phone as often as a laptop.
 * WHY    Visibility is a switch on the row, not an action behind a menu - hiding a section
 *        for the evening is the common case. Deleting is behind the menu and a confirmation,
 *        because it cannot be undone.
 * WHERE  services/catalog/src/menu.handlers.ts
 */
"use client";

import type { OutputOf } from "@foodos/contracts";
import { Button } from "@foodos/ui/button";
import { Denial } from "@foodos/ui/denial";
import { DropdownMenuGroup, DropdownMenuItem } from "@foodos/ui/dropdown-menu";
import { Field, FieldLabel } from "@foodos/ui/field";
import { Gate, useAccess } from "@foodos/ui/gate";
import { Input } from "@foodos/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from "@foodos/ui/item";
import { Spinner } from "@foodos/ui/spinner";
import { toast } from "@foodos/ui/toast";
import {
  Add01Icon,
  ArrowDown02Icon,
  ArrowUp02Icon,
  Delete02Icon,
  Folder01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import {
  AvailabilitySwitch,
  ConfirmDialog,
  CreateRow,
  DataList,
  OptionSelect,
  RowActions,
  useConfirm,
} from "@/features/manage/inline-create";
import { Empty, PageShell } from "@/features/manage/page-shell";
import { useTRPC } from "@/trpc/react";

type Menu = OutputOf<"menu", "read">["items"][number];
type Category = OutputOf<"menuCategory", "read">["items"][number];

const dishes = (count: number) => `${String(count)} dish${count === 1 ? "" : "es"}`;

export function CategoriesManager({
  menus,
  initialCategories,
}: {
  menus: Menu[];
  initialCategories: Category[];
}) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [menuId, setMenuId] = useState(menus[0]?.id ?? "");
  const [name, setName] = useState("");
  const confirm = useConfirm<Category>();
  const canUpdate = useAccess("menuCategory", "update").allowed;
  const canDelete = useAccess("menuCategory", "delete").allowed;

  const categories = useQuery(
    trpc.menuCategory.list.queryOptions(
      { limit: 100, cursor: null },
      { initialData: { items: initialCategories, nextCursor: null } },
    ),
  );

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: trpc.menuCategory.list.queryKey() });
  };
  const create = useMutation(
    trpc.menuCategory.create.mutationOptions({
      onSuccess: (created) => {
        setName("");
        toast.success(`${created.name} added`);
        refresh();
      },
    }),
  );
  const update = useMutation(trpc.menuCategory.update.mutationOptions({ onSuccess: refresh }));
  const remove = useMutation(
    trpc.menuCategory.remove.mutationOptions({
      onSuccess: () => {
        toast.success("Section deleted");
        refresh();
      },
      onSettled: () => {
        confirm.setOpen(false);
      },
    }),
  );

  const shown = categories.data.items
    .filter((category) => menuId === "" || category.menuId === menuId)
    .sort((left, right) => left.sortOrder - right.sortOrder);

  /** Swaps two neighbours' sort orders. Two writes, so the list never has a duplicate order. */
  const swap = (index: number, direction: -1 | 1) => {
    const here = shown[index];
    const there = shown[index + direction];
    if (here === undefined || there === undefined) return;
    update.mutate({ id: here.id, sortOrder: there.sortOrder });
    update.mutate({ id: there.id, sortOrder: here.sortOrder });
  };

  const submit = () => {
    if (name.trim() === "" || menuId === "") return;
    create.mutate({ menuId, name: name.trim(), sortOrder: shown.length });
  };

  const visibility = (category: Category) =>
    canUpdate ? (
      <AvailabilitySwitch
        label={`${category.name} visible to guests`}
        checked={category.isActive}
        onCheckedChange={(isActive) =>
          update.mutateAsync({ id: category.id, isActive }).then(() => {
            toast.success(isActive ? `${category.name} is showing` : `${category.name} is hidden`);
          })
        }
      />
    ) : (
      <span className="text-muted-foreground text-sm">
        {category.isActive ? "Shown" : "Hidden"}
      </span>
    );

  const actions = (category: Category, index: number) =>
    canUpdate || canDelete ? (
      <RowActions label={`Actions for ${category.name}`}>
        {canUpdate ? (
          <DropdownMenuGroup>
            <DropdownMenuItem
              disabled={index === 0 || update.isPending}
              onSelect={() => {
                swap(index, -1);
              }}
            >
              <HugeiconsIcon icon={ArrowUp02Icon} strokeWidth={2} />
              Move up
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={index === shown.length - 1 || update.isPending}
              onSelect={() => {
                swap(index, 1);
              }}
            >
              <HugeiconsIcon icon={ArrowDown02Icon} strokeWidth={2} />
              Move down
            </DropdownMenuItem>
          </DropdownMenuGroup>
        ) : null}
        {canDelete ? (
          <DropdownMenuGroup>
            <DropdownMenuItem
              variant="destructive"
              onSelect={() => {
                confirm.ask(category);
              }}
            >
              <HugeiconsIcon icon={Delete02Icon} strokeWidth={2} />
              Delete
            </DropdownMenuItem>
          </DropdownMenuGroup>
        ) : null}
      </RowActions>
    ) : null;

  return (
    <PageShell
      title="Sections"
      description="Starters, mains, drinks. The order here is the order guests read them in."
      {...(menus.length <= 1
        ? {}
        : {
            action: (
              <OptionSelect
                label="Menu"
                className="w-auto min-w-44"
                value={menuId}
                onValueChange={setMenuId}
                options={menus.map((menu) => ({ value: menu.id, label: menu.name }))}
              />
            ),
          })}
    >
      <Gate resource="menuCategory" operation="create">
        <CreateRow onSubmit={submit}>
          <Field className="w-auto min-w-48 flex-1">
            <FieldLabel htmlFor="section-name">Section name</FieldLabel>
            <Input
              id="section-name"
              value={name}
              onChange={(event) => {
                setName(event.target.value);
              }}
              placeholder="Starters"
              autoComplete="off"
            />
          </Field>
          <Button type="submit" disabled={create.isPending || name.trim() === "" || menuId === ""}>
            {create.isPending ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" />
            )}
            Add section
          </Button>
        </CreateRow>
      </Gate>

      {create.error === null ? null : <Denial error={create.error} resource="menuCategory" />}
      {update.error === null ? null : <Denial error={update.error} resource="menuCategory" />}
      {remove.error === null ? null : <Denial error={remove.error} resource="menuCategory" />}

      {shown.length === 0 ? (
        <Empty
          icon={Folder01Icon}
          title="No sections yet"
          detail="Every dish belongs to one. Add a couple, like Starters and Mains, before adding dishes."
        />
      ) : (
        <DataList
          caption="Sections, in the order guests see them"
          rows={shown}
          rowKey={(category) => category.id}
          columns={[
            {
              key: "order",
              header: <span className="sr-only">Order</span>,
              className: "w-24",
              cell: (category) => {
                const index = shown.indexOf(category);
                return canUpdate ? (
                  <div className="flex gap-1">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Move ${category.name} up`}
                      disabled={index === 0 || update.isPending}
                      onClick={() => {
                        swap(index, -1);
                      }}
                    >
                      <HugeiconsIcon icon={ArrowUp02Icon} strokeWidth={2} />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Move ${category.name} down`}
                      disabled={index === shown.length - 1 || update.isPending}
                      onClick={() => {
                        swap(index, 1);
                      }}
                    >
                      <HugeiconsIcon icon={ArrowDown02Icon} strokeWidth={2} />
                    </Button>
                  </div>
                ) : (
                  <span className="text-muted-foreground tabular-nums">{index + 1}</span>
                );
              },
            },
            {
              key: "name",
              header: "Section",
              cell: (category) => <span className="font-medium">{category.name}</span>,
            },
            {
              key: "dishes",
              header: "Dishes",
              className: "w-32",
              cell: (category) => (
                <span className="text-muted-foreground">{dishes(category.itemCount)}</span>
              ),
            },
            {
              key: "visible",
              header: "Visible",
              className: "w-24",
              cell: visibility,
            },
            {
              key: "actions",
              header: <span className="sr-only">Actions</span>,
              className: "w-12 text-right",
              cell: (category) => actions(category, shown.indexOf(category)),
            },
          ]}
          item={(category) => (
            <Item variant="outline" size="sm">
              <ItemContent>
                <ItemTitle>{category.name}</ItemTitle>
                <ItemDescription>{dishes(category.itemCount)}</ItemDescription>
              </ItemContent>
              <ItemActions>
                {visibility(category)}
                {actions(category, shown.indexOf(category))}
              </ItemActions>
            </Item>
          )}
        />
      )}

      <ConfirmDialog
        open={confirm.open}
        onOpenChange={confirm.setOpen}
        title={`Delete ${confirm.target?.name ?? "this section"}?`}
        description="Guests stop seeing it straight away. A section that still holds dishes cannot be deleted - move or delete them first."
        pending={remove.isPending}
        onConfirm={() => {
          if (confirm.target !== null) remove.mutate({ id: confirm.target.id });
        }}
      />
    </PageShell>
  );
}
