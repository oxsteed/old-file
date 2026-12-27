'use strict';
const {lockInviteAccount,selectInviteTargets}=require('./inviteContact');
const {userContactRead:contactRead}=require('../../security/userContactRead');
const GRANTEE_CONTACT=[{alias:'u',prefix:'grantee',fields:{email:'email'},deleted:'null'}];

/**
 * Access control center: admin operations (levels, license records, invites,
 * invite requests, audit) and the person-side redeem/request flows.
 *
 * Rules enforced here (never only in the UI):
 *   - A licensed feature cannot be set to public or pro without a valid,
 *     unexpired license record.
 *   - Every tier change is maker-checker (slice 4, D-1254): the first
 *     admin proposes (first approval), a second, distinct admin approves
 *     through the shared accessDualApproval service. The license and
 *     any legal hold are re-checked at approval.
 *   - Every change writes admin_audit_log (logAdminAction) inside the same
 *     transaction, and the level change history row.
 */

const crypto = require('crypto');
const pool = require('../../db');
const AppError = require('../../utils/appError');
const logger = require('../../utils/logger');
const { withTransaction } = require('../../utils/transaction');
const { sendEmail } = require('../../utils/email');
const { logAdminAction } = require('../auditService');
// (Slice 4: the distinct-admin rule now runs through the shared
// server/services/access/accessDualApproval.js service, imported below.)
const {
  assertNotSelfApproval,
  approvalFieldsFor,
  hasApproved,
} = require('./accessDualApproval');
const { requireVerifiedIdentityForInviteFeature } = require('./inviteIdentityGate');
const registry = require('./featureRegistry');
const { FEATURES, LEVELS, getFeatureDefinition } = require('./featureCatalog');

const PENDING_TTL_MS = 72 * 60 * 60 * 1000;
const INVITE_TTL_DAYS_DEFAULT = 14;
const INVITE_TTL_DAYS_MAX = 90;
const MAX_INVITES_PER_CALL = 200;
const MAX_REDEEM_ATTEMPTS = 5;
const EXPIRING_SOON_DAYS = 30;
const OPEN_LEVELS = new Set(['public', 'pro']);

// Slice 4 (D-1259): tier openness order. A move to a more open tier is a
// graduation; a move to a less open tier is a demotion. A legal hold
// blocks graduations only; demotions stay allowed while held.
const TIER_ORDER = Object.freeze({ off: 0, invite_only: 1, pro: 2, public: 3 });
const isGraduation = (fromLevel, toLevel) => (TIER_ORDER[toLevel] ?? 0) > (TIER_ORDER[fromLevel] ?? 0);
const isDemotion = (fromLevel, toLevel) => (TIER_ORDER[toLevel] ?? 0) < (TIER_ORDER[fromLevel] ?? 0);

const SECRET = process.env.FEATURE_INVITE_SECRET || process.env.OTP_HMAC_SECRET || process.env.JWT_SECRET
  || (process.env.NODE_ENV === 'production' ? null : 'development-only-feature-invite-secret');

function inviteSecret() {
  if (!SECRET) throw new AppError('Invites are not configured.', 503, 'feature_invite_misconfigured');
  return SECRET;
}

function hashCode(featureKey, code) {
  const normalized = String(code || '').replace(/[\s-]/g, '').toUpperCase();
  return crypto.createHmac('sha256', inviteSecret()).update(`feature-invite:${featureKey}:${normalized}`).digest('hex');
}

// 10 characters from an unambiguous alphabet (~50 bits), shown as XXXXX-XXXXX.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newCode() {
  let out = '';
  for (let i = 0; i < 10; i += 1) out += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  return `${out.slice(0, 5)}-${out.slice(5)}`;
}

function appUrl() {
  return String(process.env.PUBLIC_APP_URL || process.env.APP_URL || 'https://oxsteed.com').replace(/\/$/, '');
}

function requireDefinition(key) {
  const def = getFeatureDefinition(String(key || ''));
  if (!def) throw new AppError('Feature not found.', 404, 'feature_not_found');
  return def;
}

function requireReason(reason) {
  const text = String(reason || '').trim();
  if (text.length < 5) throw new AppError('A reason of at least 5 characters is required.', 400, 'reason_required');
  if (text.length > 1000) throw new AppError('Reason is too long.', 400, 'reason_too_long');
  return text;
}

function licenseSummary(license) {
  if (!license) return { status: 'missing' };
  const valid = registry.licenseValid(license);
  let status = valid ? 'valid' : 'expired';
  if (valid && license.expiresAt) {
    const days = (new Date(license.expiresAt).getTime() - Date.now()) / 86_400_000;
    if (days <= EXPIRING_SOON_DAYS) status = 'expiring_soon';
  }
  return { status, ...license };
}

async function countsByFeature() {
  const { rows } = await pool.query(`
    SELECT f.key,
      (SELECT COUNT(*)::int FROM platform_feature_grants g WHERE g.feature_key = f.key AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at > NOW())) AS grants,
      (SELECT COUNT(*)::int FROM platform_feature_invites i WHERE i.feature_key = f.key AND i.status = 'sent' AND i.expires_at > NOW()) AS open_invites,
      (SELECT COUNT(*)::int FROM platform_feature_invite_requests r WHERE r.feature_key = f.key AND r.status IN ('pending', 'pending_second_approval', 'awaiting_identity')) AS pending_requests
    FROM platform_features f`);
  return new Map((rows || []).map((r) => [r.key, r]));
}

async function pendingChanges() {
  await expireStalePending();
  const { rows } = await pool.query(`
    SELECT c.*, u.first_name AS requested_by_first_name, u.last_name AS requested_by_last_name,
           s.first_name AS second_approved_by_first_name, s.last_name AS second_approved_by_last_name
      FROM platform_feature_level_changes c
      LEFT JOIN users u ON u.id = c.requested_by
      LEFT JOIN users s ON s.id = c.second_approved_by
     WHERE c.status = 'pending_second_approval'
     ORDER BY c.created_at`);
  return rows || [];
}

// Slice 4 (D-1258): pending legal-hold clears waiting for a second admin.
async function pendingLegalHoldClears() {
  await expireStaleLegalHoldClears();
  const { rows } = await pool.query(`
    SELECT c.*, u.first_name AS requested_by_first_name, u.last_name AS requested_by_last_name
      FROM platform_feature_legal_hold_clears c
      LEFT JOIN users u ON u.id = c.requested_by
     WHERE c.status = 'pending_second_approval'
     ORDER BY c.created_at`);
  return rows || [];
}

async function expireStaleLegalHoldClears(client = pool) {
  await client.query(`
    UPDATE platform_feature_legal_hold_clears
       SET status = 'expired', decided_at = NOW()
     WHERE status = 'pending_second_approval' AND expires_at IS NOT NULL AND expires_at < NOW()`);
}

async function expireStalePending(client = pool) {
  await client.query(`
    UPDATE platform_feature_level_changes
       SET status = 'expired', decided_at = NOW()
     WHERE status = 'pending_second_approval' AND expires_at IS NOT NULL AND expires_at < NOW()`);
}

function serializeFeature(def, row, counts, pending, pendingLegalHoldClear) {
  return {
    key: def.key,
    sector: def.sector,
    scope: def.scope || 'person',
    level: row.level,
    effectiveLevel: registry.effectiveLevelSync(def.key),
    requiresLicense: row.requiresLicense,
    license: row.requiresLicense ? licenseSummary(row.license) : (row.license ? licenseSummary(row.license) : null),
    // Slice 4 (D-1232/D-1258): legal-clearance hold marker + pending clear,
    // so the slice-5 dashboard can display which features are held and why.
    legalHold: { held: Boolean(row.legalHold), reason: row.legalHoldReason || null },
    pendingLegalHoldClear: pendingLegalHoldClear ? {
      id: pendingLegalHoldClear.id,
      reason: pendingLegalHoldClear.reason,
      requestedBy: pendingLegalHoldClear.requested_by,
      requestedByName: [pendingLegalHoldClear.requested_by_first_name, pendingLegalHoldClear.requested_by_last_name].filter(Boolean).join(' ') || null,
      createdAt: pendingLegalHoldClear.created_at,
      expiresAt: pendingLegalHoldClear.expires_at,
    } : null,
    killSwitch: def.envVar ? { env: def.envVar, mode: def.envMode, active: !registry.envAllows(def) } : null,
    parent: def.parent || null,
    enforcement: {
      api: def.apiPrefixes,
      apiAllow: def.apiAllow,
      client: def.clientRoutes,
      launchKey: def.launchKey || null,
      bridge: def.bridge || null,
    },
    counts: {
      grants: counts?.grants || 0,
      openInvites: counts?.open_invites || 0,
      pendingRequests: counts?.pending_requests || 0,
    },
    pendingChange: pending ? {
      id: pending.id,
      fromLevel: pending.from_level,
      toLevel: pending.to_level,
      reason: pending.reason,
      requestedBy: pending.requested_by,
      requestedByName: [pending.requested_by_first_name, pending.requested_by_last_name].filter(Boolean).join(' ') || null,
      // Slice 4 (D-1254): the proposal is the first of two approvals, so
      // a pending change always shows "1 of 2 approvals".
      approvals: 1,
      firstApprovedBy: pending.first_approved_by || pending.requested_by,
      firstApprovedByName: [pending.requested_by_first_name, pending.requested_by_last_name].filter(Boolean).join(' ') || null,
      secondApprovedBy: pending.second_approved_by || null,
      secondApprovedByName: [pending.second_approved_by_first_name, pending.second_approved_by_last_name].filter(Boolean).join(' ') || null,
      createdAt: pending.created_at,
      expiresAt: pending.expires_at,
    } : null,
    updatedAt: row.updatedAt,
    updatedBy: row.updatedBy,
  };
}

