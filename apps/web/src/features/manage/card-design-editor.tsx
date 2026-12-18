/**
 * SOT: card-design-editor, printable-card-form, card-preview
 * WHAT   The form and the live preview for a new printable card: template, words, which
 *        request it opens, and how big the code is.
 * WHY    Split out of card-designer.tsx so it is loaded only when somebody opens the side
 *        panel - most visits to that screen are to render or reprint an existing design.
 * HOW    The preview is drawn at the template's true millimetre proportions, so what is on
 *        screen is the shape that comes out of the printer - and the minimum QR size for each
 *        template is enforced by the qr service, not suggested here. The fields say so inline
 *        before the service has to.
 * WHERE  apps/web/src/features/manage/card-designer.tsx, services/qr/src/card.handlers.ts
 */
"use client";

import type { OutputOf } from "@foodos/contracts";
import { Button } from "@foodos/ui/button";
import { Denial } from "@foodos/ui/denial";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@foodos/ui/field";
import { Input } from "@foodos/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@foodos/ui/input-group";
import { SheetClose, SheetFooter } from "@foodos/ui/sheet";
import { Spinner } from "@foodos/ui/spinner";
import { toast } from "@foodos/ui/toast";
import { ToggleGroup, ToggleGroupItem } from "@foodos/ui/toggle-group";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";

import { OptionSelect } from "@/features/manage/inline-create";
/**
 * The physical facts, shared with the hosted card page so a design cannot preview at one
 * shape and print at another. The qr service still enforces the minimums on save.
 */
import {
  CARD_TEMPLATE_SPECS,
  type CardTemplate,
  DEFAULT_CARD_TEMPLATE,
} from "@/features/qr/card-templates";
import { useTRPC } from "@/trpc/react";

type RequestType = OutputOf<"requestType", "read">["items"][number];

/** Select values are strings; "no request type" is a real choice - the card opens the menu. */
const MENU_ONLY = "menu";

