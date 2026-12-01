'use strict';

// Email-audit batch B8 (D-1015): the Didit provider falls back to manual
// review ONLY after Didit is unavailable (provider unconfigured) or has
// already failed for the customer. Otherwise the customer gets a didit
// pending result pointing at /verify-identity, with no manual-review row
// opened.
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

test('credit didit-first fallback DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('credit didit-first fallback', () => {
  let pool;
  let service;
  const customers = [];
  const originalDiditKey = process.env.DIDIT_API_KEY;

  async function makeCustomer(diditStatus = null) {
    const id = crypto.randomUUID();
    const email = `b8-${id}@example.invalid`;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, didit_status)
       VALUES ($1, $2, 'x', 'B8', 'Fixture', 'customer', TRUE, TRUE, $3)`,
      [id, email, diditStatus],
    );
    customers.push(id);
    return id;
  }

  async function manualRowCount(customerId) {
    const { rows } = await pool.query(
      "SELECT COUNT(*)::int AS n FROM oxsteed_credit_identity_verifications WHERE customer_id = $1 AND provider = 'manual_review'",
      [customerId],
    );
    return rows[0].n;
  }

  beforeAll(async () => {
    pool = require('../db');
    service = require('../services/identityVerificationService');
  });

  afterAll(async () => {
    process.env.DIDIT_API_KEY = originalDiditKey;
    if (originalDiditKey === undefined) delete process.env.DIDIT_API_KEY;
    for (const id of customers) {
      await pool.query('DELETE FROM oxsteed_credit_identity_verifications WHERE customer_id = $1', [id]);
      await pool.query("DELETE FROM identity_verifications WHERE user_id = $1 AND provider = 'didit'", [id]);
    }
  });

  test('no Didit history and Didit configured: didit pending with a next step, no manual review', async () => {
    process.env.DIDIT_API_KEY = 'test-didit-key';
    const customerId = await makeCustomer();
    const result = await service.requestIdentityVerification({ customerId, requestedTier: 2, providerName: 'didit' });
    expect(result.provider).toBe('didit');
    expect(result.status).toBe('pending');
    expect(result.nextStep).toBe('/verify-identity');
    expect(result.verificationId).toBeNull();
    expect(await manualRowCount(customerId)).toBe(0);
  });

  test('no Didit history and Didit unconfigured: manual review opens', async () => {
    delete process.env.DIDIT_API_KEY;
    const customerId = await makeCustomer();
    const result = await service.requestIdentityVerification({ customerId, requestedTier: 2, providerName: 'didit' });
    expect(result.provider).toBe('manual_review');
    expect(result.status).toBe('pending');
    expect(result.verificationId).toBeTruthy();
    expect(await manualRowCount(customerId)).toBe(1);
  });

  test('a failed Didit attempt falls back to manual review even when Didit is configured', async () => {
    process.env.DIDIT_API_KEY = 'test-didit-key';
    const customerId = await makeCustomer('failed');
    const { getOrMintEntityId } = require('../lib/entityIds');
    const personPublicId = await getOrMintEntityId(pool, 'person', customerId);
    await pool.query(
      `INSERT INTO identity_verifications (user_id, person_public_id, provider, provider_session_id, status)
       VALUES ($1, $2, 'didit', $3, 'failed')`,
      [customerId, personPublicId, `sess-${customerId}`],
    );
    const result = await service.requestIdentityVerification({ customerId, requestedTier: 2, providerName: 'didit' });
    expect(result.provider).toBe('manual_review');
    expect(result.status).toBe('pending');
    expect(await manualRowCount(customerId)).toBe(1);
  });

  test('a Didit session in flight stays didit pending with no manual review', async () => {
    process.env.DIDIT_API_KEY = 'test-didit-key';
    const customerId = await makeCustomer('pending');
    const result = await service.requestIdentityVerification({ customerId, requestedTier: 2, providerName: 'didit' });
    expect(result.provider).toBe('didit');
    expect(result.status).toBe('pending');
    expect(result.reason).toBe('didit_in_progress');
    expect(result.nextStep).toBe('/verify-identity');
    expect(await manualRowCount(customerId)).toBe(0);
  });
});
