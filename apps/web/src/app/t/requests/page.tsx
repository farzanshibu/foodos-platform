/**
 * SOT: guest-requests-route, t-requests-page
 * WHAT   The "need something?" screen, with the request types this branch offers.
 * WHY    The types arrive in the first response, so the list is there before any script runs.
 * WHERE  apps/web/src/features/table/request-cards.tsx
 */
import { RequestCards } from "@/features/table/request-cards";
import { api } from "@/trpc/server";

export default async function TableRequestsPage() {
  const types = await api.requestType.list({ limit: 30, cursor: null, activeOnly: true });
  return <RequestCards types={types.items} />;
}
