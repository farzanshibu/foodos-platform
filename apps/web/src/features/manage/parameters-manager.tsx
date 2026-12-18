/**
 * SOT: parameters-manager, table-attributes, generic-parameter-engine
 * WHAT   The custom attributes a restaurant decides its tables have.
 * WHY    This is the configuration half of a generic engine. Nothing in the product knows
 *        what a "window seat" is - it is a row with a data type, and the type is what the
 *        floor service validates values against. Adding one here makes it appear on the
 *        table editor, in the QR session header and in reservation matching at once.
 * HOW    Deleting is soft. Occupancy reports still read last quarter's values, and a hard
 *        delete would take their labels with them - which is why retiring asks first, and
 *        says so. Whether guests see an attribute is a switch on its row, because it is the
 *        one thing about an attribute that changes after it is made.
 * WHERE  services/floor/src/floor.handlers.ts
 */
"use client";

import type { OutputOf } from "@foodos/contracts";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@foodos/ui/alert-dialog";
import { Badge } from "@foodos/ui/badge";
import { Button } from "@foodos/ui/button";
import { Card } from "@foodos/ui/card";
import { Denial } from "@foodos/ui/denial";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@foodos/ui/dropdown-menu";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@foodos/ui/empty";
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
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "@foodos/ui/item";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@foodos/ui/select";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@foodos/ui/sheet";
import { Skeleton } from "@foodos/ui/skeleton";
import { Spinner } from "@foodos/ui/spinner";
import { Switch } from "@foodos/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@foodos/ui/table";
import { toast } from "@foodos/ui/toast";
import {
  Add01Icon,
  Archive02Icon,
  MoreHorizontalIcon,
  Tag01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";

import { PageShell } from "@/features/manage/page-shell";
import { useTRPC } from "@/trpc/react";

type Parameter = OutputOf<"parameterDefinition", "read">["items"][number];

const TYPES = [
  { value: "boolean", label: "Yes or no" },
  { value: "select", label: "One of a list" },
  { value: "multi_select", label: "Any of a list" },
  { value: "number", label: "A number" },
  { value: "text", label: "Free text" },
] as const;

const CATEGORIES = [
  { value: "seating", label: "Seating" },
  { value: "ambience", label: "Ambience" },
  { value: "location", label: "Location" },
  { value: "service", label: "Service" },
  { value: "custom", label: "Custom" },
] as const;

type DataType = (typeof TYPES)[number]["value"];
type Category = (typeof CATEGORIES)[number]["value"];

const slugify = (label: string): string =>
  label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 40);

const typeLabel = (dataType: string): string =>
  TYPES.find((entry) => entry.value === dataType)?.label ?? dataType.replace(/_/g, " ");

