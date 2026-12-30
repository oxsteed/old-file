'use strict';

const { mockQuery, resetMocks } = require('./setup');
const { encrypt } = require('../utils/encryption');
const { listPracticeInbox } = require('../controllers/practiceController');
jest.mock('../practice/runtime', () => ({ ...jest.requireActual('../practice/runtime'), isPracticeMode: jest.fn().mockReturnValue(false) }));

const world = '89abcdef-0123-4567-89ab-cdef01234567';
function message(i, timestamp) {
  const id = '89abcdef-0123-4567-89ab-' + String(i).padStart(12, '0');
  const enc = (value, purpose, column) => encrypt(value, { purpose, column, table: 'practice_inbox_messages', rowId: id });
  return { id, channel: 'email', created_at: timestamp, cursor_created_at: timestamp,
    to_address: enc('synthetic@example.test', 'contact', 'to_address'),
    subject: null, body: enc('Message ' + i, 'messaging', 'body'),
    context: enc('{}', 'messaging', 'context') };
}
async function fetchPage(query = {}) {
  const res = { set: jest.fn(), json: jest.fn(), status: jest.fn().mockReturnThis() };
  await listPracticeInbox({ practiceWorldId: world, query }, res);
  return res;
}
beforeEach(() => { resetMocks(); require('../practice/runtime').isPracticeMode.mockReturnValue(true); });

test('inbox cursor preserves a precise timestamp and UUID for the next world-scoped page', async () => {
  const timestamp = '2026-12-29 12:00:00.123456+00';
  const entries = Array.from({ length: 101 }, (_, i) => message(101-i, timestamp));
  mockQuery.mockResolvedValueOnce({ rows: entries });
  const first = (await fetchPage()).json.mock.calls[0][0];
  expect(first.messages).toHaveLength(100);
  expect(first.messages[0]).not.toHaveProperty('cursor_created_at');
  const last = first.messages[99];
  expect(JSON.parse(Buffer.from(first.nextCursor, 'base64url').toString())).toEqual([timestamp, last.id]);
  mockQuery.mockResolvedValueOnce({ rows: entries.slice(100) });
  const next = (await fetchPage({ before: first.nextCursor })).json.mock.calls[0][0];
  expect(next.messages).toHaveLength(1);
  expect(next.messages[0].body).toBe('Message 1');
  expect(next.nextCursor).toBeNull();
  expect(mockQuery.mock.calls[1][0]).toContain('(created_at, id) <');
  expect(mockQuery.mock.calls[1][1]).toEqual([world, timestamp, last.id]);
});
test('invalid cursor never reaches the database', async () => {
  const res = await fetchPage({ before: 'not-json' });
  expect(res.status).toHaveBeenCalledWith(400);
  expect(mockQuery).not.toHaveBeenCalled();
});
