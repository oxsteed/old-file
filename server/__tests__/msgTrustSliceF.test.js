'use strict';

// Slice F (message-page items 51-60): mocked unit tests for the trust,
// safety and moderation controller. The DB pool is the shared jest mock
// from setup.js; handlers are mounted directly with a stubbed user, the
// same pattern as messageEditDelete.test.js.

const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');

const msgTrust = require('../controllers/msgTrustController');
const messageController = require('../controllers/messageController');
const socketService = require('../services/socketService');

socketService.broadcastToConversation = jest.fn();
socketService.broadcastToUser = jest.fn();
socketService.evictConversationMember=jest.fn();

const CUSTOMER = { id: '11111111-1111-4111-8111-111111111111', first_name: 'Customer', last_name: 'One' };
const HELPER = { id: '22222222-2222-4222-8222-222222222222', first_name: 'Helper', last_name: 'Two' };
const CONV = '33333333-3333-4333-8333-333333333333';
const MSG = '44444444-4444-4444-8444-444444444444';

const convRow = (overrides = {}) => ({
  id: CONV,
  customer_id: CUSTOMER.id,
  helper_id: HELPER.id,
  business_id: null,
  job_id: '55555555-5555-4555-8555-555555555555',
  status: 'active',
  ...overrides,
});

function buildApp(user = CUSTOMER) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = user; next(); });
  app.get('/trust/:conversationId', msgTrust.getTrustStatus);
  app.post('/block/:conversationId', msgTrust.blockConversation);
  app.delete('/block/:conversationId', msgTrust.unblockConversation);
  app.post('/report/:conversationId/:messageId', msgTrust.reportMessage);
  app.post('/pause/:conversationId', msgTrust.pauseConversation);
  app.post('/resume/:conversationId', msgTrust.resumeConversation);
  app.post('/leave/:conversationId', msgTrust.leaveConversation);
  app.get('/mute/:conversationId', msgTrust.getMuteWords);
  app.put('/mute/:conversationId', msgTrust.putMuteWords);
  app.post('/transcript/:conversationId', msgTrust.createSupportTranscript);
  app.get('/transcript-resolve/:token', msgTrust.resolveSupportTranscript);
  app.delete('/messages/:conversationId/:messageId', messageController.deleteMessage);
  app.use((error, _req, res, _next) => {
    res.status(error.status || 500).json({ error: error.message, code: error.code });
  });
  return app;
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

// Dispatch mocked query results by SQL shape, so tests do not depend on
// exact call order. Anything unrecognized returns no rows.
function dispatch(handlers) {
  mockQuery.mockImplementation(async (sql) => {
    const text = String(sql);
    for (const [fragment, result] of handlers) {
      if (text.includes(fragment)) return result;
    }
    return { rows: [] };
  });
}

const participantHandlers = (overrides = {}) => [
  ['FROM conversations c', { rows: [convRow(overrides)] }],
];

