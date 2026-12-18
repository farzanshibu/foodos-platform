/**
 * SOT: guest-cart-page, checkout, walk-in-allocation, order-placement
 * WHAT   The basket, priced by the server, and the two ways it becomes an order.
 * WHY    There are two, and they are genuinely different. Somebody who scanned the code ON a
 *        table already has a place, so they just order. Somebody who scanned at the door does
 *        not: they send the basket, staff seat them, and only then does it become an order -
 *        at the place staff chose, which is where it will actually be carried to.
 * HOW    Everything with a currency symbol came back from `quote.price` or the shared basket.
 *        The browser holds lines and quantities; it never holds a total and never sends one.
 * HOW    The order button lives in the same pinned slot above the tab bar as the menu's
 *        basket bar, so the thumb finds it where it already was. Removing a line takes effect
 *        at once and offers Undo, rather than asking first.
 * HOW    A tip is one of TIP_PERCENTS, "No tip" until the diner picks otherwise, and its
 *        amount is `tipPaiseFor` on the server's own subtotal and discount - the formula the
 *        service applies - so the total on the button is the total that will be stored. Only
 *        the percentage is sent, and only when it is not zero. A cinema seat also says WHEN:
 *        now, or held for the interval (`serveTiming`), and every "table" reads "seat".
 * HOW    Every word is the diner's language; the order button and the tip and timing choices
 *        wrap rather than clip, because "Deliver to seat J12 at the interval" is longer in
 *        Tamil than in English. Dish names and notes are the diner's and restaurant's own.
 * HOW    The phone is sent without the spaces and dashes people type into it; the service
 *        normalises the rest, so "98765 43210" is one diner whichever way it was written.
 * WHERE  services/catalog/src/quote.handlers.ts, services/orders/src/cart.handlers.ts,
 *        packages/contracts/src/resources/orders.contract.ts, loyalty.tsx
 */
"use client";

