/**
 * SOT: seat-directory, use-seat-directory
 * WHAT   Every seat in a branch - its label, screen, row and number - and the screens' own
 *        order, so an order's placeId can be turned into a place in the runner's walk.
 * WHY    An order carries only a placeId and a printed label; "H14" alone does not say which
 *        screen or how far down the aisle. The floor service owns that, so it is read from
 *        place.read and section.read here rather than copied onto the order.
 * HOW    Seats only (`kind: "seat"`), so a restaurant's tables never load and `hasSeats` is
 *        simply "is anything in the list" - which is also what decides whether the orders
 *        screen offers the By seat view at all. Paged at the contract's own ceiling and
 *        followed to the end - one query per cursor, appended as each page names the next -
 *        because a multiplex is more than one page of seats and a walk that silently stops at
 *        screen 2 is wrong rather than short. Each read is gated on
 *        the viewer's permission; without section.read, `screens` is null and the walk is
 *        by row alone.
 * WHERE  packages/contracts/src/resources/floor.contract.ts, seat-plan.ts, seat-runner.tsx
 */
"use client";

import { usePermission } from "@foodos/ui/access-gate";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { useTRPC } from "@/trpc/react";

import type { ScreenInfo, SeatSpot } from "./seat-plan";

export type SeatDirectory = {
  readonly hasSeats: boolean;
  /** Still following pages, or still reading the screens the walk is sorted by. */
  readonly loading: boolean;
  readonly spots: ReadonlyMap<string, SeatSpot>;
  /** Null when the viewer may not read sections (or could not): the walk is by row alone. */
  readonly screens: ReadonlyMap<string, ScreenInfo> | null;
};

/** The place contract's ceiling: one screen always fits in one page. */
const SEATS_PER_PAGE = 400;

/** The cursors followed so far, for the branch they belong to. */
type Paging = { readonly branchId: string; readonly cursors: readonly (string | null)[] };

export function useSeatDirectory(branchId: string): SeatDirectory {
  const trpc = useTRPC();
  const canReadPlaces = usePermission("place", "read");
  const canReadSections = usePermission("section", "read");

  const [paging, setPaging] = useState<Paging>({ branchId, cursors: [null] });
  const cursors = paging.branchId === branchId ? paging.cursors : [null];

  const pages = useQueries({
    queries: cursors.map((cursor) =>
      trpc.place.list.queryOptions(
        {
          limit: SEATS_PER_PAGE,
          cursor,
          kind: "seat",
          parameterFilters: [],
          customerVisibleParametersOnly: false,
          ...(branchId === "" ? {} : { branchId }),
        },
        { enabled: canReadPlaces && branchId !== "" },
      ),
    ),
  });

  const nextCursor = pages.at(-1)?.data?.nextCursor ?? null;
  useEffect(() => {
    if (nextCursor === null) return;
    setPaging((current) => {
      const followed = current.branchId === branchId ? current.cursors : [null];
      return followed.includes(nextCursor)
        ? current
        : { branchId, cursors: [...followed, nextCursor] };
    });
  }, [nextCursor, branchId]);

  const places = pages.flatMap((page) => page.data?.items ?? []);
  const hasSeats = places.length > 0;
  const following =
    nextCursor !== null || pages.some((page) => page.isFetching && page.data === undefined);

  const sections = useQuery(
    trpc.section.list.queryOptions(
      { limit: 100, cursor: null, ...(branchId === "" ? {} : { branchId }) },
      { enabled: canReadSections && hasSeats },
    ),
  );

  const spots = new Map<string, SeatSpot>(
    places.map((place) => [
      place.id,
      {
        label: place.label,
        sectionId: place.sectionId,
        rowLabel: place.rowLabel,
        columnNumber: place.columnNumber,
      },
    ]),
  );

  const readsScreens = canReadSections && sections.error === null;
  const screens = readsScreens
    ? new Map<string, ScreenInfo>(
        (sections.data?.items ?? []).map((section) => [
          section.id,
          { name: section.name, floor: section.floor, sortOrder: section.sortOrder },
        ]),
      )
    : null;

  return {
    hasSeats,
    loading: following || (readsScreens && hasSeats && sections.data === undefined),
    spots,
    screens,
  };
}
