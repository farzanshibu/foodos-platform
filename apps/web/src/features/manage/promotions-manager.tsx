/**
 * SOT: promotions-manager, offer-rules, discount-config
 * WHAT   The offers a restaurant runs, and the conditions attached to them.
 * WHY    A promotion here is a RULE, not a discount applied to anything. The catalogue reads
 *        it when it prices a cart, after every line has been priced - which is why a
 *        percentage offer can never re-discount the parts inside a combo.
 * HOW    A table on wide screens, a list of rows on a phone, one data source. Live or paused
 *        is a switch on the row because it is flipped mid-service; deleting is behind the
 *        row's menu and asks first, because a deleted offer takes its coupon codes with it.
 * WHERE  services/crm/src/marketing.handlers.ts, services/catalog/src/quote.handlers.ts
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
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@foodos/ui/field";
import { Gate, useAccess } from "@foodos/ui/gate";
import { Input } from "@foodos/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@foodos/ui/input-group";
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
  Delete02Icon,
  DiscountTag01Icon,
  MoreHorizontalIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";

import { PageShell } from "@/features/manage/page-shell";
import { money } from "@/features/table/money";
import { useTRPC } from "@/trpc/react";

type Restaurant = OutputOf<"restaurant", "read">["items"][number];
type Promotion = OutputOf<"promotion", "read">["items"][number];

const TYPES = [
  { value: "percentage", label: "Percentage off" },
  { value: "fixed", label: "Fixed amount off" },
  { value: "first_order", label: "First order" },
  { value: "happy_hour", label: "Happy hour" },
] as const;

type PromotionType = (typeof TYPES)[number]["value"];

const typeLabel = (type: string): string =>
  TYPES.find((entry) => entry.value === type)?.label ?? type.replace(/_/g, " ");

/** "10% off · minimum ₹500": what the offer is worth, in the words a guest would read. */
function worthOf(promotion: Promotion): string {
  const worth =
    promotion.percentage === null
      ? money(promotion.amountPaise ?? 0)
      : `${String(promotion.percentage)}%`;
  const minimum =
    promotion.conditions.minimumOrderPaise === null
      ? ""
      : ` · minimum ${money(promotion.conditions.minimumOrderPaise)}`;
  return `${worth} off${minimum}`;
}

export function PromotionsManager({ restaurants }: { restaurants: Restaurant[] }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<Promotion | null>(null);

  const promotions = useQuery(
    trpc.promotion.list.queryOptions({ limit: 50, cursor: null, activeOnly: false }),
  );

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: trpc.promotion.list.queryKey() });
  };
  const create = useMutation(
    trpc.promotion.create.mutationOptions({
      onSuccess: (promotion) => {
        setCreating(false);
        refresh();
        toast.success(`${promotion.name} added`);
      },
    }),
  );
  const update = useMutation(trpc.promotion.update.mutationOptions({ onSuccess: refresh }));
  const remove = useMutation(
    trpc.promotion.remove.mutationOptions({
      onSuccess: () => {
        refresh();
        toast.success("Offer deleted");
      },
    }),
  );

  const canCreate = useAccess("promotion", "create").allowed;
  const items = promotions.data?.items ?? [];
  const pending = update.isPending || remove.isPending;

  const rowProps = (promotion: Promotion): RowProps => ({
    promotion,
    pending,
    onToggle: () => {
      update.mutate(
        { id: promotion.id, isActive: !promotion.isActive },
        {
          onSuccess: () => {
            toast.success(
              promotion.isActive ? `${promotion.name} paused` : `${promotion.name} resumed`,
            );
          },
        },
      );
    },
    onDelete: () => {
      setDeleting(promotion);
    },
  });

  const addButton = (
    <Button
      onClick={() => {
        setCreating(true);
      }}
    >
      <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" />
      New offer
    </Button>
  );

  return (
    <PageShell
      title="Promotions"
      description="Offers, and the conditions that decide when they apply."
      action={
        <Gate resource="promotion" operation="create">
          {addButton}
        </Gate>
      }
    >
      <Denial error={creating ? null : create.error} resource="promotion" />
      <Denial error={update.error} resource="promotion" />
      <Denial error={remove.error} resource="promotion" />

      {promotions.data === undefined ? (
        <div className="flex flex-col gap-2">
          {[0, 1, 2].map((index) => (
            <Skeleton key={index} className="h-14 w-full" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <HugeiconsIcon icon={DiscountTag01Icon} strokeWidth={2} />
            </EmptyMedia>
            <EmptyTitle>No offers running</EmptyTitle>
            <EmptyDescription>
              Create one, then attach a code to it on the Coupons screen.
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
                  <TableHead className="pl-5">Offer</TableHead>
                  <TableHead>Worth</TableHead>
                  <TableHead className="text-right">Redeemed</TableHead>
                  <TableHead>Live</TableHead>
                  <TableHead className="w-12 pr-5">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((promotion) => (
                  <PromotionTableRow key={promotion.id} {...rowProps(promotion)} />
                ))}
              </TableBody>
            </Table>
          </Card>
          <ItemGroup className="gap-2 md:hidden">
            {items.map((promotion) => (
              <PromotionItem key={promotion.id} {...rowProps(promotion)} />
            ))}
          </ItemGroup>
        </>
      )}

      <Sheet open={creating} onOpenChange={setCreating}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>New offer</SheetTitle>
            <SheetDescription>
              It applies at checkout as soon as it is saved. Pause it any time from the list.
            </SheetDescription>
          </SheetHeader>
          <CreateForm
            pending={create.isPending}
            ready={restaurants.length > 0}
            error={<Denial error={create.error} resource="promotion" />}
            onCreate={(draft) => {
              const restaurantId = restaurants[0]?.id;
              if (restaurantId === undefined) return;
              create.mutate({
                restaurantId,
                name: draft.name,
                type: draft.type,
                ...(draft.usesPercentage
                  ? { percentage: Math.min(100, Math.max(1, Number(draft.value) || 10)) }
                  : { amountPaise: Math.max(1, Math.round(Number(draft.value) * 100)) }),
                ...(draft.minimum === ""
                  ? {}
                  : {
                      conditions: {
                        minimumOrderPaise: Math.round(Number(draft.minimum) * 100),
                      },
                    }),
              });
            }}
          />
        </SheetContent>
      </Sheet>

      <AlertDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deleting?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              It stops applying straight away, and coupon codes attached to it stop working. To stop
              it for now, pause it instead.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (deleting !== null) remove.mutate({ id: deleting.id });
                setDeleting(null);
              }}
            >
              Delete offer
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageShell>
  );
}

