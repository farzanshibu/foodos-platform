/**
 * SOT: scan-failed, invalid-qr-page, card-unavailable
 * WHAT   What a person sees when something they reached by URL does not resolve.
 * WHY    A revoked code, an expired one and a mistyped one all look identical here. That is
 *        deliberate: telling somebody which of the three it was tells whoever is probing.
 *        What it does say is the one useful thing - ask a member of staff.
 * HOW    One notice behind three callers, so the guest surface and the hosted card page
 *        cannot drift into saying different amounts about the same class of failure. Each
 *        names its next step; only the staff-facing two can offer a button, because the
 *        guest's next step is a person, not a page.
 * HOW    A client leaf so it speaks the visitor's language: every caller wraps it in the
 *        guest locale provider, seeded from the request, so it is already in that language
 *        when it streams in. The language menu sits under the notice - somebody who landed
 *        here in a language they cannot read must still be able to find theirs.
 * WHERE  apps/web/src/app/q/[token], apps/web/src/app/q/failed, apps/web/src/app/c/[slug]
 */
"use client";

import { NAV_ITEMS } from "@foodos/registry";
import { Button } from "@foodos/ui/button";
import { Card } from "@foodos/ui/card";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@foodos/ui/empty";
import { Skeleton } from "@foodos/ui/skeleton";
import { PrinterIcon, QrCodeIcon, UserSettings01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import Link from "next/link";

import { route } from "@/components/nav-links";
import { LanguageMenu } from "@/features/table/guest-chrome";
import { useCopy } from "@/features/table/i18n/locale-provider";

/** Registry-derived, never typed out: where staff land, and where cards are designed. */
const DASHBOARD_HREF = NAV_ITEMS[0]?.href;
const DESIGNER_HREF = NAV_ITEMS.find((item) => item.resource === "cardDesign")?.href;

function FailureNotice({
  icon,
  title,
  detail,
  children,
}: {
  icon: IconSvgElement;
  title: string;
  detail: string;
  children?: React.ReactNode;
}) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-surface p-6">
      <Card className="w-full max-w-sm">
        <Empty className="px-6 py-8">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <HugeiconsIcon icon={icon} strokeWidth={2} />
            </EmptyMedia>
            <EmptyTitle>
              <h1>{title}</h1>
            </EmptyTitle>
            <EmptyDescription>{detail}</EmptyDescription>
          </EmptyHeader>
          {children === undefined ? null : <EmptyContent>{children}</EmptyContent>}
        </Empty>
        <div className="flex justify-center pb-2">
          <LanguageMenu />
        </div>
      </Card>
    </main>
  );
}

/** The same card, empty, while the visitor's language is read - so no words flash in another. */
export function FailureNoticeSkeleton() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-surface p-6" aria-busy="true">
      <Card className="w-full max-w-sm">
        <div className="flex flex-col items-center gap-3 px-6 py-8">
          <Skeleton className="size-10 rounded-xl" />
          <Skeleton className="h-5 w-48" />
          <Skeleton className="h-4 w-60" />
          <Skeleton className="h-4 w-40" />
        </div>
      </Card>
    </main>
  );
}

/**
 * Four outcomes render this, not three: a revoked code, an expired one, a mistyped one, and
 * a scan refused by the rate limiter in gateway/public-call.ts. The last one is the reason
 * this component takes no props and must never take any. A "slow down" variant would tell
 * somebody working through tokens that their guess was merely too fast rather than wrong,
 * which is the one piece of feedback a search needs to tune itself under the limit. The
 * copy already says the useful thing to a real guest, and a real guest is not counting
 * screens.
 */
export function ScanFailed() {
  const { t } = useCopy();
  return (
    <FailureNotice icon={QrCodeIcon} title={t("scan.inactiveTitle")} detail={t("scan.inactive")}>
      <p className="text-muted-foreground text-xs">{t("scan.newerCode")}</p>
    </FailureNotice>
  );
}

/**
 * The card equivalent, and deliberately just as vague. A design that never existed, one
 * that belongs to another organisation and one that was deleted all land here saying the
 * same thing, so the page cannot be used to find out which of the three is true.
 */
export function CardUnavailable() {
  const { t } = useCopy();
  return (
    <FailureNotice icon={PrinterIcon} title={t("scan.cardTitle")} detail={t("scan.card")}>
      {DESIGNER_HREF === undefined ? null : (
        <Button
          size="touch"
          className="h-auto min-h-11 whitespace-normal py-2 text-center leading-snug"
          render={<Link href={route(DESIGNER_HREF)} />}
        >
          {t("scan.openDesigner")}
        </Button>
      )}
    </FailureNotice>
  );
}

/**
 * A signed-in member of staff opened the guest surface. Identity is staff-first by design, so
 * a waiter who scans a table is not demoted to a guest mid-shift - which also means the same
 * browser cannot BE a guest, and the session the page asks for does not exist. Saying so is
 * safe where "this code isn't active" is not: only somebody holding a staff session cookie
 * ever sees it, so it tells a prober nothing, and it stops an owner testing their own QR code
 * from concluding that the code is broken.
 */
export function StaffOnGuestSurface() {
  const { t } = useCopy();
  return (
    <FailureNotice icon={UserSettings01Icon} title={t("scan.staffTitle")} detail={t("scan.staff")}>
      {DASHBOARD_HREF === undefined ? null : (
        <Button
          variant="outline"
          size="touch"
          className="h-auto min-h-11 whitespace-normal py-2 text-center leading-snug"
          render={<Link href={route(DASHBOARD_HREF)} />}
        >
          {t("scan.backToDashboard")}
        </Button>
      )}
    </FailureNotice>
  );
}
