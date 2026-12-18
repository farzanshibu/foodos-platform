/**
 * SOT: dashboard-skeleton, dashboard-static-shell, page-skeleton
 * WHAT   The frame the dashboard paints before anything about the visitor is known: a sidebar
 *        rail, the top bar and a page placeholder, at the exact sizes the real shell uses.
 * WHY    With Cache Components the dashboard layout prerenders. This is the prerendered part,
 *        served instantly from the edge while the session, entitlements and nav stream in, so
 *        a click on any dashboard link paints a frame immediately instead of a blank tab.
 *        Same widths and heights as AppSidebar (16rem), Topbar (h-14) and PageShell, so the
 *        swap to real content moves nothing.
 * HOW    Server component, no data, no client JS. `PageSkeleton` is also the loading.tsx
 *        fallback for every dashboard page, so navigation between pages shows the same shape.
 * WHERE  apps/web/src/app/(dashboard)/layout.tsx, apps/web/src/app/(dashboard)/loading.tsx
 */
import { Skeleton } from "@foodos/ui/skeleton";

const NAV_ROWS = ["a", "b", "c", "d", "e", "f", "g"] as const;
const LIST_ROWS = ["a", "b", "c", "d", "e", "f"] as const;

export function PageSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <span className="sr-only">Loading</span>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-1 basis-64 flex-col gap-2">
          <Skeleton className="h-7 w-48" />
          <Skeleton className="h-4 w-full max-w-md" />
        </div>
        <Skeleton className="h-8 w-28 rounded-2xl" />
      </div>
      <div className="flex flex-col gap-2">
        {LIST_ROWS.map((row) => (
          <Skeleton key={row} className="h-14 w-full rounded-2xl" />
        ))}
      </div>
    </div>
  );
}

export function DashboardSkeleton() {
  return (
    <div className="flex min-h-svh w-full">
      <aside className="hidden w-64 shrink-0 flex-col gap-6 border-sidebar-border border-r bg-sidebar p-2 md:flex">
        <div className="flex h-12 items-center gap-2.5 px-1.5">
          <Skeleton className="size-8 rounded-xl" />
          <Skeleton className="h-4 w-24" />
        </div>
        <div className="flex flex-col gap-2 px-2">
          {NAV_ROWS.map((row) => (
            <Skeleton key={row} className="h-7 w-full" />
          ))}
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-14 shrink-0 items-center gap-3 border-border border-b px-4 md:px-6">
          <Skeleton className="size-7 rounded-xl" />
          <Skeleton className="h-4 w-40" />
        </div>
        <div className="flex min-w-0 flex-1 flex-col px-4 py-6 md:px-8 md:py-8">
          <PageSkeleton />
        </div>
      </div>
    </div>
  );
}