async function listFeatures() {
  registry.invalidate();
  const reg = await registry.getRegistry();
  const [counts, pending, pendingClears] = await Promise.all([countsByFeature(), pendingChanges(), pendingLegalHoldClears()]);
  const pendingByKey = new Map(pending.map((p) => [p.feature_key, p]));
  const clearsByKey = new Map(pendingClears.map((p) => [p.feature_key, p]));
  const features = FEATURES.map((def) => serializeFeature(def, reg.get(def.key), counts.get(def.key), pendingByKey.get(def.key), clearsByKey.get(def.key)));
  const summary = { total: features.length, public: 0, pro: 0, invite_only: 0, off: 0, pendingApprovals: pending.length, licenseAttention: 0, legalHolds: 0 };
  for (const f of features) {
    summary[f.effectiveLevel] += 1;
    if (f.requiresLicense && f.license?.status !== 'valid') summary.licenseAttention += 1;
    if (f.legalHold?.held) summary.legalHolds += 1;
  }
  return { summary, features };
}

async function getFeature(key) {
  const def = requireDefinition(key);
  registry.invalidate();
  const reg = await registry.getRegistry();
  const [counts, pending, pendingClears] = await Promise.all([countsByFeature(), pendingChanges(), pendingLegalHoldClears()]);
  const feature = serializeFeature(def, reg.get(def.key), counts.get(def.key), pending.find((p) => p.feature_key === def.key), pendingClears.find((p) => p.feature_key === def.key));
  const [history, grants, invites, requests, legalHoldHistory] = await Promise.all([
    pool.query(`
      SELECT c.id, c.from_level, c.to_level, c.reason, c.status, c.created_at, c.decided_at, c.decision_note,
             c.requested_by, c.decided_by,
             TRIM(CONCAT(r.first_name, ' ', r.last_name)) AS requested_by_name,
             TRIM(CONCAT(d.first_name, ' ', d.last_name)) AS decided_by_name
        FROM platform_feature_level_changes c
        LEFT JOIN users r ON r.id = c.requested_by
        LEFT JOIN users d ON d.id = c.decided_by
       WHERE c.feature_key = $1
       ORDER BY c.created_at DESC LIMIT 50`, [def.key]),
    pool.query(`
      SELECT g.id, g.user_id, g.source, g.created_at, g.expires_at, ${contactRead.encrypted?contactRead.projectJoined(GRANTEE_CONTACT):'u.email'}, TRIM(CONCAT(u.first_name, ' ', u.last_name)) AS name
        FROM platform_feature_grants g JOIN users u ON u.id = g.user_id
       WHERE g.feature_key = $1 AND g.revoked_at IS NULL
         AND (g.expires_at IS NULL OR g.expires_at > NOW())
       ORDER BY g.created_at DESC LIMIT 200`, [def.key]),
    listInvites({ featureKey: def.key, limit: 100 }),
    listRequests({ featureKey: def.key, status: 'pending' }),
    pool.query(`
      SELECT c.id, c.reason, c.status, c.created_at, c.decided_at, c.decision_note,
             c.requested_by, c.decided_by,
             TRIM(CONCAT(r.first_name, ' ', r.last_name)) AS requested_by_name,
             TRIM(CONCAT(d.first_name, ' ', d.last_name)) AS decided_by_name
        FROM platform_feature_legal_hold_clears c
        LEFT JOIN users r ON r.id = c.requested_by
        LEFT JOIN users d ON d.id = c.decided_by
       WHERE c.feature_key = $1
       ORDER BY c.created_at DESC LIMIT 20`, [def.key]),
  ]);
  return {
    feature,
    history: history.rows || [],
    grants: (grants.rows || []).map(row=>contactRead.hydrateJoined(row,GRANTEE_CONTACT)),
    invites,
    requests,
    legalHoldHistory: legalHoldHistory.rows || [],
    legacyInvites: await legacyInvites(def),
  };
}

// Lender and investor invitations keep their own flows (send approval,
// two-step verification). They are listed under their feature here, and a
// consumed legacy invite admits the person through the registry bridge.
async function legacyInvites(def) {
  const table = def.legacyInvites === 'lender' ? 'lender_invitations'
    : def.legacyInvites === 'investor' ? 'investor_invitations' : null;
  if (!table) return [];
  const statusExpr = table === 'lender_invitations'
    ? 'status'
    : `CASE WHEN revoked_at IS NOT NULL THEN 'revoked' WHEN consumed_at IS NOT NULL THEN 'consumed'
            WHEN expires_at < NOW() THEN 'expired' ELSE 'sent' END`;
  try {
    const { rows } = await pool.query(
      `SELECT id, email, ${statusExpr} AS status, created_at, expires_at
         FROM ${table} ORDER BY created_at DESC LIMIT 100`,
    );
    return (rows || []).map((r) => ({ ...r, source: def.legacyInvites }));
  } catch {
    return [];
  }
}

async function applyLevel(client, { key, fromLevel, toLevel, reason, requestedBy, decidedBy = null, changeId = null, batchId = null, req }) {
  await client.query(
    `UPDATE platform_features SET access_level = $2, updated_by = $3, updated_at = NOW() WHERE key = $1`,
    [key, toLevel, decidedBy || requestedBy],
  );
  if (changeId) {
    await client.query(
      `UPDATE platform_feature_level_changes
          SET status = 'applied', decided_by = $2, decided_at = NOW()
        WHERE id = $1`,
      [changeId, decidedBy],
    );
  } else {
    await client.query(
      batchId
        ? `INSERT INTO platform_feature_level_changes
             (feature_key, from_level, to_level, reason, status, requested_by, decided_by, decided_at, batch_id)
           VALUES ($1, $2, $3, $4, 'applied', $5, $5, NOW(), $6)`
        : `INSERT INTO platform_feature_level_changes
             (feature_key, from_level, to_level, reason, status, requested_by, decided_by, decided_at)
           VALUES ($1, $2, $3, $4, 'applied', $5, $5, NOW())`,
      batchId ? [key, fromLevel, toLevel, reason, requestedBy, batchId] : [key, fromLevel, toLevel, reason, requestedBy],
    );
  }
  await logAdminAction({
    adminId: decidedBy || requestedBy,
    action: 'access_control.level_changed',
    targetType: 'platform_feature',
    targetKey: key,
    description: `Access level ${fromLevel} -> ${toLevel}: ${reason}`,
    before: { level: fromLevel },
    after: { level: toLevel, changeId, requestedBy, approvedBy: decidedBy, ...(batchId ? { batchId } : {}) },
    req,
    client,
  });
}

async function lockFeatureRow(client, key) {
  const { rows } = await client.query(
    `SELECT f.key, f.access_level, f.requires_license, f.legal_hold, f.legal_hold_reason,
            l.license_type, l.license_number, l.region, l.expires_at
       FROM platform_features f
       LEFT JOIN platform_feature_licenses l ON l.feature_key = f.key
      WHERE f.key = $1
      FOR UPDATE OF f`,
    [key],
  );
  const row = rows[0];
  if (!row) throw new AppError('Feature not found.', 404, 'feature_not_found');
  return row;
}

function rowLicense(row) {
  return row.license_number
    ? { type: row.license_type, number: row.license_number, region: row.region, expiresAt: row.expires_at }
    : null;
}

function assertLicenseForOpenLevel(def, row, toLevel) {
  const licensed = def.requiresLicense || row.requires_license;
  if (licensed && OPEN_LEVELS.has(toLevel) && !registry.licenseValid(rowLicense(row))) {
    throw new AppError(
      'Record a valid, unexpired license before opening this feature to the general public.',
      409,
      'license_required',
    );
  }
}

// Slice 4 (D-1259): a legal-held feature cannot graduate to a more open
// tier. Demotions stay allowed while held. Checked at proposal and
// re-checked at the second approval.
function assertLegalHoldForGraduation(row, toLevel) {
  if (row.legal_hold && isGraduation(row.access_level, toLevel)) {
    throw new AppError(
      'This feature is held for legal clearance and cannot graduate to a more open tier until the hold is cleared by two admins.',
      409,
      'legal_hold_blocks_graduation',
    );
  }
}

/**
 * Request a level change. Slice 4 (D-1254): EVERY tier change is
 * two-admin now, not just licensed opens. The proposal records the
 * first approval (requested_by = first_approved_by) and waits for a
 * second, distinct admin; nothing applies at proposal time.
 * A legal-held feature cannot graduate (D-1259); the hold is re-checked
 * at approval. A tier change touches no invite-request rows (D-1256):
 * denied requests stay denied and mint no grant.
 * @returns {{ status: 'pending_second_approval', changeId }}
 */
