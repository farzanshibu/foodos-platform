/**
 * SOT: hosted-card-loading
 * WHAT   The printable card page's placeholder while the design and the visitor's access load.
 * WHY    The page reads the route param and the session, so under Cache Components it streams;
 *        this is its Suspense fallback and prefetched shell. The screen-reader "Loading" is a
 *        client leaf, so it reads in the visitor's chosen language once hydrated.
 * WHERE  apps/web/src/app/c/[slug]/page.tsx, apps/web/src/features/qr/hosted-card.tsx
 */
import { Skeleton } from "@foodos/ui/skeleton";

import { LoadingLabel } from "@/features/table/guest-chrome";

export default function HostedCardLoading() {
  return (
    <main
      className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col gap-6 px-4 py-8"
      aria-busy="true"
    >
      <LoadingLabel />
      <div className="flex items-center justify-between gap-4">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-8 w-24 rounded-2xl" />
      </div>
      <Skeleton className="aspect-[3/4] w-full rounded-2xl" />
    </main>
  );
}
