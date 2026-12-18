/**
 * SOT: request-locale, guest-locale-seed
 * WHAT   Which language the server renders a guest page in: the diner's stored choice if the
 *        cookie carries one, else the first of their browser's languages that we speak.
 * WHY    So the HTML that streams in is already in the diner's language. Without it the page
 *        would paint English and switch after hydration, which on a slow phone is a second or
 *        more of the wrong language - exactly the moment somebody is deciding whether to
 *        trust a menu they just scanned.
 * HOW    Reads the request, so callers sit where the request is already being read (the
 *        guest shell, the hosted card page) or under their own <Suspense>. The browser stays
 *        the authority: the client provider re-reads localStorage and corrects a stale seed.
 * WHERE  apps/web/src/app/t/layout.tsx, apps/web/src/app/q/failed/page.tsx,
 *        apps/web/src/app/c/[slug]/page.tsx, locale-provider.tsx
 */
import "server-only";

import { cookies, headers } from "next/headers";

import {
  acceptedLanguages,
  isLocale,
  LOCALE_COOKIE,
  type Locale,
  pickLocale,
} from "@/features/table/i18n/locales";

export async function requestLocale(): Promise<Locale> {
  const chosen = (await cookies()).get(LOCALE_COOKIE)?.value;
  if (isLocale(chosen)) return chosen;
  return pickLocale(acceptedLanguages((await headers()).get("accept-language")));
}
