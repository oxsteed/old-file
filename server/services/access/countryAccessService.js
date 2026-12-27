'use strict';
const {userContactRead:contactRead}=require('../../security/userContactRead');
const SUBJECT_CONTACT=[{alias:'u',prefix:'subject',fields:{email:'user_email'},deleted:'null'}];

/**
 * Country access admin service (D-1554, D-1556, D-1558; items 1, 3 and 5).
 *
 *  - Allowed countries per feature: an admin sets the list (empty means
 *    everywhere) with a reason. Every change writes admin_audit_log in the
 *    same transaction and reloads the registry, so the rule applies on the
 *    next request (route gates, nav, launch visibility, client payloads).
 *  - Per-person exceptions: attached to an invite, a grant, or the person.
 *    A reason is required; an expiry is optional and an expired exception
 *    stops applying on its own (the registry only loads unexpired rows).
 *    Money features need a second, distinct administrator (maker-checker,
 *    the same rule as accessDualApproval). Exceptions addressed to an
 *    email bind to the account when that person's invite is redeemed.
 *  - Report: every exception with its effective state and both admins.
 */

const pool = require('../../db');
const AppError = require('../../utils/appError');
const { withTransaction } = require('../../utils/transaction');
const { logAdminAction } = require('../auditService');
const { assertNotSelfApproval } = require('./accessDualApproval');
const registry = require('./featureRegistry');
const { FEATURES, getFeatureDefinition } = require('./featureCatalog');
const { normalizeCountryList, isMoneyFeature, verifiedCountryOf } = require('./countryRules');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_EXCEPTION_DAYS = 366;

function requireFeature(key) {
  const def = getFeatureDefinition(key);
  if (!def || def.scope === 'platform') throw new AppError('Feature not found.', 404, 'feature_not_found');
  return def;
}

function requireReason(reason) {
  const text = String(reason || '').trim();
  if (text.length < 5) throw new AppError('A reason of at least 5 characters is required.', 400, 'reason_required');
  if (text.length > 1000) throw new AppError('Reason is too long.', 400, 'reason_too_long');
  return text;
}

function parseExpiry(value, now = new Date()) {
  if (value == null || value === '') return null;
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) throw new AppError('Choose a valid end date.', 400, 'country_exception_expiry_invalid');
  if (at.getTime() <= now.getTime()) throw new AppError('The end date must be in the future.', 400, 'country_exception_expiry_past');
  if (at.getTime() > now.getTime() + MAX_EXCEPTION_DAYS * 86_400_000) {
    throw new AppError('Exceptions can last at most one year.', 400, 'country_exception_expiry_too_far');
  }
  return at;
}

function countriesOrThrow(list) {
  try {
    return normalizeCountryList(list);
  } catch (err) {
    throw new AppError(err.message, 400, err.code || 'country_list_invalid');
  }
}

/** Every person-facing feature with its allowed countries. */
async function listCountryRules() {
  const { rows } = await pool.query(
    `SELECT c.feature_key, c.countries, c.updated_at, c.updated_by,
            TRIM(CONCAT(u.first_name, ' ', u.last_name)) AS updated_by_name
       FROM platform_feature_countries c
       LEFT JOIN users u ON u.id = c.updated_by`,
  );
  const byKey = new Map((rows || []).map((r) => [r.feature_key, r]));
  const { rows: counts } = await pool.query(
    `SELECT feature_key, COUNT(*)::int AS n FROM platform_country_exceptions
      WHERE status = 'active' AND (expires_at IS NULL OR expires_at > NOW())
      GROUP BY feature_key`,
  );
  const active = new Map((counts || []).map((r) => [r.feature_key, Number(r.n) || 0]));
  return FEATURES.filter((f) => f.scope !== 'platform').map((f) => {
    const row = byKey.get(f.key);
    return {
      key: f.key,
      sector: f.sector,
      money: isMoneyFeature(f.key),
      parent: f.parent || null,
      countries: Array.isArray(row?.countries) ? row.countries : [],
      everywhere: !(Array.isArray(row?.countries) && row.countries.length),
      updatedAt: row?.updated_at || null,
      updatedByName: row?.updated_by_name || null,
      activeExceptions: active.get(f.key) || 0,
    };
  });
}

