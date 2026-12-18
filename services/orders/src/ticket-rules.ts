/**
 * SOT: ticket-rules, ticket-business-day, branch-timezone-fallback
 * WHAT   Which day a kitchen ticket's number belongs to: the calendar date at the branch, in
 *        the branch's own timezone.
 * WHY    Ticket numbers restart every morning, so "which morning" decides whether two tickets
 *        share a number. It used to be the server's local midnight - midnight in whatever zone
 *        the container ran in, which for a UTC host restarted an Indian kitchen's numbers at
 *        half past five in the morning. The branch knows its timezone (the catalogue holds it,
 *        Asia/Kolkata unless a manager changed it), so the day is taken there.
 * HOW    Pure and free of a database import, so it is asserted without one. A timezone the
 *        runtime does not recognise - a typo saved on a branch, or no answer from the catalogue -
 *        falls back to DEFAULT_BRANCH_TIME_ZONE rather than failing the accept: a ticket with the
 *        wrong morning is a cosmetic problem, a kitchen that cannot accept orders is not.
 * WHERE  services/orders/src/order.handlers.ts (accept), services/orders/src/order.service.ts
 *        (ticketCounter), services/catalog/src/schema.ts (branch.timezone), tests/order-fixes.test.ts
 */

/**
 * The timezone a branch is assumed to be in when its own cannot be read. Honest for this
 * platform: money is INR, every venue is in India, the catalogue's branch column defaults to
 * the same zone, and DEFAULT_DIALLING_CODE in the contracts is 91 for the same reason.
 */
export const DEFAULT_BRANCH_TIME_ZONE = "Asia/Kolkata";

/** The zone if the runtime knows it, otherwise the platform default. Never throws. */
export function knownTimeZone(candidate: string | null | undefined): string {
  if (candidate === null || candidate === undefined || candidate.trim() === "") {
    return DEFAULT_BRANCH_TIME_ZONE;
  }
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: candidate });
    return candidate;
  } catch {
    return DEFAULT_BRANCH_TIME_ZONE;
  }
}

/**
 * The calendar date at `at` in `timeZone`, as YYYY-MM-DD - the key the ticket counter is kept
 * under. Built from the formatter's parts rather than its string, so no locale's punctuation
 * can reorder the fields.
 */
export function businessDayOf(at: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: knownTimeZone(timeZone),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((candidate) => candidate.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}
