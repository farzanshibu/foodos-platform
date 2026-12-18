/**
 * SOT: phone-normalisation, normalize-phone, dialling-code, diner-identity-key
 * WHAT   The one way a diner's phone number is written down before anything stores or
 *        matches it.
 * WHY    A phone number is how a diner is recognised across visits - the crm matches a
 *        customer on it and the loyalty ledger follows the customer. Stored as typed,
 *        "+919876543210", "919876543210", "09876543210" and "9876543210" were four diners,
 *        so points earned on one visit were missing on the next. Orders and the crm each
 *        normalising "their own way" would recreate the split one layer down, so both call
 *        this.
 * HOW    Pure and total. A number that already says its country (+ or 00) keeps it. A bare
 *        national number in a shape this market uses - ten digits, a trunk 0 plus ten, or the
 *        dialling code plus ten - gains DEFAULT_DIALLING_CODE. Anything else is kept as its
 *        digits rather than guessed at: a wrong country code merges two strangers, which is
 *        worse than failing to merge one person. Idempotent for anything with a digit after
 *        its country prefix, so a stored value can be compared to a fresh one directly. The one
 *        exception is a bare "00", which becomes "+" and then "": no digits is no phone, and
 *        the crm's `phoneKey` stores both as null. The contract's 7-15 digit pattern means no
 *        request can carry it; the SQL mirrors in the orders and crm migrations match this.
 * WHERE  services/orders (guestPhone), services/crm (customer phone, order visits),
 *        tests/phone.test.ts
 */

/**
 * The country a bare national number is assumed to be in. Money on this platform is INR
 * paise and every venue is in India; a deployment elsewhere changes this one value.
 */
export const DEFAULT_DIALLING_CODE = "91";

/** Length of a national subscriber number for DEFAULT_DIALLING_CODE. */
const NATIONAL_LENGTH = 10;

export function normalizePhone(raw: string): string {
  const trimmed = raw.trim();
  const digits = trimmed.replace(/[^0-9]/g, "");
  if (digits === "") return "";
  if (trimmed.startsWith("+")) return `+${digits}`;
  if (digits.startsWith("00")) return `+${digits.slice(2)}`;
  if (digits.length === NATIONAL_LENGTH) return `+${DEFAULT_DIALLING_CODE}${digits}`;
  if (digits.length === NATIONAL_LENGTH + 1 && digits.startsWith("0")) {
    return `+${DEFAULT_DIALLING_CODE}${digits.slice(1)}`;
  }
  if (
    digits.length === NATIONAL_LENGTH + DEFAULT_DIALLING_CODE.length &&
    digits.startsWith(DEFAULT_DIALLING_CODE)
  ) {
    return `+${digits}`;
  }
  return digits;
}
