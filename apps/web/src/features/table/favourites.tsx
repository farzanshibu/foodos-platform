/**
 * SOT: guest-favourites, saved-dishes, favourite-toggle, saved-for-this-visit
 * WHAT   The heart on a dish, and the list of dishes this phone saved during this visit.
 * WHY    A party passing one menu around says "the paneer thing you liked" and then cannot
 *        find it again. Saving is per QR session on the server - this phone, this visit - so
 *        the words around it say exactly that, and nobody at the table mistakes it for a list
 *        the whole party shares or one that follows them home.
 * HOW    One read of the session's saved dishes, shared through context by the menu and its
 *        dish drawer. A tap flips the heart at once and writes behind it; a refusal puts the
 *        heart back and says so. If the read itself is refused - the feature is off for this
 *        venue, or the session cannot hold favourites - there is no heart anywhere, rather
 *        than a heart that never sticks.
 * WHERE  apps/web/src/features/table/menu-board.tsx, item-sheet.tsx, services/crm (favorite)
 */
"use client";

import type { OutputOf } from "@foodos/contracts";
import { cn } from "@foodos/ui/lib/utils";
import { Toggle } from "@foodos/ui/toggle";
import { FavouriteIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useState } from "react";

import { guestToast } from "@/features/table/guest-toast";
import { useCopy } from "@/features/table/i18n/locale-provider";
import { useTRPC } from "@/trpc/react";

type Favourite = OutputOf<"favorite", "read">["items"][number];

/** What the heart needs to know about a dish. */
export type SavableDish = {
  readonly id: string;
  readonly name: string;
  readonly imageUrl: string | null;
};

export type Favourites = {
  /** Dish ids saved by this phone this visit. */
  readonly saved: ReadonlySet<string>;
  /** Dishes with a write in flight, so a double tap is one change rather than two. */
  readonly pending: ReadonlySet<string>;
  toggle: (dish: SavableDish) => void;
};

/** A session saves dishes by the handful; a hundred is past any real visit. */
const LIST_INPUT = { kind: "item", limit: 100 } as const;

const PLACEHOLDER_PREFIX = "pending:";

/**
 * The saved dishes, or null while they load and when the read is refused. Null means "no
 * heart anywhere": a feature that cannot be read is a feature this guest does not have.
 */
export function useFavouritesState(): Favourites | null {
  const trpc = useTRPC();
  const { t } = useCopy();
  const queryClient = useQueryClient();
  const listKey = trpc.favorite.list.queryKey(LIST_INPUT);

  const list = useQuery(
    trpc.favorite.list.queryOptions(LIST_INPUT, { retry: false, staleTime: 60_000 }),
  );
  const add = useMutation(trpc.favorite.add.mutationOptions());
  const remove = useMutation(trpc.favorite.remove.mutationOptions());
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set());

  if (list.data === undefined) return null;

  const saved = new Set(
    list.data.items
      .filter((favourite) => favourite.kind === "item")
      .map((favourite) => favourite.targetId),
  );

  const mark = (dishId: string, busy: boolean) => {
    setPending((current) => {
      const next = new Set(current);
      if (busy) next.add(dishId);
      else next.delete(dishId);
      return next;
    });
  };

  const patch = (change: (held: Favourite[]) => Favourite[]) => {
    queryClient.setQueryData(listKey, (current) =>
      current === undefined ? current : { ...current, items: change(current.items) },
    );
  };

  /**
   * Flip the heart now, write behind it, undo it if the write is refused. The cache is read
   * fresh rather than from this render, and any refetch in flight is cancelled first so it
   * cannot land on top of the flip. Each write settles through its own promise - a mutation's
   * per-call callbacks fire only for the latest call, and two hearts tapped in quick
   * succession must each settle.
   */
  const write = async (dish: SavableDish): Promise<void> => {
    await queryClient.cancelQueries({ queryKey: listKey });
    const held = queryClient
      .getQueryData(listKey)
      ?.items.find((favourite) => favourite.kind === "item" && favourite.targetId === dish.id);

    if (held === undefined) {
      const placeholder: Favourite = {
        id: `${PLACEHOLDER_PREFIX}${dish.id}`,
        kind: "item",
        targetId: dish.id,
        name: dish.name,
        imageUrl: dish.imageUrl,
        createdAt: new Date(),
      };
      patch((current) => [placeholder, ...current]);
      try {
        const created = await add.mutateAsync({ kind: "item", targetId: dish.id });
        patch((current) => [
          created,
          ...current.filter(
            (favourite) => favourite.id !== placeholder.id && favourite.id !== created.id,
          ),
        ]);
        guestToast.success(t("fav.saved", { name: dish.name }), {
          description: t("fav.savedHint"),
        });
      } catch {
        patch((current) => current.filter((favourite) => favourite.id !== placeholder.id));
        guestToast.error(t("fav.saveFailed", { name: dish.name }), {
          description: t("common.tryAgainSoon"),
        });
      }
      return;
    }

    patch((current) => current.filter((favourite) => favourite.id !== held.id));
    try {
      await remove.mutateAsync({ id: held.id });
    } catch {
      patch((current) => [held, ...current.filter((favourite) => favourite.id !== held.id)]);
      guestToast.error(t("fav.removeFailed", { name: dish.name }), {
        description: t("common.tryAgainSoon"),
      });
    }
  };

  const toggle = (dish: SavableDish) => {
    if (pending.has(dish.id)) return;
    mark(dish.id, true);
    void write(dish).finally(() => {
      mark(dish.id, false);
    });
  };

  return { saved, pending, toggle };
}

const FavouritesContext = createContext<Favourites | null>(null);

/** Mounted by the menu, which reads the same state itself for the Saved filter. */
export function FavouritesProvider({
  value,
  children,
}: {
  value: Favourites | null;
  children: React.ReactNode;
}) {
  return <FavouritesContext.Provider value={value}>{children}</FavouritesContext.Provider>;
}

/** Null outside the menu, while loading, and when favourites are refused: show no heart. */
export function useFavourites(): Favourites | null {
  return useContext(FavouritesContext);
}

/**
 * The heart. Its name stays "Save <dish>" (in the diner's language) in both states, because a screen reader already
 * announces pressed or not pressed - renaming it on every tap would read the state twice.
 * Positioned, so it sits above a row's stretched button.
 */
export function FavouriteToggle({ dish, className }: { dish: SavableDish; className?: string }) {
  const { t } = useCopy();
  const favourites = useFavourites();
  if (favourites === null) return null;
  const saved = favourites.saved.has(dish.id);
  const busy = favourites.pending.has(dish.id);

  return (
    <Toggle
      pressed={saved}
      onPressedChange={() => {
        favourites.toggle(dish);
      }}
      aria-label={t("fav.save", { name: dish.name })}
      aria-busy={busy || undefined}
      className={cn(
        "relative size-11 shrink-0 rounded-full text-muted-foreground hover:bg-muted hover:text-foreground aria-pressed:bg-transparent aria-pressed:text-primary aria-pressed:hover:bg-muted",
        className,
      )}
    >
      <HugeiconsIcon
        icon={FavouriteIcon}
        strokeWidth={2}
        className={cn(
          "size-5 transition-transform duration-200 ease-out group-active/toggle:scale-90 motion-reduce:transition-none",
          saved && "fill-current",
        )}
      />
    </Toggle>
  );
}
