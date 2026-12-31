'use strict';

/**
 * Slice I (message page, items 83-85): server-persisted accessibility and
 * per-conversation translate preferences.
 *
 * GET/PUT /api/messages/display-prefs — per-user display prefs (larger text,
 * high-contrast bubbles, reduced motion). Never localStorage-only.
 * GET/PUT /api/messages/conversations/:conversationId/translate-prefs —
 * per-user, per-conversation auto-translate prefs (target language,
 * translate-all). Participation is checked against both the conversations
 * table and business_conversations before any read or write.
 */

const pool = require('../db');
const logger = require('../utils/logger');
const { conversationParticipantSql } = require('../services/chatThreadAccess');
const { businessMessageScopeSql } = require('../services/businessMemberScope');

const TRANSLATE_LANGUAGES = ['auto', 'en', 'es', 'fr', 'ht', 'ar'];
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const DEFAULT_DISPLAY_PREFS = Object.freeze({
  largerText: false,
  highContrastBubbles: false,
  reducedMotion: false,
});

const DEFAULT_TRANSLATE_PREFS = Object.freeze({
  targetLanguage: 'auto',
  translateAll: false,
  mode: null,
});

function displayPrefsRow(row) {
  if (!row) return { ...DEFAULT_DISPLAY_PREFS };
  return {
    largerText: Boolean(row.larger_text),
    highContrastBubbles: Boolean(row.high_contrast_bubbles),
    reducedMotion: Boolean(row.reduced_motion),
  };
}

function translatePrefsRow(row) {
  if (!row) return { ...DEFAULT_TRANSLATE_PREFS };
  return {
    targetLanguage: TRANSLATE_LANGUAGES.includes(row.target_language)
      ? row.target_language
      : 'auto',
    mode: ['off', 'incoming', 'all'].includes(row.translate_mode) ? row.translate_mode : null,
    translateAll: row.translate_mode == null ? Boolean(row.translate_all) : row.translate_mode === 'all',
  };
}

async function getDisplayPrefs(req, res) {
  try {
    const { rows } = await pool.query(
      `SELECT larger_text, high_contrast_bubbles, reduced_motion
         FROM message_display_prefs WHERE user_id = $1`,
      [req.user.id]
    );
    return res.json({ prefs: displayPrefsRow(rows[0] || null) });
  } catch (err) {
    logger.error('Get message display prefs error', { message: err.message });
    return res.status(500).json({ error: 'Failed to load display preferences' });
  }
}

async function putDisplayPrefs(req, res) {
  try {
    const names = ['largerText', 'highContrastBubbles', 'reducedMotion'];
    if (names.some((name) => req.body?.[name] !== undefined && typeof req.body[name] !== 'boolean')) {
      return res.status(400).json({ error: 'Invalid display preference' });
    }
    const values = names.map(name => req.body?.[name] ?? null);
    const { rows } = await pool.query(
      `INSERT INTO message_display_prefs
         (user_id, larger_text, high_contrast_bubbles, reduced_motion, updated_at)
       VALUES ($1, COALESCE($2::boolean, FALSE), COALESCE($3::boolean, FALSE), COALESCE($4::boolean, FALSE), NOW())
       ON CONFLICT (user_id) DO UPDATE SET
         larger_text = COALESCE($2, message_display_prefs.larger_text),
         high_contrast_bubbles = COALESCE($3, message_display_prefs.high_contrast_bubbles),
         reduced_motion = COALESCE($4, message_display_prefs.reduced_motion),
         updated_at = NOW()
       RETURNING larger_text, high_contrast_bubbles, reduced_motion`,
      [req.user.id, ...values]
    );
    return res.json({ prefs: displayPrefsRow(rows[0] || null) });
  } catch (err) {
    logger.error('Save message display prefs error', { message: err.message });
    return res.status(500).json({ error: 'Failed to save display preferences' });
  }
}

async function isConversationParticipant(userId, conversationId) {
  const { rows } = await pool.query(
    `SELECT 1 FROM conversations c
      WHERE c.id = $1 AND ${conversationParticipantSql('$2', { includeSiteContact: true })}
     UNION
     SELECT 1 FROM business_conversations bc
      WHERE bc.id = $1 AND (
        bc.customer_id = $2
        OR ${businessMessageScopeSql({ businessExpr: 'bc.business_id', helperExpr: 'bc.assigned_to_user_id', userParam: '$2' })}
      )
     LIMIT 1`,
    [conversationId, userId]
  );
  return rows.length > 0;
}

