/**
 * SOT: guest-locales, guest-language-choice, locale-boot-script, accept-language
 * WHAT   The four languages the guest surface speaks, what each is called in its own script,
 *        and the one rule for which of them a diner gets before they choose.
 * WHY    A diner scanning a table code has not installed anything and will not hunt for a
 *        setting, so the first screen should already be in their language when we speak it:
 *        the browser's first language that is one of ours, else English. Once they pick one
 *        from the header it is theirs - stored on the phone, mirrored to a cookie so the next
 *        server render already uses it instead of painting English first.
 * HOW    Pure and free of React, so the server (Accept-Language), the browser
 *        (navigator.languages) and the boot script all apply the same rule, and the catalogue
 *        test can load it with plain `tsx`. The boot script is the same rule as a string,
 *        because it must run before paint, before any module has loaded.
 * WHERE  apps/web/src/features/table/i18n/locale-provider.tsx, request-locale.ts,
 *        apps/web/src/app/t/layout.tsx
 */

export const LOCALES = ["en", "hi", "ml", "ta"] as const;
export type Locale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: Locale = "en";

/** Each language in its own script, so someone who cannot read the current one still finds theirs. */
export const LOCALE_NAMES: Readonly<Record<Locale, string>> = {
  en: "English",
  hi: "हिन्दी",
  ml: "മലയാളം",
  ta: "தமிழ்",
};

/** What Intl formats money, numbers, lists and times with: the language, as spoken in India. */
export const INTL_TAGS: Readonly<Record<Locale, string>> = {
  en: "en-IN",
  hi: "hi-IN",
  ml: "ml-IN",
  ta: "ta-IN",
};

/** localStorage is the diner's choice; the cookie only lets the server render it first time. */
export const LOCALE_STORAGE_KEY = "foodos.locale";
export const LOCALE_COOKIE = "foodos.locale";

/** A message that changes with a count. Every locale here has exactly these two categories. */
export type PluralForms = { readonly one: string; readonly other: string };
export type Entry = string | PluralForms;

export function isLocale(value: string | null | undefined): value is Locale {
  return value != null && LOCALES.some((locale) => locale === value);
}

/** "ml-IN" speaks ml. Matched on the primary subtag, case-folded. */
function localeOfTag(tag: string): Locale | null {
  const primary = tag.trim().toLowerCase().split("-")[0];
  return isLocale(primary) ? primary : null;
}

/**
 * The first of the diner's languages that we speak - so a phone set to English first and
 * Malayalam second stays English - or English when none of them is ours.
 */
export function pickLocale(languages: readonly string[]): Locale {
  for (const tag of languages) {
    const locale = localeOfTag(tag);
    if (locale !== null) return locale;
  }
  return DEFAULT_LOCALE;
}

/** An Accept-Language header as tags in preference order: q-values sorted, `q=0` dropped. */
export function acceptedLanguages(header: string | null): string[] {
  if (header === null) return [];
  return header
    .split(",")
    .map((part, index) => {
      const [tag = "", ...params] = part.trim().split(";");
      const q = params.map((param) => param.trim()).find((param) => param.startsWith("q="));
      const weight = q === undefined ? 1 : Number(q.slice(2));
      return { tag: tag.trim(), weight: Number.isFinite(weight) ? weight : 0, index };
    })
    .filter((entry) => entry.tag !== "" && entry.tag !== "*" && entry.weight > 0)
    .sort((left, right) => right.weight - left.weight || left.index - right.index)
    .map((entry) => entry.tag);
}

/**
 * Sets `<html lang>` before paint, from the stored choice or the browser's languages - the
 * rule above, restated for a script that runs before any module does. The root layout says
 * "en"; this corrects it for the guest surface so screen readers pick the right voice from
 * the first frame. Inlined as a string for the same reason as the theme's boot script.
 */
export const localeBootScript = `(function(){try{var s=${JSON.stringify(LOCALES)};var v=null;try{v=localStorage.getItem(${JSON.stringify(LOCALE_STORAGE_KEY)});}catch(e){}if(s.indexOf(v)<0){v=${JSON.stringify(DEFAULT_LOCALE)};var l=navigator.languages||[navigator.language];for(var i=0;i<l.length;i++){var p=String(l[i]).toLowerCase().split("-")[0];if(s.indexOf(p)>=0){v=p;break;}}}document.documentElement.lang=v;}catch(e){}})();`;
