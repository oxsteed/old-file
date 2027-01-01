'use strict';

// Slice B item 12 (BO-18): every payout-deposit create/delete writes a
// business audit row (who, when, what, before/after); a deleted deposit
// leaves its trace in the audit log.
//
// Repro: against the pre-fix code recordDeposit/deleteDeposit write no
// audit rows at all.

const raw = process.env.ACCESS_TEST_DATABASE_URL;
if (raw) {
  const url = new URL(raw);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || url.pathname !== '/credit_statement_test') {
    throw new Error('Payout deposit audit DB tests require the loopback credit_statement_test database');
  }
  process.env.DATABASE_URL = raw;
}
jest.unmock('pg');
jest.unmock('../db');
jest.unmock('../utils/transaction');

const crypto = require('crypto');
const db = require('../db');
const finance = require('../services/businessOwner/financeService');

const describeDb = raw ? describe : describe.skip;

describeDb('Slice B item 12: payout deposits leave an audit trail', () => {
  const owner = crypto.randomUUID();
  let businessId;

  beforeAll(async () => {
    await db.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active)
       VALUES ($1, $2, 'x', 'Deposit', 'Fixture', 'customer', TRUE, TRUE)`,
      [owner, `deposit-owner-${owner}@example.invalid`],
    );
    ({ rows: [{ id: businessId }] } = await db.query(
      `INSERT INTO businesses (user_id, business_name, is_primary, is_active)
       VALUES ($1, 'Deposit Fixture Biz', FALSE, TRUE) RETURNING id`,
      [owner],
    ));
  });

  afterAll(async () => {
    await db.query('DELETE FROM business_audit_log WHERE business_id = $1', [businessId]);
    await db.query('DELETE FROM business_payout_deposits WHERE business_id = $1', [businessId]);
    await db.query('DELETE FROM businesses WHERE id = $1', [businessId]);
    await db.end();
  });

  test('BO-18: recording a deposit writes an audit row with the deposit', async () => {
    const d = await finance.recordDeposit(businessId, owner, {
      amount_cents: 5000, currency_code:'USD', deposited_on: '2026-12-01', reference: 'DEP-1', note: 'Fixture deposit', items: [],
    });
    expect(d.id).toBeTruthy();
    expect(Number(d.amount_cents)).toBe(5000);

    const { rows } = await db.query(
      `SELECT actor_user_id, action, target_type, target_id, before_state, after_state
         FROM business_audit_log
        WHERE business_id = $1 AND action = 'business.payout_deposit.recorded'`,
      [businessId],
    );
    expect(rows).toHaveLength(1);
    expect(String(rows[0].actor_user_id)).toBe(String(owner));
    expect(rows[0].target_type).toBe('business_payout_deposit');
    expect(String(rows[0].target_id)).toBe(String(d.id));
    expect(Number(rows[0].after_state.amount_cents)).toBe(5000);
    expect(rows[0].after_state.reference).toBe('DEP-1');
    expect(rows[0].after_state.deposited_on).toBe('2026-12-01');
  });

  test('BO-18: deleting a deposit leaves its trace in the audit log', async () => {
    const d = await finance.recordDeposit(businessId, owner, {
      amount_cents: 7500, currency_code:'USD', deposited_on: '2026-12-02', reference: 'DEP-2', note: 'Fixture deposit to delete', items: [],
    });
    const out = await finance.deleteDeposit(businessId, owner, d.id);
    expect(out).toEqual({ deleted: true });

    const { rows: gone } = await db.query(
      'SELECT id FROM business_payout_deposits WHERE id = $1', [d.id],
    );
    expect(gone).toHaveLength(0);

    const { rows } = await db.query(
      `SELECT actor_user_id, action, target_type, target_id, before_state, after_state
         FROM business_audit_log
        WHERE business_id = $1 AND action = 'business.payout_deposit.deleted' AND target_id = $2`,
      [businessId, String(d.id)],
    );
    expect(rows).toHaveLength(1);
    expect(String(rows[0].actor_user_id)).toBe(String(owner));
    expect(Number(rows[0].before_state.amount_cents)).toBe(7500);
    expect(rows[0].before_state.reference).toBe('DEP-2');
    expect(rows[0].after_state).toEqual({ deleted: true });
  });

  test('BO-18: deleting a missing deposit is a 404 and writes no audit row', async () => {
    await expect(finance.deleteDeposit(businessId, owner, 999999999)).rejects.toMatchObject({ statusCode: 404 });
    const { rows } = await db.query(
      `SELECT id FROM business_audit_log
        WHERE business_id = $1 AND action = 'business.payout_deposit.deleted' AND target_id = '999999999'`,
      [businessId],
    );
    expect(rows).toHaveLength(0);
  });
});
