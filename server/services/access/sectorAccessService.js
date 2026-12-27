'use strict';
const {lockInviteAccount}=require('./inviteContact');

/**
 * Access control center: sectors, bulk switching, the new-user starter set
 * and multi-sector invites.
 *
 * Rules (see featureRegistry for resolution):
 *   - Effective access is the stricter of the sector level and the feature
 *     level. A sector switch never rewrites feature rows.
 *   - A licensed feature without a valid license stays invite_only whatever
 *     its sector says; opening it is "held back", never applied.
 *   - Any change that would open a licensed feature further (a feature with
 *     a valid license, or a sector whose licensed features would become more
 *     open) waits for a second, different admin (maker-checker).
 *   - Slice 0 (D-1276): the same maker-checker applies to every graduation,
 *     licensed or not. A bulk move to a more open tier (a feature level, or
 *     a sector level that opens a feature's effective level) waits for a
 *     second, different admin; demotions still apply at once.
 *   - A feature held for legal clearance never graduates by bulk (D-1277):
 *     feature bulk holds it back, sector bulk waits and the approval
 *     re-checks the hold and refuses while it is set.
 *   - Bulk changes need a reason, share a batch id and are written to the
 *     admin audit log one entry per item.
 *   - Staff-only sectors are listed but locked.
 */

const crypto = require('crypto');
const pool = require('../../db');
const AppError = require('../../utils/appError');
const { withTransaction } = require('../../utils/transaction');
const { sendEmail } = require('../../utils/email');
const { logAdminAction } = require('../auditService');
const { assertDistinctAdmins } = require('../lender/dualApproval');
const registry = require('./featureRegistry');
const { FEATURES, LEVELS, getFeatureDefinition } = require('./featureCatalog');
const {
  SECTORS,
  RANK,
  RECOMMENDED_STARTER,
  NEW_USER_DAYS_MAX,
  getSectorDefinition,
  sectorKeyForFeature,
  featureKeysForSector,
  stricterLevel,
} = require('./sectorCatalog');
const featureService = require('./featureAccessService');

const {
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
  lockFeatureRow,
  rowLicense,
  applyLevel,
  grantAccess,
  assertLegalHoldForGraduation,
} = featureService._internals;

const PENDING_TTL_MS = featureService.PENDING_TTL_MS;
const MAX_REDEEM_ATTEMPTS = featureService.MAX_REDEEM_ATTEMPTS;
const MAX_BULK_ITEMS = 100;
const MAX_SECTORS_PER_INVITE = SECTORS.length;

const opens = (from, to) => (RANK[to] ?? 3) < (RANK[from] ?? 3);

function requireSector(key) {
  const def = getSectorDefinition(String(key || ''));
  if (!def) throw new AppError('Sector not found.', 404, 'sector_not_found');
  return def;
}

function requireLevel(level) {
  if (!LEVELS.includes(level)) throw new AppError('Unknown access level.', 400, 'invalid_level');
  return level;
}

function cleanKeys(keys, field) {
  const list = [...new Set((Array.isArray(keys) ? keys : []).map((k) => String(k || '').trim()).filter(Boolean))];
  if (!list.length) throw new AppError(`Select at least one ${field}.`, 400, `${field}_required`);
  if (list.length > MAX_BULK_ITEMS) throw new AppError(`Up to ${MAX_BULK_ITEMS} at a time.`, 400, 'bulk_too_large');
  return list;
}

function isLicensed(row) {
  return Boolean(row?.requiresLicense);
}

function licenseOk(row) {
  return registry.licenseValid(row?.license || null);
}

// ── Reading ─────────────────────────────────────────────────────────────

async function expireStaleSectorPending(client = pool) {
  await client.query(`
    UPDATE platform_sector_level_changes
       SET status = 'expired', decided_at = NOW()
     WHERE status = 'pending_second_approval' AND expires_at IS NOT NULL AND expires_at < NOW()`);
}

async function pendingSectorChanges() {
  await expireStaleSectorPending();
  const { rows } = await pool.query(`
    SELECT c.*, TRIM(CONCAT(u.first_name, ' ', u.last_name)) AS requested_by_name
      FROM platform_sector_level_changes c
      LEFT JOIN users u ON u.id = c.requested_by
     WHERE c.status = 'pending_second_approval'
     ORDER BY c.created_at`);
  return rows || [];
}

async function sectorGrantCounts() {
  const { rows } = await pool.query(`
    SELECT sector_key, COUNT(*)::int AS grants
      FROM platform_sector_grants WHERE revoked_at IS NULL
     GROUP BY sector_key`);
  return new Map((rows || []).map((r) => [r.sector_key, r.grants]));
}

/** Feature level as it would be with the given sector levels. */
function effectiveWith(reg, featureKey, sectorLevels) {
  const featureLevel = registry.featureLevelFrom(reg, featureKey);
  const sectorKey = sectorKeyForFeature(featureKey);
  if (!sectorKey) return featureLevel;
  const sectorLevel = sectorLevels.get(sectorKey) ?? registry.sectorLevelOf(sectorKey);
  return stricterLevel(featureLevel, sectorLevel);
}

function serializeSectorFeature(reg, def, sectorLevels) {
  const row = reg.get(def.key) || {};
  return {
    key: def.key,
    level: row.level || def.defaultLevel,
    featureLevel: registry.featureLevelFrom(reg, def.key),
    effectiveLevel: effectiveWith(reg, def.key, sectorLevels),
    requiresLicense: isLicensed(row),
    license: isLicensed(row) ? { status: licenseSummary(row.license).status } : null,
    killSwitch: def.envVar ? !registry.envAllows(def) : false,
    pendingChange: false,
    updatedAt: row.updatedAt || null,
  };
}

function serializeSector(def, reg, sectorLevels, grants, pending) {
  const level = sectorLevels.get(def.key);
  const features = featureKeysForSector(def.key)
    .map((k) => getFeatureDefinition(k)).filter(Boolean)
    .map((f) => serializeSectorFeature(reg, f, sectorLevels));
  return {
    key: def.key,
    group: def.group,
    order: def.order,
    staffOnly: def.staffOnly,
    navIcon: def.navIcon || null,
    level,
    locked: def.staffOnly,
    clientRoutes: def.clientRoutes,
    features,
    counts: {
      features: features.length,
      licensed: features.filter((f) => f.requiresLicense).length,
      open: features.filter((f) => f.effectiveLevel === 'public' || f.effectiveLevel === 'pro').length,
      grants: grants || 0,
    },
    pendingChange: pending ? {
      id: pending.id,
      fromLevel: pending.from_level,
      toLevel: pending.to_level,
      reason: pending.reason,
      batchId: pending.batch_id,
      requestedBy: pending.requested_by,
      requestedByName: pending.requested_by_name || null,
      createdAt: pending.created_at,
      expiresAt: pending.expires_at,
    } : null,
    updatedAt: registry.getSectorsSync().get(def.key)?.updatedAt || null,
  };
}

