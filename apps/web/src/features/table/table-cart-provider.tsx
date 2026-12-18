/**
 * SOT: table-cart-provider, shared-basket-client, join-table, line-ops-client, basket-counts
 * WHAT   One basket API for both kinds of guest: somebody sitting at a table sharing a basket
 *        with the people around them, and somebody who has not been seated yet.
 * WHY    The two are genuinely different - one lives on the server because three phones write
 *        to it, the other lives in this browser because nobody else can see it - and every
 *        screen that adds a dish would otherwise have to know which it is dealing with.
 * HOW    Seated, every change is a line-level mutation and the server is the truth; a live
 *        nudge says when to re-read. Unseated, it is the local store exactly as before. The
 *        surface is the same either way, so a menu screen just calls `add`, and the tab bar
 *        and the menu read their counts from `useBasketEntries` without knowing which it is.
 * NOTE   Mounted ONCE, in the guest layout. Every screen reads the same instance through
 *        context rather than running its own copy - two instances would each try to sit down,
 *        and one person would arrive at the table as two members with two different names.
 * WHERE  use-cart-stream.ts, cart-store.ts, apps/web/src/features/table/item-sheet.tsx,
 *        guest-nav.tsx, menu-board.tsx
 */
"use client";

import type { OutputOf } from "@foodos/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef } from "react";

import { type CartLine, useCartStore } from "@/features/table/cart-store";
import { type StreamState, useCartStream } from "@/features/table/use-cart-stream";

export type { StreamState };

import { useTRPC } from "@/trpc/react";

type SharedCart = OutputOf<"cart", "read">["items"][number];

export type TableMember = {
  readonly sessionId: string;
  readonly name: string;
  readonly isYou: boolean;
};

export type TableCart = {
  /** True once the server has confirmed this basket belongs to a place, not to this phone. */
  readonly isShared: boolean;
  readonly cartId: string | null;
  readonly members: readonly TableMember[];
  /** Whose line is whose, positionally parallel to the priced lines. Empty when not shared. */
  readonly attribution: readonly { lineId: string; addedByName: string | null; isMine: boolean }[];
  readonly stream: StreamState;
  readonly joining: boolean;
  /**
   * The server's priced view of the shared basket, or null when this phone owns its own. The
   * prices are the server's every time - a basket that remembered one could disagree with the
   * kitchen, and with a table sharing it, with the other phones too.
   */
  readonly priced: SharedCart["priced"] | null;
  readonly status: SharedCart["status"] | null;
  add: (line: CartLine) => void;
  setQuantity: (index: number, quantity: number) => void;
  remove: (index: number) => void;
};

/**
 * A line id minted here rather than by the server, which is what makes every change
 * idempotent: a retry after a dropped connection carries the same id, so it re-adds nothing.
 */
const newLineId = () => crypto.randomUUID();

