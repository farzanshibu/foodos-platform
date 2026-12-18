/**
 * SOT: cinema-setup-page, cinema-wizard-route
 * WHAT   "Set up a cinema screen" - the wizard that names a screen, lays out its seats,
 *        creates them, gives each a code and prints the cards.
 * WHY    It lives under /manage/places on purpose: `resourceForPath` matches the longest nav
 *        prefix, so the dashboard guard treats this route as the Places page - the same
 *        visibility and plan lock - without a registry entry of its own. The wizard itself
 *        checks `place:create` before it offers anything, and every call it makes is gated
 *        again by the gateway.
 * HOW    `branch` and `screen` come from the URL so a half-finished setup can be reopened where
 *        it stopped; both are checked against what loads, never trusted. Bracket access
 *        because `noPropertyAccessFromIndexSignature` is on - see app/(dashboard)/billing.
 * WHERE  apps/web/src/features/manage/cinema-wizard.tsx, apps/web/src/app/(dashboard)/layout.tsx
 */
import { CinemaWizard } from "@/features/manage/cinema-wizard";
import { api } from "@/trpc/server";

const one = (value: string | string[] | undefined): string | null =>
  typeof value === "string" && value !== "" ? value : null;

export default async function CinemaSetupPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [params, branches] = await Promise.all([
    searchParams,
    api.branch.list({ limit: 50, cursor: null }),
  ]);
  return (
    <CinemaWizard
      branches={branches.items}
      initial={{ branchId: one(params["branch"]), screenId: one(params["screen"]) }}
    />
  );
}
