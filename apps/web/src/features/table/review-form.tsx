/**
 * SOT: guest-review-form, rating-form
 * WHAT   Four ratings and a few words, from the table.
 * WHY    Asked while somebody is still sitting there, which is the only moment they will
 *        actually answer. Four separate scores rather than one, because "the food was great,
 *        the service was slow" is the feedback a restaurant can act on and a single star
 *        rating throws away.
 * HOW    Each score is a row of star toggles. Send names the first score still missing
 *        rather than greying out without a reason; once it is in, the form gives way to a
 *        thank-you so it cannot be sent twice.
 * HOW    Each aspect carries its own whole sentence for "Rate the food to send" rather than
 *        lower-casing a label into a template, because the aspect's case ending changes the
 *        sentence in Hindi, Malayalam and Tamil.
 * WHERE  apps/web/src/features/table/request-form.tsx (RatingToggle)
 */
"use client";

import { Button } from "@foodos/ui/button";
import { Card, CardContent } from "@foodos/ui/card";
import { Denial } from "@foodos/ui/denial";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@foodos/ui/empty";
import { Field, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@foodos/ui/field";
import { Input } from "@foodos/ui/input";
import { Spinner } from "@foodos/ui/spinner";
import { Textarea } from "@foodos/ui/textarea";
import { CheckmarkCircle02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";

import { guestToast } from "@/features/table/guest-toast";
import { useCopy } from "@/features/table/i18n/locale-provider";
import type { PlainKey } from "@/features/table/i18n/translate";
import { RatingToggle } from "@/features/table/request-form";
import { useTRPC } from "@/trpc/react";

const ASPECTS = [
  { key: "food", label: "review.food", ask: "review.rateFood" },
  { key: "service", label: "review.service", ask: "review.rateService" },
  { key: "ambience", label: "review.ambience", ask: "review.rateAmbience" },
  { key: "value", label: "review.value", ask: "review.rateValue" },
] as const satisfies readonly { key: string; label: PlainKey; ask: PlainKey }[];

type Aspect = (typeof ASPECTS)[number]["key"];

/** What a score means, said back under the stars so a tap is confirmed in words too. */
const VERDICT = [
  null,
  "review.poor",
  "review.fair",
  "review.good",
  "review.great",
  "review.excellent",
] as const satisfies readonly (PlainKey | null)[];

export function ReviewForm({
  restaurantId,
  branchId,
  restaurantName,
}: {
  restaurantId: string;
  branchId: string | null;
  restaurantName: string;
}) {
  const trpc = useTRPC();
  const { t } = useCopy();
  const [scores, setScores] = useState<Record<Aspect, number>>({
    food: 0,
    service: 0,
    ambience: 0,
    value: 0,
  });
  const [body, setBody] = useState("");
  const [name, setName] = useState("");

  const create = useMutation(
    trpc.review.create.mutationOptions({
      onSuccess: () => {
        guestToast.success(t("review.sentToast"));
      },
    }),
  );

  const missing = ASPECTS.find((aspect) => scores[aspect.key] === 0);

  if (create.isSuccess) {
    return (
      <Empty className="py-16">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <HugeiconsIcon icon={CheckmarkCircle02Icon} strokeWidth={2} className="text-success" />
          </EmptyMedia>
          <EmptyTitle>
            <h1>{t("review.thanksTitle")}</h1>
          </EmptyTitle>
          <EmptyDescription>{t("review.thanks", { restaurant: restaurantName })}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (missing !== undefined || create.isPending) return;
        create.mutate({
          restaurantId,
          ...(branchId === null ? {} : { branchId }),
          food: scores.food,
          service: scores.service,
          ambience: scores.ambience,
          value: scores.value,
          ...(body.trim() === "" ? {} : { body: body.trim() }),
          ...(name.trim() === "" ? {} : { authorName: name.trim() }),
        });
      }}
    >
      <div className="flex flex-col gap-1">
        <h1 className="font-semibold text-foreground text-xl">{t("review.title")}</h1>
        <p className="text-muted-foreground text-sm">{t("review.subtitle")}</p>
      </div>

      <Card size="sm">
        <CardContent>
          <FieldGroup className="gap-5">
            {ASPECTS.map((aspect) => {
              const verdict = VERDICT[scores[aspect.key]] ?? null;
              return (
                <FieldSet key={aspect.key} className="gap-2">
                  <FieldLegend variant="label" className="mb-0 flex w-full justify-between gap-3">
                    {t(aspect.label)}
                    <span className="font-normal text-muted-foreground">
                      {verdict === null ? "" : t(verdict)}
                    </span>
                  </FieldLegend>
                  <RatingToggle
                    label={t(aspect.label)}
                    scale={5}
                    value={scores[aspect.key]}
                    onChange={(score) => {
                      setScores((current) => ({ ...current, [aspect.key]: score }));
                    }}
                  />
                </FieldSet>
              );
            })}
          </FieldGroup>
        </CardContent>
      </Card>

      <FieldGroup className="gap-5">
        <Field>
          <FieldLabel htmlFor="review-body">
            {t("review.bodyLabel")}{" "}
            <span className="font-normal text-muted-foreground">{t("common.optional")}</span>
          </FieldLabel>
          <Textarea
            id="review-body"
            rows={4}
            value={body}
            maxLength={2000}
            placeholder={t("review.bodyPlaceholder")}
            onChange={(event) => {
              setBody(event.target.value);
            }}
          />
        </Field>

        <Field>
          <FieldLabel htmlFor="review-name">
            {t("review.nameLabel")}{" "}
            <span className="font-normal text-muted-foreground">{t("common.optional")}</span>
          </FieldLabel>
          <Input
            id="review-name"
            value={name}
            maxLength={80}
            autoComplete="name"
            className="h-11"
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
        </Field>
      </FieldGroup>

      {create.error === null ? null : <Denial error={create.error} />}

      <Button
        type="submit"
        size="touch"
        className="h-auto min-h-11 w-full whitespace-normal py-2 text-center leading-snug"
        disabled={missing !== undefined || create.isPending}
      >
        {create.isPending ? <Spinner data-icon="inline-start" /> : null}
        {create.isPending
          ? t("common.sending")
          : missing === undefined
            ? t("review.send")
            : t(missing.ask)}
      </Button>
    </form>
  );
}
