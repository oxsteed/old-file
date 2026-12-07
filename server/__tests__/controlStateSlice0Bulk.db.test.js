'use strict';

/**
 * Control-state slice 0 (D-1276/D-1277): close the bulk-apply gap against
 * the real database.
 *   - a one-admin bulk open of a non-licensed feature is not applied: it
 *     waits for a distinct second admin, who applies it through the batch
 *     approval; the proposer cannot approve their own batch;
 *   - a legal-held feature is never moved to a more open tier by bulk
 *     (feature bulk holds it back; sector bulk waits and the approval
 *     re-checks the hold and refuses while it stands);
 *   - a sector bulk open that would open a non-licensed feature's
 *     effective level waits for a second admin;
 *   - demotions still apply at once.
 *
 * Skips unless ACCESS_TEST_DATABASE_URL is a loopback disposable database
 * (credit_statement_test or pa_tN) that has been migrated.
 */

process.env.OTP_HMAC_SECRET = process.env.OTP_HMAC_SECRET || 'slice0-test-secret';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'slice0-test-secret';

jest.unmock('pg');

const crypto = require('crypto');

const RAW_URL = process.env.ACCESS_TEST_DATABASE_URL || '';
function isDisposableDb(value) {
  try {
    const url = new URL(value);
    return ['postgres:', 'postgresql:'].includes(url.protocol)
      && ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname)
      && /^\/(credit_statement_test|pa_t\d+)$/.test(url.pathname);
  } catch { return false; }
}
if (RAW_URL && !isDisposableDb(RAW_URL)) throw new Error('Slice 0 DB tests require a loopback disposable database');
const CAN_RUN_DB = isDisposableDb(RAW_URL);
const ddescribe = CAN_RUN_DB ? describe : describe.skip;

if (CAN_RUN_DB) {
  process.env.DATABASE_URL = RAW_URL;
  process.env.LOG_LEVEL = 'error';
}

jest.mock('../utils/email', () => ({
  sendEmail: jest.fn(async () => ({ success: true })),
  sendOTPEmail: jest.fn(async () => ({ success: true })),
}));

jest.setTimeout(120000);

const emailFor = (label) => `slice0-${label}-${crypto.randomUUID()}@example.invalid`;
const FEATURE = 'templates';
const SECTOR = 'product_marketplace';