describe('item 51: block with reason and duration', () => {
  test('rejects an invalid reason and an invalid duration', async () => {
    dispatch(participantHandlers());
    const badReason = await request(buildApp()).post(`/block/${CONV}`).send({ reason: 'nope', duration: 'permanent' });
    expect(badReason.status).toBe(400);
    const badDuration = await request(buildApp()).post(`/block/${CONV}`).send({ reason: 'spam', duration: 'forever' });
    expect(badDuration.status).toBe(400);
  });

  test('job_end without a linked job is rejected', async () => {
    dispatch(participantHandlers({ job_id: null }));
    const res = await request(buildApp()).post(`/block/${CONV}`).send({ reason: 'harassment', duration: 'job_end' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('block_job_end_needs_job');
  });

  test('days_7 block records the reason, duration and expiry', async () => {
    dispatch(participantHandlers());
    const before = Date.now();
    const res = await request(buildApp()).post(`/block/${CONV}`).send({ reason: 'spam', duration: 'days_7' });
    expect(res.status).toBe(201);
    expect(res.body.duration).toBe('days_7');
    const expires = new Date(res.body.expiresAt).getTime();
    expect(expires - before).toBeGreaterThan(6 * 24 * 60 * 60 * 1000);
    expect(expires - before).toBeLessThan(8 * 24 * 60 * 60 * 1000);
    const sqls = mockQuery.mock.calls.map(([sql]) => String(sql));
    expect(sqls.some((s) => s.includes('INSERT INTO user_blocks'))).toBe(true);
    expect(sqls.some((s) => s.includes('INSERT INTO msg_conversation_blocks'))).toBe(true);
  });

  test('permanent block has no expiry; unblock clears both rows', async () => {
    dispatch(participantHandlers());
    const blocked = await request(buildApp()).post(`/block/${CONV}`).send({ reason: 'fraud', duration: 'permanent' });
    expect(blocked.status).toBe(201);
    expect(blocked.body.expiresAt).toBeNull();
    const unblocked = await request(buildApp()).delete(`/block/${CONV}`);
    expect(unblocked.status).toBe(200);
    const sqls = mockQuery.mock.calls.map(([sql]) => String(sql));
    expect(sqls.some((s) => s.includes('DELETE FROM user_blocks'))).toBe(true);
    expect(sqls.some((s) => s.includes('UPDATE msg_conversation_blocks'))).toBe(true);
  });
});

describe('item 52: report one message', () => {
  const reportHandlers = () => [
    ...participantHandlers(),
    ['SELECT id, sender_id FROM messages', { rows: [{ id: MSG, sender_id: HELPER.id }] }],
    ['INSERT INTO msg_message_reports', { rows: [{ id: '66666666-6666-4666-8666-666666666666' }] }],
    ['INSERT INTO content_reports', { rows: [] }],
  ];

  test('files the specific bubble and mirrors it into content_reports', async () => {
    dispatch(reportHandlers());
    const res = await request(buildApp()).post(`/report/${CONV}/${MSG}`).send({ reason: 'scam', description: 'Asked for a gift card' });
    expect(res.status).toBe(201);
    expect(res.body.reportId).toBe('66666666-6666-4666-8666-666666666666');
    const mirror = mockQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO content_reports'));
    expect(mirror).toBeDefined();
    // D-1506: scam maps to fraud in content_reports.
    expect(mirror[1]).toContain('fraud');
    expect(mirror[1]).toContain(MSG);
  });

  test('rejects reporting your own message and an unknown message', async () => {
    dispatch([
      ...participantHandlers(),
      ['SELECT id, sender_id FROM messages', { rows: [{ id: MSG, sender_id: CUSTOMER.id }] }],
    ]);
    const own = await request(buildApp()).post(`/report/${CONV}/${MSG}`).send({ reason: 'spam' });
    expect(own.status).toBe(400);

    dispatch([
      ...participantHandlers(),
      ['SELECT id, sender_id FROM messages', { rows: [] }],
    ]);
    const missing = await request(buildApp()).post(`/report/${CONV}/${MSG}`).send({ reason: 'spam' });
    expect(missing.status).toBe(404);
  });
});

describe('item 59: pause and resume', () => {
  test('pause creates a 24h pause plus a system message; a second pause conflicts', async () => {
    dispatch([
      ...participantHandlers(),
      ['FROM msg_conversation_pauses', { rows: [] }],
      ['INSERT INTO msg_conversation_pauses', { rows: [{ id: 'pause-1' }] }],
      ['INSERT INTO messages', { rows: [] }],
    ]);
    const before = Date.now();
    const res = await request(buildApp()).post(`/pause/${CONV}`);
    expect(res.status).toBe(201);
    const until = new Date(res.body.pausedUntil).getTime();
    expect(until - before).toBeGreaterThan(23 * 60 * 60 * 1000);
    expect(until - before).toBeLessThan(25 * 60 * 60 * 1000);
    const sqls = mockQuery.mock.calls.map(([sql]) => String(sql));
    expect(sqls.some((s) => s.includes("message_type") && s.includes('system'))).toBe(true);

    dispatch([
      ...participantHandlers(),
      ['FROM msg_conversation_pauses', { rows: [{ id: 'pause-1', expires_at: new Date(Date.now() + 3600e3).toISOString() }] }],
    ]);
    const again = await request(buildApp()).post(`/pause/${CONV}`);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('already_paused');
  });

  test('resume clears an active pause; resume with none conflicts', async () => {
    dispatch([
      ...participantHandlers(),
      ['UPDATE msg_conversation_pauses', { rows: [{ id: 'pause-1' }] }],
      ['INSERT INTO messages', { rows: [] }],
    ]);
    const resumed = await request(buildApp()).post(`/resume/${CONV}`);
    expect(resumed.status).toBe(200);
    expect(resumed.body.paused).toBe(false);

    dispatch([
      ...participantHandlers(),
      ['UPDATE msg_conversation_pauses', { rows: [] }],
    ]);
    const none = await request(buildApp()).post(`/resume/${CONV}`);
    expect(none.status).toBe(409);
    expect(none.body.code).toBe('no_active_pause');
  });

  test('rejectPausedConversation middleware refuses sends while paused', async () => {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { req.user = CUSTOMER; next(); });
    app.post('/send/:conversationId', msgTrust.rejectPausedConversation, (_req, res) => res.json({ ok: true }));
    mockQuery.mockImplementation(async (sql) => {
      if (String(sql).includes('FROM msg_conversation_pauses')) {
        return { rows: [{ id: 'pause-1', expires_at: new Date(Date.now() + 3600e3).toISOString() }] };
      }
      return { rows: [] };
    });
    const blocked = await request(app).post(`/send/${CONV}`).send({ content: 'hi' });
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('conversation_paused');

    mockQuery.mockImplementation(async () => ({ rows: [] }));
    const allowed = await request(app).post(`/send/${CONV}`).send({ content: 'hi' });
    expect(allowed.status).toBe(200);
  });
});

describe('item 56: leave a team conversation', () => {
  test('leaving a business conversation records the leave', async () => {
    dispatch([
      ...participantHandlers({ business_id: 7 }),
      ['INSERT INTO msg_conversation_leaves', { rows: [{ id: 'leave-1' }] }],
      ['INSERT INTO messages', { rows: [] }],
    ]);
    const res = await request(buildApp()).post(`/leave/${CONV}`);
    expect(res.status).toBe(200);
    expect(res.body.left).toBe(true);
    expect(socketService.evictConversationMember).toHaveBeenCalledWith(CONV,CUSTOMER.id);
  });

  test('one-to-one conversations cannot be left', async () => {
    dispatch(participantHandlers({ business_id: null }));
    const res = await request(buildApp()).post(`/leave/${CONV}`);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('not_a_team_conversation');
  });

  test('rejectConversationLeaver middleware refuses a leaver', async () => {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { req.user = CUSTOMER; next(); });
    app.get('/read/:conversationId', msgTrust.rejectConversationLeaver, (_req, res) => res.json({ ok: true }));
    mockQuery.mockImplementation(async (sql) => {
      if (String(sql).includes('FROM msg_conversation_leaves')) return { rows: [{ '1': 1 }] };
      return { rows: [] };
    });
    const blocked = await request(app).get(`/read/${CONV}`);
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe('left_conversation');
    mockQuery.mockImplementation(async () => ({ rows: [] }));
    expect((await request(app).get(`/read/${CONV}`)).status).toBe(200);
  });
});

