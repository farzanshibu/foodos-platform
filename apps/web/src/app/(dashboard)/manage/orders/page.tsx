/**
 * SOT: orders-page, manage-orders-route
 * WHAT   The till, as a route: the branches it can show, handed to the orders console.
 * WHY    The branch list is read on the server so the first paint already knows its branch;
 *        the live orders, the door's queue, the By seat runner view, the bell and station mode
 *        are client-side in the console.
 * WHERE  apps/web/src/features/manage/orders-console.tsx, apps/web/src/features/station/*
 */
import { OrdersConsole } from "@/features/manage/orders-console";
import { api } from "@/trpc/server";

export default async function ManageOrdersPage() {
  const branches = await api.branch.list({ limit: 50, cursor: null });
  return <OrdersConsole branches={branches.items} />;
}
