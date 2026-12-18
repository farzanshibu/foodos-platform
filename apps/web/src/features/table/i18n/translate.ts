/**
 * SOT: guest-translate, guest-copy, guest-plurals, guest-intl-format
 * WHAT   Turning a message key into a sentence in the diner's language, and every number,
 *        price, time, duration and list on the guest surface into that language's format.
 * WHY    A typed dictionary rather than a library: four languages, a few hundred sentences
 *        and two plural categories do not need a runtime, and the compiler can check what a
 *        library would only check at runtime - a missing translation, a missing value, a
 *        placeholder a translator renamed.
 * HOW    `t(key, values)` takes exactly the values English's `{placeholders}` name, typed
 *        from the source catalogue. Plural entries are chosen by `Intl.PluralRules` for the
 *        locale (Hindi counts 0 as "one"); numbers in values go through `Intl.NumberFormat`.
 *        `copyFor` hands back one object per locale with `t` and the formatters, built once
 *        and reused, so a component reading it re-renders only when the language changes.
 * HOW    Pure and React-free, with relative imports only, so the server, the browser and
 *        `tsx tests/guest-i18n.test.ts` all load the same file.
 * WHERE  apps/web/src/features/table/i18n/messages-*.ts, locale-provider.tsx,
 *        apps/web/src/features/table/money.ts
 */
import { duration, money } from "../money";
import { INTL_TAGS, type Locale, type PluralForms } from "./locales";
import { type English, en, type MessageKey, type Translation } from "./messages-en";
import { hi } from "./messages-hi";
import { ml } from "./messages-ml";
import { ta } from "./messages-ta";

export type { Locale, MessageKey };

export const CATALOGUES: Readonly<Record<Locale, Translation>> = { en, hi, ml, ta };

/* ── Placeholders, as types ─────────────────────────────────────────────── */

/** The `{names}` in a sentence. */
type Names<S extends string> = S extends `${string}{${infer Name}}${infer Rest}`
  ? Name | Names<Rest>
  : never;

/** A plural entry's placeholders are those of both its forms. */
type TextOf<E> = E extends string ? E : E extends PluralForms ? E["one"] | E["other"] : never;

type NamesOf<K extends MessageKey> = Names<TextOf<English[K]>>;

/** What a key needs filled in. `count` is a number, because it also picks the plural form. */
export type Values<K extends MessageKey> = {
  readonly [P in NamesOf<K>]: P extends "count" ? number : string | number;
} & (English[K] extends PluralForms ? { readonly count: number } : Record<never, never>);

/** No second argument for a key with no placeholders; a required one for a key with any. */
export type ArgsOf<K extends MessageKey> = English[K] extends PluralForms
  ? [Values<K>]
  : [NamesOf<K>] extends [never]
    ? []
    : [Values<K>];

/**
 * A key that takes no values - what a function returns when it picks a fixed sentence (a
 * diet label, a status word) for the caller to `t()`.
 */
export type PlainKey = {
  [K in MessageKey]: ArgsOf<K> extends [] ? K : never;
}[MessageKey];

/**
 * Compile-time half of the placeholder check: every translation names exactly the values its
 * English source does. A key listed in the error is one a translator added, dropped or
 * renamed a `{placeholder}` in. tests/guest-i18n.test.ts checks the same thing at runtime.
 */
type Mismatched<T> = {
  [K in MessageKey]: K extends keyof T
    ? [Names<TextOf<T[K]>>] extends [NamesOf<K>]
      ? [NamesOf<K>] extends [Names<TextOf<T[K]>>]
        ? never
        : K
      : K
    : K;
}[MessageKey];
type NoMismatch<T extends never> = T;
export type PlaceholdersAgree = NoMismatch<
  Mismatched<typeof hi> | Mismatched<typeof ml> | Mismatched<typeof ta>
>;

/* ── Formatting ─────────────────────────────────────────────────────────── */

type Formatters = {
  readonly plural: Intl.PluralRules;
  readonly number: Intl.NumberFormat;
  readonly percent: Intl.NumberFormat;
  readonly minutes: Intl.NumberFormat;
  readonly time: Intl.DateTimeFormat;
  readonly list: Intl.ListFormat;
};

