'use strict';

// Slice H (items 71-80): DB tests against the real migrated schema in a
// disposable schema (same pattern as broadcastDelivery.db.test.js).
// Covers prefs/DND/away persistence, presence last-seen, mark-all-read,
// reply-time stats, the once-per-period away auto-reply, the outbox gate,
// and the digest-delay enqueue. Run under the msgbuild db-lock after
// applying the slice H migrations.
const crypto = require('crypto');
const schema = `msgh_${crypto.randomBytes(6).toString('hex')}`;
const url = process.env.STATEMENT_TEST_DATABASE_URL;
if (url) {
  const target = new URL(url);
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/credit_statement_test') {
    throw new Error('Disposable database required');
  }
  target.searchParams.set('options', `-c search_path=${schema},public`);
  process.env.DATABASE_URL = target.toString();
}
jest.unmock('pg');
jest.unmock('../db');

const db = require('../db');
const svc = require('../services/msgNotifyService');
const { enqueueMessageNotification } = require('../services/messageNotificationService');

const TABLES = ['users', 'conversations', 'messages', 'message_notification_outbox',
  'msg_notify_conversation_prefs', 'msg_notify_dnd_schedule', 'msg_notify_away_settings',
  'msg_notify_away_reply_log', 'msg_notify_presence_last_seen'];

const customerId = crypto.randomUUID();
const helperId = crypto.randomUUID();
const helperId2 = crypto.randomUUID();
const helperId3 = crypto.randomUUID();
const strangerId = crypto.randomUUID();
const conversationId = crypto.randomUUID();
const otherConversationId = crypto.randomUUID();

const user = (id, firstName) => db.query(
  `INSERT INTO users(id, email, password_hash, first_name, last_name, role, preferred_language)
   VALUES($1, $2, 'x', $3, 'U', 'customer', 'en')`,
  [id, `${id}@example.test`, firstName]
);
const conversation = (id, helper = helperId) => db.query(
  'INSERT INTO conversations(id, customer_id, helper_id) VALUES($1, $2, $3)',
  [id, customerId, helper]
);
const message = (id, convId, senderId, content, createdAt, isRead = false) => db.query(
  `INSERT INTO messages(id, conversation_id, sender_id, content, is_read, created_at)
   VALUES($1, $2, $3, $4, $5, $6)`,
  [id, convId, senderId, content, isRead, createdAt]
);