function currentSectorLevels() {
  const map = new Map();
  for (const def of SECTORS) map.set(def.key, registry.sectorLevelOf(def.key));
  return map;
}

async function listSectors() {
  registry.invalidate();
  const reg = await registry.getRegistry();
  const [grants, pending] = await Promise.all([sectorGrantCounts(), pendingSectorChanges()]);
  const pendingBy = new Map(pending.map((p) => [p.sector_key, p]));
  const levels = currentSectorLevels();
  const sectors = SECTORS.map((def) => serializeSector(def, reg, levels, grants.get(def.key), pendingBy.get(def.key)));
  const summary = { total: sectors.length, public: 0, pro: 0, invite_only: 0, off: 0, staff: 0, pendingApprovals: pending.length };
  for (const s of sectors) {
    if (s.staffOnly) summary.staff += 1;
    else summary[s.level] += 1;
  }
  return { summary, sectors, starter: await getStarter() };
}

async function getSector(key) {
  const def = requireSector(key);
  registry.invalidate();
  const reg = await registry.getRegistry();
  const [grantCounts, pending] = await Promise.all([sectorGrantCounts(), pendingSectorChanges()]);
  const sector = serializeSector(def, reg, currentSectorLevels(), grantCounts.get(def.key), pending.find((p) => p.sector_key === def.key));
  const featureKeys = sector.features.map((f) => f.key);
  const [history, grants, featurePending] = await Promise.all([
    pool.query(`
      SELECT c.id, c.from_level, c.to_level, c.reason, c.status, c.batch_id, c.created_at, c.decided_at,
             TRIM(CONCAT(r.first_name, ' ', r.last_name)) AS requested_by_name,
             TRIM(CONCAT(d.first_name, ' ', d.last_name)) AS decided_by_name
        FROM platform_sector_level_changes c
        LEFT JOIN users r ON r.id = c.requested_by
        LEFT JOIN users d ON d.id = c.decided_by
       WHERE c.sector_key = $1
       ORDER BY c.created_at DESC LIMIT 50`, [def.key]),
    pool.query(`
      SELECT g.id, g.user_id, g.source, g.created_at, u.email, TRIM(CONCAT(u.first_name, ' ', u.last_name)) AS name
        FROM platform_sector_grants g JOIN users u ON u.id = g.user_id
       WHERE g.sector_key = $1 AND g.revoked_at IS NULL
       ORDER BY g.created_at DESC LIMIT 200`, [def.key]),
    featureKeys.length ? pool.query(`
      SELECT id, feature_key, from_level, to_level, created_at, expires_at
        FROM platform_feature_level_changes
       WHERE feature_key = ANY($1::text[]) AND status = 'pending_second_approval'
         AND (expires_at IS NULL OR expires_at > NOW())`, [featureKeys]) : { rows: [] },
  ]);
  const pendingByFeature = new Map((featurePending?.rows || []).map((r) => [r.feature_key, r]));
  for (const f of sector.features) {
    const p = pendingByFeature.get(f.key);
    if (p) f.pendingChange = { id: p.id, fromLevel: p.from_level, toLevel: p.to_level, createdAt: p.created_at, expiresAt: p.expires_at };
  }
  return { sector, history: history.rows || [], grants: grants.rows || [] };
}

// ── Bulk sector levels ──────────────────────────────────────────────────

/**
 * Plan a sector bulk change against the given sector rows.
 * Each item: { key, fromLevel, toLevel, action, reason?, impacts[], heldBack[] }
 *   action: apply | pending_second_approval | skipped
 */
function planSectors(reg, keys, level, rowLevels, pendingKeys) {
  const items = [];
  const after = new Map(currentSectorLevels());
  for (const [k, v] of rowLevels) after.set(k, v);
  const before = new Map(after);
  for (const key of keys) {
    const def = getSectorDefinition(key);
    if (!def) { items.push({ key, action: 'skipped', skip: 'unknown' }); continue; }
    const fromLevel = before.get(key);
    if (def.staffOnly) { items.push({ key, fromLevel, toLevel: level, action: 'skipped', skip: 'staff_only' }); continue; }
    if (pendingKeys.has(key)) { items.push({ key, fromLevel, toLevel: level, action: 'skipped', skip: 'pending' }); continue; }
    if (fromLevel === level) { items.push({ key, fromLevel, toLevel: level, action: 'skipped', skip: 'unchanged' }); continue; }
    const hypothetical = new Map(before);
    hypothetical.set(key, level);
    const impacts = [];
    const heldBack = [];
    const heldFeatures = [];
    // Slice 0 (D-1276/D-1277): a sector open that would open ANY feature's
    // effective level (licensed or not) waits for a second admin, and a
    // legal-held feature whose effective level would rise is recorded so
    // the approval re-checks the hold and refuses while it stands.
    let opensAny = false;
    for (const featureKey of featureKeysForSector(key)) {
      const row = reg.get(featureKey);
      const was = effectiveWith(reg, featureKey, before);
      const now = effectiveWith(reg, featureKey, hypothetical);
      if (was !== now) {
        impacts.push({ key: featureKey, from: was, to: now, licensed: isLicensed(row) });
        if (opens(was, now)) {
          opensAny = true;
          if (row?.legalHold) heldFeatures.push(featureKey);
        }
      } else if (isLicensed(row) && opens(fromLevel, level) && OPEN_LEVELS.has(level) && !licenseOk(row)) {
        // The license lock keeps it invite-only: listed so the admin sees why.
        heldBack.push({ key: featureKey, stays: now });
      }
    }
    after.set(key, level);
    items.push({
      key,
      fromLevel,
      toLevel: level,
      action: opensAny ? 'pending_second_approval' : 'apply',
      impacts,
      heldBack,
      ...(heldFeatures.length ? { heldFeatures } : {}),
    });
  }
  return items;
}

function summarize(items) {
  const summary = { apply: 0, pending_second_approval: 0, skipped: 0, held_back: 0, featuresChanged: 0 };
  for (const i of items) {
    summary[i.action] = (summary[i.action] || 0) + 1;
    summary.featuresChanged += (i.impacts || []).length;
    summary.held_back += (i.heldBack || []).length;
  }
  return summary;
}

async function previewSectorBulk({ keys, level }) {
  const list = cleanKeys(keys, 'sector');
  requireLevel(level);
  registry.invalidate();
  const reg = await registry.getRegistry();
  const pending = await pendingSectorChanges();
  const items = planSectors(reg, list, level, new Map(), new Set(pending.map((p) => p.sector_key)));
  return { level, items, summary: summarize(items) };
}

