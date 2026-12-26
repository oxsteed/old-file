'use strict';

jest.mock('../utils/socketAuthValidator', () => ({ validateSocketUser: jest.fn(async () => true) }));
const { validateSocketUser } = require('../utils/socketAuthValidator');
const { createMessageCalls } = require('../realtime/messageCalls');

const conversationId = '11111111-1111-4111-8111-111111111111';
let pool;
let bind;
function connect(userId) {
  const handlers = {};
  const socket = { userId, emit: jest.fn(), on: (name, fn) => { handlers[name] = fn; } };
  bind(socket);
  handlers['call:ready'](true);
  return { send: (name, data, reply) => handlers[name](data, reply), emit: socket.emit };
}
async function invite(client) {
  const ack = jest.fn();
  await client.send('call:invite', { conversationId, mode: 'video', recipient: 'intruder' }, ack);
  return ack.mock.calls[0][0];
}

beforeEach(() => {
  jest.useFakeTimers();
  pool = { query: jest.fn(async () => ({ rows: [{ recipient: 'helper', name: 'Jean' }] })) };
  bind = createMessageCalls(pool);
  validateSocketUser.mockResolvedValue(true);
});
afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
});

test('only the two authorized tabs can exchange one offer and answer after consent', async () => {
  const a = connect('customer');
  const b = connect('helper');
  const other = connect('intruder');
  const id = await invite(a);
  expect(id).toBeTruthy();
  expect(pool.query).toHaveBeenCalledWith(expect.stringContaining('c.business_id IS NULL'), [conversationId, 'customer']);
  expect(b.emit).toHaveBeenCalledWith('call:incoming', { id, conversationId, mode: 'video', name: 'Jean' });
  const offer = { id, type: 'offer', sdp: 'v=0\r\n' };
  const answer = { ...offer, type: 'answer' };
  const accept = { id, type: 'accept' };
  await a.send('call:signal', offer);
  await other.send('call:signal', accept);
  await connect('helper').send('call:signal', accept);
  await a.send('call:signal', accept);
  expect(a.emit).not.toHaveBeenCalled();
  expect(b.emit).toHaveBeenCalledTimes(1);
  await b.send('call:signal', accept);
  expect(a.emit).toHaveBeenCalledWith('call:signal', accept);
  await a.send('call:signal', { ...offer, sdp: 'v=0' + 'x'.repeat(65536) });
  await Promise.all([a.send('call:signal', offer), a.send('call:signal', offer)]);
  expect(b.emit).toHaveBeenCalledTimes(2);
  expect(b.emit).toHaveBeenCalledWith('call:signal', offer);
  await b.send('call:signal', answer);
  expect(a.emit).toHaveBeenCalledWith('call:signal', answer);
  expect(other.emit).not.toHaveBeenCalled();
  other.send('call:end', id);
  expect(a.emit).toHaveBeenCalledTimes(2);
  b.send('disconnect');
  expect(a.emit).toHaveBeenCalledWith('call:ended', { id, reason: 'ended' });
});

test('no invitation for missing access, inactive, blocked, paused, archived or muted conversations', async () => {
  const a = connect('customer');
  const b = connect('helper');
  pool.query.mockResolvedValue({ rows: [] });
  expect(await invite(a)).toBeNull();
  const sql = pool.query.mock.calls[0][0];
  for (const guard of ['user_blocks', 'msg_conversation_pauses', 'conversation_mutes', 'archived_at IS NULL', 'is_restricted', 'is_suspended']) {
    expect(sql).toContain(guard);
  }
  expect(b.emit).not.toHaveBeenCalled();
});

test('times out missed calls, limits retries and respects unavailable tabs', async () => {
  const a = connect('customer');
  const b = connect('helper');
  const id = await invite(a);
  expect(await invite(a)).toBeNull();
  jest.advanceTimersByTime(31000);
  expect(a.emit).toHaveBeenCalledWith('call:ended', { id, reason: 'unavailable' });
  b.send('call:ready', false);
  expect(await invite(a)).toBeNull();
  b.send('call:ready', true);
  expect(await invite(a)).toBeNull();
  jest.advanceTimersByTime(11000);
  expect(await invite(a)).toBeTruthy();
});

test('revoked authorization during a call prevents signaling and releases both tabs', async () => {
  const a = connect('customer');
  const b = connect('helper');
  const id = await invite(a);
  validateSocketUser.mockResolvedValue(false);
  await b.send('call:signal', { id, type: 'accept' });
  expect(a.emit).toHaveBeenCalledTimes(1);
  expect(a.emit).toHaveBeenCalledWith('call:ended', { id, reason: 'unavailable' });
});

test('closing the newest Messages tab restores ringing on an older open tab', async () => {
  const a = connect('customer');
  const b = connect('helper');
  const newer = connect('helper');
  newer.send('disconnect');
  const id = await invite(a);
  expect(b.emit).toHaveBeenCalledWith('call:incoming', expect.objectContaining({ id }));
  expect(newer.emit).not.toHaveBeenCalled();
});
