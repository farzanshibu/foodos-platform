/**
 * SOT: server-driven-form, generic-form-renderer, request-form-fields, rating-toggle
 * WHAT   Renders a form from a schema the server sent, and knows nothing else.
 * WHY    This file is the point of the whole request feature. There is no branch anywhere in
 *        it on which request type is being filled in - no `if (key === "charger")`, no list of
 *        known forms. A restaurant adding "request a high chair" this afternoon gets a working
 *        form on every phone in the room without anybody shipping a client.
 * HOW    One case per FIELD TYPE, which is a closed union in the contract. A field type the
 *        renderer cannot draw is one the configuration UI cannot store. `missingField` states
 *        the required-field rule up front so the sheet can point at the gap; the service
 *        checks the same data against the current schema anyway.
 * HOW    The renderer's own words - "(optional)", "This one is needed.", the star names - are
 *        in the diner's language; the labels, help and options came from the restaurant and
 *        are shown as it typed them.
 * WHERE  packages/contracts/src/resources/requests.contract.ts, services/requests/src/form.ts
 */
"use client";

import type { RequestFormField } from "@foodos/contracts";
import { Checkbox } from "@foodos/ui/checkbox";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@foodos/ui/field";
import { Input } from "@foodos/ui/input";
import { cn } from "@foodos/ui/lib/utils";
import { RadioGroup, RadioGroupItem } from "@foodos/ui/radio-group";
import { Switch } from "@foodos/ui/switch";
import { Textarea } from "@foodos/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@foodos/ui/toggle-group";
import { StarIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";

import { ChoiceOption } from "@/features/table/drawer-parts";
import { useCopy } from "@/features/table/i18n/locale-provider";

export type FormValue = string | number | boolean | string[];

/** True when a required field has nothing in it that the service would accept as an answer. */
function isMissing(field: RequestFormField, value: FormValue | undefined): boolean {
  if (!field.required) return false;
  switch (field.type) {
    case "text":
    case "phone":
    case "textarea":
    case "select":
      return typeof value !== "string" || value.trim() === "";
    case "number":
      return typeof value !== "number" || Number.isNaN(value);
    case "rating":
      return typeof value !== "number" || value < 1;
    case "toggle":
      return value !== true;
    case "multi_select":
      return !Array.isArray(value) || value.length < Math.max(1, field.minSelections ?? 1);
  }
}

/** The first required field still empty, so the sheet can say which one before sending. */
export function missingField(
  fields: readonly RequestFormField[],
  values: Record<string, FormValue>,
): RequestFormField | undefined {
  return fields.find((field) => isMissing(field, values[field.key]));
}

export function RequestFormFields({
  fields,
  values,
  showErrors,
  onChange,
}: {
  fields: readonly RequestFormField[];
  values: Record<string, FormValue>;
  /** Marks empty required fields - once somebody has tried to send, not before. */
  showErrors: boolean;
  /** `undefined` clears the answer, so an emptied number is absent rather than zero. */
  onChange: (key: string, value: FormValue | undefined) => void;
}) {
  return (
    <FieldGroup>
      {fields.map((field) => (
        <FormField
          key={field.key}
          field={field}
          value={values[field.key]}
          invalid={showErrors && isMissing(field, values[field.key])}
          onChange={onChange}
        />
      ))}
    </FieldGroup>
  );
}

function Optional({ field }: { field: RequestFormField }) {
  const { t } = useCopy();
  return field.required ? null : (
    <span className="font-normal text-muted-foreground">{t("common.optional")}</span>
  );
}

type FieldProps<T extends RequestFormField["type"]> = {
  field: Extract<RequestFormField, { type: T }>;
  value: FormValue | undefined;
  invalid: boolean;
  onChange: (key: string, value: FormValue | undefined) => void;
};

/** One case per field type, each drawn by its own small component. */
function FormField(props: {
  field: RequestFormField;
  value: FormValue | undefined;
  invalid: boolean;
  onChange: (key: string, value: FormValue | undefined) => void;
}) {
  const { field, value, invalid, onChange } = props;
  switch (field.type) {
    case "text":
    case "phone":
    case "number":
      return <InputField field={field} value={value} invalid={invalid} onChange={onChange} />;
    case "textarea":
      return <TextareaField field={field} value={value} invalid={invalid} onChange={onChange} />;
    case "toggle":
      return <ToggleField field={field} value={value} invalid={invalid} onChange={onChange} />;
    case "rating":
      return <RatingField field={field} value={value} invalid={invalid} onChange={onChange} />;
    case "select":
      return <SelectField field={field} value={value} invalid={invalid} onChange={onChange} />;
    case "multi_select":
      return <MultiField field={field} value={value} invalid={invalid} onChange={onChange} />;
  }
}

const idOf = (field: RequestFormField) => `request-field-${field.key}`;

function Help({ field }: { field: RequestFormField }) {
  return field.help === undefined ? null : <FieldDescription>{field.help}</FieldDescription>;
}

function Needed({ invalid }: { invalid: boolean }) {
  const { t } = useCopy();
  return invalid ? <FieldError>{t("form.needed")}</FieldError> : null;
}

function InputField({ field, value, invalid, onChange }: FieldProps<"text" | "phone" | "number">) {
  const id = idOf(field);
  const control =
    field.type === "number" ? (
      <Input
        id={id}
        type="number"
        inputMode="numeric"
        aria-invalid={invalid || undefined}
        value={typeof value === "number" && !Number.isNaN(value) ? String(value) : ""}
        min={field.min}
        max={field.max}
        className="h-11"
        onChange={(event) => {
          const raw = event.target.value;
          onChange(field.key, raw === "" ? undefined : Number(raw));
        }}
      />
    ) : (
      <Input
        id={id}
        type={field.type === "phone" ? "tel" : "text"}
        inputMode={field.type === "phone" ? "tel" : "text"}
        autoComplete={field.type === "phone" ? "tel" : "off"}
        aria-invalid={invalid || undefined}
        value={typeof value === "string" ? value : ""}
        maxLength={field.type === "text" ? field.maxLength : undefined}
        className="h-11"
        onChange={(event) => {
          onChange(field.key, event.target.value);
        }}
      />
    );
  return (
    <Field data-invalid={invalid || undefined}>
      <FieldLabel htmlFor={id}>
        {field.label} <Optional field={field} />
      </FieldLabel>
      {control}
      <Help field={field} />
      <Needed invalid={invalid} />
    </Field>
  );
}

function TextareaField({ field, value, invalid, onChange }: FieldProps<"textarea">) {
  const id = idOf(field);
  return (
    <Field data-invalid={invalid || undefined}>
      <FieldLabel htmlFor={id}>
        {field.label} <Optional field={field} />
      </FieldLabel>
      <Textarea
        id={id}
        rows={3}
        aria-invalid={invalid || undefined}
        value={typeof value === "string" ? value : ""}
        maxLength={field.maxLength}
        onChange={(event) => {
          onChange(field.key, event.target.value);
        }}
      />
      <Help field={field} />
      <Needed invalid={invalid} />
    </Field>
  );
}

function ToggleField({ field, value, invalid, onChange }: FieldProps<"toggle">) {
  const id = idOf(field);
  return (
    <Field orientation="horizontal" data-invalid={invalid || undefined}>
      <FieldContent>
        <FieldLabel htmlFor={id}>
          {field.label} <Optional field={field} />
        </FieldLabel>
        <Help field={field} />
        <Needed invalid={invalid} />
      </FieldContent>
      <Switch
        id={id}
        aria-invalid={invalid || undefined}
        checked={value === true}
        onCheckedChange={(checked) => {
          onChange(field.key, checked);
        }}
      />
    </Field>
  );
}

function RatingField({ field, value, invalid, onChange }: FieldProps<"rating">) {
  return (
    <FieldSet id={idOf(field)}>
      <FieldLegend variant="label">
        {field.label} <Optional field={field} />
      </FieldLegend>
      <Help field={field} />
      <RatingToggle
        label={field.label}
        scale={field.scale}
        value={typeof value === "number" ? value : 0}
        invalid={invalid}
        onChange={(score) => {
          onChange(field.key, score);
        }}
      />
      <Needed invalid={invalid} />
    </FieldSet>
  );
}

function SelectField({ field, value, invalid, onChange }: FieldProps<"select">) {
  const id = idOf(field);
  return (
    <FieldSet id={id}>
      <FieldLegend variant="label" id={`${id}-legend`}>
        {field.label} <Optional field={field} />
      </FieldLegend>
      <Help field={field} />
      <RadioGroup
        aria-labelledby={`${id}-legend`}
        aria-invalid={invalid || undefined}
        value={typeof value === "string" && value !== "" ? value : null}
        onValueChange={(next) => {
          if (next !== null) onChange(field.key, next);
        }}
      >
        {field.options.map((option) => (
          <ChoiceOption key={option} control={<RadioGroupItem value={option} />} title={option} />
        ))}
      </RadioGroup>
      <Needed invalid={invalid} />
    </FieldSet>
  );
}

function MultiField({ field, value, invalid, onChange }: FieldProps<"multi_select">) {
  const { t } = useCopy();
  const held = Array.isArray(value) ? value : [];
  const cap = field.maxSelections;
  const full = cap !== undefined && held.length >= cap;
  return (
    <FieldSet id={idOf(field)}>
      <FieldLegend variant="label">
        {field.label} <Optional field={field} />
      </FieldLegend>
      {field.help === undefined && cap !== undefined ? (
        <FieldDescription>{t("form.chooseUpTo", { count: cap })}</FieldDescription>
      ) : (
        <Help field={field} />
      )}
      <div data-slot="checkbox-group" className="flex flex-col gap-3">
        {field.options.map((option) => {
          const checked = held.includes(option);
          const blocked = full && !checked;
          return (
            <ChoiceOption
              key={option}
              disabled={blocked}
              control={
                <Checkbox
                  checked={checked}
                  disabled={blocked}
                  aria-invalid={invalid || undefined}
                  onCheckedChange={(on) => {
                    onChange(
                      field.key,
                      on === true ? [...held, option] : held.filter((entry) => entry !== option),
                    );
                  }}
                />
              }
              title={option}
            />
          );
        })}
      </div>
      <Needed invalid={invalid} />
    </FieldSet>
  );
}

/**
 * A score as a row of toggles: stars up to five, numbers beyond that. Every star up to the
 * chosen one fills, so the row reads as a score and not as one pressed button.
 */
export function RatingToggle({
  label,
  scale,
  value,
  invalid = false,
  onChange,
}: {
  label: string;
  scale: number;
  value: number;
  invalid?: boolean;
  onChange: (score: number) => void;
}) {
  const { t } = useCopy();
  const stars = scale <= 5;
  return (
    <ToggleGroup
      aria-label={label}
      variant={stars ? "default" : "outline"}
      spacing={stars ? 0 : 2}
      deselectable={false}
      value={value > 0 ? [String(value)] : []}
      onValueChange={(values) => {
        const score = Number(values[0]);
        if (Number.isInteger(score) && score > 0) onChange(score);
      }}
      className="flex-wrap"
    >
      {Array.from({ length: scale }, (_, index) => index + 1).map((score) => (
        <ToggleGroupItem
          key={score}
          value={String(score)}
          aria-label={t("form.ratingOf", { label, score, scale })}
          aria-invalid={invalid || undefined}
          className="size-11"
        >
          {stars ? (
            // The star is the control's whole content, not an icon beside a label, so it is
            // sized for a thumb rather than left at the toggle's icon size.
            <HugeiconsIcon
              icon={StarIcon}
              strokeWidth={1.75}
              className={cn(
                "size-6 transition-colors",
                score <= value ? "fill-current text-warning" : "text-muted-foreground",
              )}
            />
          ) : (
            <span className="tabular-nums">{score}</span>
          )}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
