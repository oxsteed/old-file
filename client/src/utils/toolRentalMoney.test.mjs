import test from 'node:test';
import assert from 'node:assert/strict';
import { formatRentalMoney, normalizeRentalCurrency, singleRentalCurrency } from './toolRentalMoney.js';

// G11R-A2/B4: stamped currency renders in its own currency; an
// unstamped amount renders plain with no symbol claim.
test('formatRentalMoney uses the stamped currency', () => {
  assert.equal(formatRentalMoney(100, 'USD', { locale: 'en-US' }), '$100.00');
  assert.ok(formatRentalMoney(100, 'EUR', { locale: 'en-US' }).includes('€'));
  assert.equal(formatRentalMoney(100, 'eur', { locale: 'en-US', fractionDigits: 0 }).includes('€'), true);
});

test('formatRentalMoney renders unstamped amounts plain', () => {
  assert.equal(formatRentalMoney(100, null, { locale: 'en-US' }), '100.00');
  assert.equal(formatRentalMoney(100, undefined, { locale: 'en-US', fractionDigits: 0 }), '100');
  assert.equal(formatRentalMoney(100, 'bogus!', { locale: 'en-US' }), '100.00');
  assert.doesNotMatch(formatRentalMoney(100, null, { locale: 'en-US' }), /[$€£]/);
});

test('normalizeRentalCurrency accepts only ISO-shaped codes', () => {
  assert.equal(normalizeRentalCurrency(' htg '), 'HTG');
  assert.equal(normalizeRentalCurrency('HT'), null);
  assert.equal(normalizeRentalCurrency(42), null);
});

test('singleRentalCurrency claims a currency only for a uniform stamp', () => {
  assert.equal(singleRentalCurrency(['EUR', 'EUR']), 'EUR');
  assert.equal(singleRentalCurrency(['EUR', 'USD']), null);
  assert.equal(singleRentalCurrency(['EUR', null]), null);
  assert.equal(singleRentalCurrency([]), null);
});
