/**
 * SOT: guest-loading, guest-instant-navigation
 * WHAT   What a guest page (menu, basket, orders, requests, review) shows while it streams.
 * WHY    The Suspense boundary around every guest page and, with Partial Prefetching, the App
 *        Shell the bottom tab bar prefetches - so a tab tap paints immediately.
 * WHERE  apps/web/src/features/table/guest-skeleton.tsx
 */
import { GuestPageSkeleton } from "@/features/table/guest-skeleton";

export default function GuestLoading() {
  return <GuestPageSkeleton />;
}
