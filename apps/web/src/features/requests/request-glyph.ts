/**
 * SOT: request-glyph, request-icon-map
 * WHAT   The one picture for each request-type icon name the contract allows ("bell", "wifi",
 *        "baby"...), used by both the staff builder and the guest's request list.
 * WHY    Staff choose an icon while building a request type and expect diners to see that
 *        same picture. Two maps had drifted - a bell for guests, a notification glyph in the
 *        builder - so the preview lied. One map, total over REQUEST_ICONS: a name added to
 *        the contract fails to compile here until it has a picture.
 * WHERE  apps/web/src/features/manage/request-types-manager.tsx,
 *        apps/web/src/features/table/request-cards.tsx, packages/contracts (REQUEST_ICONS)
 */
import type { REQUEST_ICONS } from "@foodos/contracts";
import {
  BabyIcon,
  BatteryChargingIcon,
  BellIcon,
  CreditCardIcon,
  DropletIcon,
  HandIcon,
  PlugZapIcon,
  SparklesIcon,
  ThermometerIcon,
  UtensilsIcon,
  VolumeHighIcon,
  Wifi01Icon,
} from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";

export type RequestIconName = (typeof REQUEST_ICONS)[number];

export const REQUEST_GLYPH = {
  bell: BellIcon,
  "battery-charging": BatteryChargingIcon,
  "volume-2": VolumeHighIcon,
  droplet: DropletIcon,
  sparkles: SparklesIcon,
  "credit-card": CreditCardIcon,
  utensils: UtensilsIcon,
  wifi: Wifi01Icon,
  "plug-zap": PlugZapIcon,
  hand: HandIcon,
  thermometer: ThermometerIcon,
  baby: BabyIcon,
} as const satisfies Record<RequestIconName, IconSvgElement>;
