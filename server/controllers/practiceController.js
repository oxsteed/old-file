'use strict';

const crypto = require('node:crypto');
const pool = require('../db');
const { generateTokens } = require('../middleware/auth');
const { formatAuthUser } = require('./authController');
const { setSessionCookies } = require('../utils/authCookies');
const { issueSessionCsrf } = require('../middleware/csrf');
const { decrypt } = require('../utils/encryption');
const { authUserProjection, userContactRead: contactRead } = require('../security/userContactRead');
const { isPracticeMode, normalizePracticeUrl } = require('../practice/runtime');
const { forgetPracticeWorldPaymentState } = require('../practice/stripeClient');
const { currentPracticeContext, withPracticeWorld, withPracticeSystemContext } = require('../practice/worldContext');
const practiceWorldService = require('../services/practiceWorldService');
const handoffService = require('../services/practiceHandoffService');
const logger = require('../utils/logger');

function noStore(res) {
  res.set('Cache-Control', 'no-store, private');
  res.set('Pragma', 'no-cache');
}

function getPracticeAppUrl(env = process.env) {
  if (!env.PRACTICE_APP_URL) return null;
  return normalizePracticeUrl(env.PRACTICE_APP_URL, 'PRACTICE_APP_URL');
}

function getPracticeStatus(_req, res) {
  noStore(res);
  if (isPracticeMode()) {
    let returnUrl = null;
    try { returnUrl = normalizePracticeUrl(process.env.PRACTICE_PRODUCTION_API_URL, 'PRACTICE_PRODUCTION_API_URL').origin; } catch { /* show no broken link */ }
    return res.json({ enabled: true, practiceMode: true, appUrl: null, returnUrl });
  }
  try {
    const url = getPracticeAppUrl();
    return res.json({ enabled: !!url, practiceMode: false, appUrl: url?.origin || null });
  } catch {
    return res.json({ enabled: false, practiceMode: false, appUrl: null });
  }
}

async function startPractice(req, res) {
  noStore(res);
  if (isPracticeMode()) return res.status(404).json({ error: 'not_found' });
  if (req.isImpersonated) return res.status(403).json({ error: 'practice_not_available_during_impersonation' });
  if (!handoffService.isPracticeHandoffRoleEligible(req.user?.role)) {
    return res.status(403).json({ error: 'practice_not_available_for_this_account' });
  }
  let practiceUrl;
  try { practiceUrl = getPracticeAppUrl(); } catch {
    return res.status(503).json({ error: 'practice_not_configured' });
  }
  if (!practiceUrl || !process.env.PRACTICE_HANDOFF_SECRET) {
    return res.status(503).json({ error: 'practice_not_configured' });
  }
  try {
    const handoff = await handoffService.issueHandoffCode(pool, {
      userId: req.user.id,
      practiceHost: practiceUrl.host,
    });
    if (!handoff) return res.status(403).json({ error: 'practice_not_available_for_this_account' });
    return res.json({
      success: true,
      // Keep the one-use code out of the document request URL and access logs.
      practiceUrl: handoffService.practiceEntryUrl(practiceUrl.toString(), handoff.code),
      expiresAt: handoff.expiresAt.toISOString(),
    });
  } catch (error) {
    logger.error('Practice handoff could not be created', { code: error.code || null });
    return res.status(503).json({ error: 'practice_temporarily_unavailable' });
  }
}

async function redeemProductionHandoff(req, res) {
  noStore(res);
  if (isPracticeMode()) return res.status(404).json({ error: 'not_found' });
  const host = String(req.get('X-Oxsteed-Practice-Host') || '').trim().toLowerCase();
  let expectedHost;
  try { expectedHost = getPracticeAppUrl()?.host.toLowerCase(); } catch { expectedHost = null; }
  const code = String(req.body?.code || '');
  const valid = handoffService.verifyHandoffSignature({
    secret: process.env.PRACTICE_HANDOFF_SECRET,
    code,
    host,
    expectedHost,
    timestamp: req.get('X-Oxsteed-Practice-Timestamp'),
    signature: req.get('X-Oxsteed-Practice-Signature'),
  });
  if (!valid) return res.status(401).json({ error: 'practice_handoff_invalid' });
  try {
    const profile = await handoffService.redeemHandoffCode(pool, { code, practiceHost: host });
    if (!profile) return res.status(410).json({ error: 'practice_handoff_expired_or_used' });
    return res.json({ success: true, profile });
  } catch (error) {
    logger.error('Practice handoff redemption failed', { code: error.code || null });
    return res.status(503).json({ error: 'practice_handoff_unavailable' });
  }
}

