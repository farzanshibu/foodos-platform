/**
 * SOT: today-page, overview-route
 * WHAT   The overview at the registry's OVERVIEW.href - where every supervisor, and any member
 *        whose stations claim no home, starts the day.
 * WHY    Under app/(dashboard) so the layout's guard runs first: no session, no page. It owns no
 *        resource, so the guard has nothing to refuse here - each card on it is gated on its own
 *        read instead.
 * HOW    The branches are read on the server, the same call every branch-scoped console makes,
 *        so the first paint already knows which branch the cards are about; the cards read
 *        their own numbers in the browser and keep polling.
 * WHERE  apps/web/src/features/today/today-board.tsx, apps/web/src/app/home/route.ts
 */
import { TodayBoard } from "@/features/today/today-board";
import { api } from "@/trpc/server";

export default async function TodayPage() {
  const branches = await api.branch.list({ limit: 50, cursor: null });
  return <TodayBoard branches={branches.items} />;
}
