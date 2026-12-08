'use strict';

// Slice H (items 71-80): mocked unit tests for the msgNotify service,
// controller validation, outbox deep link, and digest-delay enqueue.

const { mockQuery, resetMocks } = require('./setup');
const svc = require('../services/msgNotifyService');
const ctrl = require('../controllers/msgNotifyController');
const outboxJob = require('../jobs/messageNotificationOutbox');
const { enqueueMessageNotification } = require('../services/messageNotificationService');

function mockRes() {
  const res = {};
  res.json = jest.fn(() => res);
  res.status = jest.fn(() => res);
  return res;
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

describe('DND window math', () => {
  const TZ = 'America/New_York';
  test('overnight window 22:00-08:00', () => {
    const schedule = { enabled: true, start_time: '22:00', end_time: '08:00', timezone: TZ };
    expect(svc.isDndActiveNow(schedule, new Date('2026-12-08T04:30:00Z'))).toBe(true); // 23:30 NY
    expect(svc.isDndActiveNow(schedule, new Date('2026-12-07T17:00:00Z'))).toBe(false); // 12:00 NY
    expect(svc.isDndActiveNow(schedule, new Date('2026-12-07T12:30:00Z'))).toBe(true); // 07:30 NY
    expect(svc.isDndActiveNow({ ...schedule, enabled: false }, new Date('2026-12-08T04:30:00Z'))).toBe(false);
  });

  test('daytime window 09:00-17:00', () => {
    const schedule = { enabled: true, start_time: '09:00', end_time: '17:00', timezone: TZ };
    expect(svc.isDndActiveNow(schedule, new Date('2026-12-07T15:00:00Z'))).toBe(true);
    expect(svc.isDndActiveNow(schedule, new Date('2026-12-07T23:00:00Z'))).toBe(false);
  });

  test('dndEndsInMinutes measures to the end of the active window', () => {
    const schedule = { enabled: true, start_time: '22:00', end_time: '08:00', timezone: TZ };
    // 23:30 NY -> 08:00 NY is 8.5 hours = 510 minutes.
    expect(svc.dndEndsInMinutes(schedule, new Date('2026-12-08T04:30:00Z'))).toBe(510);
    expect(svc.dndEndsInMinutes(schedule, new Date('2026-12-07T17:00:00Z'))).toBe(null);
  });

  test('normalizeDndInput falls back on bad time and bad timezone', () => {
    const normalized = svc.normalizeDndInput({ enabled: true, start_time: '9pm', end_time: '08:00', timezone: 'Mars/Olympus' });
    expect(normalized.start_time).toBe('22:00');
    expect(normalized.timezone).toBe('America/New_York');
  });
});

describe('reply-time stats', () => {
  test('median first-reply latency over a thread', () => {
    const messages = [
      { sender_id: 'customer-1', created_at: '2026-12-07T10:00:00Z' },
      { sender_id: 'customer-1', created_at: '2026-12-07T10:05:00Z' },
      { sender_id: 'provider-1', created_at: '2026-12-07T10:30:00Z' },
      { sender_id: 'customer-1', created_at: '2026-12-07T11:00:00Z' },
      { sender_id: 'provider-1', created_at: '2026-12-07T12:00:00Z' },
    ];
    expect(svc.computeReplyLatencies(messages, 'provider-1')).toEqual([30, 60]);
    expect(svc.medianMinutes([30, 60])).toBe(45);
    expect(svc.medianMinutes([])).toBe(null);
  });
});

describe('outbox delivery gate', () => {
  const base = { now: new Date('2026-12-07T17:00:00Z'), body: 'hello', recipientFirstName: 'Maria' };
  test('level all sends', () => {
    expect(svc.decideOutboxDelivery({ ...base, level: 'all' }).action).toBe('send');
  });
  test('level none suppresses', () => {
    expect(svc.decideOutboxDelivery({ ...base, level: 'none' })).toMatchObject({ action: 'suppress', reason: 'level_none' });
  });
  test('level mentions sends only on @name or @all', () => {
    expect(svc.decideOutboxDelivery({ ...base, level: 'mentions', body: 'Hi @Maria, confirm?' }).action).toBe('send');
    expect(svc.decideOutboxDelivery({ ...base, level: 'mentions', body: 'Hi @all, update' }).action).toBe('send');
    expect(svc.decideOutboxDelivery({ ...base, level: 'mentions' })).toMatchObject({ action: 'suppress', reason: 'level_mentions_no_mention' });
  });
  test('digest-delayed message read within the hour is suppressed', () => {
    expect(svc.decideOutboxDelivery({ ...base, digestDelayed: true, messageRead: true }))
      .toMatchObject({ action: 'suppress', reason: 'read_before_digest' });
    expect(svc.decideOutboxDelivery({ ...base, digestDelayed: true, messageRead: false }).action).toBe('send');
  });
  test('active DND defers to the end of the window', () => {
    const dnd = { enabled: true, start_time: '22:00', end_time: '08:00', timezone: 'America/New_York' };
    const decision = svc.decideOutboxDelivery({
      ...base, now: new Date('2026-12-08T04:30:00Z'), dndSchedule: dnd,
    });
    expect(decision.action).toBe('defer');
    expect(decision.deferUntil.getTime()).toBeGreaterThan(new Date('2026-12-08T04:30:00Z').getTime());
  });
});

describe('outbox deep link (item 78)', () => {
  test('normalizePayload builds #msg-<id> action URL and keeps digest flag', () => {
    const payload = outboxJob.normalizePayload({
      conversationId: 'conv-1', messageId: 'msg-2', senderName: 'Maria',
      body: 'Hi', actionUrl: '/messages/conv-1', digestDelayed: true,
    });
    expect(payload.actionUrl).toBe('/messages/conv-1#msg-msg-2');
    expect(payload.deepLink).toBe('/messages/conv-1#msg-msg-2');
    expect(payload.digestDelayed).toBe(true);
  });
  test('normalizePayload keeps a plain action URL when no message id', () => {
    const payload = outboxJob.normalizePayload({ conversationId: 'conv-1', body: 'Hi' });
    expect(payload.actionUrl).toBe(null);
  });
});

describe('controller validation', () => {
  test('updateConversationPrefs rejects an unknown level with 400', async () => {
    const res = mockRes();
    await ctrl.updateConversationPrefs(
      { user: { id: 'user-1' }, params: { conversationId: '11111111-1111-4111-8111-111111111111' }, body: { level: 'sometimes' } },
      res
    );
    expect(res.status).toHaveBeenCalledWith(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('updateDnd rejects an invalid start time with 400', async () => {
    const res = mockRes();
    await ctrl.updateDnd({ user: { id: 'user-1' }, body: { start_time: '9pm' } }, res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  test('getConversationPrefs returns the stored row', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 'c1', customer_id: 'user-1', helper_id: 'user-2', business_id: null }] })
      .mockResolvedValueOnce({ rows: [{ level: 'mentions', email_digest: true }] });
    const res = mockRes();
    await ctrl.getConversationPrefs(
      { user: { id: 'user-1' }, params: { conversationId: '11111111-1111-4111-8111-111111111111' } },
      res
    );
    expect(res.json).toHaveBeenCalledWith({ level: 'mentions', email_digest: true });
  });

  test('getConversationPrefs 403s a non-participant', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const res = mockRes();
    await ctrl.getConversationPrefs(
      { user: { id: 'user-9' }, params: { conversationId: '11111111-1111-4111-8111-111111111111' } },
      res
    );
    expect(res.status).toHaveBeenCalledWith(403);
  });
});

describe('digest-delay enqueue (item 74)', () => {
  test('digest-on recipient gets a 1-hour hold and digestDelayed payload', async () => {
    const fakeDb = { query: jest.fn().mockResolvedValue({ rows: [{ level: 'all', email_digest: true }] }) };
    await enqueueMessageNotification({
      dbClient: fakeDb,
      messageId: 'm1',
      conversationId: 'c1',
      recipientId: 'user-2',
      senderName: 'Maria',
      body: 'Hello',
    });
    const insert = fakeDb.query.mock.calls.find((c) => /INSERT INTO message_notification_outbox/i.test(c[0]));
    expect(insert).toBeDefined();
    expect(insert[1][4]).toBe(60);
    expect(JSON.parse(insert[1][3]).digestDelayed).toBe(true);
  });

  test('digest-off recipient is enqueued for immediate delivery', async () => {
    const fakeDb = { query: jest.fn().mockResolvedValue({ rows: [{ level: 'all', email_digest: false }] }) };
    await enqueueMessageNotification({
      dbClient: fakeDb,
      messageId: 'm1',
      conversationId: 'c1',
      recipientId: 'user-2',
      senderName: 'Maria',
      body: 'Hello',
    });
    const insert = fakeDb.query.mock.calls.find((c) => /INSERT INTO message_notification_outbox/i.test(c[0]));
    expect(insert[1][4]).toBe(0);
    expect(JSON.parse(insert[1][3]).digestDelayed).toBe(false);
  });
});

describe('away auto-reply (item 77)', () => {
  const convId = '11111111-1111-4111-8111-111111111111';
  const customer = '22222222-2222-4222-8222-222222222222';
  const helper = '33333333-3333-4333-8333-333333333333';

  test('sends once per away period, then dedupes on the log conflict', async () => {
    // getAwaySettings -> away on; getDndSchedule -> off.
    mockQuery
      .mockResolvedValueOnce({ rows: [{ away: true, message: 'Away today', away_since: '2026-12-07T00:00:00.000Z' }] })
      .mockResolvedValueOnce({ rows: [] })
      // log insert returns a row, message insert, log update, conv update
      .mockResolvedValueOnce({ rows: [{ id: 1 }] })
      .mockResolvedValueOnce({ rows: [{ id: 'msg-1', content: 'Away today' }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });
    const first = await svc.maybeSendAwayAutoReply({
      conversationId: convId, senderId: customer, customerId: customer, helperId: helper,
    });
    expect(first).toMatchObject({ message: { content: 'Away today' } });
    const logInsert = mockQuery.mock.calls.find((c) => /INSERT INTO msg_notify_away_reply_log/i.test(c[0]));
    expect(logInsert[1][3]).toBe('away:2026-12-07T00:00:00.000Z');

    // Second send in the same period: the log insert conflicts (no row).
    resetMocks();
    mockQuery
      .mockResolvedValueOnce({ rows: [{ away: true, message: 'Away today', away_since: '2026-12-07T00:00:00.000Z' }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });
    const second = await svc.maybeSendAwayAutoReply({
      conversationId: convId, senderId: customer, customerId: customer, helperId: helper,
    });
    expect(second).toBe(null);
    expect(mockQuery.mock.calls.filter((c) => /INSERT INTO messages/i.test(c[0]))).toHaveLength(0);
  });

  test('no reply when the counterpart is neither away nor in DND', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ away: false, message: '', away_since: null }] })
      .mockResolvedValueOnce({ rows: [] });
    const result = await svc.maybeSendAwayAutoReply({
      conversationId: convId, senderId: customer, customerId: customer, helperId: helper,
    });
    expect(result).toBe(null);
    expect(mockQuery.mock.calls.filter((c) => /INSERT INTO/i.test(c[0]))).toHaveLength(0);
  });
});
