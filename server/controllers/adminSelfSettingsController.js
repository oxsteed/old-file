'use strict';

// Admin self-service settings: the logged-in admin's own profile,
// sessions, notification preferences, and API keys.

const sessionContextActivation = require('../security/sessionDeviceContextActivation');
const sessionContextCrypto = require('../security/sessionDeviceContextEncryption');
const { adminProfileContactRead: contactRead, adminAuthContactRead } = require('../security/userContactRead');
const { NORMALIZERS } = require('../utils/blindIndex');
const db = require('../db');
const { currentRefreshHash } = require('../utils/sessionContext');
const tokenRevocationService = require('../services/tokenRevocationService');
const crypto = require('crypto');
const { AppError } = require('../middleware/errorHandler');
const logger = require('../utils/logger');
const { withTransaction } = require('../utils/transaction');
const { logAdminAction } = require('../services/auditService');
const { validateRuleInput, ALERTABLE_METRICS } = require('../analytics/metricAlerts');
const { userContactColumns } = require('../security/contactFields');
const { finishUserContactSuccessorWrite, runUserContactSourceWrite } = require('../security/userContactSuccessor');

// ── Profile ────────────────────────────────────────────────────────────────

// An independently selected strict profile cannot borrow legacy, optional,
// impersonated or non-admin identity. The route already runs requireAdmin;
// PUT additionally rejects any presented impersonation credential.
function requireCurrentAdminProfileActor(req) {
  if (!contactRead.encrypted) return req.user.id;
  if (!adminAuthContactRead.encrypted || req.isAdmin !== true ||
      !req.user || typeof req.user.id !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(req.user.id) ||
      !['admin', 'super_admin'].includes(req.user.role) ||
      req.isImpersonated || req.impersonatedBy != null || req.impersonationJti != null) {
    throw new AppError('Admin profile access required', 403, 'admin_profile_access_denied');
  }
  return req.user.id;
}

// Current authority, not claims captured at token issuance or a stale
// earlier middleware query. Expired suspension is not an active suspension;
// this scoped reader does not modify suspension/role/step-up policy elsewhere.
const ADMIN_PROFILE_ACTOR_ROW = ` AND deleted_at IS NULL AND is_active IS TRUE
       AND pseudonymized_at IS NULL AND deletion_finalized_at IS NULL
       AND role IN ('admin', 'super_admin') AND totp_enabled IS TRUE
       AND is_restricted IS NOT TRUE
       AND (is_suspended IS NOT TRUE OR (suspended_until IS NOT NULL AND suspended_until <= NOW()))`;

function strictProfileRow(rows, actorId) {
  if (rows.length !== 1 || rows[0].id !== actorId) {
    throw new AppError('Admin profile access required', 403, 'admin_profile_access_denied');
  }
  return rows[0];
}

function profileGeneration(value) {
  if (typeof value !== 'string' || !/^\d{1,19}$/.test(value) ||
      BigInt(value) > 9223372036854775807n) {
    throw new AppError('Admin profile unavailable', 409, 'admin_profile_state_conflict');
  }
  return BigInt(value);
}

function hydrateProfileRow(row, actorId) {
  const profile = contactRead.hydrate(row, ['email', 'phone'], { rowId: actorId });
  delete profile.contact_credential_generation;
  delete profile.totp_enabled;
  return profile;
}

async function getMyProfile(req, res, next) {
  try {
    const actorId = requireCurrentAdminProfileActor(req);
    const { rows } = await db.query(
      `SELECT id, first_name, last_name, ${contactRead.project(['email', 'phone'])}, profile_photo_url AS avatar_url, role,
              preferred_language, created_at${contactRead.encrypted ? ', totp_enabled' : ''}
       FROM users WHERE id = $1${contactRead.encrypted ? ADMIN_PROFILE_ACTOR_ROW : ''}`,
      [actorId]
    );
    if (!contactRead.encrypted) {
      if (!rows[0]) throw new AppError('User not found', 404, 'not_found');
      return res.json(contactRead.hydrate(rows[0], ['email', 'phone']));
    }
    const row = strictProfileRow(rows, actorId);
    if (!['admin', 'super_admin'].includes(row.role) || row.totp_enabled !== true) {
      throw new AppError('Admin profile access required', 403, 'admin_profile_access_denied');
    }
    res.json(hydrateProfileRow(row, actorId));
  } catch (err) { next(err); }
}