async function applySectorBulk({ keys, level, reason, adminId, req }) {
  const list = cleanKeys(keys, 'sector');
  requireLevel(level);
  const why = requireReason(reason);
  const batchId = crypto.randomUUID();
  registry.invalidate();
  const reg = await registry.getRegistry();
  const result = await withTransaction(pool, async (client) => {
    await expireStaleSectorPending(client);
    const { rows: locked } = await client.query(
      'SELECT key, access_level FROM platform_sectors WHERE key = ANY($1::text[]) ORDER BY key FOR UPDATE',
      [list],
    );
    const rowLevels = new Map(locked.map((r) => [r.key, r.access_level]));
    const { rows: pend } = await client.query(
      `SELECT sector_key FROM platform_sector_level_changes
        WHERE sector_key = ANY($1::text[]) AND status = 'pending_second_approval'`,
      [list],
    );
    const items = planSectors(reg, list, level, rowLevels, new Set(pend.map((p) => p.sector_key)));
    for (const item of items) {
      if (item.action === 'skipped') continue;
      if (!rowLevels.has(item.key)) {
        item.action = 'skipped';
        item.skip = 'unknown';
        continue;
      }
      if (item.action === 'pending_second_approval') {
        // eslint-disable-next-line no-await-in-loop
        const { rows } = await client.query(
          `INSERT INTO platform_sector_level_changes
             (sector_key, from_level, to_level, reason, status, batch_id, requested_by, expires_at)
           VALUES ($1, $2, $3, $4, 'pending_second_approval', $5, $6, $7)
           RETURNING id`,
          [item.key, item.fromLevel, level, why, batchId, adminId, new Date(Date.now() + PENDING_TTL_MS)],
        );
        item.changeId = rows[0].id;
        // eslint-disable-next-line no-await-in-loop
        await logAdminAction({
          adminId,
          action: 'access_control.sector_change_requested',
          targetType: 'platform_sector',
          targetKey: item.key,
          description: `Requested ${item.fromLevel} -> ${level} (needs a second admin): ${why}`,
          before: { level: item.fromLevel },
          after: { level, changeId: item.changeId, batchId, opensLicensed: item.impacts.filter((x) => x.licensed).map((x) => x.key) },
          req,
          client,
        });
      } else {
        // eslint-disable-next-line no-await-in-loop
        await applySectorLevel(client, {
          key: item.key, fromLevel: item.fromLevel, toLevel: level, reason: why, requestedBy: adminId, batchId, req, impacts: item.impacts,
        });
      }
    }
    return { batchId, level, items, summary: summarize(items) };
  }, 'access_control.sector_bulk');
  registry.invalidate();
  return result;
}

async function applySectorLevel(client, { key, fromLevel, toLevel, reason, requestedBy, decidedBy = null, changeId = null, batchId = null, req, impacts = [] }) {
  await client.query(
    'UPDATE platform_sectors SET access_level = $2, updated_by = $3, updated_at = NOW() WHERE key = $1',
    [key, toLevel, decidedBy || requestedBy],
  );
  if (changeId) {
    await client.query(
      `UPDATE platform_sector_level_changes SET status = 'applied', decided_by = $2, decided_at = NOW() WHERE id = $1`,
      [changeId, decidedBy],
    );
  } else {
    await client.query(
      `INSERT INTO platform_sector_level_changes
         (sector_key, from_level, to_level, reason, status, batch_id, requested_by, decided_by, decided_at)
       VALUES ($1, $2, $3, $4, 'applied', $5, $6, $6, NOW())`,
      [key, fromLevel, toLevel, reason, batchId, requestedBy],
    );
  }
  await logAdminAction({
    adminId: decidedBy || requestedBy,
    action: 'access_control.sector_level_changed',
    targetType: 'platform_sector',
    targetKey: key,
    description: `Sector level ${fromLevel} -> ${toLevel}: ${reason}`,
    before: { level: fromLevel },
    after: { level: toLevel, changeId, batchId, requestedBy, approvedBy: decidedBy, featuresChanged: impacts.map((i) => i.key) },
    req,
    client,
  });
}

async function lockPendingSectorChange(client, changeId) {
  const { rows } = await client.query('SELECT * FROM platform_sector_level_changes WHERE id = $1 FOR UPDATE', [changeId]);
  const change = rows[0];
  if (!change) throw new AppError('Change not found.', 404, 'change_not_found');
  if (change.status !== 'pending_second_approval') throw new AppError('This change is no longer pending.', 409, 'change_not_pending');
  if (change.expires_at && new Date(change.expires_at) < new Date()) {
    await client.query(`UPDATE platform_sector_level_changes SET status = 'expired', decided_at = NOW() WHERE id = $1`, [changeId]);
    throw new AppError('This change expired. Request it again.', 409, 'change_expired');
  }
  return change;
}

/**
 * Slice 0 (D-1277): re-check the legal hold at sector-approval time. A
 * sector open must not raise a legal-held feature's effective level while
 * the hold stands, even if the hold was set after the change was proposed.
 * Evaluated against fresh rows (license lock and parent rules included,
 * exactly as the planner evaluates them), never against a cached snapshot.
 */
async function assertNoHeldFeatureOpens(client, sectorKey, fromLevel, toLevel) {
  const sectorKeys = featureKeysForSector(sectorKey);
  if (!sectorKeys.length) return;
  const parentKeys = sectorKeys
    .map((k) => getFeatureDefinition(k)?.parent)
    .filter(Boolean);
  const { rows } = await client.query(
    `SELECT f.key, f.access_level, f.requires_license, f.legal_hold,
            l.license_type, l.license_number, l.region, l.expires_at
       FROM platform_features f
       LEFT JOIN platform_feature_licenses l ON l.feature_key = f.key
      WHERE f.key = ANY($1::text[])`,
    [[...new Set([...sectorKeys, ...parentKeys])]],
  );
  if (!rows.length) return;
  const snap = new Map((rows || []).map((r) => [r.key, {
    level: r.access_level,
    requiresLicense: r.requires_license === true,
    license: rowLicense(r),
  }]));
  for (const row of rows) {
    if (row.legal_hold !== true) continue;
    const was = stricterLevel(registry.featureLevelFrom(snap, row.key), fromLevel);
    const now = stricterLevel(registry.featureLevelFrom(snap, row.key), toLevel);
    if (opens(was, now)) {
      throw new AppError(
        'This sector holds a feature for legal clearance and cannot open it to a more open tier until the hold is cleared by two admins.',
        409,
        'legal_hold_blocks_graduation',
      );
    }
  }
}

