/**
 * SOT: menus-manager, master-menu, branch-menu-override
 * WHAT   The menus a restaurant serves, and which branch each one belongs to.
 * WHY    A menu with no branch is the master every branch inherits; one with a branch
 *        overrides it there. That is the whole multi-branch story, and it is a single
 *        nullable field rather than a copy-and-diverge feature.
 * HOW    Exactly one menu per restaurant is the default. Promoting a second demotes the
 *        first in the catalogue service, so a branch resolving its menu never finds two.
 *        Live / hidden is a switch on the row; default and delete sit in the row's menu,
 *        delete behind a confirmation.
 * WHERE  services/catalog/src/menu.handlers.ts
 */
"use client";

import type { OutputOf } from "@foodos/contracts";
import { Badge } from "@foodos/ui/badge";
import { Button } from "@foodos/ui/button";
import { Denial } from "@foodos/ui/denial";
import { DropdownMenuGroup, DropdownMenuItem } from "@foodos/ui/dropdown-menu";
import { Field, FieldLabel } from "@foodos/ui/field";
import { Gate, useAccess } from "@foodos/ui/gate";
import { Input } from "@foodos/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from "@foodos/ui/item";
import { Spinner } from "@foodos/ui/spinner";
import { toast } from "@foodos/ui/toast";
import { Add01Icon, Delete02Icon, Restaurant01Icon, StarIcon } from "@hugeicons/core-free-icons";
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

type Restaurant = OutputOf<"restaurant", "read">["items"][number];
type Branch = OutputOf<"branch", "read">["items"][number];
type Menu = OutputOf<"menu", "read">["items"][number];

/** Select values are strings, and "no branch" is a real choice: the master menu. */
const MASTER = "master";

