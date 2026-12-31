const {userContactRead:contactRead}=require('../security/userContactRead');
const auditContacts=[{alias:'a',prefix:'admin',fields:{email:'admin_email'},deleted:'null'},{alias:'t',prefix:'target',fields:{email:'target_email'},deleted:'null'}];
const db     = require('../db');
const logger = require('../utils/logger');
const { regionIdsScopeClause } = require('../utils/scopeFilter');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Bigint target ids (e.g. affiliate payout ids, which are bigserials and
// can never be UUIDs). Validated as an in-range signed 64-bit integer;
// anything else degrades to NULL, mirroring the target_id behavior below,
// so a malformed value can never corrupt the typed column.
const BIGINT_TEXT_RE = /^-?\d+$/;
const BIGINT_MIN = -9223372036854775808n;
const BIGINT_MAX = 9223372036854775807n;
function safeTargetBigint(value) {
  if (value == null) return null;
  let text = null;
  if (typeof value === 'number' && Number.isSafeInteger(value)) text = String(value);
  else if (typeof value === 'string' && BIGINT_TEXT_RE.test(value.trim())) text = value.trim();
  if (text == null) return null;
  try {
    const parsed = BigInt(text);
    return parsed >= BIGINT_MIN && parsed <= BIGINT_MAX ? text : null;
  } catch {
    return null;
  }
}

/**
 * Log every admin action for compliance and audit (general action log).
 *
 * Writes to `admin_audit_log` - the legacy, free-form action log used by
 * existing controllers (permission grants, user bans, etc.).
 *
 * Failure contract: the write fails closed (throws) when the caller passes
 * `throwOnError: true` or a transaction `client`. A transactional audit
 * write must never be silently dropped, because the caller's transaction
 * rolls back on throw. Standalone calls without either flag keep the
 * historical best-effort behavior: the error is logged and swallowed.
 */
exports.logAdminAction = async ({
  adminId,
  action,
  targetType  = null,
  targetId    = null,
  // Bigint target support: subjects identified by a bigserial (affiliate
  // payouts) carry their id in target_bigint. The UUID target_id path is
  // unchanged; this is purely additive.
  targetBigint = null,
  description = null,
  before      = null,
  after       = null,
  req         = null,
  client      = null,
  targetKey   = null,
  throwOnError = false,
  orderedClock = false,
}) => {
  const runner = client || db;
  const safeTargetId = typeof targetId === 'string' && UUID_RE.test(targetId.trim())
    ? targetId.trim()
    : null;
  const safeTargetKey = targetKey || (!safeTargetId && targetId != null ? String(targetId).slice(0, 160) : null);
  try {
    if (orderedClock) {
      if (!client) throw new Error('Ordered audit clock requires a transaction client');
      // Existing immutable chain (406/854) uses this same lock and orders by
      // created_at,id. NOW() is transaction start; a delayed outer TX may
      // otherwise append an earlier timestamp after another committed row.
      // Do not wait for the chain lock while holding other domain locks:
      // another transaction may already own it and need one of our rows.
      const {rows:[lock]}=await client.query('SELECT pg_try_advisory_xact_lock(406,1) AS acquired');
      if (lock?.acquired!==true) throw Object.assign(new Error('Ordered audit temporarily unavailable'),{code:'55P03'});
    }
    await runner.query(`
      INSERT INTO admin_audit_log (
        admin_id, action, target_type, target_id,
        target_key, description, ip_address, user_agent,
        before_state, after_state, impersonated_by, target_bigint${orderedClock?', created_at':''}
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12${orderedClock?", GREATEST(clock_timestamp(),(SELECT MAX(created_at)+interval '1 microsecond' FROM admin_audit_log))":''})
    `, [
      adminId,
      action,
      targetType,
      safeTargetId,
      safeTargetKey,
      description,
      req?.ip || null,
      req?.headers?.['user-agent'] || null,
      before ? JSON.stringify(before) : null,
      after  ? JSON.stringify(after)  : null,
      // Audit fix (finding 35): see businessAuditLog.js.
      req?.impersonatedBy || null,
      // Bigint target last on purpose: every pre-existing param keeps its
      // position, so mock-based tests asserting audit INSERT params (stamps,
      // before/after) are unaffected by this additive column.
      safeTargetBigint(targetBigint)
    ]);
  } catch (err) {
    logger.error('Failed to log admin action', { adminId, action, error: err.message });
    // Fail closed for transactional audit writes: a caller inside a
    // transaction passes its client so the mutation and its audit row
    // commit or roll back together. Never silently drop those.
    if (throwOnError || client || orderedClock) throw err;
  }
};

/**
 * Service-layer request-context convention (auth audit finding 35 completion).
 *
 * Audit rows must attribute an action to the account that performed it, plus
 * the admin actually driving it when the session is impersonated. Controllers
 * own the request object, so any service function that writes an audit row
 * accepts an optional trailing `req` parameter, threaded explicitly from the
 * controller, and forwards it to the audit writer (logAdminAction /
 * logUserAction) or stamps `req?.impersonatedBy || null` on a direct INSERT.
 * No ambient or global request state: jobs, webhooks and workers pass no
 * `req`, so their rows keep a NULL stamp, byte-identical to before.
 * Routes guarded by rejectImpersonated are moot by construction (their
 * `req.impersonatedBy` is always null) and are left unthreaded.
 *
 * Log a user-account modification to the dedicated per-field audit table
 * `admin_user_action_log`.
 *
 * Designed for the super-admin / regional-admin user management workflow
 * where every field change (email, password, tier, etc.) needs structured
 * before/after capture for compliance and export.
 *
 * Pass an existing `client` when running inside a transaction; otherwise
 * the shared `db` pool is used.
 *
 * Failure contract: the write fails closed (throws) when the caller passes
 * a transaction `client`, so the mutation and its audit row commit or roll
 * back together. Standalone calls keep the historical best-effort behavior:
 * the error is logged and `null` is returned.
 *
 * @param {Object}   options
 * @param {Object}   [options.client]         pg client (for transactional logging)
 * @param {string}   options.adminId          UUID of admin performing the action
 * @param {string}   options.targetUserId     UUID of user being modified
 * @param {string}   options.actionType       e.g. 'create_user', 'edit_email'
 * @param {string}   [options.fieldName]      Field name for edits
 * @param {string}   [options.oldValue]       Previous value (redacted if sensitive)
 * @param {string}   [options.newValue]       New value (redacted if sensitive)
 * @param {string}   [options.ipAddress]
 * @param {number}   [options.regionId]
 * @param {string}   [options.notes]
 * @param {string}   [options.impersonatedBy] UUID of the admin driving an
 *   impersonated session; NULL for direct sessions.
 * @returns {Promise<{ id: number, created_at: Date } | null>}
 */
exports.logUserAction = async ({
  client     = null,
  adminId,
  targetUserId,
  actionType,
  fieldName  = null,
  oldValue   = null,
  newValue   = null,
  ipAddress  = null,
  regionId   = null,
  notes      = null,
  impersonatedBy = null
}) => {
  const runner = client || db;
  try {
    const { rows } = await runner.query(`
      INSERT INTO admin_user_action_log (
        admin_id, target_user_id, action_type, field_name,
        old_value, new_value, ip_address, region_id, notes, impersonated_by
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      RETURNING id, created_at
    `, [
      adminId,
      targetUserId,
      actionType,
      fieldName,
      oldValue == null ? null : String(oldValue),
      newValue == null ? null : String(newValue),
      ipAddress,
      regionId,
      notes,
      impersonatedBy
    ]);
    return rows[0];
  } catch (err) {
    logger.error('Failed to log user action', {
      adminId, targetUserId, actionType, error: err.message
    });
    // Fail closed for transactional audit writes: never let a mutation
    // commit while its audit row is silently dropped.
    if (client) throw err;
    return null;
  }
};

/**
 * Mark recent log rows for an (admin, target) pair as notified, attaching
 * the notification ID. Called after a user notification is dispatched in
 * response to one or more edits.
 */
exports.markUserActionsNotified = async ({
  client = null,
  adminId,
  targetUserId,
  notificationId,
  withinSeconds = 30
}) => {
  const runner = client || db;
  try {
    await runner.query(`
      UPDATE admin_user_action_log
         SET user_notified   = TRUE,
             notification_id = $1
       WHERE admin_id        = $2
         AND target_user_id  = $3
         AND created_at > NOW() - ($4 || ' seconds')::interval
         AND user_notified   = FALSE
    `, [notificationId, adminId, targetUserId, String(withinSeconds)]);
  } catch (err) {
    logger.error('Failed to mark user actions as notified', {
      adminId, targetUserId, notificationId, error: err.message
    });
  }
};

/**
 * Query the user-action audit log with filters.
 *
 * @param {Object} filters
 * @param {string} [filters.adminId]
 * @param {string} [filters.targetUserId]
 * @param {string} [filters.actionType]
 * @param {number} [filters.regionId]
 * @param {string} [filters.fromDate]   ISO timestamp
 * @param {string} [filters.toDate]     ISO timestamp
 * @param {number} [filters.limit=100]
 * @param {number} [filters.offset=0]
 * @returns {Promise<{ rows: Array, total: number }>}
 */
exports.getUserActionLogs = async ({
  adminId      = null,
  targetUserId = null,
  actionType   = null,
  regionId     = null,
  fromDate     = null,
  toDate       = null,
  limit        = 100,
  offset       = 0,
  // E05: fail-closed region scoping. undefined = global (super-admin, no
  // filter); array = restrict to these region ids; empty array = match no
  // rows (scope missing must never leak rows).
  scopeRegionIds = undefined,
} = {}) => {
  const conditions = [];
  const values     = [];
  let p = 1;

  if (adminId)      { conditions.push(`l.admin_id = $${p++}`);        values.push(adminId); }
  if (targetUserId) { conditions.push(`l.target_user_id = $${p++}`);  values.push(targetUserId); }
  if (actionType)   { conditions.push(`l.action_type = $${p++}`);     values.push(actionType); }
  if (regionId)     { conditions.push(`l.region_id = $${p++}`);       values.push(regionId); }
  if (fromDate)     { conditions.push(`l.created_at >= $${p++}`);     values.push(fromDate); }
  if (toDate)       { conditions.push(`l.created_at <= $${p++}`);     values.push(toDate); }

  // E05: server-side region scoping, fail closed. An empty scope list
  // produces FALSE so no rows leak when the caller's scope is missing.
  if (scopeRegionIds !== undefined) {
    const frag = regionIdsScopeClause('l.region_id', scopeRegionIds, p);
    conditions.push(frag.clause);
    values.push(...frag.values);
    p = frag.nextParam;
  }

  const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

  const limitN  = Math.min(Math.max(1, parseInt(limit, 10)  || 100), 500);
  const offsetN = Math.min(1_000_000, Math.max(0, parseInt(offset, 10) || 0));


  const dataSql = `
    SELECT
      l.id, l.admin_id, l.target_user_id, l.action_type, l.field_name,
      l.old_value, l.new_value, l.notes, l.ip_address, l.region_id,
      l.user_notified, l.notification_id, l.created_at,
      a.first_name || ' ' || a.last_name AS admin_name,
      ${contactRead.projectJoined(auditContacts)},
      t.first_name || ' ' || t.last_name AS target_name,
      r.name                             AS region_name
    FROM admin_user_action_log l
    JOIN users a ON a.id = l.admin_id
    JOIN users t ON t.id = l.target_user_id
    LEFT JOIN admin_regions r ON r.id = l.region_id
    ${whereSql}
    ORDER BY l.created_at DESC
    LIMIT $${p++} OFFSET $${p++}
  `;

  const countSql = `SELECT COUNT(*)::int AS c FROM admin_user_action_log l ${whereSql}`;

  try {
    const [dataRes, countRes] = await Promise.all([
      db.query(dataSql, [...values, limitN, offsetN]),
      db.query(countSql, values),
    ]);
    return { rows: dataRes.rows.map(row=>contactRead.hydrateJoined(row,auditContacts)), total: countRes.rows[0]?.c || 0 };
  } catch (err) {
    logger.error('getUserActionLogs error', { error: err.message });
    throw err;
  }
};
