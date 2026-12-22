'use strict';

// Message-page list triage (slice A, items 3, 4, 9): per-user conversation
// pins and mutes, plus a dedicated mark-read endpoint for bulk triage.
// Pins and mutes are keyed by TEXT conversation_key so guest inquiry rows
// ("guest-<uuid>") work exactly like real conversations (UUID keys).
// Access is validated per request; nothing here moves money.

const pool = require('../db');
const logger = require('../utils/logger');
const socketService = require('../services/socketService');
const { verifyConversationAccess } = require('../utils/conversationAccess');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Normalize a :conversationId param into a list key.
 * Returns { key, conversationId } for real conversations,
 * { key, guestId } for guest inquiry rows, or null when malformed.
 */
function parseConversationKey(raw) {
  const key = String(raw || '').trim().toLowerCase();
  if (!key) return null;
  if (key.startsWith('guest-')) {
    const guestId = key.slice(6);
    return UUID_RE.test(guestId) ? { key: `guest-${guestId}`, guestId } : null;
  }
  return UUID_RE.test(key) ? { key, conversationId: key } : null;
}

/**
 * Guest access mirrors assertGuestInquiryAccess in messageController:
 * the inquiry's helper, or an active member of its business.
 */
async function assertGuestInquiryAccess(userId, guestId) {
  const { rows: [row] } = await pool.query(
    `SELECT g.id, g.helper_id, g.business_id
       FROM guest_profile_chat_inbound g
      WHERE g.id = $1`,
    [guestId]
  );
  if (!row) {
    const err = new Error('Not found');
    err.status = 404;
    throw err;
  }
  let allowed = String(row.helper_id) === String(userId);
  if (!allowed && row.business_id != null) {
    const rep = await pool.query(
      `SELECT 1 FROM business_members bm
        WHERE bm.business_id = $1 AND bm.member_id = $2 AND bm.status = 'active'`,
      [row.business_id, userId]
    );
    allowed = rep.rows.length > 0;
  }
  if (!allowed) {
    const err = new Error('Access denied');
    err.status = 403;
    throw err;
  }
}

async function assertListAccess(userId, parsed) {
  if (parsed.guestId) {
    await assertGuestInquiryAccess(userId, parsed.guestId);
    return;
  }
  await verifyConversationAccess(parsed.conversationId, userId);
}

function sendError(res, err, fallback) {
  if (err && Number.isInteger(err.status)) {
    return res.status(err.status).json({ error: err.message || 'Access denied' });
  }
  logger.error(fallback, { err: err && err.message });
  return res.status(500).json({ error: fallback });
}

async function setListFlag(req, res, { table, flag, on }) {
  try {
    const userId = req.user.id;
    const parsed = parseConversationKey(req.params.conversationId);
    if (!parsed) return res.status(400).json({ error: 'Invalid conversation ID' });
    await assertListAccess(userId, parsed);
    if (on) {
      await pool.query(
        `INSERT INTO ${table} (user_id, conversation_key)
         VALUES ($1, $2)
         ON CONFLICT (user_id, conversation_key) DO NOTHING`,
        [userId, parsed.key]
      );
    } else {
      await pool.query(
        `DELETE FROM ${table} WHERE user_id = $1 AND conversation_key = $2`,
        [userId, parsed.key]
      );
    }
    // D-2464: triage state is per user, so every other session of the
    // same user reconciles from this event instead of toggling from a
    // stale row and naming the wrong direction in its toast.
    try {
      socketService.broadcastToUser(userId, 'conversation:list_flag_updated', {
        conversationId: parsed.key, flag, value: on,
      });
    } catch (socketError) {
      logger.warn('Failed to broadcast conversation list flag', {
        conversationId: parsed.key, flag, error: socketError.message,
      });
    }
    return res.json({ [flag]: on, conversationId: parsed.key });
  } catch (err) {
    return sendError(res, err, `Failed to update conversation ${flag}`);
  }
}

