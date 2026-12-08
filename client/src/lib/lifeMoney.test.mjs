import assert from 'node:assert/strict';
import test from 'node:test';
import {
  appLocale,
  formatLifeCents,
  formatLifeDollars,
  lifeCurrencyForUser,
} from './lifeMoney.js';

// Franchise Tier 1, Slice A — HL-02: the Life summary API returns dollars,
// so summary dollars must render as dollars. The old LifeDashboard
// fmtCurrency divided by 100 and $1,250 rendered as $13.

test('summary dollars render as dollars, not divided by 100 (HL-02)', () => {
  assert.equal(formatLifeDollars(1250, { currency: 'USD', locale: 'en-US' }), '$1,250');
  assert.equal(formatLifeDollars(40, { currency: 'USD', locale: 'en-US' }), '$40');
  assert.equal(formatLifeDollars(1250 - 40, { currency: 'USD', locale: 'en-US' }), '$1,210');
});

test('dollar amounts keep the amount currency and selected locale (D-1618)', () => {
  // French locale, euro user: grouping and symbol follow fr-FR / EUR.
  // (fr-FR groups with a narrow no-break space, U+202F.)
  assert.equal(formatLifeDollars(1250, { currency: 'EUR', locale: 'fr-FR' }), '1\u202F250\u00A0€');
  // Haitian user: HTG in the ht locale renders with the currency code.
  assert.equal(formatLifeDollars(1250, { currency: 'HTG', locale: 'ht-HT' }), 'HTG\u00A01,250');
});

test('cents values still divide by 100 (recent expenses, next-need cost)', () => {
  assert.equal(formatLifeCents(125000, { currency: 'USD', locale: 'en-US' }), '$1,250');
  assert.equal(formatLifeCents(4000, { currency: 'USD', locale: 'en-US' }), '$40');
});

test('missing amounts render as an em dash', () => {
  assert.equal(formatLifeDollars(null, { currency: 'USD', locale: 'en-US' }), '—');
  assert.equal(formatLifeDollars(undefined, { currency: 'USD', locale: 'en-US' }), '—');
  assert.equal(formatLifeCents(undefined, { currency: 'USD', locale: 'en-US' }), '—');
  assert.equal(formatLifeDollars(NaN, { currency: 'USD', locale: 'en-US' }), '—');
});

test('locale follows the selected app language, never the browser (D-1618)', () => {
  assert.equal(appLocale('fr'), 'fr-FR');
  assert.equal(appLocale('fr-FR'), 'fr-FR');
  assert.equal(appLocale('ht'), 'ht-HT');
  assert.equal(appLocale('ar'), 'ar');
  assert.equal(appLocale('es-MX'), 'es-US');
  // Unrecognized code falls back to the app default language, not the browser.
  assert.equal(appLocale('xx'), 'en-US');
  assert.equal(appLocale(null), 'en-US');
});

test('currency is the user currency, never a USD default (D-1619)', () => {
  assert.equal(lifeCurrencyForUser({ preferred_currency: 'EUR', country: 'FR' }), 'EUR');
  assert.equal(lifeCurrencyForUser({ country: 'HT' }), 'HTG');
  assert.equal(lifeCurrencyForUser({ country: 'FR' }), 'EUR');
  // No currency anywhere: null, so the amount renders without a symbol
  // instead of inventing dollars.
  assert.equal(lifeCurrencyForUser({}), null);
  assert.equal(lifeCurrencyForUser({ country: 'XX' }), null);
  assert.equal(lifeCurrencyForUser(null), null);
});

test('no known currency renders a plain localized number, not dollars (D-1619)', () => {
  assert.equal(formatLifeDollars(1250, { currency: null, locale: 'en-US' }), '1,250');
  assert.equal(formatLifeDollars(1250, { currency: null, locale: 'fr-FR' }), '1\u202F250');
});