async function updateMyProfile(req, res, next) {
  try {
    const { first_name, last_name, phone, preferred_language } = req.body;
    const actorId = requireCurrentAdminProfileActor(req);
    const prepareContact = nextPhone => nextPhone ? userContactColumns(req.user.id, { phone: nextPhone }) : null;
    // Keep the literal-OFF canonical preparation and wrapper selection in
    // their original order, including blank/whitespace contact behavior.
    const legacyContact = contactRead.encrypted ? null : prepareContact(phone);
    const apply = async client => {
      let nextPhone = phone;
      let oldGeneration;
      let invalidateVerification = false;
      if (contactRead.encrypted) {
        // Lock the exact current actor and authenticate BOTH existing
        // contact projections before changing any part of the profile.
        const { rows: locked } = await client.query(
          `SELECT id, role, totp_enabled, ${contactRead.project(['email', 'phone'])},
                  contact_credential_generation::text AS contact_credential_generation
           FROM users WHERE id = $1${ADMIN_PROFILE_ACTOR_ROW} FOR UPDATE`, [actorId]);
        const row = strictProfileRow(locked, actorId);
        if (!['admin', 'super_admin'].includes(row.role) || row.totp_enabled !== true) {
          throw new AppError('Admin profile access required', 403, 'admin_profile_access_denied');
        }
        oldGeneration = profileGeneration(row.contact_credential_generation);
        const current = hydrateProfileRow(row, actorId);
        // Preserve the legacy omitted/blank no-clear behavior. An exact
        // same-value save must not rewrite ciphertext or invalidate codes.
        if (nextPhone !== undefined && nextPhone !== null && typeof nextPhone !== 'string') {
          throw new AppError('Invalid phone', 400, 'invalid_phone');
        }
        nextPhone = typeof nextPhone === 'string' ? nextPhone.trim() : null;
        if (!nextPhone || nextPhone === current.phone) {
          nextPhone = null;
        } else {
          const digits = nextPhone.replace(/\D/g, '');
          if (!/^\+?[0-9(). -]+$/.test(nextPhone) || digits.length < 7 || digits.length > 15) {
            throw new AppError('Invalid phone', 400, 'invalid_phone');
          }
          // Current index normalization: formatting-only edits do not
          // revoke verification, but no local-country or + guess can
          // make a different identifier carry old verification.
          invalidateVerification = !current.phone ||
            NORMALIZERS.phone(nextPhone) !== NORMALIZERS.phone(current.phone);
        }
      }
      // One existing canonical writer and successor-hook site. In strict
      // mode its enclosing transaction owns the row lock and rollback.
      const contact = contactRead.encrypted ? prepareContact(nextPhone) : legacyContact;
      const params = [actorId, first_name || null, last_name || null,
        contact ? contact.phone : null, preferred_language || null,
        contact ? contact.phone_encrypted : null, contact ? contact.phone_blind_index : null];
      if (contactRead.encrypted) params.push(oldGeneration.toString(), invalidateVerification);
      const { rows } = await client.query(
      `UPDATE users SET
         first_name = COALESCE($2, first_name),
         last_name = COALESCE($3, last_name),
         phone = COALESCE($4, phone),
         phone_encrypted = CASE WHEN $4::text IS NULL THEN phone_encrypted ELSE $6 END,
         phone_blind_index = CASE WHEN $4::text IS NULL THEN phone_blind_index ELSE $7 END,
         preferred_language = COALESCE($5, preferred_language),
         updated_at = NOW()${contactRead.encrypted ? `, phone_verified = CASE WHEN $9::boolean THEN FALSE ELSE phone_verified END,
         phone_verified_at = CASE WHEN $9::boolean THEN NULL ELSE phone_verified_at END` : ''}
       WHERE id = $1${contactRead.encrypted ? ADMIN_PROFILE_ACTOR_ROW + ' AND contact_credential_generation = $8::bigint' : ''}
       RETURNING id, first_name, last_name, ${contactRead.project(['email', 'phone'])}, preferred_language${contactRead.encrypted ? ', contact_credential_generation::text AS contact_credential_generation' : ''}`,
      params
    );
      let strictProfile;
      if (contactRead.encrypted) {
        const row = strictProfileRow(rows, actorId);
        strictProfile = hydrateProfileRow(row, actorId);
        // Real changes must cross the existing database-owned generation
        // trigger; non-contact/unchanged writes must leave it alone.
        if (profileGeneration(row.contact_credential_generation) !== oldGeneration + (contact?.phone ? 1n : 0n)) {
          throw new AppError('Admin profile unavailable', 409, 'admin_profile_state_conflict');
        }
      }
      if (contact?.phone && rows[0]) await finishUserContactSuccessorWrite(client, contact, rows[0].id);
      return contactRead.encrypted ? strictProfile : contactRead.hydrate(rows[0], ['email', 'phone']);
    };
    const profile = (contactRead.encrypted ? phone : legacyContact?.phone)
      ? await runUserContactSourceWrite(db, apply, 'admin_profile_contact', { existingTransaction: contactRead.encrypted })
      : contactRead.encrypted ? await withTransaction(db, apply, 'admin_profile_contact') : await apply(db);
    res.json(profile);
  } catch (err) { next(err); }
}

