/**
 * SOT: guest-toast, guest-toaster, table-confirmations
 * WHAT   The confirmations a guest sees after adding a dish, removing one or sending a
 *        request, and the region they appear in.
 * WHY    The bottom of a guest's screen is already taken: the tab bar, and above it the
 *        basket bar or the order button. The app-wide toaster sits on that same strip, so an
 *        "Added" or an "Undo" would land on the very button the thumb reaches for next. This
 *        region is lifted clear of both, and only the guest surface uses it.
 * HOW    Its own queue from `createToaster`, mounted once in the guest layout. Screens call
 *        `guestToast(...)` exactly as they would call `toast(...)`.
 * WHERE  apps/web/src/app/t/layout.tsx, packages/ui/src/components/ui/toast.tsx
 */
"use client";

import { createToaster, Toaster } from "@foodos/ui/toast";

export const guestToast = createToaster({ duration: 3500 });

export function GuestToaster() {
  return (
    // Tab bar (3.5rem) + the action bar above it (~4.5rem), clear of the home indicator.
    <Toaster toaster={guestToast} className="bottom-[calc(8.5rem+env(safe-area-inset-bottom))]" />
  );
}
