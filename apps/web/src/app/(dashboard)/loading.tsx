/**
 * SOT: dashboard-loading, dashboard-instant-navigation
 * WHAT   What a dashboard page shows while its data streams in.
 * WHY    Every dashboard page reads tenant data through the gateway at request time. This is
 *        the Suspense boundary around each of them, and - with Partial Prefetching - the
 *        per-route App Shell a sidebar link prefetches, so a click paints instantly.
 * WHERE  apps/web/src/components/dashboard-skeleton.tsx
 */
import { PageSkeleton } from "@/components/dashboard-skeleton";

export default function DashboardLoading() {
  return <PageSkeleton />;
}