type Draft = {
  name: string;
  type: PromotionType;
  usesPercentage: boolean;
  value: string;
  /** Trimmed; empty means no minimum. */
  minimum: string;
};

const isNumber = (value: string): boolean => value.trim() !== "" && Number.isFinite(Number(value));

/** What is wrong with the draft, field by field. Nothing here changes what is sent. */
function problemsOf(name: string, usesPercentage: boolean, value: string, minimum: string) {
  const amount = Number(value);
  return {
    missingName: name.trim() === "",
    badValue: !isNumber(value) || (usesPercentage ? amount < 1 || amount > 100 : amount <= 0),
    badMinimum: minimum.trim() !== "" && (!isNumber(minimum) || Number(minimum) < 0),
  };
}

function CreateForm({
  pending,
  ready,
  error,
  onCreate,
}: {
  pending: boolean;
  /** False until a restaurant exists to hang the offer on. */
  ready: boolean;
  error: React.ReactNode;
  onCreate: (draft: Draft) => void;
}) {
  const id = useId();
  const [name, setName] = useState("");
  const [type, setType] = useState<PromotionType>("percentage");
  const [value, setValue] = useState("10");
  const [minimum, setMinimum] = useState("");
  const [tried, setTried] = useState(false);

  const usesPercentage = type === "percentage" || type === "happy_hour";
  const { missingName, badValue, badMinimum } = problemsOf(name, usesPercentage, value, minimum);

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        setTried(true);
        if (missingName || badValue || badMinimum) return;
        onCreate({ name: name.trim(), type, usesPercentage, value, minimum: minimum.trim() });
      }}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6">
        {error}
        <FieldGroup>
          <Field data-invalid={tried && missingName}>
            <FieldLabel htmlFor={`${id}-name`}>Name</FieldLabel>
            <Input
              id={`${id}-name`}
              value={name}
              placeholder="Weekday lunch"
              autoComplete="off"
              aria-invalid={tried && missingName}
              onChange={(event) => {
                setName(event.target.value);
              }}
            />
            {tried && missingName ? <FieldError>Give the offer a name.</FieldError> : null}
          </Field>

          <Field>
            <FieldLabel htmlFor={`${id}-type`}>Type</FieldLabel>
            <Select
              items={TYPES.map((entry) => ({ label: entry.label, value: entry.value }))}
              value={type}
              onValueChange={(next) => {
                const chosen = TYPES.find((entry) => entry.value === next);
                if (chosen !== undefined) setType(chosen.value);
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

          <div className="grid grid-cols-2 gap-3">
            <WorthField
              id={`${id}-value`}
              value={value}
              usesPercentage={usesPercentage}
              invalid={tried && badValue}
              onChange={setValue}
            />

            <Field data-invalid={badMinimum}>
              <FieldLabel htmlFor={`${id}-minimum`}>Minimum order</FieldLabel>
              <InputGroup>
                <InputGroupAddon>
                  <InputGroupText>₹</InputGroupText>
                </InputGroupAddon>
                <InputGroupInput
                  id={`${id}-minimum`}
                  value={minimum}
                  inputMode="decimal"
                  placeholder="none"
                  autoComplete="off"
                  aria-invalid={badMinimum}
                  onChange={(event) => {
                    setMinimum(event.target.value);
                  }}
                />
              </InputGroup>
              {badMinimum ? <FieldError>A number, or leave it empty.</FieldError> : null}
            </Field>
          </div>

          {ready ? null : (
            <FieldDescription>
              Create a restaurant first - an offer belongs to one.
            </FieldDescription>
          )}
        </FieldGroup>
      </div>
      <SheetFooter>
        <Button type="submit" size="lg" disabled={pending || !ready}>
          {pending ? (
            <Spinner data-icon="inline-start" />
          ) : (
            <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" />
          )}
          Add offer
        </Button>
        <SheetClose render={<Button variant="outline" size="lg" />}>Cancel</SheetClose>
      </SheetFooter>
    </form>
  );
}

