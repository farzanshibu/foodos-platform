/**
 * SOT: station-storage, station-screens, station-preferences
 * WHAT   The staff screens a device can be turned into a station for, and the one way their
 *        preferences are read and written.
 * WHY    A preference read that throws in private browsing is a pass screen that crashes, so
 *        every read and write goes through here and fails quietly: the choice still holds for
 *        the visit, it just is not remembered.
 * HOW    "device" is localStorage - the chime, text size, contrast and the orders view belong
 *        to the tablet. "tab" is sessionStorage - station mode belongs to this tab, so a
 *        laptop that once ran the pass does not open every later visit without its menus.
 * WHERE  apps/web/src/features/station/*
 */

export const STATION_SCREENS = ["kitchen", "requests", "orders"] as const;
export type StationScreen = (typeof STATION_SCREENS)[number];

type Shelf = "device" | "tab";

function shelfOf(shelf: Shelf): Storage | null {
  try {
    return shelf === "device" ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

export function readPreference(shelf: Shelf, key: string): string | null {
  try {
    return shelfOf(shelf)?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

/** Null removes the key, so "off" is the absence of a choice rather than a stored string. */
export function writePreference(shelf: Shelf, key: string, value: string | null): void {
  try {
    const store = shelfOf(shelf);
    if (store === null) return;
    if (value === null) store.removeItem(key);
    else store.setItem(key, value);
  } catch {
    /** Storage denied or full. The choice still holds until the tab closes. */
  }
}

export const preferenceKey = (screen: StationScreen, setting: "chime" | "mode" | "view"): string =>
  `foodos.station.${screen}.${setting}`;
