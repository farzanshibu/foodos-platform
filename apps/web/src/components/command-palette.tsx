/**
 * SOT: command-palette, command-palette-trigger, cmd-k, search-shortcut
 * WHAT   The way to the palette: a search button in the top bar, and Cmd+K / Ctrl+K anywhere in
 *        the dashboard.
 * WHY    Twenty-odd pages, a menu of dishes and a floor of places is too much to reach by
 *        clicking through groups. A manager who knows the name of the thing should be able to
 *        type it.
 * WHY    This file is only the trigger. The palette itself - its queries, its groups, the kit's
 *        command list - is loaded with next/dynamic the first time it is opened, so a page that
 *        is never searched never downloads it. Pointing at the button starts the download, so
 *        the click usually finds it already there.
 * HOW    The shortcut toggles, so the same keys that opened it close it. The key hint shows the
 *        viewer's own platform's modifier, read after hydration so the server and the first
 *        client paint agree; on a phone the button is an icon at full touch size and there is
 *        no hint, because there is no keyboard to press it on.
 * WHERE  apps/web/src/components/command-palette-body.tsx, apps/web/src/components/topbar.tsx
 */
"use client";

import { Button } from "@foodos/ui/button";
import { Kbd, KbdGroup } from "@foodos/ui/kbd";
import { SearchIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import dynamic from "next/dynamic";
import { useEffect, useState, useSyncExternalStore } from "react";

function loadBody() {
  return import("@/components/command-palette-body");
}

const CommandPaletteBody = dynamic(() => loadBody().then((module) => module.CommandPaletteBody), {
  ssr: false,
});

/** Warms the palette's chunk; a second call is the bundler's cached promise, so it is free. */
function preload(): void {
  void loadBody();
}

function subscribeNever(): () => void {
  return () => {};
}

/** Whether the modifier is Command. Null on the server, where there is no platform to read. */
function readApple(): boolean {
  return /Mac|iPhone|iPad|iPod/.test(navigator.userAgent);
}

function isPaletteShortcut(event: KeyboardEvent): boolean {
  return (
    event.key.toLowerCase() === "k" &&
    (event.metaKey || event.ctrlKey) &&
    !event.altKey &&
    !event.shiftKey
  );
}

export function CommandPalette() {
  const [open, setOpen] = useState(false);
  // Once opened it stays mounted, so closing animates out and a second open is instant.
  const [loaded, setLoaded] = useState(false);
  const apple = useSyncExternalStore(subscribeNever, readApple, () => null);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (!isPaletteShortcut(event)) return;
      event.preventDefault();
      setLoaded(true);
      setOpen((current) => !current);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  function show(): void {
    setLoaded(true);
    setOpen(true);
  }

  return (
    <>
      <Button
        variant="outline"
        className="hidden w-56 justify-start text-muted-foreground md:inline-flex lg:w-64"
        aria-keyshortcuts="Meta+K Control+K"
        onPointerEnter={preload}
        onFocus={preload}
        onClick={show}
      >
        <HugeiconsIcon icon={SearchIcon} strokeWidth={2} data-icon="inline-start" />
        <span className="flex-1 truncate text-left">Search…</span>
        {apple === null ? null : (
          <KbdGroup>
            <Kbd>{apple ? "⌘" : "Ctrl"}</Kbd>
            <Kbd>K</Kbd>
          </KbdGroup>
        )}
      </Button>
      <Button
        variant="ghost"
        size="icon-touch"
        className="shrink-0 md:hidden"
        aria-label="Search"
        onClick={show}
      >
        <HugeiconsIcon icon={SearchIcon} strokeWidth={2} />
      </Button>
      {loaded ? <CommandPaletteBody open={open} onOpenChange={setOpen} /> : null}
    </>
  );
}
