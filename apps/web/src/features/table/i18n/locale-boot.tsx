/**
 * SOT: locale-boot, html-lang-before-paint
 * WHAT   The inline script that sets `<html lang>` to the diner's language as the page parses.
 * WHY    The root layout says "en" for the whole app and is not the guest surface's to change.
 *        Rendered in the static part of a guest route, this runs with the very first bytes -
 *        before the skeleton paints and long before hydration - so a screen reader and the
 *        browser's font fallback see the right language from the first frame.
 * HOW    Server-rendered and inert after that: React does not re-run an inline script on a
 *        client navigation, where the provider's effect sets the attribute instead.
 * WHERE  apps/web/src/features/table/i18n/locales.ts (localeBootScript), locale-provider.tsx
 */
import { localeBootScript } from "@/features/table/i18n/locales";

export function LocaleBoot() {
  return (
    // biome-ignore lint/security/noDangerouslySetInnerHtml: a fixed literal from our own module, not user input
    <script dangerouslySetInnerHTML={{ __html: localeBootScript }} />
  );
}
