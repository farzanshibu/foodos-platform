/**
 * SOT: places-page, places-deep-link
 * WHAT   The Places screen, opened where a link asked it to open: which branch, which kind,
 *        which screen.
 * WHY    The cinema wizard finishes on the seat map of the screen it just laid out, and the QR
 *        codes screen links back to one screen's seats. Both need a URL that lands there.
 * HOW    The three parameters are hints, not trust: each is matched against what the branch
 *        list and the contract allow on the client, and anything unrecognised is ignored.
 *        Bracket access because `noPropertyAccessFromIndexSignature` is on - see the note in
 *        app/(dashboard)/billing/page.tsx for why Biome's literal-key rule is off for pages.
 * WHERE  apps/web/src/features/manage/places-manager.tsx, cinema-wizard.tsx
 */
import { PlacesManager } from "@/features/manage/places-manager";
import { api } from "@/trpc/server";

const one = (value: string | string[] | undefined): string | null =>
  typeof value === "string" && value !== "" ? value : null;

export default async function ManageTablesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [params, branches, parameters] = await Promise.all([
    searchParams,
    api.branch.list({ limit: 50, cursor: null }),
    api.parameterDefinition.list({
      limit: 50,
      cursor: null,
      customerVisibleOnly: false,
      includeInactive: false,
    }),
  ]);
  return (
    <PlacesManager
      branches={branches.items}
      parameters={parameters.items}
      initial={{
        branchId: one(params["branch"]),
        kind: one(params["kind"]),
        screenId: one(params["screen"]),
      }}
    />
  );
}
