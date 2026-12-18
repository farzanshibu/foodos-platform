/**
 * SOT: hosted-card-actions, card-print-action, card-render-action
 * WHAT   The two things a person does on a card's own page: print it, or ask for the
 *        artwork to be produced when it has not been yet.
 * WHY    Rendering is a command, so it answers with an acceptance and not a file. The
 *        confirmation says so - and offers the reload that collects it - rather than
 *        pretending the artwork is ready, because a page that claims to be finished and then
 *        shows nothing is worse than one that waits.
 * HOW    `Gate` mirrors the same registry rule the gateway will apply, so a member who
 *        cannot render never sees a button that would be refused. The viewer it reads comes
 *        from the page, which computes it the way the dashboard layout does.
 * HOW    Labels and the confirmation are in the language chosen on the page; a refusal is the
 *        gateway's own <Denial>.
 * WHERE  apps/web/src/app/c/[slug]/page.tsx, packages/ui/src/components/gate.tsx
 */
"use client";

import { Button } from "@foodos/ui/button";
import { Denial } from "@foodos/ui/denial";
import { Gate } from "@foodos/ui/gate";
import { Spinner } from "@foodos/ui/spinner";
import { toast } from "@foodos/ui/toast";
import { ImageAdd01Icon, PrinterIcon, RefreshIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation } from "@tanstack/react-query";
import { useRouter } from "next/navigation";

import { useCopy } from "@/features/table/i18n/locale-provider";
import { useTRPC } from "@/trpc/react";

export function CardActions({ designId, hasArtwork }: { designId: string; hasArtwork: boolean }) {
  const trpc = useTRPC();
  const router = useRouter();
  const { t } = useCopy();

  const render = useMutation(
    trpc.cardDesign.render.mutationOptions({
      /** The command was accepted, not completed. Ask the server again for the artwork. */
      onSuccess: () => {
        router.refresh();
        toast.success(t("card.renderStarted"), {
          description: t("card.renderStartedHint"),
          action: {
            label: t("card.reload"),
            onAction: () => {
              router.refresh();
            },
          },
        });
      },
    }),
  );

  return (
    <div className="flex flex-col gap-3 print:hidden">
      <div className="flex flex-wrap gap-2">
        <Button
          size="lg"
          disabled={!hasArtwork}
          onClick={() => {
            window.print();
          }}
        >
          <HugeiconsIcon icon={PrinterIcon} strokeWidth={2} data-icon="inline-start" />
          {t("card.print")}
        </Button>
        <Gate resource="cardDesign" operation="manage">
          <Button
            size="lg"
            variant="outline"
            disabled={render.isPending}
            onClick={() => {
              render.mutate({ id: designId, format: "svg" });
            }}
          >
            {render.isPending ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <HugeiconsIcon
                icon={hasArtwork ? RefreshIcon : ImageAdd01Icon}
                strokeWidth={2}
                data-icon="inline-start"
              />
            )}
            {hasArtwork ? t("card.renderAgain") : t("card.render")}
          </Button>
        </Gate>
      </div>

      {render.error === null ? null : <Denial error={render.error} resource="cardDesign" />}
    </div>
  );
}