async function getTranslatePrefs(req, res) {
  try {
    const { conversationId } = req.params;
    if (!UUID_PATTERN.test(String(conversationId || ''))) {
      return res.status(400).json({ error: 'Invalid conversation ID' });
    }
    if (!(await isConversationParticipant(req.user.id, conversationId))) {
      return res.status(403).json({ error: 'Access denied' });
    }
    const { rows } = await pool.query(
      `SELECT target_language, translate_all, translate_mode
         FROM conversation_translate_prefs
        WHERE user_id = $1 AND conversation_id = $2`,
      [req.user.id, conversationId]
    );
    return res.json({ prefs: translatePrefsRow(rows[0] || null) });
  } catch (err) {
    logger.error('Get conversation translate prefs error', { message: err.message });
    return res.status(500).json({ error: 'Failed to load translate preferences' });
  }
}

// Undefined/omitted fields are not writes. An old PUT may still edit its
// language, but may not overwrite an explicit mode through translateAll.
function validateTranslatePatch(body, res) {
  const { targetLanguage, translateAll, mode } = body || {};
  if (targetLanguage !== undefined && !TRANSLATE_LANGUAGES.includes(targetLanguage)) {
    res.status(400).json({ error: 'Invalid target language', validLanguages: TRANSLATE_LANGUAGES });
    return null;
  }
  if (mode !== undefined && !['off', 'incoming', 'all'].includes(mode)) {
    res.status(400).json({ error: 'Invalid translation mode' });
    return null;
  }
  if (translateAll !== undefined && typeof translateAll !== 'boolean') {
    res.status(400).json({ error: 'Invalid translateAll' });
    return null;
  }
  return { targetLanguage: targetLanguage ?? null, translateAll: translateAll ?? null, mode: mode ?? null };
}

async function saveTranslatePrefs(client, kind, userId, id, { targetLanguage, translateAll, mode }) {
  // The table/column are code-owned; separate storage prevents an inquiry
  // ID from ever aliasing a regular thread ID. A single atomic upsert avoids
  // lost updates when independent clients change separate settings.
  const [table, idColumn] = kind === 'guest'
    ? ['guest_inquiry_viewer_prefs', 'session_id']
    : ['conversation_translate_prefs', 'conversation_id'];
  const { rows } = await client.query(
    `INSERT INTO ${table}
      (user_id, ${idColumn}, target_language, translate_all, translate_mode, updated_at)
      VALUES ($1, $2, COALESCE($3::text, 'auto'),
        CASE WHEN $5::text IS NOT NULL THEN $5 = 'all' ELSE COALESCE($4::boolean, FALSE) END, $5, NOW())
      ON CONFLICT (user_id, ${idColumn}) DO UPDATE SET
        target_language = COALESCE($3, ${table}.target_language),
        translate_mode = COALESCE($5, ${table}.translate_mode),
        translate_all = CASE
          WHEN COALESCE($5, ${table}.translate_mode) IS NOT NULL
            THEN COALESCE($5, ${table}.translate_mode) = 'all'
          ELSE COALESCE($4, ${table}.translate_all)
        END,
        updated_at = NOW()
      RETURNING target_language, translate_all, translate_mode`,
    [userId, id, targetLanguage, translateAll, mode]
  );
  return rows[0];
}

async function putTranslatePrefs(req, res) {
  try {
    const { conversationId } = req.params;
    if (!UUID_PATTERN.test(String(conversationId || ''))) {
      return res.status(400).json({ error: 'Invalid conversation ID' });
    }
    const patch = validateTranslatePatch(req.body, res);
    if (!patch) return;
    if (!(await isConversationParticipant(req.user.id, conversationId))) {
      return res.status(403).json({ error: 'Access denied' });
    }
    const row = await saveTranslatePrefs(pool, 'conversation', req.user.id, conversationId, patch);
    return res.json({ prefs: translatePrefsRow(row) });
  } catch (err) {
    logger.error('Save conversation translate prefs error', { message: err.message });
    return res.status(500).json({ error: 'Failed to save translate preferences' });
  }
}

module.exports = {
  TRANSLATE_LANGUAGES,
  DEFAULT_DISPLAY_PREFS,
  DEFAULT_TRANSLATE_PREFS,
  getDisplayPrefs,
  putDisplayPrefs,
  getTranslatePrefs,
  validateTranslatePatch,
  saveTranslatePrefs,
  translatePrefsRow,
  putTranslatePrefs,
};
