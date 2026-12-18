/**
 * SOT: display-options, large-text, high-contrast
 * WHAT   Large text and high contrast for the staff screens, remembered per device.
 * WHY    A pass is read from two metres away under heat lamps, and a till under a window at
 *        noon. Both are properties of where the device stands, not of who is signed in, so
 *        they live in this browser's storage rather than in anybody's account.
 * HOW    Written to <html> as `data-text-size="large"` and `data-contrast="high"`; globals.css
 *        does the rest by root font-size and token overrides. Applied when a staff screen
 *        mounts and removed when it unmounts, so the rest of the dashboard keeps its own
 *        density. The root layout runs no script for these, so a hard reload paints one frame
 *        at the normal size before this applies.
 * WHERE  apps/web/src/app/globals.css (station block), station-controls.tsx
 */
"use client";

import { useLayoutEffect, useState } from "react";

import { readPreference, writePreference } from "./station-storage";

export type DisplayOptions = {
  readonly largeText: boolean;
  readonly highContrast: boolean;
  readonly setLargeText: (on: boolean) => void;
  readonly setHighContrast: (on: boolean) => void;
};

const TEXT_KEY = "foodos.station.display.text";
const CONTRAST_KEY = "foodos.station.display.contrast";

function mark(attribute: string, value: string | null): () => void {
  const root = document.documentElement;
  if (value === null) root.removeAttribute(attribute);
  else root.setAttribute(attribute, value);
  return () => {
    root.removeAttribute(attribute);
  };
}

export function useDisplayOptions(): DisplayOptions {
  const [largeText, setLarge] = useState(false);
  const [highContrast, setContrast] = useState(false);

  useLayoutEffect(() => {
    setLarge(readPreference("device", TEXT_KEY) === "large");
    setContrast(readPreference("device", CONTRAST_KEY) === "high");
  }, []);

  useLayoutEffect(() => mark("data-text-size", largeText ? "large" : null), [largeText]);
  useLayoutEffect(() => mark("data-contrast", highContrast ? "high" : null), [highContrast]);

  return {
    largeText,
    highContrast,
    setLargeText: (on) => {
      setLarge(on);
      writePreference("device", TEXT_KEY, on ? "large" : null);
    },
    setHighContrast: (on) => {
      setContrast(on);
      writePreference("device", CONTRAST_KEY, on ? "high" : null);
    },
  };
}
