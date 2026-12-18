/**
 * SOT: auth-callback, callback-param, post-auth-destination
 * WHAT   Where somebody goes once they are signed in: the `callback` they were sent with, or
 *        their own start page.
 * WHY    Two screens (sign-in and sign-up) answer this, and an invitee can arrive at either one
 *        with a callback back to the invite. Written once so the two cannot disagree about what
 *        counts as a safe destination, or about the default.
 * HOW    Only a same-origin path is honoured. An absolute or protocol-relative URL would send
 *        the new session off-site, and browsers read a leading slash-backslash as `//`, so that
 *        is refused too. Anything else falls back to /home, which redirects to the page the
 *        membership row says this person starts on.
 * WHERE  apps/web/src/app/(auth)/sign-in/page.tsx, apps/web/src/app/(auth)/sign-up/page.tsx,
 *        apps/web/src/app/home/route.ts
 */

import { HOME_ENTRY } from "@/components/nav-links";

/** Read at submit time in the browser; there is no URL to read on the server. */
export function callbackFromUrl(): string {
  const raw = new URLSearchParams(window.location.search).get("callback");
  if (raw === null) return HOME_ENTRY;
  const local = raw.startsWith("/") && !raw.startsWith("//") && !raw.startsWith("/\\");
  return local ? raw : HOME_ENTRY;
}