// ── Sessions ───────────────────────────────────────────────────────────────

async function listMySessions(req, res, next) {
  try {
    const { rows } = sessionContextActivation.strictDisplay?await db.query(
      `SELECT s.id, s.created_at, s.expires_at,
              COALESCE(s.last_used_at, s.created_at) AS last_used_at,
              ${sessionContextCrypto.strictProjection},
              (s.refresh_token = $2) AS is_current
       FROM sessions s ${sessionContextCrypto.strictJoin}
       WHERE s.user_id = $1 AND s.is_valid = true AND s.is_revoked = false
         AND (s.expires_at IS NULL OR s.expires_at > NOW())
       ORDER BY COALESCE(s.last_used_at, s.created_at) DESC NULLS LAST`,
      [req.user.id, currentRefreshHash(req)]
    ):await db.query(
      `SELECT id, created_at, expires_at,
              COALESCE(last_used_at, created_at) AS last_used_at,
              ip_address, COALESCE(user_agent, device_info) AS user_agent,
              (refresh_token = $2) AS is_current
       FROM sessions
       WHERE user_id = $1 AND is_valid = true AND is_revoked = false
         AND (expires_at IS NULL OR expires_at > NOW())
       ORDER BY COALESCE(last_used_at, created_at) DESC NULLS LAST`,
      [req.user.id, currentRefreshHash(req)]
    );
    res.json({ sessions: sessionContextCrypto.hydrateDisplays(rows,req.user.id) });
  } catch (err) { next(err); }
}

