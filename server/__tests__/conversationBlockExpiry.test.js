'use strict';

const { hasConversationBlock, getActiveConversationBlock } = require('../services/conversationSendPolicy');

const viewer = 'viewer';
const helper = 'helper';
const staff = 'staff';
const thread = 'thread';
const otherThread = 'other-thread';
const version = '2026-12-01 12:00:00.000123+00';
const pair = (id, blockerId, blockedId) => ({
  id, blocker_id: blockerId, blocked_id: blockedId, block_version: version,
});
const timed = (id, conversationId, overrides = {}) => ({
  id, conversation_id: conversationId, duration: 'days_7', reason: 'spam',
  current_generation: true, expired_by_clock: true, ...overrides,
});

function fixture(pairs, byPair, { deleteSucceeds = true } = {}) {
  const db = { query: jest.fn(async (sql, params) => {
    if (sql.includes('SELECT ub.id')) return { rows: pairs };
    if (sql.includes('FROM msg_conversation_blocks mb') && sql.includes('current_generation')) {
      return { rows: byPair.get(`${params[0]}:${params[1]}`) || [] };
    }
    if (sql.includes('DELETE FROM user_blocks ub')) return { rows: deleteSucceeds ? [{ id: params[0] }] : [] };
    if (sql.includes('UPDATE msg_conversation_blocks')) return { rows: [] };
    throw new Error('Unexpected query');
  }) };
  return db;
}

const cleanups = db => db.query.mock.calls.filter(([sql]) => sql.includes('DELETE FROM user_blocks ub'));

test('no matching global pair needs no metadata or cleanup query', async () => {
  const db = fixture([], new Map());
  await expect(hasConversationBlock(db, thread, viewer)).resolves.toBe(false);
  expect(db.query).toHaveBeenCalledTimes(1);
});

test('a different active business representative block cannot be released by a viewer timer', async () => {
  const db = fixture([pair(1, viewer, helper), pair(2, staff, viewer)], new Map([
    [`${viewer}:${helper}`, [timed('r1', thread)]],
  ]));
  await expect(hasConversationBlock(db, thread, viewer)).resolves.toBe(true);
  expect(cleanups(db).map(([, params]) => params.slice(0, 4))).toEqual([[1, viewer, helper, version]]);
});

test('reciprocal permanent block remains visible after the viewer timer expires', async () => {
  const db = fixture([pair(1, viewer, helper), pair(2, helper, viewer)], new Map([
    [`${viewer}:${helper}`, [timed('r1', thread)]],
    [`${helper}:${viewer}`, [timed('r2', thread, { duration: 'permanent', expired_by_clock: false })]],
  ]));
  await expect(getActiveConversationBlock(db, thread, viewer)).resolves.toMatchObject({
    blocked: true, blockedByMe: false, duration: 'permanent',
  });
  expect(cleanups(db)).toHaveLength(0);
});

test('a permanent record in another thread prevents global cleanup', async () => {
  const db = fixture([pair(1, viewer, helper)], new Map([
    [`${viewer}:${helper}`, [timed('r1', thread), timed('r2', otherThread, { duration: 'permanent' })]],
  ]));
  await expect(hasConversationBlock(db, thread, viewer)).resolves.toBe(true);
  expect(cleanups(db)).toHaveLength(0);
});

test('a later global re-block with no current timer evidence fails closed', async () => {
  const db = fixture([pair(1, viewer, helper)], new Map([
    [`${viewer}:${helper}`, [timed('r1', thread, { current_generation: false })]],
  ]));
  await expect(hasConversationBlock(db, thread, viewer)).resolves.toBe(true);
  expect(cleanups(db)).toHaveLength(0);
});

test('every matching pair may expire only with exact, successful guarded cleanup', async () => {
  const db = fixture([pair(1, viewer, helper), pair(2, helper, viewer)], new Map([
    [`${viewer}:${helper}`, [timed('r1', thread), timed('old1', thread, { current_generation: false, duration: 'permanent' })]],
    [`${helper}:${viewer}`, [timed('r2', thread)]],
  ]));
  await expect(hasConversationBlock(db, thread, viewer)).resolves.toBe(false);
  expect(cleanups(db).map(([, params]) => params)).toEqual([
    [1, viewer, helper, version, ['r1', 'old1']],
    [2, helper, viewer, version, ['r2']],
  ]);
});

test('a concurrent re-block or unobserved record that defeats the guarded delete still denies', async () => {
  const db = fixture([pair(1, viewer, helper)], new Map([
    [`${viewer}:${helper}`, [timed('r1', thread)]],
  ]), { deleteSucceeds: false });
  await expect(hasConversationBlock(db, thread, viewer)).resolves.toBe(true);
  expect(db.query.mock.calls.some(([sql]) => sql.includes('UPDATE msg_conversation_blocks'))).toBe(false);
});
