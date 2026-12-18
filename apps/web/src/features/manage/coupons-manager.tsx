/**
 * SOT: coupons-manager, coupon-codes, redemption-caps
 * WHAT   The codes guests type at checkout, each attached to an offer.
 * WHY    A coupon carries no discount of its own - it points at a promotion, which is where
 *        the rule lives. That separation is what lets one offer have a printed code, a
 *        WhatsApp code and a QR campaign code with different caps and one set of conditions.
 * HOW    Live / off is a switch on the row; deleting asks first. A use limit shows as a
 *        meter, so a code about to run out is visible before a guest is refused at the till.
 * WHERE  services/crm/src/marketing.handlers.ts
 */
"use client";

import type { OutputOf } from "@foodos/contracts";
import { Badge } from "@foodos/ui/badge";
import { Button } from "@foodos/ui/button";
import { Denial } from "@foodos/ui/denial";
import { DropdownMenuGroup, DropdownMenuItem } from "@foodos/ui/dropdown-menu";
import { Field, FieldError, FieldLabel } from "@foodos/ui/field";
import { Gate, useAccess } from "@foodos/ui/gate";
import { Input } from "@foodos/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from "@foodos/ui/item";
import { Progress } from "@foodos/ui/progress";
import { Spinner } from "@foodos/ui/spinner";
import { toast } from "@foodos/ui/toast";
import { Add01Icon, CouponPercentIcon, Delete02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";

import {
  AvailabilitySwitch,
  ConfirmDialog,
  CreateRow,
  DataList,
  ListSkeleton,
  OptionSelect,
  RowActions,
  useConfirm,
} from "@/features/manage/inline-create";
import { Empty, PageShell } from "@/features/manage/page-shell";
import { useTRPC } from "@/trpc/react";

type Promotion = OutputOf<"promotion", "read">["items"][number];
type Coupon = OutputOf<"coupon", "read">["items"][number];

const COUNT = /^\d+$/;

export function CouponsManager({ promotions }: { promotions: Promotion[] }) {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const confirm = useConfirm<Coupon>();
  const canUpdate = useAccess("coupon", "update").allowed;
  const canDelete = useAccess("coupon", "delete").allowed;

  const coupons = useQuery(
    trpc.coupon.list.queryOptions({ limit: 50, cursor: null, activeOnly: false }),
  );

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: trpc.coupon.list.queryKey() });
  };
  const update = useMutation(trpc.coupon.update.mutationOptions({ onSuccess: refresh }));
  const remove = useMutation(
    trpc.coupon.remove.mutationOptions({
      onSuccess: () => {
        toast.success("Code deleted");
        refresh();
      },
      onSettled: () => {
        confirm.setOpen(false);
      },
    }),
  );

  const usage = (coupon: Coupon) =>
    coupon.maxRedemptions === null ? (
      <span className="text-muted-foreground">{coupon.redemptionCount} used · no limit</span>
    ) : (
      <div className="flex min-w-32 flex-col gap-1.5">
        <span className="text-muted-foreground text-xs tabular-nums">
          {coupon.redemptionCount} of {coupon.maxRedemptions} used
        </span>
        <Progress
          aria-label={`${coupon.code} uses`}
          value={Math.min(100, (coupon.redemptionCount / Math.max(1, coupon.maxRedemptions)) * 100)}
        />
      </div>
    );

  const live = (coupon: Coupon) =>
    canUpdate ? (
      <AvailabilitySwitch
        label={`${coupon.code} live`}
        checked={coupon.isActive}
        onCheckedChange={(isActive) =>
          update.mutateAsync({ id: coupon.id, isActive }).then(() => {
            toast.success(isActive ? `${coupon.code} is live` : `${coupon.code} is off`);
          })
        }
      />
    ) : (
      <Badge variant={coupon.isActive ? "success" : "secondary"}>
        {coupon.isActive ? "Live" : "Off"}
      </Badge>
    );

  const actions = (coupon: Coupon) =>
    canDelete ? (
      <RowActions label={`Actions for ${coupon.code}`}>
        <DropdownMenuGroup>
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => {
              confirm.ask(coupon);
            }}
          >
            <HugeiconsIcon icon={Delete02Icon} strokeWidth={2} />
            Delete
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </RowActions>
    ) : null;

  return (
    <PageShell
      title="Coupons"
      description="Codes guests type at checkout. Each one points at an offer."
    >
      {promotions.length === 0 ? null : (
        <Gate resource="coupon" operation="create">
          <CreateCoupon promotions={promotions} onCreated={refresh} />
        </Gate>
      )}

      {update.error === null ? null : <Denial error={update.error} resource="coupon" />}
      {remove.error === null ? null : <Denial error={remove.error} resource="coupon" />}

      {promotions.length === 0 ? (
        <Empty
          icon={CouponPercentIcon}
          title="No offers to attach a code to"
          detail="Create a promotion first - a code on its own has nothing to give away."
          action={
            <Button variant="outline" render={<Link href="/manage/promotions" />}>
              Go to promotions
            </Button>
          }
        />
      ) : coupons.data === undefined ? (
        <ListSkeleton />
      ) : coupons.data.items.length === 0 ? (
        <Empty
          icon={CouponPercentIcon}
          title="No codes yet"
          detail="Add one above and guests can type it at checkout straight away."
        />
      ) : (
        <DataList
          caption="Coupon codes"
          rows={coupons.data.items}
          rowKey={(coupon) => coupon.id}
          columns={[
            {
              key: "code",
              header: "Code",
              cell: (coupon) => <span className="font-medium font-mono">{coupon.code}</span>,
            },
            {
              key: "offer",
              header: "Offer",
              cell: (coupon) => (
                <span className="text-muted-foreground">{coupon.promotionName}</span>
              ),
            },
            { key: "usage", header: "Used", className: "w-48", cell: usage },
            { key: "live", header: "Live", className: "w-20", cell: live },
            {
              key: "actions",
              header: <span className="sr-only">Actions</span>,
              className: "w-12 text-right",
              cell: actions,
            },
          ]}
          item={(coupon) => (
            <Item variant="outline" size="sm">
              <ItemContent className="min-w-0">
                <ItemTitle>
                  <span className="font-mono">{coupon.code}</span>
                </ItemTitle>
                <ItemDescription>
                  {coupon.promotionName} · used {coupon.redemptionCount}
                  {coupon.maxRedemptions === null ? "" : ` of ${String(coupon.maxRedemptions)}`}
                </ItemDescription>
              </ItemContent>
              <ItemActions>
                {live(coupon)}
                {actions(coupon)}
              </ItemActions>
            </Item>
          )}
        />
      )}

      <ConfirmDialog
        open={confirm.open}
        onOpenChange={confirm.setOpen}
        title={`Delete ${confirm.target?.code ?? "this code"}?`}
        description="Guests who type it at checkout are told it does not exist. To pause it, switch it off instead."
        pending={remove.isPending}
        onConfirm={() => {
          if (confirm.target !== null) remove.mutate({ id: confirm.target.id });
        }}
      />
    </PageShell>
  );
}