async function deletePracticeWorldByLink(req, res) {
  noStore(res);
  if (!isPracticeMode()) return res.status(404).json({ error: 'not_found' });
  const host = String(req.get('X-Oxsteed-Practice-Host') || '').trim().toLowerCase();
  const linkId = String(req.body?.linkId || '').trim().toLowerCase();
  let expectedHost;
  try { expectedHost = getPracticeAppUrl()?.host.toLowerCase(); } catch { expectedHost = null; }
  if (!handoffService.verifyWorldDeletionSignature({
    secret: process.env.PRACTICE_HANDOFF_SECRET,
    linkId,
    host,
    expectedHost,
    timestamp: req.get('X-Oxsteed-Practice-Timestamp'),
    signature: req.get('X-Oxsteed-Practice-Signature'),
  })) return res.status(401).json({ error: 'practice_delete_signature_invalid' });

  try {
    const result = await withPracticeSystemContext(async () => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [linkId]);
        const { rows: active } = await client.query(
          `SELECT practice_world_id FROM practice_worlds WHERE link_id = $1 AND status = 'active'`, [linkId]);
        for (const row of active) await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [row.practice_world_id]);
        const result = await client.query(
          `UPDATE practice_worlds SET status = 'retired', retired_at = COALESCE(retired_at, NOW())
            WHERE link_id = $1 AND status = 'active' RETURNING practice_world_id`, [linkId]);
        await client.query('COMMIT');
        for (const row of result.rows) forgetPracticeWorldPaymentState(row.practice_world_id);
        return result;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally { client.release(); }
    });
    return res.json({ success: true, retired: result.rowCount || 0 });
  } catch (error) {
    logger.error('Practice world deletion request failed', { code: error.code || null });
    return res.status(503).json({ error: 'practice_world_delete_unavailable' });
  }
}

async function issuePracticeSession(res, worldId, userId, persona) {
  return withPracticeWorld(worldId, async () => {
    const { rows } = await pool.query(
      `SELECT ${authUserProjection()} FROM users WHERE id = $1 AND deleted_at IS NULL AND is_active = TRUE LIMIT 1`,
      [userId],
    );
    const user = contactRead.hydrate(rows[0], ['email', 'phone']);
    if (!user) throw new Error('Practice identity is unavailable');
    user.practice_world_id = worldId;
    user.practice_persona = persona;
    const tokens = generateTokens(user);
    const refreshHash = crypto.createHash('sha256').update(tokens.refreshToken).digest('hex');
    const accessHash = crypto.createHash('sha256').update(tokens.accessToken).digest('hex');
    await pool.query(
      `INSERT INTO sessions (
         user_id, refresh_token, access_token_hash, expires_at, remember_me, csrf_sid
       ) VALUES ($1, $2, $3, NOW() + interval '7 days', FALSE, $4)`,
      [user.id, refreshHash, accessHash, tokens.sid],
    );
    setSessionCookies(res, tokens);
    await issueSessionCsrf(res, user.id, tokens.sid);
    return formatAuthUser(user);
  }, persona, { userId });
}