async function requestLevelChange({ key, level, reason, adminId, req }) {
  const def = requireDefinition(key);
  if (!LEVELS.includes(level)) throw new AppError('Unknown access level.', 400, 'invalid_level');
  const why = requireReason(reason);
  const result = await withTransaction(pool, async (client) => {
    await expireStalePending(client);
    const row = await lockFeatureRow(client, def.key);
    if (row.access_level === level) throw new AppError('The feature is already at that level.', 409, 'level_unchanged');
    const { rows: pend } = await client.query(
      `SELECT id FROM platform_feature_level_changes WHERE feature_key = $1 AND status = 'pending_second_approval'`,
      [def.key],
    );
    if (pend.length) throw new AppError('A change for this feature is waiting for a second admin.', 409, 'change_pending');
    assertLicenseForOpenLevel(def, row, level);
    assertLegalHoldForGraduation(row, level);
    const { rows } = await client.query(
      `INSERT INTO platform_feature_level_changes
         (feature_key, from_level, to_level, reason, status, requested_by,
          first_approved_by, first_approved_at, expires_at)
       VALUES ($1, $2, $3, $4, 'pending_second_approval', $5, $5, NOW(), $6)
       RETURNING id`,
      [def.key, row.access_level, level, why, adminId, new Date(Date.now() + PENDING_TTL_MS)],
    );
    await logAdminAction({
      adminId,
      action: 'access_control.level_change_requested',
      targetType: 'platform_feature',
      targetKey: def.key,
      description: `Requested ${row.access_level} -> ${level} (needs a second admin): ${why}`,
      before: { level: row.access_level },
      after: { level, changeId: rows[0].id },
      req,
      client,
    });
    return { status: 'pending_second_approval', changeId: rows[0].id };
  }, 'access_control.level_change');
  registry.invalidate();
  return result;
}

function assertSecondStage(stage) {
  if (stage !== 'second') {
    throw new AppError('This request has no recorded proposer, so it cannot be approved. Request it again.', 409, 'access_control_first_approval_required');
  }
}

async function lockPendingChange(client, changeId) {
  const { rows } = await client.query(
    `SELECT * FROM platform_feature_level_changes WHERE id = $1 FOR UPDATE`,
    [changeId],
  );
  const change = rows[0];
  if (!change) throw new AppError('Change not found.', 404, 'change_not_found');
  if (change.status !== 'pending_second_approval') throw new AppError('This change is no longer pending.', 409, 'change_not_pending');
  if (change.expires_at && new Date(change.expires_at) < new Date()) {
    await client.query(`UPDATE platform_feature_level_changes SET status = 'expired', decided_at = NOW() WHERE id = $1`, [changeId]);
    throw new AppError('This change expired. Request it again.', 409, 'change_expired');
  }
  return change;
}

/**
 * Slice 4 (D-1254/D-1255): the second approval for a tier change runs
 * through the shared accessDualApproval service, exactly like a slice-3
 * grant approval. The proposal is the first approval, so this step is
 * always the second stage: the approver must differ from the proposer
 * (self-approval forbidden). The license and the legal hold are both
 * re-checked here, because either may have changed since the proposal.
 * A demotion (D-1257) takes effect immediately and denies unqualified
 * use at the gate from this moment; the flip writes a dedicated
 * tier_demoted audit row and notifies the identifiable affected users
 * (active grant holders and pending requesters) after the transaction.
 */
async function approveChange({ changeId, adminId, note, req }) {
  const result = await withTransaction(pool, async (client) => {
    const change = await lockPendingChange(client, changeId);
    const approvalRecord = {
      first_approved_by: change.first_approved_by || change.requested_by,
      second_approved_by: change.second_approved_by || null,
    };
    const { stage, fields } = approvalFieldsFor(approvalRecord, adminId);
    // Fail closed: with no proposer on record (requested_by cleared when that
    // admin was deleted) the shared helper resolves the FIRST stage and returns
    // no second-approval fields, which would apply this with no recorded
    // second approver. Dual approval means two people; refuse instead.
    assertSecondStage(stage);
    const def = requireDefinition(change.feature_key);
    const row = await lockFeatureRow(client, change.feature_key);
    if (row.access_level !== change.from_level) {
      throw new AppError('The feature changed since this was requested. Request it again.', 409, 'change_stale');
    }
    // Re-check at approval: the license may have expired or been removed,
    // and a legal hold may have been set since the proposal.
    assertLicenseForOpenLevel(def, row, change.to_level);
    assertLegalHoldForGraduation(row, change.to_level);
    if (note) {
      await client.query('UPDATE platform_feature_level_changes SET decision_note = $2 WHERE id = $1', [changeId, String(note).slice(0, 1000)]);
    }
    await client.query(
      `UPDATE platform_feature_level_changes
          SET second_approved_by = $2, second_approved_at = $3
        WHERE id = $1`,
      [changeId, fields.second_approved_by, fields.second_approved_at],
    );
    await applyLevel(client, {
      key: change.feature_key,
      fromLevel: change.from_level,
      toLevel: change.to_level,
      reason: change.reason,
      requestedBy: change.requested_by,
      decidedBy: adminId,
      changeId,
      req,
    });
    const demoted = isDemotion(change.from_level, change.to_level);
    let notifyUserIds = [];
    if (demoted) {
      const [{ rows: grants }, { rows: requests }] = await Promise.all([
        client.query(
          `SELECT user_id FROM platform_feature_grants WHERE feature_key = $1 AND revoked_at IS NULL`,
          [change.feature_key],
        ),
        client.query(
          `SELECT user_id FROM platform_feature_invite_requests
            WHERE feature_key = $1 AND status IN ('pending', 'pending_second_approval', 'awaiting_identity')`,
          [change.feature_key],
        ),
      ]);
      notifyUserIds = [...new Set([...(grants || []).map((g) => g.user_id), ...(requests || []).map((r) => r.user_id)])];
      await logAdminAction({
        adminId,
        action: 'access_control.tier_demoted',
        targetType: 'platform_feature',
        targetKey: change.feature_key,
        description: `Tier demoted ${change.from_level} -> ${change.to_level}: ${change.reason} (${(grants || []).length} active grant(s) kept, ${(requests || []).length} pending request(s) untouched)`,
        before: { level: change.from_level },
        after: { level: change.to_level, changeId, activeGrants: (grants || []).length, pendingRequests: (requests || []).length },
        req,
        client,
      });
    }
    return { status: 'applied', featureKey: change.feature_key, fromLevel: change.from_level, toLevel: change.to_level, demoted, notifyUserIds };
  }, 'access_control.approve_change');
  registry.invalidate();
  if (result.demoted) {
    for (const userId of result.notifyUserIds || []) {
      // eslint-disable-next-line no-await-in-loop
      await notifyTierDemotion({ userId, featureKey: result.featureKey, fromLevel: result.fromLevel, toLevel: result.toLevel });
    }
  }
  return { status: result.status, featureKey: result.featureKey, ...(result.demoted ? { demoted: true } : {}) };
}

async function decideChange({ changeId, adminId, note, req, status }) {
  return withTransaction(pool, async (client) => {
    const change = await lockPendingChange(client, changeId);
    if (status === 'cancelled' && String(change.requested_by) !== String(adminId)) {
      throw new AppError('Only the admin who requested this change can cancel it.', 403, 'change_cancel_forbidden');
    }
    await client.query(
      `UPDATE platform_feature_level_changes
          SET status = $2, decided_by = $3, decided_at = NOW(), decision_note = $4
        WHERE id = $1`,
      [changeId, status, adminId, note ? String(note).slice(0, 1000) : null],
    );
    await logAdminAction({
      adminId,
      action: status === 'rejected' ? 'access_control.level_change_rejected' : 'access_control.level_change_cancelled',
      targetType: 'platform_feature',
      targetKey: change.feature_key,
      description: `${status} ${change.from_level} -> ${change.to_level}${note ? `: ${note}` : ''}`,
      before: { status: 'pending_second_approval' },
      after: { status, changeId },
      req,
      client,
    });
    return { status, featureKey: change.feature_key };
  }, `access_control.${status}_change`);
}

const rejectChange = (args) => decideChange({ ...args, status: 'rejected' });
const cancelChange = (args) => decideChange({ ...args, status: 'cancelled' });

// ── Legal-clearance hold (slice 4, D-1232/D-1258/D-1259) ────────────────

/**
 * Demotion notice (D-1257/D-1260): the tier changed under a user who
 * holds an explicit grant or has a pending request. Best-effort like
 * the slice-3 decision notices: a notification failure must never fail
 * the tier change itself. Uses the existing access_control_grant type
 * (already in the notification catalog), with decision 'tier_changed'.
 */
async function notifyTierDemotion({ userId, featureKey, fromLevel, toLevel }) {
  try {
    const { sendNotification } = require('../notificationService');
    await sendNotification({
      userId,
      type: 'access_control_grant',
      title: `Access tier changed for ${featureKey}`,
      body: `The ${featureKey} feature moved from ${fromLevel} to ${toLevel}. Your approved access is unchanged; new users now need to meet the ${toLevel} tier.`,
      data: { featureKey, decision: 'tier_changed', fromLevel, toLevel },
      action_url: `${appUrl()}/early-access/${encodeURIComponent(featureKey)}`,
      sequence: `tier_changed:${featureKey}:${toLevel}`,
    });
  } catch (err) {
    logger.warn?.('[accessControl] tier-demotion notification failed', { userId, featureKey, error: err.message });
  }
}