describe('item 55: mute words', () => {
  test('saves and reads back words plus the toggle', async () => {
    dispatch([
      ...participantHandlers(),
      ['INSERT INTO msg_mute_words', { rows: [] }],
    ]);
    const saved = await request(buildApp()).put(`/mute/${CONV}`).send({ words: ['Refund', ' urgent ', 'refund'], enabled: true });
    expect(saved.status).toBe(200);
    expect(saved.body.words).toEqual(['refund', 'urgent']);
    const putCall = mockQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO msg_mute_words'));
    expect(putCall[1][2]).toEqual(['refund', 'urgent']);
    dispatch([
      ...participantHandlers(),
      ['FROM msg_mute_words', { rows: [{ words: ['refund'], enabled: true }] }],
    ]);
    const read = await request(buildApp()).get(`/mute/${CONV}`);
    expect(read.status).toBe(200);
    expect(read.body).toEqual({ words: ['refund'], enabled: true });
  });

  test('rejects more than 50 words', async () => {
    dispatch(participantHandlers());
    const res = await request(buildApp()).put(`/mute/${CONV}`).send({ words: Array.from({ length: 51 }, (_, i) => `w${i}`) });
    expect(res.status).toBe(400);
  });
});

describe('item 54: verified badge source', () => {
  test('trust status reports the counterpart Didit fresh-verified flag', async () => {
    dispatch([
      ...participantHandlers(),
      ['FROM users WHERE id', { rows: [{ didit_status: 'verified', didit_verified_at: new Date().toISOString() }] }],
      ['FROM user_blocks', { rows: [] }],
      ['FROM msg_conversation_pauses', { rows: [] }],
      ['FROM msg_conversation_leaves', { rows: [] }],
      ['FROM msg_mute_words', { rows: [] }],
    ]);
    const verified = await request(buildApp()).get(`/trust/${CONV}`);
    expect(verified.status).toBe(200);
    expect(verified.body.otherVerified).toBe(true);

    dispatch([
      ...participantHandlers(),
      ['FROM users WHERE id', { rows: [{ didit_status: 'skipped', didit_verified_at: null }] }],
      ['FROM user_blocks', { rows: [] }],
      ['FROM msg_conversation_pauses', { rows: [] }],
      ['FROM msg_conversation_leaves', { rows: [] }],
      ['FROM msg_mute_words', { rows: [] }],
    ]);
    const skipped = await request(buildApp()).get(`/trust/${CONV}`);
    expect(skipped.body.otherVerified).toBe(false);
  });

  test('non-participants get 403', async () => {
    dispatch([['FROM conversations c', { rows: [] }]]);
    const res = await request(buildApp()).get(`/trust/${CONV}`);
    expect(res.status).toBe(403);
  });
});

