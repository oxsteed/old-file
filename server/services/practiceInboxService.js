'use strict';

const crypto = require('node:crypto');
const pool = require('../db');
const { encrypt } = require('../utils/encryption');
const { userContactRead: contactRead } = require('../security/userContactRead');
const { isPracticeMode } = require('../practice/runtime');
const { currentPracticeContext, withPracticeWorld } = require('../practice/worldContext');

function toPlainText(value) {
  return String(value || '')
    .replace(/<\/(?:p|div|li|h[1-6])\s*>/gi, '\n')
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 20000);
}

async function resolveRecipientWorld({ userId, recipient, channel, context }) {
  if (context?.worldId) {
    if (userId) {
      const { rows } = await pool.query(
        `SELECT id FROM users WHERE id = $1 AND practice_world_id = $2 LIMIT 1`,
        [userId, context.worldId],
      );
      return rows[0] ? { worldId: context.worldId, userId } : null;
    }
    // If the message is intentionally addressed to an arbitrary synthetic
    // recipient in this session, keep it in this world and omit the user
    // binding. Never perform an unscoped lookup or send to a provider.
    if (channel !== 'email') return { worldId: context.worldId, userId: null };
    const match = contactRead.emailLookup(recipient, { legacyLower: true, legacyLowerValue: true });
    const { rows } = await pool.query(
      `SELECT id FROM users WHERE (${match.where}) AND practice_world_id = $${match.params.length + 1} LIMIT 2`,
      [...match.params, context.worldId],
    );
    return { worldId: context.worldId, userId: rows.length === 1 ? rows[0].id : null };
  }
  if (!context?.system) return null;
  // A background job cannot infer a world from a guessed or ambiguous phone
  // number; if it supplies a user ID, never OR it with a different address.
  if (userId) {
    const { rows } = await pool.query(
      `SELECT id, practice_world_id FROM users WHERE id = $1 AND practice_world_id IS NOT NULL LIMIT 2`, [userId],
    );
    return rows.length === 1 ? { worldId: rows[0].practice_world_id, userId: rows[0].id } : null;
  }
  if (channel !== 'email') return null;
  const match = contactRead.emailLookup(recipient, { legacyLower: true, legacyLowerValue: true });
  const { rows } = await pool.query(
    `SELECT id, practice_world_id FROM users WHERE practice_world_id IS NOT NULL AND (${match.where}) LIMIT 2`, match.params,
  );
  return rows.length === 1 ? { worldId: rows[0].practice_world_id, userId: rows[0].id } : null;
}

async function captureOutboundMessage({ channel, to, subject = null, body = '', userId = null, context = {} } = {}) {
  if (!isPracticeMode()) throw new Error('Practice inbox capture cannot run outside the practice deployment');
  if (!['email', 'sms'].includes(channel)) throw new TypeError('Unsupported practice inbox channel');
  const recipient = String(to || '').trim().slice(0, 320);
  if (!recipient) throw new TypeError('Practice inbox recipient is required');
  const current = currentPracticeContext();
  const resolved = await resolveRecipientWorld({ userId, recipient, channel, context: current });
  if (!resolved) return { captured: false, reason: 'world_context_unavailable' };

  const safeContext = context && typeof context === 'object' && !Array.isArray(context) ? context : {};
  const id = crypto.randomUUID();
  const encrypted = (value, purpose, column) => encrypt(value, {
    purpose,
    table: 'practice_inbox_messages',
    column,
    rowId: id,
  });
  let serializedContext;
  try {
    serializedContext = JSON.stringify(safeContext);
  } catch {
    serializedContext = '{}';
  }
  const { rows } = await withPracticeWorld(resolved.worldId, () => pool.query(
    `INSERT INTO practice_inbox_messages (
       id, practice_world_id, recipient_user_id, channel, to_address, subject, body, context
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id, created_at`,
    [
      id, resolved.worldId, resolved.userId, channel,
      encrypted(recipient, 'contact', 'to_address'),
      subject == null ? null : encrypted(String(subject).slice(0, 200), 'messaging', 'subject'),
      encrypted(toPlainText(body), 'messaging', 'body'),
      encrypted(serializedContext || '{}', 'messaging', 'context'),
    ],
  ));
  return { captured: true, id: rows[0]?.id || null, createdAt: rows[0]?.created_at || null };
}

module.exports = { toPlainText, captureOutboundMessage };
