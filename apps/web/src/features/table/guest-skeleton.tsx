/**
 * SOT: guest-skeleton, guest-static-shell, menu-skeleton
 * WHAT   The guest surface's prerendered frame: the header bar and a menu-shaped placeholder,
 *        at the exact sizes the real header (h-16), category rail and dish rows use.
 * WHY    A diner has just scanned a code on a phone, often on a weak connection. With Cache
 *        Components this frame is static and served instantly, so the screen is never blank
 *        while the table session and menu stream in - and nothing jumps when they arrive.
 * HOW    Server component, no data. `GuestPageSkeleton` is also every guest page's
 *        loading.tsx fallback. Its one word, the screen-reader "Loading", is a client leaf
 *        that reads the phone's language, because this frame is prerendered before anybody's
 *        language is known.
 * WHERE  apps/web/src/app/t/layout.tsx, apps/web/src/app/t/loading.tsx
 */
import { Skeleton } from "@foodos/ui/skeleton";

import { LoadingLabel } from "@/features/table/guest-chrome";

const RAIL = ["a", "b", "c", "d"] as const;
const ROWS = ["a", "b", "c", "d", "e"] as const;

export function GuestPageSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true">
      <LoadingLabel />
      <Skeleton className="h-11 w-full rounded-2xl" />
      <div className="flex gap-2 overflow-hidden">
        {RAIL.map((chip) => (
          <Skeleton key={chip} className="h-9 w-24 shrink-0 rounded-2xl" />
        ))}
      </div>
      <div className="flex flex-col gap-3">
        {ROWS.map((row) => (
          <div key={row} className="flex items-center gap-3">
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-4 w-16" />
            </div>
            <Skeleton className="size-20 shrink-0 rounded-2xl" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function GuestShellSkeleton() {
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <div className="sticky top-0 h-16 border-border border-b bg-background">
        <div className="mx-auto flex h-full w-full max-w-2xl items-center gap-3 px-4">
          <Skeleton className="size-10 shrink-0 rounded-full" />
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <Skeleton className="h-4 w-36" />
            <Skeleton className="h-3 w-24" />
          </div>
        </div>
      </div>
      <div className="mx-auto w-full max-w-2xl flex-1 px-4 pt-4">
        <GuestPageSkeleton />
      </div>
    </div>
  );
}
