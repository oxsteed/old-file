import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// TR-01 (D-1628, D-1629): rental money is off-platform and confirming
// payment holds nothing. The owner hint must no longer claim a hold, and
// the renter must be told plainly that payment goes directly to the owner
// outside OxSteed and OxSteed holds no money.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const locales = ['en', 'es', 'fr', 'ht', 'ar'];

function readLocale(language) {
  return JSON.parse(fs.readFileSync(path.join(root, 'locales', `${language}.json`), 'utf8'));
}

// Exact wording of the old false claim, per locale, so a revert in any
// locale fails this test.
const oldHoldClaim = {
  en: 'holds the deposit',
  es: 'retiene el depósito',
  fr: 'bloque le dépôt',
  ht: 'li kenbe depo a',
  ar: 'ويحتفظ بالضمان',
};

for (const language of locales) {
  test(`TR-01: ${language} has the corrected confirm hint and the off-platform disclosure`, () => {
    const catalog = readLocale(language);
    const hint = catalog.toolRentals?.paymentConfirmHint;
    const disclosure = catalog.toolRentals?.paymentOffPlatformDisclosure;
    assert.equal(typeof hint, 'string', `${language} toolRentals.paymentConfirmHint missing`);
    assert.equal(typeof disclosure, 'string', `${language} toolRentals.paymentOffPlatformDisclosure missing`);
    assert.ok(hint.trim().length > 0, `${language} paymentConfirmHint is empty`);
    assert.ok(disclosure.trim().length > 0, `${language} paymentOffPlatformDisclosure is empty`);
    assert.ok(
      !hint.includes(oldHoldClaim[language]),
      `${language} paymentConfirmHint still claims confirming holds the deposit: ${hint}`,
    );
  });
}

test('TR-01: English confirm hint says what confirming does and who holds the deposit', () => {
  const hint = readLocale('en').toolRentals.paymentConfirmHint;
  assert.match(hint, /records your confirmation/i);
  assert.match(hint, /makes the invoice immutable/i);
  assert.match(hint, /held by you, the owner, not by OxSteed/i);
  assert.doesNotMatch(hint, /holds the deposit/i);
});

test('TR-01: English disclosure says payment is direct, off-platform, and unheld', () => {
  const disclosure = readLocale('en').toolRentals.paymentOffPlatformDisclosure;
  assert.match(disclosure, /pay the owner directly, outside OxSteed/i);
  assert.match(disclosure, /OxSteed does not hold the money/i);
  assert.match(disclosure, /deposit is held by the owner/i);
  // No US-only rail is named as if it were universal (D-1629).
  assert.doesNotMatch(disclosure, /cash app|venmo/i);
});

test('TR-01: MyBookingsPage renders both keys without a defaultValue fallback', () => {
  const source = fs.readFileSync(path.join(root, 'pages', 'MyBookingsPage.tsx'), 'utf8');
  assert.match(source, /t\('toolRentals\.paymentConfirmHint'\)/);
  assert.match(source, /t\('toolRentals\.paymentOffPlatformDisclosure'\)/);
  assert.doesNotMatch(source, /paymentConfirmHint[^)]*defaultValue/);
  assert.doesNotMatch(source, /paymentOffPlatformDisclosure[^)]*defaultValue/);
});

test('TR-01: the disclosure is renter-facing and the hint stays owner-facing', () => {
  const source = fs.readFileSync(path.join(root, 'pages', 'MyBookingsPage.tsx'), 'utf8');
  const disclosureIdx = source.indexOf("t('toolRentals.paymentOffPlatformDisclosure')");
  const hintIdx = source.indexOf("t('toolRentals.paymentConfirmHint')");
  assert.ok(disclosureIdx > -1 && hintIdx > -1);
  // The disclosure sits in a {!isOwner && (...)} block.
  const disclosureContext = source.slice(Math.max(0, disclosureIdx - 200), disclosureIdx);
  assert.match(disclosureContext, /!isOwner/);
  // The hint sits in the {isOwner && proofRecorded && (...)} block.
  const hintContext = source.slice(Math.max(0, hintIdx - 1200), hintIdx);
  assert.match(hintContext, /isOwner && proofRecorded/);
});