import {
  type OutputOf,
  type PlaceKind,
  SERVE_TIMINGS,
  type ServeTiming,
  TIP_PERCENTS,
  type TipPercent,
  tipPaiseFor,
} from "@foodos/contracts";
import { Alert, AlertDescription, AlertTitle } from "@foodos/ui/alert";
import { Badge } from "@foodos/ui/badge";
import { Button } from "@foodos/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@foodos/ui/card";
import { Denial } from "@foodos/ui/denial";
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
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@foodos/ui/field";
import { Input } from "@foodos/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@foodos/ui/input-group";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemFooter,
  ItemSeparator,
} from "@foodos/ui/item";
import { cn } from "@foodos/ui/lib/utils";
import { Separator } from "@foodos/ui/separator";
import { Skeleton } from "@foodos/ui/skeleton";
import { Spinner } from "@foodos/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@foodos/ui/toggle-group";
import {
  Cancel01Icon,
  CouponPercentIcon,
  DiningTableIcon,
  Note01Icon,
  PopcornIcon,
  SeatSelectorIcon,
  ShoppingBasket01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { type CartLine, useCartStore } from "@/features/table/cart-store";
import { QuantityStepper } from "@/features/table/drawer-parts";
import { guestToast } from "@/features/table/guest-toast";
import { useCopy } from "@/features/table/i18n/locale-provider";
import type { Translate } from "@/features/table/i18n/translate";
import { BasketPoints, type PhoneState, useLoyaltyProgramme } from "@/features/table/loyalty";
import { useTableCart } from "@/features/table/table-cart-provider";
import { AddedBy, TableParty } from "@/features/table/table-party";
import { useTRPC } from "@/trpc/react";

type PricedCart = OutputOf<"quote", "read">;
type PricedLine = PricedCart["lines"][number];
/**
 * A choice in a guest toggle row: 44px tall, unmistakably on when it is on, and allowed to
 * wrap - "ടിപ്പ് വേണ്ട" does not fit a quarter of a phone on one line.
 */
const CHOICE =
  "h-auto min-h-11 flex-1 whitespace-normal py-2 text-center leading-snug aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary";

export function CartPage({
  branchId,
  placeId,
  placeKind,
  placeLabel,
  guestName,
  guestPhone,
  pollSeconds,
}: {
  branchId: string;
  placeId: string | null;
  placeKind: PlaceKind | null;
  placeLabel: string | null;
  guestName: string | null;
  guestPhone: string | null;
  pollSeconds: number;
}) {
  const trpc = useTRPC();
  const router = useRouter();

  const lines = useCartStore((state) => state.lines);
  const hasHydrated = useCartStore((state) => state.hasHydrated);
  const pendingCartId = useCartStore((state) => state.pendingCartId);
  const setPendingCartId = useCartStore((state) => state.setPendingCartId);
  const clear = useCartStore((state) => state.clear);

  /**
   * The basket, whichever kind this is. Seated, it lives on the server because three phones
   * write to it; unseated, it is this browser's own. `setQuantity` and `remove` route to the
   * right one, so nothing below this line has to know which.
   */
  const table = useTableCart();
  const removeLine = useRemoveWithUndo();

  const [coupon, setCoupon] = useState("");
  const [applied, setApplied] = useState<string | null>(null);
  const [name, setName] = useState(guestName ?? "");
  const [phone, setPhone] = useState(guestPhone ?? "");
  /** "No tip" until the diner says otherwise. Never pre-selected. */
  const [tipPercent, setTipPercent] = useState<TipPercent>(0);
  const [timing, setTiming] = useState<ServeTiming>("asap");

  /**
   * Only the unshared basket is priced from here. A shared one is priced by the service that
   * owns it and arrives already costed, so quoting it again from this phone's copy would be a
   * second answer to a question that already has one - and the two would disagree the moment
   * somebody else added a dish.
   *
   * The previous answer stays on screen while a changed basket is re-quoted, so a quantity
   * tap does not blank the list. If a line was added or taken away since, its rows are held
   * still until the new answer lands: their positions no longer match the basket they edit.
   */
  const quote = useQuery(
    trpc.quote.price.queryOptions(
      {
        branchId,
        lines,
        orderType: "dine_in",
        ...(applied === null ? {} : { couponCode: applied }),
      },
      {
        enabled: !table.isShared && lines.length > 0,
        placeholderData: (previous) => previous,
      },
    ),
  );

  const seated = useSeating(pendingCartId, pollSeconds);

  const send = useMutation(
    trpc.cart.create.mutationOptions({
      onSuccess: (created) => {
        setPendingCartId(created.id);
      },
    }),
  );

  const place = useMutation(
    trpc.order.create.mutationOptions({
      onSuccess: (order) => {
        clear();
        router.push(`/t/orders?placed=${order.orderNumber}`);
      },
    }),
  );

  const view = basketView({
    shared: table.isShared,
    sharedPriced: table.priced,
    joining: table.joining,
    localPriced: quote.data,
    localCount: lines.length,
    hasHydrated,
  });
  const priced = view.priced;
  if (view.settling) return <BasketSkeleton />;
  if (view.lineCount === 0) return <EmptyBasket />;

  const destination = destinationOf(seated, { id: placeId, kind: placeKind, label: placeLabel });
  const waiting = seated?.status === "awaiting_place";
  const editable = pendingCartId === null;
  /** Showing the last quote while the next is asked. Its total is not the one to send. */
  const repricing = !table.isShared && quote.isPlaceholderData;
  /** A line was added or removed since that quote, so its rows no longer line up with ours. */
  const misaligned = repricing && quote.data?.lines.length !== lines.length;

  const terms = checkoutTerms({
    priced,
    tipPercent,
    timing,
    placeKind: destination.kind,
    onPercent: setTipPercent,
  });

  const confirmOrder = (confirmedPlaceId: string | null) => {
    place.mutate(
      orderInput({
        branchId,
        placeId: confirmedPlaceId,
        cartId: table.cartId,
        lines,
        couponCode: applied,
        guestName: name,
        guestPhone: phone,
        tipPercent: terms.tipPercent,
        serveTiming: terms.serveTiming,
      }),
    );
  };

  return (
    <div className="flex flex-col gap-5">
      <BasketHeading
        count={(priced?.lines ?? lines).reduce((total, line) => total + line.quantity, 0)}
      />

      <SeatingBanner
        waiting={waiting}
        placeKind={destination.kind}
        placeLabel={destination.allocated ? destination.label : null}
      />

      <TableParty members={table.members} stream={table.stream} placeKind={destination.kind} />

      <CartLines
        lines={priced?.lines ?? []}
        attribution={table.attribution}
        /* Local quantities are read live, so a second tap counts before the re-quote lands. */
        quantityAt={(index, line) =>
          table.isShared ? line.quantity : (lines[index]?.quantity ?? line.quantity)
        }
        editable={editable && !misaligned}
        locked={!editable}
        onQuantity={table.setQuantity}
        onRemove={removeLine}
      />

      {destination.kind === "seat" ? <WhenPicker value={timing} onValue={setTiming} /> : null}

      <Summary
        editable={editable}
        coupon={coupon}
        applied={applied}
        onCoupon={setCoupon}
        onApply={() => {
          setApplied(coupon.trim() === "" ? null : coupon.trim());
        }}
        onClearCoupon={() => {
          setCoupon("");
          setApplied(null);
        }}
        error={quote.error}
        priced={priced ?? null}
        stale={repricing}
        tip={terms.tip}
        points={<PointsFor priced={priced} editable={editable} phone={phone} />}
      />

      {editable ? (
        <GuestDetails name={name} phone={phone} onName={setName} onPhone={setPhone} />
      ) : null}

      {send.error === null ? null : <Denial error={send.error} />}
      {place.error === null ? null : <Denial error={place.error} />}

      <CheckoutButton
        placeId={destination.id}
        placeKind={destination.kind}
        placeLabel={destination.label}
        waiting={waiting}
        ready={priced !== undefined && !repricing}
        busy={send.isPending || place.isPending}
        timing={terms.serveTiming}
        totalPaise={priced === undefined ? null : priced.totalPaise + terms.tipPaise}
        onSend={() => {
          send.mutate({ branchId, orderType: "dine_in", lines });
        }}
        onPlace={confirmOrder}
      />
    </div>
  );
}

type Place = { id: string | null; kind: PlaceKind | null; label: string | null };

/**
 * The tip and the timing as they will actually be sent. Nothing to pay means nothing to tip
 * on: the picker is not offered and no tip goes out, whatever was pressed before a coupon
 * took the total to zero. Only a seat can wait for the interval; anywhere else it is "now".
 */
function checkoutTerms(args: {
  priced: PricedCart | undefined;
  tipPercent: TipPercent;
  timing: ServeTiming;
  placeKind: PlaceKind | null;
  onPercent: (percent: TipPercent) => void;
}): { tipPercent: TipPercent; tipPaise: number; serveTiming: ServeTiming; tip: TipChoice | null } {
  const serveTiming: ServeTiming = args.placeKind === "seat" ? args.timing : "asap";
  const priced = args.priced;
  if (
    priced === undefined ||
    priced.totalPaise === 0 ||
    priced.subtotalPaise - priced.discountPaise <= 0
  ) {
    return { tipPercent: 0, tipPaise: 0, serveTiming, tip: null };
  }
  const tipPaise = tipPaiseFor(priced.subtotalPaise, priced.discountPaise, args.tipPercent);
  return {
    tipPercent: args.tipPercent,
    tipPaise,
    serveTiming,
    tip: {
      percent: args.tipPercent,
      paise: tipPaise,
      subtotalPaise: priced.subtotalPaise,
      discountPaise: priced.discountPaise,
      onPercent: args.onPercent,
    },
  };
}

/** The loyalty line, told whether the phone field below is there and filled in. */
function PointsFor({
  priced,
  editable,
  phone,
}: {
  priced: PricedCart | undefined;
  editable: boolean;
  phone: string;
}) {
  if (priced === undefined) return null;
  const state: PhoneState = !editable ? "unknown" : phone.trim() === "" ? "missing" : "given";
  return (
    <BasketPoints
      subtotalPaise={priced.subtotalPaise}
      discountPaise={priced.discountPaise}
      phone={state}
    />
  );
}

/**
 * Where this order is going, decided once. Staff allocation wins over whatever the QR said,
 * because staff allocate second and they are looking at the room.
 */
function destinationOf(
  seated: ReturnType<typeof useSeating>,
  scanned: Place,
): Place & { allocated: boolean } {
  if (seated?.status !== "allocated") return { ...scanned, allocated: false };
  return {
    id: seated.placeId ?? scanned.id,
    kind: seated.placeKind ?? scanned.kind,
    label: seated.placeLabel ?? scanned.label,
    allocated: true,
  };
}

/**
 * The phone as the contract's pattern accepts it: the spaces, dashes, dots and brackets people
 * type to make a number readable are taken out, so "98765 43210" is sent rather than refused
 * as not a phone number. Only separators go - a stray letter still reaches the contract and is
 * refused there. The country code is the service's job (normalizePhone), not this screen's.
 */
function dialable(phone: string): string {
  return phone.replace(/[\s().\-\u2010-\u2015]/g, "");
}

/** Everything the order needs, assembled once. No price: the server puts that on. */
function orderInput(args: {
  branchId: string;
  placeId: string | null;
  cartId: string | null;
  lines: CartLine[];
  couponCode: string | null;
  guestName: string;
  guestPhone: string;
  tipPercent: TipPercent;
  serveTiming: ServeTiming;
}) {
  return {
    branchId: args.branchId,
    orderType: "dine_in" as const,
    ...(args.placeId === null ? {} : { placeId: args.placeId }),
    /**
     * Naming the basket makes the SERVER read its lines, which is what carries everyone's
     * attribution onto the order - and means the phone confirming cannot send a list that
     * is already stale because somebody added a dish a second ago.
     */
    ...(args.cartId === null ? {} : { cartId: args.cartId }),
    lines: args.lines,
    ...(args.couponCode === null ? {} : { couponCode: args.couponCode }),
    ...(args.guestName.trim() === "" ? {} : { guestName: args.guestName.trim() }),
    ...(dialable(args.guestPhone) === "" ? {} : { guestPhone: dialable(args.guestPhone) }),
    /** Omitted means no tip and "now" - the contract's own defaults, so neither is sent. */
    ...(args.tipPercent === 0 ? {} : { tipPercent: args.tipPercent }),
    ...(args.serveTiming === "asap" ? {} : { serveTiming: args.serveTiming }),
  };
}

/**
 * Out at once, with a way back. A local line is put back exactly where it was; a shared
 * dish is added again. A shared combo cannot be rebuilt from its priced form - it does not
 * say which group each part came from - so that one just says it went.
 */
function useRemoveWithUndo(): (index: number, line: PricedLine) => void {
  const { t } = useCopy();
  const table = useTableCart();
  const lines = useCartStore((state) => state.lines);
  const insertAt = useCartStore((state) => state.insertAt);

  return (index, line) => {
    const held = table.isShared ? restorable(line) : (lines[index] ?? null);
    table.remove(index);
    const undo =
      held === null
        ? {}
        : {
            action: {
              label: t("common.undo"),
              onAction: () => {
                if (table.isShared) table.add(held);
                else insertAt(index, held);
              },
            },
          };
    guestToast(t("basket.removed", { name: line.nameSnapshot }), undo);
  };
}

function BasketHeading({ count }: { count: number }) {
  const { t } = useCopy();
  return (
    <div className="flex items-baseline justify-between gap-3">
      <h1 className="font-semibold text-foreground text-xl">{t("basket.title")}</h1>
      <span className="text-muted-foreground text-sm tabular-nums">
        {t("basket.count", { count })}
      </span>
    </div>
  );
}

/**
 * A priced dish turned back into what was chosen, for Undo on a shared basket. Every part of
 * an item line survives pricing; a combo's group of origin does not, so combos return null.
 */
function restorable(line: PricedLine): CartLine | null {
  if (line.kind !== "item") return null;
  const groups = new Map<string, string[]>();
  for (const modifier of line.modifiers) {
    groups.set(modifier.modifierId, [
      ...(groups.get(modifier.modifierId) ?? []),
      modifier.optionId,
    ]);
  }
  return {
    kind: "item",
    itemId: line.itemId,
    ...(line.variantId === null ? {} : { variantId: line.variantId }),
    quantity: line.quantity,
    modifiers: [...groups].map(([modifierId, optionIds]) => ({ modifierId, optionIds })),
    ...(line.notes === null ? {} : { notes: line.notes }),
  };
}

/**
 * One button, three sentences, depending on where the person is standing. Split out because
 * the decision is the interesting part and it should be readable in one screen. It sits in
 * the pinned slot above the tab bar; the layout reserves that height.
 */
function CheckoutButton({
  placeId,
  placeKind,
  placeLabel,
  waiting,
  ready,
  busy,
  timing,
  totalPaise,
  onSend,
  onPlace,
}: {
  placeId: string | null;
  placeKind: PlaceKind | null;
  placeLabel: string | null;
  waiting: boolean;
  ready: boolean;
  busy: boolean;
  timing: ServeTiming;
  /** Null until the server has priced it: no figure rather than a wrong one. Tip included. */
  totalPaise: number | null;
  onSend: () => void;
  onPlace: (placeId: string | null) => void;
}) {
  const { t, money } = useCopy();
  const verb = checkoutVerb(t, placeId, placeKind, placeLabel, timing);
  const label = waiting
    ? placeKind === "seat"
      ? t("checkout.waitingSeat")
      : t("checkout.waitingTable")
    : busy
      ? t("common.sending")
      : totalPaise === null
        ? verb
        : t("checkout.withTotal", { action: verb, price: money(totalPaise) });

  return (
    <div className="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-20 px-4 pb-3">
      <div className="mx-auto max-w-2xl">
        <Button
          size="touch"
          className="h-auto min-h-11 w-full whitespace-normal py-2 text-center leading-snug"
          disabled={waiting || !ready || busy}
          onClick={() => {
            // Seated already - they scanned the place, or staff just allocated one. With no
            // place, they scanned at the door, so this goes to the counter to be seated.
            if (placeId === null) onSend();
            else onPlace(placeId);
          }}
        >
          {waiting || busy ? <Spinner data-icon="inline-start" /> : null}
          {label}
        </Button>
      </div>
    </div>
  );
}

/** What the order button says, as whole sentences so each translates as one. */
function checkoutVerb(
  t: Translate,
  placeId: string | null,
  placeKind: PlaceKind | null,
  placeLabel: string | null,
  timing: ServeTiming,
): string {
  if (placeId === null) return t("checkout.send");
  if (placeLabel === null) return t("checkout.place");
  if (placeKind === "seat") {
    return timing === "interval"
      ? t("checkout.toSeatInterval", { label: placeLabel })
      : t("checkout.toSeat", { label: placeLabel });
  }
  return t("checkout.forTable", { label: placeLabel });
}

/**
 * Which basket this screen is showing, and whether it is ready to be shown.
 *
 * The two kinds settle differently and the distinction is the whole point of separating this
 * out: a shared basket is not empty because this phone has not read it yet, and a local one is
 * not ready because storage rehydrated. Getting that wrong flashes "nothing in your order yet"
 * over somebody else's dishes, which reads as having lost the order.
 */
function basketView(args: {
  shared: boolean;
  sharedPriced: PricedCart | null;
  joining: boolean;
  localPriced: PricedCart | undefined;
  localCount: number;
  hasHydrated: boolean;
}): { priced: PricedCart | undefined; lineCount: number; settling: boolean } {
  if (args.shared) {
    return {
      priced: args.sharedPriced ?? undefined,
      lineCount: args.sharedPriced?.lines.length ?? 0,
      settling: args.sharedPriced === null || args.joining,
    };
  }
  return {
    priced: args.localPriced,
    lineCount: args.localCount,
    settling: !args.hasHydrated,
  };
}

/**
 * The basket's contents, priced. Quantity controls disappear once the basket has been sent:
 * it is with the counter now. At one, the minus becomes a bin.
 */
function CartLines({
  lines,
  attribution,
  quantityAt,
  editable,
  locked,
  onQuantity,
  onRemove,
}: {
  lines: readonly PricedLine[];
  /** Parallel to `lines`, and empty when the basket is not shared. */
  attribution: readonly { lineId: string; addedByName: string | null; isMine: boolean }[];
  quantityAt: (index: number, line: PricedLine) => number;
  /** Controls usable right now. */
  editable: boolean;
  /** Sent to the counter: no controls at all, only the count. */
  locked: boolean;
  onQuantity: (index: number, quantity: number) => void;
  onRemove: (index: number, line: PricedLine) => void;
}) {
  if (lines.length === 0) {
    return (
      <div className="flex flex-col gap-3">
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-20 w-full" />
      </div>
    );
  }

  return (
    <ul className="flex flex-col">
      {lines.map((line, index) => (
        <li key={attribution[index]?.lineId ?? `${line.kind}-${String(index)}`}>
          {index === 0 ? null : <ItemSeparator className="my-0" />}
          <CartLineRow
            line={line}
            who={attribution[index]}
            quantity={quantityAt(index, line)}
            editable={editable}
            locked={locked}
            onQuantity={(next) => {
              onQuantity(index, next);
            }}
            onRemove={() => {
              onRemove(index, line);
            }}
          />
        </li>
      ))}
    </ul>
  );
}

function CartLineRow({
  line,
  who,
  quantity,
  editable,
  locked,
  onQuantity,
  onRemove,
}: {
  line: PricedLine;
  who: { addedByName: string | null; isMine: boolean } | undefined;
  quantity: number;
  editable: boolean;
  locked: boolean;
  onQuantity: (next: number) => void;
  onRemove: () => void;
}) {
  const { t, money } = useCopy();
  const variant =
    line.kind === "item" && line.variantNameSnapshot !== null
      ? ` · ${line.variantNameSnapshot}`
      : "";
  const detail =
    line.kind === "combo"
      ? line.children.map((child) => `${String(child.quantity)}× ${child.nameSnapshot}`).join(", ")
      : line.modifiers.map((modifier) => modifier.nameSnapshot).join(", ");
  const was = line.kind === "combo" && line.savingsPaise > 0 ? line.referencePricePaise : null;

  return (
    <Item size="sm" className="-mx-3.5 items-start">
      <ItemContent className="min-w-0">
        <p className="font-medium text-foreground leading-snug">
          {line.nameSnapshot}
          {variant} <AddedBy name={who?.addedByName ?? null} isMine={who?.isMine ?? true} />
        </p>
        {detail === "" ? null : <ItemDescription>{detail}</ItemDescription>}
        {line.notes === null ? null : (
          <p className="flex items-start gap-1.5 text-muted-foreground text-xs">
            <HugeiconsIcon
              icon={Note01Icon}
              strokeWidth={2}
              className="mt-px size-3.5 shrink-0"
              aria-label={t("basket.note")}
            />
            <span className="italic">{line.notes}</span>
          </p>
        )}
      </ItemContent>
      <ItemActions className="flex-col items-end gap-0.5">
        <span className="font-medium text-foreground tabular-nums">
          {money(line.lineTotalPaise)}
        </span>
        {was === null ? null : (
          <s className="text-muted-foreground text-xs tabular-nums">{money(was * line.quantity)}</s>
        )}
        {locked ? (
          <span className="text-muted-foreground text-xs tabular-nums">× {line.quantity}</span>
        ) : null}
      </ItemActions>
      {locked ? null : (
        <ItemFooter>
          <QuantityStepper
            label={t("stepper.quantityOf", { name: line.nameSnapshot })}
            value={quantity}
            max={line.kind === "item" ? 50 : 20}
            disabled={!editable}
            onChange={onQuantity}
            onRemove={onRemove}
          />
        </ItemFooter>
      )}
    </Item>
  );
}

/**
 * Polls the sent basket until staff seat it, and only while one is actually out there. The
 * interval is the server's, handed out with the QR session, so a busy branch can slow every
 * phone in the room from one setting.
 */
function useSeating(pendingCartId: string | null, pollSeconds: number) {
  const trpc = useTRPC();
  const pending = useQuery(
    trpc.cart.get.queryOptions(
      { limit: 1, cursor: null, ...(pendingCartId === null ? {} : { id: pendingCartId }) },
      { enabled: pendingCartId !== null, refetchInterval: pollSeconds * 1000 },
    ),
  );
  return pending.data?.items[0] ?? null;
}

/**
 * The basket has not come back from storage, or the shared one from the server, yet. Kept
 * apart from "empty" so the two are never confused: showing "your basket is empty" during
 * hydration reads as having lost somebody's order.
 */
function BasketSkeleton() {
  return (
    <div className="flex flex-col gap-5" aria-busy="true">
      <Skeleton className="h-7 w-40" />
      <Skeleton className="h-20 w-full" />
      <Skeleton className="h-20 w-full" />
      <Skeleton className="h-32 w-full" />
    </div>
  );
}

function EmptyBasket() {
  const { t } = useCopy();
  return (
    <Empty className="py-16">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <HugeiconsIcon icon={ShoppingBasket01Icon} strokeWidth={2} />
        </EmptyMedia>
        <EmptyTitle>{t("basket.emptyTitle")}</EmptyTitle>
        <EmptyDescription>{t("basket.empty")}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button size="touch" render={<Link href="/t" />}>
          {t("common.browseMenu")}
        </Button>
      </EmptyContent>
    </Empty>
  );
}

/** Where somebody is in the walk-in handshake, said in one sentence. */
function SeatingBanner({
  waiting,
  placeKind,
  placeLabel,
}: {
  waiting: boolean;
  placeKind: PlaceKind | null;
  placeLabel: string | null;
}) {
  const { t } = useCopy();
  if (waiting) {
    return (
      <Alert variant="info">
        <Spinner />
        <AlertTitle>{t("seating.sentTitle")}</AlertTitle>
        <AlertDescription>{t("seating.sent")}</AlertDescription>
      </Alert>
    );
  }
  if (placeLabel === null) return null;
  return (
    <Alert variant="success">
      <HugeiconsIcon
        icon={placeKind === "seat" ? SeatSelectorIcon : DiningTableIcon}
        strokeWidth={2}
      />
      <AlertTitle>
        {placeKind === "seat"
          ? t("seating.atSeat", { label: placeLabel })
          : t("seating.atTable", { label: placeLabel })}
      </AlertTitle>
      <AlertDescription>{t("seating.confirm")}</AlertDescription>
    </Alert>
  );
}

function Totals({
  priced,
  stale,
  tipPaise,
}: {
  priced: PricedCart | null;
  stale: boolean;
  /** Not in the server's priced cart yet - it is added when the order is placed. */
  tipPaise: number;
}) {
  const { t, money } = useCopy();
  if (priced === null) {
    return (
      <div className="flex flex-col gap-2" aria-busy="true">
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-6 w-full" />
      </div>
    );
  }
  const rows: readonly (readonly [string, string])[] = [
    [t("totals.subtotal"), money(priced.subtotalPaise)],
    ...(priced.discountPaise === 0
      ? []
      : [[t("totals.discount"), `− ${money(priced.discountPaise)}`] as const]),
    ...(priced.taxPaise === 0 ? [] : [[t("totals.tax"), money(priced.taxPaise)] as const]),
    ...(priced.serviceChargePaise === 0
      ? []
      : [[t("totals.serviceCharge"), money(priced.serviceChargePaise)] as const]),
    ...(priced.packagingPaise === 0
      ? []
      : [[t("totals.packaging"), money(priced.packagingPaise)] as const]),
    ...(tipPaise === 0 ? [] : [[t("totals.tip"), money(tipPaise)] as const]),
  ];
  return (
    <dl
      className={cn("flex flex-col gap-1.5 text-sm transition-opacity", stale && "opacity-60")}
      aria-busy={stale}
    >
      {rows.map(([label, value]) => (
        <div key={label} className="flex justify-between gap-3 text-muted-foreground">
          <dt>{label}</dt>
          <dd className="tabular-nums">{value}</dd>
        </div>
      ))}
      <Separator className="my-1" />
      <div className="flex justify-between gap-3 font-semibold text-base text-foreground">
        <dt>{t("common.total")}</dt>
        <dd className="tabular-nums">{money(priced.totalPaise + tipPaise)}</dd>
      </div>
    </dl>
  );
}

/** The offer box and the totals. One card, because they are one conversation about money. */
function Summary({
  editable,
  coupon,
  applied,
  onCoupon,
  onApply,
  onClearCoupon,
  error,
  priced,
  stale,
  tip,
  points,
}: {
  editable: boolean;
  coupon: string;
  applied: string | null;
  onCoupon: (value: string) => void;
  onApply: () => void;
  onClearCoupon: () => void;
  error: React.ComponentProps<typeof Denial>["error"];
  priced: PricedCart | null;
  stale: boolean;
  /** Null when there is nothing to pay, so nothing to tip on. */
  tip: TipChoice | null;
  /** The loyalty line, which renders nothing without an active programme. */
  points: React.ReactNode;
}) {
  const { t } = useCopy();
  return (
    <Card size="sm">
      <CardContent className="flex flex-col gap-4">
        {editable ? (
          applied === null ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                onApply();
              }}
            >
              <InputGroup className="h-11">
                <InputGroupAddon>
                  <HugeiconsIcon icon={CouponPercentIcon} strokeWidth={2} />
                </InputGroupAddon>
                <InputGroupInput
                  aria-label={t("offer.code")}
                  placeholder={t("offer.code")}
                  autoComplete="off"
                  autoCapitalize="characters"
                  enterKeyHint="go"
                  value={coupon}
                  onChange={(event) => {
                    onCoupon(event.target.value.toUpperCase());
                  }}
                />
                <InputGroupAddon align="inline-end">
                  <InputGroupButton type="submit" size="sm" disabled={coupon.trim() === ""}>
                    {t("offer.apply")}
                  </InputGroupButton>
                </InputGroupAddon>
              </InputGroup>
            </form>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <Badge variant="success">
                <HugeiconsIcon icon={CouponPercentIcon} strokeWidth={2} data-icon="inline-start" />
                {applied}
              </Badge>
              <Button variant="ghost" size="sm" onClick={onClearCoupon}>
                <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} data-icon="inline-start" />
                {t("offer.remove")}
              </Button>
            </div>
          )
        ) : null}
        {error === null ? null : <Denial error={error} />}
        {tip === null ? null : <TipPicker tip={tip} />}
        <Totals priced={priced} stale={stale} tipPaise={tip === null ? 0 : tip.paise} />
        {points}
      </CardContent>
    </Card>
  );
}

