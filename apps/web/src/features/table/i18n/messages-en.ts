/**
 * SOT: guest-copy-en, guest-message-keys, guest-catalogue-source
 * WHAT   Every word the guest surface says, in English - the source catalogue the other three
 *        languages are checked against.
 * WHY    One list, so a sentence cannot exist on a screen without existing here, and a
 *        translation cannot go missing without the compiler saying which. Keys are whole
 *        sentences rather than fragments glued together at the call site, because word order
 *        is the first thing that differs between English and Hindi, Malayalam or Tamil.
 * HOW    `{name}` marks a value filled in at the call site; the call is typed from the
 *        placeholders in THIS file, so a missing or misspelt value is a compile error. A
 *        `{ one, other }` entry changes with `{count}`, chosen by `Intl.PluralRules`. Restaurant
 *        data - dish names, descriptions, request types, allergens - is never in here; it is
 *        shown as the restaurant typed it.
 * WHERE  apps/web/src/features/table/i18n/translate.ts, messages-hi.ts, messages-ml.ts,
 *        messages-ta.ts, tests/guest-i18n.test.ts
 */
import type { Entry, PluralForms } from "./locales";

export const en = {
  "common.close": "Close",
  "common.done": "Done",
  "common.clear": "Clear",
  "common.cancel": "Cancel",
  "common.undo": "Undo",
  "common.sending": "Sending…",
  "common.optional": "(optional)",
  "common.loading": "Loading",
  "common.tryAgainSoon": "Please try again in a moment.",
  "common.viewBasket": "View basket",
  "common.browseMenu": "Browse the menu",
  "common.notAvailableNow": "Not available right now",
  "common.contains": "Contains:",
  "common.total": "Total",
  "common.fromPrice": "From {price}",
  "common.add": "Add",
  "common.addWithPrice": "Add · {price}",
  "common.required": "Required",

  "language.current": "Language: {name}",

  "theme.group": "Theme",
  "theme.light": "Light theme",
  "theme.dim": "Dim theme",
  "theme.dark": "Dark theme",

  "place.table": "Table {label}",
  "place.seat": "Seat {label}",
  "place.capacity": { one: "{count} seat", other: "{count} seats" },

  "nav.label": "Table",
  "nav.menu": "Menu",
  "nav.basket": "Basket",
  "nav.orders": "Orders",
  "nav.ask": "Ask",
  "nav.withCount": { one: "{label}, {count} item", other: "{label}, {count} items" },

  "stepper.quantity": "Quantity",
  "stepper.quantityOf": "Quantity of {name}",
  "stepper.remove": "Remove",
  "stepper.fewer": "Fewer",
  "stepper.more": "More",

  "party.regionTable": "People ordering at this table",
  "party.regionSeat": "People ordering at this seat",
  "party.title": "Ordering together",
  "party.you": "{name} (you)",
  "party.polling": "Refreshing every few seconds - this connection will not hold a live link.",
  "party.live": "Live",
  "party.delayed": "Delayed",
  "party.connecting": "Connecting",

  "loyalty.earns": {
    one: "This order earns about {count} point.",
    other: "This order earns about {count} points.",
  },
  "loyalty.toPhoneBelow": "They go to the mobile number below.",
  "loyalty.addPhone": "Add your mobile number below to collect them.",
  "loyalty.toPhoneGiven": "They go to the mobile number you gave with it.",
  "loyalty.noPhone":
    "Points are collected against a mobile number. Add yours at checkout next time.",

  "fav.save": "Save {name}",
  "fav.saved": "{name} saved",
  "fav.savedHint": "Tap Saved above the menu to find it again during this visit.",
  "fav.saveFailed": "Couldn't save {name}",
  "fav.removeFailed": "Couldn't remove {name} from Saved",

  "diet.vegetarian": "Vegetarian",
  "diet.vegan": "Vegan",
  "diet.halal": "Halal",
  "diet.jain": "Jain",
  "diet.glutenFree": "Gluten-free",
  "diet.eggFree": "Egg-free",
  "diet.containsAlcohol": "Contains alcohol",
  "diet.alcoholFree": "Alcohol-free",

  "spice.mild": "Mild",
  "spice.spicy": "Spicy",
  "spice.verySpicy": "Very spicy",

  "filter.suitableFor": "Suitable for",
  "filter.avoidAllergens": "Avoid allergens",
  "filter.clear": "Clear filters",
  "filter.allergenHint": "Dishes that list any of these are hidden.",
  "filter.allergenCaveat":
    "This uses what the restaurant lists for each dish. If an allergy is serious, please tell a member of staff before you order.",

  "menu.combos": "Combos",
  "menu.browsingOnlyTitle": "Browsing only",
  "menu.browsingOnly":
    "Ordering from this code isn't switched on. A member of staff will take your order.",
  "menu.notReadyTitle": "The menu is still being set up",
  "menu.notReady": "Please ask a member of staff - they will take your order.",
  "menu.searchLabel": "Search the menu",
  "menu.searchPlaceholder": "Search dishes",
  "menu.clearSearch": "Clear search",
  "menu.noFilterMatchTitle": "No dishes match these filters",
  "menu.noFilterMatch": "No dish on the menu fits every filter you picked. Try switching one off.",
  "menu.noSearchMatchTitle": "Nothing matches “{query}”",
  "menu.noSearchMatchFiltered": "Try a shorter word, or switch a filter off.",
  "menu.noSearchMatch": "Try a shorter word, or browse the whole menu.",
  "menu.nothingSavedTitle": "Nothing saved yet",
  "menu.nothingSaved":
    "Tap the heart on any dish to keep it here. Saved dishes stay on this phone for this visit.",
  "menu.showWholeMenu": "Show the whole menu",
  "menu.matches": { one: "{count} dish matches", other: "{count} dishes match" },
  "menu.showingSaved":
    "Showing what you saved. Saved dishes stay on this phone for this visit only.",
  "menu.showAll": "Show all",
  "menu.saved": "Saved",
  "menu.savedCount": { one: "Saved, {count} dish", other: "Saved, {count} dishes" },
  "menu.sections": "Menu sections",
  "menu.jumpTo": "Jump to a section",
  "menu.choose": "Choose",
  "menu.chooseCombo": "Choose {name}",
  "menu.addDish": "Add {name}",
  "menu.chooseOptions": "Choose options for {name}",
  "menu.customisable": "Customisable",
  "menu.soldOut": "Sold out",
  "menu.inBasket": "{count} in basket",
  "menu.basketBar": { one: "View basket · {count} item", other: "View basket · {count} items" },
  "menu.added": "{name} added",
  "menu.addedMany": "{count} × {name} added",

  "dish.kcal": "{count} kcal",
  "dish.size": "Size",
  "dish.noteLabel": "Anything to tell the kitchen?",
  "dish.notePlaceholder": "Less spicy, no onion…",
  "dish.prepAbout": "About {time}",

  "modifier.exact": "Choose {count}",
  "modifier.any": "Choose any",
  "modifier.upTo": "Choose up to {max}",
  "modifier.atLeast": "Choose at least {min}",
  "modifier.range": "Choose {min} to {max}",
  "modifier.exactError": "Choose {count} to continue.",
  "modifier.upToError": "Choose up to {max} to continue.",
  "modifier.atLeastError": "Choose at least {min} to continue.",
  "modifier.rangeError": "Choose {min} to {max} to continue.",

  "combo.exact": "Pick {count}",
  "combo.orMore": "Pick {min} or more",
  "combo.range": "Pick {min} to {max}",
  "combo.exactError": "Pick {count} to continue.",
  "combo.orMoreError": "Pick {min} or more to continue.",
  "combo.rangeError": "Pick {min} to {max} to continue.",
  "combo.youSave": "You save {amount}",
  "combo.progress": "{held} of {min}",
  "combo.percentOff": "{percent} off",
  "combo.save": "Save {amount}",
  "combo.percentOnEverything": "{percent} off everything you pick",

  "request.sent": "We are on it.",
  "request.title": "Need something?",
  "request.subtitle": "Tap and somebody will come over.",
  "request.yours": "Your requests",
  "request.noneTitle": "Nothing to request from here just now",
  "request.none": "A member of staff can still help - just catch their eye.",
  "request.askFor": "Ask for",
  "request.tapToSend": "Tap to send",
  "request.send": "Send request",
  "request.waiting": "Waiting",
  "request.waitingDetail": "Waiting for somebody to pick it up",
  "request.onTheWay": "On the way",
  "request.onTheWayDetail": "Somebody is on their way",
  "request.inHand": "In hand",
  "request.inHandDetail": "Being taken care of",
  "request.answeredIn": "answered in {time}",

  "form.needed": "This one is needed.",
  "form.chooseUpTo": "Choose up to {count}.",
  "form.ratingOf": "{label}: {score} out of {scale}",

  "review.food": "Food",
  "review.service": "Service",
  "review.ambience": "Ambience",
  "review.value": "Value",
  "review.poor": "Poor",
  "review.fair": "Fair",
  "review.good": "Good",
  "review.great": "Great",
  "review.excellent": "Excellent",
  "review.sentToast": "Review sent. Thank you!",
  "review.thanksTitle": "Thank you",
  "review.thanks": "{restaurant} will see this. It genuinely helps.",
  "review.title": "How was it?",
  "review.subtitle": "Takes about twenty seconds.",
  "review.bodyLabel": "Anything else?",
  "review.bodyPlaceholder": "What stood out - good or bad",
  "review.nameLabel": "Your name",
  "review.send": "Send review",
  "review.rateFood": "Rate the food to send",
  "review.rateService": "Rate the service to send",
  "review.rateAmbience": "Rate the ambience to send",
  "review.rateValue": "Rate the value to send",

  "status.placed": "Placed",
  "status.accepted": "Accepted",
  "status.cooking": "Being cooked",
  "status.ready": "Ready",
  "status.atTable": "At your table",
  "status.atSeat": "At your seat",
  "status.done": "Done",
  "status.refunded": "Refunded",
  "status.paymentFailed": "Payment failed",
  "status.cancelled": "Cancelled",

  "orders.failed": "This order did not go through. Please ask our staff.",
  "orders.refunded": "This order was refunded.",
  "orders.noneTable": "No orders from this table yet",
  "orders.noneSeat": "No orders from this seat yet",
  "orders.none": "Once you place one, you can follow it here as it is made.",
  "orders.title": "Your orders",
  "orders.checked": "Checked {time}",
  "orders.placedTitle": "Order #{number} is in",
  "orders.placedLive": "This page keeps itself up to date. No need to refresh.",
  "orders.number": "Order #{number}",
  "orders.placedAt": {
    one: "Placed {time} · {count} item",
    other: "Placed {time} · {count} items",
  },
  "orders.interval": "Interval",
  "orders.intervalHeld": "The kitchen holds this order and brings it to your seat at the interval.",
  "orders.progress": "Order progress",
  "orders.payAtSeat": "No need to pay now - the bill is settled at your seat.",
  "orders.payAtTable": "No need to pay now - the bill is settled at your table when you are done.",
  "orders.tipIncluded": "Includes a tip of {amount}.",
  "orders.again": "Order again",
  "orders.againLoadFailed": "Couldn't load the menu",
  "orders.againLoadFailedHint": "Please try Order again in a moment.",
  "orders.againUnavailable": "Not available right now: {names}.",
  "orders.againChanged":
    "Their sizes or choices have changed, so pick these again from the menu: {names}.",
  "orders.againNothing": "Nothing from order #{number} could be added",
  "orders.againAll": "Order #{number} is back in your basket",
  "orders.againSome": "Added {added} of {total} from order #{number}",

  "basket.title": "Your basket",
  "basket.count": { one: "{count} item", other: "{count} items" },
  "basket.removed": "{name} removed",
  "basket.emptyTitle": "Your basket is empty",
  "basket.empty": "Tap Add on anything on the menu and it will show up here.",
  "basket.note": "Note",

  "checkout.waitingSeat": "Waiting for a seat…",
  "checkout.waitingTable": "Waiting for a table…",
  "checkout.withTotal": "{action} · {price}",
  "checkout.send": "Send order",
  "checkout.place": "Place order",
  "checkout.toSeatInterval": "Deliver to seat {label} at the interval",
  "checkout.toSeat": "Deliver to seat {label}",
  "checkout.forTable": "Order for table {label}",

  "seating.sentTitle": "Sent to the counter",
  "seating.sent": "We'll find you somewhere to sit. This page updates on its own.",
  "seating.atSeat": "You're at seat {label}",
  "seating.atTable": "You're at table {label}",
  "seating.confirm": "Confirm below and it goes straight to the kitchen.",

  "totals.subtotal": "Subtotal",
  "totals.discount": "Discount",
  "totals.tax": "Tax",
  "totals.serviceCharge": "Service charge",
  "totals.packaging": "Packaging",
  "totals.tip": "Tip",

  "offer.code": "Offer code",
  "offer.apply": "Apply",
  "offer.remove": "Remove code",

  "tip.legend": "Add a tip?",
  "tip.group": "Tip",
  "tip.none": "No tip",
  "tip.hint": "Optional. It is added to this order's total.",

  "when.legend": "When?",
  "when.group": "When to bring your order",
  "when.now": "Now",
  "when.interval": "At the interval",
  "when.intervalHint": "The kitchen holds your order and brings it to your seat at the interval.",
  "when.nowHint": "We bring it to your seat as soon as it is ready.",

  "guest.title": "Who is this for?",
  "guest.subtitle": "Optional - it helps staff find you.",
  "guest.name": "Name",
  "guest.phone": "Mobile number",
  "guest.phoneHint": "Only for this order.",
  "guest.phoneHintLoyalty": "Only for this order, and it is where your loyalty points go.",

  "scan.inactiveTitle": "This code isn't active",
  "scan.inactive":
    "It may have been replaced. Please ask a member of staff and they will sort you out.",
  "scan.newerCode": "Found a newer code on the table? Point your camera at it to start again.",
  "scan.cardTitle": "This card isn't available",
  "scan.card":
    "It may have been renamed, replaced or removed. Open the card designer to find the one you want.",
  "scan.openDesigner": "Open the card designer",
  "scan.staffTitle": "You're signed in as staff",
  "scan.staff":
    "The customer view opens for guests, not staff accounts. Open this link in a private window or on a phone, or sign out first.",
  "scan.backToDashboard": "Back to the dashboard",

  "card.noArtwork": "No artwork yet",
  "card.artworkAlt": "Printable code for {name}",
  "card.tableLabel": "Table label",
  "card.template": "Template",
  "card.printsAt": "Prints at",
  "card.codeSize": "Code size",
  "card.opens": "Opens",
  "card.opensMenu": "The menu",
  "card.opensRequest": "A request",
  "card.printDetails": "Print details",
  "card.printable": "Printable card",
  "card.pending":
    "Rendering runs in the background, and editing a design clears whatever was rendered from the old one - so a card that has just been changed waits here too. Once it has been rendered, reload this page to collect it.",
  "card.size": "{width} × {height} mm",
  "card.mm": "{size} mm",
  "card.tableTent": "Table tent",
  "card.sticker": "Sticker",
  "card.poster": "Poster (A4)",
  "card.counterCard": "Counter card",
  "card.renderStarted": "Rendering started",
  "card.renderStartedHint": "It runs in the background. Reload in a moment to collect it.",
  "card.reload": "Reload",
  "card.print": "Print",
  "card.renderAgain": "Render again",
  "card.render": "Render artwork",
} as const satisfies Readonly<Record<string, Entry>>;

export type English = typeof en;
export type MessageKey = keyof English;

/**
 * What a translation must hold: every key, and the same KIND of entry as English - a plain
 * sentence where English has one, both plural forms where English counts. A missing key, an
 * extra one or a sentence where a plural belongs is a compile error at the catalogue.
 */
export type Translation = {
  readonly [K in MessageKey]: English[K] extends string ? string : PluralForms;
};
