/**
 * SOT: guest-nav, bottom-nav, thumb-reach, basket-count-badge
 * WHAT   The bottom bar a guest moves around with, and the count of what is in their basket.
 * WHY    Bottom rather than top because the person using it is standing at a table holding a
 *        phone in one hand. Items appear only when the code they scanned actually allows them:
 *        a menu-only code shows no basket, and a code with no table shows no request button.
 *        With only the menu left there is nowhere to go, so there is no bar at all.
 * HOW    Line icons, a 56px target per tab, and the active tab marked three ways - colour,
 *        a filled pill behind the icon, and `aria-current` - so it survives greyscale and a
 *        screen reader alike. The basket badge reads the same counts the basket page does,
 *        shared or local, and only after storage has rehydrated.
 * HOW    The bar carries the home-indicator inset: the bottom of an iPhone belongs to the
 *        system, and a tab under it is a tab nobody can press.
 * HOW    Labels are in the diner's language, at a line height that leaves room for the vowel
 *        signs Devanagari, Malayalam and Tamil stack above and below the letter.
 * WHERE  apps/web/src/app/t/layout.tsx, apps/web/src/features/table/table-cart-provider.tsx
 */
"use client";

import { Badge } from "@foodos/ui/badge";
import { cn } from "@foodos/ui/lib/utils";
import {
  ConciergeBellIcon,
  MenuRestaurantIcon,
  ShoppingBasket01Icon,
  Timer02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { route } from "@/components/nav-links";
import { useCopy } from "@/features/table/i18n/locale-provider";
import { basketCount, useBasketEntries } from "@/features/table/table-cart-provider";

type Entry = { href: string; label: string; icon: IconSvgElement; count?: number };

export function GuestNav({
  orderingEnabled,
  requestsEnabled,
}: {
  orderingEnabled: boolean;
  requestsEnabled: boolean;
}) {
  const pathname = usePathname();
  const { t } = useCopy();
  const count = basketCount(useBasketEntries());

  const entries: Entry[] = [
    { href: "/t", label: t("nav.menu"), icon: MenuRestaurantIcon },
    ...(orderingEnabled
      ? [
          { href: "/t/cart", label: t("nav.basket"), icon: ShoppingBasket01Icon, count },
          { href: "/t/orders", label: t("nav.orders"), icon: Timer02Icon },
        ]
      : []),
    ...(requestsEnabled
      ? [{ href: "/t/requests", label: t("nav.ask"), icon: ConciergeBellIcon }]
      : []),
  ];

  if (entries.length < 2) return null;

  return (
    <nav
      aria-label={t("nav.label")}
      className="fixed inset-x-0 bottom-0 z-30 border-border border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md"
    >
      <ul className="mx-auto flex w-full max-w-2xl">
        {entries.map((entry) => {
          const active = pathname === entry.href;
          const counted = entry.count !== undefined && entry.count > 0;
          return (
            <li key={entry.href} className="flex-1">
              <Link
                href={route(entry.href)}
                aria-current={active ? "page" : undefined}
                aria-label={
                  counted && entry.count !== undefined
                    ? t("nav.withCount", { label: entry.label, count: entry.count })
                    : entry.label
                }
                className={cn(
                  "group flex h-14 flex-col items-center justify-center gap-1 font-medium text-2xs outline-none transition-colors focus-visible:bg-muted",
                  active ? "text-primary" : "text-muted-foreground active:text-foreground",
                )}
              >
                <span
                  className={cn(
                    "relative flex h-7 w-12 items-center justify-center rounded-full transition-colors",
                    active ? "bg-primary/10" : "group-hover:bg-muted",
                  )}
                >
                  <HugeiconsIcon
                    icon={entry.icon}
                    strokeWidth={active ? 2.25 : 1.75}
                    className="size-5"
                    aria-hidden="true"
                  />
                  {counted ? (
                    <Badge className="absolute -top-1 right-0.5 h-4 min-w-4 px-1 tabular-nums">
                      {entry.count}
                    </Badge>
                  ) : null}
                </span>
                <span className="max-w-full truncate px-1 leading-normal">{entry.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
