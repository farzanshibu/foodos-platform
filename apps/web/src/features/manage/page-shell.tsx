/**
 * SOT: manage-page-shell, page-header, page-actions, manage-empty
 * WHAT   The heading every management page shares: what this is, the one action that
 *        belongs beside it, the secondary actions, the filter row under it - and what a list
 *        says when it is empty.
 * WHY    Composed with slots rather than a prop per variant, so a page that needs a filter
 *        row and a page that needs a create button use the same component instead of two.
 * WHY    Secondary actions are data, not nodes: on a laptop they render as quiet buttons
 *        beside the primary one, on a phone they fold into one "More" menu so the header
 *        never wraps into three rows of buttons above the list somebody came to use. The
 *        switch is CSS, not a hook, so the server and the first client render agree.
 * WHY    The bottom padding clears the phone's bottom bar.
 * HOW    Stays a server-compatible component (no hooks, no "use client"): server pages
 *        such as the audit log render it directly. Only a client caller can pass
 *        `secondary`, because its callbacks are functions.
 * WHERE  apps/web/src/features/manage/*, packages/ui/src/components/ui/empty.tsx
 */
import { Button } from "@foodos/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@foodos/ui/dropdown-menu";
import {
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  Empty as EmptyRoot,
  EmptyTitle,
} from "@foodos/ui/empty";
import {
  Add01Icon,
  BarcodeScanIcon,
  Building03Icon,
  ChefHatIcon,
  CouponPercentIcon,
  DoorIcon,
  Folder01Icon,
  GiftIcon,
  HelpCircleIcon,
  Invoice01Icon,
  Location01Icon,
  MoreHorizontalIcon,
  Notification01Icon,
  PrinterIcon,
  QrCodeIcon,
  Restaurant01Icon,
  StarIcon,
  Store01Icon,
  Tag01Icon,
  UserGroupIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";

/** A header action that is not the primary one. Folds into the "More" menu on a phone. */
export type PageAction = {
  readonly label: string;
  readonly icon?: IconSvgElement;
  readonly onSelect: () => void;
  readonly disabled?: boolean;
};

export function PageShell({
  title,
  description,
  action,
  secondary = [],
  toolbar,
  children,
}: {
  title: string;
  description?: string;
  /** The primary action, or the scope picker (branch, menu) the whole page depends on. */
  action?: React.ReactNode;
  secondary?: readonly PageAction[];
  /** Search and filters for the list below, on their own row under the heading. */
  toolbar?: React.ReactNode;
  children: React.ReactNode;
}) {
  const hasActions = action !== undefined || secondary.length > 0;
  return (
    <div className="flex flex-col gap-6 pb-24 md:pb-0">
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
          <h1 className="font-heading font-semibold text-foreground text-xl tracking-tight">
            {title}
          </h1>
          {description === undefined ? null : (
            <p className="max-w-prose text-muted-foreground text-sm">{description}</p>
          )}
        </div>
        {hasActions ? (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {secondary.map((entry) => (
              <Button
                key={entry.label}
                variant="outline"
                className="hidden sm:inline-flex"
                disabled={entry.disabled === true}
                onClick={entry.onSelect}
              >
                {entry.icon === undefined ? null : (
                  <HugeiconsIcon icon={entry.icon} strokeWidth={2} data-icon="inline-start" />
                )}
                {entry.label}
              </Button>
            ))}
            {secondary.length === 0 ? null : (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button variant="outline" size="icon" className="sm:hidden" aria-label="More" />
                  }
                >
                  <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={2} />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-auto min-w-48">
                  <DropdownMenuGroup>
                    {secondary.map((entry) => (
                      <DropdownMenuItem
                        key={entry.label}
                        disabled={entry.disabled === true}
                        onSelect={() => {
                          entry.onSelect();
                        }}
                      >
                        {entry.icon === undefined ? null : (
                          <HugeiconsIcon icon={entry.icon} strokeWidth={2} />
                        )}
                        {entry.label}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {action}
          </div>
        ) : null}
      </header>
      {toolbar === undefined ? null : (
        <div className="flex flex-wrap items-center gap-2">{toolbar}</div>
      )}
      {children}
    </div>
  );
}

/**
 * Emoji to the platform's line icons, resolved in one place.
 *
 * Screens used to pass an emoji, and an emoji is a different picture on Android than on
 * iOS, rendered as full-colour illustration at a weight nothing else in the product uses.
 * Mapping here rather than editing every call site means older screens keep naming what
 * they hold and this file decides how the product draws it. New screens pass the icon.
 */
const ICONS: Readonly<Record<string, IconSvgElement>> = {
  "📷": BarcodeScanIcon,
  "🖨️": PrinterIcon,
  "🎁": GiftIcon,
  "🎟️": CouponPercentIcon,
  "🚪": DoorIcon,
  "🔳": QrCodeIcon,
  "➕": Add01Icon,
  "🏢": Building03Icon,
  "🏪": Store01Icon,
  "📖": Restaurant01Icon,
  "👥": UserGroupIcon,
  "📍": Location01Icon,
  "🔔": Notification01Icon,
  "🍳": ChefHatIcon,
  "🗂️": Folder01Icon,
  "⭐": StarIcon,
  "🍽️": Restaurant01Icon,
  "🍱": Restaurant01Icon,
  "🧾": Invoice01Icon,
  "🏷️": Tag01Icon,
};

/**
 * What a list says when it is empty, rather than showing an empty table with headers.
 * `action` is the first thing to do about it - usually the same create the header offers.
 */
export function Empty({
  icon,
  title,
  detail,
  action,
}: {
  icon: string | IconSvgElement;
  title: string;
  detail: string;
  action?: React.ReactNode;
}) {
  // An unmapped glyph gets the neutral one rather than falling back to the emoji: a single
  // colour illustration among line icons is more obviously wrong than a generic mark.
  const glyph = typeof icon === "string" ? (ICONS[icon] ?? HelpCircleIcon) : icon;
  return (
    <EmptyRoot className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <HugeiconsIcon icon={glyph} strokeWidth={2} />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{detail}</EmptyDescription>
      </EmptyHeader>
      {action === undefined ? null : <EmptyContent>{action}</EmptyContent>}
    </EmptyRoot>
  );
}