/**
 * Set a legal hold. Single admin + required reason (D-1258): holding is
 * the fail-closed direction. The feature must already be at invite_only
 * or off (D-1259); a hold on a public or pro feature would block
 * nothing visible. The hold itself never moves money; it gates access.
 */
async function setLegalHold({ key, reason, adminId, req }) {
  const def = requireDefinition(key);
  const why = requireReason(reason);
  const result = await withTransaction(pool, async (client) => {
    const row = await lockFeatureRow(client, def.key);
    if (row.legal_hold) throw new AppError('This feature already has a legal hold.', 409, 'legal_hold_already_set');
    if (!['invite_only', 'off'].includes(row.access_level)) {
      throw new AppError('Move the feature to invite-only before setting a legal hold.', 409, 'legal_hold_requires_invite_only');
    }
    await client.query(
      'UPDATE platform_features SET legal_hold = TRUE, legal_hold_reason = $2, updated_by = $3, updated_at = NOW() WHERE key = $1',
      [def.key, why, adminId],
    );
    await logAdminAction({
      adminId,
      action: 'access_control.legal_hold_set',
      targetType: 'platform_feature',
      targetKey: def.key,
      description: `Legal hold set: ${why}`,
      before: { legalHold: false, level: row.access_level },
      after: { legalHold: true, reason: why },
      req,
      client,
    });
    return { legalHold: { held: true, reason: why } };
  }, 'access_control.set_legal_hold');
  registry.invalidate();
  return result;
}

async function lockPendingLegalHoldClear(client, clearId) {
  const { rows } = await client.query(
    `SELECT * FROM platform_feature_legal_hold_clears WHERE id = $1 FOR UPDATE`,
    [clearId],
  );
  const clear = rows[0];
  if (!clear) throw new AppError('Legal hold clear not found.', 404, 'legal_hold_clear_not_found');
  if (clear.status !== 'pending_second_approval') throw new AppError('This clear is no longer pending.', 409, 'legal_hold_clear_not_pending');
  if (clear.expires_at && new Date(clear.expires_at) < new Date()) {
    await client.query(`UPDATE platform_feature_legal_hold_clears SET status = 'expired', decided_at = NOW() WHERE id = $1`, [clearId]);
    throw new AppError('This clear expired. Request it again.', 409, 'legal_hold_clear_expired');
  }
  return clear;
}

/**
 * Propose clearing a legal hold. The proposal is the first approval;
 * a distinct second admin must approve (D-1258) before the hold lifts.
 */
async function proposeLegalHoldClear({ key, reason, adminId, req }) {
  const def = requireDefinition(key);
  const why = requireReason(reason);
  const result = await withTransaction(pool, async (client) => {
    await expireStaleLegalHoldClears(client);
    const row = await lockFeatureRow(client, def.key);
    if (!row.legal_hold) throw new AppError('This feature has no legal hold to clear.', 409, 'legal_hold_not_set');
    const { rows: pend } = await client.query(
      `SELECT id FROM platform_feature_legal_hold_clears WHERE feature_key = $1 AND status = 'pending_second_approval'`,
      [def.key],
    );
    if (pend.length) throw new AppError('A legal hold clear for this feature is waiting for a second admin.', 409, 'legal_hold_clear_pending');
    const { rows } = await client.query(
      `INSERT INTO platform_feature_legal_hold_clears
         (feature_key, reason, status, requested_by, first_approved_by, first_approved_at, expires_at)
       VALUES ($1, $2, 'pending_second_approval', $3, $3, NOW(), $4)
       RETURNING id`,
      [def.key, why, adminId, new Date(Date.now() + PENDING_TTL_MS)],
    );
    await logAdminAction({
      adminId,
      action: 'access_control.legal_hold_clear_requested',
      targetType: 'platform_feature',
      targetKey: def.key,
      description: `Requested legal hold clear (needs a second admin): ${why}`,
      before: { legalHold: true, reason: row.legal_hold_reason },
      after: { clearId: rows[0].id },
      req,
      client,
    });
    return { status: 'pending_second_approval', clearId: rows[0].id };
  }, 'access_control.propose_legal_hold_clear');
  registry.invalidate();
  return result;
}

/** Second approval: the shared service enforces a distinct approver. */
async function approveLegalHoldClear({ clearId, adminId, note, req }) {
  const result = await withTransaction(pool, async (client) => {
    const clear = await lockPendingLegalHoldClear(client, clearId);
    const approvalRecord = {
      first_approved_by: clear.first_approved_by || clear.requested_by,
      second_approved_by: clear.second_approved_by || null,
    };
    const { stage, fields } = approvalFieldsFor(approvalRecord, adminId);
    // Fail closed: with no proposer on record (requested_by cleared when that
    // admin was deleted) the shared helper resolves the FIRST stage and returns
    // no second-approval fields, which would apply this with no recorded
    // second approver. Dual approval means two people; refuse instead.
    assertSecondStage(stage);
    if (note) {
      await client.query('UPDATE platform_feature_legal_hold_clears SET decision_note = $2 WHERE id = $1', [clearId, String(note).slice(0, 1000)]);
    }
    await client.query(
      `UPDATE platform_feature_legal_hold_clears
          SET second_approved_by = $2, second_approved_at = $3, status = 'applied',
              decided_by = $2, decided_at = NOW()
        WHERE id = $1`,
      [clearId, fields.second_approved_by, fields.second_approved_at],
    );
    await client.query(
      'UPDATE platform_features SET legal_hold = FALSE, legal_hold_reason = NULL, updated_at = NOW() WHERE key = $1',
      [clear.feature_key],
    );
    await logAdminAction({
      adminId,
      action: 'access_control.legal_hold_cleared',
      targetType: 'platform_feature',
      targetKey: clear.feature_key,
      description: `Legal hold cleared: ${clear.reason}`,
      before: { legalHold: true },
      after: { legalHold: false, clearId, requestedBy: clear.requested_by, approvedBy: adminId },
      req,
      client,
    });
    return { status: 'applied', featureKey: clear.feature_key };
  }, 'access_control.approve_legal_hold_clear');
  registry.invalidate();
  return result;
}

async function decideLegalHoldClear({ clearId, adminId, note, req, status }) {
  return withTransaction(pool, async (client) => {
    const clear = await lockPendingLegalHoldClear(client, clearId);
    if (status === 'cancelled' && String(clear.requested_by) !== String(adminId)) {
      throw new AppError('Only the admin who requested this clear can cancel it.', 403, 'legal_hold_clear_cancel_forbidden');
    }
    await client.query(
      `UPDATE platform_feature_legal_hold_clears
          SET status = $2, decided_by = $3, decided_at = NOW(), decision_note = $4
        WHERE id = $1`,
      [clearId, status, adminId, note ? String(note).slice(0, 1000) : null],
    );
    await logAdminAction({
      adminId,
      action: status === 'rejected' ? 'access_control.legal_hold_clear_rejected' : 'access_control.legal_hold_clear_cancelled',
      targetType: 'platform_feature',
      targetKey: clear.feature_key,
      description: `Legal hold clear ${status}${note ? `: ${note}` : ''}`,
      before: { status: 'pending_second_approval' },
      after: { status, clearId },
      req,
      client,
    });
    return { status, featureKey: clear.feature_key };
  }, `access_control.legal_hold_clear_${status}`);
}

const rejectLegalHoldClear = (args) => decideLegalHoldClear({ ...args, status: 'rejected' });
const cancelLegalHoldClear = (args) => decideLegalHoldClear({ ...args, status: 'cancelled' });

function cleanText(value, max, field, { required = false } = {}) {
  const text = value == null ? '' : String(value).trim();
  if (required && !text) throw new AppError(`${field} is required.`, 400, `${field}_required`);
  if (text.length > max) throw new AppError(`${field} is too long.`, 400, `${field}_too_long`);
  return text || null;
}

async function recordLicense({ key, body, adminId, req }) {
  const def = requireDefinition(key);
  const license = {
    type: cleanText(body?.type, 120, 'type', { required: true }),
    number: cleanText(body?.number, 120, 'number', { required: true }),
    region: cleanText(body?.region, 120, 'region', { required: true }),
    documentRef: cleanText(body?.documentRef, 500, 'documentRef'),
    notes: cleanText(body?.notes, 1000, 'notes'),
    expiresAt: null,
  };
  if (body?.expiresAt) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(body.expiresAt))) throw new AppError('Expiry must be a date (YYYY-MM-DD).', 400, 'expires_at_invalid');
    license.expiresAt = String(body.expiresAt);
    if (!registry.licenseValid(license)) throw new AppError('This license has already expired.', 400, 'license_expired');
  }
  if (license.documentRef && !/^(https:\/\/|s3:\/\/|r2:\/\/|doc:)/i.test(license.documentRef)) {
    throw new AppError('Document must be an https link or a storage reference.', 400, 'document_ref_invalid');
  }
  const why = requireReason(body?.reason || 'License record updated');
  await withTransaction(pool, async (client) => {
    const row = await lockFeatureRow(client, def.key);
    await client.query(
      `INSERT INTO platform_feature_licenses
         (feature_key, license_type, license_number, region, expires_at, document_ref, notes, recorded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (feature_key) DO UPDATE SET
         license_type = EXCLUDED.license_type, license_number = EXCLUDED.license_number,
         region = EXCLUDED.region, expires_at = EXCLUDED.expires_at,
         document_ref = EXCLUDED.document_ref, notes = EXCLUDED.notes,
         recorded_by = EXCLUDED.recorded_by, recorded_at = NOW(), updated_at = NOW()`,
      [def.key, license.type, license.number, license.region, license.expiresAt, license.documentRef, license.notes, adminId],
    );
    await logAdminAction({
      adminId,
      action: 'access_control.license_recorded',
      targetType: 'platform_feature',
      targetKey: def.key,
      description: `License record saved: ${why}`,
      before: rowLicense(row),
      after: license,
      req,
      client,
    });
  }, 'access_control.record_license');
  registry.invalidate();
  return { saved: true };
}