ddescribe('control-state slice 0 bulk-apply gap (real database)', () => {
  let pool;
  let registry;
  let featureService;
  let sectors;

  async function newUser(label, opts = {}) {
    const id = crypto.randomUUID();
    const email = emailFor(label);
    const { role = 'customer', trialEndsAt = null } = opts;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active,
                          membership_tier, tier, subscription_status, trial_ends_at,
                          didit_status, didit_verified_at)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, TRUE, TRUE, NULL, 'free', 'none', $5, 'pending', NULL)`,
      [id, email, label, role, trialEndsAt],
    );
    return { id, email };
  }

  async function setFeatureLevel(level) {
    await pool.query('UPDATE platform_features SET access_level = $2 WHERE key = $1', [FEATURE, level]);
    registry._resetForTests();
  }

  async function getFeatureLevel() {
    const { rows } = await pool.query('SELECT access_level FROM platform_features WHERE key = $1', [FEATURE]);
    return rows[0]?.access_level;
  }

  async function setSectorLevel(level) {
    await pool.query('UPDATE platform_sectors SET access_level = $2 WHERE key = $1', [SECTOR, level]);
    registry._resetForTests();
  }

  async function getSectorLevel() {
    const { rows } = await pool.query('SELECT access_level FROM platform_sectors WHERE key = $1', [SECTOR]);
    return rows[0]?.access_level;
  }

  async function clearHold() {
    await pool.query('UPDATE platform_features SET legal_hold = FALSE, legal_hold_reason = NULL WHERE key = $1', [FEATURE]);
    registry._resetForTests();
  }

  beforeAll(async () => {
    pool = require('../db');
    registry = require('../services/access/featureRegistry');
    featureService = require('../services/access/featureAccessService');
    sectors = require('../services/access/sectorAccessService');
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    registry._resetForTests();
    // Each test starts from a known state: templates public, its sector
    // public, no hold, and no pending change left over from an earlier run.
    await pool.query(`DELETE FROM platform_feature_level_changes WHERE feature_key = $1 AND status = 'pending_second_approval'`, [FEATURE]);
    await pool.query(`DELETE FROM platform_sector_level_changes WHERE sector_key = $1 AND status = 'pending_second_approval'`, [SECTOR]);
    await clearHold();
    await setFeatureLevel('public');
    await setSectorLevel('public');
  });

  test('one-admin bulk open of a non-licensed feature is not applied until a distinct second admin approves the batch', async () => {
    await setFeatureLevel('invite_only');
    const a1 = await newUser('admin1', { role: 'admin' });
    const a2 = await newUser('admin2', { role: 'admin' });
    const out = await sectors.applyFeatureBulk({ keys: [FEATURE], level: 'public', reason: 'open templates', adminId: a1.id });
    expect(out.items[0]).toMatchObject({ action: 'pending_second_approval' });
    expect(out.items[0].changeId).toMatch(/^[0-9a-f-]{36}$/);
    expect(out.summary).toMatchObject({ apply: 0, pending_second_approval: 1 });
    expect(await getFeatureLevel()).toBe('invite_only');

    // The proposer cannot approve their own batch.
    await expect(sectors.approveBatch({ batchId: out.batchId, adminId: a1.id }))
      .rejects.toMatchObject({ code: 'access_control_self_approval_forbidden', statusCode: 403 });
    expect(await getFeatureLevel()).toBe('invite_only');

    await expect(sectors.approveBatch({ batchId: out.batchId, adminId: a2.id }))
      .resolves.toMatchObject({ status: 'applied', batchId: out.batchId });
    expect(await getFeatureLevel()).toBe('public');
  });

  test('a held feature is not moved to a more open tier by bulk, and opens once the hold is cleared', async () => {
    await setFeatureLevel('invite_only');
    const a1 = await newUser('admin1', { role: 'admin' });
    const a2 = await newUser('admin2', { role: 'admin' });
    await featureService.setLegalHold({ key: FEATURE, reason: 'counsel review pending', adminId: a1.id });

    const out = await sectors.applyFeatureBulk({ keys: [FEATURE], level: 'public', reason: 'open templates', adminId: a1.id });
    expect(out.items[0]).toMatchObject({ action: 'held_back', skip: 'legal_hold' });
    expect(out.summary).toMatchObject({ apply: 0, pending_second_approval: 0, held_back: 1 });
    expect(await getFeatureLevel()).toBe('invite_only');

    const { clearId } = await featureService.proposeLegalHoldClear({ key: FEATURE, reason: 'counsel cleared it', adminId: a1.id });
    await featureService.approveLegalHoldClear({ clearId, adminId: a2.id });
    const reopened = await sectors.applyFeatureBulk({ keys: [FEATURE], level: 'public', reason: 'open templates', adminId: a1.id });
    expect(reopened.items[0]).toMatchObject({ action: 'pending_second_approval' });
    await sectors.approveBatch({ batchId: reopened.batchId, adminId: a2.id });
    expect(await getFeatureLevel()).toBe('public');
  });

  test('a sector bulk open that would open a non-licensed feature waits for a second admin', async () => {
    await setFeatureLevel('public');
    await setSectorLevel('invite_only');
    const a1 = await newUser('admin1', { role: 'admin' });
    const a2 = await newUser('admin2', { role: 'admin' });
    const out = await sectors.applySectorBulk({ keys: [SECTOR], level: 'public', reason: 'open marketplace', adminId: a1.id });
    expect(out.items[0]).toMatchObject({ action: 'pending_second_approval' });
    expect(out.items[0].impacts.map((i) => i.key)).toContain(FEATURE);
    expect(await getSectorLevel()).toBe('invite_only');

    await expect(sectors.approveBatch({ batchId: out.batchId, adminId: a1.id }))
      .rejects.toMatchObject({ code: 'access_control_self_approval_forbidden', statusCode: 403 });
    await expect(sectors.approveBatch({ batchId: out.batchId, adminId: a2.id }))
      .resolves.toMatchObject({ status: 'applied', batchId: out.batchId });
    expect(await getSectorLevel()).toBe('public');
  });

  test('a sector approval refuses while a held feature inside it would open, and applies once the hold clears', async () => {
    await setFeatureLevel('invite_only');
    await setSectorLevel('off');
    const a1 = await newUser('admin1', { role: 'admin' });
    const a2 = await newUser('admin2', { role: 'admin' });
    await featureService.setLegalHold({ key: FEATURE, reason: 'counsel review pending', adminId: a1.id });

    // Opening the sector would lift templates from off to invite_only.
    const out = await sectors.applySectorBulk({ keys: [SECTOR], level: 'public', reason: 'open marketplace', adminId: a1.id });
    expect(out.items[0]).toMatchObject({ action: 'pending_second_approval' });
    expect(out.items[0].heldFeatures || []).toContain(FEATURE);

    await expect(sectors.approveBatch({ batchId: out.batchId, adminId: a2.id }))
      .rejects.toMatchObject({ code: 'legal_hold_blocks_graduation', statusCode: 409 });
    expect(await getSectorLevel()).toBe('off');

    const { clearId } = await featureService.proposeLegalHoldClear({ key: FEATURE, reason: 'counsel cleared it', adminId: a1.id });
    await featureService.approveLegalHoldClear({ clearId, adminId: a2.id });
    await expect(sectors.approveBatch({ batchId: out.batchId, adminId: a2.id }))
      .resolves.toMatchObject({ status: 'applied', batchId: out.batchId });
    expect(await getSectorLevel()).toBe('public');
  });

  test('a bulk demotion still applies at once', async () => {
    await setFeatureLevel('public');
    const a1 = await newUser('admin1', { role: 'admin' });
    const out = await sectors.applyFeatureBulk({ keys: [FEATURE], level: 'invite_only', reason: 'pull back', adminId: a1.id });
    expect(out.items[0]).toMatchObject({ action: 'apply' });
    expect(out.summary).toMatchObject({ apply: 1, pending_second_approval: 0 });
    expect(await getFeatureLevel()).toBe('invite_only');
  });
});
