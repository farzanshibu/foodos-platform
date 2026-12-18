/**
 * SOT: scan-failed-page, invalid-qr-landing
 * WHAT   Where a scan that did not resolve lands.
 * WHY    The scan route has to be a route handler in order to mint the guest cookie, and a
 *        route handler cannot render a component - so the failure needs somewhere to be. A
 *        static segment beats the dynamic `[token]` one in Next's router, and no real token
 *        is the word "failed", so this cannot shadow a working code.
 * HOW    One notice, shared with the hosted card page, saying the only useful thing: ask a
 *        member of staff. It never says which of revoked, expired, mistyped or throttled it
 *        was, because telling the person who mistyped also tells the person probing.
 * HOW    The notice is in the diner's language. That needs the request (language cookie,
 *        Accept-Language), so under Cache Components it streams behind a wordless skeleton of
 *        the same card - rather than prerendering English and swapping it after hydration.
 * WHERE  apps/web/src/app/q/[token]/route.ts, apps/web/src/features/qr/scan-failed.tsx,
 *        apps/web/src/features/table/i18n/request-locale.ts
 */
import { Suspense } from "react";

import { FailureNoticeSkeleton, ScanFailed } from "@/features/qr/scan-failed";
import { LocaleBoot } from "@/features/table/i18n/locale-boot";
import { GuestLocaleProvider } from "@/features/table/i18n/locale-provider";
import { requestLocale } from "@/features/table/i18n/request-locale";

export default function ScanFailedPage() {
  return (
    <>
      <LocaleBoot />
      <Suspense fallback={<FailureNoticeSkeleton />}>
        <LocalizedScanFailed />
      </Suspense>
    </>
  );
}

async function LocalizedScanFailed() {
  return (
    <GuestLocaleProvider initial={await requestLocale()}>
      <ScanFailed />
    </GuestLocaleProvider>
  );
}
