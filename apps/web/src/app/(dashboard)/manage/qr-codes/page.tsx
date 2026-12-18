/**
 * SOT: qr-codes-page, qr-codes-deep-link
 * WHAT   The QR codes screen, opened on a branch and, optionally, one section - the cinema
 *        wizard hands a screen's seats over this way to be printed.
 * WHY    Places and codes are read in the browser, every page followed, because a screen is
 *        more than one page of seats; reading the first two hundred here made "which seats
 *        have no code" wrong for every place after the two hundredth.
 * HOW    `branch` and `section` are hints from a URL, checked against what loaded on the
 *        client. Bracket access because `noPropertyAccessFromIndexSignature` is on - see the
 *        note in app/(dashboard)/billing/page.tsx.
 * WHERE  apps/web/src/features/manage/qr-manager.tsx, cinema-wizard.tsx
 */
import { QrManager } from "@/features/manage/qr-manager";
import { api } from "@/trpc/server";

const one = (value: string | string[] | undefined): string | null =>
  typeof value === "string" && value !== "" ? value : null;

export default async function ManageQrPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [params, restaurants, branches] = await Promise.all([
    searchParams,
    api.restaurant.list({ limit: 20, cursor: null }),
    api.branch.list({ limit: 50, cursor: null }),
  ]);
  return (
    <QrManager
      restaurants={restaurants.items}
      branches={branches.items}
      initial={{ branchId: one(params["branch"]), sectionId: one(params["section"]) }}
    />
  );
}
