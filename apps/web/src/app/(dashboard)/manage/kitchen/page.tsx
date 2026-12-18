/**
 * SOT: kitchen-page, manage-kitchen-route
 * WHAT   The pass, as a route: the branches it can show, handed to the kitchen display.
 * WHY    The branch list is read on the server so the board's first paint already knows which
 *        branch it is for; everything live - tickets, the bell, station mode - is client-side
 *        in the display, because it polls and reacts to the device.
 * WHERE  apps/web/src/features/manage/kitchen-display.tsx, apps/web/src/features/station/*
 */
import { KitchenDisplay } from "@/features/manage/kitchen-display";
import { api } from "@/trpc/server";

export default async function ManageKitchenPage() {
  const branches = await api.branch.list({ limit: 50, cursor: null });
  return <KitchenDisplay branches={branches.items} />;
}
