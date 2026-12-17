'use strict';

/**
 * Global capabilities batch, slice C (D-1594..D-1603), database companion:
 * payout destinations end to end on a real, migrated PostgreSQL, and the
 * cooling rules after the bank-debit generalization. Proves:
 *   - a GB sort-code, DE IBAN, US routing and HT generic destination can
 *     be added and verified (micro-deposits) with the currency pinned to
 *     the destination country;
 *   - an unsupported country and a wrong currency fail closed at add
 *     time with the new codes and no row is stored;
 *   - the first payout to a verified global destination still waits out
 *     the cooling-off plus the 24 h security cool-down (D-1574), and a
 *     used destination pays at once;
 *   - a SEPA load cools for the full 168 h bank window (D-1598), not
 *     the 24-72 h card window: an 80-hour-old SEPA top-up still blocks,
 *     while an 80-hour-old card top-up does not.
 */

jest.unmock('pg');
jest.unmock('../utils/transaction');
const { disposableDatabaseOptIn } = require('./helpers/statementTestDatabase');

const database = disposableDatabaseOptIn('CREDIT_CASHOUT_TEST_DATABASE_URL');
if (database) {
  process.env.DATABASE_URL = 'postgresql://oxsteed:statement-test-password@127.0.0.1:5432/credit_statement_test';
  process.env.OXSTEED_BANK_PAYOUT_ENABLED = 'true';
  process.env.OXSTEED_BANK_PAYOUT_SOURCE_ACCOUNT = 'TEST-SOURCE-ACCOUNT';
}
const describeDatabase = database ? describe : describe.skip;

const crypto = require('crypto');

jest.setTimeout(180000);

test('slice C DB test requires an explicit disposable database opt-in', () => {
  expect(database === '' || database.includes('/credit_statement_test')).toBe(true);
});

