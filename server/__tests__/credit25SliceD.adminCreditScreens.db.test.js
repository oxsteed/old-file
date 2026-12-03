'use strict';

/**
 * RC-23 (Slice D, item 21): the admin Credit screens hide errors and show
 * raw ids.
 *
 * - PartnersPage swallowed a failed participant fetch into an empty list
 *   (`.catch(() => ({ data: { participants: [] } }))`) and stopped at
 *   limit 200 with no pagination. The list endpoint must return a
 *   pagination object (total / hasMore / nextOffset) so the page can page
 *   past 200, and the page must surface a load error instead of an empty
 *   list (client assertion in creditAdminLocalization / page source).
 * - SettlementsPage showed approvedBy as a raw admin id. listSettlements
 *   must resolve it to the approver's name (approvedByName), falling back
 *   to the id when the admin row is gone.
 *
 * Runs against the shared credit_statement_test DB (explicit opt-in, same
 * pattern as credit25SliceA.settlementBusinessPartner.db.test.js).
 * Fixtures are run-scoped and left in place; synthetic users are never
 * deleted (migration 514 no-delete RULE).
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

test('admin credit screens DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('RC-23: participant pagination and settlement approver names', () => {
  const runId = crypto.randomUUID().slice(0, 8);
  const adminId = crypto.randomUUID();

  let pool;
  let businessId;
  let partnerId;
  let agreementId;
  let settlementId;
  const participantIds = [];

  const { listAdminParticipants } = require('../controllers/oxsteedCreditController');
  const { listSettlements } = require('../services/oxsteedCreditAdminService');

  async function seedBusiness(name) {
    const { rows: [business] } = await pool.query(
      `INSERT INTO businesses(user_id, business_name, is_primary, is_active, is_listed)
       VALUES($1, $2, FALSE, TRUE, FALSE) RETURNING id`,
      [adminId, name],
    );
    return business.id;
  }

  async function seedParticipant({ participantType, businessId: bizId, userId = null, status = 'pending' }) {
    const { rows: [partner] } = await pool.query(
      `INSERT INTO oxsteed_credit_partners (restaurant_id, business_id, settlement_currency_code, notes, created_by, status)
       VALUES (NULL, $1, 'USD', NULL, $2, 'pending') RETURNING id`,
      [bizId, adminId],
    );
    const { rows: [participant] } = await pool.query(
      `INSERT INTO credit_participants
         (partner_id, participant_type, restaurant_id, business_id, user_id, status, didit_verified, didit_verified_at, allowed_surfaces, notes)
       VALUES ($1, $2, NULL, $3, $4::uuid, $5, FALSE, NULL, '{}'::text[], NULL) RETURNING *`,
      [partner.id, participantType, bizId, userId, status],
    );
    return participant;
  }

  function fakeRes() {
    const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; } };
    return res;
  }

  beforeAll(async () => {
    pool = require('../db');
    await pool.query(
      `INSERT INTO users(id, email, password_hash, first_name, last_name, display_name_preference, role, email_verified, is_active, id_verified, identity_verified, didit_enforcement_required, didit_status, terms_accepted, terms_accepted_at, terms_version)
       VALUES($1, $2, 'x', 'Ada', 'Approver', 'full_name', 'super_admin', TRUE, TRUE, TRUE, TRUE, FALSE, 'verified', TRUE, NOW(), 'slice-d-test')`,
      [adminId, `slice-d-approver-${runId}@example.invalid`],
    );
    const { rows: [business] } = await pool.query(
      `INSERT INTO businesses(user_id, business_name, is_primary, is_active, is_listed)
       VALUES($1, $2, FALSE, TRUE, FALSE) RETURNING id`,
      [adminId, `Slice D Business ${runId}`],
    );
    businessId = business.id;
    for (let i = 0; i < 3; i += 1) {
      const participant = await seedParticipant({
        participantType: 'business',
        businessId: await seedBusiness(`Slice D Business ${runId}-${i}`),
      });
      participantIds.push(participant.id);
    }
    const { rows: [partner] } = await pool.query(
      `INSERT INTO oxsteed_credit_partners (restaurant_id, business_id, settlement_currency_code, status, created_by)
       VALUES (NULL, $1, 'USD', 'active', $2) RETURNING id`,
      [businessId, adminId],
    );
    partnerId = partner.id;
    const { rows: [agreement] } = await pool.query(
      `INSERT INTO oxsteed_credit_partner_agreements (partner_id, version, status, starts_at, ends_at, approved_by, created_by)
       VALUES ($1, 1, 'active', '2026-01-01T00:00:00Z', '2027-01-01T00:00:00Z', $2, $2) RETURNING id`,
      [partnerId, adminId],
    );
    agreementId = agreement.id;
    const { rows: [settlement] } = await pool.query(
      `INSERT INTO oxsteed_credit_settlements
         (partner_id, agreement_id, currency_code, period_start, period_end, gross_cents, refund_cents, fee_cents, net_cents, status, idempotency_key, approved_by, creation_reason, creation_request_hash, created_by)
       VALUES ($1, $2, 'USD', '2026-09-01T00:00:00Z', '2026-10-01T00:00:00Z', 5000, 0, 0, 5000, 'approved', $3, $4, 'Slice D RC-23 fixture settlement', $5, $4) RETURNING id`,
      [partnerId, agreementId, `slice-d-settle-${runId}`, adminId, crypto.createHash('sha256').update(`slice-d-settle-${runId}`).digest('hex')],
    );
    settlementId = settlement.id;
  });

  afterAll(async () => { await pool.end(); });

  test('participant list returns a pagination object past the first page', async () => {
    // Search is run-scoped (business names carry the run id), so the
    // total is exactly the three seeded participants even though the
    // shared test DB accumulates fixtures from other suites.
    const search = `Slice D Business ${runId}-`;
    const first = fakeRes();
    await listAdminParticipants({ query: { limit: '2', offset: '0', search } }, first, (err) => { throw err; });
    expect(first.body.participants).toHaveLength(2);
    expect(first.body.pagination).toBeTruthy();
    expect(first.body.pagination.total).toBe(3);
    expect(first.body.pagination.hasMore).toBe(true);
    expect(first.body.pagination.nextOffset).toBe(2);

    const second = fakeRes();
    await listAdminParticipants({ query: { limit: '2', offset: '2', search } }, second, (err) => { throw err; });
    expect(second.body.participants).toHaveLength(1);
    expect(second.body.pagination.total).toBe(3);
    expect(second.body.pagination.hasMore).toBe(false);
    expect(second.body.pagination.nextOffset).toBeNull();
  });

  test('settlement list resolves the approver id to a name', async () => {
    const listed = await listSettlements({ partnerId, limit: 50 });
    const mine = listed.find((s) => String(s.id) === String(settlementId));
    expect(mine).toBeTruthy();
    expect(mine.approvedBy).toBe(adminId);
    expect(mine.approvedByName).toBe('Ada Approver');
  });
});