async function revokeMySession(req, res, next) {
  try {
    const { sessionId } = req.params;
    if (!/^\d+$/.test(String(sessionId))) throw new AppError('Session not found', 404, 'not_found');
    const current = currentRefreshHash(req);
    await withTransaction(db, async (client) => {
      const { rows: [target] } = await client.query(
        'SELECT refresh_token, access_token_hash FROM sessions WHERE id = $1 AND user_id = $2 FOR UPDATE',
        [sessionId, req.user.id]);
      if (!target) throw new AppError('Session not found', 404, 'not_found');
      if (current && target.refresh_token === current) {
        throw new AppError('Cannot revoke your current session', 400, 'cannot_revoke_current');
      }
      // Legacy sessions have no stored access identifier. Use the established
      // user-wide revoke path rather than acknowledging an access token that
      // remains usable. A storage failure rolls back the session mutation.
      if (target.access_token_hash) {
        await tokenRevocationService.revokeAccessTokenId(target.access_token_hash);
      } else {
        await tokenRevocationService.revokeAllUserTokens(req.user.id);
      }
      const { rowCount } = await client.query(
        `UPDATE sessions SET is_valid = false, is_revoked = true, revoked_at = NOW()
         WHERE id = $1 AND user_id = $2`,
        [sessionId, req.user.id]
      );
      if (!rowCount) throw new AppError('Session not found', 404, 'not_found');
    }, 'revoke_admin_session');
    res.json({ revoked: true });
  } catch (err) { next(err); }
}

async function revokeMyOtherSessions(req, res, next) {
  try {
    const current = currentRefreshHash(req);
    if (!current) throw new AppError('Current session could not be identified. Sign in again.', 409, 'current_session_unknown');
    const count = await withTransaction(db, async client => {
      const { rows } = await client.query(
        'SELECT id, refresh_token, access_token_hash FROM sessions WHERE user_id=$1 AND is_valid=true AND is_revoked=false AND (expires_at IS NULL OR expires_at>NOW()) FOR UPDATE',
        [req.user.id]);
      if (!rows.some(row => row.refresh_token === current)) throw new AppError('Current session could not be identified. Sign in again.', 409, 'current_session_unknown');
      const others = rows.filter(row => row.refresh_token !== current);
      // Do not falsely promise to preserve this session if an old row lacks an access identifier.
      if (others.some(row => !row.access_token_hash)) throw new AppError('An older session requires individual revocation.', 409, 'legacy_session_requires_revoke');
      for (const row of others) await tokenRevocationService.revokeAccessTokenId(row.access_token_hash);
      if (others.length) await client.query(
        'UPDATE sessions SET is_valid=false, is_revoked=true, revoked_at=NOW() WHERE user_id=$1 AND id=ANY($2::bigint[])',
        [req.user.id, others.map(row => row.id)]);
      return others.length;
    }, 'revoke_other_sessions');
    res.json({ revoked: count });
  } catch (err) { next(err); }
}

// ── Notification preferences ─────────────────────────────────────────────

async function getMyNotificationPrefs(req, res, next) {
  try {
    const { rows } = await db.query(
      `SELECT notify_payout_failures, notify_incidents, notify_new_admins,
              notify_disputes, notify_metric_alerts,
              email_notifications, sms_notifications, incident_types, safety_on_call
       FROM admin_notification_prefs WHERE admin_id = $1`,
      [req.user.id]
    );
    res.json(rows[0] || {
      notify_payout_failures: true,
      notify_incidents: true,
      notify_new_admins: false,
      notify_disputes: true,
      notify_metric_alerts: true,
      email_notifications: true,
      sms_notifications: false,
      incident_types: ['*'], safety_on_call: false,
    });
  } catch (err) { next(err); }
}

