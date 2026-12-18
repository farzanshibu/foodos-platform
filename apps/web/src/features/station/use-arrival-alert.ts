/**
 * SOT: arrival-alert, use-arrival-alert, tab-title-count, arrival-highlight
 * WHAT   Notices when something new lands on a staff screen - a ticket, a request, an order, a
 *        party at the door - and says so: a chime, a buzz, "(2) " in the tab title, a brief
 *        outline on the card, and a line for screen readers.
 * WHY    Every one of these screens polls, so "new" has to be worked out on the client: an id
 *        in this poll that no earlier poll had. The first answer is never news - it is the
 *        screen loading - so it only sets the baseline. `scope` resets the baseline when the
 *        list itself changes meaning (another branch, another filter), because a screen that
 *        chimes when somebody switches branch teaches people to turn the chime off.
 * WHY    Ids seen are remembered for the whole scope, not just the last poll, so a card that
 *        drops off a capped page and comes back is not announced twice.
 * HOW    The chime is per screen, per device, OFF until somebody taps the bell - a browser will
 *        not play sound before a gesture anyway, and the tap is what unlocks it. The title
 *        count is always on: it only counts while the tab is hidden or unfocused, and clears
 *        the moment it is looked at. Callers poll with `refetchIntervalInBackground` so a tab
 *        in the background keeps counting.
 * WHERE  apps/web/src/features/station/chime.ts, station-controls.tsx,
 *        apps/web/src/features/manage/{kitchen-display,requests-console,orders-console}.tsx
 */
"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import {
  audioReady,
  buzz,
  playChime,
  subscribeAudio,
  unlockAudio,
  unlockOnNextGesture,
} from "./chime";
import {
  preferenceKey,
  readPreference,
  type StationScreen,
  writePreference,
} from "./station-storage";

export type ArrivalAlert = {
  readonly screen: StationScreen;
  /** What arrives, as a heading: "New tickets". */
  readonly label: string;
  readonly chime: boolean;
  readonly setChime: (on: boolean) => void;
  /** The chime is on, but the browser is still waiting for a tap before it will play. */
  readonly needsTap: boolean;
  /** Arrivals since the tab was last looked at - what the title shows. */
  readonly unseen: number;
  /** Arrived within the last few seconds, for the card's outline. */
  readonly isNew: (id: string) => boolean;
  /** The polite live region's text. Empty between arrivals. */
  readonly announcement: string;
};

/** Long enough to be noticed on a glance up from the board, short enough to mean "just now". */
const FRESH_MS = 8_000;
/** A live region only speaks when its text changes, so it is cleared before each message. */
const ANNOUNCE_GAP_MS = 120;
/** A shift's worth of ids. Past this the memory restarts from what is on screen. */
const SEEN_CAP = 2_000;
const TITLE_COUNT = /^\(\d+\) /;

export function useArrivalAlert({
  screen,
  label,
  ids,
  scope,
}: {
  screen: StationScreen;
  label: string;
  /** Undefined while loading: nothing is decided until the list is real. */
  ids: readonly string[] | undefined;
  /** Changes whenever the list stops being comparable to the last one. */
  scope: string;
}): ArrivalAlert {
  const key = preferenceKey(screen, "chime");
  const [chime, setChimeState] = useState(false);
  const [unseen, setUnseen] = useState(0);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set());
  const [announcement, setAnnouncement] = useState("");
  const seen = useRef<{ scope: string; ids: Set<string> } | null>(null);
  const timers = useRef(new Set<number>());
  const ready = useSyncExternalStore(subscribeAudio, audioReady, () => false);

  useEffect(() => {
    setChimeState(readPreference("device", key) === "on");
  }, [key]);

  // After a reload the choice is remembered but the browser has forgotten the permission.
  useEffect(() => {
    if (!chime || audioReady()) return;
    return unlockOnNextGesture();
  }, [chime]);

  // A space never occurs in an id, so the joined list is a stable dependency for the effect.
  const signature = ids === undefined ? null : ids.join(" ");

  useEffect(() => {
    if (signature === null) return;
    const current = signature === "" ? [] : signature.split(" ");
    const held = seen.current;
    if (held === null || held.scope !== scope || held.ids.size > SEEN_CAP) {
      seen.current = { scope, ids: new Set(current) };
      return;
    }
    const arrived = current.filter((id) => !held.ids.has(id));
    if (arrived.length === 0) return;
    for (const id of arrived) held.ids.add(id);

    if (chime) {
      playChime();
      buzz();
    }
    if (document.visibilityState === "hidden" || !document.hasFocus()) {
      setUnseen((count) => count + arrived.length);
    }

    const later = (run: () => void, ms: number) => {
      const timer = window.setTimeout(() => {
        timers.current.delete(timer);
        run();
      }, ms);
      timers.current.add(timer);
    };
    setAnnouncement("");
    later(() => {
      setAnnouncement(`${label}: ${String(arrived.length)}`);
    }, ANNOUNCE_GAP_MS);
    setFresh((previous) => new Set([...previous, ...arrived]));
    later(() => {
      setFresh((previous) => new Set([...previous].filter((id) => !arrived.includes(id))));
    }, FRESH_MS);
  }, [signature, scope, chime, label]);

  useEffect(() => {
    const clear = () => {
      if (document.visibilityState === "visible") setUnseen(0);
    };
    window.addEventListener("focus", clear);
    document.addEventListener("visibilitychange", clear);
    return () => {
      window.removeEventListener("focus", clear);
      document.removeEventListener("visibilitychange", clear);
    };
  }, []);

  useEffect(() => {
    const base = document.title.replace(TITLE_COUNT, "");
    document.title = unseen > 0 ? `(${String(unseen)}) ${base}` : base;
  }, [unseen]);

  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending) window.clearTimeout(timer);
      pending.clear();
      document.title = document.title.replace(TITLE_COUNT, "");
    };
  }, []);

  const setChime = (on: boolean) => {
    setChimeState(on);
    writePreference("device", key, on ? "on" : null);
    // Inside the tap: the one moment the browser lets the page start sound. The chime that
    // follows is the confirmation, and tells whoever pressed it how loud it is.
    if (on) {
      void unlockAudio().then(() => {
        playChime();
      });
    }
  };

  return {
    screen,
    label,
    chime,
    setChime,
    needsTap: chime && !ready,
    unseen,
    isNew: (id) => fresh.has(id),
    announcement,
  };
}