export function ParametersManager() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [retiring, setRetiring] = useState<Parameter | null>(null);

  const parameters = useQuery(
    trpc.parameterDefinition.list.queryOptions({
      limit: 50,
      cursor: null,
      customerVisibleOnly: false,
      includeInactive: false,
    }),
  );

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: trpc.parameterDefinition.list.queryKey() });
  };
  const create = useMutation(
    trpc.parameterDefinition.create.mutationOptions({
      onSuccess: (parameter) => {
        setCreating(false);
        refresh();
        toast.success(`${parameter.label} added`);
      },
    }),
  );
  const update = useMutation(
    trpc.parameterDefinition.update.mutationOptions({ onSuccess: refresh }),
  );
  const remove = useMutation(
    trpc.parameterDefinition.remove.mutationOptions({
      onSuccess: () => {
        refresh();
        toast.success("Attribute retired");
      },
    }),
  );

  const canCreate = useAccess("parameterDefinition", "create").allowed;
  const items = parameters.data?.items ?? [];
  const pending = update.isPending || remove.isPending;

  const rowProps = (parameter: Parameter) => ({
    parameter,
    pending,
    onToggleVisible: () => {
      update.mutate(
        { id: parameter.id, isCustomerVisible: !parameter.isCustomerVisible },
        {
          onSuccess: () => {
            toast.success(
              parameter.isCustomerVisible
                ? `${parameter.label} is now internal`
                : `Guests can now see ${parameter.label}`,
            );
          },
        },
      );
    },
    onRetire: () => {
      setRetiring(parameter);
    },
  });

  const addButton = (
    <Button
      onClick={() => {
        setCreating(true);
      }}
    >
      <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" />
      Add attribute
    </Button>
  );

  return (
    <PageShell
      title="Table attributes"
      description="Zone, window seat, charging point — whatever matters about your tables."
      action={
        <Gate resource="parameterDefinition" operation="create">
          {addButton}
        </Gate>
      }
    >
      <Denial error={creating ? null : create.error} resource="parameterDefinition" />
      <Denial error={update.error} resource="parameterDefinition" />
      <Denial error={remove.error} resource="parameterDefinition" />

      {parameters.data === undefined ? (
        <div className="flex flex-col gap-2">
          {[0, 1, 2].map((index) => (
            <Skeleton key={index} className="h-14 w-full" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <HugeiconsIcon icon={Tag01Icon} strokeWidth={2} />
            </EmptyMedia>
            <EmptyTitle>No attributes yet</EmptyTitle>
            <EmptyDescription>
              Add one and it appears on every table editor and in the guest&apos;s header.
            </EmptyDescription>
          </EmptyHeader>
          {canCreate ? <EmptyContent>{addButton}</EmptyContent> : null}
        </Empty>
      ) : (
        <>
          <Card className="hidden py-0 md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-5">Attribute</TableHead>
                  <TableHead>Answer</TableHead>
                  <TableHead>Group</TableHead>
                  <TableHead>Guests see it</TableHead>
                  <TableHead className="w-12 pr-5">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((parameter) => (
                  <ParameterTableRow key={parameter.id} {...rowProps(parameter)} />
                ))}
              </TableBody>
            </Table>
          </Card>
          <ItemGroup className="gap-2 md:hidden">
            {items.map((parameter) => (
              <ParameterItem key={parameter.id} {...rowProps(parameter)} />
            ))}
          </ItemGroup>
        </>
      )}

      <Sheet open={creating} onOpenChange={setCreating}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>Add an attribute</SheetTitle>
            <SheetDescription>
              It appears on every table editor, and in guests&apos; headers if they can see it.
            </SheetDescription>
          </SheetHeader>
          <CreateForm
            pending={create.isPending}
            error={<Denial error={create.error} resource="parameterDefinition" />}
            onCreate={(draft) => {
              create.mutate({
                key: slugify(draft.label),
                label: draft.label,
                dataType: draft.dataType,
                category: draft.category,
                isCustomerVisible: draft.visible,
                isFilterable: true,
                options: draft.options,
                sortOrder: items.length,
              });
            }}
          />
        </SheetContent>
      </Sheet>

      <AlertDialog
        open={retiring !== null}
        onOpenChange={(open) => {
          if (!open) setRetiring(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Retire {retiring?.label}?</AlertDialogTitle>
            <AlertDialogDescription>
              It disappears from table editors and guests&apos; headers. Past reports keep the
              values it recorded.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (retiring !== null) remove.mutate({ id: retiring.id });
                setRetiring(null);
              }}
            >
              Retire
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageShell>
  );
}

type Draft = {
  label: string;
  dataType: DataType;
  category: Category;
  options: string[];
  visible: boolean;
};

function CreateForm({
  pending,
  error,
  onCreate,
}: {
  pending: boolean;
  error: React.ReactNode;
  onCreate: (draft: Draft) => void;
}) {
  const id = useId();
  const [label, setLabel] = useState("");
  const [dataType, setDataType] = useState<DataType>("boolean");
  const [category, setCategory] = useState<Category>("custom");
  const [options, setOptions] = useState("AC, Non-AC, Outdoor");
  const [visible, setVisible] = useState(true);
  const [tried, setTried] = useState(false);

  const needsOptions = dataType === "select" || dataType === "multi_select";
  const parsedOptions = options
    .split(",")
    .map((option) => option.trim())
    .filter((option) => option !== "");
  const shortLabel = label.trim().length < 2;
  const noOptions = needsOptions && parsedOptions.length === 0;

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        setTried(true);
        if (shortLabel || noOptions) return;
        onCreate({
          label: label.trim(),
          dataType,
          category,
          options: needsOptions ? parsedOptions : [],
          visible,
        });
      }}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6">
        {error}
        <FieldGroup>
          <Field data-invalid={tried && shortLabel}>
            <FieldLabel htmlFor={`${id}-label`}>What is it called?</FieldLabel>
            <Input
              id={`${id}-label`}
              value={label}
              placeholder="Window seat"
              autoComplete="off"
              aria-invalid={tried && shortLabel}
              onChange={(event) => {
                setLabel(event.target.value);
              }}
            />
            {tried && shortLabel ? <FieldError>At least two characters.</FieldError> : null}
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field>
              <FieldLabel htmlFor={`${id}-type`}>Kind of answer</FieldLabel>
              <Select
                items={TYPES.map((entry) => ({ label: entry.label, value: entry.value }))}
                value={dataType}
                onValueChange={(next) => {
                  const chosen = TYPES.find((entry) => entry.value === next);
                  if (chosen !== undefined) setDataType(chosen.value);
                }}
              >
                <SelectTrigger id={`${id}-type`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {TYPES.map((entry) => (
                      <SelectItem key={entry.value} value={entry.value}>
                        {entry.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-group`}>Group</FieldLabel>
              <Select
                items={CATEGORIES.map((entry) => ({ label: entry.label, value: entry.value }))}
                value={category}
                onValueChange={(next) => {
                  const chosen = CATEGORIES.find((entry) => entry.value === next);
                  if (chosen !== undefined) setCategory(chosen.value);
                }}
              >
                <SelectTrigger id={`${id}-group`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {CATEGORIES.map((entry) => (
                      <SelectItem key={entry.value} value={entry.value}>
                        {entry.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
          </div>

          {needsOptions ? (
            <Field data-invalid={tried && noOptions}>
              <FieldLabel htmlFor={`${id}-options`}>Options</FieldLabel>
              <Input
                id={`${id}-options`}
                value={options}
                autoComplete="off"
                aria-invalid={tried && noOptions}
                onChange={(event) => {
                  setOptions(event.target.value);
                }}
              />
              {tried && noOptions ? (
                <FieldError>Give at least one option.</FieldError>
              ) : (
                <FieldDescription>Separate them with commas.</FieldDescription>
              )}
            </Field>
          ) : null}

          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor={`${id}-visible`}>Guests can see it</FieldLabel>
              <FieldDescription>Shown in the header of the guest&apos;s menu.</FieldDescription>
            </FieldContent>
            <Switch id={`${id}-visible`} checked={visible} onCheckedChange={setVisible} />
          </Field>
        </FieldGroup>
      </div>
      <SheetFooter>
        <Button type="submit" size="lg" disabled={pending}>
          {pending ? (
            <Spinner data-icon="inline-start" />
          ) : (
            <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" />
          )}
          Add attribute
        </Button>
        <SheetClose render={<Button variant="outline" size="lg" />}>Cancel</SheetClose>
      </SheetFooter>
    </form>
  );
}

type RowProps = {
  parameter: Parameter;
  pending: boolean;
  onToggleVisible: () => void;
  onRetire: () => void;
};

function VisibleSwitch({ parameter, pending, onToggleVisible }: RowProps) {
  const canUpdate = useAccess("parameterDefinition", "update").allowed;
  return (
    <Switch
      aria-label={`Guests can see ${parameter.label}`}
      checked={parameter.isCustomerVisible}
      disabled={parameter.isSystem || !canUpdate || pending}
      onCheckedChange={onToggleVisible}
    />
  );
}

function RowMenu({ parameter, pending, onRetire }: RowProps) {
  const canRetire = useAccess("parameterDefinition", "delete").allowed;
  if (parameter.isSystem || !canRetire) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon" aria-label={`More for ${parameter.label}`} />}
      >
        <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={2} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuGroup>
          <DropdownMenuItem variant="destructive" disabled={pending} onSelect={onRetire}>
            <HugeiconsIcon icon={Archive02Icon} strokeWidth={2} />
            Retire…
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Shape({ parameter }: { parameter: Parameter }) {
  return (
    <>
      {typeLabel(parameter.dataType)}
      {parameter.options.length === 0 ? "" : ` · ${parameter.options.join(", ")}`}
    </>
  );
}

function ParameterTableRow(props: RowProps) {
  const { parameter } = props;
  return (
    <TableRow>
      <TableCell className="pl-5 font-medium">
        <span className="flex items-center gap-2">
          {parameter.label}
          {parameter.isSystem ? <Badge variant="outline">Built in</Badge> : null}
        </span>
      </TableCell>
      <TableCell className="max-w-64 truncate text-muted-foreground">
        <Shape parameter={parameter} />
      </TableCell>
      <TableCell className="text-muted-foreground capitalize">{parameter.category}</TableCell>
      <TableCell>
        <VisibleSwitch {...props} />
      </TableCell>
      <TableCell className="pr-5 text-right">
        <RowMenu {...props} />
      </TableCell>
    </TableRow>
  );
}

function ParameterItem(props: RowProps) {
  const { parameter } = props;
  return (
    <Item variant="outline" size="sm" role="listitem">
      <ItemContent>
        <ItemTitle>
          {parameter.label}
          {parameter.isSystem ? <Badge variant="outline">Built in</Badge> : null}
        </ItemTitle>
        <ItemDescription>
          <Shape parameter={parameter} /> · {parameter.category}
        </ItemDescription>
      </ItemContent>
      <ItemActions>
        <VisibleSwitch {...props} />
        <RowMenu {...props} />
      </ItemActions>
    </Item>
  );
}