/** Percent or rupees, depending on the type: the unit sits in the box, not in the label. */
function WorthField({
  id,
  value,
  usesPercentage,
  invalid,
  onChange,
}: {
  id: string;
  value: string;
  usesPercentage: boolean;
  invalid: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <Field data-invalid={invalid}>
      <FieldLabel htmlFor={id}>{usesPercentage ? "Percent off" : "Amount off"}</FieldLabel>
      <InputGroup>
        {usesPercentage ? null : (
          <InputGroupAddon>
            <InputGroupText>₹</InputGroupText>
          </InputGroupAddon>
        )}
        <InputGroupInput
          id={id}
          value={value}
          inputMode="decimal"
          autoComplete="off"
          aria-invalid={invalid}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
        {usesPercentage ? (
          <InputGroupAddon align="inline-end">
            <InputGroupText>%</InputGroupText>
          </InputGroupAddon>
        ) : null}
      </InputGroup>
      {invalid ? (
        <FieldError>{usesPercentage ? "Between 1 and 100." : "More than nothing."}</FieldError>
      ) : null}
    </Field>
  );
}

type RowProps = {
  promotion: Promotion;
  pending: boolean;
  onToggle: () => void;
  onDelete: () => void;
};

function LiveSwitch({ promotion, pending, onToggle }: RowProps) {
  const canUpdate = useAccess("promotion", "update").allowed;
  return (
    <Switch
      aria-label={`${promotion.name} is live`}
      checked={promotion.isActive}
      disabled={!canUpdate || pending}
      onCheckedChange={onToggle}
    />
  );
}

function RowMenu({ promotion, pending, onDelete }: RowProps) {
  const canDelete = useAccess("promotion", "delete").allowed;
  if (!canDelete) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon" aria-label={`More for ${promotion.name}`} />}
      >
        <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={2} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuGroup>
          <DropdownMenuItem variant="destructive" disabled={pending} onSelect={onDelete}>
            <HugeiconsIcon icon={Delete02Icon} strokeWidth={2} />
            Delete…
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function StateBadge({ promotion }: { promotion: Promotion }) {
  return (
    <Badge variant={promotion.isActive ? "success" : "outline"}>
      {promotion.isActive ? "Live" : "Paused"}
    </Badge>
  );
}

function PromotionTableRow(props: RowProps) {
  const { promotion } = props;
  return (
    <TableRow>
      <TableCell className="pl-5">
        <span className="flex flex-col">
          <span className="font-medium">{promotion.name}</span>
          <span className="text-muted-foreground text-xs">{typeLabel(promotion.type)}</span>
        </span>
      </TableCell>
      <TableCell className="text-muted-foreground">{worthOf(promotion)}</TableCell>
      <TableCell className="text-right tabular-nums">{promotion.redemptionCount}</TableCell>
      <TableCell>
        <span className="flex items-center gap-2">
          <LiveSwitch {...props} />
          <StateBadge promotion={promotion} />
        </span>
      </TableCell>
      <TableCell className="pr-5 text-right">
        <RowMenu {...props} />
      </TableCell>
    </TableRow>
  );
}

function PromotionItem(props: RowProps) {
  const { promotion } = props;
  return (
    <Item variant="outline" size="sm" role="listitem">
      <ItemContent>
        <ItemTitle>
          {promotion.name}
          <StateBadge promotion={promotion} />
        </ItemTitle>
        <ItemDescription>
          {worthOf(promotion)} · {String(promotion.redemptionCount)} redeemed
        </ItemDescription>
      </ItemContent>
      <ItemActions>
        <LiveSwitch {...props} />
        <RowMenu {...props} />
      </ItemActions>
    </Item>
  );
}
