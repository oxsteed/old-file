/**
 * G1-C2 — cancellation-fee preview must mirror the server's timing tiers.
 *
 * Server (server/services/jobCancellationService.js): fee cap is
 * min(round(bid.amount * 0.1), 10000) cents on the bid amount, charged
 * only for OxSteed payments, tiered by hours to the scheduled start:
 * 0% at 3+ days (or no scheduled date), 50% at 24-72h, 100% under 24h
 * (including past start). The old client preview was flat: 10% of
 * budget_max capped at $100, "always applies", with the computed hours
 * unused — a $400 job cancelled 4 days out previewed $40 while the
 * server charges $0.
 *
 * Run: node --test scripts/cancellationFeePreview.test.mjs (from client/)
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { cancellationFeePreview } from '../src/utils/cancellationFeePreview.js';

const NOW = Date.parse('2026-12-10T12:00:00Z');
const hoursOut = (h) => new Date(NOW + h * 60 * 60 * 1000).toISOString();

test('G1-C2: 4 days out previews no fee', () => {
  const { feeCents, feePercentage } = cancellationFeePreview({
    bidAmountDollars: 400, scheduledDate: hoursOut(96), paymentMethod: 'oxsteed', nowMs: NOW,
  });
  assert.equal(feePercentage, 0);
  assert.equal(feeCents, 0);
});

test('G1-C2: 48h out previews 50% of the server cap', () => {
  // Server cap for a $400 bid: min(round(400 * 0.1), 10000) = 40 cents.
  const { feeCents, feePercentage } = cancellationFeePreview({
    bidAmountDollars: 400, scheduledDate: hoursOut(48), paymentMethod: 'oxsteed', nowMs: NOW,
  });
  assert.equal(feePercentage, 50);
  assert.equal(feeCents, 20);
});

test('G1-C2: under 24h previews 100% of the server cap', () => {
  const { feeCents, feePercentage } = cancellationFeePreview({
    bidAmountDollars: 400, scheduledDate: hoursOut(12), paymentMethod: 'oxsteed', nowMs: NOW,
  });
  assert.equal(feePercentage, 100);
  assert.equal(feeCents, 40);
});

test('G1-C2: past the scheduled start still previews 100%', () => {
  const { feeCents, feePercentage } = cancellationFeePreview({
    bidAmountDollars: 400, scheduledDate: hoursOut(-2), paymentMethod: 'oxsteed', nowMs: NOW,
  });
  assert.equal(feePercentage, 100);
  assert.equal(feeCents, 40);
});

test('G1-C2: no scheduled date previews no fee, like the server', () => {
  const { feeCents, feePercentage } = cancellationFeePreview({
    bidAmountDollars: 400, scheduledDate: null, paymentMethod: 'oxsteed', nowMs: NOW,
  });
  assert.equal(feePercentage, 0);
  assert.equal(feeCents, 0);
});

test('G1-C2: non-OxSteed payment previews no fee', () => {
  const { feeCents } = cancellationFeePreview({
    bidAmountDollars: 400, scheduledDate: hoursOut(12), paymentMethod: 'cash', nowMs: NOW,
  });
  assert.equal(feeCents, 0);
});

test('G1-C2: tier boundaries match the server (72h free, 24h half)', () => {
  const at72 = cancellationFeePreview({
    bidAmountDollars: 400, scheduledDate: hoursOut(72), paymentMethod: 'oxsteed', nowMs: NOW,
  });
  assert.equal(at72.feePercentage, 0);
  const justUnder72 = cancellationFeePreview({
    bidAmountDollars: 400, scheduledDate: hoursOut(71.9), paymentMethod: 'oxsteed', nowMs: NOW,
  });
  assert.equal(justUnder72.feePercentage, 50);
  const at24 = cancellationFeePreview({
    bidAmountDollars: 400, scheduledDate: hoursOut(24), paymentMethod: 'oxsteed', nowMs: NOW,
  });
  assert.equal(at24.feePercentage, 50);
  const justUnder24 = cancellationFeePreview({
    bidAmountDollars: 400, scheduledDate: hoursOut(23.9), paymentMethod: 'oxsteed', nowMs: NOW,
  });
  assert.equal(justUnder24.feePercentage, 100);
});
