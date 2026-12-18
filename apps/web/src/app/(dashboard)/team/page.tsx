/**
 * SOT: team-page, member-list-mount
 * WHAT   The roster, fetched on the server and handed to the interactive list.
 * WHY    The first paint already has every row: the list's own query takes over from this
 *        data rather than starting empty and filling in.
 * HOW    Server component -> gateway block -> NATS -> identity service. Same path as the
 *        browser.
 * WHERE  apps/web/src/features/team/member-list.tsx
 */
import { MemberList } from "@/features/team/member-list";
import { api } from "@/trpc/server";

export default async function TeamPage() {
  const result = await api.member.list({});
  // A command answers with a receipt instead of rows; only the query shape has members.
  return <MemberList initialItems={"items" in result ? result.items : []} />;
}
