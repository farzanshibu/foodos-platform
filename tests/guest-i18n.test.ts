/**
 * SOT: guest-i18n-assertions, guest-catalogue-assertions
 * WHAT   Plain assertions for the guest surface's four catalogues - English, Hindi, Malayalam
 *        and Tamil - and the rules that choose and format a language. Run with
 *        `tsx tests/guest-i18n.test.ts` - no runner, no config, no new dependency.
 * WHY    The compiler already refuses a missing key and a renamed placeholder. These pin the
 *        rest: no empty sentence shipped as a "translation", a plural entry that covers
 *        every plural category the language actually has (Hindi counts 0 as "one"), values
 *        that really land in the sentence, and the browser-language rule the boot script,
 *        the server and the provider all share.
 * WHERE  apps/web/src/features/table/i18n
 */
import assert from "node:assert/strict";

import {
  acceptedLanguages,
  INTL_TAGS,
  LOCALES,
  pickLocale,
} from "../apps/web/src/features/table/i18n/locales";
import { en, type MessageKey } from "../apps/web/src/features/table/i18n/messages-en";
import {
  CATALOGUES,
  copyFor,
  pick,
  placeholdersOf,
  translate,
} from "../apps/web/src/features/table/i18n/translate";

type Check = { name: string; run: () => void };

/** Typed from the source catalogue rather than `Object.keys`, so no cast is needed. */
const KEYS = Object.keys(en).filter((key): key is MessageKey => key in en);

const COUNTS = [0, 1, 2, 5, 21, 100] as const;