async function removeLicense({ key, reason, adminId, req }) {
  const def = requireDefinition(key);
  const why = requireReason(reason);
  await withTransaction(pool, async (client) => {
    const row = await lockFeatureRow(client, def.key);
    await client.query('DELETE FROM platform_feature_licenses WHERE feature_key = $1', [def.key]);
    await logAdminAction({
      adminId,
      action: 'access_control.license_removed',
      targetType: 'platform_feature',
      targetKey: def.key,
      description: `License record removed: ${why}`,
      before: rowLicense(row),
      after: null,
      req,
      client,
    });
  }, 'access_control.remove_license');
  registry.invalidate();
  return { removed: true };
}

/**
 * Mark a feature as needing a license. One-way by design: once marked, the
 * license lock applies (public/pro need a valid record and a second admin).
 * Catalog-licensed features are always licensed; un-marking is a reviewed
 * code change, so one admin can never remove the lock alone.
 */
async function markRequiresLicense({ key, reason, adminId, req }) {
  const def = requireDefinition(key);
  const why = requireReason(reason);
  await withTransaction(pool, async (client) => {
    const row = await lockFeatureRow(client, def.key);
    if (row.requires_license || def.requiresLicense) throw new AppError('This feature already needs a license.', 409, 'already_requires_license');
    await client.query(
      'UPDATE platform_features SET requires_license = TRUE, updated_by = $2, updated_at = NOW() WHERE key = $1',
      [def.key, adminId],
    );
    await logAdminAction({
      adminId,
      action: 'access_control.marked_requires_license',
      targetType: 'platform_feature',
      targetKey: def.key,
      description: `Marked as needing a license: ${why}`,
      before: { requiresLicense: false, level: row.access_level },
      after: { requiresLicense: true },
      req,
      client,
    });
  }, 'access_control.mark_requires_license');
  registry.invalidate();
  return { requiresLicense: true };
}

async function listLicenses() {
  const reg = await registry.getRegistry();
  return FEATURES.filter((def) => reg.get(def.key)?.requiresLicense || reg.get(def.key)?.license)
    .map((def) => ({ key: def.key, sector: def.sector, level: reg.get(def.key).level, license: licenseSummary(reg.get(def.key).license) }));
}

// ── Invites ─────────────────────────────────────────────────────────────

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const INVITE_EMAIL = {
  en: { subject: 'Your OxSteed early access invite', body: (c, l) => `You're invited to try a new OxSteed feature before everyone else.\n\nYour invite code: ${c}\n\nOpen ${l} and sign in to start.` },
  fr: { subject: 'Votre invitation à l’accès anticipé OxSteed', body: (c, l) => `Vous êtes invité à essayer une nouvelle fonctionnalité OxSteed en avant-première.\n\nVotre code d’invitation : ${c}\n\nOuvrez ${l} et connectez-vous pour commencer.` },
  es: { subject: 'Tu invitación de acceso anticipado a OxSteed', body: (c, l) => `Te invitamos a probar una nueva función de OxSteed antes que nadie.\n\nTu código de invitación: ${c}\n\nAbre ${l} e inicia sesión para empezar.` },
  ht: { subject: 'Envitasyon aksè bonè OxSteed ou', body: (c, l) => `Nou envite w eseye yon nouvo fonksyon OxSteed anvan tout moun.\n\nKòd envitasyon ou: ${c}\n\nOuvri ${l} epi konekte pou kòmanse.` },
  ar: { subject: 'دعوتك للوصول المبكر إلى OxSteed', body: (c, l) => `أنت مدعو لتجربة ميزة جديدة في OxSteed قبل الجميع.\n\nرمز الدعوة الخاص بك: ${c}\n\nافتح ${l} وسجّل الدخول للبدء.` },
};

const ACCESS_GRANTED_EMAIL = {
  en: { subject: 'Your OxSteed early access is ready', body: (l) => `Good news: your early access request was approved.\n\nOpen ${l} to get started.` },
  fr: { subject: 'Votre accès anticipé OxSteed est prêt', body: (l) => `Bonne nouvelle : votre demande d’accès anticipé a été approuvée.\n\nOuvrez ${l} pour commencer.` },
  es: { subject: 'Tu acceso anticipado a OxSteed está listo', body: (l) => `Buenas noticias: tu solicitud de acceso anticipado fue aprobada.\n\nAbre ${l} para empezar.` },
  ht: { subject: 'Aksè bonè OxSteed ou pare', body: (l) => `Bon nouvèl: yo apwouve demann aksè bonè ou.\n\nOuvri ${l} pou kòmanse.` },
  ar: { subject: 'وصولك المبكر إلى OxSteed جاهز', body: (l) => `خبر سار: تمت الموافقة على طلب الوصول المبكر الخاص بك.\n\nافتح ${l} للبدء.` },
};

async function sendAccessGrantedEmail({ userId, featureKey }) {
  try {
    const { rows } = await pool.query(contactRead.encrypted?`SELECT id, ${contactRead.project(['email'])}, preferred_language FROM users WHERE id = $1 AND deleted_at IS NULL`:'SELECT email, preferred_language FROM users WHERE id = $1', [userId]);
    const u = contactRead.hydrate(rows?.[0],['email']);
    if (!u?.email) return false;
    const copy = ACCESS_GRANTED_EMAIL[String(u.preferred_language || '').slice(0, 2)] || ACCESS_GRANTED_EMAIL.en;
    const link = `${appUrl()}/early-access/${encodeURIComponent(featureKey)}`;
    const sent = await sendEmail({ to: u.email, subject: copy.subject, text: copy.body(link) });
    return !(sent && sent.success === false);
  } catch {
    return false;
  }
}

/**
 * Slice 3 (D-1247): user notification on a grant decision, through the
 * existing notificationService (in-app + email by default). Delivery is
 * best-effort: a notification failure must never roll back or fail the
 * decision itself, so every send is contained here and only logged.
 * Activation keeps the existing localized granted email above, so the
 * in-app copy for activation suppresses the service email channel and
 * the user is not emailed twice.
 */
async function notifyAccessDecision({ userId, featureKey, requestId, kind, reason = null, note = null }) {
  const copy = {
    granted: {
      title: 'Your OxSteed early access is ready',
      body: `Your early access request for ${featureKey} was approved.`,
    },
    denied: {
      title: 'Your OxSteed early access request was declined',
      body: `Your early access request for ${featureKey} was declined${note ? `: ${note}` : '.'}`,
    },
    identity_blocked: {
      title: 'Verify your identity to finish your early access request',
      body: reason === 'identity_verification_stale'
        ? `Your early access request for ${featureKey} was approved by two admins, but your identity verification has expired. Verify your identity again to activate access.`
        : `Your early access request for ${featureKey} was approved by two admins, but identity verification is still needed. Verify your identity to activate access.`,
    },
  }[kind];
  if (!copy) return;
  try {
    const { sendNotification } = require('../notificationService');
    await sendNotification({
      userId,
      type: 'access_control_grant',
      title: copy.title,
      body: copy.body,
      data: { requestId, featureKey, decision: kind, ...(reason ? { reason } : {}) },
      action_url: `${appUrl()}/early-access/${encodeURIComponent(featureKey)}`,
      sequence: `${kind}:${requestId}`,
      ...(kind === 'granted' ? { emailChannel: false } : {}),
    });
  } catch (err) {
    logger.warn?.('[accessControl] grant-decision notification failed', { userId, featureKey, kind, error: err.message });
  }
}

async function sendInviteEmail({ email, code, featureKey, language }) {
  const copy = INVITE_EMAIL[String(language || '').slice(0, 2)] || INVITE_EMAIL.en;
  const link = `${appUrl()}/early-access/${encodeURIComponent(featureKey)}`;
  try {
    const sent = await sendEmail({ to: email, subject: copy.subject, text: copy.body(code, link) });
    return !(sent && sent.success === false);
  } catch {
    return false;
  }
}

/**
 * Bulk invite by email and/or user id. Codes are returned once (and emailed);
 * only an HMAC is stored.
 */