function CreateCoupon({
  promotions,
  onCreated,
}: {
  promotions: Promotion[];
  onCreated: () => void;
}) {
  const trpc = useTRPC();
  const [code, setCode] = useState("");
  const [promotionId, setPromotionId] = useState(promotions[0]?.id ?? "");
  const [cap, setCap] = useState("");
  const create = useMutation(
    trpc.coupon.create.mutationOptions({
      onSuccess: (created) => {
        setCode("");
        setCap("");
        toast.success(`${created.code} is live`, {
          description: "Guests can type it at checkout now.",
        });
        onCreated();
      },
    }),
  );

  const codeShort = code.trim() !== "" && code.trim().length < 3;
  const capInvalid = cap.trim() !== "" && !COUNT.test(cap.trim());
  const ready = code.trim().length >= 3 && promotionId !== "" && !capInvalid;
  const submit = () => {
    if (!ready) return;
    create.mutate({
      promotionId,
      code: code.trim(),
      ...(cap.trim() === "" ? {} : { maxRedemptions: Math.max(1, Number(cap) || 1) }),
    });
  };

  return (
    <div className="flex flex-col gap-3">
      <CreateRow onSubmit={submit}>
        <Field className="w-full sm:w-44" data-invalid={codeShort}>
          <FieldLabel htmlFor="coupon-code">Code</FieldLabel>
          <Input
            id="coupon-code"
            value={code}
            aria-invalid={codeShort}
            autoComplete="off"
            onChange={(event) => {
              setCode(event.target.value.toUpperCase());
            }}
            placeholder="LUNCH20"
          />
        </Field>
        <Field className="w-auto min-w-48 flex-1">
          <FieldLabel htmlFor="coupon-offer">Offer</FieldLabel>
          <OptionSelect
            id="coupon-offer"
            value={promotionId}
            onValueChange={setPromotionId}
            options={promotions.map((promotion) => ({
              value: promotion.id,
              label: promotion.name,
            }))}
          />
        </Field>
        <Field className="w-full sm:w-32" data-invalid={capInvalid}>
          <FieldLabel htmlFor="coupon-cap">Use limit</FieldLabel>
          <Input
            id="coupon-cap"
            value={cap}
            inputMode="numeric"
            placeholder="No limit"
            aria-invalid={capInvalid}
            onChange={(event) => {
              setCap(event.target.value);
            }}
          />
        </Field>
        <Button type="submit" disabled={create.isPending || !ready}>
          {create.isPending ? (
            <Spinner data-icon="inline-start" />
          ) : (
            <HugeiconsIcon icon={Add01Icon} strokeWidth={2} data-icon="inline-start" />
          )}
          Add code
        </Button>
        {codeShort || capInvalid ? (
          <FieldError className="basis-full">
            {codeShort
              ? "A code needs at least three characters."
              : "A use limit is a whole number, like 100. Leave it empty for no limit."}
          </FieldError>
        ) : null}
      </CreateRow>
      {create.error === null ? null : <Denial error={create.error} resource="coupon" />}
    </div>
  );
}
