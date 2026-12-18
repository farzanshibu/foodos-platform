/**
 * SOT: station-controls, arrival-bell, display-menu, station-exit
 * WHAT   The three controls every staff screen carries beside its branch picker: the bell, the
 *        display options, and station mode - plus, while station mode is on, an Exit button
 *        that floats above everything.
 * WHY    The same three, in the same order, on the pass, the requests inbox and the till, so a
 *        member of staff who has set up one station can set up any of them. They are 44px
 *        targets because they are pressed on a tablet with a hand that just put a plate down.
 * WHY    The Exit button floats because station mode hides every way out the shell normally
 *        offers, and the page header scrolls away. It sits bottom-right, clear of the header's
 *        controls, and the content gets bottom padding in globals.css so it never covers the
 *        last card's button.
 * HOW    The screen owns its `useArrivalAlert` (it knows what "new" means); this owns station
 *        mode and display options, which mean the same thing everywhere. The live region that
 *        speaks arrivals lives here so every screen gets one.
 * WHERE  apps/web/src/features/station/use-*.ts, apps/web/src/features/manage/*
 */
"use client";

import { Button } from "@foodos/ui/button";
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel } from "@foodos/ui/field";
import { Kbd } from "@foodos/ui/kbd";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@foodos/ui/popover";
import { Switch } from "@foodos/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@foodos/ui/tooltip";
import {
  MaximizeScreenIcon,
  MinimizeScreenIcon,
  Notification01Icon,
  NotificationOff01Icon,
  TextFontIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useId } from "react";

import type { ArrivalAlert } from "./use-arrival-alert";
import { type DisplayOptions, useDisplayOptions } from "./use-display-options";
import { useStationMode } from "./use-station-mode";

export function StationControls({ alert }: { alert: ArrivalAlert }) {
  const station = useStationMode(alert.screen);
  const display = useDisplayOptions();
  const stationHint = station.canFullscreen
    ? "Full screen, menus hidden, display kept awake"
    : "Menus hidden, display kept awake";

  return (
    <>
      <ArrivalBell alert={alert} />
      <DisplayMenu display={display} />
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant={station.active ? "default" : "outline"}
              size="touch"
              aria-pressed={station.active}
              onClick={station.active ? station.exit : station.enter}
            />
          }
        >
          <HugeiconsIcon
            icon={station.active ? MinimizeScreenIcon : MaximizeScreenIcon}
            strokeWidth={2}
            data-icon="inline-start"
          />
          <span className="sr-only lg:not-sr-only">Station mode</span>
        </TooltipTrigger>
        <TooltipContent>{station.active ? "Leave station mode" : stationHint}</TooltipContent>
      </Tooltip>
      {station.active ? <ExitStation onExit={station.exit} /> : null}
      <p role="status" className="sr-only">
        {alert.announcement}
      </p>
    </>
  );
}

function ArrivalBell({ alert }: { alert: ArrivalAlert }) {
  const what = alert.label.toLowerCase();
  const hint = !alert.chime
    ? `Chime off. Turn on to hear ${what}.`
    : alert.needsTap
      ? "Chime on - tap the screen once so the browser lets it play."
      : `Chime on for ${what}.`;

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant={alert.chime ? "secondary" : "outline"}
            size="icon-touch"
            className="relative"
            aria-pressed={alert.chime}
            aria-label={`Chime for ${what}`}
            onClick={() => {
              // While it waits for a tap, the tap on the bell is that tap - not "turn it off".
              alert.setChime(alert.needsTap ? true : !alert.chime);
            }}
          />
        }
      >
        <HugeiconsIcon
          icon={alert.chime ? Notification01Icon : NotificationOff01Icon}
          strokeWidth={2}
        />
        {alert.needsTap ? (
          <span
            aria-hidden="true"
            className="absolute top-2 right-2 size-2 rounded-full bg-warning"
          />
        ) : null}
      </TooltipTrigger>
      <TooltipContent>{hint}</TooltipContent>
    </Tooltip>
  );
}

function DisplayMenu({ display }: { display: DisplayOptions }) {
  const id = useId();
  return (
    <Popover>
      <PopoverTrigger render={<Button variant="outline" size="touch" />}>
        <HugeiconsIcon icon={TextFontIcon} strokeWidth={2} data-icon="inline-start" />
        <span className="sr-only lg:not-sr-only">Display</span>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80">
        <PopoverHeader>
          <PopoverTitle>Display</PopoverTitle>
          <PopoverDescription>
            For the kitchen, requests and orders screens on this device.
          </PopoverDescription>
        </PopoverHeader>
        <FieldGroup className="gap-4">
          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor={`${id}-text`}>Large text</FieldLabel>
              <FieldDescription>Readable from across the pass.</FieldDescription>
            </FieldContent>
            <Switch
              id={`${id}-text`}
              checked={display.largeText}
              onCheckedChange={display.setLargeText}
            />
          </Field>
          <Field orientation="horizontal">
            <FieldContent>
              <FieldLabel htmlFor={`${id}-contrast`}>High contrast</FieldLabel>
              <FieldDescription>Stronger edges and darker secondary text.</FieldDescription>
            </FieldContent>
            <Switch
              id={`${id}-contrast`}
              checked={display.highContrast}
              onCheckedChange={display.setHighContrast}
            />
          </Field>
        </FieldGroup>
      </PopoverContent>
    </Popover>
  );
}

function ExitStation({ onExit }: { onExit: () => void }) {
  return (
    <div className="fixed right-[max(1rem,env(safe-area-inset-right))] bottom-[max(1rem,env(safe-area-inset-bottom))] z-50">
      <Button
        size="touch"
        variant="secondary"
        className="shadow-lg ring-1 ring-border"
        onClick={onExit}
      >
        <HugeiconsIcon icon={MinimizeScreenIcon} strokeWidth={2} data-icon="inline-start" />
        Exit station mode
        <Kbd className="hidden md:inline-flex">Esc</Kbd>
      </Button>
    </div>
  );
}