async function approveSectorChangeIn(client, change, adminId, note, req) {
  assertDistinctAdmins(change.requested_by, adminId, 'access_control_self_approval_forbidden');
  const { rows } = await client.query('SELECT key, access_level FROM platform_sectors WHERE key = $1 FOR UPDATE', [change.sector_key]);
  if (!rows[0] || rows[0].access_level !== change.from_level) {
    throw new AppError('The sector changed since this was requested. Request it again.', 409, 'change_stale');
  }
  await assertNoHeldFeatureOpens(client, change.sector_key, change.from_level, change.to_level);
  if (note) {
    await client.query('UPDATE platform_sector_level_changes SET decision_note = $2 WHERE id = $1', [change.id, String(note).slice(0, 1000)]);
  }
  await applySectorLevel(client, {
    key: change.sector_key,
    fromLevel: change.from_level,
    toLevel: change.to_level,
    reason: change.reason,
    requestedBy: change.requested_by,
    decidedBy: adminId,
    changeId: change.id,
    batchId: change.batch_id,
    req,
  });
}

async function approveSectorChange({ changeId, adminId, note, req }) {
  const result = await withTransaction(pool, async (client) => {
    const change = await lockPendingSectorChange(client, changeId);
    await approveSectorChangeIn(client, change, adminId, note, req);
    return { status: 'applied', sectorKey: change.sector_key };
  }, 'access_control.approve_sector_change');
  registry.invalidate();
  return result;
}

async function decideSectorChange({ changeId, adminId, note, req, status }) {
  return withTransaction(pool, async (client) => {
    const change = await lockPendingSectorChange(client, changeId);
    if (status === 'cancelled' && String(change.requested_by) !== String(adminId)) {
      throw new AppError('Only the admin who requested this change can cancel it.', 403, 'change_cancel_forbidden');
    }
    await client.query(
      `UPDATE platform_sector_level_changes
          SET status = $2, decided_by = $3, decided_at = NOW(), decision_note = $4
        WHERE id = $1`,
      [changeId, status, adminId, note ? String(note).slice(0, 1000) : null],
    );
    await logAdminAction({
      adminId,
      action: status === 'rejected' ? 'access_control.sector_change_rejected' : 'access_control.sector_change_cancelled',
      targetType: 'platform_sector',
      targetKey: change.sector_key,
      description: `${status} ${change.from_level} -> ${change.to_level}${note ? `: ${note}` : ''}`,
      before: { status: 'pending_second_approval' },
      after: { status, changeId, batchId: change.batch_id },
      req,
      client,
    });
    return { status, sectorKey: change.sector_key };
  }, `access_control.${status}_sector_change`);
}

const rejectSectorChange = (args) => decideSectorChange({ ...args, status: 'rejected' });
const cancelSectorChange = (args) => decideSectorChange({ ...args, status: 'cancelled' });

// ── Bulk feature levels ─────────────────────────────────────────────────

/**
 * Plan a feature bulk change. Licensed features opened without a valid
 * license are held back; licensed features opened with one wait for a
 * second admin; everything else applies now.
 * Slice 0 (D-1276/D-1277): ANY graduation to a more open tier waits for a
 * second admin, licensed or not; a legal-held feature never graduates by
 * bulk, so it is held back instead of going pending (a pending held item
 * could never be approved while the hold stands).
 */
function planFeatures(reg, keys, level, rows, pendingKeys) {
  return keys.map((key) => {
    const def = getFeatureDefinition(key);
    const row = rows.get(key);
    if (!def || !row) return { key, action: 'skipped', skip: 'unknown' };
    const fromLevel = row.access_level;
    const base = { key, fromLevel, toLevel: level, sector: sectorKeyForFeature(key) };
    if (pendingKeys.has(key)) return { ...base, action: 'skipped', skip: 'pending' };
    if (fromLevel === level) return { ...base, action: 'skipped', skip: 'unchanged' };
    const licensed = def.requiresLicense || row.requires_license;
    if (row.legal_hold === true && opens(fromLevel, level)) {
      return { ...base, action: 'held_back', skip: 'legal_hold', licensed: Boolean(licensed) };
    }
    if (licensed && OPEN_LEVELS.has(level)) {
      if (!registry.licenseValid(rowLicense(row))) return { ...base, action: 'held_back', skip: 'license_required', licensed: true };
      return { ...base, action: 'pending_second_approval', licensed: true };
    }
    if (opens(fromLevel, level)) {
      return { ...base, action: 'pending_second_approval', licensed: Boolean(licensed) };
    }
    // What people would actually get once the sector is applied too.
    const sectorKey = sectorKeyForFeature(key);
    const effectiveAfter = sectorKey ? stricterLevel(level, registry.sectorLevelOf(sectorKey)) : level;
    return { ...base, action: 'apply', licensed: Boolean(licensed), effectiveAfter };
  });
}

async function featureRowsFor(client, keys, lock) {
  const { rows } = await client.query(
    `SELECT f.key, f.access_level, f.requires_license, f.legal_hold,
            l.license_type, l.license_number, l.region, l.expires_at
       FROM platform_features f
       LEFT JOIN platform_feature_licenses l ON l.feature_key = f.key
      WHERE f.key = ANY($1::text[])
      ORDER BY f.key
      ${lock ? 'FOR UPDATE OF f' : ''}`,
    [keys],
  );
  return new Map((rows || []).map((r) => [r.key, r]));
}

async function pendingFeatureKeys(client, keys) {
  const { rows } = await client.query(
    `SELECT feature_key FROM platform_feature_level_changes
      WHERE feature_key = ANY($1::text[]) AND status = 'pending_second_approval'`,
    [keys],
  );
  return new Set((rows || []).map((r) => r.feature_key));
}

async function previewFeatureBulk({ keys, level }) {
  const list = cleanKeys(keys, 'feature');
  requireLevel(level);
  const reg = await registry.getRegistry();
  await expireStalePending();
  const [rows, pendingKeys] = await Promise.all([featureRowsFor(pool, list, false), pendingFeatureKeys(pool, list)]);
  const items = planFeatures(reg, list, level, rows, pendingKeys);
  return { level, items, summary: summarize(items) };
}