describe('item 60: redacted support transcript', () => {
  test('creates a signed link and the resolver serves redacted text', async () => {
    const transcriptId = '77777777-7777-4777-8777-777777777777';
    const stored = { redacted_text: '', message_count: 0, expires_at: '' };
    dispatch([
      ...participantHandlers(),
      ['FROM messages m', { rows: [
        { content: 'Call me at 555-123-4567 please', created_at: '2026-12-07T10:00:00.000Z', sender_name: 'Customer One' },
        { content: 'My email is a@b.com and I live at 42 Maple Street', created_at: '2026-12-07T10:01:00.000Z', sender_name: 'Helper Two' },
        { content: 'Card 4111 1111 1111 1111 was charged', created_at: '2026-12-07T10:02:00.000Z', sender_name: 'Customer One' },
      ] }],
      ['INSERT INTO msg_support_transcripts', { rows: [{ id: transcriptId }] }],
    ]);
    const created = await request(buildApp()).post(`/transcript/${CONV}`);
    expect(created.status).toBe(201);
    expect(created.body.messageCount).toBe(3);
    const insertCall = mockQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO msg_support_transcripts'));
    stored.redacted_text = insertCall[1][2];
    stored.message_count = insertCall[1][3];
    stored.expires_at = new Date(Date.now() + 3600e3).toISOString();
    expect(stored.redacted_text).not.toMatch(/555-123-4567/);
    expect(stored.redacted_text).not.toMatch(/a@b\.com/);
    expect(stored.redacted_text).not.toMatch(/42 Maple Street/);
    expect(stored.redacted_text).not.toMatch(/4111 1111 1111 1111/);
    expect(stored.redacted_text).toMatch(/\[phone removed\]/);
    expect(stored.redacted_text).toMatch(/\[email removed\]/);
    expect(stored.redacted_text).toMatch(/\[address removed\]/);
    expect(stored.redacted_text).toMatch(/\[payment details removed\]/);

    const token = created.body.url.split('/').pop();
    dispatch([
      ['FROM msg_support_transcripts', { rows: [{ conversation_id: CONV, ...stored }] }],
    ]);
    const resolved = await request(buildApp()).get(`/transcript-resolve/${token}`);
    expect(resolved.status).toBe(200);
    expect(resolved.body.messageCount).toBe(3);
    expect(resolved.body.redactedText).toBe(stored.redacted_text);

    const bad = await request(buildApp()).get('/transcript-resolve/not-a-token');
    expect(bad.status).toBe(401);
  });

  test('token signing round-trips and rejects tampering', () => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const token = msgTrust.signTranscriptToken('77777777-7777-4777-8777-777777777777', exp);
    expect(msgTrust.verifyTranscriptToken(token)).toEqual({
      id: '77777777-7777-4777-8777-777777777777',
      expSeconds: exp,
    });
    const last = token.slice(-1);
    const tampered = `${token.slice(0, -1)}${last === '0' ? '1' : '0'}`;
    expect(msgTrust.verifyTranscriptToken(tampered)).toBeNull();
    expect(msgTrust.verifyTranscriptToken('77777777-7777-4777-8777-777777777777.1.abc')).toBeNull();
  });
});

describe('item 58: message deletion is audited', () => {
  test('delete writes admin_audit_log and msg_moderation_log rows', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: MSG, sender_id: CUSTOMER.id, conversation_id: CONV, deleted_at: null, content: 'secret hello' }] })
      .mockResolvedValueOnce({ rows: [] }) // no conversation block
      .mockResolvedValueOnce({ rows: [{ id: MSG }] }) // soft delete
      .mockResolvedValue({ rows: [] }); // audit inserts
    const res = await request(buildApp()).delete(`/messages/${CONV}/${MSG}`);
    expect(res.status).toBe(200);
    const sqls = mockQuery.mock.calls.map(([sql]) => String(sql));
    expect(sqls.some((s) => s.includes('INSERT INTO admin_audit_log'))).toBe(true);
    expect(sqls.some((s) => s.includes('INSERT INTO msg_moderation_log'))).toBe(true);
    const auditCall = mockQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO admin_audit_log'));
    expect(auditCall[1]).toContain('message_deleted');
    const modCall = mockQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO msg_moderation_log'));
    expect(modCall[1][3]).toContain('secret hello');
  });
});

describe('msgTrustRedact unit checks', () => {
  const { redactTranscriptText } = require('../utils/msgTrustRedact');

  test('strips phones, emails, addresses and card numbers', () => {
    const out = redactTranscriptText('Call 555-123-4567 or mail a@b.com; I live at 12 Oak Avenue; card 4111111111111111.');
    expect(out).not.toMatch(/555-123-4567|a@b\.com|12 Oak Avenue|4111111111111111/);
    expect(out).toMatch(/\[phone removed\]|\[email removed\]|\[address removed\]|\[payment details removed\]/);
  });
});
