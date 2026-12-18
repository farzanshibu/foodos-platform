/**
 * SOT: hosted-card, card-artwork, card-print-sheet
 * WHAT   A card design shown at the shape it prints at, with whatever artwork the render
 *        command has produced for it.
 * WHY    The render command answers with an acceptance and leaves the file on the design.
 *        This is where the file is collected: one page, one card, nothing else on it, so
 *        Print puts the card on paper and not a dashboard around it.
 * HOW    The stored SVG is NEVER inlined into this document. It is handed to an <Image> as
 *        a data: URI, which browsers load in image mode - no script, no external fetch, no
 *        access to this origin - so markup produced by a service cannot become script
 *        running next to a staff session. See `svgDataUri` below.
 * HOW    Only the geometry is reproduced here, never the design's own colours: the card is
 *        drawn in shadcn tokens so it stays readable in light, dim and dark, and the ink
 *        that actually gets printed lives inside the artwork.
 * HOW    A client component so the page's own words follow the language chosen in the header
 *        (the page wraps it in the guest locale provider, seeded from the request). The
 *        design's headline, footer and name are the customer's and stay as typed.
 * WHERE  apps/web/src/app/c/[slug]/page.tsx, services/qr/src/card.handlers.ts
 */
"use client";

import type { OutputOf } from "@foodos/contracts";
import { Alert, AlertDescription, AlertTitle } from "@foodos/ui/alert";
import { Badge } from "@foodos/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@foodos/ui/card";
import { cn } from "@foodos/ui/lib/utils";
import { ImageNotFound01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import Image from "next/image";

import { CardActions } from "@/features/qr/card-actions";
import { type CardTemplate, type CardTemplateKey, templateOf } from "@/features/qr/card-templates";
import { GuestThemeToggle, LanguageMenu } from "@/features/table/guest-chrome";
import { useCopy } from "@/features/table/i18n/locale-provider";
import type { PlainKey } from "@/features/table/i18n/translate";

type CardDesign = OutputOf<"cardDesign", "read">["items"][number];
type QrPosition = CardDesign["theme"]["qr"]["position"];

/**
 * The one place server-produced markup meets this document, and it is deliberately a dead
 * end. `renderedSvg` is written by the qr service from a design a customer typed, so it is
 * markup this page did not author; inlining it - `dangerouslySetInnerHTML`, or an <object>,
 * or an <svg> built from it - would let a headline containing a script tag run with a staff
 * session in the cookie jar. An SVG referenced as an image is inert in every browser:
 * scripts do not run, external resources do not load, and nothing in it can reach this
 * origin. The prefix test is not the control - it only avoids a broken image when the
 * column holds something that is not a document at all.
 */
function svgDataUri(svg: string | null): string | null {
  if (svg === null) return null;
  const trimmed = svg.trim();
  if (!trimmed.startsWith("<svg") && !trimmed.startsWith("<?xml")) return null;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(trimmed)}`;
}

/** Where the design asked for the code to sit. Exhaustive, so a fourth position breaks the build. */
function orderClass(position: QrPosition): string {
  switch (position) {
    case "top":
      return "order-first";
    case "bottom":
      return "order-last";
    case "center":
      return "";
  }
}

/**
 * A template's name in the visitor's language. The geometry stays in card-templates.ts, which
 * the dashboard's designer shares; only these words are the hosted page's own.
 */
function templateName(key: CardTemplateKey): PlainKey {
  switch (key) {
    case "table_tent":
      return "card.tableTent";
    case "sticker":
      return "card.sticker";
    case "poster":
      return "card.poster";
    case "counter_card":
      return "card.counterCard";
  }
}

/** A design that has never been rendered, or one edited since it was. Both are ordinary. */
function ArtworkPending() {
  const { t } = useCopy();
  return (
    <div className="flex size-full items-center justify-center rounded-sm border border-border border-dashed">
      <span className="px-1 text-[0.6rem] text-muted-foreground leading-snug">
        {t("card.noArtwork")}
      </span>
    </div>
  );
}

function CardSheet({
  design,
  template,
  artwork,
}: {
  design: CardDesign;
  template: CardTemplate;
  artwork: string | null;
}) {
  const { t } = useCopy();
  const { theme } = design;
  const qrWidth = Math.min(80, Math.round((theme.qr.sizeMm / template.widthMm) * 100));

  return (
    <div className="flex justify-center">
      <div
        className="flex w-full flex-col items-center justify-center gap-2 rounded-sm border border-border bg-card px-[6%] py-[5%] text-center shadow-sm"
        style={{
          maxWidth: `${String(template.widthMm)}mm`,
          aspectRatio: `${String(template.widthMm)} / ${String(template.heightMm)}`,
        }}
      >
        <p className="font-bold text-card-foreground text-sm leading-tight sm:text-base">
          {theme.headline}
        </p>
        {theme.subheadline === null ? null : (
          <p className="text-[0.7rem] text-muted-foreground leading-tight sm:text-xs">
            {theme.subheadline}
          </p>
        )}

        <div
          className={cn("relative shrink-0", orderClass(theme.qr.position))}
          style={{ width: `${String(qrWidth)}%`, aspectRatio: "1 / 1" }}
        >
          {artwork === null ? (
            <ArtworkPending />
          ) : (
            <Image
              src={artwork}
              alt={t("card.artworkAlt", { name: design.name })}
              fill
              unoptimized
              sizes="240px"
              style={{ objectFit: "contain" }}
            />
          )}
        </div>

        {theme.showPlaceLabel ? (
          <Badge variant="outline" className="uppercase tracking-wide">
            {t("card.tableLabel")}
          </Badge>
        ) : null}
        {theme.footer === null ? null : (
          <p className="text-[0.6rem] text-muted-foreground">{theme.footer}</p>
        )}
      </div>
    </div>
  );
}

function Facts({ design, template }: { design: CardDesign; template: CardTemplate }) {
  const { t } = useCopy();
  const rows: readonly (readonly [string, string])[] = [
    [t("card.template"), t(templateName(template.key))],
    [t("card.printsAt"), t("card.size", { width: template.widthMm, height: template.heightMm })],
    [t("card.codeSize"), t("card.mm", { size: design.theme.qr.sizeMm })],
    [t("card.opens"), design.requestTypeId === null ? t("card.opensMenu") : t("card.opensRequest")],
  ];

  return (
    <Card size="sm" className="print:hidden">
      <CardHeader>
        <CardTitle>{t("card.printDetails")}</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
          {rows.map(([label, value]) => (
            <div key={label} className="flex justify-between gap-3">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="font-medium text-foreground tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}

export function HostedCard({ design }: { design: CardDesign }) {
  const { t } = useCopy();
  const template = templateOf(design.template);
  const artwork = svgDataUri(design.renderedSvg);

  return (
    <main className="min-h-dvh bg-background">
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 py-6">
        <header className="flex flex-wrap items-start justify-between gap-3 print:hidden">
          <div className="flex min-w-0 flex-col gap-1">
            <p className="text-muted-foreground text-xs uppercase tracking-wide">
              {t("card.printable")}
            </p>
            <h1 className="truncate font-semibold text-foreground text-xl leading-normal">
              {design.name}
            </h1>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <LanguageMenu />
            {/* The same three themes as the guest surface: a pass is bright, an office is not. */}
            <GuestThemeToggle />
          </div>
        </header>

        <CardSheet design={design} template={template} artwork={artwork} />

        {artwork === null ? (
          <Alert variant="info" className="print:hidden">
            <HugeiconsIcon icon={ImageNotFound01Icon} strokeWidth={2} />
            <AlertTitle>{t("card.noArtwork")}</AlertTitle>
            <AlertDescription>{t("card.pending")}</AlertDescription>
          </Alert>
        ) : null}

        <Facts design={design} template={template} />

        <CardActions designId={design.id} hasArtwork={artwork !== null} />
      </div>
    </main>
  );
}