async function createInvites({ key, emails = [], userIds = [], expiresInDays, adminId, req, requestId = null, countryException = null }) {
  const def = requireDefinition(key);
  const days = expiresInDays == null ? INVITE_TTL_DAYS_DEFAULT : Number(expiresInDays);
  if (!Number.isInteger(days) || days < 1 || days > INVITE_TTL_DAYS_MAX) {
    throw new AppError(`Expiry must be 1 to ${INVITE_TTL_DAYS_MAX} days.`, 400, 'invite_expiry_invalid');
  }
  const cleanEmails = [...new Set((Array.isArray(emails) ? emails : String(emails).split(/[\s,;]+/))
    .map((e) => String(e || '').trim().toLowerCase()).filter(Boolean))];
  const bad = cleanEmails.filter((e) => !EMAIL_RE.test(e) || e.length > 254);
  if (bad.length) throw new AppError(`Invalid email: ${bad.slice(0, 3).join(', ')}`, 400, 'invite_email_invalid');
  const cleanUserIds = [...new Set((Array.isArray(userIds) ? userIds : []).map(String).filter(Boolean))];
  if (!cleanEmails.length && !cleanUserIds.length) throw new AppError('Add at least one email or user.', 400, 'invite_target_required');
  if (cleanEmails.length + cleanUserIds.length > MAX_INVITES_PER_CALL) {
    throw new AppError(`Up to ${MAX_INVITES_PER_CALL} invites at a time.`, 400, 'invite_batch_too_large');
  }
  const expiresAt = new Date(Date.now() + days * 86_400_000);
  const created = await withTransaction(pool, async (client) => {
    const targets=await selectInviteTargets(client,cleanUserIds,cleanEmails);
    const out = [];
    for (const target of targets) {
      const code = newCode();
      // eslint-disable-next-line no-await-in-loop
      const { rows } = await client.query(
        `INSERT INTO platform_feature_invites
           (feature_key, email, user_id, code_hash, expires_at, created_by, request_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id, email, user_id, expires_at`,
        [def.key, target.email, target.userId, hashCode(def.key, code), expiresAt, adminId, requestId],
      );
      // D-1556: an invite can carry a country exception for this person
      // (reason required; money features wait for a second admin). The
      // exception is addressed to the account when known, else the email,
      // so an email-only invite still carries it.
      if (countryException && countryException.reason) {
        // eslint-disable-next-line no-await-in-loop
        await require('./countryAccessService').createException({
          key: def.key,
          userId: target.userId,
          email: target.email,
          reason: countryException.reason,
          expiresAt: countryException.expiresAt || null,
          source: 'invite',
          sourceId: rows[0].id,
          adminId,
          req,
          client,
        });
      }
      out.push({ ...rows[0], code, language: target.language });
    }
    await logAdminAction({
      adminId,
      action: 'access_control.invites_created',
      targetType: 'platform_feature',
      targetKey: def.key,
      description: `Created ${out.length} invite(s), expiring in ${days} day(s)`,
      after: { inviteIds: out.map((i) => i.id), count: out.length, expiresAt },
      req,
      client,
    });
    return out;
  }, 'access_control.create_invites');
  const invites = [];
  for (const invite of created) {
    // eslint-disable-next-line no-await-in-loop
    const emailed = invite.email
      ? await sendInviteEmail({ email: invite.email, code: invite.code, featureKey: def.key, language: invite.language })
      : false;
    invites.push({ id: invite.id, email: invite.email, userId: invite.user_id, expiresAt: invite.expires_at, code: invite.code, emailed });
  }
  return { invites };
}

async function grantAccess(client, { key, userId, source, sourceId = null, grantedBy = null, expiresAt = null }) {
  // #71 (D-1563): an expired grant no longer counts; retire it so a new
  // grant can take its place under the one-active-grant index.
  await client.query(
    `UPDATE platform_feature_grants SET revoked_at = NOW()
      WHERE feature_key = $1 AND user_id = $2 AND revoked_at IS NULL
        AND expires_at IS NOT NULL AND expires_at <= NOW()`,
    [key, userId],
  );
  const { rows } = await client.query(
    expiresAt
      ? `INSERT INTO platform_feature_grants (feature_key, user_id, source, source_id, granted_by, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (feature_key, user_id) WHERE revoked_at IS NULL DO NOTHING
         RETURNING id`
      : `INSERT INTO platform_feature_grants (feature_key, user_id, source, source_id, granted_by)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (feature_key, user_id) WHERE revoked_at IS NULL DO NOTHING
         RETURNING id`,
    expiresAt ? [key, userId, source, sourceId, grantedBy, expiresAt] : [key, userId, source, sourceId, grantedBy],
  );
  const grantId = rows[0]?.id || null;
  // #67 (D-1562): a bundle parent (the Credit program invite) also mints
  // its children, linked to the parent grant so revoking the parent
  // revokes the bundle. Existing child grants are kept as they are.
  const def = getFeatureDefinition(key);
  if (grantId && Array.isArray(def?.bundle)) {
    for (const child of def.bundle) {
      if (!getFeatureDefinition(child)) continue;
      // eslint-disable-next-line no-await-in-loop
      await client.query(
        `UPDATE platform_feature_grants SET revoked_at = NOW()
          WHERE feature_key = $1 AND user_id = $2 AND revoked_at IS NULL
            AND expires_at IS NOT NULL AND expires_at <= NOW()`,
        [child, userId],
      );
      // eslint-disable-next-line no-await-in-loop
      await client.query(
        `INSERT INTO platform_feature_grants (feature_key, user_id, source, source_id, granted_by, expires_at)
         VALUES ($1, $2, 'bundle', $3, $4, $5)
         ON CONFLICT (feature_key, user_id) WHERE revoked_at IS NULL DO NOTHING`,
        [child, userId, grantId, grantedBy, expiresAt || null],
      );
    }
  }
  return grantId;
}

/** Revoke the bundle children minted from one parent grant (#67). */
async function revokeBundleChildren(client, { parentGrantId, adminId }) {
  if (!parentGrantId) return 0;
  const { rowCount } = await client.query(
    `UPDATE platform_feature_grants SET revoked_at = NOW(), revoked_by = $2
      WHERE source = 'bundle' AND source_id = $1 AND revoked_at IS NULL`,
    [parentGrantId, adminId],
  );
  return rowCount || 0;
}

async function revokeInvite({ inviteId, adminId, reason, req }) {
  const why = requireReason(reason);
  const result = await withTransaction(pool, async (client) => {
    const { rows } = await client.query('SELECT * FROM platform_feature_invites WHERE id = $1 FOR UPDATE', [inviteId]);
    const invite = rows[0];
    if (!invite) throw new AppError('Invite not found.', 404, 'invite_not_found');
    if (invite.status === 'revoked') throw new AppError('This invite is already revoked.', 409, 'invite_already_revoked');
    await client.query(
      `UPDATE platform_feature_invites SET status = 'revoked', revoked_by = $2, revoked_at = NOW() WHERE id = $1`,
      [inviteId, adminId],
    );
    let revokedGrantUser = null;
    if (invite.status === 'redeemed' && invite.redeemed_by) {
      const { rows: g } = await client.query(
        `UPDATE platform_feature_grants SET revoked_at = NOW(), revoked_by = $3
          WHERE feature_key = $1 AND user_id = $2 AND revoked_at IS NULL AND source = 'invite'
          RETURNING id, user_id`,
        [invite.feature_key, invite.redeemed_by, adminId],
      );
      revokedGrantUser = g[0]?.user_id || null;
      if (g[0]?.id) await revokeBundleChildren(client, { parentGrantId: g[0].id, adminId });
    }
    await logAdminAction({
      adminId,
      action: 'access_control.invite_revoked',
      targetType: 'platform_feature',
      targetKey: invite.feature_key,
      description: `Invite revoked${revokedGrantUser ? ' and access removed' : ''}: ${why}`,
      before: { status: invite.status, inviteId },
      after: { status: 'revoked', accessRemovedFor: revokedGrantUser },
      req,
      client,
    });
    return { revoked: true, accessRemovedFor: revokedGrantUser };
  }, 'access_control.revoke_invite');
  if (result.accessRemovedFor) registry.invalidateUser(result.accessRemovedFor);
  return result;
}

async function revokeGrant({ grantId, adminId, reason, req }) {
  const why = requireReason(reason);
  const result = await withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      `UPDATE platform_feature_grants SET revoked_at = NOW(), revoked_by = $2
        WHERE id = $1 AND revoked_at IS NULL RETURNING feature_key, user_id`,
      [grantId, adminId],
    );
    if (!rows[0]) throw new AppError('Access not found.', 404, 'grant_not_found');
    const bundleRevoked = await revokeBundleChildren(client, { parentGrantId: grantId, adminId });
    if (bundleRevoked) rows[0].bundleRevoked = bundleRevoked;
    await logAdminAction({
      adminId,
      action: 'access_control.access_removed',
      targetType: 'platform_feature',
      targetKey: rows[0].feature_key,
      description: `Access removed: ${why}`,
      before: { grantId, userId: rows[0].user_id },
      req,
      client,
    });
    return rows[0];
  }, 'access_control.revoke_grant');
  registry.invalidateUser(result.user_id);
  return { revoked: true };
}

