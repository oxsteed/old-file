'use strict';
const { fixtureContactParams } = require('./helpers/canonicalFixtureContact');

// Email-audit batch C2 (D-1019): One Truth shows OxSteed Credit on the
// pair: account (last-4 only), cards, holds, cash-outs, disputes, and
// sanctions hits, plus a scoped Credit rollup in stats. No full account
// or card number ever leaves the server on this endpoint.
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
const express = require('express');
const request = require('supertest');

jest.setTimeout(60000);

test('one truth credit section DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('one truth credit section', () => {
  let pool;
  let app;
  let caller;
  let u1;
  let u2;
  let partnerId;
  let agreementId;
  let account1;
  let account2;
  let holdId;
  let card1;
  let cashoutId;
  let disputeId;
  const pairKey = () => [u1.id, u2.id].sort().join(':');

  const tokenFor = (user) => require('../middleware/auth').generateTokens(user).accessToken;
  const auth = (call, user) => call.set('Authorization', `Bearer ${tokenFor(user)}`);
  const getSuspects = () => auth(request(app).get('/api/admin/one-truth/suspects'), caller).query({ limit: 100 });
  const findPair = async () => {
    const res = await getSuspects();
    expect(res.status).toBe(200);
    return (res.body.pairs || []).find((p) => p.pairKey === pairKey());
  };

  async function makeUser(firstName, fields = {}) {
    const id = crypto.randomUUID();
    const email = `c2-${id}@example.invalid`;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active,
                          phone, phone_number, totp_enabled, email_encrypted, email_blind_index, phone_encrypted, phone_blind_index)
       VALUES ($1, $2, 'x', $3, 'Fixture', 'customer', TRUE, TRUE, $4, $5, TRUE, $6, $7, $8, $9)`,
      [id, email, firstName, fields.phone ?? null, fields.phone_number ?? null,
        ...fixtureContactParams(id, email, fields.phone ?? null)],
    );
    return { id, email };
  }

  // Random per run: account numbers are unique, and fixture rows from
  // earlier runs stay in the shared DB.
  const acctNo1 = `8${String(Math.floor(100000000 + Math.random() * 900000000))}`;
  const acctNo2 = `8${String(Math.floor(100000000 + Math.random() * 900000000))}`;

  beforeAll(async () => {
    pool = require('../db');
    app = express();
    app.use(express.json());
    app.use('/api/admin/one-truth', require('../routes/oneTruth'));
    app.use(require('../middleware/errorHandler').errorHandler);
    caller = await makeUser('Caller');
    await pool.query("UPDATE users SET role = 'super_admin' WHERE id = $1", [caller.id]);
    const pairDigits = `555${String(Math.floor(1000000 + Math.random() * 9000000))}`;
    u1 = await makeUser('CreditOne', { phone: `+1 ${pairDigits}` });
    u2 = await makeUser('CreditTwo', { phone_number: `1${pairDigits}` });
    // Migration 488 guard: partner rows require an active administrator creator.
    const partner = await pool.query(
      'INSERT INTO oxsteed_credit_partners (status, settlement_currency_code, created_by) VALUES ($1, $2, $3) RETURNING id',
      ['active', 'USD', caller.id],
    );
    partnerId = partner.rows[0].id;
    const agreement = await pool.query(
      `INSERT INTO oxsteed_credit_partner_agreements (partner_id, version, status, starts_at, created_by, approved_by)
       VALUES ($1, 1, 'active', NOW(), $2, $2) RETURNING id`,
      [partnerId, caller.id],
    );
    agreementId = agreement.rows[0].id;
    // Accounts start with an empty ledger (ledger-write guard): create
    // through the service, stamp the (random) account number, then fund
    // the wallet with a journal load from treasury.
    const credit = require('../services/oxsteedCreditService');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const wallet1 = await credit.ensureAccount(client, { accountType: 'customer_wallet', customerId: u1.id, currencyCode: 'USD' });
      const wallet2 = await credit.ensureAccount(client, { accountType: 'customer_wallet', customerId: u2.id, currencyCode: 'USD' });
      const treasury = await credit.ensureAccount(client, { accountType: 'platform_treasury', currencyCode: 'USD' });
      await client.query('UPDATE oxsteed_credit_accounts SET account_number = $2 WHERE id = $1', [wallet1.id, acctNo1]);
      await client.query('UPDATE oxsteed_credit_accounts SET account_number = $2 WHERE id = $1', [wallet2.id, acctNo2]);
      await credit.postJournalTransaction(client, {
        transactionType: 'load', debitAccountId: treasury.id, creditAccountId: wallet1.id,
        amountCents: 12345, currencyCode: 'USD', idempotencyKey: `c2-load-${u1.id}`,
        actorType: 'admin', actorUserId: caller.id, reason: 'c2 test funding',
        description: 'c2 test funding', referenceType: 'test', referenceId: u1.id,
      });
      await client.query('COMMIT');
      account1 = wallet1.id;
      account2 = wallet2.id;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    const card = await pool.query(
      `INSERT INTO oxsteed_credit_cards (customer_id, account_id, card_type, status, credential_hash, credential_last4)
       VALUES ($1, $2, 'virtual', 'active', $3, '4242') RETURNING id`,
      [u1.id, account1, crypto.randomBytes(32).toString('hex')],
    );
    card1 = card.rows[0].id;
    // Hold inserted directly (reservation-guard pattern) with the matching
    // reserved-cents bump in the SAME transaction: the 755 guard triggers
    // are deferred to commit, so the insert and the bump must commit
    // together or the guard fires.
    const holdClient = await pool.connect();
    try {
      await holdClient.query('BEGIN');
      const hold = await holdClient.query(
        `INSERT INTO oxsteed_credit_holds (account_id, customer_id, partner_id, agreement_id, amount_cents, currency_code, status, idempotency_key, expires_at, created_by)
         VALUES ($1, $2, $3, $4, 2500, 'USD', 'active', $5, NOW() + INTERVAL '1 hour', $2) RETURNING id`,
        [account1, u1.id, partnerId, agreementId, `c2-hold-${u1.id}`],
      );
      holdId = hold.rows[0].id;
      await holdClient.query('UPDATE oxsteed_credit_accounts SET reserved_cents = reserved_cents + 2500 WHERE id = $1', [account1]);
      await holdClient.query('COMMIT');
    } catch (error) {
      await holdClient.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      holdClient.release();
    }
    const cashout = await pool.query(
      `INSERT INTO credit_cashout_requests (user_id, credit_partner_id, country_code, partner_name, amount_minor, currency, destination_ref, status, available_at, idempotency_key, partner_idempotency_key)
       VALUES ($1, $2, 'US', 'TestPartner', 1000, 'USD', 'dest-1', 'requested', NOW(), $3, $4) RETURNING id`,
      [u1.id, partnerId, `c2-cashout-${u1.id}`, `c2-partner-${u1.id}`],
    );
    cashoutId = cashout.rows[0].id;
    const dispute = await pool.query(
      `INSERT INTO credit_cashout_disputes (cashout_id, user_id, description, status, acknowledge_due_at, resolution_due_at, idempotency_key)
       VALUES ($1, $2, 'c2 dispute', 'open', NOW() + INTERVAL '1 day', NOW() + INTERVAL '2 days', $3) RETURNING id`,
      [cashoutId, u1.id, `c2-dispute-${u1.id}`],
    );
    disputeId = dispute.rows[0].id;
    await pool.query(
      `INSERT INTO credit_sanctions_screening_requests (subject_type, subject_id, reason, outcome, processed_at)
       VALUES ('customer', $1, 'signup', 'hit', NOW())`,
      [u1.id],
    );
  });

  afterAll(async () => {
    // Holds are append-only (migration 469: no DELETE). Release the hold
    // the service way (status 'released' + reserved-cents release) in one
    // transaction so the deferred 755 guard stays satisfied.
    const holdClient = await pool.connect();
    try {
      await holdClient.query('BEGIN');
      await holdClient.query(
        `UPDATE oxsteed_credit_holds SET status = 'released', released_at = NOW(), released_by = $2, release_actor_type = 'admin', release_reason = 'c2 test teardown' WHERE id = $1`,
        [holdId, caller.id],
      );
      await holdClient.query('UPDATE oxsteed_credit_accounts SET reserved_cents = reserved_cents - 2500 WHERE id = $1 AND reserved_cents >= 2500', [account1]);
      await holdClient.query('COMMIT');
    } catch (error) {
      await holdClient.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      holdClient.release();
    }
    await pool.query('DELETE FROM oxsteed_credit_cards WHERE id = $1', [card1]);
    await pool.query("DELETE FROM oxsteed_credit_cards WHERE customer_id = $1 AND credential_last4 = '4242'", [u2.id]);
    await pool.query('DELETE FROM credit_cashout_disputes WHERE id = $1', [disputeId]);
    await pool.query('DELETE FROM credit_cashout_requests WHERE id = $1', [cashoutId]);
    // Funded accounts stay: the ledger-write guard forbids deleting an
    // account with entries. The released hold still references the
    // agreement and partner (RESTRICT), so they stay as fixture rows too.
    await pool.query("DELETE FROM credit_sanctions_screening_requests WHERE subject_type = 'customer' AND subject_id = $1", [u1.id]);
  });

  test('the pair carries the per-user credit summary, last-4 only', async () => {
    const pair = await findPair();
    expect(pair).toBeDefined();
    const first = pair.userA.id === u1.id ? pair.userA : pair.userB;
    const second = pair.userA.id === u1.id ? pair.userB : pair.userA;
    expect(first.credit.hasAccount).toBe(true);
    expect(first.credit.accounts[0].accountNumberLast4).toBe(acctNo1.slice(-4));
    expect(first.credit.accounts[0].balanceCents).toBe(12345);
    expect(first.credit.cards).toBe(1);
    expect(first.credit.activeCards).toBe(1);
    expect(first.credit.cardLast4s).toEqual(['4242']);
    expect(first.credit.activeHolds).toBe(1);
    expect(first.credit.activeHoldCents).toBe(2500);
    expect(first.credit.cashouts).toBe(1);
    expect(first.credit.openCashouts).toBe(1);
    expect(first.credit.openDisputes).toBe(1);
    expect(first.credit.sanctionsHits).toBe(1);
    // No full account or card number is served.
    expect(JSON.stringify(pair)).not.toContain(acctNo1);
    expect(second.credit.hasAccount).toBe(true);
    expect(second.credit.accounts[0].accountNumberLast4).toBe(acctNo2.slice(-4));
    expect(second.credit.sanctionsHits).toBe(0);
    expect(second.credit.openDisputes).toBe(0);
    // Different accounts, different cards: no shared-credit match.
    expect(pair.creditShared.sharedAccount).toBe(false);
    expect(pair.creditShared.sharedCardLast4s).toEqual([]);
    expect(pair.creditShared.bothSanctioned).toBe(false);
    expect(pair.evidenceMatches.adminOneTruthEvidenceCreditAccount).toBe(false);
    expect(pair.evidenceMatches.adminOneTruthEvidenceCreditCard).toBe(false);
  });

  test('a shared card last-4 flags the pair', async () => {
    await pool.query(
      `INSERT INTO oxsteed_credit_cards (customer_id, account_id, card_type, status, credential_hash, credential_last4)
       VALUES ($1, $2, 'virtual', 'active', $3, '4242')`,
      [u2.id, account2, crypto.randomBytes(32).toString('hex')],
    );
    const pair = await findPair();
    expect(pair).toBeDefined();
    expect(pair.creditShared.sharedCardLast4s).toEqual(['4242']);
    expect(pair.evidenceMatches.adminOneTruthEvidenceCreditCard).toBe(true);
  });

  test('stats carries the scoped credit rollup', async () => {
    const res = await auth(request(app).get('/api/admin/one-truth/stats'), caller);
    expect(res.status).toBe(200);
    const credit = res.body.sections.credit;
    expect(credit).toBeDefined();
    expect(credit.totalWallets).toBeGreaterThanOrEqual(2);
    const usd = (credit.balanceByCurrency || []).find((row) => row.currency === 'USD');
    expect(usd).toBeDefined();
    expect(usd.amountCents).toBeGreaterThanOrEqual(12845);
    expect(credit.activeHolds).toBeGreaterThanOrEqual(1);
    expect(credit.openCashouts).toBeGreaterThanOrEqual(1);
    expect(credit.openDisputes).toBeGreaterThanOrEqual(1);
    expect(credit.sanctionsHits).toBeGreaterThanOrEqual(1);
  });
});
