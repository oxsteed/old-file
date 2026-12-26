import test from 'node:test';
import assert from 'node:assert/strict';
import { formatMajorUsd, formatUsdMinor, knownCount, parseMajorUsd, parseMinorAmount, positiveId, sumKnownMajorUsd } from '../src/pages/logistics/logisticsFinanceDisplay.js';

test('legacy USD major-unit amounts retain exact cents, zero, and missing distinctions', () => {
  assert.equal(parseMajorUsd('0.29'), 29n);
  assert.equal(parseMajorUsd(0), 0n);
  assert.equal(formatMajorUsd('0.00', 'en-US'), '$0.00');
  assert.equal(formatMajorUsd(null, 'en-US'), '—');
  assert.equal(parseMajorUsd('1.005'), null);
  assert.equal(parseMajorUsd('1e3'), null);
  assert.equal(formatMajorUsd('-0.01', 'en-US'), '-$0.01');
  assert.equal(sumKnownMajorUsd([{ amount: '0' }, { amount: null }], 'amount'), null);
  assert.equal(sumKnownMajorUsd([], 'amount'), 0n);
});
test('integer minor units and aggregate beyond safe Number retain precision', () => {
  assert.equal(parseMinorAmount(Number.MAX_SAFE_INTEGER + 1), null);
  assert.equal(formatUsdMinor('900719925474099312345', 'en-US'), '$9,007,199,254,740,993,123.45');
  const sum = sumKnownMajorUsd(Array.from({length: 100}, () => ({ amount: '999999999999.99' })), 'amount');
  assert.equal(sum, 9999999999999900n);
  assert.equal(formatUsdMinor(sum, 'en-US'), '$99,999,999,999,999.00');
  assert.match(formatUsdMinor('1234','fr-FR'), /12,34/);
  assert.match(formatUsdMinor('1234','ar-EG'), /١٢٫٣٤/);
  assert.equal(knownCount(null), null);
  assert.equal(knownCount(0), 0);
  assert.equal(positiveId('10'), true);
  assert.equal(positiveId('1e2'), false);
  assert.equal(positiveId('9007199254740992'), false);
});
