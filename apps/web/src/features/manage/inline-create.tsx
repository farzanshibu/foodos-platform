/**
 * SOT: inline-create, manage-create-row, list-row, list-card, data-list, row-actions, confirm-destructive, availability-switch, form-sheet, option-select, search-field, list-skeleton
 * WHAT   The shapes every management screen is made of: a row that creates one thing, a
 *        side panel for a longer form, a list that is a table on a laptop and a stack of
 *        rows on a phone, the menu of actions on each row, the confirmation before a delete
 *        and the switch that takes something off the menu.
 * WHY    Fourteen screens that each invent their own create form is fourteen chances for one
 *        to forget the plan gate or put the delete button somewhere new. These are composed
 *        with slots rather than configured with props, so a screen that needs something
 *        unusual passes a node instead of growing a boolean here.
 * WHY    A list is one card with divided rows, not a card per row. A bordered box per item
 *        is a wall of identical cards with a gap between each, slower to scan and taller to
 *        scroll. On a laptop the same rows are a table, because columns are what make fifty
 *        prices comparable at a glance; on a phone a table scrolls sideways, so <DataList>
 *        renders the row as an <Item> instead. The switch is CSS so both renders agree.
 * WHY    <AvailabilitySwitch> moves the moment it is tapped and moves back if the server
 *        refuses. During service somebody takes a dish off between two orders; a switch that
 *        waits a round trip before it moves gets tapped twice.
 * WHY    `<Field>`, `<ListCard>` and `<ListRow>` are the older label-wrapping and divided-list
 *        shapes, kept for screens not yet on <FieldGroup> / <DataList>. New code uses Input /
 *        Select with FieldLabel htmlFor, and <DataList>.
 * WHERE  apps/web/src/features/manage/*, packages/ui/src/components/ui/*
 */
"use client";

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
import { Button } from "@foodos/ui/button";
import { Card, CardContent } from "@foodos/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@foodos/ui/dropdown-menu";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@foodos/ui/input-group";
import { ItemGroup } from "@foodos/ui/item";
import { cn } from "@foodos/ui/lib/utils";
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
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@foodos/ui/table";
import { Cancel01Icon, MoreHorizontalIcon, Search01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Fragment, useState } from "react";

/**
 * A quick create: the fields and the button on one line. Pass `onSubmit` and it becomes a
 * form, so Enter in the last box creates the thing instead of doing nothing.
 */
export function CreateRow({
  children,
  onSubmit,
}: {
  children: React.ReactNode;
  onSubmit?: () => void;
}) {
  const layout = "flex flex-wrap items-end gap-3";
  return (
    <Card size="sm">
      <CardContent>
        {onSubmit === undefined ? (
          <div className={layout}>{children}</div>
        ) : (
          <form
            className={layout}
            onSubmit={(event) => {
              event.preventDefault();
              onSubmit();
            }}
          >
            {children}
          </form>
        )}
      </CardContent>
    </Card>
  );
}

export function Field({
  label,
  width = "flex-1 min-w-40",
  children,
}: {
  label: string;
  width?: string;
  children: React.ReactNode;
}) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the control arrives through the children slot and the rule cannot see it statically; every caller passes exactly one input, select or textarea, and wrapping it is what associates the two
    <label className={cn("flex flex-col gap-2", width)}>
      <span className="font-medium text-foreground text-sm leading-snug">{label}</span>
      {children}
    </label>
  );
}

/**
 * The card a run of <ListRow> lives in. Rows are separated by a rule and the card owns the
 * border, so a fifty-item list is one boundary rather than fifty. An empty list should
 * render <Empty> instead of an empty card.
 */
export function ListCard({ children }: { children: React.ReactNode }) {
  return (
    <Card className="py-0">
      {/* The divider lives on the list element the caller passes, not here: `divide-y`
          only reaches direct children, and the caller's <ul> is what actually holds the
          rows. */}
      <CardContent className="px-0 [&>ul]:divide-y [&>ul]:divide-border">{children}</CardContent>
    </Card>
  );
}

export function ListRow({
  title,
  subtitle,
  meta,
  actions,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  meta?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 transition-colors duration-150 hover:bg-muted/50">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="truncate font-medium text-foreground text-sm">{title}</p>
        {subtitle === undefined ? null : (
          <div className="truncate text-muted-foreground text-sm">{subtitle}</div>
        )}
      </div>
      {meta}
      {actions === undefined ? null : (
        <div className="flex shrink-0 items-center gap-2">{actions}</div>
      )}
    </div>
  );
}

/** One column of a <DataList>. `className` is for width and alignment only. */
export type DataColumn<T> = {
  readonly key: string;
  readonly header: React.ReactNode;
  readonly cell: (row: T) => React.ReactNode;
  readonly className?: string;
};

/**
 * A table on a laptop, a stack of <Item> rows on a phone - the same rows either way.
 * `item` renders one row for the phone; compose it from Item, ItemContent and ItemActions.
 */
