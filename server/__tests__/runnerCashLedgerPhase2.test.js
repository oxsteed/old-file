'use strict';

/**
 * Runner Phase 2 checkpoint (D-2356..D-2360): ledger derivation,
 * proof ladder, customer-code hashing, correction bounds, and
 * single-manager eligibility. DB behavior lives in the .db suite.
 */
const ledger = require('../services/runnerCashLedger');
const runnerOffline = require('../services/runnerOffline');

describe('derived balances reconcile from events', () => {
  test('cash, earnings, paid, and corrections derive per currency', () => {
    const balances = ledger.deriveBalances([
      { event_type: 'cash_expected', amount_cents: 2000, currency_code: 'USD' },
      { event_type: 'fee_earned', amount_cents: 300, currency_code: 'USD' },
      { event_type: 'tip_earned', amount_cents: 400, currency_code: 'USD' },
      { event_type: 'cash_collected', amount_cents: 2000, currency_code: 'USD' },
      { event_type: 'cash_remitted', amount_cents: 1500, currency_code: 'USD' },
      { event_type: 'cash_adjustment', amount_cents: -500, currency_code: 'USD', metadata: { field: 'cash_collected' } },
      { event_type: 'tip_adjusted', amount_cents: -100, currency_code: 'USD' },
      { event_type: 'settlement_paid', amount_cents: 600, currency_code: 'USD' },
      { event_type: 'fee_earned', amount_cents: 1000, currency_code: 'HTG' },
    ]);
    const usd = balances.find((b) => b.currency_code === 'USD');
    expect(usd).toEqual(expect.objectContaining({
      cash_expected_cents: 2000,
      cash_collected_cents: 1500,
      cash_remitted_cents: 1500,
      cash_owed_cents: 0,
      earnings_cents: 600,
      paid_cents: 600,
      pending_earnings_cents: 0,
    }));
    // Cross-currency amounts are never summed (D-2360).
    const htg = balances.find((b) => b.currency_code === 'HTG');
    expect(htg.earnings_cents).toBe(1000);
    expect(balances).toHaveLength(2);
  });

  test('reversal negates the paid fact without deleting history', () => {
    const [usd] = ledger.deriveBalances([
      { event_type: 'fee_earned', amount_cents: 300, currency_code: 'USD' },
      { event_type: 'settlement_paid', amount_cents: 300, currency_code: 'USD' },
      { event_type: 'settlement_reversed', amount_cents: 300, currency_code: 'USD' },
    ]);
    expect(usd.paid_cents).toBe(0);
    expect(usd.pending_earnings_cents).toBe(300);
  });

  test('voided settlement negates earned and cash facts', () => {
    const [usd] = ledger.deriveBalances([
      { event_type: 'fee_earned', amount_cents: 300, currency_code: 'USD' },
      { event_type: 'tip_earned', amount_cents: 400, currency_code: 'USD' },
      { event_type: 'cash_collected', amount_cents: 2000, currency_code: 'USD' },
      {
        event_type: 'settlement_voided', amount_cents: 700, currency_code: 'USD',
        metadata: {
          fee_cents: 300, tip_cents: 400,
          cash_collected_cents: 2000, cash_remitted_cents: 0,
        },
      },
    ]);
    expect(usd.earnings_cents).toBe(0);
    expect(usd.cash_owed_cents).toBe(0);
  });

  test('settlement delta events record creation facts then deltas only', () => {
    const updated = {
      id: 9, restaurant_id: 1, location_id: 2, task_id: 3, food_order_id: 4,
      runner_user_id: 'r', delivery_fee_cents: 300, tip_cents: 400,
      cash_collected_cents: 2000, cash_remitted_cents: 0, status: 'pending',
    };
    const created = ledger.settlementDeltaEvents({
      existing: null, updated,
      task: { cash_collection_required: true, total_cents: 2000, location_id: 2 },
      currencyCode: 'USD', actorUserId: 'a', keyPrefix: 'k1',
    });
    expect(created.map((e) => [e.eventType, e.amountCents])).toEqual([
      ['cash_expected', 2000], ['fee_earned', 300], ['tip_earned', 400],
      ['cash_collected', 2000],
    ]);
    const remitted = ledger.settlementDeltaEvents({
      existing: updated,
      updated: { ...updated, cash_remitted_cents: 2000, status: 'approved' },
      task: { cash_collection_required: true, total_cents: 2000 },
      currencyCode: 'USD', actorUserId: 'a', keyPrefix: 'k2',
    });
    expect(remitted.map((e) => [e.eventType, e.amountCents])).toEqual([
      ['cash_remitted', 2000], ['settlement_approved', 700],
    ]);
    expect(new Set(remitted.map((e) => e.idempotencyKey)).size).toBe(2);
  });
});

