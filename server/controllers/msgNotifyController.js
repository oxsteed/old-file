'use strict';

// Slice H (items 71-80): HTTP handlers for message notification prefs,
// presence, reply-time stats, DND, away settings, and mark-all-read.
// Every handler requires an authenticated user who participates in the
// conversation (direct participant or active business rep/owner).

const pool = require('../db');
const logger = require('../utils/logger');
const socketService = require('../services/socketService');
const svc = require('../services/msgNotifyService');

async function loadParticipantConversation(conversationId, userId) {
  const { rows } = await pool.query(
    `SELECT c.id, c.customer_id, c.helper_id, c.business_id
       FROM conversations c
      WHERE c.id = $1 AND (
        c.customer_id = $2
        OR c.helper_id = $2
        OR (c.business_id IS NOT NULL AND EXISTS(
          SELECT 1 FROM business_members bm
           WHERE bm.business_id = c.business_id AND bm.member_id = $2 AND bm.status = 'active'
        ))
        OR (c.business_id IS NOT NULL AND EXISTS(
          SELECT 1 FROM businesses b
           WHERE b.id = c.business_id AND b.user_id = $2 AND b.is_active = TRUE
        ))
      )`,
    [conversationId, userId]
  );
  return rows[0] || null;
}

function isValidUuid(value) {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

async function getPresence(req, res) {
  try {
    const ids = String(req.query.ids || '')
      .split(',')
      .map((id) => id.trim())
      .filter(isValidUuid)
      .slice(0, 100);
    const presence = await svc.getPresence(pool, ids, (id) => {
      try {
        return socketService.isOnline(id);
      } catch {
        return false;
      }
    });
    res.json({ presence });
  } catch (err) {
    logger.error('msgNotify getPresence error', { error: err.message });
    res.status(500).json({ error: 'Failed to load presence' });
  }
}

async function getConversationPrefs(req, res) {
  try {
    const { conversationId } = req.params;
    if (!isValidUuid(conversationId)) return res.status(400).json({ error: 'Invalid conversation id' });
    if (!(await loadParticipantConversation(conversationId, req.user.id))) {
      return res.status(403).json({ error: 'Access denied' });
    }
    res.json(await svc.getConversationPrefs(pool, req.user.id, conversationId));
  } catch (err) {
    logger.error('msgNotify getConversationPrefs error', { error: err.message });
    res.status(500).json({ error: 'Failed to load notification preferences' });
  }
}

async function updateConversationPrefs(req, res) {
  try {
    const { conversationId } = req.params;
    if (!isValidUuid(conversationId)) return res.status(400).json({ error: 'Invalid conversation id' });
    const { level, email_digest: emailDigestSnake, emailDigest: emailDigestCamel } = req.body || {};
    const emailDigest = emailDigestCamel ?? emailDigestSnake;
    if (level !== undefined && !svc.NOTIFICATION_LEVELS.has(level)) {
      return res.status(400).json({ error: 'Invalid notification level' });
    }
    if (!(await loadParticipantConversation(conversationId, req.user.id))) {
      return res.status(403).json({ error: 'Access denied' });
    }
    // Partial updates merge with the stored row so changing only the level
    // never silently resets the digest toggle (or vice versa).
    const current = await svc.getConversationPrefs(pool, req.user.id, conversationId);
    res.json(await svc.upsertConversationPrefs(pool, req.user.id, conversationId, {
      level: level ?? current.level,
      emailDigest: emailDigest ?? current.email_digest,
    }));
  } catch (err) {
    logger.error('msgNotify updateConversationPrefs error', { error: err.message });
    res.status(500).json({ error: 'Failed to save notification preferences' });
  }
}

async function getReplyStats(req, res) {
  try {
    const { conversationId } = req.params;
    if (!isValidUuid(conversationId)) return res.status(400).json({ error: 'Invalid conversation id' });
    const conversation = await loadParticipantConversation(conversationId, req.user.id);
    if (!conversation) return res.status(403).json({ error: 'Access denied' });
    // Reply time is measured for the helper side of the thread.
    res.json(await svc.getReplyStats(pool, conversationId, conversation.helper_id));
  } catch (err) {
    logger.error('msgNotify getReplyStats error', { error: err.message });
    res.status(500).json({ error: 'Failed to load reply-time stats' });
  }
}

async function markAllRead(req, res) {
  try {
    const result = await svc.markAllConversationsRead(pool, req.user.id);
    for (const conversationId of result.conversationIds) {
      try {
        socketService.broadcastToConversation(conversationId, 'messages:read', {
          conversationId,
          readBy: req.user.id,
          readAt: new Date().toISOString(),
        });
      } catch { /* realtime fan-out is best-effort */ }
    }
    res.json({ marked: result.marked, conversations: result.conversationIds });
  } catch (err) {
    logger.error('msgNotify markAllRead error', { error: err.message });
    res.status(500).json({ error: 'Failed to mark conversations read' });
  }
}

async function getDnd(req, res) {
  try {
    res.json(await svc.getDndSchedule(pool, req.user.id));
  } catch (err) {
    logger.error('msgNotify getDnd error', { error: err.message });
    res.status(500).json({ error: 'Failed to load do-not-disturb schedule' });
  }
}

async function updateDnd(req, res) {
  try {
    const body = req.body || {};
    if (body.start_time !== undefined && svc.parseTimeToMinutes(body.start_time) == null) {
      return res.status(400).json({ error: 'Invalid start time' });
    }
    if (body.end_time !== undefined && svc.parseTimeToMinutes(body.end_time) == null) {
      return res.status(400).json({ error: 'Invalid end time' });
    }
    res.json(await svc.upsertDndSchedule(pool, req.user.id, body));
  } catch (err) {
    logger.error('msgNotify updateDnd error', { error: err.message });
    res.status(500).json({ error: 'Failed to save do-not-disturb schedule' });
  }
}

async function getAway(req, res) {
  try {
    res.json(await svc.getAwaySettings(pool, req.user.id));
  } catch (err) {
    logger.error('msgNotify getAway error', { error: err.message });
    res.status(500).json({ error: 'Failed to load away settings' });
  }
}

async function updateAway(req, res) {
  try {
    const body = req.body || {};
    if (body.message !== undefined && typeof body.message !== 'string') {
      return res.status(400).json({ error: 'Invalid away message' });
    }
    res.json(await svc.upsertAwaySettings(pool, req.user.id, {
      away: body.away,
      message: body.message,
    }));
  } catch (err) {
    logger.error('msgNotify updateAway error', { error: err.message });
    res.status(500).json({ error: 'Failed to save away settings' });
  }
}

module.exports = {
  loadParticipantConversation,
  getPresence,
  getConversationPrefs,
  updateConversationPrefs,
  getReplyStats,
  markAllRead,
  getDnd,
  updateDnd,
  getAway,
  updateAway,
};
