/**
 * SOT: today-loading, overview-skeleton
 * WHAT   The overview's shape while the branches stream in: a heading and the card grid.
 * WHY    The dashboard's generic list skeleton is a column of rows; this page is a grid of
 *        cards, and painting rows that then become cards is a jump. Same grid, same gaps and
 *        the same card height as the real board, so the swap moves nothing.
 * WHERE  apps/web/src/features/today/today-board.tsx, apps/web/src/components/dashboard-skeleton.tsx
 */
import { Skeleton } from "@foodos/ui/skeleton";

const CARDS = ["a", "b", "c", "d", "e", "f"] as const;

export default function TodayLoading() {
  return (
    <div className="flex flex-col gap-6 pb-24 md:pb-0" aria-busy="true">
      <span className="sr-only">Loading</span>
      <div className="flex flex-col gap-2">
        <Skeleton className="h-7 w-64 max-w-full" />
        <Skeleton className="h-4 w-full max-w-md" />
      </div>
      <div className="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-3">
        {CARDS.map((card) => (
          <Skeleton key={card} className="h-32 rounded-[min(var(--radius-4xl),24px)]" />
        ))}
      </div>
    </div>
  );
}
