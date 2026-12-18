/**
 * SOT: guest-chrome, language-switcher, guest-place-line, guest-theme-toggle, loading-label
 * WHAT   The small client pieces of the guest header and loading frames that speak: the
 *        language menu, the theme switch's spoken labels, the "Seat J12 · 2 seats" line and
 *        the screen-reader "Loading".
 * WHY    The header is rendered by a server component, which cannot read the diner's
 *        language from the browser. Making just these leaves client components - rather than
 *        the shell - keeps the shell static and lets a language change re-word the header on
 *        the spot.
 * HOW    The language menu lists the four languages each in its own script and `lang`, so a
 *        diner who cannot read the current one still finds theirs and a screen reader says
 *        each name in the right voice. 44px trigger and rows. Picking one closes the menu and
 *        re-renders every guest screen through `chooseLocale`.
 * WHERE  apps/web/src/app/t/layout.tsx, apps/web/src/features/qr/hosted-card.tsx,
 *        apps/web/src/features/table/i18n/locale-provider.tsx
 */
"use client";

import type { PlaceKind } from "@foodos/contracts";
import { Button } from "@foodos/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@foodos/ui/dropdown-menu";
import { LanguageSkillIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";

import { chooseLocale, useCopy, useShellCopy } from "@/features/table/i18n/locale-provider";
import { isLocale, LOCALE_NAMES, LOCALES } from "@/features/table/i18n/locales";
import { type Theme, ThemeToggle } from "@/features/table/theme";

export function LanguageMenu({ className }: { className?: string }) {
  const { locale, t } = useCopy();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-touch"
            aria-label={t("language.current", { name: LOCALE_NAMES[locale] })}
            {...(className === undefined ? {} : { className })}
          />
        }
      >
        <HugeiconsIcon icon={LanguageSkillIcon} strokeWidth={2} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-44">
        <DropdownMenuRadioGroup
          value={locale}
          onValueChange={(value) => {
            if (isLocale(value)) chooseLocale(value);
          }}
        >
          {LOCALES.map((option) => (
            <DropdownMenuRadioItem
              key={option}
              value={option}
              lang={option}
              closeOnSelect
              className="min-h-11 text-base leading-normal"
            >
              {LOCALE_NAMES[option]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The light / dim / dark switch, named in the diner's language. */
export function GuestThemeToggle({
  className,
  venueDefault,
}: {
  className?: string;
  venueDefault?: Theme;
}) {
  const { t } = useCopy();
  return (
    <ThemeToggle
      {...(className === undefined ? {} : { className })}
      {...(venueDefault === undefined ? {} : { venueDefault })}
      labels={{
        group: t("theme.group"),
        light: t("theme.light"),
        dim: t("theme.dim"),
        dark: t("theme.dark"),
      }}
    />
  );
}

/**
 * Where the diner is sitting, so they can tell they scanned the right code: "Table 4 · 4
 * seats · Window", or "Seat J12" in a cinema, or the branch when the code names no place. The
 * place's own parameters (Window, Rooftop) are the restaurant's words and stay as typed.
 * `leading-normal` because the line truncates, and a truncated line clips any vowel sign that
 * reaches past a tight line box.
 */
export function PlaceLine({
  placeKind,
  placeLabel,
  placeCapacity,
  parameters,
  branchName,
}: {
  placeKind: PlaceKind | null;
  placeLabel: string | null;
  placeCapacity: number | null;
  parameters: readonly string[];
  branchName: string | null;
}) {
  const { t } = useCopy();
  const atSeat = placeKind === "seat";
  const parts = [
    placeLabel === null
      ? null
      : atSeat
        ? t("place.seat", { label: placeLabel })
        : t("place.table", { label: placeLabel }),
    placeCapacity === null || atSeat ? null : t("place.capacity", { count: placeCapacity }),
    ...parameters,
  ].filter((part): part is string => part !== null);

  return (
    <p className="truncate text-muted-foreground text-xs leading-normal">
      {parts.length === 0 ? (branchName ?? "") : parts.join(" · ")}
    </p>
  );
}

/** "Loading", for a screen reader, in the phone's language - even before the provider mounts. */
export function LoadingLabel() {
  const { t } = useShellCopy();
  return <span className="sr-only">{t("common.loading")}</span>;
}