async function setFeatureCountries({ key, countries, reason, adminId, req }) {
  requireFeature(key);
  const why = requireReason(reason);
  const next = countriesOrThrow(countries);
  const result = await withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      'SELECT countries FROM platform_feature_countries WHERE feature_key = $1 FOR UPDATE',
      [key],
    );
    const before = Array.isArray(rows[0]?.countries) ? rows[0].countries : [];
    if (before.join(',') === next.join(',')) return { changed: false, countries: next };
    await client.query(
      `INSERT INTO platform_feature_countries (feature_key, countries, updated_by, updated_at)
       VALUES ($1, $2::text[], $3, NOW())
       ON CONFLICT (feature_key) DO UPDATE
         SET countries = EXCLUDED.countries, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
      [key, next, adminId],
    );
    await logAdminAction({
      adminId,
      action: 'access_control.country_rule_changed',
      targetType: 'platform_feature',
      targetKey: key,
      description: `Allowed countries ${before.length ? before.join(',') : 'everywhere'} -> ${next.length ? next.join(',') : 'everywhere'}: ${why}`,
      before: { countries: before },
      after: { countries: next },
      req,
      client,
      throwOnError: true,
    });
    return { changed: true, countries: next };
  }, 'access_control.set_country_rule');
  registry.invalidate();
  return { key, ...result, everywhere: result.countries.length === 0 };
}

async function resolveSubject(client, { userId, email }) {
  if (userId) {
    if (!UUID_RE.test(String(userId))) throw new AppError('Person not found.', 404, 'user_not_found');
    const { rows } = await client.query(contactRead.encrypted?'SELECT id FROM users WHERE id = $1 AND deleted_at IS NULL':'SELECT id, email FROM users WHERE id = $1', [userId]);
    if (!rows[0]) throw new AppError('Person not found.', 404, 'user_not_found');
    return { userId: rows[0].id, email: null };
  }
  const normalized = String(email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(normalized) || normalized.length > 254) {
    throw new AppError('Enter a person or an email address.', 400, 'country_exception_subject_required');
  }
  const lookup=contactRead.emailLookup(normalized,{legacyLower:true});
  const { rows } = await client.query(contactRead.encrypted?`SELECT id, ${contactRead.project(['email'])} FROM users WHERE ${lookup.where} LIMIT 2`:'SELECT id FROM users WHERE lower(email) = $1 LIMIT 1',lookup.params);
  if(contactRead.encrypted&&rows.length>1)throw new AppError('Person contact unavailable.',503,'user_contact_unavailable');
  if (rows[0]) return { userId: contactRead.hydrate(rows[0],['email'],{matchedEmail:normalized}).id, email: null };
  return { userId: null, email: normalized };
}

async function createException({ key, userId = null, email = null, reason, expiresAt = null, source = 'admin', sourceId = null, adminId, req, client: outer = null }) {
  requireFeature(key);
  const why = requireReason(reason);
  const expiry = parseExpiry(expiresAt);
  const kind = ['invite', 'grant', 'admin'].includes(source) ? source : 'admin';
  if (sourceId != null && !UUID_RE.test(String(sourceId))) throw new AppError('Invite or grant not found.', 404, 'country_exception_source_not_found');
  const money = isMoneyFeature(key);
  const run = async (client) => {
    const subject = await resolveSubject(client, { userId, email });
    if (subject.userId && String(subject.userId) === String(adminId) && money) {
      throw new AppError('You cannot request a money exception for yourself.', 403, 'access_control_self_approval');
    }
    let row;
    try {
      ({ rows: [row] } = await client.query(
        `INSERT INTO platform_country_exceptions
           (user_id, email, feature_key, reason, source, source_id, expires_at, status,
            requires_second_approval, requested_by, approved_by, approved_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         RETURNING *`,
        [
          subject.userId, subject.email, key, why, kind, sourceId, expiry,
          money ? 'pending' : 'active', money, adminId,
          money ? null : adminId, money ? null : new Date(),
        ],
      ));
    } catch (err) {
      if (err && err.code === '23505') {
        throw new AppError('This person already has an open exception for this feature.', 409, 'country_exception_exists');
      }
      throw err;
    }
    await logAdminAction({
      adminId,
      action: money ? 'access_control.country_exception_requested' : 'access_control.country_exception_granted',
      targetType: 'platform_feature',
      targetKey: key,
      description: `Country exception ${money ? 'requested (needs a second admin)' : 'granted'}: ${why}`,
      after: { exceptionId: row.id, userId: row.user_id, email: row.email, expiresAt: row.expires_at, source: kind, sourceId },
      req,
      client,
      throwOnError: true,
    });
    return row;
  };
  const row = outer ? await run(outer) : await withTransaction(pool, run, 'access_control.create_country_exception');
  if (row.user_id) registry.invalidateUser(row.user_id);
  return { exception: serialize(row) };
}

async function lockException(client, id) {
  if (!UUID_RE.test(String(id))) throw new AppError('Exception not found.', 404, 'country_exception_not_found');
  const { rows } = await client.query('SELECT * FROM platform_country_exceptions WHERE id = $1 FOR UPDATE', [id]);
  if (!rows[0]) throw new AppError('Exception not found.', 404, 'country_exception_not_found');
  return rows[0];
}

async function approveException({ id, adminId, note = null, req }) {
  const row = await withTransaction(pool, async (client) => {
    const current = await lockException(client, id);
    if (current.status !== 'pending') throw new AppError('This exception is not waiting for approval.', 409, 'access_control_wrong_state');
    assertNotSelfApproval({ userId: current.user_id, adminId: current.requested_by }, adminId);
    const { rows } = await client.query(
      `UPDATE platform_country_exceptions
          SET status = 'active', approved_by = $2, approved_at = NOW(), decision_note = $3, updated_at = NOW()
        WHERE id = $1 RETURNING *`,
      [id, adminId, note ? String(note).slice(0, 1000) : null],
    );
    await logAdminAction({
      adminId,
      action: 'access_control.country_exception_approved',
      targetType: 'platform_feature',
      targetKey: current.feature_key,
      description: 'Country exception approved by a second administrator',
      before: { status: 'pending', requestedBy: current.requested_by },
      after: { status: 'active', exceptionId: id, approvedBy: adminId },
      req,
      client,
      throwOnError: true,
    });
    return rows[0];
  }, 'access_control.approve_country_exception');
  if (row.user_id) registry.invalidateUser(row.user_id);
  return { exception: serialize(row) };
}

async function closeException({ id, adminId, reason, req, to }) {
  const why = requireReason(reason);
  const row = await withTransaction(pool, async (client) => {
    const current = await lockException(client, id);
    const allowedFrom = to === 'rejected' ? ['pending'] : ['pending', 'active'];
    if (!allowedFrom.includes(current.status)) throw new AppError('This exception is already closed.', 409, 'access_control_wrong_state');
    const { rows } = await client.query(
      to === 'rejected'
        ? `UPDATE platform_country_exceptions SET status = 'rejected', approved_by = NULL, decision_note = $3,
                  revoked_by = $2, revoked_at = NOW(), updated_at = NOW() WHERE id = $1 RETURNING *`
        : `UPDATE platform_country_exceptions SET status = 'revoked', revoked_by = $2, revoked_at = NOW(),
                  revoke_reason = $3, updated_at = NOW() WHERE id = $1 RETURNING *`,
      [id, adminId, why],
    );
    await logAdminAction({
      adminId,
      action: to === 'rejected' ? 'access_control.country_exception_rejected' : 'access_control.country_exception_revoked',
      targetType: 'platform_feature',
      targetKey: current.feature_key,
      description: `Country exception ${to}: ${why}`,
      before: { status: current.status, exceptionId: id },
      after: { status: to },
      req,
      client,
      throwOnError: true,
    });
    return rows[0];
  }, 'access_control.close_country_exception');
  if (row.user_id) registry.invalidateUser(row.user_id);
  return { exception: serialize(row) };
}

const rejectException = (args) => closeException({ ...args, to: 'rejected' });
const revokeException = (args) => closeException({ ...args, to: 'revoked' });

function effectiveStatus(row, now = Date.now()) {
  if (row.status === 'active' && row.expires_at && new Date(row.expires_at).getTime() <= now) return 'expired';
  return row.status;
}

function serialize(row) {
  return {
    id: row.id,
    featureKey: row.feature_key,
    userId: row.user_id || null,
    email: row.user_id ? (row.user_email || null) : (row.email || null),
    personName: row.person_name || null,
    reason: row.reason,
    source: row.source,
    sourceId: row.source_id || null,
    expiresAt: row.expires_at || null,
    status: effectiveStatus(row),
    money: row.requires_second_approval === true,
    requestedBy: row.requested_by || null,
    requestedByName: row.requested_by_name || null,
    approvedBy: row.approved_by || null,
    approvedByName: row.approved_by_name || null,
    approvedAt: row.approved_at || null,
    revokedAt: row.revoked_at || null,
    revokeReason: row.revoke_reason || row.decision_note || null,
    verifiedCountry: row.verified_country || null,
    createdAt: row.created_at,
  };
}

/** Item 5: the exceptions report (open first, newest first). */
async function listExceptions({ status = null, featureKey = null, limit = 200 } = {}) {
  const params = [];
  const where = [];
  if (featureKey) { params.push(featureKey); where.push(`e.feature_key = $${params.length}`); }
  if (status === 'open') where.push(`e.status IN ('pending', 'active') AND (e.expires_at IS NULL OR e.expires_at > NOW() OR e.status = 'pending')`);
  else if (status === 'expired') where.push(`e.status = 'active' AND e.expires_at IS NOT NULL AND e.expires_at <= NOW()`);
  else if (['pending', 'active', 'rejected', 'revoked'].includes(status)) { params.push(status); where.push(`e.status = $${params.length}`); }
  params.push(Math.min(Math.max(Number(limit) || 200, 1), 500));
  const { rows } = await pool.query(
    `SELECT e.*, ${contactRead.projectJoined(SUBJECT_CONTACT)}, TRIM(CONCAT(u.first_name, ' ', u.last_name)) AS person_name,
            u.didit_status, u.didit_document_country, u.country, u.country_confirmed,
            TRIM(CONCAT(rq.first_name, ' ', rq.last_name)) AS requested_by_name,
            TRIM(CONCAT(ap.first_name, ' ', ap.last_name)) AS approved_by_name
       FROM platform_country_exceptions e
       LEFT JOIN users u ON u.id = e.user_id
       LEFT JOIN users rq ON rq.id = e.requested_by
       LEFT JOIN users ap ON ap.id = e.approved_by
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY (e.status = 'pending') DESC, e.created_at DESC
      LIMIT $${params.length}`,
    params,
  );
  return (rows || []).map(raw=>contactRead.hydrateJoined(raw,SUBJECT_CONTACT)).map((r) => serialize({
    ...r,
    verified_country: verifiedCountryOf({
      diditStatus: r.didit_status,
      documentCountry: r.didit_document_country,
      profileCountry: r.country,
      profileCountryConfirmed: r.country_confirmed === true,
    }).country,
  }));
}

/**
 * Bind email-addressed exceptions to the account that just redeemed an
 * invite or verified the email (same transaction as the grant).
 */
async function bindEmailExceptions(client, { userId, email }) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!userId || !normalized) return 0;
  try {
    const { rowCount } = await client.query(
      `UPDATE platform_country_exceptions e
          SET user_id = $1, updated_at = NOW()
        WHERE e.user_id IS NULL AND lower(e.email) = $2 AND e.status IN ('pending', 'active')
          AND NOT EXISTS (
            SELECT 1 FROM platform_country_exceptions x
             WHERE x.user_id = $1 AND x.feature_key = e.feature_key AND x.status IN ('pending', 'active')
          )`,
      [userId, normalized],
    );
    return rowCount || 0;
  } catch (err) {
    if (err && err.code === '42P01') return 0; // table not migrated yet
    throw err;
  }
}

module.exports = {
  MAX_EXCEPTION_DAYS,
  listCountryRules,
  setFeatureCountries,
  createException,
  approveException,
  rejectException,
  revokeException,
  listExceptions,
  bindEmailExceptions,
  _internals: { parseExpiry, effectiveStatus, serialize },
};
