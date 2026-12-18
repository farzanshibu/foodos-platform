/**
 * SOT: theme-toggle, dim-mode, dark-mode, theme-persistence
 * WHAT   The light / dim / dark switch, and the script that stops it flashing on load.
 * WHY    Three because two is not enough for this product. Staff read a pass in a bright
 *        kitchen; guests read a menu at a candlelit table or in a darkened cinema. Full dark
 *        is too much contrast to glance at, full light is a torch in somebody's face, and dim
 *        is the one people actually leave on in the evening.
 * HOW    The choice is written to <html data-theme> and to localStorage. The inline script
 *        below runs BEFORE paint, so a returning visitor never sees a white flash - which is
 *        the entire reason a theme toggle is a layout concern and not a component one.
 * HOW    A venue may suggest a default - a cinema seat suggests dark, because a lit phone in
 *        a dark auditorium is a torch in the next person's eyes. It applies only while the
 *        diner has never picked one, and it is never written to storage: a suggestion that
 *        saved itself would stop being one and follow them out of the cinema.
 * HOW    `chooseTheme` is the one way a theme is picked - the switch calls it, and so can
 *        anything else (the command palette). Every mounted switch hears about it, so the
 *        pressed button always matches the page. Its spoken labels are English unless the
 *        caller passes others - the guest surface passes the diner's language (GuestThemeToggle),
 *        so the dashboard never loads the guest catalogues just to name three buttons.
 * WHERE  apps/web/src/app/globals.css, apps/web/src/app/layout.tsx, apps/web/src/app/t/layout.tsx,
 *        apps/web/src/components/command-palette-body.tsx
 */
"use client";

import { cn } from "@foodos/ui/lib/utils";
import { ToggleGroup, ToggleGroupItem } from "@foodos/ui/toggle-group";
import { Moon02Icon, Sun03Icon, SunMoonIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useState } from "react";

export const THEMES = ["light", "dim", "dark"] as const;
export type Theme = (typeof THEMES)[number];

const KEY = "foodos.theme";

function isTheme(value: string | null | undefined): value is Theme {
  return value != null && THEMES.some((candidate) => candidate === value);
}

function apply(theme: Theme | null): void {
  const root = document.documentElement;
  if (theme === null) root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", theme);
}

/**
 * Runs before React, before paint, before anything renders. Inlined as a string because a
 * module would arrive too late and the flash is the whole thing being prevented.
 */
export const themeBootScript = `(function(){try{var t=localStorage.getItem(${JSON.stringify(KEY)});if(t==="light"||t==="dim"||t==="dark"){document.documentElement.setAttribute("data-theme",t);}}catch(e){}})();`;

/**
 * The venue's suggestion, applied as early as the page allows and only when the diner has
 * no choice of their own stored. Same shape as the boot script, for the same reason.
 */
export function venueThemeScript(theme: Theme): string {
  return `(function(){try{var t=localStorage.getItem(${JSON.stringify(KEY)});if(t!=="light"&&t!=="dim"&&t!=="dark"){document.documentElement.setAttribute("data-theme",${JSON.stringify(theme)});}}catch(e){}})();`;
}

/** Every mounted switch, so a theme picked anywhere shows as pressed everywhere. */
const switches = new Set<(theme: Theme) => void>();

/**
 * Pick a theme: apply it, keep it, and tell every switch on the page. Exactly what pressing
 * the switch does - which is now just a call to this.
 */
export function chooseTheme(next: Theme): void {
  apply(next);
  try {
    localStorage.setItem(KEY, next);
  } catch {
    /** Private browsing with storage denied. The choice still holds for this visit. */
  }
  for (const heard of switches) heard(next);
}

/** Sun, half-lit, moon. Read left to right, the row is a dimmer, which is what it is. */
const ICONS = { light: Sun03Icon, dim: SunMoonIcon, dark: Moon02Icon } as const;

/** What a screen reader hears for the group and for each button. */
export type ThemeLabels = { readonly group: string } & Readonly<Record<Theme, string>>;

const ENGLISH: ThemeLabels = {
  group: "Theme",
  light: "Light theme",
  dim: "Dim theme",
  dark: "Dark theme",
};

export function ThemeToggle({
  className,
  venueDefault,
  labels = ENGLISH,
}: {
  className?: string;
  /** Shown, and applied, until the diner picks one themselves. Never stored. */
  venueDefault?: Theme;
  labels?: ThemeLabels;
}) {
  const [theme, setTheme] = useState<Theme | null>(null);

  useEffect(() => {
    switches.add(setTheme);
    return () => {
      switches.delete(setTheme);
    };
  }, []);

  useEffect(() => {
    let held: string | null = null;
    try {
      held = localStorage.getItem(KEY);
    } catch {
      /** Storage denied: nothing held, so the venue's suggestion (if any) stands. */
    }
    if (isTheme(held)) {
      setTheme(held);
      return;
    }
    if (venueDefault === undefined) {
      setTheme(null);
      return;
    }
    // The script may not have run (a client-side arrival), so apply it here too.
    apply(venueDefault);
    setTheme(venueDefault);
  }, [venueDefault]);

  return (
    <ToggleGroup
      aria-label={labels.group}
      variant="outline"
      size="sm"
      spacing={0}
      deselectable={false}
      value={theme === null ? [] : [theme]}
      onValueChange={(values) => {
        const next = values[0];
        if (isTheme(next)) chooseTheme(next);
      }}
      className={cn("shrink-0", className)}
    >
      {THEMES.map((entry) => (
        <ToggleGroupItem
          key={entry}
          value={entry}
          // The glyph is the affordance; the word is what a screen reader hears. The
          // pseudo-element stretches the hit area to 44px tall without growing the control.
          aria-label={labels[entry]}
          className="relative after:absolute after:inset-x-0 after:-inset-y-2"
        >
          <HugeiconsIcon icon={ICONS[entry]} strokeWidth={2} />
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
