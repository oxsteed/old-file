'use strict';

/**
 * Slice B items 8+9 (RC-18, RC-19): a non-restaurant Credit partner can be
 * suspended/terminated by an admin, a suspended participant can be
 * restored through maker-checker with a fresh Didit re-check, and
 * re-applying after suspend/revoke reuses the old row instead of 500ing
 * on the status-blind unique indexes.
 *
 * Repro (before the fix):
 *  - transitionPartner on a business partner 404s (inner JOIN
 *    food_restaurants) and the restaurant-active check 409s when there is
 *    no restaurant at all.
 *  - activateParticipant refuses anything but 'pending'.
 *  - applyForCreditParticipation after suspend inserts a second row and
 *    hits 23505 (raw 500); enrollParticipant does the same.
 *
 * Runs against the shared credit_statement_test DB (explicit opt-in, same
 * pattern as credit25SliceA.settlementBusinessPartner.db.test.js).
 * Fixtures are run-scoped and left in place; synthetic users are never
 * deleted (migration 514 no-delete RULE). One business per participant
 * row: uq_credit_participants_business allows a single participant per
 * (type, business).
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

test('slice B partner-lifecycle DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('Slice B RC-18/RC-19: non-restaurant partner lifecycle + restore + re-apply', () => {
  const runId = crypto.randomUUID().slice(0, 8);
  const ADMIN_ID = crypto.randomUUID();
  const OWNER_A = crypto.randomUUID();
  const OWNER_B = crypto.randomUUID();
  const OWNER_C = crypto.randomUUID();

  let pool;
  let businessA;
  let businessB;
  let businessC;
  let partnerId;
  let participantId;
  let suspendedPartnerId;
  let suspendedParticipantId;
  let revokedParticipantId;
  let restaurantPartnerId;

  const { transitionPartner } = require('../services/oxsteedCreditAdminService');
  const {
    applyForCreditParticipation,
    enrollParticipant,
    activateParticipant,
    suspendParticipant,
    activatePartnerWithGuards,
  } = require('../services/oxsteedCreditParticipantService');

  async function insertUser(id, role) {
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled, didit_status, didit_verified_at)
       VALUES ($1, $2, 'x', 'Slice', 'User', $3, TRUE, TRUE, TRUE, 'verified', NOW())`,
      [id, `slice-b-${role}-${runId}-${id.slice(0, 8)}@example.invalid`, role],
    );
  }

  async function insertBusiness(ownerId) {
    const { rows: [business] } = await pool.query(
      `INSERT INTO businesses (user_id, business_name) VALUES ($1, $2) RETURNING id`,
      [ownerId, `Slice B Business ${runId} ${ownerId.slice(0, 4)}`],
    );
    return business.id;
  }

  async function insertBusinessPartner(business, status) {
    const { rows: [partner] } = await pool.query(
      `INSERT INTO oxsteed_credit_partners (restaurant_id, business_id, settlement_currency_code, status, created_by)
       VALUES (NULL, $1, 'USD', $2, $3) RETURNING id`,
      [business, status, ADMIN_ID],
    );
    return partner.id;
  }

  async function insertParticipant(partner, business, status) {
    const { rows: [row] } = await pool.query(
      `INSERT INTO credit_participants (partner_id, participant_type, restaurant_id, business_id, user_id, status, didit_verified, didit_verified_at, allowed_surfaces)
       VALUES ($1, 'business', NULL, $2, NULL, $3, TRUE, NOW(), '{}') RETURNING id`,
      [partner, business, status],
    );
    return row.id;
  }

  beforeAll(async () => {
    pool = require('../db');
    await insertUser(ADMIN_ID, 'super_admin');
    await insertUser(OWNER_A, 'helper');
    await insertUser(OWNER_B, 'helper');
    await insertUser(OWNER_C, 'helper');

    businessA = await insertBusiness(OWNER_A);
    businessB = await insertBusiness(OWNER_B);
    businessC = await insertBusiness(OWNER_C);

    // Active business partner + active participant (item 8 suspend path).
    partnerId = await insertBusinessPartner(businessA, 'active');
    participantId = await insertParticipant(partnerId, businessA, 'active');

    // Suspended business partner + suspended participant (item 9 restore path).
    suspendedPartnerId = await insertBusinessPartner(businessB, 'suspended');
    suspendedParticipantId = await insertParticipant(suspendedPartnerId, businessB, 'suspended');

    // Revoked participant (re-apply after revoke).
    const revokedPartnerId = await insertBusinessPartner(businessC, 'active');
    revokedParticipantId = await insertParticipant(revokedPartnerId, businessC, 'revoked');

    // Restaurant partner under a suspended restaurant: activation must
    // still refuse while the restaurant is not active.
    const { rows: [restaurant] } = await pool.query(
      `INSERT INTO food_restaurants (business_id, owner_user_id, display_name, status)
       VALUES ($1, $2, $3, 'suspended') RETURNING id`,
      [businessA, OWNER_A, `Slice B Restaurant ${runId}`],
    );
    const { rows: [rPartner] } = await pool.query(
      `INSERT INTO oxsteed_credit_partners (restaurant_id, business_id, settlement_currency_code, status, created_by)
       VALUES ($1, $2, 'USD', 'suspended', $3) RETURNING id`,
      [restaurant.id, businessA, ADMIN_ID],
    );
    restaurantPartnerId = rPartner.id;
  });

  test('RC-18: an admin can suspend a non-restaurant partner (and its participants cascade)', async () => {
    const result = await transitionPartner({
      partnerId,
      targetStatus: 'suspended',
      expectedStatus: 'active',
      reason: 'Slice B fixture: suspend business partner',
      actorUserId: ADMIN_ID,
      requestIp: '127.0.0.1',
      correlationId: `slice-b-8-${runId}`,
    });
    expect(result.partner.status).toBe('suspended');
    expect(result.participantsChanged).toHaveLength(1);
    expect(result.participantsChanged[0].status).toBe('suspended');
    const { rows } = await pool.query(
      `SELECT status FROM credit_participants WHERE id = $1`, [participantId],
    );
    expect(rows[0].status).toBe('suspended');
  });

  test('RC-18: an admin can terminate a suspended non-restaurant partner (participants revoke)', async () => {
    const result = await transitionPartner({
      partnerId,
      targetStatus: 'terminated',
      expectedStatus: 'suspended',
      reason: 'Slice B fixture: terminate business partner',
      actorUserId: ADMIN_ID,
      requestIp: '127.0.0.1',
      correlationId: `slice-b-8t-${runId}`,
    });
    expect(result.partner.status).toBe('terminated');
    const { rows } = await pool.query(
      `SELECT status FROM credit_participants WHERE id = $1`, [participantId],
    );
    expect(rows[0].status).toBe('revoked');
  });

  test('RC-18 guard: a restaurant partner still cannot activate while its restaurant is not active', async () => {
    await expect(transitionPartner({
      partnerId: restaurantPartnerId,
      targetStatus: 'active',
      expectedStatus: 'suspended',
      reason: 'Slice B fixture: restaurant restore attempt',
      actorUserId: ADMIN_ID,
      requestIp: '127.0.0.1',
      correlationId: `slice-b-8g-${runId}`,
    })).rejects.toMatchObject({ code: 'credit_restaurant_not_active' });
  });

  test('RC-19: a suspended participant restores to active through maker-checker activation (Didit re-checked)', async () => {
    // The partner must be restored first: participant activation never
    // resurrects spend under a suspended partner.
    await expect(activateParticipant({
      participantId: suspendedParticipantId,
      actorUserId: ADMIN_ID,
      reason: 'Slice B fixture: restore before partner restore',
      requestIp: '127.0.0.1',
      correlationId: `slice-b-9a-${runId}`,
    })).rejects.toMatchObject({ code: 'credit_participant_partner_not_active' });

    const restored = await activatePartnerWithGuards({
      partnerId: suspendedPartnerId,
      expectedStatus: 'suspended',
      reason: 'Slice B fixture: restore business partner',
      actorUserId: ADMIN_ID,
      requestIp: '127.0.0.1',
      correlationId: `slice-b-9b-${runId}`,
    });
    expect(restored.partner.status).toBe('active');

    const result = await activateParticipant({
      participantId: suspendedParticipantId,
      actorUserId: ADMIN_ID,
      reason: 'Slice B fixture: restore suspended participant',
      requestIp: '127.0.0.1',
      correlationId: `slice-b-9c-${runId}`,
    });
    expect(result.participant.status).toBe('active');
    expect(result.replayed).toBe(false);
  });

  test('RC-19: a revoked participant stays terminal', async () => {
    await expect(activateParticipant({
      participantId: revokedParticipantId,
      actorUserId: ADMIN_ID,
      reason: 'Slice B fixture: activate revoked',
      requestIp: '127.0.0.1',
      correlationId: `slice-b-9d-${runId}`,
    })).rejects.toMatchObject({ code: 'credit_participant_transition_invalid' });
  });

  test('RC-19: re-applying after suspend reuses the old row as a fresh pending application', async () => {
    // Suspend the restored participant again via the service, then re-apply.
    await suspendParticipant({
      participantId: suspendedParticipantId,
      actorUserId: ADMIN_ID,
      reason: 'Slice B fixture: re-suspend for re-apply',
      requestIp: '127.0.0.1',
      correlationId: `slice-b-9e-${runId}`,
    });
    const before = await pool.query(
      `SELECT COUNT(*)::int AS n FROM credit_participants WHERE business_id = $1 AND participant_type = 'business'`,
      [businessB],
    );
    const result = await applyForCreditParticipation({
      userId: OWNER_B,
      participantType: 'business',
      businessId: businessB,
      requestIp: '127.0.0.1',
      correlationId: `slice-b-9f-${runId}`,
    });
    // Same row, back to pending for admin review; no second row, no 500.
    expect(String(result.participant.participantId)).toBe(String(suspendedParticipantId));
    expect(result.participant.status).toBe('pending');
    expect(result.replayed).toBe(false);
    const after = await pool.query(
      `SELECT COUNT(*)::int AS n FROM credit_participants WHERE business_id = $1 AND participant_type = 'business'`,
      [businessB],
    );
    expect(after.rows[0].n).toBe(before.rows[0].n);
  });

  test('RC-19: re-applying after revoke reuses the old row as pending (no 23505)', async () => {
    const result = await applyForCreditParticipation({
      userId: OWNER_C,
      participantType: 'business',
      businessId: businessC,
      requestIp: '127.0.0.1',
      correlationId: `slice-b-9g-${runId}`,
    });
    expect(String(result.participant.participantId)).toBe(String(revokedParticipantId));
    expect(result.participant.status).toBe('pending');
    expect(result.replayed).toBe(false);
  });

  test('RC-19: admin enroll of a suspended subject reuses the old row instead of 23505', async () => {
    // Suspend the pending row again so enroll has a suspended subject.
    await suspendParticipant({
      participantId: revokedParticipantId,
      actorUserId: ADMIN_ID,
      reason: 'Slice B fixture: suspend for admin enroll',
      requestIp: '127.0.0.1',
      correlationId: `slice-b-9h-${runId}`,
    });
    const result = await enrollParticipant({
      actorUserId: ADMIN_ID,
      participantType: 'business',
      businessId: businessC,
      requestIp: '127.0.0.1',
      correlationId: `slice-b-9i-${runId}`,
    });
    expect(String(result.participant.participantId)).toBe(String(revokedParticipantId));
    expect(result.participant.status).toBe('pending');
  });
});
