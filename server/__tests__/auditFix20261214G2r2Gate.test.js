'use strict';

/**
 * G2R2-N1 (D-2119): the household spending gate must not trust a
 * delegate-declared estimate. Declaring 1 cent on an unpriced/helper
 * booking previously passed under any threshold and booked at any
 * real price. Now only an anchored priced business service passes at
 * or below the threshold without approval; an unanchored amount
 * always needs a recorded owner approval (the cap the owner saw),
 * floored at the helper's listed maximum hourly rate, and approvals
 * expire 30 days after the owner decision.
 */

jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue(undefined),
  sendBulkNotification: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../utils/email', () => ({
  sendEmail: jest.fn().mockResolvedValue(undefined),
}));

const gate = require('../services/householdSpendingGate');

const OWNER = '11111111-1111-4111-8111-111111111111';
const DELEGATE = '22222222-2222-4222-8222-222222222222';
const HELPER = '33333333-3333-4333-8333-333333333333';
const DELEGATION = {
  id: '44444444-4444-4444-8444-444444444444',
  spending_threshold_cents: 10000,
  spending_threshold_currency: 'EUR',
};
const APPROVAL_ID = '55555555-5555-4555-8555-555555555555';

function fakePool({ service = null, helperRate = null, approval = null } = {}) {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql.includes('FROM business_services')) {
        return { rows: service ? [service] : [] };
      }
      if (sql.includes('FROM helper_profiles')) {
        return { rows: helperRate ? [helperRate] : [] };
      }
      if (sql.includes('FROM household_spending_approvals WHERE id')) {
        return { rows: approval ? [approval] : [] };
      }
      if (sql.includes('FROM household_spending_approvals')) {
        return { rows: [] };
      }
      if (sql.includes('INSERT INTO household_spending_approvals')) {
        return {
          rows: [{
            id: APPROVAL_ID,
            amount_cents: params[3],
            currency: params[4],
            reason: params[5],
            status: 'pending',
          }],
        };
      }
      return { rows: [] };
    },
  };
}

function evaluate(pool, overrides = {}) {
  return gate.evaluateDelegateSpending(pool, {
    delegation: DELEGATION,
    ownerId: OWNER,
    delegateUserId: DELEGATE,
    helperId: HELPER,
    serviceName: 'Deep clean',
    requestedDate: '2026-12-20',
    requestedStartTime: '10:00',
    requestedEndTime: '12:00',
    estimatedCurrency: 'EUR',
    ...overrides,
  });
}

describe('G2R2-N1 unanchored estimate never satisfies the gate', () => {
  test('1-cent declared estimate under threshold fails closed for approval', async () => {
    const pool = fakePool();
    const verdict = await evaluate(pool, { estimatedAmountCents: 1 });
    expect(verdict.allowed).toBe(false);
    expect(verdict.code).toBe('SPENDING_APPROVAL_REQUIRED');
    expect(verdict.unanchored).toBe(true);
    expect(verdict.approvalId).toBe(APPROVAL_ID);
    const insert = pool.calls.find((c) => c.sql.includes('INSERT INTO household_spending_approvals'));
    expect(insert).toBeTruthy();
    expect(insert.params[5]).toMatch(/final price not yet known/);
  });

  test('estimate exactly at threshold still needs approval when unanchored', async () => {
    const verdict = await evaluate(fakePool(), { estimatedAmountCents: 10000 });
    expect(verdict.allowed).toBe(false);
    expect(verdict.code).toBe('SPENDING_APPROVAL_REQUIRED');
  });

  test('anchored flat service price at/below threshold passes unchanged', async () => {
    const pool = fakePool({
      service: { price: '80.00', price_unit: 'flat', base_price_cents: 8000 },
    });
    const verdict = await evaluate(pool, { serviceId: 42, estimatedAmountCents: 1 });
    expect(verdict.allowed).toBe(true);
    expect(verdict.amountCents).toBe(8000);
  });

  test('helper listed max rate floors the amount the owner is asked to cap', async () => {
    const pool = fakePool({ helperRate: { hourly_rate_max: '60.00', hourly_rate_min: '40.00' } });
    const verdict = await evaluate(pool, { estimatedAmountCents: 1 });
    expect(verdict.allowed).toBe(false);
    // 2 hour window at 60/hr floor, not the declared 1 cent.
    expect(verdict.amountCents).toBe(12000);
  });

  test('covering unexpired approval allows the unanchored booking', async () => {
    const pool = fakePool({
      approval: {
        id: APPROVAL_ID,
        owner_id: OWNER,
        requested_by: DELEGATE,
        delegation_id: DELEGATION.id,
        status: 'approved',
        consumed_at: null,
        decided_at: new Date(),
        amount_cents: 9000,
        currency: 'EUR',
      },
    });
    const verdict = await evaluate(pool, {
      estimatedAmountCents: 9000,
      spendingApprovalId: APPROVAL_ID,
    });
    expect(verdict.allowed).toBe(true);
    expect(verdict.approvalId).toBe(APPROVAL_ID);
  });

  test('approval decided more than 30 days ago no longer covers', async () => {
    const pool = fakePool({
      approval: {
        id: APPROVAL_ID,
        owner_id: OWNER,
        requested_by: DELEGATE,
        delegation_id: DELEGATION.id,
        status: 'approved',
        consumed_at: null,
        decided_at: new Date(Date.now() - 31 * 24 * 60 * 60 * 1000),
        amount_cents: 9000,
        currency: 'EUR',
      },
    });
    const verdict = await evaluate(pool, {
      estimatedAmountCents: 9000,
      spendingApprovalId: APPROVAL_ID,
    });
    expect(verdict.allowed).toBe(false);
    expect(verdict.code).toBe('SPENDING_APPROVAL_INVALID');
  });

  test('no threshold remains unchanged even unanchored', async () => {
    const verdict = await gate.evaluateDelegateSpending(fakePool(), {
      delegation: { id: DELEGATION.id, spending_threshold_cents: null },
      ownerId: OWNER,
      delegateUserId: DELEGATE,
      helperId: HELPER,
      estimatedAmountCents: 1,
    });
    expect(verdict.allowed).toBe(true);
  });
});