const checks: Check[] = [
  {
    name: "every catalogue has exactly the English keys",
    run: () => {
      for (const locale of LOCALES) {
        const keys = Object.keys(CATALOGUES[locale]).sort();
        assert.deepEqual(keys, [...KEYS].sort(), `${locale} keys differ from English`);
      }
    },
  },
  {
    name: "no catalogue has an empty or blank sentence",
    run: () => {
      for (const locale of LOCALES) {
        for (const key of KEYS) {
          const entry = CATALOGUES[locale][key];
          const texts = typeof entry === "string" ? [entry] : [entry.one, entry.other];
          for (const text of texts) {
            assert.notEqual(text.trim(), "", `${locale} ${key} is empty`);
          }
        }
      }
    },
  },
  {
    name: "each translation is the same kind of entry as English (sentence or plural)",
    run: () => {
      for (const locale of LOCALES) {
        for (const key of KEYS) {
          assert.equal(
            typeof CATALOGUES[locale][key],
            typeof en[key],
            `${locale} ${key} is not the same kind as English`,
          );
        }
      }
    },
  },
  {
    name: "interpolation placeholders match the English source, key by key",
    run: () => {
      for (const locale of LOCALES) {
        for (const key of KEYS) {
          assert.deepEqual(
            placeholdersOf(CATALOGUES[locale][key]),
            placeholdersOf(en[key]),
            `${locale} ${key} names different placeholders`,
          );
        }
      }
    },
  },
  {
    name: "both forms of a plural entry say {count}, so Hindi's 'one' for 0 never lies",
    run: () => {
      for (const locale of LOCALES) {
        for (const key of KEYS) {
          const entry = CATALOGUES[locale][key];
          if (typeof entry === "string") continue;
          assert.ok(entry.one.includes("{count}"), `${locale} ${key}.one has no {count}`);
          assert.ok(entry.other.includes("{count}"), `${locale} ${key}.other has no {count}`);
        }
      }
    },
  },
  {
    name: "every plural category each language uses has a form",
    run: () => {
      for (const locale of LOCALES) {
        const categories = new Intl.PluralRules(INTL_TAGS[locale]).resolvedOptions()
          .pluralCategories;
        for (const key of KEYS) {
          const entry = CATALOGUES[locale][key];
          if (typeof entry === "string") continue;
          const forms: Partial<Record<Intl.LDMLPluralRule, string>> = entry;
          for (const category of categories) {
            assert.ok(forms[category] !== undefined, `${locale} ${key} lacks "${category}"`);
          }
        }
      }
    },
  },
  {
    name: "plural forms resolve for each locale and fill in the count",
    run: () => {
      for (const locale of LOCALES) {
        for (const count of COUNTS) {
          const sentence = translate(locale, "basket.count", { count });
          assert.ok(sentence.includes(String(count)), `${locale} ${String(count)}: ${sentence}`);
          assert.ok(!sentence.includes("{"), `${locale} left a placeholder: ${sentence}`);
        }
      }
      assert.equal(translate("en", "basket.count", { count: 1 }), "1 item");
      assert.equal(translate("en", "basket.count", { count: 0 }), "0 items");
      assert.equal(translate("en", "basket.count", { count: 3 }), "3 items");
      // Hindi's "one" covers 0 and 1; Malayalam and Tamil's covers 1 only.
      assert.equal(pick("hi", en["basket.count"], 0), en["basket.count"].one);
      assert.equal(pick("ml", en["basket.count"], 0), en["basket.count"].other);
      assert.equal(
        translate("ml", "loyalty.earns", { count: 1 }),
        "ഈ ഓർഡറിന് ഏകദേശം 1 പോയിന്റ് ലഭിക്കും.",
      );
      assert.equal(
        translate("ta", "loyalty.earns", { count: 4 }),
        "இந்த ஆர்டருக்கு சுமார் 4 புள்ளிகள் கிடைக்கும்.",
      );
    },
  },
  {
    name: "values land where the placeholders are, and seat codes stay as given",
    run: () => {
      assert.equal(translate("en", "checkout.toSeat", { label: "J12" }), "Deliver to seat J12");
      assert.equal(translate("hi", "place.seat", { label: "J12" }), "सीट J12");
      assert.equal(
        translate("ta", "checkout.toSeatInterval", { label: "J12" }),
        "இடைவேளையில் இருக்கை J12-க்குக் கொண்டுவரவும்",
      );
      assert.equal(translate("ml", "common.close"), "അടയ്ക്കുക");
    },
  },
  {
    name: "money keeps the rupee sign and Latin digits in every language",
    run: () => {
      for (const locale of LOCALES) {
        const price = copyFor(locale).money(26_350);
        assert.ok(price.includes("₹"), `${locale}: ${price}`);
        assert.ok(/263\.50/.test(price), `${locale}: ${price}`);
        assert.ok(/^[\s ₹0-9.,]+$/.test(price), `${locale} used other digits: ${price}`);
      }
      assert.equal(copyFor("en").money(29_900), "₹299");
    },
  },
  {
    name: "times, durations and lists are formatted for the language",
    run: () => {
      const at = new Date(2026, 11, 18, 19, 5);
      for (const locale of LOCALES) {
        const copy = copyFor(locale);
        assert.ok(copy.time(at).includes("7:05"), `${locale}: ${copy.time(at)}`);
        assert.ok(copy.minutes(20).includes("20"), `${locale}: ${copy.minutes(20)}`);
        assert.ok(copy.duration(3_900).includes("5"), `${locale}: ${copy.duration(3_900)}`);
        assert.ok(copy.list(["Asha", "Priya"]).includes("Priya"), locale);
      }
      assert.equal(copyFor("en").minutes(20), "20 min");
      assert.equal(copyFor("en").list(["Asha", "Priya", "Arjun"]), "Asha, Priya and Arjun");
      assert.equal(copyFor("en").percent(12.5), "12.5%");
    },
  },
  {
    name: "the browser's first language we speak wins, else English",
    run: () => {
      assert.equal(pickLocale(["ml-IN", "en-US"]), "ml");
      assert.equal(pickLocale(["en-GB", "ta-IN"]), "en");
      assert.equal(pickLocale(["fr-FR", "TA"]), "ta");
      assert.equal(pickLocale(["fr-FR", "de"]), "en");
      assert.equal(pickLocale([]), "en");
    },
  },
  {
    name: "Accept-Language is read in q order, ignoring q=0 and the wildcard",
    run: () => {
      assert.deepEqual(acceptedLanguages("en;q=0.5, hi-IN, ml;q=0.8"), ["hi-IN", "ml", "en"]);
      assert.deepEqual(acceptedLanguages("ta;q=0, *;q=0.1"), []);
      assert.deepEqual(acceptedLanguages(null), []);
      assert.equal(pickLocale(acceptedLanguages("de-DE, ta;q=0.9, en;q=0.8")), "ta");
    },
  },
];

let failures = 0;
for (const check of checks) {
  try {
    check.run();
    console.log(`PASS  ${check.name}`);
  } catch (error) {
    failures += 1;
    console.log(`FAIL  ${check.name}`);
    console.log(`      ${error instanceof Error ? error.message : String(error)}`);
  }
}

console.log(`\n${checks.length - failures}/${checks.length} passed`);
if (failures > 0) process.exit(1);
