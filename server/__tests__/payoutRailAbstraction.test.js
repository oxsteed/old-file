'use strict';

/**
 * Payout rail abstraction gate (2026-12-18, D-2333).
 *
 * The registry in services/payoutRails is the only door for outbound
 * provider money. These tests prove it fails closed before any
 * provider call, preserves the exact provider payload and idempotency
 * key each caller built, refuses reference-less provider responses,
 * and that no file outside the adapter creates a provider transfer,
 * connected-account payout, or reversal directly.
 */

const fs = require('fs');
const path = require('path');

const payoutRails = require('../services/payoutRails');

function mockStripe(overrides = {}) {
  return {
    transfers: {
      create: jest.fn(async () => ({ id: 'tr_1' })),
      createReversal: jest.fn(async () => ({ id: 'trr_1' })),
      ...(overrides.transfers || {}),
    },
    payouts: {
      create: jest.fn(async () => ({ id: 'po_1', status: 'pending' })),
      ...(overrides.payouts || {}),
    },
  };
}

const VALID_TRANSFER = {
  purpose: 'affiliate_payout',
  amountMinor: 1500,
  currency: 'usd',
  destinationAccountId: 'acct_owner',
  idempotencyKey: 'affiliate-payout:7',
};

describe('payout rail registry', () => {
  test('a valid transfer reaches the provider with the exact payload and key', async () => {
    const stripe = mockStripe();
    const transfer = await payoutRails.executeTransfer({
      ...VALID_TRANSFER,
      stripe,
      transferGroup: 'affiliate_payout_7',
      metadata: { affiliate_payout_id: '7' },
    });
    expect(transfer.id).toBe('tr_1');
    expect(stripe.transfers.create).toHaveBeenCalledTimes(1);
    expect(stripe.transfers.create).toHaveBeenCalledWith(
      {
        amount: 1500,
        currency: 'usd',
        destination: 'acct_owner',
        transfer_group: 'affiliate_payout_7',
        metadata: { affiliate_payout_id: '7' },
      },
      { idempotencyKey: 'affiliate-payout:7' },
    );
  });

  test.each([
    ['unknown purpose', { purpose: 'send_money_somewhere' }],
    ['unknown rail', { rail: 'carrier_pigeon' }],
    ['rail of the wrong kind', { rail: 'stripe_connected_payout' }],
    ['zero amount', { amountMinor: 0 }],
    ['negative amount', { amountMinor: -100 }],
    ['fractional amount', { amountMinor: 10.5 }],
    ['string amount', { amountMinor: '1500' }],
    ['unsafe amount', { amountMinor: Number.MAX_SAFE_INTEGER + 1 }],
    ['malformed currency', { currency: 'US' }],
    ['missing currency', { currency: '' }],
    ['non-Connect destination', { destinationAccountId: 'user_123' }],
    ['missing destination', { destinationAccountId: null }],
    ['missing idempotency key', { idempotencyKey: '' }],
    ['whitespace idempotency key', { idempotencyKey: 'key with spaces' }],
    ['oversized idempotency key', { idempotencyKey: 'k'.repeat(256) }],
    ['non-string metadata value', { metadata: { payout_id: 7 } }],
    ['array metadata', { metadata: ['payout_id'] }],
    ['empty source transaction', { sourceTransaction: '  ' }],
  ])('fails closed before the provider call: %s', async (_label, patch) => {
    const stripe = mockStripe();
    await expect(payoutRails.executeTransfer({ ...VALID_TRANSFER, ...patch, stripe }))
      .rejects.toMatchObject({ status: 422, code: 'payout_rail_instruction_invalid' });
    expect(stripe.transfers.create).not.toHaveBeenCalled();
  });

  test('a missing provider client is 503, never a silent success', async () => {
    await expect(payoutRails.executeTransfer({ ...VALID_TRANSFER, stripe: null }))
      .rejects.toMatchObject({ status: 503, code: 'payout_rail_unavailable' });
    await expect(payoutRails.executeTransfer({ ...VALID_TRANSFER, stripe: {} }))
      .rejects.toMatchObject({ status: 503, code: 'payout_rail_unavailable' });
  });

  test('a reference-less provider response is refused with the caller error', async () => {
    const stripe = mockStripe({ transfers: { create: jest.fn(async () => ({})) } });
    await expect(payoutRails.executeTransfer({
      ...VALID_TRANSFER,
      stripe,
      referenceError: { message: 'no id', status: 502, code: 'caller_specific' },
    })).rejects.toMatchObject({ status: 502, code: 'caller_specific' });
  });

  test('a connected-account payout carries the account scope and key', async () => {
    const stripe = mockStripe();
    const payout = await payoutRails.executeConnectedPayout({
      purpose: 'instant_payout',
      stripe,
      amountMinor: 5000,
      currency: 'USD',
      method: 'instant',
      connectedAccountId: 'acct_helper',
      idempotencyKey: 'instant-payout:user:2026-12-18',
    });
    expect(payout.id).toBe('po_1');
    expect(stripe.payouts.create).toHaveBeenCalledWith(
      { amount: 5000, currency: 'usd', method: 'instant' },
      { stripeAccount: 'acct_helper', idempotencyKey: 'instant-payout:user:2026-12-18' },
    );
    await expect(payoutRails.executeConnectedPayout({
      purpose: 'instant_payout',
      stripe,
      amountMinor: 5000,
      currency: 'usd',
      method: 'whenever',
      connectedAccountId: 'acct_helper',
      idempotencyKey: 'instant-payout:user:2026-12-19',
    })).rejects.toMatchObject({ code: 'payout_rail_instruction_invalid' });
    expect(stripe.payouts.create).toHaveBeenCalledTimes(1);
  });

  test('a reversal needs the original transfer and a positive amount', async () => {
    const stripe = mockStripe();
    const reversal = await payoutRails.reverseTransfer({
      purpose: 'bonus_settlement_reversal',
      stripe,
      transferId: 'tr_9',
      amountMinor: 250,
      metadata: { bonus_tender_reversal: 'true' },
      idempotencyKey: 'bonus-reversal:9:250',
    });
    expect(reversal.id).toBe('trr_1');
    expect(stripe.transfers.createReversal).toHaveBeenCalledWith(
      'tr_9',
      { amount: 250, metadata: { bonus_tender_reversal: 'true' } },
      { idempotencyKey: 'bonus-reversal:9:250' },
    );
    await expect(payoutRails.reverseTransfer({
      purpose: 'bonus_settlement_reversal',
      stripe,
      transferId: '',
      amountMinor: 250,
      idempotencyKey: 'bonus-reversal:9:250',
    })).rejects.toMatchObject({ code: 'payout_rail_instruction_invalid' });
    expect(stripe.transfers.createReversal).toHaveBeenCalledTimes(1);
  });

  test('every named purpose is a real executor purpose, no duplicates', () => {
    expect(new Set(payoutRails.PAYOUT_PURPOSES).size).toBe(payoutRails.PAYOUT_PURPOSES.length);
    expect(payoutRails.listPayoutRails().map((r) => r.name).sort()).toEqual([
      'stripe_connect_transfer',
      'stripe_connected_payout',
      'stripe_transfer_reversal',
    ]);
  });
});

