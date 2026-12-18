/**
 * SOT: shell-context, shell-nav-client, viewer-roster, viewer-user-id
 * WHAT   The three facts about the viewer that the dashboard layout already computed and the
 *        kit's viewer context does not carry: the nav `navFor` derived, the stations they are
 *        rostered to, and their own user id.
 * WHY    The overview page, the command palette and the roster each need one of these, and
 *        each would otherwise re-ask the server - a second `navFor` in a component is a second
 *        answer to "may this person open that page" that can drift from the sidebar's. The
 *        layout answers once per navigation and everything below it reads that answer.
 * HOW    Provided by app/(dashboard)/layout.tsx beside ViewerProvider. Outside the layout the
 *        default is the empty grant: no pages, no stations, nobody - so a component rendered
 *        somewhere unguarded fails closed instead of guessing.
 * WHERE  apps/web/src/app/(dashboard)/layout.tsx, packages/ui/src/components/viewer.tsx
 */
"use client";

import type { NavEntryAccess, Station } from "@foodos/registry";
import { createContext, useContext } from "react";

export type ShellState = {
  /** Exactly what the sidebar draws: every page the grant may see, each with its plan lock. */
  readonly nav: readonly NavEntryAccess[];
  /** The posts this seat is rostered to, off the membership row. Empty above member rank. */
  readonly stations: readonly Station[];
  /** The signed-in person, so a control can refuse to act on its own viewer. */
  readonly userId: string | null;
};

const ShellContext = createContext<ShellState>({ nav: [], stations: [], userId: null });

export function ShellProvider({
  value,
  children,
}: {
  value: ShellState;
  children: React.ReactNode;
}) {
  return <ShellContext.Provider value={value}>{children}</ShellContext.Provider>;
}

export function useShell(): ShellState {
  return useContext(ShellContext);
}

/** The page the grant may open for a resource, or null when it is hidden or plan-locked. */
export function openEntry(
  nav: readonly NavEntryAccess[],
  resource: NavEntryAccess["resource"],
): NavEntryAccess | null {
  return nav.find((item) => item.resource === resource && !item.locked) ?? null;
}