async function enterPractice(req, res) {
  noStore(res);
  if (!isPracticeMode()) return res.status(404).json({ error: 'not_found' });
  const code = String(req.body?.code || '');
  if (!handoffService.CODE_PATTERN.test(code)) {
    return res.status(400).json({ error: 'practice_handoff_invalid' });
  }

  let practiceUrl;
  let productionUrl;
  try {
    practiceUrl = getPracticeAppUrl();
    productionUrl = normalizePracticeUrl(process.env.PRACTICE_PRODUCTION_API_URL, 'PRACTICE_PRODUCTION_API_URL');
  } catch {
    return res.status(503).json({ error: 'practice_handoff_unavailable' });
  }
  if (!practiceUrl || !process.env.PRACTICE_HANDOFF_SECRET) {
    return res.status(503).json({ error: 'practice_handoff_unavailable' });
  }

  const timestamp = String(Date.now());
  const signature = handoffService.createHandoffSignature({
    secret: process.env.PRACTICE_HANDOFF_SECRET,
    code,
    host: practiceUrl.host,
    timestamp,
  });
  const endpoint = new URL('/api/practice/handoff/redeem', productionUrl.origin);
  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Oxsteed-Practice-Host': practiceUrl.host,
        'X-Oxsteed-Practice-Timestamp': timestamp,
        'X-Oxsteed-Practice-Signature': signature,
      },
      body: JSON.stringify({ code }),
      signal: AbortSignal.timeout(5000),
      redirect: 'error',
    });
  } catch (error) {
    logger.warn('Practice handoff backchannel is unavailable', { name: error.name || 'Error' });
    return res.status(503).json({ error: 'practice_handoff_unavailable' });
  }
  if (response.status === 410) return res.status(410).json({ error: 'practice_handoff_expired_or_used' });
  if (!response.ok) return res.status(503).json({ error: 'practice_handoff_unavailable' });

  let payload;
  try { payload = await response.json(); } catch {
    return res.status(503).json({ error: 'practice_handoff_unavailable' });
  }
  if (!payload?.success || !payload.profile?.linkId) {
    return res.status(503).json({ error: 'practice_handoff_unavailable' });
  }

  try {
    const world = await practiceWorldService.createOrResumeWorld(payload.profile);
    const selected = world.personas.find((item) => item.persona === 'customer') || world.personas[0];
    if (!selected) throw new Error('Practice world has no available persona');
    const user = await issuePracticeSession(res, world.worldId, selected.userId, selected.persona);
    return res.json({
      success: true,
      user,
      worldId: world.worldId,
      personas: world.personas.map((item) => ({ persona: item.persona, role: item.role })),
    });
  } catch (error) {
    logger.error('Practice world could not be initialized', { code: error.code || null });
    return res.status(503).json({ error: 'practice_world_unavailable' });
  }
}

async function getPracticeCurrent(req, res) {
  noStore(res);
  if (!isPracticeMode()) return res.status(404).json({ error: 'not_found' });
  const worldId = currentPracticeContext()?.worldId || req.practiceWorldId;
  if (!worldId) return res.status(401).json({ error: 'practice_world_required' });
  try {
    const { rows } = await pool.query(
      `SELECT practice_world_id, status, display_name, language, country, created_at, last_used_at
         FROM practice_worlds
        WHERE practice_world_id = $1 AND status = 'active'
        LIMIT 1`,
      [worldId],
    );
    if (!rows[0]) return res.status(410).json({ error: 'practice_world_retired' });
    const personas = await practiceWorldService.listWorldPersonas(worldId);
    return res.json({
      success: true,
      world: {
        id: rows[0].practice_world_id,
        displayName: practiceWorldService.decryptWorldDisplayName(
          rows[0].display_name,
          rows[0].practice_world_id,
        ),
        language: rows[0].language,
        country: rows[0].country,
        createdAt: rows[0].created_at,
        lastUsedAt: rows[0].last_used_at,
      },
      personas,
    });
  } catch (error) {
    logger.error('Practice world status could not be loaded', { code: error.code || null });
    return res.status(503).json({ error: 'practice_world_unavailable' });
  }
}

async function switchPracticePersona(req, res) {
  noStore(res);
  if (!isPracticeMode()) return res.status(404).json({ error: 'not_found' });
  const worldId = currentPracticeContext()?.worldId || req.practiceWorldId;
  const persona = String(req.body?.persona || '').trim();
  if (!worldId || !practiceWorldService.PRACTICE_PERSONAS.includes(persona)) {
    return res.status(400).json({ error: 'practice_persona_invalid' });
  }
  try {
    const { rows } = await pool.query(
      `SELECT user_id FROM practice_world_personas
        WHERE practice_world_id = $1 AND persona = $2
        LIMIT 1`,
      [worldId, persona],
    );
    if (!rows[0]) return res.status(404).json({ error: 'practice_persona_unavailable' });
    const user = await issuePracticeSession(res, worldId, rows[0].user_id, persona);
    return res.json({ success: true, user, persona });
  } catch (error) {
    logger.error('Practice persona switch failed', { code: error.code || null });
    return res.status(503).json({ error: 'practice_persona_unavailable' });
  }
}

async function resetPractice(req, res) {
  noStore(res);
  if (!isPracticeMode()) return res.status(404).json({ error: 'not_found' });
  const worldId = currentPracticeContext()?.worldId || req.practiceWorldId;
  if (!worldId) return res.status(401).json({ error: 'practice_world_required' });
  try {
    const world = await practiceWorldService.resetPracticeWorld(worldId);
    const selected = world.personas.find((item) => item.persona === 'customer') || world.personas[0];
    if (!selected) throw new Error('Practice world has no available persona');
    const user = await issuePracticeSession(res, world.worldId, selected.userId, selected.persona);
    return res.json({
      success: true,
      user,
      worldId: world.worldId,
      personas: world.personas.map((item) => ({ persona: item.persona, role: item.role })),
    });
  } catch (error) {
    if (error.code === 'PRACTICE_RESET_RATE_LIMIT') {
      return res.status(429).json({ error: 'practice_reset_rate_limited' });
    }
    if (error.code === 'PRACTICE_WORLD_RETIRED') {
      return res.status(410).json({ error: 'practice_world_retired' });
    }
    logger.error('Practice world reset failed', { code: error.code || null });
    return res.status(503).json({ error: 'practice_reset_unavailable' });
  }
}

