'use strict';

// Email-audit batch C8 (D-1023, P2-6): the account-details GET lazily mints
// the account number and member code on first read; each mint writes one
// audit event, and a second read mints (and audits) nothing.
//
// Explicit opt-in to the shared disposable synthetic database; never
// load .env. Synthetic users are tagged and never deleted (shared-DB user
// deletion is broken by the migration 514 no-delete RULE). Funded accounts
// stay: the ledger-write guard forbids deleting an account with entries.
jest.unmock('pg');
const databaseUrl = process.env.STATEMENT_TEST_DATABASE_URL;
const permitted = (() => {
  try {
    const u = new URL(databaseUrl);
    return ['postgres:', 'postgresql:'].includes(u.protocol)
      && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
      && u.pathname === '/credit_statement_test';
  } catch { return false; }
})();
if (permitted) process.env.DATABASE_URL = databaseUrl;
const dbDescribe = permitted ? describe : describe.skip;
const crypto = require('crypto');

jest.setTimeout(60000);

test('credit mint audit DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('credit identifier mint audit', () => {
  let pool;
  let credit;
  let customer;

  beforeAll(async () => {
    pool = require('../db');
    credit = require('../services/oxsteedCreditService');
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled)
       VALUES ($1, $2, 'x', 'Mint', 'Fixture', 'customer', TRUE, TRUE, TRUE)`,
      [id, `c8-mint-${id}@example.invalid`],
    );
    customer = { id };
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await credit.ensureAccount(client, { accountType: 'customer_wallet', customerId: id, currencyCode: 'USD' });
      await client.query('COMMIT');
    } finally {
      client.release();
    }
  });

  async function mintCounts() {
    const { rows } = await pool.query(
      `SELECT action_type, COUNT(*)::int AS count FROM oxsteed_credit_audit_events
       WHERE customer_id = $1 AND action_type IN ('credit.account_number.issued', 'credit.member_code.issued')
       GROUP BY action_type`,
      [customer.id],
    );
    return Object.fromEntries(rows.map((r) => [r.action_type, r.count]));
  }

  test('first read mints both identifiers and audits each once; second read audits nothing', async () => {
    const first = await credit.getCustomerCreditAccountDetails(customer.id, { currencyCode: 'USD' });
    expect(first.accountNumber).toMatch(/^8\d{9}$/);
    expect(first.memberCode).toMatch(/^\d{8}$/);
    const afterFirst = await mintCounts();
    expect(afterFirst['credit.account_number.issued']).toBe(1);
    expect(afterFirst['credit.member_code.issued']).toBe(1);

    const second = await credit.getCustomerCreditAccountDetails(customer.id, { currencyCode: 'USD' });
    expect(second.accountNumber).toBe(first.accountNumber);
    expect(second.memberCode).toBe(first.memberCode);
    const afterSecond = await mintCounts();
    expect(afterSecond['credit.account_number.issued']).toBe(1);
    expect(afterSecond['credit.member_code.issued']).toBe(1);
  });
});
