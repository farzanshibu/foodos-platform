/**
 * SOT: money-format, paise-format, currency-display, duration-format
 * WHAT   Turning integer paise into something a person reads, and seconds into a duration.
 * WHY    The server sends paise and only paise; every screen that formats them by hand is a
 *        screen that will eventually divide by the wrong number. This is a pure display
 *        function - it never computes a price, it only renders one the server already decided.
 * HOW    The guest surface passes its language's Intl tag, so a Tamil menu groups and spells
 *        numbers the Tamil way; every other caller omits it and gets exactly what it always
 *        did. The paise arithmetic is the same either way. Durations follow the same rule:
 *        no tag is the dashboard's own short English, a tag is Intl's units in that language.
 * WHERE  apps/web/src/features/table, apps/web/src/features/manage,
 *        apps/web/src/features/table/i18n/translate.ts
 */

/** ₹263.50, or ₹299 when it is whole. Rupee symbol, the locale's grouping (en-IN by default). */
export function money(paise: number, locale = "en-IN"): string {
  const rupees = paise / 100;
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(rupees);
}

/** A whole number of one unit, in the locale's own short form: "20 min", "20 मि॰". */
function unit(locale: string, name: "second" | "minute" | "hour", amount: number): string {
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit: name,
    unitDisplay: "short",
  }).format(amount);
}

/**
 * "20 min", "1 hr 5 min". For prep times and how long a ticket has been sitting. With a
 * locale, the same shape in that language's units.
 */
export function duration(seconds: number, locale?: string): string {
  if (locale === undefined) {
    if (seconds < 60) return `${String(Math.max(0, Math.round(seconds)))}s`;
    const minutes = Math.round(seconds / 60);
    if (minutes < 60) return `${String(minutes)} min`;
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest === 0 ? `${String(hours)} hr` : `${String(hours)} hr ${String(rest)} min`;
  }
  if (seconds < 60) return unit(locale, "second", Math.max(0, Math.round(seconds)));
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return unit(locale, "minute", minutes);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (rest === 0) return unit(locale, "hour", hours);
  return new Intl.ListFormat(locale, { type: "unit", style: "narrow" }).format([
    unit(locale, "hour", hours),
    unit(locale, "minute", rest),
  ]);
}
