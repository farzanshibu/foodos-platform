/**
 * SOT: request-types-manager, form-builder, request-config
 * WHAT   Where "request a charger" gets invented, form and all.
 * WHY    This screen is the other half of the server-driven form. What somebody builds here
 *        is data - a row with a JSON form on it - so the moment it is saved it is on every
 *        phone in the building. There is no deploy, no client release, and no code anywhere
 *        that knows what a charger is.
 * HOW    The field types offered are the closed union the contract publishes, so a field
 *        that can be built here is one the customer app is guaranteed to be able to draw.
 *        Building one happens in a side sheet so the list of what guests can already ask for
 *        stays beside it; turning one on or off is a switch on its row.
 * NOTE   The icon names the contract publishes are drawn through REQUEST_GLYPH, the same map
 *        the guest's request list uses, so the picker previews exactly what diners will see.
 * WHERE  packages/contracts/src/resources/requests.contract.ts, apps/web/src/features/table/request-form.tsx,
 *        apps/web/src/features/requests/request-glyph.ts
 */
"use client";

import {
  type OutputOf,
  REQUEST_COLORS,
  REQUEST_DESTINATIONS,
  REQUEST_ICONS,
  type RequestFormField,
} from "@foodos/contracts";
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
  ItemMedia,
  ItemTitle,
} from "@foodos/ui/item";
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
import { Spinner } from "@foodos/ui/spinner";
import { Switch } from "@foodos/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@foodos/ui/table";
import { toast } from "@foodos/ui/toast";
import { ToggleGroup, ToggleGroupItem } from "@foodos/ui/toggle-group";
import { Add01Icon, Delete02Icon, Notification01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { PageShell } from "@/features/manage/page-shell";
import { REQUEST_GLYPH } from "@/features/requests/request-glyph";
import { useTRPC } from "@/trpc/react";

type Restaurant = OutputOf<"restaurant", "read">["items"][number];
type RequestType = OutputOf<"requestType", "read">["items"][number];
type RequestIcon = (typeof REQUEST_ICONS)[number];
type RequestColor = (typeof REQUEST_COLORS)[number];
type Destination = (typeof REQUEST_DESTINATIONS)[number];
type FieldType = RequestFormField["type"];

/** The contract's form controls, in the words somebody building a form would use. */
const FIELD_TYPES = [
  { value: "text", label: "Short answer" },
  { value: "textarea", label: "Long answer" },
  { value: "number", label: "Number" },
  { value: "select", label: "One choice" },
  { value: "multi_select", label: "Several choices" },
  { value: "toggle", label: "Yes or no" },
  { value: "rating", label: "Rating" },
  { value: "phone", label: "Phone number" },
] as const satisfies readonly { value: FieldType; label: string }[];

/** The contract allows twelve questions per form. */
const MAX_FIELDS = 12;

/** Theme tokens to a swatch. The server names a token; it never sends a colour. */
const SWATCH = {
  brand: "bg-primary",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-destructive",
  neutral: "bg-muted-foreground",
} as const satisfies Record<RequestColor, string>;

const slugify = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 40);

const fieldTypeLabel = (type: FieldType): string =>
  FIELD_TYPES.find((entry) => entry.value === type)?.label ?? type;