async function updateMyNotificationPrefs(req, res, next) {
  try {
    const {
      notify_payout_failures, notify_incidents, notify_new_admins,
      notify_disputes, notify_metric_alerts,
      email_notifications, sms_notifications, incident_types, safety_on_call,
    } = req.body;
    if (incident_types !== undefined && (!Array.isArray(incident_types) || incident_types.length > 100 || incident_types.some(v => typeof v !== 'string' || !/^[a-zA-Z0-9_*:-]{1,100}$/.test(v)))) {
      throw new AppError('Invalid incident types', 400, 'invalid_incident_types');
    }
    const { rows } = await db.query(
      `INSERT INTO admin_notification_prefs
         (admin_id, notify_payout_failures, notify_incidents, notify_new_admins,
          notify_disputes, notify_metric_alerts,
          email_notifications, sms_notifications, incident_types, safety_on_call, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, COALESCE($9, ARRAY['*']::text[]), COALESCE($10, FALSE), NOW())
       ON CONFLICT (admin_id) DO UPDATE SET
         notify_payout_failures = EXCLUDED.notify_payout_failures,
         notify_incidents = EXCLUDED.notify_incidents,
         notify_new_admins = EXCLUDED.notify_new_admins,
         notify_disputes = EXCLUDED.notify_disputes,
         notify_metric_alerts = EXCLUDED.notify_metric_alerts,
         email_notifications = EXCLUDED.email_notifications,
         sms_notifications = EXCLUDED.sms_notifications,
         incident_types = COALESCE($9, admin_notification_prefs.incident_types),
         safety_on_call = COALESCE($10, admin_notification_prefs.safety_on_call),
         updated_at = NOW()
       RETURNING *`,
      [
        req.user.id,
        notify_payout_failures !== false,
        notify_incidents !== false,
        notify_new_admins === true,
        notify_disputes !== false,
        notify_metric_alerts !== false,
        email_notifications !== false,
        sms_notifications === true,
        incident_types ?? null,
        typeof safety_on_call === 'boolean' ? safety_on_call : null,
      ]
    );
    res.json(rows[0]);
  } catch (err) { next(err); }
}

// ── API keys ───────────────────────────────────────────────────────────────

async function listMyApiKeys(req, res, next) {
  try {
    const { rows } = await db.query(
      `SELECT id, name, prefix, created_at, last_used_at, expires_at, revoked_at
       FROM admin_api_keys WHERE admin_id = $1 ORDER BY created_at DESC`,
      [req.user.id]
    );
    res.json({ keys: rows });
  } catch (err) { next(err); }
}

async function createMyApiKey(req, res, next) {
  try {
    const { name } = req.body;
    if (!name || !String(name).trim()) {
      throw new AppError('Key name is required', 400, 'name_required');
    }
    const rawKey = `oxsk_${crypto.randomBytes(32).toString('hex')}`;
    const keyHash = crypto.createHash('sha256').update(rawKey).digest('hex');
    const prefix = rawKey.slice(0, 12);
    const { rows } = await db.query(
      `INSERT INTO admin_api_keys (admin_id, name, key_hash, prefix, created_at)
       VALUES ($1, $2, $3, $4, NOW()) RETURNING id, name, prefix, created_at`,
      [req.user.id, String(name).trim().slice(0, 100), keyHash, prefix]
    );
    // Return the raw key once; it is never stored in plaintext.
    res.status(201).json({ ...rows[0], key: rawKey });
  } catch (err) { next(err); }
}

async function revokeMyApiKey(req, res, next) {
  try {
    const { keyId } = req.params;
    const { rowCount } = await db.query(
      `UPDATE admin_api_keys SET revoked_at = NOW()
       WHERE id = $1 AND admin_id = $2 AND revoked_at IS NULL`,
      [keyId, req.user.id]
    );
    if (!rowCount) throw new AppError('Key not found', 404, 'not_found');
    res.json({ revoked: true });
  } catch (err) { next(err); }
}

// ── Tab preferences ────────────────────────────────────────────────────────

async function getMyTabPrefs(req, res, next) {
  try {
    const { rows } = await db.query(
      `SELECT tab_key, is_essential FROM admin_tab_prefs WHERE admin_id = $1`,
      [req.user.id]
    );
    const prefs = {};
    for (const r of rows) prefs[r.tab_key] = r.is_essential;
    res.json({ prefs });
  } catch (err) { next(err); }
}