async function listPracticeInbox(req, res) {
  noStore(res);
  if (!isPracticeMode()) return res.status(404).json({ error: 'not_found' });
  const worldId = currentPracticeContext()?.worldId || req.practiceWorldId;
  if (!worldId) return res.status(401).json({ error: 'practice_world_required' });
  const before = req.query?.before;
  let cursor = null;
  if (before !== undefined) {
    try {
      if (typeof before !== 'string' || before.length > 256) throw new Error('Invalid cursor');
      cursor = JSON.parse(Buffer.from(before, 'base64url').toString('utf8'));
      if (!Array.isArray(cursor) || cursor.length !== 2 || typeof cursor[0] !== 'string'
          || !Number.isFinite(Date.parse(cursor[0])) || typeof cursor[1] !== 'string'
          || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cursor[1])) {
        throw new Error('Invalid cursor');
      }
    } catch {
      return res.status(400).json({ error: 'practice_inbox_cursor_invalid' });
    }
  }
  try {
    const { rows } = await pool.query(
      `SELECT id, channel, to_address, subject, body, context, read_at, created_at, created_at::text AS cursor_created_at
         FROM practice_inbox_messages
        WHERE practice_world_id = $1
          AND ($2::timestamptz IS NULL OR (created_at, id) < ($2::timestamptz, $3::uuid))
        ORDER BY created_at DESC, id DESC
        LIMIT 101`,
      [worldId, cursor?.[0] || null, cursor?.[1] || null],
    );
    const page = rows.slice(0, 100);
    const messages = page.map(({ cursor_created_at, ...row }) => ({
      ...row,
      to_address: decrypt(row.to_address, {
        purpose: 'contact', table: 'practice_inbox_messages', column: 'to_address', rowId: row.id,
      }),
      subject: row.subject == null ? null : decrypt(row.subject, {
        purpose: 'messaging', table: 'practice_inbox_messages', column: 'subject', rowId: row.id,
      }),
      body: decrypt(row.body, {
        purpose: 'messaging', table: 'practice_inbox_messages', column: 'body', rowId: row.id,
      }),
      context: JSON.parse(decrypt(row.context, {
        purpose: 'messaging', table: 'practice_inbox_messages', column: 'context', rowId: row.id,
      })),
    }));
    const last = page[page.length - 1];
    const nextCursor = rows.length > 100 && last
      ? Buffer.from(JSON.stringify([last.cursor_created_at, last.id])).toString('base64url') : null;
    return res.json({ success: true, messages, nextCursor });
  } catch (error) {
    logger.error('Practice inbox could not be loaded', { code: error.code || null });
    return res.status(503).json({ error: 'practice_inbox_unavailable' });
  }
}

async function markPracticeInboxRead(req, res) {
  noStore(res);
  if (!isPracticeMode()) return res.status(404).json({ error: 'not_found' });
  const worldId = currentPracticeContext()?.worldId || req.practiceWorldId;
  if (!worldId) return res.status(401).json({ error: 'practice_world_required' });
  try {
    const { rows } = await pool.query(
      `UPDATE practice_inbox_messages
          SET read_at = COALESCE(read_at, NOW())
        WHERE id = $1 AND practice_world_id = $2
        RETURNING id, read_at`,
      [req.params.id, worldId],
    );
    return rows[0] ? res.json({ success: true, message: rows[0] }) : res.status(404).json({ error: 'practice_message_not_found' });
  } catch (error) {
    logger.error('Practice inbox item could not be updated', { code: error.code || null });
    return res.status(503).json({ error: 'practice_inbox_unavailable' });
  }
}

module.exports = {
  getPracticeStatus,
  startPractice,
  redeemProductionHandoff,
  deletePracticeWorldByLink,
  enterPractice,
  getPracticeCurrent,
  switchPracticePersona,
  resetPractice,
  listPracticeInbox,
  markPracticeInboxRead,
};