// POST /api/messages/conversations/:conversationId/pin
const pinConversation = (req, res) => setListFlag(req, res, {
  table: 'conversation_pins', flag: 'pinned', on: true,
});

// DELETE /api/messages/conversations/:conversationId/pin
const unpinConversation = (req, res) => setListFlag(req, res, {
  table: 'conversation_pins', flag: 'pinned', on: false,
});

// POST /api/messages/conversations/:conversationId/mute
const muteConversation = (req, res) => setListFlag(req, res, {
  table: 'conversation_mutes', flag: 'muted', on: true,
});

// DELETE /api/messages/conversations/:conversationId/mute
const unmuteConversation = (req, res) => setListFlag(req, res, {
  table: 'conversation_mutes', flag: 'muted', on: false,
});

// POST /api/messages/conversations/:conversationId/star-conversation
// Per-user conversation star (row overflow in the v2 shell). Distinct
// from message stars: this marks the whole thread for the viewer.
const starConversation = (req, res) => setListFlag(req, res, {
  table: 'conversation_stars', flag: 'starred', on: true,
});

// DELETE /api/messages/conversations/:conversationId/star-conversation
const unstarConversation = (req, res) => setListFlag(req, res, {
  table: 'conversation_stars', flag: 'starred', on: false,
});

// POST /api/messages/conversations/:conversationId/read (D-1463)
// Same UPDATE + messages:read broadcast as GET ...?mark_read=true, without
// returning the message list, so bulk mark-read does not pay for a thread
// fetch. Guest rows advance the guest read cursor instead.
const markConversationRead = async (req, res) => {
  try {
    const userId = req.user.id;
    const parsed = parseConversationKey(req.params.conversationId);
    if (!parsed) return res.status(400).json({ error: 'Invalid conversation ID' });
    await assertListAccess(userId, parsed);

    if (parsed.guestId) {
      await pool.query(
        `INSERT INTO guest_profile_chat_read_cursors
           (session_id, reader_id, last_read_message_id, last_read_at)
         SELECT g.id, $2,
                COALESCE((
                  SELECT MAX(gm.id)
                    FROM guest_profile_chat_messages gm
                   WHERE gm.session_id = g.id AND gm.sender_type = 'guest'
                ), 0),
                NOW()
           FROM guest_profile_chat_inbound g
          WHERE g.id = $1
         ON CONFLICT (session_id, reader_id) DO UPDATE
           SET last_read_message_id = GREATEST(
                 guest_profile_chat_read_cursors.last_read_message_id,
                 EXCLUDED.last_read_message_id
               ),
               last_read_at = EXCLUDED.last_read_at`,
        [parsed.guestId, userId]
      );
      try {
        socketService.broadcastToUser(userId, 'messages:read', {
          conversationId: parsed.key,
          readBy: userId,
          readAt: new Date().toISOString(),
        });
      } catch (socketError) {
        logger.warn('Failed to broadcast guest inquiry read state', {
          inquiryId: parsed.guestId,
          error: socketError.message,
        });
      }
      return res.json({ markedRead: true, conversationId: parsed.key });
    }

    const readResult = await pool.query(
      `UPDATE messages
          SET is_read = TRUE, read_at = NOW()
        WHERE conversation_id = $1 AND sender_id != $2 AND is_read = FALSE
        RETURNING id`,
      [parsed.conversationId, userId]
    );
    if (readResult.rows.length > 0) {
      socketService.broadcastToConversation(parsed.conversationId, 'messages:read', {
        conversationId: parsed.conversationId,
        readBy: userId,
        readAt: new Date().toISOString(),
      });
    }
    return res.json({ markedRead: readResult.rows.length, conversationId: parsed.key });
  } catch (err) {
    return sendError(res, err, 'Failed to mark conversation read');
  }
};

module.exports = {
  parseConversationKey,
  pinConversation,
  unpinConversation,
  muteConversation,
  unmuteConversation,
  starConversation,
  unstarConversation,
  markConversationRead,
};