/** Readable icon names for the picker: "battery-charging" becomes "Battery charging". */
const iconLabel = (icon: RequestIcon): string => {
  const words = icon.replace(/-\d+$/, "").replace(/-/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export function RequestTypesManager({
  restaurants,
  initialTypes,
}: {
  restaurants: Restaurant[];
  initialTypes: RequestType[];
}) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);

  const types = useQuery(
    trpc.requestType.list.queryOptions(
      { limit: 50, cursor: null, activeOnly: false },
      { initialData: { items: initialTypes, nextCursor: null } },
    ),
  );

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: trpc.requestType.list.queryKey() });
  };

  const create = useMutation(
    trpc.requestType.create.mutationOptions({
      onSuccess: (type) => {
        setCreating(false);
        refresh();
        toast.success(`${type.name} is on every table`);
      },
    }),
  );
  const update = useMutation(trpc.requestType.update.mutationOptions({ onSuccess: refresh }));

  const canCreate = useAccess("requestType", "create").allowed;
  const items = types.data.items;

  const rowProps = (type: RequestType): RowProps => ({
    type,
    pending: update.isPending,
    onToggle: () => {
      update.mutate(
        {
          id: type.id,
          icon: type.icon,
          color: type.color,
          destination: type.destination,
          formSchema: type.formSchema,
          slaMinutes: type.slaMinutes,
          requiresPlace: type.requiresPlace,
          allowedOnlyDuringActiveOrder: type.allowedOnlyDuringActiveOrder,
          sortOrder: type.sortOrder,
          isActive: !type.isActive,
        },
        {
          onSuccess: () => {
            toast.success(type.isActive ? `${type.name} turned off` : `${type.name} turned on`);
          },
        },
      );
    },
  });

  const addButton = (
    <Button
      onClick={() => {
        setCreating(true);
      }}
    >
      <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" />
      New request type
    </Button>
  );

  return (
    <PageShell
      title="Request types"
      description="What a guest can ask for. Save one and it is on every table immediately."
      action={
        <Gate resource="requestType" operation="create">
          {addButton}
        </Gate>
      }
    >
      <Denial error={creating ? null : create.error} resource="requestType" />
      <Denial error={update.error} resource="requestType" />

      {items.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <HugeiconsIcon icon={Notification01Icon} strokeWidth={2} />
            </EmptyMedia>
            <EmptyTitle>Nothing to request yet</EmptyTitle>
            <EmptyDescription>
              Call a waiter, request water, ask for the bill — build the ones your guests need.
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
                  <TableHead className="pl-5">Request</TableHead>
                  <TableHead>Goes to</TableHead>
                  <TableHead>Answer within</TableHead>
                  <TableHead>Questions</TableHead>
                  <TableHead className="pr-5">On</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((type) => (
                  <TypeTableRow key={type.id} {...rowProps(type)} />
                ))}
              </TableBody>
            </Table>
          </Card>
          <ItemGroup className="gap-2 md:hidden">
            {items.map((type) => (
              <TypeItem key={type.id} {...rowProps(type)} />
            ))}
          </ItemGroup>
        </>
      )}

      <Sheet open={creating} onOpenChange={setCreating}>
        <SheetContent className="sm:max-w-lg">
          <SheetHeader>
            <SheetTitle>New request type</SheetTitle>
            <SheetDescription>
              Guests see it as a card on their table as soon as it is saved.
            </SheetDescription>
          </SheetHeader>
          <CreateForm
            pending={create.isPending}
            ready={restaurants.length > 0}
            error={<Denial error={create.error} resource="requestType" />}
            onCreate={(draft) => {
              const restaurantId = restaurants[0]?.id;
              if (restaurantId === undefined) return;
              create.mutate({
                restaurantId,
                key: slugify(draft.name),
                name: draft.name,
                icon: draft.icon,
                color: draft.color,
                destination: draft.destination,
                slaMinutes: Math.min(120, Math.max(1, Number(draft.sla) || 5)),
                requiresPlace: true,
                allowedOnlyDuringActiveOrder: false,
                formSchema: { version: 1, fields: draft.fields },
                sortOrder: items.length,
                ...(draft.message === "" ? {} : { successMessage: draft.message }),
              });
            }}
          />
        </SheetContent>
      </Sheet>
    </PageShell>
  );
}

type Draft = {
  name: string;
  icon: RequestIcon;
  color: RequestColor;
  destination: Destination;
  sla: string;
  /** Trimmed; empty means the default message. */
  message: string;
  fields: RequestFormField[];
};

/** A key no other question on this form already has. */
function freeKey(fields: readonly RequestFormField[]): string {
  let index = fields.length + 1;
  while (fields.some((field) => field.key === `field_${String(index)}`)) index += 1;
  return `field_${String(index)}`;
}

function newField(type: FieldType, key: string): RequestFormField {
  const base = { key, label: "New question", required: false };
  switch (type) {
    case "select":
    case "multi_select":
      return { ...base, type, options: ["Option one", "Option two"] };
    case "rating":
      return { ...base, type, scale: 5 };
    default:
      return { ...base, type };
  }
}

