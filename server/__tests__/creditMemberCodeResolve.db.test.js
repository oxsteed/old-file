'use strict';

// Email-audit batch C11 (D-1027): the member-code resolver is pinned in
// both directions. A4 (D-1003) added the resolver and the classifier
// cases; no test resolved or rejected a code through the service itself.
//
// Explicit opt-in to the shared disposable synthetic database; never
// load .env. Synthetic users are tagged and never deleted (shared-DB user
// deletion is broken by the migration 514 no-delete RULE).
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

test('member code resolve DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('member code recipient resolution', () => {
  let pool;
  let credit;
  let customer;
  let code;

  beforeAll(async () => {
    pool = require('../db');
    credit = require('../services/oxsteedCreditService');
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled)
       VALUES ($1, $2, 'x', 'Member', 'Fixture', 'customer', TRUE, TRUE, TRUE)`,
      [id, `c11-member-${id}@example.invalid`],
    );
    customer = { id };
    code = await credit.getOrCreateMemberCode(id);
    expect(code).toMatch(/^[1-9]\d{7}$/);
  });

  test('a known member code resolves to the customer with a display name only', async () => {
    const resolved = await credit.resolveTransferRecipientByMemberCode(code);
    expect(resolved).toEqual({ customerId: customer.id, displayName: 'Member Fixture' });
    expect(JSON.stringify(resolved)).not.toContain('@example.invalid');
  });

  test('an unknown member code resolves to null, never a guessed recipient', async () => {
    // '00000000' has the right shape but can never be minted (member codes
    // start 1-9), so no row exists for it.
    expect(await credit.resolveTransferRecipientByMemberCode('00000000')).toBeNull();
    expect(await credit.resolveTransferRecipientByMemberCode('1234567')).toBeNull();
    expect(await credit.resolveTransferRecipientByMemberCode('123456789')).toBeNull();
  });

  test('a code minted for another customer resolves to that customer, not this one', async () => {
    const otherId = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled)
       VALUES ($1, $2, 'x', 'Other', 'Member', 'customer', TRUE, TRUE, TRUE)`,
      [otherId, `c11-other-${otherId}@example.invalid`],
    );
    const otherCode = await credit.getOrCreateMemberCode(otherId);
    expect(otherCode).not.toBe(code);
    const resolved = await credit.resolveTransferRecipientByMemberCode(otherCode);
    expect(resolved).toEqual({ customerId: otherId, displayName: 'Other Member' });
  });

  test('an inactive customer does not resolve', async () => {
    await pool.query('UPDATE users SET is_active = FALSE WHERE id = $1', [customer.id]);
    try {
      expect(await credit.resolveTransferRecipientByMemberCode(code)).toBeNull();
    } finally {
      await pool.query('UPDATE users SET is_active = TRUE WHERE id = $1', [customer.id]);
    }
    expect(await credit.resolveTransferRecipientByMemberCode(code)).toEqual(
      expect.objectContaining({ customerId: customer.id }),
    );
  });
});
