'use strict';

/**
 * Dec 1 audit batch (B9, D-1139): chat_proof_of_payments.business_id and
 * chat_agreements.business_id were UUID-typed in migration 534, but every
 * writer supplies an integer businesses.id and every reader treats the
 * value as one (assertBusinessAccess, postConversationMessage). The
 * credit-pay path silently stored NULL for integer ids; the manual POP
 * submit and agreement sharing fail outright on an integer. Migration
 * 20261202130100 retypes both columns BIGINT. This test applies 534 then
 * the fix in an isolated schema and proves an integer business id
 * round-trips on both tables.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const schema = `pop_bizid_${crypto.randomBytes(6).toString('hex')}`;
const url = process.env.STATEMENT_TEST_DATABASE_URL;
if (url) {
  const target = new URL(url);
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/credit_statement_test') {
    throw new Error('POP business_id fixtures require the disposable statement test database');
  }
  target.searchParams.set('options', `-c search_path=${schema},public`);
  process.env.STATEMENT_TEST_DATABASE_URL = target.toString();
  process.env.DATABASE_URL = target.toString();
}
jest.unmock('pg');
jest.unmock('../db');
const db = require('../db');

const describeDb = url ? describe : describe.skip;

function applyMigration(filename) {
  return db.query(fs.readFileSync(path.join(__dirname, '../migrations', filename), 'utf8'));
}

describeDb('POP + agreement business_id is an integer (Dec 1 batch B9)', () => {
  beforeAll(async () => {
    await db.query(`CREATE SCHEMA ${schema}`);
    await applyMigration('534_chat_pop_agreements_admin.sql');
    await applyMigration('20261202130100_proof_agreement_business_id_int.sql');
  });
  afterAll(async () => {
    await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await db.end();
  });

  test('both business_id columns are bigint after the fix', async () => {
    const { rows } = await db.query(
      `SELECT table_name, data_type FROM information_schema.columns
        WHERE table_schema = $1
          AND table_name IN ('chat_proof_of_payments', 'chat_agreements')
          AND column_name = 'business_id'
        ORDER BY table_name`,
      [schema],
    );
    expect(rows).toEqual([
      { table_name: 'chat_agreements', data_type: 'bigint' },
      { table_name: 'chat_proof_of_payments', data_type: 'bigint' },
    ]);
  });

  test('an integer business id round-trips on the proof row', async () => {
    const { rows } = await db.query(
      `INSERT INTO chat_proof_of_payments
         (conversation_id, business_id, helper_id, amount_cents, currency, status)
       VALUES ($1, $2, $3, 2500, 'USD', 'submitted')
       RETURNING business_id`,
      ['11111111-1111-4111-8111-111111111111', 42, '22222222-2222-4222-8222-222222222222'],
    );
    expect(Number(rows[0].business_id)).toBe(42);
  });

  test('an integer business id round-trips on the agreement row', async () => {
    const { rows } = await db.query(
      `INSERT INTO chat_agreements
         (conversation_id, business_id, helper_id, title, body_text, token)
       VALUES ($1, $2, $3, 'Terms', 'Body', 'tok-b9-0001')
       RETURNING business_id`,
      ['11111111-1111-4111-8111-111111111111', 77, '22222222-2222-4222-8222-222222222222'],
    );
    expect(Number(rows[0].business_id)).toBe(77);
  });

  test('the migration is idempotent on a second apply', async () => {
    await expect(
      applyMigration('20261202130100_proof_agreement_business_id_int.sql'),
    ).resolves.toBeDefined();
    const { rows } = await db.query(
      `SELECT data_type FROM information_schema.columns
        WHERE table_schema = $1 AND table_name = 'chat_proof_of_payments'
          AND column_name = 'business_id'`,
      [schema],
    );
    expect(rows[0].data_type).toBe('bigint');
  });
});
