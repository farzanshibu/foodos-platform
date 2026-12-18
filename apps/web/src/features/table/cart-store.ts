/**
 * SOT: guest-cart-store, cart-lines, local-cart, zustand-persist
 * WHAT   The guest's basket, held in the browser between screens and across a phone lock.
 * WHY    It holds LINES - what was chosen - and never a price. Prices come from the server on
 *        every read, so a menu that changed while somebody was deciding shows up before they
 *        pay rather than after. A basket that remembered a price would be a basket that could
 *        disagree with the kitchen.
 * HOW    zustand with `persist`, because somebody switching to their messages and back should
 *        not lose their order. One store, so two screens reading it cannot disagree. Adding
 *        the same choice twice raises its quantity rather than writing a second identical
 *        line, so "two more naans" reads as one row of three.
 * NOTE   `hasHydrated` exists because on the first render the basket is empty by definition.
 *        Rendering "nothing in your order yet" for one frame before it fills in is the kind
 *        of flicker people read as a bug, so screens wait for it.
 * WHERE  apps/web/src/features/table/cart-page.tsx
 */
"use client";

import type { InputOf } from "@foodos/contracts";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

export type CartLine = InputOf<"quote", "read">["lines"][number];

type CartState = {
  lines: CartLine[];
  /** The server-side basket, once it has been sent to the counter to be seated. */
  pendingCartId: string | null;
  hasHydrated: boolean;
  add: (line: CartLine) => void;
  /** Puts a line back where it was, for an undo. */
  insertAt: (index: number, line: CartLine) => void;
  removeAt: (index: number) => void;
  setQuantityAt: (index: number, quantity: number) => void;
  setPendingCartId: (id: string | null) => void;
  setHydrated: () => void;
  clear: () => void;
};

/** The contract's own ceilings: 50 of a dish, 20 of a combo. */
const ceiling = (line: CartLine): number => (line.kind === "item" ? 50 : 20);

const withQuantity = (line: CartLine, quantity: number): CartLine => ({
  ...line,
  quantity: Math.min(ceiling(line), Math.max(1, quantity)),
});

/** Two lines are the same choice when everything but the quantity matches. */
function choiceKey(line: CartLine): string {
  if (line.kind === "item") {
    const modifiers = (line.modifiers ?? [])
      .map((modifier) => `${modifier.modifierId}:${[...modifier.optionIds].sort().join(",")}`)
      .sort()
      .join(";");
    return `item|${line.itemId}|${line.variantId ?? ""}|${modifiers}|${line.notes ?? ""}`;
  }
  const selections = line.selections
    .map(
      (pick) =>
        `${pick.groupId}:${pick.itemId}:${pick.variantId ?? ""}:${String(pick.quantity ?? 1)}`,
    )
    .sort()
    .join(";");
  return `combo|${line.comboId}|${selections}|${line.notes ?? ""}`;
}

export const useCartStore = create<CartState>()(
  persist(
    (set) => ({
      lines: [],
      pendingCartId: null,
      hasHydrated: false,

      add: (line) => {
        set((state) => {
          const key = choiceKey(line);
          const same = state.lines.findIndex((held) => choiceKey(held) === key);
          if (same === -1) return { lines: [...state.lines, line] };
          return {
            lines: state.lines.map((held, position) =>
              position === same ? withQuantity(held, held.quantity + line.quantity) : held,
            ),
          };
        });
      },

      insertAt: (index, line) => {
        set((state) => ({
          lines: [...state.lines.slice(0, index), line, ...state.lines.slice(index)],
        }));
      },

      removeAt: (index) => {
        set((state) => ({ lines: state.lines.filter((_, position) => position !== index) }));
      },

      setQuantityAt: (index, quantity) => {
        set((state) => ({
          lines: state.lines.map((line, position) =>
            position === index ? withQuantity(line, quantity) : line,
          ),
        }));
      },

      setPendingCartId: (id) => {
        set({ pendingCartId: id });
      },

      setHydrated: () => {
        set({ hasHydrated: true });
      },

      clear: () => {
        set({ lines: [], pendingCartId: null });
      },
    }),
    {
      name: "foodos.cart",
      storage: createJSONStorage(() => localStorage),
      /** Only the basket is persisted. `hasHydrated` is derived; storing it would be a lie. */
      partialize: (state) => ({ lines: state.lines, pendingCartId: state.pendingCartId }),
      onRehydrateStorage: () => (state) => {
        state?.setHydrated();
      },
    },
  ),
);