describeDatabase('global payout destinations (slice C)', () => {
  let pool;
  let credit;
  let destinations;
  let cooling;
  let adminId;

  async function createUser(extra = {}) {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, country, didit_status, preferred_language)
       VALUES ($1, $2, 'synthetic-unusable', $3, $4, $5, $6, $7, $8)`,
      [id, `slicec-${id}@example.invalid`, extra.first || 'Jean', extra.last || 'Baptiste', extra.role || 'helper',
        extra.country || 'HT', extra.didit || null, extra.lang || 'ht']
    );
    return id;
  }

  async function addDestination(userId, input) {
    return destinations.addDestination({ user: { id: userId }, input });
  }

  // A valid DE IBAN for a random 10-digit account (bank 37040044):
  // brute-force the two check digits through the module's own check.
  function validDeIban(account10) {
    const formats = require('../services/creditPayoutDestinationFormats');
    for (let check = 2; check < 100; check += 1) {
      const iban = `DE${String(check).padStart(2, '0')}37040044${account10}`;
      if (formats.isValidIban(iban, 'DE')) return iban;
    }
    throw new Error('could not build a valid DE IBAN');
  }

  beforeAll(async () => {
    pool = require('../db');
    credit = require('../services/oxsteedCreditService');
    destinations = require('../services/creditPayoutDestinationService');
    cooling = require('../services/creditCompliance/creditCooling');
    adminId = await createUser({ role: 'super_admin', first: 'Admin', last: 'One', lang: 'en' });
  });

  afterAll(async () => {
    if (pool) await pool.end();
  });

  test('a GB, DE, US and HT destination can be added with the country currency', async () => {
    // Account numbers are unique per run: a repeated account is held for
    // review as a shared destination, by design. One user per case: the
    // live-destination cap is 3.
    const run = String(crypto.randomInt(10000000, 99999999));
    const deAccount = String(crypto.randomInt(1000000000, 9999999999));
    const cases = [
      { countryCode: 'GB', currencyCode: 'GBP', bankCode: '108800', accountNumber: run, last4: run.slice(-4), storedBankCode: '108800' },
      { countryCode: 'DE', currencyCode: 'EUR', bankCode: null, accountNumber: validDeIban(deAccount), last4: deAccount.slice(-4), storedBankCode: null },
      { countryCode: 'US', currencyCode: 'USD', bankCode: '021000021', accountNumber: run.slice(0, 9), last4: run.slice(-4), storedBankCode: '021000021' },
      { countryCode: 'HT', currencyCode: 'HTG', bankCode: 'BT01', accountNumber: `HT${run}12`, last4: `${run.slice(-2)}12`, storedBankCode: 'BT01' },
    ];
    for (const c of cases) {
      const userId = await createUser();
      const dest = await addDestination(userId, {
        countryCode: c.countryCode, currencyCode: c.currencyCode, holderName: 'Jean Baptiste',
        bankName: 'Banque Test', bankCode: c.bankCode, accountNumber: c.accountNumber, verificationMethod: 'micro_deposit',
      });
      expect(dest.status).toBe('pending_verification');
      expect(dest.country_code).toBe(c.countryCode);
      expect(dest.currency_code).toBe(c.currencyCode);
      expect(dest.account_last4).toBe(c.last4);
      const { rows: [stored] } = await pool.query(
        'SELECT bank_code, encrypted_details, user_id FROM credit_payout_destinations WHERE id = $1', [dest.id]);
      expect(stored.bank_code).toBe(c.storedBankCode);
      const details = destinations.decryptDetails(stored);
      expect(details.accountNumber).toBe(c.accountNumber.replace(/[\s-]/g, ''));
      if (c.storedBankCode) expect(details.bankCode).toBe(c.storedBankCode);
    }
  });

  test('an unsupported country and a wrong currency fail closed with no row stored', async () => {
    const userId = await createUser();
    await expect(addDestination(userId, {
      countryCode: 'KR', currencyCode: 'KRW', holderName: 'Jean Baptiste', bankName: 'Banque Test',
      bankCode: null, accountNumber: '1234567890', verificationMethod: 'micro_deposit',
    })).rejects.toMatchObject({ code: 'credit_payout_destination_unsupported' });
    await expect(addDestination(userId, {
      countryCode: 'DE', currencyCode: 'USD', holderName: 'Jean Baptiste', bankName: 'Banque Test',
      bankCode: null, accountNumber: 'DE89370400440532013000', verificationMethod: 'micro_deposit',
    })).rejects.toMatchObject({ code: 'credit_payout_destination_currency_mismatch' });
    await expect(addDestination(userId, {
      countryCode: 'GB', currencyCode: 'GBP', holderName: 'Jean Baptiste', bankName: 'Banque Test',
      bankCode: '10880', accountNumber: '00012345', verificationMethod: 'micro_deposit',
    })).rejects.toMatchObject({ code: 'validation_failed' });
    const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM credit_payout_destinations WHERE user_id = $1', [userId]);
    expect(Number(rows[0].n)).toBe(0);
  });

  test('a GB destination verifies by micro-deposit and its first payout waits out the cool-downs', async () => {
    const userId = await createUser();
    const accountNumber = String(crypto.randomInt(10000000, 99999999));
    const dest = await addDestination(userId, {
      countryCode: 'GB', currencyCode: 'GBP', holderName: 'Jean Baptiste', bankName: 'Banque Test',
      bankCode: '108800', accountNumber, verificationMethod: 'micro_deposit',
    });
    const { rows: instructions } = await pool.query(
      `SELECT amount_minor FROM credit_bank_payout_instructions WHERE destination_id = $1 AND purpose = 'micro_deposit' ORDER BY id`,
      [dest.id]
    );
    expect(instructions).toHaveLength(2);
    const amounts = instructions.map((r) => Number(r.amount_minor));
    const verified = await destinations.verifyDestination({
      user: { id: userId }, destinationId: dest.id, amounts: [amounts[1], amounts[0]],
    });
    expect(verified.status).toBe('verified');
    expect(new Date(verified.cooling_off_until).getTime()).toBeGreaterThan(Date.now());

    // First payout: cooling-off (3 days) and the 24 h security cool-down
    // both apply, so the destination is not payable yet.
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const first = await destinations.loadPayableDestination(client, {
        userId, destinationId: dest.id, currency: 'GBP', countryCode: 'GB',
      });
      expect(first.firstPayout).toBe(true);
      expect(new Date(first.availableAt).getTime()).toBeGreaterThan(Date.now());
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }

    // After the first payout, the same destination pays at once.
    await pool.query('UPDATE credit_payout_destinations SET first_payout_at = NOW(), cooling_off_until = NOW() - INTERVAL \'1 day\' WHERE id = $1', [dest.id]);
    const client2 = await pool.connect();
    try {
      await client2.query('BEGIN');
      const again = await destinations.loadPayableDestination(client2, {
        userId, destinationId: dest.id, currency: 'GBP', countryCode: 'GB',
      });
      expect(again.firstPayout).toBe(false);
      expect(new Date(again.availableAt).getTime()).toBeLessThanOrEqual(Date.now() + 1000);
      await client2.query('ROLLBACK');
    } finally {
      client2.release();
    }
  });

  describe('bank cooling covers every bank debit (D-1598)', () => {
    async function setupCustomer({ methodType, ageHours, amount = 10000, currency = 'EUR' }) {
      const customerId = await createUser({ role: 'customer' });
      // Fund the wallet through the journal: new ledger accounts must
      // start empty (migration 491 trigger), so a direct balance insert
      // is refused.
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const wallet = await credit.ensureAccount(client, { accountType: 'customer_wallet', customerId, currencyCode: currency });
        const treasury = await credit.ensureAccount(client, { accountType: 'platform_treasury', currencyCode: currency });
        await credit.postJournalTransaction(client, {
          transactionType: 'load', debitAccountId: treasury.id, creditAccountId: wallet.id, amountCents: amount,
          currencyCode: currency, idempotencyKey: `slicec-load-${customerId}`, actorType: 'admin', actorUserId: adminId,
          reason: 'test funding', description: 'test funding', referenceType: 'test', referenceId: customerId,
        });
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
      await pool.query(
        `INSERT INTO oxsteed_credit_topups (customer_id, amount_cents, currency_code, status, idempotency_key, expires_at, payment_method_type, updated_at)
         VALUES ($1, $2, $3, 'completed', $4, NOW() + INTERVAL '1 day', $5, NOW() - ($6::int * INTERVAL '1 hour'))`,
        [customerId, amount, currency, `slicec-cooling-${customerId}`, methodType, Math.round(ageHours)]
      );
      return customerId;
    }

    test('a fresh SEPA load cools for 168 h', async () => {
      const customerId = await setupCustomer({ methodType: 'sepa_debit', ageHours: 0 });
      const { coolingCents, freeAt } = await cooling.coolingAmount(pool, { customerId, currencyCode: 'EUR', tier: 'starter' });
      expect(coolingCents).toBe(10000);
      const hoursOut = (new Date(freeAt).getTime() - Date.now()) / 3600e3;
      expect(hoursOut).toBeGreaterThan(160);
      expect(hoursOut).toBeLessThanOrEqual(168);
      await expect(cooling.assertLoadCooled(pool, { customerId, amountCents: 10000, currencyCode: 'EUR' }))
        .rejects.toMatchObject({ code: 'credit_recent_load_cooling' });
    });

    test('an 80-hour-old SEPA load still cools; an 80-hour-old card load does not', async () => {
      const sepaId = await setupCustomer({ methodType: 'sepa_debit', ageHours: 80 });
      await expect(cooling.assertLoadCooled(pool, { customerId: sepaId, amountCents: 10000, currencyCode: 'EUR' }))
        .rejects.toMatchObject({ code: 'credit_recent_load_cooling' });
      const cardId = await setupCustomer({ methodType: 'card', ageHours: 80 });
      await expect(cooling.assertLoadCooled(pool, { customerId: cardId, amountCents: 10000, currencyCode: 'EUR' }))
        .resolves.toBeUndefined();
      const { coolingCents } = await cooling.coolingAmount(pool, { customerId: cardId, currencyCode: 'EUR', tier: 'starter' });
      expect(coolingCents).toBe(0);
    });

    test('an ACH load still cools for 168 h (behavior unchanged)', async () => {
      const customerId = await setupCustomer({ methodType: 'us_bank_account', ageHours: 0, currency: 'USD' });
      const { coolingCents, freeAt } = await cooling.coolingAmount(pool, { customerId, currencyCode: 'USD', tier: 'starter' });
      expect(coolingCents).toBe(10000);
      const hoursOut = (new Date(freeAt).getTime() - Date.now()) / 3600e3;
      expect(hoursOut).toBeGreaterThan(160);
      expect(hoursOut).toBeLessThanOrEqual(168);
    });
  });
});