export function MenusManager({
  restaurants,
  branches,
  initialMenus,
}: {
  restaurants: Restaurant[];
  branches: Branch[];
  initialMenus: Menu[];
}) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [restaurantId, setRestaurantId] = useState(restaurants[0]?.id ?? "");
  const [branchId, setBranchId] = useState(MASTER);
  const confirm = useConfirm<Menu>();
  const canUpdate = useAccess("menu", "update").allowed;
  const canDelete = useAccess("menu", "delete").allowed;

  const menus = useQuery(
    trpc.menu.list.queryOptions(
      { limit: 50, cursor: null },
      { initialData: { items: initialMenus, nextCursor: null } },
    ),
  );

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: trpc.menu.list.queryKey() });
  };
  const create = useMutation(
    trpc.menu.create.mutationOptions({
      onSuccess: (created) => {
        setName("");
        toast.success(`${created.name} created`, {
          description: "Add sections and dishes to it next.",
        });
        refresh();
      },
    }),
  );
  const update = useMutation(trpc.menu.update.mutationOptions({ onSuccess: refresh }));
  const remove = useMutation(
    trpc.menu.remove.mutationOptions({
      onSuccess: () => {
        toast.success("Menu deleted");
        refresh();
      },
      onSettled: () => {
        confirm.setOpen(false);
      },
    }),
  );

  const scope = (menu: Menu) =>
    menu.branchId === null
      ? "Master - every branch inherits this"
      : (branches.find((branch) => branch.id === menu.branchId)?.name ?? "One branch");

  const branchOptions = [
    { value: MASTER, label: "Every branch (master)" },
    ...branches
      .filter((branch) => branch.restaurantId === restaurantId)
      .map((branch) => ({ value: branch.id, label: branch.name })),
  ];

  const submit = () => {
    if (name.trim() === "" || restaurantId === "") return;
    create.mutate({
      restaurantId,
      name: name.trim(),
      ...(branchId === MASTER ? {} : { branchId }),
    });
  };

  const live = (menu: Menu) =>
    canUpdate ? (
      <AvailabilitySwitch
        label={`${menu.name} live`}
        checked={menu.isActive}
        onCheckedChange={(isActive) =>
          update.mutateAsync({ id: menu.id, isActive }).then(() => {
            toast.success(isActive ? `${menu.name} is live` : `${menu.name} is hidden`);
          })
        }
      />
    ) : (
      <Badge variant={menu.isActive ? "success" : "secondary"}>
        {menu.isActive ? "Live" : "Hidden"}
      </Badge>
    );

  const actions = (menu: Menu) =>
    (canUpdate && !menu.isDefault) || canDelete ? (
      <RowActions label={`Actions for ${menu.name}`}>
        {canUpdate && !menu.isDefault ? (
          <DropdownMenuGroup>
            <DropdownMenuItem
              disabled={update.isPending}
              onSelect={() => {
                update.mutate(
                  { id: menu.id, isDefault: true },
                  {
                    onSuccess: () => {
                      toast.success(`${menu.name} is now the default`);
                    },
                  },
                );
              }}
            >
              <HugeiconsIcon icon={StarIcon} strokeWidth={2} />
              Make default
            </DropdownMenuItem>
          </DropdownMenuGroup>
        ) : null}
        {canDelete ? (
          <DropdownMenuGroup>
            <DropdownMenuItem
              variant="destructive"
              onSelect={() => {
                confirm.ask(menu);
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
      title="Menus"
      description="One master menu, plus a branch-specific one wherever a branch differs."
    >
      <Gate resource="menu" operation="create">
        <CreateRow onSubmit={submit}>
          <Field className="w-auto min-w-48 flex-1">
            <FieldLabel htmlFor="menu-name">Menu name</FieldLabel>
            <Input
              id="menu-name"
              value={name}
              onChange={(event) => {
                setName(event.target.value);
              }}
              placeholder="All day"
              autoComplete="off"
            />
          </Field>
          {restaurants.length <= 1 ? null : (
            <Field className="w-full sm:w-48">
              <FieldLabel htmlFor="menu-restaurant">Restaurant</FieldLabel>
              <OptionSelect
                id="menu-restaurant"
                value={restaurantId}
                onValueChange={(next) => {
                  setRestaurantId(next);
                  setBranchId(MASTER);
                }}
                options={restaurants.map((restaurant) => ({
                  value: restaurant.id,
                  label: restaurant.name,
                }))}
              />
            </Field>
          )}
          <Field className="w-full sm:w-52">
            <FieldLabel htmlFor="menu-branch">Branch</FieldLabel>
            <OptionSelect
              id="menu-branch"
              value={branchId}
              onValueChange={setBranchId}
              options={branchOptions}
            />
          </Field>
          <Button
            type="submit"
            disabled={create.isPending || name.trim() === "" || restaurantId === ""}
          >
            {create.isPending ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" />
            )}
            Add menu
          </Button>
        </CreateRow>
      </Gate>

      {create.error === null ? null : <Denial error={create.error} resource="menu" />}
      {update.error === null ? null : <Denial error={update.error} resource="menu" />}
      {remove.error === null ? null : <Denial error={remove.error} resource="menu" />}

      {menus.data.items.length === 0 ? (
        <Empty
          icon={Restaurant01Icon}
          title="No menus yet"
          detail="Create one above, then add sections and dishes to it."
        />
      ) : (
        <DataList
          caption="Menus"
          rows={menus.data.items}
          rowKey={(menu) => menu.id}
          columns={[
            {
              key: "name",
              header: "Menu",
              cell: (menu) => (
                <span className="flex items-center gap-2 font-medium">
                  {menu.name}
                  {menu.isDefault ? <Badge variant="secondary">Default</Badge> : null}
                </span>
              ),
            },
            {
              key: "scope",
              header: "Serves",
              cell: (menu) => <span className="text-muted-foreground">{scope(menu)}</span>,
            },
            { key: "live", header: "Live", className: "w-24", cell: live },
            {
              key: "actions",
              header: <span className="sr-only">Actions</span>,
              className: "w-12 text-right",
              cell: actions,
            },
          ]}
          item={(menu) => (
            <Item variant="outline" size="sm">
              <ItemContent>
                <ItemTitle>
                  {menu.name}
                  {menu.isDefault ? <Badge variant="secondary">Default</Badge> : null}
                </ItemTitle>
                <ItemDescription>{scope(menu)}</ItemDescription>
              </ItemContent>
              <ItemActions>
                {live(menu)}
                {actions(menu)}
              </ItemActions>
            </Item>
          )}
        />
      )}

      <ConfirmDialog
        open={confirm.open}
        onOpenChange={confirm.setOpen}
        title={`Delete ${confirm.target?.name ?? "this menu"}?`}
        description="Guests stop seeing it straight away. A menu that still holds dishes cannot be deleted - move or delete them first."
        pending={remove.isPending}
        onConfirm={() => {
          if (confirm.target !== null) remove.mutate({ id: confirm.target.id });
        }}
      />
    </PageShell>
  );
}
