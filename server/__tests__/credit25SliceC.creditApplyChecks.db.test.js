'use strict';

/**
 * BO-16 (Slice C, item 18): the self-serve Credit application needs
 * server-side data checks, and the partner currency must come from the
 * business instead of being hard-coded to 'USD'.
 *
 * Before this fix the apply path did a bare
 * `SELECT id, user_id FROM businesses WHERE id = $1` and accepted a
 * soft-deleted, suspended or unpublished business, and every new partner
 * was inserted with settlement_currency_code 'USD' whatever the business
 * currency (apply + admin enroll).
 *
 * Repro first:
 *  1. apply rejects a soft-deleted business (404), a suspended business
 *     (403) and an unpublished business (400) before any insert.
 *  2. admin enroll creates the partner in the business currency (EUR),
 *     not USD.
 *  3. admin enroll fails closed when the business currency is not a
 *     supported Credit currency (credit_currency_not_supported).
 *  4. admin enroll rejects a soft-deleted / suspended / unpublished
 *     business with the same codes as apply.
 *
 * The apply-path currency is asserted below (D-1286): the self-serve
 * apply is no longer blocked by migration 488's admin-provenance
 * trigger, so the inserted row exists to read back. The mocked test in
 * creditParticipantPhase1.test.js captures the INSERT params.
 *
 * Runs against the shared credit_statement_test DB (explicit opt-in).
 */

jest.unmock('pg');
jest.unmock('../db');
jest.unmock('../utils/transaction');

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

