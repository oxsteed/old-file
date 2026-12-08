'use strict';

/**
 * Credit 25 slice B (invite gating) on a real, migrated PostgreSQL:
 * #76 direction freeze/unfreeze lifecycle, #67 bundle grants end to end,
 * #71 pilot backfill end to end.
 *
 * Runs against the shared credit_statement_test DB (explicit opt-in, same
 * pattern as credit25SliceA.settlementBusinessPartner.db.test.js). The
 * pending-slice DDL (grants expires_at, direction freezes table) is
 * applied idempotently in beforeAll so this suite stays green until the
 * coordinator places the migrations under allocated timestamps; once the
 * migrations land the DDL is a no-op. Fixtures are run-scoped and left in
 * place; synthetic users are never deleted (migration 514 no-delete RULE).
 * Any freeze this suite engages is cleared in afterAll so a later suite
 * never inherits a paused direction.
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

test('invite-gating DB suite requires an explicit disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('credit 25 slice B invite gating (real DB)', () => {
  let pool;
  let freeze;
  let featureAccess;
  let pilot;
  let adminId;
  let memberId;

  const PENDING_DDL = `
    ALTER TABLE platform_feature_grants ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;
    ALTER TABLE platform_feature_grants DROP CONSTRAINT IF EXISTS platform_feature_grants_source_check;
    ALTER TABLE platform_feature_grants ADD CONSTRAINT platform_feature_grants_source_check
      CHECK (source IN ('invite', 'request', 'admin', 'sector_invite', 'pilot', 'bundle'));
    CREATE TABLE IF NOT EXISTS oxsteed_credit_direction_freezes (
      id           BIGSERIAL PRIMARY KEY,
      direction    TEXT NOT NULL CHECK (direction IN ('money_in', 'cash_out')),
      reason       TEXT NOT NULL CHECK (length(btrim(reason)) >= 3),
      frozen_by    UUID REFERENCES users(id) ON DELETE SET NULL,
      frozen_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      cleared_by   UUID REFERENCES users(id) ON DELETE SET NULL,
      cleared_at   TIMESTAMPTZ,
      clear_reason TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_credit_direction_freeze_open
      ON oxsteed_credit_direction_freezes (direction) WHERE cleared_at IS NULL;
  `;

  async function createUser(role) {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, country, didit_status, preferred_language)
       VALUES ($1, $2, 'synthetic-unusable', $3, $4, $5, $6, $7, $8)`,
      [id, `slice-b-${role}-${id}@example.invalid`, 'Test', 'SliceB', role, 'US', null, 'en'],
    );
    return id;
  }

  beforeAll(async () => {
    const { Pool } = require('pg');
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(PENDING_DDL);
    // Seed the feature rows the bundle needs (the registry seeds these in
    // production; the test DB may predate the seed).
    await pool.query(
      `INSERT INTO platform_features (key, sector, access_level, requires_license)
       VALUES ('creditWallet', 'money', 'invite_only', true), ('creditCashout', 'money', 'invite_only', true),
              ('restaurantCreditCustomer', 'food', 'invite_only', true), ('lender', 'lending', 'invite_only', true)
       ON CONFLICT (key) DO NOTHING`,
    );
    adminId = await createUser('super_admin');
    memberId = await createUser('customer');
    freeze = require('../services/creditDirectionFreezeService');
    featureAccess = require('../services/access/featureAccessService');
    pilot = require('../services/access/pilotGrants');
  });

  afterAll(async () => {
    if (pool) {
      // Never leave a direction paused for the next suite.
      try {
        await freeze.unfreezeDirection({ direction: 'money_in', reason: 'slice B suite cleanup', actorUserId: adminId });
      } catch { /* already open */ }
      try {
        await freeze.unfreezeDirection({ direction: 'cash_out', reason: 'slice B suite cleanup', actorUserId: adminId });
      } catch { /* already open */ }
      await pool.end();
    }
  });

  test('#76 freeze blocks money_in only, unfreeze reopens it', async () => {
    const frozen = await freeze.freezeDirection({ direction: 'money_in', reason: 'card-testing wave', actorUserId: adminId });
    expect(frozen.engaged).toBe(true);
    expect(frozen.freeze.direction).toBe('money_in');
    const replay = await freeze.freezeDirection({ direction: 'money_in', reason: 'again', actorUserId: adminId });
    expect(replay).toMatchObject({ engaged: false, replayed: true });
    await expect(freeze.assertDirectionOpen(pool, 'money_in'))
      .rejects.toMatchObject({ code: 'credit_money_in_paused', status: 503 });
    await expect(freeze.assertDirectionOpen(pool, 'cash_out')).resolves.toBeUndefined();
    const states = await freeze.getDirectionFreezes();
    expect(states.find((s) => s.direction === 'money_in')).toMatchObject({ frozen: true });
    expect(states.find((s) => s.direction === 'cash_out')).toMatchObject({ frozen: false, freeze: null });
    const cleared = await freeze.unfreezeDirection({ direction: 'money_in', reason: 'wave over', actorUserId: adminId });
    expect(cleared).toMatchObject({ cleared: true });
    await expect(freeze.assertDirectionOpen(pool, 'money_in')).resolves.toBeUndefined();
    const clearedAgain = await freeze.unfreezeDirection({ direction: 'money_in', reason: 'again', actorUserId: adminId });
    expect(clearedAgain).toMatchObject({ cleared: false, replayed: true });
  });

  test('#76 freeze requires a reason and an identified admin; unknown direction is rejected', async () => {
    await expect(freeze.freezeDirection({ direction: 'cash_out', reason: 'x', actorUserId: adminId }))
      .rejects.toMatchObject({ code: 'credit_direction_reason_required', status: 400 });
    await expect(freeze.freezeDirection({ direction: 'cash_out', reason: 'good reason', actorUserId: null }))
      .rejects.toMatchObject({ code: 'credit_direction_actor_required', status: 403 });
    await expect(freeze.freezeDirection({ direction: 'sideways', reason: 'good reason', actorUserId: adminId }))
      .rejects.toMatchObject({ code: 'credit_direction_invalid', status: 400 });
  });

  test('#67 a creditWallet grant mints the bundle, revoking the parent revokes the children', async () => {
    const grantId = await pool.connect().then(async (client) => {
      try {
        return await featureAccess._internals.grantAccess(client, {
          key: 'creditWallet', userId: memberId, source: 'invite', sourceId: crypto.randomUUID(),
          grantedBy: adminId, expiresAt: new Date(Date.now() + 30 * 86_400_000),
        });
      } finally {
        client.release();
      }
    });
    expect(grantId).toBeTruthy();
    const { rows } = await pool.query(
      `SELECT feature_key, source, source_id, expires_at FROM platform_feature_grants
        WHERE user_id = $1 AND revoked_at IS NULL ORDER BY feature_key`,
      [memberId],
    );
    expect(rows.map((r) => r.feature_key).sort()).toEqual(['creditCashout', 'creditWallet', 'restaurantCreditCustomer']);
    const children = rows.filter((r) => r.source === 'bundle');
    expect(children).toHaveLength(2);
    for (const child of children) {
      expect(String(child.source_id)).toBe(String(grantId));
      expect(child.expires_at).not.toBeNull();
    }
    const revoked = await pool.connect().then(async (client) => {
      try {
        return await featureAccess._internals.revokeBundleChildren(client, { parentGrantId: grantId, adminId });
      } finally {
        client.release();
      }
    });
    expect(revoked).toBe(2);
    const { rows: after } = await pool.query(
      `SELECT feature_key FROM platform_feature_grants WHERE user_id = $1 AND revoked_at IS NULL ORDER BY feature_key`,
      [memberId],
    );
    expect(after.map((r) => r.feature_key)).toEqual(['creditWallet']);
  });

  test('#71 pilot backfill grants an expiring grant once, never twice', async () => {
    process.env.LENDER_PILOT_USER_IDS = memberId;
    try {
      const first = await pilot.backfillPilotGrants();
      const lenderRow = first.results.find((r) => r.featureKey === 'lender');
      expect(lenderRow).toBeDefined();
      expect(lenderRow.granted).toBeGreaterThanOrEqual(1);
      const { rows } = await pool.query(
        `SELECT expires_at FROM platform_feature_grants
          WHERE feature_key = 'lender' AND user_id = $1 AND source = 'pilot' AND revoked_at IS NULL`,
        [memberId],
      );
      expect(rows).toHaveLength(1);
      const days = (new Date(rows[0].expires_at).getTime() - Date.now()) / 86_400_000;
      expect(days).toBeGreaterThan(170);
      expect(days).toBeLessThan(190);
      const second = await pilot.backfillPilotGrants();
      expect(second.results.find((r) => r.featureKey === 'lender').granted).toBe(0);
    } finally {
      delete process.env.LENDER_PILOT_USER_IDS;
    }
  });
});
