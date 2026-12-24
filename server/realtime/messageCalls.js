'use strict';

const { randomUUID } = require('crypto');
const { validateSocketUser } = require('../utils/socketAuthValidator');
const { conversationParticipantSql } = require('../services/chatThreadAccess');

// Direct customer/helper calls only. Never trust a client-supplied recipient,
// display name or room. A muted or paused thread cannot ring the other party.
async function participants(pool, conversationId, callerId) {
  const { rows } = await pool.query(
    `SELECT CASE WHEN c.customer_id = $2 THEN c.helper_id ELSE c.customer_id END AS recipient,
            caller.first_name AS name
       FROM conversations c JOIN users caller ON caller.id = $2
      WHERE c.id = $1 AND c.business_id IS NULL AND c.customer_id <> c.helper_id
        AND c.status = 'active' AND c.archived_at IS NULL
        AND ${conversationParticipantSql('$2', { action: 'reply' })}
        AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id IN (c.customer_id, c.helper_id)
          AND (u.deleted_at IS NOT NULL OR NOT u.is_active OR u.is_restricted
            OR (u.is_suspended AND (u.suspended_until IS NULL OR u.suspended_until > NOW()))))
        AND NOT EXISTS (SELECT 1 FROM user_blocks b
          WHERE (b.blocker_id, b.blocked_id) IN ((c.customer_id,c.helper_id),(c.helper_id,c.customer_id)))
        AND NOT EXISTS (SELECT 1 FROM msg_conversation_pauses p
          WHERE p.conversation_id = c.id AND p.resumed_at IS NULL AND p.expires_at > NOW())
        AND NOT EXISTS (SELECT 1 FROM conversation_mutes m
          WHERE m.conversation_key = c.id::text AND m.user_id <> $2
            AND m.user_id IN (c.customer_id, c.helper_id))`,
    [conversationId, callerId],
  );
  return rows[0];
}

function createMessageCalls(pool) {
  // State lives only for this chat namespace. Only a tab currently displaying
  // Messages can ring, and only that pair of sockets receives SDP.
  const available = new Map();
  const busy = new Map();
  const cooldown = new Set();
  const finish = (call, reason = 'ended') => {
    if (busy.get(call.caller.userId) !== call) return;
    clearTimeout(call.timer);
    for (const peer of [call.caller, call.receiver]) {
      busy.delete(peer.userId);
      peer.emit('call:ended', { id: call.id, reason });
    }
  };
  function expire(call, ms) {
    clearTimeout(call.timer);
    call.timer = setTimeout(() => finish(call, 'unavailable'), ms);
    call.timer.unref();
  }

  return function bind(socket) {
    const user = socket.userId;
    const current = () => {
      const call = busy.get(user);
      return call && [call.caller, call.receiver].includes(socket) ? call : null;
    };
    const leave = () => {
      const tabs = available.get(user);
      tabs?.delete(socket);
      if (!tabs?.size) available.delete(user);
      if (current()) finish(current());
    };
    socket.on('call:ready', (ready) => {
      if (ready !== true) return leave();
      if (!available.has(user)) available.set(user, new Set());
      available.get(user).add(socket);
    });
    socket.on('disconnect', leave);
    socket.on('call:end', (id) => {
      const call = current();
      if (call && call.id === id) finish(call);
    });
    socket.on('call:invite', async (payload, reply) => {
      if (typeof reply !== 'function') return;
      const { conversationId, mode } = payload || {};
      if (!available.get(user)?.has(socket) || busy.has(user) || cooldown.has(user)
          || !['audio', 'video'].includes(mode) || typeof conversationId !== 'string'
          || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(conversationId)) return reply(null);
      cooldown.add(user);
      setTimeout(() => cooldown.delete(user), 10000).unref();
      try {
        if (!await validateSocketUser(socket)) return reply(null);
        const party = await participants(pool, conversationId, user);
        const tabs = party && available.get(party.recipient);
        const receiver = tabs && [...tabs].at(-1);
        if (!receiver || !await validateSocketUser(receiver)
            || !available.get(user)?.has(socket) || !tabs.has(receiver)
            || busy.has(user) || busy.has(receiver.userId)) return reply(null);
        const call = { id: randomUUID(), conversationId, caller: socket, receiver, next: 'accept' };
        busy.set(user, call);
        busy.set(receiver.userId, call);
        expire(call, 30000);
        reply(call.id);
        receiver.emit('call:incoming', { id: call.id, mode, name: party.name, conversationId });
      } catch {
        reply(null);
      }
    });

    socket.on('call:signal', async (payload) => {
      const call = current();
      const { id, type, sdp } = payload || {};
      if (!call || call.id !== id || !['accept', 'offer', 'answer'].includes(type) || type !== call.next) return;
      const fromCaller = type === 'offer';
      if (socket !== (fromCaller ? call.caller : call.receiver)) return;
      if (type !== 'accept' && (typeof sdp !== 'string' || !sdp.startsWith('v=0') || sdp.length > 65536)) return;
      // Reserve this step across asynchronous checks, including duplicate emits.
      call.next = null;
      try {
        const party = await participants(pool, call.conversationId, call.caller.userId);
        if (party?.recipient !== call.receiver.userId || !await validateSocketUser(call.caller)
            || !await validateSocketUser(call.receiver)) return finish(call, 'unavailable');
        if (current() !== call) return;
        call.next = { accept: 'offer', offer: 'answer', answer: 'connected' }[type];
        expire(call, type === 'answer' ? 2 * 60 * 60 * 1000 : 45000);
        const target = fromCaller ? call.receiver : call.caller;
        target.emit('call:signal', { id, type, ...(type !== 'accept' && { sdp }) });
      } catch {
        finish(call, 'unavailable');
      }
    });
  };
}

module.exports = { createMessageCalls };
