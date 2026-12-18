/**
 * SOT: requests-page, manage-requests-route
 * WHAT   The requests inbox, as a route: the branches it can show, handed to the console.
 * WHY    The branch list is read on the server so the first paint already knows its branch;
 *        the live inbox, the bell and station mode are client-side in the console.
 * WHERE  apps/web/src/features/manage/requests-console.tsx, apps/web/src/features/station/*
 */
import { RequestsConsole } from "@/features/manage/requests-console";
import { api } from "@/trpc/server";

export default async function ManageRequestsPage() {
  const branches = await api.branch.list({ limit: 50, cursor: null });
  return <RequestsConsole branches={branches.items} />;
}
