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
});

function toBool(value, fallback = false) {
  return typeof value === 'boolean' ? value : fallback;
}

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
    translateAll: Boolean(row.translate_all),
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
    const prefs = {
      largerText: toBool(req.body?.largerText),
      highContrastBubbles: toBool(req.body?.highContrastBubbles),
      reducedMotion: toBool(req.body?.reducedMotion),
    };
    const { rows } = await pool.query(
      `INSERT INTO message_display_prefs
         (user_id, larger_text, high_contrast_bubbles, reduced_motion, updated_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (user_id) DO UPDATE SET
         larger_text = EXCLUDED.larger_text,
         high_contrast_bubbles = EXCLUDED.high_contrast_bubbles,
         reduced_motion = EXCLUDED.reduced_motion,
         updated_at = NOW()
       RETURNING larger_text, high_contrast_bubbles, reduced_motion`,
      [req.user.id, prefs.largerText, prefs.highContrastBubbles, prefs.reducedMotion]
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
      WHERE c.id = $1 AND ${conversationParticipantSql('$2')}
     UNION
     SELECT 1 FROM business_conversations bc
      WHERE bc.id = $1 AND (
        bc.customer_id = $2
        OR bc.created_by_id = $2
        OR EXISTS (
          SELECT 1 FROM business_members bm
           WHERE bm.business_id = bc.business_id
             AND bm.member_id = $2 AND bm.status = 'active'
             AND (bm.access_valid_until IS NULL OR bm.access_valid_until > NOW())
             AND (bm.expires_at IS NULL OR bm.expires_at > NOW())
        )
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
      `SELECT target_language, translate_all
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

async function putTranslatePrefs(req, res) {
  try {
    const { conversationId } = req.params;
    if (!UUID_PATTERN.test(String(conversationId || ''))) {
      return res.status(400).json({ error: 'Invalid conversation ID' });
    }
    const targetLanguage = typeof req.body?.targetLanguage === 'string'
      ? req.body.targetLanguage
      : 'auto';
    if (!TRANSLATE_LANGUAGES.includes(targetLanguage)) {
      return res.status(400).json({
        error: 'Invalid target language',
        validLanguages: TRANSLATE_LANGUAGES,
      });
    }
    if (!(await isConversationParticipant(req.user.id, conversationId))) {
      return res.status(403).json({ error: 'Access denied' });
    }
    const translateAll = toBool(req.body?.translateAll);
    const { rows } = await pool.query(
      `INSERT INTO conversation_translate_prefs
         (user_id, conversation_id, target_language, translate_all, updated_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (user_id, conversation_id) DO UPDATE SET
         target_language = EXCLUDED.target_language,
         translate_all = EXCLUDED.translate_all,
         updated_at = NOW()
       RETURNING target_language, translate_all`,
      [req.user.id, conversationId, targetLanguage, translateAll]
    );
    return res.json({ prefs: translatePrefsRow(rows[0] || null) });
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
  putTranslatePrefs,
};