async function applyFeatureBulk({ keys, level, reason, adminId, req }) {
  const list = cleanKeys(keys, 'feature');
  requireLevel(level);
  const why = requireReason(reason);
  const batchId = crypto.randomUUID();
  const reg = await registry.getRegistry();
  const result = await withTransaction(pool, async (client) => {
    await expireStalePending(client);
    const rows = await featureRowsFor(client, list, true);
    const pendingKeys = await pendingFeatureKeys(client, list);
    const items = planFeatures(reg, list, level, rows, pendingKeys);
    for (const item of items) {
      if (item.action === 'pending_second_approval') {
        // eslint-disable-next-line no-await-in-loop
        const { rows: ins } = await client.query(
          `INSERT INTO platform_feature_level_changes
             (feature_key, from_level, to_level, reason, status, requested_by,
              first_approved_by, first_approved_at, expires_at, batch_id)
           VALUES ($1, $2, $3, $4, 'pending_second_approval', $5, $5, NOW(), $6, $7)
           RETURNING id`,
          [item.key, item.fromLevel, level, why, adminId, new Date(Date.now() + PENDING_TTL_MS), batchId],
        );
        item.changeId = ins[0].id;
        // eslint-disable-next-line no-await-in-loop
        await logAdminAction({
          adminId,
          action: 'access_control.level_change_requested',
          targetType: 'platform_feature',
          targetKey: item.key,
          description: `Requested ${item.fromLevel} -> ${level} (needs a second admin): ${why}`,
          before: { level: item.fromLevel },
          after: { level, changeId: item.changeId, batchId },
          req,
          client,
        });
      } else if (item.action === 'apply') {
        // eslint-disable-next-line no-await-in-loop
        await applyLevel(client, { key: item.key, fromLevel: item.fromLevel, toLevel: level, reason: why, requestedBy: adminId, batchId, req });
      }
    }
    // Slice 0 (D-1277): held-back items have two reasons now (a missing
    // license, or a legal hold). One audit entry per reason so the trail
    // says which rule held each feature back.
    const heldBackByReason = [
      ['license_required', 'licensed feature(s) without a valid license'],
      ['legal_hold', 'feature(s) held for legal clearance'],
    ];
    for (const [skip, label] of heldBackByReason) {
      const heldBack = items.filter((i) => i.action === 'held_back' && i.skip === skip).map((i) => i.key);
      if (!heldBack.length) continue;
      // eslint-disable-next-line no-await-in-loop
      await logAdminAction({
        adminId,
        action: 'access_control.bulk_held_back',
        targetType: 'platform_feature',
        targetKey: heldBack.join(',').slice(0, 160),
        description: `Held back ${heldBack.length} ${label}: ${why}`,
        after: { level, batchId, heldBack, reason: skip },
        req,
        client,
      });
    }
    return { batchId, level, items, summary: summarize(items) };
  }, 'access_control.feature_bulk');
  registry.invalidate();
  return result;
}

/**
 * Approve every pending change in a batch (features and sectors). The
 * approver must differ from the requester of each change.
 */
async function approveBatch({ batchId, adminId, note, req }) {
  if (!/^[0-9a-f-]{36}$/i.test(String(batchId || ''))) throw new AppError('Batch not found.', 404, 'batch_not_found');
  const result = await withTransaction(pool, async (client) => {
    await expireStalePending(client);
    await expireStaleSectorPending(client);
    const [{ rows: featureChanges }, { rows: sectorChanges }] = [
      await client.query(
        `SELECT * FROM platform_feature_level_changes WHERE batch_id = $1 AND status = 'pending_second_approval' ORDER BY feature_key FOR UPDATE`,
        [batchId],
      ),
      await client.query(
        `SELECT * FROM platform_sector_level_changes WHERE batch_id = $1 AND status = 'pending_second_approval' ORDER BY sector_key FOR UPDATE`,
        [batchId],
      ),
    ];
    if (!featureChanges.length && !sectorChanges.length) throw new AppError('Nothing in this batch is waiting.', 404, 'batch_not_found');
    for (const change of [...featureChanges, ...sectorChanges]) {
      assertDistinctAdmins(change.requested_by, adminId, 'access_control_self_approval_forbidden');
    }
    const applied = [];
    for (const change of featureChanges) {
      const def = getFeatureDefinition(change.feature_key);
      // eslint-disable-next-line no-await-in-loop
      const row = await lockFeatureRow(client, change.feature_key);
      if (!def || row.access_level !== change.from_level) {
        throw new AppError('A feature changed since this was requested. Request it again.', 409, 'change_stale');
      }
      if ((def.requiresLicense || row.requires_license) && OPEN_LEVELS.has(change.to_level) && !registry.licenseValid(rowLicense(row))) {
        throw new AppError('Record a valid, unexpired license before opening this feature to the general public.', 409, 'license_required');
      }
      // Slice 0 (D-1277): re-check the legal hold here too. A bulk-created
      // pending change can reach approveBatch, which never runs the
      // single-change approval path that already re-checks it. A hold set
      // after the proposal must still block the opening.
      assertLegalHoldForGraduation(row, change.to_level);
      // eslint-disable-next-line no-await-in-loop
      await applyLevel(client, {
        key: change.feature_key,
        fromLevel: change.from_level,
        toLevel: change.to_level,
        reason: change.reason,
        requestedBy: change.requested_by,
        decidedBy: adminId,
        changeId: change.id,
        batchId,
        req,
      });
      // Slice 4 (D-1254): keep the second-approval trail on bulk-applied
      // feature changes too, so the history shows who approved what.
      // eslint-disable-next-line no-await-in-loop
      await client.query(
        `UPDATE platform_feature_level_changes
            SET second_approved_by = $2, second_approved_at = NOW()
          WHERE id = $1`,
        [change.id, adminId],
      );
      applied.push({ type: 'feature', key: change.feature_key });
    }
    for (const change of sectorChanges) {
      // eslint-disable-next-line no-await-in-loop
      await approveSectorChangeIn(client, change, adminId, note, req);
      applied.push({ type: 'sector', key: change.sector_key });
    }
    return { status: 'applied', batchId, applied };
  }, 'access_control.approve_batch');
  registry.invalidate();
  return result;
}

// ── Starter set ─────────────────────────────────────────────────────────

async function getStarter() {
  registry.invalidate();
  await registry.getRegistry();
  const cfg = registry.getStarterSync();
  return {
    enabled: cfg.enabled,
    sectorKeys: cfg.sectorKeys,
    newUserDays: cfg.newUserDays,
    recommended: [...RECOMMENDED_STARTER],
    updatedAt: cfg.updatedAt,
    eligible: SECTORS.filter((s) => !s.staffOnly && registry.sectorLevelOf(s.key) === 'public').map((s) => s.key),
  };
}