async function listInvites({ featureKey = null, status = null, limit = 200 } = {}) {
  const params = [];
  const where = [];
  if (featureKey) { params.push(featureKey); where.push(`i.feature_key = $${params.length}`); }
  if (status === 'expired') where.push(`i.status = 'sent' AND i.expires_at <= NOW()`);
  else if (status === 'sent') where.push(`i.status = 'sent' AND i.expires_at > NOW()`);
  else if (status) { params.push(status); where.push(`i.status = $${params.length}`); }
  params.push(Math.min(Math.max(Number(limit) || 200, 1), 500));
  const { rows } = await pool.query(`
    SELECT i.id, i.feature_key, i.email, i.user_id, i.created_at, i.expires_at, i.redeemed_at, i.revoked_at,
           CASE WHEN i.status = 'sent' AND i.expires_at <= NOW() THEN 'expired' ELSE i.status END AS status,
           TRIM(CONCAT(c.first_name, ' ', c.last_name)) AS created_by_name
      FROM platform_feature_invites i
      LEFT JOIN users c ON c.id = i.created_by
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY i.created_at DESC
     LIMIT $${params.length}`, params);
  return rows || [];
}

/**
 * Redeem an invite code. Invites are personal: the code must belong to an
 * invite addressed to this account (user id or email). Wrong codes count
 * against that person's open invites and lock them after 5 attempts. Every
 * failure returns the same generic error.
 */
async function redeemInvite({ key, code, user }) {
  const def = requireDefinition(key);
  const generic = () => new AppError('That invite code is not valid.', 400, 'invite_invalid');
  if (!user?.id) throw new AppError('Sign in to use your invite.', 401, 'sign_in_required');
  if (!code || String(code).length > 64) throw generic();
  const codeHash = hashCode(def.key, code);
  const outcome = await withTransaction(pool, async (client) => {
    const account=await lockInviteAccount(client,user.id);
    if(!account)return {ok:false};
    const email=account.email;
    const { rows } = await client.query(
      `SELECT id, code_hash, attempts, email, user_id FROM platform_feature_invites
        WHERE feature_key = $1 AND status = 'sent' AND expires_at > NOW()
          AND (user_id = $2 OR (user_id IS NULL AND $3 <> '' AND email IS NOT NULL AND email = $3))
        FOR UPDATE`,
      [def.key, user.id, email],
    );
    if (!rows.length) return { ok: false };
    const match = rows.find((r) => r.code_hash.length === codeHash.length
      && crypto.timingSafeEqual(Buffer.from(r.code_hash), Buffer.from(codeHash)));
    if (!match) {
      await client.query(
        `UPDATE platform_feature_invites
            SET attempts = attempts + 1,
                status = CASE WHEN attempts + 1 >= $2 THEN 'locked' ELSE status END
          WHERE id = ANY($1::uuid[])`,
        [rows.map((r) => r.id), MAX_REDEEM_ATTEMPTS],
      );
      return { ok: false };
    }
    await client.query(
      `UPDATE platform_feature_invites SET status = 'redeemed', redeemed_by = $2, redeemed_at = NOW(), user_id = COALESCE(user_id, $2)
        WHERE id = $1`,
      [match.id, user.id],
    );
    await grantAccess(client, { key: def.key, userId: user.id, source: 'invite', sourceId: match.id });
    // The code proves the invite's own address, not a newly entered email
    // on an explicitly ID-bound account. Preserve verified-email binding.
    if (account.verified || (email && String(match.email || '').trim().toLowerCase() === email)) {
      await require('./countryAccessService').bindEmailExceptions(client, { userId: user.id, email });
    }
    return { ok: true };
  }, 'access_control.redeem_invite');
  if (!outcome.ok) throw generic();
  registry.invalidateUser(user.id);
  return { redeemed: true };
}

async function requestInvite({ key, user, note }) {
  const def = requireDefinition(key);
  if (!user?.id) throw new AppError('Sign in to request an invite.', 401, 'sign_in_required');
  const level = await registry.effectiveLevel(def.key);
  if (level !== 'invite_only') throw new AppError('Invites are not open for this feature.', 409, 'invite_request_closed');
  const decision = await registry.resolveAccess(def.key, user);
  if (decision.allowed) return { status: 'granted' };
  const text = cleanText(note, 500, 'note');
  const { rows } = await pool.query(
    `INSERT INTO platform_feature_invite_requests (feature_key, user_id, note)
     VALUES ($1, $2, $3)
     ON CONFLICT (feature_key, user_id) WHERE status IN ('pending', 'pending_second_approval', 'awaiting_identity') DO NOTHING
     RETURNING id`,
    [def.key, user.id, text],
  );
  // Slice 3 (D-1243): the request filing itself is an audited step, so
  // the two-admin review trail starts at filing, not at first approval.
  // logAdminAction attributes to the requesting user id (admin_id
  // references users); the action name keeps it in the access-control
  // audit stream. Best-effort: a filed request must never fail because
  // its audit row did.
  if (rows[0]?.id) {
    await logAdminAction({
      adminId: user.id,
      action: 'access_control.request_filed',
      targetType: 'platform_feature',
      targetKey: def.key,
      description: `Invite requested${text ? `: ${text}` : ''}`,
      after: { requestId: rows[0].id, userId: user.id, status: 'pending' },
    });
  }
  return { status: 'pending', requestId: rows[0]?.id || null };
}

async function myRequestStatus(key, userId) {
  if (!userId) return null;
  const { rows } = await pool.query(
    `SELECT status, created_at FROM platform_feature_invite_requests
      WHERE feature_key = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT 1`,
    [key, userId],
  );
  return rows[0] || null;
}

/**
 * Slice 3 (D-1248): status 'pending' lists every request still awaiting
 * a decision or activation — 'pending', 'pending_second_approval' and
 * 'awaiting_identity' — so the two-admin queue shows each row with its
 * first/second approval state. Rows carry both approvers (who + when),
 * the identity-block reason, and the user's live invite state for the
 * feature, so the review UI never needs a second round trip for those.
 */
async function listRequests({ featureKey = null, status = 'pending' } = {}) {
  const params = [];
  const where = [];
  if (featureKey) { params.push(featureKey); where.push(`r.feature_key = $${params.length}`); }
  if (status === 'pending') {
    where.push(`r.status IN ('pending', 'pending_second_approval', 'awaiting_identity')`);
  } else if (status) { params.push(status); where.push(`r.status = $${params.length}`); }
  const { rows } = await pool.query(`
    SELECT r.id, r.feature_key, r.user_id, r.note, r.status, r.created_at, r.decided_at,
           r.first_approved_by, r.first_approved_at, r.second_approved_by, r.second_approved_at,
           r.identity_block_reason,
           ${contactRead.encrypted?contactRead.projectJoined(GRANTEE_CONTACT):'u.email'}, TRIM(CONCAT(u.first_name, ' ', u.last_name)) AS name,
           TRIM(CONCAT(fa.first_name, ' ', fa.last_name)) AS first_approved_by_name,
           TRIM(CONCAT(sa.first_name, ' ', sa.last_name)) AS second_approved_by_name,
           -- Slice 5 (D-1275): whether the requester already holds an
           -- active grant for this feature. A granted-but-unverified user
           -- who files a request gets a pending row instead of granted
           -- (fail-closed); the dashboard offers re-verification for
           -- such rows instead of another invite.
           EXISTS (SELECT 1 FROM platform_feature_grants g
                    WHERE g.feature_key = r.feature_key AND g.user_id = r.user_id
                      AND g.revoked_at IS NULL
                      AND (g.expires_at IS NULL OR g.expires_at > NOW())) AS has_active_grant,
           ${contactRead.encrypted?'NULL::text':`(SELECT CASE WHEN i.status = 'sent' AND i.expires_at <= NOW() THEN 'expired' ELSE i.status END
              FROM platform_feature_invites i
             WHERE i.feature_key = r.feature_key
               AND (i.user_id = r.user_id OR (i.user_id IS NULL AND i.email IS NOT NULL AND lower(i.email) = lower(u.email)))
             ORDER BY i.created_at DESC LIMIT 1)`} AS invite_status
      FROM platform_feature_invite_requests r
      JOIN users u ON u.id = r.user_id
      LEFT JOIN users fa ON fa.id = r.first_approved_by
      LEFT JOIN users sa ON sa.id = r.second_approved_by
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY r.created_at DESC LIMIT 300`, params);
  const requests=(rows||[]).map(row=>contactRead.hydrateJoined(row,GRANTEE_CONTACT));
  if(!contactRead.encrypted||!requests.length)return requests;
  // The invite email is a separate addressed snapshot. Resolve status only
  // for already scoped request rows with authenticated canonical contact;
  // do not compare/decrypt users inside SQL or infer a different account.
  const {rows:states}=await pool.query(`SELECT x.request_id,
    (SELECT CASE WHEN i.status='sent' AND i.expires_at<=NOW() THEN 'expired' ELSE i.status END
     FROM platform_feature_invites i WHERE i.feature_key=x.feature_key
       AND (i.user_id=x.user_id OR (i.user_id IS NULL AND x.email IS NOT NULL AND lower(i.email)=x.email))
     ORDER BY i.created_at DESC LIMIT 1) AS invite_status
    FROM unnest($1::uuid[],$2::text[],$3::uuid[],$4::text[]) x(request_id,feature_key,user_id,email)`,
    [requests.map(r=>r.id),requests.map(r=>r.feature_key),requests.map(r=>r.user_id),requests.map(r=>r.email?String(r.email).toLowerCase():null)]);
  const byId=new Map(states.map(r=>[String(r.request_id),r.invite_status]));
  return requests.map(r=>({...r,invite_status:byId.get(String(r.id))??null}));
}