async function updateMyTabPrefs(req, res, next) {
  try {
    const { prefs } = req.body;
    if (!prefs || typeof prefs !== 'object') {
      throw new AppError('prefs object is required', 400, 'prefs_required');
    }
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      for (const [tabKey, isEssential] of Object.entries(prefs)) {
        if (typeof tabKey !== 'string' || tabKey.length > 100) continue;
        await client.query(
          `INSERT INTO admin_tab_prefs (admin_id, tab_key, is_essential, updated_at)
           VALUES ($1, $2, $3, NOW())
           ON CONFLICT (admin_id, tab_key) DO UPDATE SET
             is_essential = EXCLUDED.is_essential, updated_at = NOW()`,
          [req.user.id, tabKey, isEssential === true]
        );
      }
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
    res.json({ saved: true });
  } catch (err) { next(err); }
}

// ── Metric threshold alert rules (analytics platform, Phase 2, Item 9) ────

const METRIC_ALERT_RULE_COLUMNS = `id, metric_name, operator, threshold, params,
  cooldown_minutes, is_active, channel_in_app, channel_email, channel_sms,
  created_at, updated_at, last_evaluated_at, last_fired_at, last_value`;
const { permittedMetrics, assertMetricAccess } = require('../analytics/metricAccess');

async function listMetricAlertRules(req, res, next) {
  try {
    const allowed = await permittedMetrics(req.user, Object.keys(ALERTABLE_METRICS));
    const { rows } = await db.query(
      `SELECT ${METRIC_ALERT_RULE_COLUMNS} FROM metric_alert_rules
       WHERE admin_id = $1 ORDER BY created_at DESC`,
      [req.user.id]
    );
    res.json({
      rules: rows.filter(rule => allowed.includes(rule.metric_name)),
      metrics: Object.entries(ALERTABLE_METRICS).filter(([name]) => allowed.includes(name)).map(([name, def]) => ({
        name,
        unit: def.unit,
        params: def.params,
      })),
    });
  } catch (err) { next(err); }
}

async function createMetricAlertRule(req, res, next) {
  try {
    const rule = validateRuleInput(req.body);
    await assertMetricAccess(req.user, rule.metric_name);
    const created = await withTransaction(
      db,
      async (client) => {
        const { rows: [row] } = await client.query(
          `INSERT INTO metric_alert_rules
             (admin_id, metric_name, operator, threshold, params,
              cooldown_minutes, is_active, channel_in_app, channel_email, channel_sms)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
           RETURNING ${METRIC_ALERT_RULE_COLUMNS}`,
          [
            req.user.id, rule.metric_name, rule.operator, rule.threshold,
            JSON.stringify(rule.params), rule.cooldown_minutes, rule.is_active,
            rule.channel_in_app, rule.channel_email, rule.channel_sms,
          ]
        );
        await logAdminAction({
          adminId: req.user.id,
          action: 'metric_alert_rule_created',
          targetType: 'metric_alert_rule',
          targetId: row.id,
          after: row,
          req,
          client,
        });
        return row;
      },
      'metric_alert_rule_create'
    );
    res.status(201).json({ rule: created });
  } catch (err) { next(err); }
}

async function updateMetricAlertRule(req, res, next) {
  try {
    const { ruleId } = req.params;
    if (!/^[0-9a-f-]{36}$/i.test(String(ruleId))) {
      throw new AppError('Rule not found', 404, 'not_found');
    }
    const rule = validateRuleInput(req.body);
    await assertMetricAccess(req.user, rule.metric_name);
    const updated = await withTransaction(
      db,
      async (client) => {
        const { rows: [existing] } = await client.query(
          'SELECT id FROM metric_alert_rules WHERE id = $1 AND admin_id = $2',
          [ruleId, req.user.id]
        );
        if (!existing) throw new AppError('Rule not found', 404, 'not_found');
        const { rows: [row] } = await client.query(
          `UPDATE metric_alert_rules SET
             metric_name = $3, operator = $4, threshold = $5, params = $6,
             cooldown_minutes = $7, is_active = $8,
             channel_in_app = $9, channel_email = $10, channel_sms = $11,
             updated_at = NOW(), last_fired_at = NULL
           WHERE id = $1 AND admin_id = $2
           RETURNING ${METRIC_ALERT_RULE_COLUMNS}`,
          [
            ruleId, req.user.id, rule.metric_name, rule.operator, rule.threshold,
            JSON.stringify(rule.params), rule.cooldown_minutes, rule.is_active,
            rule.channel_in_app, rule.channel_email, rule.channel_sms,
          ]
        );
        await logAdminAction({
          adminId: req.user.id,
          action: 'metric_alert_rule_updated',
          targetType: 'metric_alert_rule',
          targetId: ruleId,
          after: row,
          req,
          client,
        });
        return row;
      },
      'metric_alert_rule_update'
    );
    res.json({ rule: updated });
  } catch (err) { next(err); }
}

