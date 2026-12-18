/**
 * SOT: phone-normalisation-assertions
 * WHAT   Plain assertions for `normalizePhone`. Run with `tsx tests/phone.test.ts` - no NATS,
 *        no database.
 * WHY    The normalised phone is the key a diner's visits and loyalty points hang off. Two
 *        spellings of one number that normalise differently are one diner split in two; two
 *        numbers that normalise the same are two strangers sharing a balance. Both failures are
 *        silent, so each shape the function claims to handle is pinned here.
 * WHERE  packages/contracts/src/phone.ts
 */
import assert from "node:assert/strict";

import { DEFAULT_DIALLING_CODE, normalizePhone } from "../packages/contracts/src/index";

type Check = { name: string; run: () => void };

const ONE_DINER = [
  "+919876543210",
  "919876543210",
  "09876543210",
  "9876543210",
  "0091 98765 43210",
  " +91-98765-43210 ",
];

const checks: Check[] = [
  {
    name: "every spelling of one Indian mobile is one diner",
    run: () => {
      for (const spelling of ONE_DINER) {
        assert.equal(normalizePhone(spelling), `+${DEFAULT_DIALLING_CODE}9876543210`, spelling);
      }
    },
  },
  {
    name: "a number that states its country keeps it",
    run: () => {
      assert.equal(normalizePhone("+447700900123"), "+447700900123");
      assert.equal(normalizePhone("00447700900123"), "+447700900123");
    },
  },
  {
    name: "a bare number of no known national shape is kept as digits, not given a country",
    run: () => {
      assert.equal(normalizePhone("4842345"), "4842345");
      assert.equal(normalizePhone("123456789012345"), "123456789012345");
    },
  },
  {
    name: "a ten-digit number that happens to start with the dialling code is national",
    run: () => {
      assert.equal(normalizePhone("9123456789"), `+${DEFAULT_DIALLING_CODE}9123456789`);
    },
  },
  {
    name: "normalising is idempotent",
    run: () => {
      for (const raw of [...ONE_DINER, "+447700900123", "4842345", "00447700900123"]) {
        const once = normalizePhone(raw);
        assert.equal(normalizePhone(once), once, raw);
      }
    },
  },
  {
    name: "nothing typed stays nothing",
    run: () => {
      assert.equal(normalizePhone(""), "");
      assert.equal(normalizePhone("  -  "), "");
    },
  },
];

let failed = 0;
for (const check of checks) {
  try {
    check.run();
    console.log(`PASS  ${check.name}`);
  } catch (error) {
    failed += 1;
    console.error(`FAIL  ${check.name}`);
    console.error(error instanceof Error ? error.message : error);
  }
}
console.log(`\n${checks.length - failed}/${checks.length} passed`);
if (failed > 0) process.exit(1);
