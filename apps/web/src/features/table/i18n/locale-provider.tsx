/**
 * SOT: guest-locale-provider, use-copy, locale-store, choose-locale
 * WHAT   The diner's language for every guest screen, and the hook each screen reads its
 *        words from.
 * WHY    The choice belongs to the phone, not the session: it is kept in localStorage, so it
 *        outlives a re-scan, a new table and tomorrow's visit. A cookie mirrors it only so the
 *        next server render can already use it. Changing it re-renders on the spot - no
 *        reload, no round trip - because every word on these screens comes through `useCopy`.
 * HOW    A tiny external store read with `useSyncExternalStore`. The server seeds it (cookie,
 *        else Accept-Language); during hydration React uses that seed, so the HTML and the
 *        first client render agree, and then the stored choice (else navigator.languages)
 *        takes over - a re-render only when the two differ. Another tab changing language
 *        changes this one too. `<html lang>` follows, and goes back to "en" when the guest
 *        surface unmounts, because the dashboard is English.
 * HOW    Outside a provider `useCopy` is English, so a guest piece that ever renders on a
 *        staff screen does not pick up the guest's choice. `useShellCopy` is for the
 *        prerendered skeleton, which paints before any provider exists.
 * WHERE  apps/web/src/features/table/i18n/translate.ts, locales.ts, request-locale.ts,
 *        guest-chrome.tsx (the switcher), apps/web/src/app/t/layout.tsx
 */
"use client";

import { createContext, useContext, useEffect, useSyncExternalStore } from "react";

import {
  DEFAULT_LOCALE,
  isLocale,
  LOCALE_COOKIE,
  LOCALE_STORAGE_KEY,
  type Locale,
  pickLocale,
} from "@/features/table/i18n/locales";
import { type Copy, copyFor } from "@/features/table/i18n/translate";

/* ── The store ──────────────────────────────────────────────────────────── */

const listeners = new Set<() => void>();
/** This visit's pick, which still holds when storage is denied. */
let chosen: Locale | null = null;
/** The last answer, until something that could change it happens. */
let snapshot: Locale | null = null;

function storedChoice(): Locale | null {
  try {
    const held = localStorage.getItem(LOCALE_STORAGE_KEY);
    return isLocale(held) ? held : null;
  } catch {
    /** Storage denied (private browsing): no stored choice, the browser's language stands. */
    return null;
  }
}

function readClientLocale(): Locale {
  snapshot ??= chosen ?? storedChoice() ?? pickLocale(navigator.languages);
  return snapshot;
}

function subscribe(onChange: () => void): () => void {
  /** Another tab picked a language: that choice is now this phone's, here too. */
  const onStorage = (event: StorageEvent) => {
    if (event.key !== LOCALE_STORAGE_KEY) return;
    chosen = null;
    snapshot = null;
    onChange();
  };
  /** The phone's own language changed, which matters only while nothing is chosen. */
  const onLanguage = () => {
    snapshot = null;
    onChange();
  };
  listeners.add(onChange);
  window.addEventListener("storage", onStorage);
  window.addEventListener("languagechange", onLanguage);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("languagechange", onLanguage);
  };
}

/** A year: a preference, not a session. Read only by `requestLocale`. */
function rememberForServer(locale: Locale): void {
  // biome-ignore lint/suspicious/noDocumentCookie: the Cookie Store API is missing from Safari before 18.4, which is a large share of the phones at a table; this is a non-sensitive display preference the server reads to render in the right language
  document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=31536000; samesite=lax`;
}

/** The diner picked a language: keep it on this phone and show it everywhere at once. */
export function chooseLocale(next: Locale): void {
  try {
    localStorage.setItem(LOCALE_STORAGE_KEY, next);
  } catch {
    /** Storage denied: the cookie and this visit still carry it. */
  }
  rememberForServer(next);
  chosen = next;
  snapshot = next;
  document.documentElement.lang = next;
  for (const listener of listeners) listener();
}

/* ── The provider ───────────────────────────────────────────────────────── */

const LocaleContext = createContext<Locale | null>(null);

export function GuestLocaleProvider({
  initial,
  children,
}: {
  /** What the server rendered in, so hydration matches before the stored choice applies. */
  initial: Locale;
  children: React.ReactNode;
}) {
  const locale = useSyncExternalStore(subscribe, readClientLocale, () => initial);

  useEffect(() => {
    document.documentElement.lang = locale;
    // A choice made before the cookie existed still reaches the next server render.
    if (storedChoice() === locale) rememberForServer(locale);
    return () => {
      document.documentElement.lang = DEFAULT_LOCALE;
    };
  }, [locale]);

  return <LocaleContext.Provider value={locale}>{children}</LocaleContext.Provider>;
}

/** The words and formats of the guest's language - English outside the guest surface. */
export function useCopy(): Copy {
  return copyFor(useContext(LocaleContext) ?? DEFAULT_LOCALE);
}

/**
 * For what paints before the provider exists - the prerendered shell. English in the HTML,
 * then the phone's language straight after hydration.
 */
export function useShellCopy(): Copy {
  const provided = useContext(LocaleContext);
  const standalone = useSyncExternalStore(subscribe, readClientLocale, () => DEFAULT_LOCALE);
  return copyFor(provided ?? standalone);
}