/**
 * Slice 3 (D-1243/D-1244/D-1245): two-admin sign-off for access grants.
 *
 * Approve is a two-stage flow on the shared accessDualApproval
 * mechanism (reused by slice 4 for tier changes):
 *   - stage 1 ('pending'): the first admin records an approval; the
 *     request moves to 'pending_second_approval' and NO grant is minted.
 *   - stage 2 ('pending_second_approval'): a DIFFERENT admin approves;
 *     the slice-2 identity gate then runs, and only if it passes is the
 *     grant minted and the request 'approved'.
 *   - if the gate fails at activation, the request moves to
 *     'awaiting_identity' with identity_block_reason; both approvals
 *     stand, nothing is consumed, and the user is told to re-verify.
 *     Any admin except the requester can retry activation from that
 *     state; the retry re-runs the gate and mints nothing new until it
 *     passes.
 * Self-approval is forbidden at every approve step: an admin approving
 * their own access can never count as either stage. Deny is single
 * admin, fail closed, at either stage. Every step writes an
 * admin_audit_log row naming the acting admin and the affected
 * user/feature; activation and denial notify the user.
 */
async function decideRequest({ requestId, approve, adminId, note, req }) {
  const cleanNote = note ? String(note).slice(0, 1000) : null;
  const result = await withTransaction(pool, async (client) => {
    const { rows } = await client.query('SELECT * FROM platform_feature_invite_requests WHERE id = $1 FOR UPDATE', [requestId]);
    const request = rows[0];
    if (!request) throw new AppError('Request not found.', 404, 'request_not_found');
    if (!['pending', 'pending_second_approval', 'awaiting_identity'].includes(request.status)) {
      throw new AppError('This request was already decided.', 409, 'request_decided');
    }

    const audit = (action, description, after) => logAdminAction({
      adminId,
      action,
      targetType: 'platform_feature',
      targetKey: request.feature_key,
      description,
      after: { requestId, userId: request.user_id, status: request.status, ...after },
      req,
      client,
    });

    if (!approve) {
      await client.query(
        `UPDATE platform_feature_invite_requests SET status = 'denied', decided_by = $2, decided_at = NOW(), decision_note = $3 WHERE id = $1`,
        [requestId, adminId, cleanNote],
      );
      await audit('access_control.request_denied', `Invite request denied${cleanNote ? `: ${cleanNote}` : ''}`, { status: 'denied' });
      return { status: 'denied', userId: request.user_id, featureKey: request.feature_key, notify: 'denied', note: cleanNote };
    }

    // Approve: the requester can never approve their own access, at
    // either stage, and cannot trigger the activation retry either.
    assertNotSelfApproval({ userId: request.user_id }, adminId);

    if (request.status === 'awaiting_identity') {
      // Approvals already stand; this step only re-runs the identity
      // gate. No new approval is recorded or consumed.
      const gate = await requireVerifiedIdentityForInviteFeature(request.user_id, request.feature_key, { client });
      if (!gate.allowed) {
        await client.query(
          `UPDATE platform_feature_invite_requests SET identity_block_reason = $2 WHERE id = $1`,
          [requestId, gate.reason],
        );
        await audit('access_control.request_identity_blocked', `Activation still blocked: ${gate.reason}`, { status: 'awaiting_identity', identityReason: gate.reason });
        return { status: 'awaiting_identity', userId: request.user_id, featureKey: request.feature_key, identityReason: gate.reason };
      }
      await activateGrantedRequest(client, { request, adminId, note: cleanNote, req });
      await audit('access_control.request_approved', 'Invite request approved', { status: 'approved' });
      return { status: 'approved', userId: request.user_id, featureKey: request.feature_key, notify: 'granted' };
    }

    if (hasApproved(request, adminId)) {
      throw new AppError('You already approved this request. A different administrator must give the second approval.', 403, 'access_control_self_approval_forbidden');
    }

    const { stage, fields } = approvalFieldsFor(request, adminId);
    if (stage === 'first') {
      await client.query(
        `UPDATE platform_feature_invite_requests
            SET first_approved_by = $2, first_approved_at = $3, status = 'pending_second_approval'
          WHERE id = $1`,
        [requestId, fields.first_approved_by, fields.first_approved_at],
      );
      await audit('access_control.request_first_approved', 'Invite request approved (1 of 2 approvals)', { status: 'pending_second_approval', approvals: 1 });
      return { status: 'pending_second_approval', userId: request.user_id, featureKey: request.feature_key, approvals: 1 };
    }

    // Second stage: record the second approval, then run the identity
    // gate before anything is granted.
    await client.query(
      `UPDATE platform_feature_invite_requests
          SET second_approved_by = $2, second_approved_at = $3
        WHERE id = $1`,
      [requestId, fields.second_approved_by, fields.second_approved_at],
    );
    await audit('access_control.request_second_approved', 'Invite request approved (2 of 2 approvals)', { status: 'pending_second_approval', approvals: 2 });

    const gate = await requireVerifiedIdentityForInviteFeature(request.user_id, request.feature_key, { client });
    if (!gate.allowed) {
      await client.query(
        `UPDATE platform_feature_invite_requests SET status = 'awaiting_identity', identity_block_reason = $2 WHERE id = $1`,
        [requestId, gate.reason],
      );
      await audit('access_control.request_identity_blocked', `Activation blocked: ${gate.reason}`, { status: 'awaiting_identity', identityReason: gate.reason });
      return { status: 'awaiting_identity', userId: request.user_id, featureKey: request.feature_key, identityReason: gate.reason, notify: 'identity_blocked', approvals: 2 };
    }
    await activateGrantedRequest(client, {
      request: { ...request, second_approved_by: fields.second_approved_by },
      adminId,
      note: cleanNote,
      req,
    });
    await audit('access_control.request_approved', 'Invite request approved', { status: 'approved' });
    return { status: 'approved', userId: request.user_id, featureKey: request.feature_key, notify: 'granted', approvals: 2 };
  }, 'access_control.decide_request');
  registry.invalidateUser(result.userId);
  if (result.notify === 'granted') {
    await sendAccessGrantedEmail({ userId: result.userId, featureKey: result.featureKey });
    await notifyAccessDecision({ userId: result.userId, featureKey: result.featureKey, requestId, kind: 'granted' });
  } else if (result.notify === 'denied') {
    await notifyAccessDecision({ userId: result.userId, featureKey: result.featureKey, requestId, kind: 'denied', note: result.note });
  } else if (result.notify === 'identity_blocked') {
    await notifyAccessDecision({ userId: result.userId, featureKey: result.featureKey, requestId, kind: 'identity_blocked', reason: result.identityReason });
  }
  return { status: result.status, ...(result.identityReason ? { identityReason: result.identityReason } : {}), ...(result.approvals ? { approvals: result.approvals } : {}) };
}

/** Mint the grant and close the request as approved (called inside the decide txn). */
async function activateGrantedRequest(client, { request, adminId, note, req }) {
  await grantAccess(client, { key: request.feature_key, userId: request.user_id, source: 'request', sourceId: request.id, grantedBy: adminId });
  await client.query(
    `UPDATE platform_feature_invite_requests
        SET status = 'approved', decided_by = $2, decided_at = NOW(), decision_note = $3, identity_block_reason = NULL
      WHERE id = $1`,
    [request.id, adminId, note || null],
  );
}

async function listAudit({ featureKey = null, limit = 200 } = {}) {
  const params = [];
  let where = `a.action LIKE 'access_control.%'`;
  if (featureKey) { params.push(featureKey); where += ` AND a.target_key = $${params.length}`; }
  params.push(Math.min(Math.max(Number(limit) || 200, 1), 500));
  const { rows } = await pool.query(`
    SELECT a.id, a.action, a.target_key AS feature_key, a.description, a.before_state, a.after_state,
           a.created_at, a.admin_id, TRIM(CONCAT(u.first_name, ' ', u.last_name)) AS admin_name
      FROM admin_audit_log a
      LEFT JOIN users u ON u.id = a.admin_id
     WHERE ${where}
     ORDER BY a.created_at DESC
     LIMIT $${params.length}`, params);
  return rows || [];
}

module.exports = {
  MAX_REDEEM_ATTEMPTS,
  PENDING_TTL_MS,
  hashCode,
  newCode,
  listFeatures,
  getFeature,
  requestLevelChange,
  approveChange,
  rejectChange,
  cancelChange,
  setLegalHold,
  proposeLegalHoldClear,
  approveLegalHoldClear,
  rejectLegalHoldClear,
  cancelLegalHoldClear,
  recordLicense,
  removeLicense,
  markRequiresLicense,
  listLicenses,
  createInvites,
  revokeInvite,
  revokeGrant,
  listInvites,
  redeemInvite,
  requestInvite,
  myRequestStatus,
  listRequests,
  decideRequest,
  listAudit,
  // Shared with the sector service (same rules, same audit trail).
  _internals: {
    OPEN_LEVELS,
    EMAIL_RE,
    INVITE_TTL_DAYS_DEFAULT,
    INVITE_TTL_DAYS_MAX,
    MAX_INVITES_PER_CALL,
    inviteSecret,
    appUrl,
    requireReason,
    cleanText,
    licenseSummary,
    expireStalePending,
    expireStaleLegalHoldClears,
    lockFeatureRow,
    rowLicense,
    applyLevel,
    grantAccess,
    revokeBundleChildren,
    assertLegalHoldForGraduation,
  },
};