describe('payout rail gate: no direct provider money creation outside the adapter', () => {
  const serverRoot = path.join(__dirname, '..');
  const adapterDir = path.join(serverRoot, 'services', 'payoutRails');
  const DIRECT_CALL = /(\.(transfers|payouts)\s*\.\s*(create|createReversal)\s*\()|(\[(?:'transfers'|"transfers"|'payouts'|"payouts")\]\s*\[\s*(?:'create'|"create"|'createReversal'|"createReversal")\s*\]\s*\()/;

  function* jsFiles(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '__tests__') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) yield* jsFiles(full);
      else if (entry.isFile() && entry.name.endsWith('.js')) yield full;
    }
  }

  test('only services/payoutRails may create transfers, payouts, or reversals', () => {
    const offenders = [];
    for (const file of jsFiles(serverRoot)) {
      if (file.startsWith(adapterDir)) continue;
      const source = fs.readFileSync(file, 'utf8');
      if (DIRECT_CALL.test(source)) offenders.push(path.relative(serverRoot, file));
    }
    expect(offenders).toEqual([]);
  });

  test('the dead unguarded escrow release stays deleted', () => {
    const source = fs.readFileSync(path.join(serverRoot, 'services', 'stripeService.js'), 'utf8');
    expect(source).not.toMatch(/exports\.releaseEscrow/);
  });
});