function useTableCartState(args: { seated: boolean; pollSeconds: number }): TableCart {
  const trpc = useTRPC();
  const queryClient = useQueryClient();

  const localLines = useCartStore((state) => state.lines);
  const localAdd = useCartStore((state) => state.add);
  const localRemoveAt = useCartStore((state) => state.removeAt);
  const localSetQuantityAt = useCartStore((state) => state.setQuantityAt);
  const localClear = useCartStore((state) => state.clear);
  const hasHydrated = useCartStore((state) => state.hasHydrated);

  const cartQuery = useQuery(
    trpc.cart.get.queryOptions({ limit: 1, cursor: null }, { enabled: args.seated }),
  );
  const cart = cartQuery.data?.items[0] ?? null;
  const isShared = cart?.isShared === true;
  /**
   * Seeing a table's basket is not belonging to it. A second phone, or a re-scan that minted a
   * new session, is shown the same basket but is not a member until it joins - and the service
   * answers every change from a non-member with "Cart not found". Joining is idempotent and
   * hands back the same basket, so the fix is to join, not to hide the basket.
   */
  const isMember = cart?.members.some((member) => member.isYou) ?? false;

  const refetch = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: trpc.cart.get.queryKey() });
  }, [queryClient, trpc]);

  const stream = useCartStream({
    cartId: cart?.id ?? null,
    enabled: isShared,
    pollSeconds: args.pollSeconds,
    onChange: refetch,
  });

  const join = useMutation(trpc.cart.create.mutationOptions({ onSuccess: refetch }));
  const update = useMutation(trpc.cart.update.mutationOptions({ onSuccess: refetch }));

  /**
   * Sit down, once.
   *
   * Whatever was picked before joining goes with them and is then cleared locally, so a
   * person who chose three dishes on the way to the table arrives with them rather than to an
   * empty basket - and the local copy does not linger to be sent a second time.
   *
   * The ref is the guard that matters: without it a re-render while the request is in flight
   * fires a second join, and `joining` alone flips too late to stop it.
   */
  const joined = useRef(false);
  useEffect(() => {
    if (!args.seated || !hasHydrated || joined.current) return;
    if (cartQuery.isLoading) return;
    if (cart !== null && (!cart.isShared || isMember)) return;
    joined.current = true;
    join.mutate(
      { branchId: "", orderType: "dine_in", lines: localLines },
      { onSuccess: () => localClear() },
    );
  }, [args.seated, hasHydrated, cartQuery.isLoading, cart, isMember, localLines, localClear, join]);

  const add = useCallback(
    (line: CartLine) => {
      if (!isShared || cart === null) {
        localAdd(line);
        return;
      }
      if (!isMember) {
        // Not in the party yet: join WITH this dish rather than failing it.
        join.mutate({ branchId: "", orderType: "dine_in", lines: [line] });
        return;
      }
      update.mutate({ action: "add_line", id: cart.id, lineId: newLineId(), line });
    },
    [isShared, isMember, cart, localAdd, join, update],
  );

  const setQuantity = useCallback(
    (index: number, quantity: number) => {
      if (!isShared || cart === null) {
        localSetQuantityAt(index, quantity);
        return;
      }
      const lineId = cart.attribution[index]?.lineId;
      if (lineId === undefined) return;
      update.mutate({ action: "set_quantity", id: cart.id, lineId, quantity });
    },
    [isShared, cart, localSetQuantityAt, update],
  );

  const remove = useCallback(
    (index: number) => {
      if (!isShared || cart === null) {
        localRemoveAt(index);
        return;
      }
      const lineId = cart.attribution[index]?.lineId;
      if (lineId === undefined) return;
      update.mutate({ action: "remove_line", id: cart.id, lineId });
    },
    [isShared, cart, localRemoveAt, update],
  );

  const priced = cart?.priced ?? null;
  const status = cart?.status ?? null;
  const members = cart?.members ?? [];
  const attribution = cart?.attribution ?? [];
  const cartId = cart?.id ?? null;
  const joining = join.isPending;

  /** Memoised: this is a context value, so a new object every render re-renders every screen. */
  return useMemo(
    () => ({
      isShared,
      cartId,
      members,
      attribution,
      stream,
      joining,
      priced,
      status,
      add,
      setQuantity,
      remove,
    }),
    [
      isShared,
      cartId,
      members,
      attribution,
      stream,
      joining,
      priced,
      status,
      add,
      setQuantity,
      remove,
    ],
  );
}

/* ── The single instance ─────────────────────────────────────────────────── */

const TableCartContext = createContext<TableCart | null>(null);

export function TableCartProvider(props: {
  seated: boolean;
  pollSeconds: number;
  children: React.ReactNode;
}) {
  const value = useTableCartState({ seated: props.seated, pollSeconds: props.pollSeconds });
  return <TableCartContext.Provider value={value}>{props.children}</TableCartContext.Provider>;
}

/**
 * Throws rather than handing back a lifeless default. A screen that adds a dish into a basket
 * that turns out not to exist is a bug that shows up as somebody's order silently missing,
 * which is exactly the failure this whole feature was built to stop.
 */
export function useTableCart(): TableCart {
  const value = useContext(TableCartContext);
  if (value === null) {
    throw new Error("useTableCart must be used inside a TableCartProvider.");
  }
  return value;
}

/* ── What is in it, for the counts ───────────────────────────────────────── */

export type BasketEntry = {
  readonly kind: "item" | "combo";
  /** The dish, for an item line. A combo is many dishes, so it names none. */
  readonly itemId: string | null;
  readonly quantity: number;
};

/**
 * The basket's lines as counts, from whichever basket this phone is using: the shared one
 * once the server says so, otherwise the local one - and only after storage has rehydrated,
 * so a badge never reads 0 for a frame and then jumps. No prices here; those stay the
 * server's.
 */
export function useBasketEntries(): readonly BasketEntry[] {
  const table = useTableCart();
  const localLines = useCartStore((state) => state.lines);
  const hasHydrated = useCartStore((state) => state.hasHydrated);
  const source = table.isShared ? (table.priced?.lines ?? []) : hasHydrated ? localLines : [];
  return source.map((line) => ({
    kind: line.kind,
    itemId: line.kind === "item" ? line.itemId : null,
    quantity: line.quantity,
  }));
}

/** How many things, for a badge: three naans are three, not one line. */
export function basketCount(entries: readonly BasketEntry[]): number {
  return entries.reduce((total, entry) => total + entry.quantity, 0);
}
