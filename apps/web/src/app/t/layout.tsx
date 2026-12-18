/**
 * SOT: table-layout, guest-shell, qr-session-header
 * WHAT   The shell every screen a guest sees sits inside: where they are, and how to get
 *        between the menu, their orders and asking for something.
 * WHY    A person at a table is holding a phone one-handed and has not installed anything.
 *        The navigation is at the bottom where a thumb reaches, the header says which table
 *        they are at so they can tell they scanned the right one, and nothing here needs an
 *        account.
 * HOW    The session comes from the signed ticket the scan page set. No session means the
 *        cookie expired or the code was revoked, so the only honest thing to show is "scan
 *        again" rather than an empty menu.
 * HOW    The header is a fixed 4rem so the menu's category rail can stick right under it,
 *        and the bottom padding is reserved for the tab bar plus the action bar above it
 *        whether or not that bar is showing - so it appearing never moves the page.
 * HOW    Cache Components: the exported layout is static, so a scan paints the prerendered
 *        GuestShellSkeleton at once; the session read streams in behind Suspense.
 * HOW    A cinema seat defaults to the dark theme unless the diner already chose one: the
 *        venue script runs as the shell streams in, before it paints.
 * HOW    Language: the static part sets `<html lang>` before paint (LocaleBoot); the session
 *        read, which is dynamic anyway, also reads the language cookie and Accept-Language so
 *        the streamed HTML is already in the diner's language (GuestLocaleProvider). The
 *        skeleton is the only thing prerendered, and it carries no words but a screen-reader
 *        "Loading" that corrects itself on hydration.
 * WHERE  apps/web/src/app/q/[token], apps/web/src/gateway/guest-session.ts,
 *        apps/web/src/features/table/theme.tsx, apps/web/src/features/table/i18n
 */

import { SESSION_COOKIE_NAMES } from "@foodos/auth/session";
import { Avatar, AvatarFallback, AvatarImage } from "@foodos/ui/avatar";
import { cookies } from "next/headers";
import { Suspense } from "react";

import { ScanFailed, StaffOnGuestSurface } from "@/features/qr/scan-failed";
import { GuestThemeToggle, LanguageMenu, PlaceLine } from "@/features/table/guest-chrome";
import { GuestNav } from "@/features/table/guest-nav";
import { GuestShellSkeleton } from "@/features/table/guest-skeleton";
import { GuestToaster } from "@/features/table/guest-toast";
import { LocaleBoot } from "@/features/table/i18n/locale-boot";
import { GuestLocaleProvider } from "@/features/table/i18n/locale-provider";
import { requestLocale } from "@/features/table/i18n/request-locale";
import { TableCartProvider } from "@/features/table/table-cart-provider";
import { venueThemeScript } from "@/features/table/theme";
import { api } from "@/trpc/server";

export default function TableLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <LocaleBoot />
      <Suspense fallback={<GuestShellSkeleton />}>
        <GuestShell>{children}</GuestShell>
      </Suspense>
    </>
  );
}

async function GuestShell({ children }: { children: React.ReactNode }) {
  const locale = await requestLocale();
  let session: Awaited<ReturnType<typeof api.qrSession.current>>;
  try {
    session = await api.qrSession.current({});
  } catch {
    // Presence of a staff cookie only: this is for the person holding it, not a probe.
    const jar = await cookies();
    return (
      <GuestLocaleProvider initial={locale}>
        {SESSION_COOKIE_NAMES.some((name) => jar.has(name)) ? (
          <StaffOnGuestSurface />
        ) : (
          <ScanFailed />
        )}
      </GuestLocaleProvider>
    );
  }

  const { context } = session;
  const atSeat = context.placeKind === "seat";

  /**
   * A scan that named a place is a person sitting somewhere, and everybody sitting at that
   * place shares one basket. A scan that named none is a walk-in whose basket stays their own
   * until staff seat them.
   */
  const seated = context.placeId !== null;

  /** What the avatar shows while the logo loads, or when there is none. */
  const initials = context.restaurantName
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word.charAt(0))
    .join("")
    .toUpperCase();

  return (
    <GuestLocaleProvider initial={locale}>
      <TableCartProvider seated={seated} pollSeconds={session.pollIntervalSeconds}>
        {atSeat ? (
          // biome-ignore lint/security/noDangerouslySetInnerHtml: a fixed literal from our own module, not user input
          <script dangerouslySetInnerHTML={{ __html: venueThemeScript("dark") }} />
        ) : null}
        <div className="flex min-h-dvh flex-col bg-background">
          <header className="sticky top-0 z-20 h-16 border-border border-b bg-background/95 backdrop-blur-md">
            <div className="mx-auto flex h-full w-full max-w-2xl items-center gap-3 px-4">
              <Avatar size="lg" className="shrink-0">
                {context.logoUrl === null ? null : (
                  <AvatarImage
                    src={context.logoUrl}
                    alt=""
                    width={40}
                    height={40}
                    decoding="async"
                  />
                )}
                <AvatarFallback>{initials}</AvatarFallback>
              </Avatar>
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold text-foreground leading-snug">
                  {context.restaurantName}
                </p>
                <PlaceLine
                  placeKind={context.placeKind}
                  placeLabel={context.placeLabel}
                  placeCapacity={context.placeCapacity}
                  parameters={context.placeParameters.map((parameter) => parameter.value)}
                  branchName={context.branchName}
                />
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <LanguageMenu />
                {/* Dim is what people leave on at a dinner table; a cinema seat starts dark. */}
                <GuestThemeToggle {...(atSeat ? { venueDefault: "dark" as const } : {})} />
              </div>
            </div>
          </header>

          <main className="mx-auto w-full max-w-2xl flex-1 px-4 pt-4 pb-[calc(9rem+env(safe-area-inset-bottom))]">
            {children}
          </main>

          <GuestNav
            orderingEnabled={context.orderingEnabled}
            requestsEnabled={context.requestsEnabled}
          />
          <GuestToaster />
        </div>
      </TableCartProvider>
    </GuestLocaleProvider>
  );
}