export function CardDesignEditor({
  requestTypes,
  onCreated,
}: {
  requestTypes: RequestType[];
  onCreated: () => void;
}) {
  const trpc = useTRPC();
  const [template, setTemplate] = useState<CardTemplate>(DEFAULT_CARD_TEMPLATE);
  const [name, setName] = useState("");
  const [headline, setHeadline] = useState("NEED A CHARGER?");
  const [subheadline, setSubheadline] = useState("Scan and we'll bring one over");
  const [footer, setFooter] = useState("");
  const [requestTypeId, setRequestTypeId] = useState(MENU_ONLY);
  const [qrMm, setQrMm] = useState(String(DEFAULT_CARD_TEMPLATE.minQrMm));
  const [tried, setTried] = useState(false);

  const create = useMutation(
    trpc.cardDesign.create.mutationOptions({
      onSuccess: (created) => {
        toast.success(`${created.name} saved`, {
          description: "Render it to get the printable artwork.",
        });
        onCreated();
      },
    }),
  );

  const size = Math.max(template.minQrMm, Number(qrMm) || template.minQrMm);
  const nameInvalid = tried && name.trim() === "";
  const headlineInvalid = headline.trim().length < 2;
  const qrInvalid = !/^\d+$/.test(qrMm.trim()) || Number(qrMm) < template.minQrMm;

  const submit = () => {
    setTried(true);
    if (name.trim() === "" || headlineInvalid || qrInvalid) return;
    create.mutate({
      name: name.trim(),
      template: template.key,
      theme: {
        bg: "#ffffff",
        accent: "#111111",
        text: "#111111",
        headline: headline.trim(),
        showPlaceLabel: true,
        qr: { sizeMm: size, position: "center" },
        ...(subheadline.trim() === "" ? {} : { subheadline: subheadline.trim() }),
        ...(footer.trim() === "" ? {} : { footer: footer.trim() }),
      },
      ...(requestTypeId === MENU_ONLY ? {} : { requestTypeId }),
    });
  };

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="grid min-h-0 flex-1 gap-6 overflow-y-auto p-6 lg:grid-cols-[1fr_16rem]">
        <FieldGroup className="order-2 lg:order-1">
          <Field>
            <FieldLabel id="card-template-label">Template</FieldLabel>
            <ToggleGroup
              aria-labelledby="card-template-label"
              variant="outline"
              className="flex-wrap"
              deselectable={false}
              value={[template.key]}
              onValueChange={(value) => {
                const chosen = CARD_TEMPLATE_SPECS.find((entry) => entry.key === value[0]);
                if (chosen === undefined) return;
                setTemplate(chosen);
                setQrMm(String(chosen.minQrMm));
              }}
            >
              {CARD_TEMPLATE_SPECS.map((entry) => (
                <ToggleGroupItem key={entry.key} value={entry.key}>
                  {entry.label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </Field>
          <div className="grid gap-6 sm:grid-cols-2">
            <Field data-invalid={nameInvalid}>
              <FieldLabel htmlFor="card-name">Design name</FieldLabel>
              <Input
                id="card-name"
                value={name}
                placeholder="Charger tent"
                autoComplete="off"
                aria-invalid={nameInvalid}
                onChange={(event) => {
                  setName(event.target.value);
                }}
              />
              {nameInvalid ? <FieldError>Name it so you can find it to reprint.</FieldError> : null}
            </Field>
            <Field>
              <FieldLabel htmlFor="card-request">Opens</FieldLabel>
              <OptionSelect
                id="card-request"
                value={requestTypeId}
                onValueChange={setRequestTypeId}
                options={[
                  { value: MENU_ONLY, label: "Just the menu" },
                  ...requestTypes.map((type) => ({ value: type.id, label: type.name })),
                ]}
              />
            </Field>
          </div>
          <Field data-invalid={qrInvalid}>
            <FieldLabel htmlFor="card-qr">QR size</FieldLabel>
            <InputGroup className="w-36">
              <InputGroupInput
                id="card-qr"
                value={qrMm}
                inputMode="numeric"
                aria-invalid={qrInvalid}
                onChange={(event) => {
                  setQrMm(event.target.value);
                }}
              />
              <InputGroupAddon align="inline-end">mm</InputGroupAddon>
            </InputGroup>
            {qrInvalid ? (
              <FieldError>
                At least {template.minQrMm}mm on a {template.label.toLowerCase()} - smaller does not
                scan reliably.
              </FieldError>
            ) : (
              <FieldDescription>
                {template.minQrMm}mm is the smallest that scans on a {template.label.toLowerCase()}.
              </FieldDescription>
            )}
          </Field>
          <Field data-invalid={headlineInvalid}>
            <FieldLabel htmlFor="card-headline">Headline</FieldLabel>
            <Input
              id="card-headline"
              value={headline}
              maxLength={40}
              aria-invalid={headlineInvalid}
              onChange={(event) => {
                setHeadline(event.target.value);
              }}
            />
            {headlineInvalid ? (
              <FieldError>At least two characters.</FieldError>
            ) : (
              <FieldDescription>{40 - headline.length} characters left.</FieldDescription>
            )}
          </Field>
          <Field>
            <FieldLabel htmlFor="card-subheadline">Underneath</FieldLabel>
            <Input
              id="card-subheadline"
              value={subheadline}
              maxLength={80}
              onChange={(event) => {
                setSubheadline(event.target.value);
              }}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="card-footer">Small print</FieldLabel>
            <Input
              id="card-footer"
              value={footer}
              maxLength={60}
              placeholder="Powered by FoodOS"
              onChange={(event) => {
                setFooter(event.target.value);
              }}
            />
          </Field>
          {create.error === null ? null : <Denial error={create.error} resource="cardDesign" />}
        </FieldGroup>

        <figure className="order-1 flex flex-col gap-2 lg:sticky lg:top-0 lg:order-2 lg:self-start">
          <figcaption className="flex items-baseline justify-between text-sm">
            <span className="font-medium">Preview</span>
            <span className="text-muted-foreground text-xs tabular-nums">
              {template.widthMm} × {template.heightMm} mm
            </span>
          </figcaption>
          {/* Drawn at the template's real proportions; the code's box is to scale too. */}
          <div
            className="mx-auto flex max-h-80 w-full max-w-64 flex-col items-center justify-center gap-2 rounded-lg border bg-card p-4 text-center shadow-sm"
            style={{ aspectRatio: `${String(template.widthMm)} / ${String(template.heightMm)}` }}
          >
            <p className="font-bold text-foreground text-sm leading-tight">{headline}</p>
            {subheadline === "" ? null : (
              <p className="text-[10px] text-muted-foreground leading-tight">{subheadline}</p>
            )}
            <div
              className="flex items-center justify-center border border-foreground border-dashed text-[8px] text-muted-foreground"
              style={{
                width: `${String(Math.min(100, (size / template.widthMm) * 100))}%`,
                aspectRatio: "1 / 1",
              }}
            >
              QR {size}mm
            </div>
            {footer === "" ? null : <p className="text-[8px] text-muted-foreground">{footer}</p>}
          </div>
        </figure>
      </div>
      <SheetFooter className="flex-row justify-end border-t">
        <SheetClose render={<Button type="button" variant="outline" />}>Cancel</SheetClose>
        <Button type="submit" disabled={create.isPending}>
          {create.isPending ? <Spinner data-icon="inline-start" /> : null}
          Save design
        </Button>
      </SheetFooter>
    </form>
  );
}