async function saveStarter({ enabled, sectorKeys, newUserDays, reason, adminId, req }) {
  const why = requireReason(reason);
  const keys = [...new Set((Array.isArray(sectorKeys) ? sectorKeys : []).map(String))];
  if (enabled !== false && !keys.length) throw new AppError('Pick at least one sector for new people.', 400, 'starter_empty');
  if (keys.length > SECTORS.length) throw new AppError('Too many sectors.', 400, 'starter_too_large');
  for (const k of keys) {
    const def = requireSector(k);
    if (def.staffOnly) throw new AppError('Staff sectors cannot be in the starter set.', 400, 'starter_staff_sector');
  }
  const days = newUserDays == null ? 30 : Number(newUserDays);
  if (!Number.isInteger(days) || days < 1 || days > NEW_USER_DAYS_MAX) {
    throw new AppError(`New-user window must be 1 to ${NEW_USER_DAYS_MAX} days.`, 400, 'starter_days_invalid');
  }
  registry.invalidate();
  await registry.getRegistry();
  const notPublic = keys.filter((k) => registry.sectorLevelOf(k) !== 'public');
  if (notPublic.length) {
    throw new AppError('Only sectors open to everyone can be in the starter set.', 409, 'starter_sector_not_public');
  }
  const result = await withTransaction(pool, async (client) => {
    const { rows: before } = await client.query('SELECT enabled, sector_keys, new_user_days FROM platform_starter_set WHERE id = 1 FOR UPDATE');
    await client.query(
      `INSERT INTO platform_starter_set (id, enabled, sector_keys, new_user_days, updated_by, updated_at)
       VALUES (1, $1, $2::text[], $3, $4, NOW())
       ON CONFLICT (id) DO UPDATE SET enabled = EXCLUDED.enabled, sector_keys = EXCLUDED.sector_keys,
         new_user_days = EXCLUDED.new_user_days, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
      [enabled !== false, keys, days, adminId],
    );
    await logAdminAction({
      adminId,
      action: 'access_control.starter_set_saved',
      targetType: 'platform_starter_set',
      targetKey: 'starter',
      description: `Starter set saved (${keys.length} sector(s), ${days} day(s)): ${why}`,
      before: before[0] ? { enabled: before[0].enabled, sectorKeys: before[0].sector_keys, newUserDays: before[0].new_user_days } : null,
      after: { enabled: enabled !== false, sectorKeys: keys, newUserDays: days },
      req,
      client,
    });
    return { saved: true };
  }, 'access_control.starter_set');
  registry.invalidate();
  return { ...result, starter: await getStarter() };
}

// ── Multi-sector invites ────────────────────────────────────────────────

function hashSectorCode(code) {
  const normalized = String(code || '').replace(/[\s-]/g, '').toUpperCase();
  return crypto.createHmac('sha256', inviteSecret()).update(`sector-invite:${normalized}`).digest('hex');
}

// 12 characters (~60 bits), shown as XXXX-XXXX-XXXX.
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newSectorCode() {
  let out = '';
  for (let i = 0; i < 12; i += 1) out += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  return `${out.slice(0, 4)}-${out.slice(4, 8)}-${out.slice(8)}`;
}

const SECTOR_INVITE_EMAIL = {
  en: { subject: 'You’re invited to more of OxSteed', body: (c, l) => `You’ve been invited to use more of OxSteed.\n\nOpen ${l} and sign in, or create your account, with this email address. Your invite opens on its own.\n\nUsing a different email? Enter this invite code instead: ${c}` },
  fr: { subject: 'Vous êtes invité à découvrir plus d’OxSteed', body: (c, l) => `Vous êtes invité à utiliser davantage d’espaces OxSteed.\n\nOuvrez ${l} et connectez-vous, ou créez votre compte, avec cette adresse e-mail. Votre invitation s’ouvre toute seule.\n\nVous utilisez une autre adresse ? Saisissez plutôt ce code d’invitation : ${c}` },
  es: { subject: 'Te invitamos a usar más de OxSteed', body: (c, l) => `Te invitamos a usar más secciones de OxSteed.\n\nAbre ${l} e inicia sesión, o crea tu cuenta, con este correo. Tu invitación se abre sola.\n\n¿Usas otro correo? Ingresa este código de invitación: ${c}` },
  ht: { subject: 'Nou envite w itilize plis OxSteed', body: (c, l) => `Nou envite w itilize plis espas sou OxSteed.\n\nOuvri ${l} epi konekte, oswa kreye kont ou, ak adrès imel sa a. Envitasyon ou ap louvri pou kont li.\n\nW ap itilize yon lòt imel? Antre kòd envitasyon sa a pito: ${c}` },
  ar: { subject: 'أنت مدعو لاستخدام المزيد من OxSteed', body: (c, l) => `أنت مدعو لاستخدام المزيد من أقسام OxSteed.\n\nافتح ${l} وسجّل الدخول أو أنشئ حسابك باستخدام هذا البريد الإلكتروني. ستُفتح دعوتك تلقائيًا.\n\nتستخدم بريدًا مختلفًا؟ أدخل رمز الدعوة هذا بدلًا من ذلك: ${c}` },
};

async function sendSectorInviteEmail({ email, code, language }) {
  const copy = SECTOR_INVITE_EMAIL[String(language || '').slice(0, 2)] || SECTOR_INVITE_EMAIL.en;
  const link = `${appUrl()}/access`;
  try {
    const sent = await sendEmail({ to: email, subject: copy.subject, text: copy.body(code, link) });
    return !(sent && sent.success === false);
  } catch {
    return false;
  }
}

/** Features a sector invite would grant right now (open, not held back). */
function grantableFeatures(reg, sectorKeys) {
  const grants = [];
  const heldBack = [];
  for (const sectorKey of sectorKeys) {
    for (const featureKey of featureKeysForSector(sectorKey)) {
      const level = registry.featureLevelFrom(reg, featureKey);
      if (level === 'off') continue;
      const row = reg.get(featureKey);
      // A licensed feature without a valid license keeps its own per-feature
      // invite; a sector invite never opens it.
      if (isLicensed(row) && !licenseOk(row)) { heldBack.push(featureKey); continue; }
      grants.push(featureKey);
    }
  }
  return { grants, heldBack };
}

function validateInviteSectors(sectorKeys) {
  const keys = [...new Set((Array.isArray(sectorKeys) ? sectorKeys : []).map(String).filter(Boolean))];
  if (!keys.length) throw new AppError('Pick at least one sector.', 400, 'sector_required');
  if (keys.length > MAX_SECTORS_PER_INVITE) throw new AppError('Too many sectors.', 400, 'bulk_too_large');
  for (const k of keys) {
    const def = requireSector(k);
    if (def.staffOnly) throw new AppError('Staff sectors cannot be shared by invite.', 400, 'sector_invite_staff');
    if (registry.sectorLevelOf(k) === 'off') {
      throw new AppError('A sector that is off cannot be shared by invite. Turn it on first.', 409, 'sector_invite_off');
    }
  }
  return keys;
}

async function previewSectorInvite({ sectorKeys }) {
  registry.invalidate();
  const reg = await registry.getRegistry();
  const keys = validateInviteSectors(sectorKeys);
  return { sectorKeys: keys, ...grantableFeatures(reg, keys) };
}

async function createSectorInvites({ sectorKeys, emails = [], userIds = [], expiresInDays, note, adminId, req }) {
  registry.invalidate();
  await registry.getRegistry();
  const keys = validateInviteSectors(sectorKeys);
  const days = expiresInDays == null ? INVITE_TTL_DAYS_DEFAULT : Number(expiresInDays);
  if (!Number.isInteger(days) || days < 1 || days > INVITE_TTL_DAYS_MAX) {
    throw new AppError(`Expiry must be 1 to ${INVITE_TTL_DAYS_MAX} days.`, 400, 'invite_expiry_invalid');
  }
  const message = cleanText(note, 500, 'note');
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
    const targets = [];
    if (cleanUserIds.length) {
      const { rows } = await client.query(
        'SELECT id, email, preferred_language FROM users WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL',
        [cleanUserIds],
      );
      if (rows.length !== cleanUserIds.length) throw new AppError('One or more users were not found.', 400, 'invite_user_not_found');
      for (const u of rows) targets.push({ email: u.email ? String(u.email).toLowerCase() : null, userId: u.id, language: u.preferred_language });
    }
    if (cleanEmails.length) {
      const { rows } = await client.query(
        'SELECT id, lower(email) AS email, preferred_language FROM users WHERE lower(email) = ANY($1::text[]) AND deleted_at IS NULL',
        [cleanEmails],
      );
      const byEmail = new Map(rows.map((r) => [r.email, r]));
      for (const email of cleanEmails) {
        if (targets.some((t) => t.email === email)) continue;
        const u = byEmail.get(email);
        targets.push({ email, userId: u?.id || null, language: u?.preferred_language || null });
      }
    }
    const out = [];
    for (const target of targets) {
      const code = newSectorCode();
      // eslint-disable-next-line no-await-in-loop
      const { rows } = await client.query(
        `INSERT INTO platform_sector_invites (sector_keys, email, user_id, code_hash, note, expires_at, created_by)
         VALUES ($1::text[], $2, $3, $4, $5, $6, $7)
         RETURNING id, email, user_id, expires_at`,
        [keys, target.email, target.userId, hashSectorCode(code), message, expiresAt, adminId],
      );
      out.push({ ...rows[0], code, language: target.language });
    }
    await logAdminAction({
      adminId,
      action: 'access_control.sector_invites_created',
      targetType: 'platform_sector',
      targetKey: keys.join(',').slice(0, 160),
      description: `Created ${out.length} sector invite(s) for ${keys.length} sector(s), expiring in ${days} day(s)`,
      after: { inviteIds: out.map((i) => i.id), sectorKeys: keys, count: out.length, expiresAt },
      req,
      client,
    });
    return out;
  }, 'access_control.create_sector_invites');
  const invites = [];
  for (const invite of created) {
    // eslint-disable-next-line no-await-in-loop
    const emailed = invite.email ? await sendSectorInviteEmail({ email: invite.email, code: invite.code, language: invite.language }) : false;
    invites.push({ id: invite.id, email: invite.email, userId: invite.user_id, expiresAt: invite.expires_at, code: invite.code, emailed });
  }
  return { sectorKeys: keys, invites };
}

async function listSectorInvites({ sectorKey = null, status = null, limit = 200 } = {}) {
  const params = [];
  const where = [];
  if (sectorKey) { params.push(sectorKey); where.push(`$${params.length} = ANY(i.sector_keys)`); }
  if (status === 'expired') where.push(`i.status = 'sent' AND i.expires_at <= NOW()`);
  else if (status === 'sent') where.push(`i.status = 'sent' AND i.expires_at > NOW()`);
  else if (status) { params.push(status); where.push(`i.status = $${params.length}`); }
  params.push(Math.min(Math.max(Number(limit) || 200, 1), 500));
  const { rows } = await pool.query(`
    SELECT i.id, i.sector_keys, i.email, i.user_id, i.note, i.created_at, i.expires_at, i.redeemed_at, i.revoked_at,
           CASE WHEN i.status = 'sent' AND i.expires_at <= NOW() THEN 'expired' ELSE i.status END AS status,
           TRIM(CONCAT(c.first_name, ' ', c.last_name)) AS created_by_name
      FROM platform_sector_invites i
      LEFT JOIN users c ON c.id = i.created_by
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY i.created_at DESC
     LIMIT $${params.length}`, params);
  return rows || [];
}

async function revokeSectorInvite({ inviteId, adminId, reason, req }) {
  const why = requireReason(reason);
  const result = await withTransaction(pool, async (client) => {
    const { rows } = await client.query('SELECT * FROM platform_sector_invites WHERE id = $1 FOR UPDATE', [inviteId]);
    const invite = rows[0];
    if (!invite) throw new AppError('Invite not found.', 404, 'invite_not_found');
    if (invite.status === 'revoked') throw new AppError('This invite is already revoked.', 409, 'invite_already_revoked');
    await client.query(
      `UPDATE platform_sector_invites SET status = 'revoked', revoked_by = $2, revoked_at = NOW() WHERE id = $1`,
      [inviteId, adminId],
    );
    let removedFor = null;
    if (invite.status === 'redeemed' && invite.redeemed_by) {
      // Only the access this invite created is removed.
      await client.query(
        `UPDATE platform_sector_grants SET revoked_at = NOW(), revoked_by = $2
          WHERE source = 'invite' AND source_id = $1 AND revoked_at IS NULL`,
        [inviteId, adminId],
      );
      await client.query(
        `UPDATE platform_feature_grants SET revoked_at = NOW(), revoked_by = $2
          WHERE source = 'sector_invite' AND source_id = $1 AND revoked_at IS NULL`,
        [inviteId, adminId],
      );
      removedFor = invite.redeemed_by;
    }
    await logAdminAction({
      adminId,
      action: 'access_control.sector_invite_revoked',
      targetType: 'platform_sector',
      targetKey: (invite.sector_keys || []).join(',').slice(0, 160),
      description: `Sector invite revoked${removedFor ? ' and access removed' : ''}: ${why}`,
      before: { status: invite.status, inviteId },
      after: { status: 'revoked', accessRemovedFor: removedFor },
      req,
      client,
    });
    return { revoked: true, accessRemovedFor: removedFor };
  }, 'access_control.revoke_sector_invite');
  if (result.accessRemovedFor) registry.invalidateUser(result.accessRemovedFor);
  return result;
}

async function revokeSectorGrant({ grantId, adminId, reason, req }) {
  const why = requireReason(reason);
  const result = await withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      `UPDATE platform_sector_grants SET revoked_at = NOW(), revoked_by = $2
        WHERE id = $1 AND revoked_at IS NULL RETURNING sector_key, user_id, source, source_id`,
      [grantId, adminId],
    );
    const grant = rows[0];
    if (!grant) throw new AppError('Access not found.', 404, 'grant_not_found');
    if (grant.source === 'invite' && grant.source_id) {
      const featureKeys = featureKeysForSector(grant.sector_key);
      await client.query(
        `UPDATE platform_feature_grants SET revoked_at = NOW(), revoked_by = $3
          WHERE source = 'sector_invite' AND source_id = $1 AND feature_key = ANY($2::text[]) AND revoked_at IS NULL`,
        [grant.source_id, featureKeys, adminId],
      );
    }
    await logAdminAction({
      adminId,
      action: 'access_control.sector_access_removed',
      targetType: 'platform_sector',
      targetKey: grant.sector_key,
      description: `Sector access removed: ${why}`,
      before: { grantId, userId: grant.user_id },
      req,
      client,
    });
    return grant;
  }, 'access_control.revoke_sector_grant');
  registry.invalidateUser(result.user_id);
  return { revoked: true };
}

/**
 * Grant what one sector invite carries, inside the caller's transaction:
 * the invite is marked redeemed, each sector that is still on is granted,
 * and every feature in those sectors that is open right now is granted.
 */
async function applySectorInvite(client, reg, invite, userId) {
  // Sectors turned Off since the invite was sent are not granted.
  const sectorKeys = (invite.sector_keys || []).filter((k) => {
    const def = getSectorDefinition(k);
    return def && !def.staffOnly && registry.sectorLevelOf(k) !== 'off';
  });
  await client.query(
    `UPDATE platform_sector_invites SET status = 'redeemed', redeemed_by = $2, redeemed_at = NOW(), user_id = COALESCE(user_id, $2)
      WHERE id = $1`,
    [invite.id, userId],
  );
  for (const sectorKey of sectorKeys) {
    // eslint-disable-next-line no-await-in-loop
    await client.query(
      `INSERT INTO platform_sector_grants (sector_key, user_id, source, source_id)
       VALUES ($1, $2, 'invite', $3)
       ON CONFLICT (sector_key, user_id) WHERE revoked_at IS NULL DO NOTHING`,
      [sectorKey, userId, invite.id],
    );
  }
  const { grants } = grantableFeatures(reg, sectorKeys);
  for (const featureKey of grants) {
    // eslint-disable-next-line no-await-in-loop
    await grantAccess(client, { key: featureKey, userId, source: 'sector_invite', sourceId: invite.id });
  }
  return { sectorKeys, features: grants };
}

/**
 * Claim one sector invite without a code. Used by the Access page: an
 * invite addressed to this account, or to the account's verified email,
 * unlocks on its own because the verified email already proves who the
 * invite was for. The caller may have an earlier email snapshot;
 * current verified identity is read under lock here.
 */
async function claimSectorInvite({ inviteId, userId }) {
  if (!inviteId || !userId) return { sectors: [] };
  const reg = await registry.getRegistry();
  const outcome = await withTransaction(pool, async (client) => {
    const account=await lockInviteAccount(client,userId);
    if(!account)return {sectorKeys:[]};
    const verifiedEmail=account.verified?account.email:'';
    const { rows } = await client.query(
      `SELECT id, sector_keys FROM platform_sector_invites
        WHERE id = $1 AND status = 'sent' AND expires_at > NOW()
          AND (user_id = $2 OR (user_id IS NULL AND $3 <> '' AND email IS NOT NULL AND LOWER(email) = $3))
        FOR UPDATE`,
      [inviteId, userId, verifiedEmail],
    );
    if (!rows.length) return { sectorKeys: [] };
    return applySectorInvite(client, reg, rows[0], userId);
  }, 'access_control.claim_sector_invite');
  if (outcome.sectorKeys.length) registry.invalidateUser(userId);
  return { sectors: outcome.sectorKeys };
}

/**
 * Redeem a sector invite code. Personal like feature invites: the code must
 * belong to an invite addressed to this account. Grants the sectors plus
 * every feature in them that is open right now (never Off, never a licensed
 * feature held by its own lock). Wrong codes lock after 5 attempts; every
 * failure returns the same generic error.
 */
async function redeemSectorInvite({ code, user }) {
  const generic = () => new AppError('That invite code is not valid.', 400, 'invite_invalid');
  if (!user?.id) throw new AppError('Sign in to use your invite.', 401, 'sign_in_required');
  if (!code || String(code).length > 64) throw generic();
  const codeHash = hashSectorCode(code);
  registry.invalidate();
  const reg = await registry.getRegistry();
  const outcome = await withTransaction(pool, async (client) => {
    const account=await lockInviteAccount(client,user.id);
    if(!account)return {ok:false};
    const email=account.email;
    const { rows } = await client.query(
      `SELECT id, code_hash, sector_keys, attempts FROM platform_sector_invites
        WHERE status = 'sent' AND expires_at > NOW()
          AND (user_id = $1 OR (user_id IS NULL AND $2 <> '' AND email IS NOT NULL AND email = $2))
        FOR UPDATE`,
      [user.id, email],
    );
    if (!rows.length) return { ok: false };
    const match = rows.find((r) => r.code_hash.length === codeHash.length
      && crypto.timingSafeEqual(Buffer.from(r.code_hash), Buffer.from(codeHash)));
    if (!match) {
      await client.query(
        `UPDATE platform_sector_invites
            SET attempts = attempts + 1,
                status = CASE WHEN attempts + 1 >= $2 THEN 'locked' ELSE status END
          WHERE id = ANY($1::uuid[])`,
        [rows.map((r) => r.id), MAX_REDEEM_ATTEMPTS],
      );
      return { ok: false };
    }
    return { ok: true, ...(await applySectorInvite(client, reg, match, user.id)) };
  }, 'access_control.redeem_sector_invite');
  if (!outcome.ok) throw generic();
  registry.invalidateUser(user.id);
  return { redeemed: true, sectors: outcome.sectorKeys };
}

module.exports = {
  MAX_BULK_ITEMS,
  hashSectorCode,
  newSectorCode,
  listSectors,
  getSector,
  previewSectorBulk,
  applySectorBulk,
  approveSectorChange,
  rejectSectorChange,
  cancelSectorChange,
  previewFeatureBulk,
  applyFeatureBulk,
  approveBatch,
  getStarter,
  saveStarter,
  previewSectorInvite,
  createSectorInvites,
  listSectorInvites,
  revokeSectorInvite,
  revokeSectorGrant,
  redeemSectorInvite,
  claimSectorInvite,
  _plan: { planSectors, planFeatures, grantableFeatures },
};