type TipChoice = {
  percent: TipPercent;
  /** The chosen tip in paise, from `tipPaiseFor`. */
  paise: number;
  subtotalPaise: number;
  discountPaise: number;
  onPercent: (percent: TipPercent) => void;
};

/**
 * Four fixed choices, each showing what it comes to on THIS basket, so nobody does
 * percentages in their head. "No tip" is a choice like the others and the one that starts
 * pressed - a tip somebody did not choose is not a tip.
 */
function TipPicker({ tip }: { tip: TipChoice }) {
  const { t, money, percent: asPercent } = useCopy();
  return (
    <FieldSet className="gap-2">
      <FieldLegend variant="label">{t("tip.legend")}</FieldLegend>
      <ToggleGroup
        aria-label={t("tip.group")}
        variant="outline"
        deselectable={false}
        value={[String(tip.percent)]}
        onValueChange={(values) => {
          const next = TIP_PERCENTS.find((percent) => String(percent) === values[0]);
          if (next !== undefined) tip.onPercent(next);
        }}
        className="grid w-full grid-cols-4"
      >
        {TIP_PERCENTS.map((percent) => (
          <ToggleGroupItem
            key={percent}
            value={String(percent)}
            className={cn(CHOICE, "flex-col gap-0 px-1")}
          >
            <span>{percent === 0 ? t("tip.none") : asPercent(percent)}</span>
            {percent === 0 ? null : (
              <span className="font-normal text-muted-foreground text-xs tabular-nums">
                {money(tipPaiseFor(tip.subtotalPaise, tip.discountPaise, percent))}
              </span>
            )}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <FieldDescription>{t("tip.hint")}</FieldDescription>
    </FieldSet>
  );
}

/**
 * A cinema seat chooses when its order arrives: now, or held by the kitchen for the
 * interval so nobody walks a tray across the screen mid-film.
 */
function WhenPicker({
  value,
  onValue,
}: {
  value: ServeTiming;
  onValue: (next: ServeTiming) => void;
}) {
  const { t } = useCopy();
  return (
    <Card size="sm">
      <CardContent>
        <FieldSet className="gap-2">
          <FieldLegend variant="label">{t("when.legend")}</FieldLegend>
          <ToggleGroup
            aria-label={t("when.group")}
            variant="outline"
            deselectable={false}
            value={[value]}
            onValueChange={(values) => {
              const next = SERVE_TIMINGS.find((timing) => timing === values[0]);
              if (next !== undefined) onValue(next);
            }}
            className="w-full"
          >
            <ToggleGroupItem value="asap" className={CHOICE}>
              {t("when.now")}
            </ToggleGroupItem>
            <ToggleGroupItem value="interval" className={CHOICE}>
              <HugeiconsIcon icon={PopcornIcon} strokeWidth={2} data-icon="inline-start" />
              {t("when.interval")}
            </ToggleGroupItem>
          </ToggleGroup>
          <FieldDescription>
            {value === "interval" ? t("when.intervalHint") : t("when.nowHint")}
          </FieldDescription>
        </FieldSet>
      </CardContent>
    </Card>
  );
}

function GuestDetails({
  name,
  phone,
  onName,
  onPhone,
}: {
  name: string;
  phone: string;
  onName: (value: string) => void;
  onPhone: (value: string) => void;
}) {
  const { t } = useCopy();
  const programme = useLoyaltyProgramme();
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>{t("guest.title")}</CardTitle>
        <CardDescription>{t("guest.subtitle")}</CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup className="gap-4">
          <Field>
            <FieldLabel htmlFor="guest-name">{t("guest.name")}</FieldLabel>
            <Input
              id="guest-name"
              value={name}
              autoComplete="name"
              className="h-11"
              onChange={(event) => {
                onName(event.target.value);
              }}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="guest-phone">{t("guest.phone")}</FieldLabel>
            <Input
              id="guest-phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              value={phone}
              className="h-11"
              onChange={(event) => {
                onPhone(event.target.value);
              }}
            />
            <FieldDescription>
              {programme === null ? t("guest.phoneHint") : t("guest.phoneHintLoyalty")}
            </FieldDescription>
          </Field>
        </FieldGroup>
      </CardContent>
    </Card>
  );
}