export function DataList<T>({
  rows,
  rowKey,
  columns,
  item,
  caption,
}: {
  rows: readonly T[];
  rowKey: (row: T) => string;
  columns: readonly DataColumn<T>[];
  item: (row: T) => React.ReactNode;
  /** Read to screen readers as the table's name. */
  caption: string;
}) {
  return (
    <>
      <Card className="hidden py-0 md:flex">
        <Table>
          <TableCaption className="sr-only">{caption}</TableCaption>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              {columns.map((column) => (
                <TableHead
                  key={column.key}
                  className={cn("first:pl-4 last:pr-4", column.className)}
                >
                  {column.header}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={rowKey(row)}>
                {columns.map((column) => (
                  <TableCell
                    key={column.key}
                    className={cn("py-2.5 first:pl-4 last:pr-4", column.className)}
                  >
                    {column.cell(row)}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
      <ItemGroup aria-label={caption} className="gap-2 md:hidden">
        {rows.map((row) => (
          <Fragment key={rowKey(row)}>{item(row)}</Fragment>
        ))}
      </ItemGroup>
    </>
  );
}

/** A few rows of placeholder while a list loads, at the height the real rows will be. */
export function ListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <Card className="py-0" aria-busy="true" aria-label="Loading">
      <CardContent className="flex flex-col gap-3 px-4 py-4">
        {Array.from({ length: rows }, (_, index) => `placeholder-${String(index)}`).map((key) => (
          <Skeleton key={key} className="h-10 w-full" />
        ))}
      </CardContent>
    </Card>
  );
}

/** The "…" on a row. Children are DropdownMenuGroup / DropdownMenuItem. */
export function RowActions({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label={label} />}>
        <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={2} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-44">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Which row a confirmation is about, kept apart from whether it is open, so the dialog's
 * copy does not go blank while it animates out.
 */
export function useConfirm<T>() {
  const [target, setTarget] = useState<T | null>(null);
  const [open, setOpen] = useState(false);
  return {
    target,
    open,
    setOpen,
    ask: (next: T) => {
      setTarget(next);
      setOpen(true);
    },
  };
}

/**
 * "Delete this?" before anything that cannot be undone. Stays open with a spinner while
 * the request runs; the caller closes it when the mutation settles.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = "Delete",
  pending = false,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel?: string;
  pending?: boolean;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
      }}
    >
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" disabled={pending} onClick={onConfirm}>
            {pending ? <Spinner data-icon="inline-start" /> : null}
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/**
 * On / off that answers the tap at once. `onCheckedChange` returns the request; a rejection
 * puts the switch back (the screen's <Denial> says why). The override is dropped as soon as
 * the server's value agrees with it, so a refetch never makes it flicker.
 */
export function AvailabilitySwitch({
  id,
  checked,
  onCheckedChange,
  label,
  disabled = false,
}: {
  /** For a visible <Label htmlFor>; `label` still names it for screen readers. */
  id?: string;
  checked: boolean;
  onCheckedChange: (next: boolean) => Promise<unknown>;
  /** The accessible name, e.g. "Paneer tikka on the menu". */
  label: string;
  disabled?: boolean;
}) {
  const [optimistic, setOptimistic] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  if (optimistic !== null && !busy && optimistic === checked) setOptimistic(null);

  return (
    <Switch
      {...(id === undefined ? {} : { id })}
      aria-label={label}
      aria-busy={busy}
      checked={optimistic ?? checked}
      disabled={disabled}
      onCheckedChange={(next) => {
        if (busy) return;
        setOptimistic(next);
        setBusy(true);
        void onCheckedChange(next)
          .catch(() => {
            setOptimistic(null);
          })
          .finally(() => {
            setBusy(false);
          });
      }}
    />
  );
}

export type Option = { readonly value: string; readonly label: string };

/** A labelled pick-one from data. "" means nothing chosen yet. */
export function OptionSelect({
  id,
  value,
  onValueChange,
  options,
  placeholder = "Choose…",
  label,
  invalid = false,
  disabled = false,
  className,
}: {
  id?: string;
  value: string;
  onValueChange: (value: string) => void;
  options: readonly Option[];
  placeholder?: string;
  /** The accessible name when no <FieldLabel> points at `id`. */
  label?: string;
  invalid?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <Select
      items={[...options]}
      value={value === "" ? null : value}
      placeholder={placeholder}
      disabled={disabled}
      onValueChange={(next) => {
        onValueChange(typeof next === "string" ? next : "");
      }}
    >
      <SelectTrigger
        className={cn("w-full", className)}
        aria-invalid={invalid}
        {...(id === undefined ? {} : { id })}
        {...(label === undefined ? {} : { "aria-label": label })}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

/** A search box with the magnifier in it and a clear button once something is typed. */
export function SearchField({
  value,
  onValueChange,
  placeholder,
  label,
  className,
}: {
  value: string;
  onValueChange: (value: string) => void;
  placeholder: string;
  label: string;
  className?: string;
}) {
  return (
    <InputGroup className={cn("w-full sm:max-w-xs", className)}>
      <InputGroupAddon>
        <HugeiconsIcon icon={Search01Icon} strokeWidth={2} />
      </InputGroupAddon>
      <InputGroupInput
        type="search"
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(event) => {
          onValueChange(event.target.value);
        }}
      />
      {value === "" ? null : (
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            size="icon-xs"
            aria-label="Clear search"
            onClick={() => {
              onValueChange("");
            }}
          >
            <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} />
          </InputGroupButton>
        </InputGroupAddon>
      )}
    </InputGroup>
  );
}

/**
 * A longer create or edit form, in a panel from the side rather than pushed in above the
 * list. The footer holds Cancel and whatever `submit` is - normally a type="submit" button,
 * so Enter in any field submits.
 */
export function FormSheet({
  open,
  onOpenChange,
  title,
  description,
  onSubmit,
  submit,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  onSubmit: () => void;
  submit: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
      }}
    >
      <SheetContent className="w-full data-[side=right]:sm:max-w-lg">
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit();
          }}
        >
          <SheetHeader className="border-b pr-14">
            <SheetTitle>{title}</SheetTitle>
            {description === undefined ? null : <SheetDescription>{description}</SheetDescription>}
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto p-6">{children}</div>
          <SheetFooter className="flex-row justify-end border-t">
            <SheetClose render={<Button type="button" variant="outline" />}>Cancel</SheetClose>
            {submit}
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}
