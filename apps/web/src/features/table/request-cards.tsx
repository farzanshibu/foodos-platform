/**
 * SOT: request-cards, guest-requests, my-requests, request-status-poll
 * WHAT   The "need something?" list, the form behind each entry, and what happened next.
 * WHY    The entries are the server's list. Their labels, icons, colours, forms and success
 *        messages all came down from the request types a restaurant configured - this file
 *        renders whatever it is given and has no idea what a charger is.
 * HOW    A request with no form is sent on the tap - "call the waiter" should not need a
 *        second press - and its confirmation carries an Undo that cancels it. One with a form
 *        opens a bottom drawer. Status is polled at the interval the QR session hands out, so
 *        a busy branch can slow every phone in the room down from one setting.
 * HOW    The frame around them - headings, states, buttons, the fallback confirmation - is in
 *        the diner's language. What the restaurant configured (names, descriptions, its own
 *        success message, form labels) is shown as typed, and a refusal is the server's
 *        <Denial>.
 * WHERE  apps/web/src/features/table/request-form.tsx, services/requests
 */
"use client";

import type { OutputOf } from "@foodos/contracts";
import { Badge } from "@foodos/ui/badge";
import { Button } from "@foodos/ui/button";
import { Denial } from "@foodos/ui/denial";
import { Drawer, DrawerContent } from "@foodos/ui/drawer";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@foodos/ui/empty";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@foodos/ui/item";
import { cn } from "@foodos/ui/lib/utils";
import { Spinner } from "@foodos/ui/spinner";
import { ArrowRight01Icon, ConciergeBellIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { REQUEST_GLYPH } from "@/features/requests/request-glyph";
import { DrawerFrame } from "@/features/table/drawer-parts";
import { guestToast } from "@/features/table/guest-toast";
import { useCopy } from "@/features/table/i18n/locale-provider";
import type { Translate } from "@/features/table/i18n/translate";
import { type FormValue, missingField, RequestFormFields } from "@/features/table/request-form";
import { useTRPC } from "@/trpc/react";

type RequestType = OutputOf<"requestType", "read">["items"][number];
type ServiceRequest = OutputOf<"serviceRequest", "read">["items"][number];

/** Theme tokens to classes. The server names a token; it never sends a colour. */
const TONE: Record<RequestType["color"], string> = {
  brand: "bg-primary/10 text-primary",
  success: "bg-success/10 text-success",
  warning: "bg-warning/15 text-warning",
  danger: "bg-destructive/10 text-destructive",
  neutral: "bg-muted text-foreground",
};

const DONE = new Set<ServiceRequest["status"]>(["completed", "rejected", "cancelled"]);

export function RequestCards({ types }: { types: RequestType[] }) {
  const trpc = useTRPC();
  const { t } = useCopy();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState<RequestType | null>(null);
  const [values, setValues] = useState<Record<string, FormValue>>({});
  const [attempted, setAttempted] = useState(false);
  /** Which entry is sending, and which of mine is being cancelled, for their spinners. */
  const [sendingKey, setSendingKey] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const session = useQuery(trpc.qrSession.current.queryOptions({}));
  const interval = (session.data?.pollIntervalSeconds ?? 10) * 1000;

  const mine = useQuery(
    trpc.serviceRequest.list.queryOptions(
      { limit: 20, cursor: null, bucket: "all", mineOnly: true },
      { refetchInterval: interval },
    ),
  );

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: trpc.serviceRequest.list.queryKey() });
  };

  const cancel = useMutation(
    trpc.serviceRequest.cancel.mutationOptions({
      onSuccess: refresh,
      onSettled: () => {
        setCancellingId(null);
      },
    }),
  );

  const cancelRequest = (id: string) => {
    setCancellingId(id);
    cancel.mutate({ id, action: "cancel" });
  };

  const submit = useMutation(
    trpc.serviceRequest.submit.mutationOptions({
      onSuccess: (request) => {
        setOpen(false);
        refresh();
        guestToast.success(request.successMessage ?? t("request.sent"), {
          action: {
            label: t("common.undo"),
            onAction: () => {
              cancelRequest(request.id);
            },
          },
        });
      },
      onSettled: () => {
        setSendingKey(null);
      },
    }),
  );

  const dispatch = (type: RequestType, formData: Record<string, FormValue>) => {
    setSendingKey(type.key);
    submit.mutate({ requestTypeKey: type.key, formData });
  };

  const start = (type: RequestType) => {
    submit.reset();
    if (type.formSchema.fields.length === 0) {
      dispatch(type, {});
      return;
    }
    setActive(type);
    setValues({});
    setAttempted(false);
    setOpen(true);
  };

  const send = (type: RequestType) => {
    const missing = missingField(type.formSchema.fields, values);
    if (missing !== undefined) {
      setAttempted(true);
      document
        .getElementById(`request-field-${missing.key}`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    dispatch(type, values);
  };

  const live = (mine.data?.items ?? []).filter((request) => !DONE.has(request.status));

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="font-semibold text-foreground text-xl">{t("request.title")}</h1>
        <p className="text-muted-foreground text-sm">{t("request.subtitle")}</p>
      </div>

      {live.length === 0 ? null : (
        <section aria-labelledby="my-requests" className="flex flex-col gap-2">
          <h2 id="my-requests" className="font-semibold text-foreground">
            {t("request.yours")}
          </h2>
          <ul className="flex flex-col gap-2">
            {live.map((request) => (
              <li key={request.id}>
                <MyRequest
                  request={request}
                  cancelling={cancellingId === request.id}
                  onCancel={() => {
                    cancelRequest(request.id);
                  }}
                />
              </li>
            ))}
          </ul>
          {cancel.error === null ? null : <Denial error={cancel.error} />}
        </section>
      )}

      {types.length === 0 ? (
        <Empty className="py-12">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <HugeiconsIcon icon={ConciergeBellIcon} strokeWidth={2} />
            </EmptyMedia>
            <EmptyTitle>{t("request.noneTitle")}</EmptyTitle>
            <EmptyDescription>{t("request.none")}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <section aria-labelledby="ask-for" className="flex flex-col gap-2">
          <h2 id="ask-for" className="font-semibold text-foreground">
            {t("request.askFor")}
          </h2>
          {open || submit.error === null ? null : <Denial error={submit.error} />}
          <ul className="flex flex-col gap-2">
            {types.map((type) => {
              const sending = sendingKey === type.key;
              const instant = type.formSchema.fields.length === 0;
              return (
                <li key={type.id}>
                  <Item
                    variant="outline"
                    render={
                      <button
                        type="button"
                        disabled={submit.isPending}
                        onClick={() => {
                          start(type);
                        }}
                      />
                    }
                    className="w-full text-left transition-colors hover:bg-muted/60 active:bg-muted disabled:opacity-60"
                  >
                    <ItemMedia>
                      <span
                        className={cn(
                          "flex size-10 items-center justify-center rounded-xl",
                          TONE[type.color],
                        )}
                      >
                        <HugeiconsIcon
                          icon={REQUEST_GLYPH[type.icon]}
                          strokeWidth={2}
                          className="size-5"
                        />
                      </span>
                    </ItemMedia>
                    <ItemContent>
                      <ItemTitle>{type.name}</ItemTitle>
                      {type.description === null ? null : (
                        <ItemDescription>{type.description}</ItemDescription>
                      )}
                    </ItemContent>
                    <ItemActions className="text-muted-foreground">
                      {sending ? (
                        <Spinner />
                      ) : instant ? (
                        <span className="font-medium text-primary text-xs">
                          {t("request.tapToSend")}
                        </span>
                      ) : (
                        <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} className="size-4" />
                      )}
                    </ItemActions>
                  </Item>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <Drawer
        open={open}
        onOpenChange={setOpen}
        onOpenChangeComplete={(isOpen) => {
          if (!isOpen) setActive(null);
        }}
        showSwipeHandle
      >
        <DrawerContent>
          {active === null ? null : (
            <DrawerFrame
              key={active.id}
              title={active.name}
              description={active.description ?? undefined}
              footer={
                <>
                  {submit.error === null ? null : <Denial error={submit.error} />}
                  <Button
                    size="touch"
                    className="w-full"
                    disabled={submit.isPending}
                    onClick={() => {
                      send(active);
                    }}
                  >
                    {submit.isPending ? <Spinner data-icon="inline-start" /> : null}
                    {submit.isPending ? t("common.sending") : t("request.send")}
                  </Button>
                </>
              }
            >
              <RequestFormFields
                fields={active.formSchema.fields}
                values={values}
                showErrors={attempted}
                onChange={(key, value) => {
                  setValues((current) => {
                    if (value !== undefined) return { ...current, [key]: value };
                    const { [key]: _cleared, ...rest } = current;
                    return rest;
                  });
                }}
              />
            </DrawerFrame>
          )}
        </DrawerContent>
      </Drawer>
    </div>
  );
}

/** Where an open request stands, in a badge and a sentence. Closed ones are not listed. */
function stateOf(
  t: Translate,
  status: ServiceRequest["status"],
): {
  badge: string;
  variant: "secondary" | "info";
  detail: string;
} {
  switch (status) {
    case "submitted":
      return {
        badge: t("request.waiting"),
        variant: "secondary",
        detail: t("request.waitingDetail"),
      };
    case "acknowledged":
      return {
        badge: t("request.onTheWay"),
        variant: "info",
        detail: t("request.onTheWayDetail"),
      };
    default:
      return { badge: t("request.inHand"), variant: "info", detail: t("request.inHandDetail") };
  }
}

function MyRequest({
  request,
  cancelling,
  onCancel,
}: {
  request: ServiceRequest;
  cancelling: boolean;
  onCancel: () => void;
}) {
  const { t, duration } = useCopy();
  const state = stateOf(t, request.status);

  return (
    <Item variant="muted" size="sm">
      <ItemMedia>
        <span
          className={cn("flex size-9 items-center justify-center rounded-xl", TONE[request.color])}
        >
          <HugeiconsIcon icon={REQUEST_GLYPH[request.icon]} strokeWidth={2} className="size-4" />
        </span>
      </ItemMedia>
      <ItemContent>
        <ItemTitle>
          {request.requestTypeName}
          <Badge variant={state.variant}>{state.badge}</Badge>
        </ItemTitle>
        <ItemDescription>
          {request.responseSeconds === null
            ? state.detail
            : `${state.detail} · ${t("request.answeredIn", { time: duration(request.responseSeconds) })}`}
        </ItemDescription>
      </ItemContent>
      {request.status === "submitted" ? (
        <ItemActions>
          <Button variant="ghost" size="touch" disabled={cancelling} onClick={onCancel}>
            {cancelling ? <Spinner data-icon="inline-start" /> : null}
            {t("common.cancel")}
          </Button>
        </ItemActions>
      ) : null}
    </Item>
  );
}
