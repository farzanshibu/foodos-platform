/**
 * SOT: auth-loading
 * WHAT   The auth card's placeholder while a page that reads the URL (an invite id, a reset
 *        token) resolves. Same frame as AuthShell, so the real card lands in place.
 * WHY    Cache Components prerenders the static auth pages whole; only the ones reading
 *        request data suspend, and they suspend into this rather than a blank screen.
 * WHERE  apps/web/src/features/auth/auth-shell.tsx
 */
import { Skeleton } from "@foodos/ui/skeleton";

export default function AuthLoading() {
  return (
    <main
      className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-surface px-6 py-12"
      aria-busy="true"
    >
      <span className="sr-only">Loading</span>
      <Skeleton className="h-6 w-28" />
      <Skeleton className="h-80 w-full max-w-sm rounded-[min(var(--radius-4xl),24px)]" />
    </main>
  );
}