function formattersFor(locale: Locale): Formatters {
  const tag = INTL_TAGS[locale];
  return {
    plural: new Intl.PluralRules(tag),
    number: new Intl.NumberFormat(tag),
    percent: new Intl.NumberFormat(tag, { style: "percent", maximumFractionDigits: 2 }),
    // The bare language: "en-IN" spells minutes "mins", the menu has always said "min".
    minutes: new Intl.NumberFormat(locale, {
      style: "unit",
      unit: "minute",
      unitDisplay: "short",
    }),
    time: new Intl.DateTimeFormat(tag, { hour: "numeric", minute: "2-digit" }),
    list: new Intl.ListFormat(tag, { style: "long", type: "conjunction" }),
  };
}

const FORMATTERS = new Map<Locale, Formatters>();

function formatters(locale: Locale): Formatters {
  const held = FORMATTERS.get(locale);
  if (held !== undefined) return held;
  const made = formattersFor(locale);
  FORMATTERS.set(locale, made);
  return made;
}

/** The `{placeholders}` actually written in a sentence, for the runtime check and the test. */
export function placeholdersOf(entry: string | PluralForms): string[] {
  const texts = typeof entry === "string" ? [entry] : [entry.one, entry.other];
  const names = new Set<string>();
  for (const text of texts) {
    for (const match of text.matchAll(/\{(\w+)\}/g)) {
      if (match[1] !== undefined) names.add(match[1]);
    }
  }
  return [...names].sort();
}

type AnyValues = Readonly<Record<string, string | number>>;

/** The plural form for this count in this language, or the one sentence there is. */
export function pick(locale: Locale, entry: string | PluralForms, count: number): string {
  if (typeof entry === "string") return entry;
  const forms: Partial<Record<Intl.LDMLPluralRule, string>> = entry;
  return forms[formatters(locale).plural.select(count)] ?? entry.other;
}

function fill(locale: Locale, text: string, values: AnyValues | undefined): string {
  if (values === undefined) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = values[name];
    if (value === undefined) return whole;
    return typeof value === "number" ? formatters(locale).number.format(value) : value;
  });
}

/** A variable rather than a literal, so the index-signature read stays a bracket read. */
const COUNT = "count";

function render(locale: Locale, key: MessageKey, values: AnyValues | undefined): string {
  const count = values?.[COUNT];
  const entry = CATALOGUES[locale][key];
  return fill(locale, pick(locale, entry, typeof count === "number" ? count : 0), values);
}

export function translate<K extends MessageKey>(
  locale: Locale,
  key: K,
  ...args: ArgsOf<K>
): string {
  const [values] = args;
  return render(locale, key, values);
}

/* ── One object per locale ──────────────────────────────────────────────── */

export type Translate = <K extends MessageKey>(key: K, ...args: ArgsOf<K>) => string;

export type Copy = {
  readonly locale: Locale;
  readonly t: Translate;
  /** Paise as rupees, in this language's digits and grouping. */
  readonly money: (paise: number) => string;
  /** Seconds as "20 min" / "1 hr 5 min", in this language's units. */
  readonly duration: (seconds: number) => string;
  /** A whole number of minutes, "20 min". */
  readonly minutes: (minutes: number) => string;
  /** A clock time, "7:05 pm". */
  readonly time: (at: Date | number) => string;
  /** "Asha, Priya and Arjun". */
  readonly list: (items: readonly string[]) => string;
  /** 12.5 as "12.5%". */
  readonly percent: (value: number) => string;
};

function makeCopy(locale: Locale): Copy {
  const format = formatters(locale);
  const tag = INTL_TAGS[locale];
  return {
    locale,
    t: (key, ...args) => translate(locale, key, ...args),
    money: (paise) => money(paise, tag),
    duration: (seconds) => duration(seconds, locale),
    minutes: (amount) => format.minutes.format(amount),
    time: (at) => format.time.format(at),
    list: (items) => format.list.format(items),
    percent: (value) => format.percent.format(value / 100),
  };
}

const COPIES: Readonly<Record<Locale, Copy>> = {
  en: makeCopy("en"),
  hi: makeCopy("hi"),
  ml: makeCopy("ml"),
  ta: makeCopy("ta"),
};

/** The same object every time for a locale, so it is stable across renders. */
export function copyFor(locale: Locale): Copy {
  return COPIES[locale];
}