describe('proof ladder (D-2358)', () => {
  test('cash or high-value proof-required jobs need recipient strength', () => {
    expect(ledger.requiredProofLevel({ requires_proof: true, cash_collection_required: true }, 500)).toBe(2);
    expect(ledger.requiredProofLevel({ requires_proof: true, cash_collection_required: false }, 10000)).toBe(2);
    expect(ledger.requiredProofLevel({ requires_proof: true, cash_collection_required: false }, 500)).toBe(1);
    expect(ledger.requiredProofLevel({ requires_proof: false, cash_collection_required: true }, 50000)).toBe(0);
    expect(() => ledger.assertProofStrength(
      { requires_proof: true, cash_collection_required: true }, 500, 'note'
    )).toThrow(expect.objectContaining({ code: 'runner_proof_too_weak' }));
    expect(() => ledger.assertProofStrength(
      { requires_proof: true, cash_collection_required: true }, 500, 'customer_code'
    )).not.toThrow();
  });

  test('customer code hash binds to the task and never stores plaintext', () => {
    const code = ledger.generateProofCode();
    expect(code).toMatch(/^\d{6}$/);
    const hash = ledger.hashProofCode(42, code);
    expect(hash).not.toContain(code);
    expect(ledger.proofCodeMatches(42, code, hash)).toBe(true);
    expect(ledger.proofCodeMatches(43, code, hash)).toBe(false);
    expect(ledger.proofCodeMatches(42, '000000', hash)).toBe(code === '000000');
    expect(ledger.proofCodeMatches(42, '', hash)).toBe(false);
  });

  test('customer_code proof is rejected in offline payloads', () => {
    const event = {
      event_id: '11111111-1111-4111-8111-111111111111',
      device_id: '22222222-2222-4222-8222-222222222222',
      restaurant_id: 1, task_id: 2, action: 'proof',
      payload: { method: 'customer_code', note: 'code given', code: '123456' },
      payload_hash: 'a'.repeat(64), prev_hash: null, sequence: 1,
      client_ts: new Date().toISOString(), signature: 'x',
    };
    expect(runnerOffline.validateEventShape(event, {
      restaurantId: 1, deviceId: event.device_id,
    })).toBe('invalid_proof');
  });
});

describe('correction bounds (D-2357)', () => {
  const settlement = {
    cash_collected_cents: 2000, cash_remitted_cents: 2000,
    delivery_fee_cents: 300, tip_cents: 400,
  };
  test('signed correction within bounds returns next figures', () => {
    const { next } = ledger.validateCorrection(settlement, 'tip', -100, 2000);
    expect(next.tip_cents).toBe(300);
  });
  test('negative, remitted-over-collected, and over-total fail closed', () => {
    expect(() => ledger.validateCorrection(settlement, 'tip', -500, 2000))
      .toThrow(expect.objectContaining({ code: 'runner_correction_out_of_bounds' }));
    expect(() => ledger.validateCorrection(settlement, 'cash_collected', -100, 2000))
      .toThrow(expect.objectContaining({ code: 'cash_remittance_exceeds_collected' }));
    expect(() => ledger.validateCorrection(
      { ...settlement, cash_remitted_cents: 0 }, 'cash_collected', 100, 2000
    )).toThrow(expect.objectContaining({ code: 'cash_collection_exceeds_order' }));
    expect(() => ledger.validateCorrection(settlement, 'tip', 0, 2000))
      .toThrow(expect.objectContaining({ code: 'validation_failed' }));
    expect(() => ledger.validateCorrection(settlement, 'bogus', 100, 2000))
      .toThrow(expect.objectContaining({ code: 'validation_failed' }));
  });
});

describe('single-manager exception eligibility (D-2359)', () => {
  const base = {
    eligibleManagerCount: 1, amountCents: 700, cashCollectedCents: 2000,
    cashRemittedCents: 2000, openProofDispute: false, reason: 'sole manager on site',
  };
  test('sole manager within cap with reason is eligible', () => {
    expect(ledger.singleManagerExceptionEligible(base)).toBeNull();
  });
  test('each guard blocks independently', () => {
    expect(ledger.singleManagerExceptionEligible({ ...base, reason: null })).toBe('exception_reason_required');
    expect(ledger.singleManagerExceptionEligible({ ...base, eligibleManagerCount: 2 })).toBe('not_single_manager');
    expect(ledger.singleManagerExceptionEligible({ ...base, amountCents: 50001 })).toBe('exception_over_cap');
    expect(ledger.singleManagerExceptionEligible({ ...base, cashRemittedCents: 1000 })).toBe('cash_remittance_required');
    expect(ledger.singleManagerExceptionEligible({ ...base, openProofDispute: true })).toBe('proof_dispute_open');
  });
});