(url ? describe : describe.skip)('msg slice H notify (DB)', () => {
  beforeAll(async () => {
    await db.query(`CREATE SCHEMA ${schema}`);
    for (const t of TABLES) await db.query(`CREATE TABLE ${schema}.${t} (LIKE public.${t} INCLUDING ALL)`);
    await user(customerId, 'Cleo');
    await user(helperId, 'Maria');
    await user(helperId2, 'Nadia');
    await user(helperId3, 'Omar');
    await user(strangerId, 'Sam');
    await conversation(conversationId, helperId);
    await conversation(otherConversationId, helperId2);
  });
  afterAll(async () => { await db.query(`DROP SCHEMA ${schema} CASCADE`); await db.end(); });

  test('prefs round-trip and level check constraint', async () => {
    const saved = await svc.upsertConversationPrefs(db, customerId, conversationId, { level: 'mentions', emailDigest: true });
    expect(saved).toMatchObject({ level: 'mentions', email_digest: true });
    expect(await svc.getConversationPrefs(db, customerId, conversationId))
      .toMatchObject({ level: 'mentions', email_digest: true });
    expect(await svc.getConversationPrefs(db, strangerId, conversationId))
      .toMatchObject({ level: 'all', email_digest: false });
    await expect(db.query(
      `INSERT INTO msg_notify_conversation_prefs (user_id, conversation_id, level)
       VALUES ($1, $2, 'sometimes')`, [strangerId, conversationId]
    )).rejects.toThrow();
    expect(await svc.getDigestDelayMinutes(db, customerId, conversationId)).toBe(60);
    expect(await svc.getDigestDelayMinutes(db, strangerId, conversationId)).toBe(0);
  });

  test('DND schedule round-trip', async () => {
    const saved = await svc.upsertDndSchedule(db, helperId, {
      enabled: true, start_time: '22:00', end_time: '08:00',
      timezone: 'America/New_York', auto_reply_enabled: true, auto_reply_text: 'Away tonight',
    });
    expect(saved).toMatchObject({ enabled: true, start_time: '22:00', auto_reply_enabled: true });
    expect(await svc.getDndSchedule(db, helperId)).toMatchObject({ timezone: 'America/New_York' });
    expect(await svc.getDndSchedule(db, strangerId)).toMatchObject({ enabled: false, start_time: '22:00' });
  });

  test('away toggle starts a period and clears the reply log', async () => {
    await db.query(
      `INSERT INTO msg_notify_away_reply_log (conversation_id, sender_user_id, recipient_user_id, period_key)
       VALUES ($1, $2, $3, 'away:old')`,
      [conversationId, helperId, customerId]
    );
    const turnedOn = await svc.upsertAwaySettings(db, helperId, { away: true, message: 'Away today' });
    expect(turnedOn.away).toBe(true);
    expect(turnedOn.away_since).toBeTruthy();
    const { rows } = await db.query(
      'SELECT COUNT(*)::int AS n FROM msg_notify_away_reply_log WHERE sender_user_id = $1', [helperId]
    );
    expect(rows[0].n).toBe(0);
    const turnedOff = await svc.upsertAwaySettings(db, helperId, { away: false, message: '' });
    expect(turnedOff.away).toBe(false);
    expect(turnedOff.away_since).toBe(null);
  });

  test('presence last-seen round-trip', async () => {
    await svc.recordLastSeen(db, helperId);
    const presence = await svc.getPresence(db, [helperId, customerId], (id) => id === helperId);
    expect(presence[helperId].online).toBe(true);
    expect(presence[helperId].lastSeenAt).toBeTruthy();
    expect(presence[customerId]).toMatchObject({ online: false, lastSeenAt: null });
  });

  test('mark-all-read marks only own inbound unread messages', async () => {
    const m1 = crypto.randomUUID();
    const m2 = crypto.randomUUID();
    const m3 = crypto.randomUUID();
    await message(m1, conversationId, helperId, 'hello', '2026-12-07T10:00:00Z', false);
    await message(m2, conversationId, customerId, 'my own', '2026-12-07T10:01:00Z', false);
    await message(m3, otherConversationId, helperId, 'other thread', '2026-12-07T10:02:00Z', false);
    const result = await svc.markAllConversationsRead(db, customerId);
    expect(result.marked).toBe(2);
    expect(result.conversationIds.sort()).toEqual([conversationId, otherConversationId].sort());
    const { rows } = await db.query(
      'SELECT id, is_read FROM messages WHERE id = ANY($1::uuid[]) ORDER BY created_at',
      [[m1, m2, m3]]
    );
    expect(rows.map((r) => r.is_read)).toEqual([true, false, true]);
  });

  test('reply stats median from real timestamps', async () => {
    const conv = crypto.randomUUID();
    await conversation(conv, helperId3);
    await message(crypto.randomUUID(), conv, customerId, 'q1', '2026-12-07T10:00:00Z');
    await message(crypto.randomUUID(), conv, helperId3, 'a1', '2026-12-07T10:30:00Z');
    await message(crypto.randomUUID(), conv, customerId, 'q2', '2026-12-07T11:00:00Z');
    await message(crypto.randomUUID(), conv, helperId3, 'a2', '2026-12-07T12:00:00Z');
    const stats = await svc.getReplyStats(db, conv, helperId3);
    expect(stats).toEqual({ medianMinutes: 45, samples: 2 });
  });

  test('away auto-reply fires once per period end to end', async () => {
    await svc.upsertAwaySettings(db, helperId, { away: true, message: 'Away today, back tomorrow' });
    const first = await svc.maybeSendAwayAutoReply({
      conversationId, senderId: customerId, customerId, helperId,
    });
    expect(first).not.toBe(null);
    expect(first.message.content).toBe('Away today, back tomorrow');
    expect(String(first.message.sender_id)).toBe(helperId);
    const second = await svc.maybeSendAwayAutoReply({
      conversationId, senderId: customerId, customerId, helperId,
    });
    expect(second).toBe(null);
    const { rows } = await db.query(
      `SELECT COUNT(*)::int AS n FROM messages
        WHERE conversation_id = $1 AND sender_id = $2 AND content = 'Away today, back tomorrow'`,
      [conversationId, helperId]
    );
    expect(rows[0].n).toBe(1);
    await svc.upsertAwaySettings(db, helperId, { away: false, message: '' });
  });

  test('outbox gate honors level none, digest-read, and DND', async () => {
    const msgId = crypto.randomUUID();
    await message(msgId, conversationId, helperId, 'Hi @Cleo, update?', '2026-12-07T10:00:00Z', false);
    // Level none suppresses.
    await svc.upsertConversationPrefs(db, customerId, conversationId, { level: 'none', emailDigest: false });
    let gate = await svc.applyOutboxGate({
      row: { recipient_id: customerId, conversation_id: conversationId, message_id: msgId },
      payload: { conversationId, messageId: msgId, body: 'Hi @Cleo, update?' },
    });
    expect(gate.action).toBe('suppress');

    // Digest on + still unread sends; read within the hour suppresses.
    await svc.upsertConversationPrefs(db, customerId, conversationId, { level: 'all', emailDigest: true });
    gate = await svc.applyOutboxGate({
      row: { recipient_id: customerId, conversation_id: conversationId, message_id: msgId },
      payload: { conversationId, messageId: msgId, body: 'Hi', digestDelayed: true },
    });
    expect(gate.action).toBe('send');
    await db.query('UPDATE messages SET is_read = TRUE WHERE id = $1', [msgId]);
    gate = await svc.applyOutboxGate({
      row: { recipient_id: customerId, conversation_id: conversationId, message_id: msgId },
      payload: { conversationId, messageId: msgId, body: 'Hi', digestDelayed: true },
    });
    expect(gate).toMatchObject({ action: 'suppress', reason: 'read_before_digest' });

    // DND active defers (helper has a 22:00-08:00 New York window from the
    // earlier test; 04:30 UTC is 23:30 NY).
    await svc.upsertConversationPrefs(db, helperId, conversationId, { level: 'all', emailDigest: false });
    gate = await svc.applyOutboxGate({
      row: { recipient_id: helperId, conversation_id: conversationId, message_id: msgId },
      payload: { conversationId, messageId: msgId, body: 'Hi' },
      now: new Date('2026-12-08T04:30:00Z'),
    });
    expect(gate.action).toBe('defer');
    expect(gate.deferUntil.getTime()).toBeGreaterThan(new Date('2026-12-08T04:30:00Z').getTime());
  });

  test('digest enqueue holds the outbox row about 1 hour', async () => {
    await svc.upsertConversationPrefs(db, customerId, conversationId, { level: 'all', emailDigest: true });
    const msgId = crypto.randomUUID();
    await message(msgId, conversationId, helperId, 'digest me', '2026-12-07T10:00:00Z', false);
    const before = Date.now();
    await enqueueMessageNotification({
      dbClient: db, messageId: msgId, conversationId, recipientId: customerId,
      senderName: 'Maria', body: 'digest me',
    });
    const { rows } = await db.query(
      `SELECT payload, next_attempt_at FROM message_notification_outbox
        WHERE message_id = $1 AND recipient_id = $2`,
      [msgId, customerId]
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].payload.digestDelayed).toBe(true);
    const delayMs = new Date(rows[0].next_attempt_at).getTime() - before;
    expect(delayMs).toBeGreaterThan(55 * 60 * 1000);
    expect(delayMs).toBeLessThan(65 * 60 * 1000);
  });
});
