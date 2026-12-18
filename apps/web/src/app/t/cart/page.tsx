/**
 * SOT: guest-cart-route, t-cart-page
 * WHAT   The basket screen, with the place this session is sitting at, if any.
 * WHY    Server-rendered so the session's place and contact details arrive with the page;
 *        everything a guest touches on it is the client component below.
 * WHERE  apps/web/src/features/table/cart-page.tsx
 */
import { CartPage } from "@/features/table/cart-page";
import { api } from "@/trpc/server";

export default async function TableCartPage() {
  const session = await api.qrSession.current({});
  return (
    <CartPage
      branchId={session.context.branchId ?? ""}
      placeId={session.context.placeId}
      placeKind={session.context.placeKind}
      placeLabel={session.context.placeLabel}
      guestName={session.guestName}
      guestPhone={session.guestPhone}
      pollSeconds={session.pollIntervalSeconds}
    />
  );
}