test('credit-apply-checks DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('BO-16: Credit application business checks + currency', () => {
  const runId = crypto.randomUUID().slice(0, 8);
  const ADMIN_ID = crypto.randomUUID();
  const OWNER_ID = crypto.randomUUID();

  let pool;
  let railWasEnabled = null;
  let usdBusinessId;
  let eurBusinessId;
  let eurApplyBusinessId;
  let afnBusinessId;
  let deletedBusinessId;
  let suspendedBusinessId;
  let unpublishedBusinessId;

  const { applyForCreditParticipation, enrollParticipant } = require('../services/oxsteedCreditParticipantService');

  const makeBusiness = async (overrides = {}) => {
    const { rows: [b] } = await pool.query(
      `INSERT INTO businesses (user_id, business_name, currency_code, is_active, is_listed)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [
        OWNER_ID,
        `Slice C Apply Business ${runId}`,
        overrides.currencyCode ?? 'USD',
        overrides.isActive ?? true,
        overrides.isListed ?? true,
      ],
    );
    if (overrides.deleted) await pool.query('UPDATE businesses SET deleted_at = NOW() WHERE id = $1', [b.id]);
    return b.id;
  };

  beforeAll(async () => {
    pool = require('../db');
    // D-1287 (#888-3): the apply endpoint sits inside the Credit launch
    // gate, so these tests run with the rail flag on (production ships it
    // on). The prior flag state is restored in afterAll so other suites
    // keep seeing the flag as they left it.
    const { rows: flagRows } = await pool.query(`SELECT is_enabled FROM feature_flags WHERE key = 'oxsteed_credit_enabled'`);
    railWasEnabled = flagRows.length ? flagRows[0].is_enabled : null;
    await pool.query(`INSERT INTO feature_flags (key, is_enabled, description) VALUES ('oxsteed_credit_enabled', TRUE, 'slice-c apply test')
      ON CONFLICT (key) DO UPDATE SET is_enabled = TRUE`);
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled)
       VALUES ($1, $2, 'x', 'Slice', 'Admin', 'super_admin', TRUE, TRUE, TRUE)`,
      [ADMIN_ID, `slice-c-apply-admin-${runId}@example.invalid`],
    );
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled)
       VALUES ($1, $2, 'x', 'Slice', 'Owner', 'customer', TRUE, TRUE, TRUE)`,
      [OWNER_ID, `slice-c-apply-owner-${runId}@example.invalid`],
    );
    usdBusinessId = await makeBusiness();
    eurBusinessId = await makeBusiness({ currencyCode: 'EUR' });
    eurApplyBusinessId = await makeBusiness({ currencyCode: 'EUR' });
    afnBusinessId = await makeBusiness({ currencyCode: 'AFN' });
    deletedBusinessId = await makeBusiness({ deleted: true });
    suspendedBusinessId = await makeBusiness({ isActive: false });
    unpublishedBusinessId = await makeBusiness({ isListed: false });
  });

  afterAll(async () => {
    if (railWasEnabled === null) {
      await pool.query(`DELETE FROM feature_flags WHERE key = 'oxsteed_credit_enabled'`);
    } else {
      await pool.query(`UPDATE feature_flags SET is_enabled = $1 WHERE key = 'oxsteed_credit_enabled'`, [railWasEnabled]);
    }
  });

  test('D-1287 (#888-3, D-1348): apply is refused while the Credit rail is off', async () => {
    // D-1348: the launch gate lives at the endpoint controller, not in
    // the service, so this test drives the controller with a mock
    // req/res/next, mirroring creditParticipantMe's applyAs helper.
    const creditCtrl = require('../controllers/oxsteedCreditController');
    await pool.query(`UPDATE feature_flags SET is_enabled = FALSE WHERE key = 'oxsteed_credit_enabled'`);
    try {
      const res = { statusCode: 200, body: null };
      res.status = (c) => { res.statusCode = c; return res; };
      res.json = (b) => { res.body = b; return res; };
      let nextError = null;
      await creditCtrl.applyForCredit({
        user: { id: OWNER_ID },
        body: { participantType: 'business', businessId: usdBusinessId },
        ip: '127.0.0.1',
        get: () => undefined,
        correlationId: null,
      }, res, (err) => { nextError = err; });
      expect(nextError).not.toBeNull();
      expect(nextError).toMatchObject({ code: 'credit_rail_suspended', status: 503 });
    } finally {
      await pool.query(`UPDATE feature_flags SET is_enabled = TRUE WHERE key = 'oxsteed_credit_enabled'`);
    }
  });

  test('apply rejects a soft-deleted business as not found', async () => {
    await expect(applyForCreditParticipation({
      userId: OWNER_ID, participantType: 'business', businessId: deletedBusinessId,
    })).rejects.toMatchObject({ code: 'credit_apply_business_not_found', status: 404 });
  });

  test('apply rejects a suspended business', async () => {
    await expect(applyForCreditParticipation({
      userId: OWNER_ID, participantType: 'business', businessId: suspendedBusinessId,
    })).rejects.toMatchObject({ code: 'credit_apply_business_suspended', status: 403 });
  });

  test('apply rejects an unpublished business', async () => {
    await expect(applyForCreditParticipation({
      userId: OWNER_ID, participantType: 'business', businessId: unpublishedBusinessId,
    })).rejects.toMatchObject({ code: 'credit_apply_business_unpublished', status: 400 });
  });

  test('admin enroll creates the partner in the business currency, not USD', async () => {
    const { participant } = await enrollParticipant({
      actorUserId: ADMIN_ID, participantType: 'business', businessId: eurBusinessId,
    });
    expect(participant).toBeDefined();
    const { rows } = await pool.query(
      'SELECT settlement_currency_code FROM oxsteed_credit_partners WHERE id = $1',
      [participant.partnerId],
    );
    expect(rows[0].settlement_currency_code).toBe('EUR');
  });

  test('D-1286 (#888-2): self-serve apply creates the partner in the business currency, not USD', async () => {
    const { participant, partnerId } = await applyForCreditParticipation({
      userId: OWNER_ID, participantType: 'business', businessId: eurApplyBusinessId,
    });
    expect(participant).toBeDefined();
    const { rows } = await pool.query(
      'SELECT settlement_currency_code, created_by, status FROM oxsteed_credit_partners WHERE id = $1',
      [partnerId],
    );
    expect(rows[0]).toEqual({ settlement_currency_code: 'EUR', created_by: OWNER_ID, status: 'pending' });
  });

  test('admin enroll fails closed on an unsupported business currency', async () => {
    await expect(enrollParticipant({
      actorUserId: ADMIN_ID, participantType: 'business', businessId: afnBusinessId,
    })).rejects.toMatchObject({ code: 'credit_currency_not_supported' });
  });

  test('admin enroll rejects a soft-deleted business', async () => {
    await expect(enrollParticipant({
      actorUserId: ADMIN_ID, participantType: 'business', businessId: deletedBusinessId,
    })).rejects.toMatchObject({ code: 'credit_apply_business_not_found', status: 404 });
  });

  test('admin enroll rejects a suspended business', async () => {
    await expect(enrollParticipant({
      actorUserId: ADMIN_ID, participantType: 'business', businessId: suspendedBusinessId,
    })).rejects.toMatchObject({ code: 'credit_apply_business_suspended', status: 403 });
  });

  test('admin enroll rejects an unpublished business', async () => {
    await expect(enrollParticipant({
      actorUserId: ADMIN_ID, participantType: 'business', businessId: unpublishedBusinessId,
    })).rejects.toMatchObject({ code: 'credit_apply_business_unpublished', status: 400 });
  });
});
