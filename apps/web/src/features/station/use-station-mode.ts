/**
 * SOT: station-mode, use-station-mode, screen-wake-lock, kiosk-fullscreen
 * WHAT   Turns a staff screen into a station: the page fills the display, the menus go, the
 *        screen stays awake, and one button (or Esc) brings everything back.
 * WHY    A pass tablet that dims after two minutes, or still shows a sidebar nobody on the line
 *        will ever use, is a tablet somebody props a menu against. Each part is feature-checked
 *        because the devices vary: iPhone Safari has no Fullscreen API, so there station mode
 *        is the layout and the wake lock alone, and a browser that refuses a wake lock (battery
 *        saver) still gets the layout.
 * HOW    `data-station-mode` on <html> is what globals.css keys the layout on; it is removed
 *        on exit and on unmount, so leaving the screen can never strand another page without
 *        its menus. The wake lock is released by the browser whenever the tab hides, so it is
 *        re-taken on every return to visible. Leaving fullscreen by the browser's own Esc ends
 *        station mode too, so there is never a half-state. Remembered per tab, per screen.
 * WHERE  apps/web/src/app/globals.css (station block), station-controls.tsx
 */
"use client";

import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";

import {
  preferenceKey,
  readPreference,
  type StationScreen,
  writePreference,
} from "./station-storage";

export type StationMode = {
  readonly active: boolean;
  readonly enter: () => void;
  readonly exit: () => void;
  /** False where there is no Fullscreen API (iPhone Safari): station mode is the layout alone. */
  readonly canFullscreen: boolean;
};

/** Escape inside one of these closes it, and must not also tear down station mode. */
const OVERLAY = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

function fullscreenAvailable(): boolean {
  return (
    typeof document !== "undefined" &&
    document.fullscreenEnabled === true &&
    typeof document.documentElement.requestFullscreen === "function"
  );
}

/** Module-level so the effects that call it do not have to re-subscribe on every render. */
function leave(key: string, ownsFullscreen: RefObject<boolean>, setActive: (on: boolean) => void) {
  setActive(false);
  writePreference("tab", key, null);
  if (ownsFullscreen.current && document.fullscreenElement !== null) {
    void document.exitFullscreen().catch(() => undefined);
  }
  ownsFullscreen.current = false;
}

export function useStationMode(screen: StationScreen): StationMode {
  const key = preferenceKey(screen, "mode");
  const [active, setActive] = useState(false);
  const [canFullscreen, setCanFullscreen] = useState(false);
  /** Only a fullscreen this screen asked for is one it may leave. */
  const ownsFullscreen = useRef(false);

  // Layout, not passive: on a client navigation the restored layout paints in the first frame.
  useLayoutEffect(() => {
    setCanFullscreen(fullscreenAvailable());
    if (readPreference("tab", key) === "on") setActive(true);
  }, [key]);

  // Layout too, so the shell is gone in the same frame station mode turns on.
  useLayoutEffect(() => {
    if (!active) return;
    const root = document.documentElement;
    root.setAttribute("data-station-mode", screen);
    let sentinel: WakeLockSentinel | null = null;
    let taking = false;
    let disposed = false;

    const hold = async () => {
      if (!("wakeLock" in navigator) || document.visibilityState !== "visible") return;
      if (taking || (sentinel !== null && !sentinel.released)) return;
      taking = true;
      try {
        const taken = await navigator.wakeLock.request("screen");
        if (disposed) {
          await taken.release();
          return;
        }
        sentinel = taken;
      } catch {
        /** Battery saver, or a browser that declined. The screen may dim; nothing else changes. */
      } finally {
        taking = false;
      }
    };
    const onVisibility = () => {
      void hold();
    };
    const onFullscreen = () => {
      if (ownsFullscreen.current && document.fullscreenElement === null) {
        leave(key, ownsFullscreen, setActive);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (event.target instanceof Element && event.target.closest(OVERLAY) !== null) return;
      leave(key, ownsFullscreen, setActive);
    };

    void hold();
    document.addEventListener("visibilitychange", onVisibility);
    document.addEventListener("fullscreenchange", onFullscreen);
    window.addEventListener("keydown", onKey);
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onVisibility);
      document.removeEventListener("fullscreenchange", onFullscreen);
      window.removeEventListener("keydown", onKey);
      root.removeAttribute("data-station-mode");
      if (sentinel !== null) void sentinel.release().catch(() => undefined);
    };
  }, [active, screen, key]);

  // Navigating away mid-shift: hand the display back rather than leave another page fullscreen.
  // The tab still remembers station mode, so coming back restores the layout.
  useEffect(
    () => () => {
      if (ownsFullscreen.current && document.fullscreenElement !== null) {
        void document.exitFullscreen().catch(() => undefined);
      }
    },
    [],
  );

  const enter = () => {
    setActive(true);
    writePreference("tab", key, "on");
    if (!fullscreenAvailable() || document.fullscreenElement !== null) return;
    // Synchronously inside the tap - a fullscreen request from anywhere else is refused.
    void document.documentElement.requestFullscreen({ navigationUI: "hide" }).then(
      () => {
        ownsFullscreen.current = true;
      },
      () => undefined,
    );
  };

  return {
    active,
    enter,
    exit: () => {
      leave(key, ownsFullscreen, setActive);
    },
    canFullscreen,
  };
}