function CreateForm({
  pending,
  ready,
  error,
  onCreate,
}: {
  pending: boolean;
  ready: boolean;
  error: React.ReactNode;
  onCreate: (draft: Draft) => void;
}) {
  const id = useId();
  const [name, setName] = useState("");
  const [icon, setIcon] = useState<RequestIcon>("bell");
  const [color, setColor] = useState<RequestColor>("brand");
  const [destination, setDestination] = useState<Destination>("waiter");
  const [sla, setSla] = useState("5");
  const [message, setMessage] = useState("");
  const [fields, setFields] = useState<RequestFormField[]>([]);
  const [tried, setTried] = useState(false);

  const missingName = name.trim() === "";
  const minutes = Number(sla);
  const badSla = sla.trim() !== "" && (!Number.isFinite(minutes) || minutes < 1 || minutes > 120);

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        setTried(true);
        if (missingName || badSla) return;
        onCreate({
          name: name.trim(),
          icon,
          color,
          destination,
          sla,
          message: message.trim(),
          fields,
        });
      }}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6">
        {error}
        <FieldGroup>
          <Field data-invalid={tried && missingName}>
            <FieldLabel htmlFor={`${id}-name`}>What is it called?</FieldLabel>
            <Input
              id={`${id}-name`}
              value={name}
              placeholder="Request a charger"
              autoComplete="off"
              aria-invalid={tried && missingName}
              onChange={(event) => {
                setName(event.target.value);
              }}
            />
            {tried && missingName ? (
              <FieldError>Give it a name guests will read.</FieldError>
            ) : null}
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field>
              <FieldLabel htmlFor={`${id}-icon`}>Icon</FieldLabel>
              <IconSelect id={`${id}-icon`} value={icon} onChange={setIcon} />
            </Field>
            <Field data-invalid={badSla}>
              <FieldLabel htmlFor={`${id}-sla`}>Answer within</FieldLabel>
              <InputGroup>
                <InputGroupInput
                  id={`${id}-sla`}
                  value={sla}
                  inputMode="numeric"
                  autoComplete="off"
                  aria-invalid={badSla}
                  onChange={(event) => {
                    setSla(event.target.value);
                  }}
                />
                <InputGroupAddon align="inline-end">
                  <InputGroupText>min</InputGroupText>
                </InputGroupAddon>
              </InputGroup>
              {badSla ? <FieldError>Between 1 and 120 minutes.</FieldError> : null}
            </Field>
          </div>

          <Field>
            <FieldTitle id={`${id}-colour`}>Colour</FieldTitle>
            <ToggleGroup
              variant="outline"
              aria-labelledby={`${id}-colour`}
              deselectable={false}
              className="flex-wrap"
              value={[color]}
              onValueChange={(next) => {
                const chosen = REQUEST_COLORS.find((entry) => entry === next[0]);
                if (chosen !== undefined) setColor(chosen);
              }}
            >
              {REQUEST_COLORS.map((entry) => (
                <ToggleGroupItem key={entry} value={entry} className="capitalize">
                  <span aria-hidden="true" className={cn("size-3 rounded-full", SWATCH[entry])} />
                  {entry}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </Field>

          <Field>
            <FieldTitle id={`${id}-destination`}>Goes to</FieldTitle>
            <ToggleGroup
              variant="outline"
              aria-labelledby={`${id}-destination`}
              deselectable={false}
              className="flex-wrap"
              value={[destination]}
              onValueChange={(next) => {
                const chosen = REQUEST_DESTINATIONS.find((entry) => entry === next[0]);
                if (chosen !== undefined) setDestination(chosen);
              }}
            >
              {REQUEST_DESTINATIONS.map((entry) => (
                <ToggleGroupItem key={entry} value={entry} className="capitalize">
                  {entry}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </Field>

          <Field>
            <FieldLabel htmlFor={`${id}-message`}>What we say back</FieldLabel>
            <Input
              id={`${id}-message`}
              value={message}
              placeholder="Charger is on the way!"
              autoComplete="off"
              onChange={(event) => {
                setMessage(event.target.value);
              }}
            />
            <FieldDescription>Optional. Shown to the guest once they send it.</FieldDescription>
          </Field>

          <QuestionsBuilder fields={fields} onChange={setFields} />

          {ready ? null : (
            <FieldDescription>
              Create a restaurant first - a request type belongs to one.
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
          Add request type
        </Button>
        <SheetClose render={<Button variant="outline" size="lg" />}>Cancel</SheetClose>
      </SheetFooter>
    </form>
  );
}

function IconSelect({
  id,
  value,
  onChange,
}: {
  id: string;
  value: RequestIcon;
  onChange: (icon: RequestIcon) => void;
}) {
  return (
    <Select
      items={REQUEST_ICONS.map((entry) => ({ label: iconLabel(entry), value: entry }))}
      value={value}
      onValueChange={(next) => {
        const chosen = REQUEST_ICONS.find((entry) => entry === next);
        if (chosen !== undefined) onChange(chosen);
      }}
    >
      <SelectTrigger id={id} className="w-full">
        <HugeiconsIcon icon={REQUEST_GLYPH[value]} strokeWidth={2} />
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {REQUEST_ICONS.map((entry) => (
            <SelectItem key={entry} value={entry}>
              <HugeiconsIcon icon={REQUEST_GLYPH[entry]} strokeWidth={2} />
              {iconLabel(entry)}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

/** The questions the guest answers, rendered on their phone exactly as built here. */
function QuestionsBuilder({
  fields,
  onChange,
}: {
  fields: RequestFormField[];
  onChange: (fields: RequestFormField[]) => void;
}) {
  const id = useId();
  const full = fields.length >= MAX_FIELDS;

  return (
    <FieldSet>
      <FieldLegend variant="label">Questions to ask</FieldLegend>
      <FieldDescription>
        Optional, and rendered on the guest&apos;s phone exactly as built here.
      </FieldDescription>

      {fields.length === 0 ? null : (
        <ItemGroup className="gap-2">
          {fields.map((field, index) => (
            <Item key={field.key} variant="outline" size="xs" role="listitem">
              <ItemContent className="min-w-40">
                <Input
                  aria-label={`Question ${String(index + 1)}`}
                  value={field.label}
                  autoComplete="off"
                  onChange={(event) => {
                    const label = event.target.value;
                    onChange(
                      fields.map((entry, position) =>
                        position === index ? { ...entry, label } : entry,
                      ),
                    );
                  }}
                />
              </ItemContent>
              <ItemActions>
                <Badge variant="outline">{fieldTypeLabel(field.type)}</Badge>
                <Field orientation="horizontal" className="w-auto gap-2">
                  <Switch
                    id={`${id}-required-${field.key}`}
                    size="sm"
                    checked={field.required}
                    onCheckedChange={(required) => {
                      onChange(
                        fields.map((entry, position) =>
                          position === index ? { ...entry, required } : entry,
                        ),
                      );
                    }}
                  />
                  <FieldLabel htmlFor={`${id}-required-${field.key}`} className="font-normal">
                    Required
                  </FieldLabel>
                </Field>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove question ${String(index + 1)}`}
                  onClick={() => {
                    onChange(fields.filter((_, position) => position !== index));
                  }}
                >
                  <HugeiconsIcon icon={Delete02Icon} strokeWidth={2} />
                </Button>
              </ItemActions>
            </Item>
          ))}
        </ItemGroup>
      )}

      <DropdownMenu>
        <DropdownMenuTrigger
          disabled={full}
          render={<Button variant="outline" className="w-fit" />}
        >
          <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" />
          {full ? `${String(MAX_FIELDS)} questions is the most` : "Add a question"}
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuGroup>
            {FIELD_TYPES.map((entry) => (
              <DropdownMenuItem
                key={entry.value}
                onSelect={() => {
                  onChange([...fields, newField(entry.value, freeKey(fields))]);
                }}
              >
                {entry.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </FieldSet>
  );
}

type RowProps = {
  type: RequestType;
  pending: boolean;
  onToggle: () => void;
};

function OnSwitch({ type, pending, onToggle }: RowProps) {
  const canUpdate = useAccess("requestType", "update").allowed;
  return (
    <Switch
      aria-label={`${type.name} is on`}
      checked={type.isActive}
      disabled={!canUpdate || pending}
      onCheckedChange={onToggle}
    />
  );
}

function TypeIcon({ type }: { type: RequestType }) {
  return (
    <span className="relative flex size-8 shrink-0 items-center justify-center rounded-xl bg-muted">
      <HugeiconsIcon icon={REQUEST_GLYPH[type.icon]} strokeWidth={2} className="size-4" />
      <span
        aria-hidden="true"
        className={cn(
          "absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ring-card",
          SWATCH[type.color],
        )}
      />
    </span>
  );
}

const questionsOf = (type: RequestType): string => {
  const count = type.formSchema.fields.length;
  return count === 0 ? "None" : `${String(count)} question${count === 1 ? "" : "s"}`;
};

function TypeTableRow(props: RowProps) {
  const { type } = props;
  return (
    <TableRow>
      <TableCell className="pl-5">
        <span className="flex items-center gap-3">
          <TypeIcon type={type} />
          <span className="font-medium">{type.name}</span>
          {type.isActive ? null : <Badge variant="outline">Off</Badge>}
        </span>
      </TableCell>
      <TableCell className="text-muted-foreground capitalize">{type.destination}</TableCell>
      <TableCell className="text-muted-foreground tabular-nums">{type.slaMinutes} min</TableCell>
      <TableCell className="text-muted-foreground">{questionsOf(type)}</TableCell>
      <TableCell className="pr-5">
        <OnSwitch {...props} />
      </TableCell>
    </TableRow>
  );
}

function TypeItem(props: RowProps) {
  const { type } = props;
  return (
    <Item variant="outline" size="sm" role="listitem">
      <ItemMedia>
        <TypeIcon type={type} />
      </ItemMedia>
      <ItemContent>
        <ItemTitle>
          {type.name}
          {type.isActive ? null : <Badge variant="outline">Off</Badge>}
        </ItemTitle>
        <ItemDescription>
          Goes to {type.destination} · within {type.slaMinutes} min · {questionsOf(type)}
        </ItemDescription>
      </ItemContent>
      <ItemActions>
        <OnSwitch {...props} />
      </ItemActions>
    </Item>
  );
}