async function getMetricAlertHistory(req,res,next) {
  try {
    const {ruleId}=req.params;
    if(!/^[0-9a-f-]{36}$/i.test(String(ruleId)))throw new AppError('Rule not found',404,'not_found');
    const {rows:[rule]}=await db.query('SELECT metric_name FROM metric_alert_rules WHERE id=$1 AND admin_id=$2',[ruleId,req.user.id]);
    if(!rule)throw new AppError('Rule not found',404,'not_found');
    await assertMetricAccess(req.user,rule.metric_name);
    const offset=Number(req.query.offset || 0);
    if(!Number.isSafeInteger(offset)||offset<0||offset>100000)throw new AppError('Invalid history page',400,'invalid_param');
    const allowed=await permittedMetrics(req.user);
    const {rows}=await db.query(`SELECT id,observed_at,value,previous_value,compared_value,crossed,metric_name,params
      FROM metric_alert_observations WHERE rule_id=$1 AND metric_name=ANY($2::text[])
      ORDER BY observed_at DESC,id DESC LIMIT 51 OFFSET $3`,[ruleId,allowed,offset]);
    const {rows:sms}=await db.query(`SELECT status,created_at FROM metric_alert_sms_claims
      WHERE rule_id=$1 ORDER BY created_at DESC LIMIT 20`,[ruleId]);
    res.set('Cache-Control','private, no-store');
    res.json({rows:rows.slice(0,50),offset,hasMore:rows.length>50,sms});
  }catch(error){next(error);}
}

async function deleteMetricAlertRule(req, res, next) {
  try {
    const { ruleId } = req.params;
    if (!/^[0-9a-f-]{36}$/i.test(String(ruleId))) {
      throw new AppError('Rule not found', 404, 'not_found');
    }
    await withTransaction(
      db,
      async (client) => {
        const { rows: [existing] } = await client.query(
          'SELECT id FROM metric_alert_rules WHERE id = $1 AND admin_id = $2',
          [ruleId, req.user.id]
        );
        if (!existing) throw new AppError('Rule not found', 404, 'not_found');
        await client.query(
          'DELETE FROM metric_alert_rules WHERE id = $1 AND admin_id = $2',
          [ruleId, req.user.id]
        );
        await logAdminAction({
          adminId: req.user.id,
          action: 'metric_alert_rule_deleted',
          targetType: 'metric_alert_rule',
          targetId: ruleId,
          req,
          client,
        });
      },
      'metric_alert_rule_delete'
    );
    res.json({ deleted: true });
  } catch (err) { next(err); }
}

module.exports = {
  getMyProfile,
  updateMyProfile,
  listMySessions,
  revokeMySession,
  revokeMyOtherSessions,
  getMyNotificationPrefs,
  updateMyNotificationPrefs,
  listMyApiKeys,
  createMyApiKey,
  revokeMyApiKey,
  getMyTabPrefs,
  updateMyTabPrefs,
  listMetricAlertRules,
  getMetricAlertHistory,
  createMetricAlertRule,
  updateMetricAlertRule,
  deleteMetricAlertRule,
};
