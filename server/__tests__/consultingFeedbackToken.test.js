'use strict';

// G10-26: feedback tokens live on the scheduled row for scheduler-created
// sessions and on consulting_sessions itself for admin-created ones.
// The helper is the single place that mints, resolves, consumes, and
// records follow-ups on either home.

const {
  mintFeedbackToken,
  resolveFeedbackToken,
  markFeedbackTokenUsed,
  recordFollowup,
} = require('../utils/consultingFeedbackToken');

function fakeClient(handlers) {
  return {
    query: jest.fn(async (sql, params) => {
      for (const [match, result] of handlers) {
        if (String(sql).includes(match)) {
          return typeof result === 'function' ? result(sql, params) : result;
        }
      }
      throw new Error(`unexpected query: ${String(sql).slice(0, 80)}`);
    }),
  };
}

test('mints on the scheduled row when one exists', async () => {
  const client = fakeClient([
    ['SELECT css.id AS scheduled_id', { rows: [{ scheduled_id: 7 }] }],
    ['UPDATE consulting_sessions_scheduled', { rows: [] }],
  ]);
  const minted = await mintFeedbackToken(client, 55);
  expect(minted).toBeTruthy();
  expect(minted.token).toMatch(/^[a-f0-9]{64}$/);
  expect(minted.url).toBe(`https://oxsteed.com/consulting/feedback/55/${minted.token}`);
  expect(minted.scheduledId).toBe(7);
  const update = client.query.mock.calls.find(([sql]) => sql.includes('UPDATE consulting_sessions_scheduled'));
  expect(update).toBeDefined();
  expect(update[1][0]).toMatch(/^[a-f0-9]{64}$/);
  expect(update[1][2]).toBe(7);
});

test('mints on the session itself when there is no scheduled row', async () => {
  const client = fakeClient([
    ['SELECT css.id AS scheduled_id', { rows: [{ scheduled_id: null }] }],
    ['UPDATE consulting_sessions', { rows: [] }],
  ]);
  const minted = await mintFeedbackToken(client, 56);
  expect(minted).toBeTruthy();
  expect(minted.scheduledId).toBeNull();
  expect(minted.url).toContain('/consulting/feedback/56/');
  const update = client.query.mock.calls.find(([sql]) => sql.includes('UPDATE consulting_sessions'));
  expect(update).toBeDefined();
  expect(update[1][2]).toBe(56);
});

test('returns null for an unknown session', async () => {
  const client = fakeClient([
    ['SELECT css.id AS scheduled_id', { rows: [] }],
  ]);
  await expect(mintFeedbackToken(client, 999)).resolves.toBeNull();
});

test('resolves a scheduled-row token under lock', async () => {
  const client = fakeClient([
    ['FOR UPDATE OF css', { rows: [{ scheduled_id: 7 }] }],
  ]);
  const resolved = await resolveFeedbackToken(client, 55, 'a'.repeat(64));
  expect(resolved).toEqual({ scheduledId: 7, sessionId: 55 });
});

test('resolves a session-row token when there is no scheduled row', async () => {
  const client = fakeClient([
    ['FOR UPDATE OF css', { rows: [] }],
    ['FOR UPDATE OF cs', { rows: [{ session_id: 56 }] }],
  ]);
  const resolved = await resolveFeedbackToken(client, 56, 'b'.repeat(64));
  expect(resolved).toEqual({ scheduledId: null, sessionId: 56 });
});

test('resolves nothing for an unknown token', async () => {
  const client = fakeClient([
    ['FOR UPDATE OF css', { rows: [] }],
    ['FOR UPDATE OF cs', { rows: [] }],
  ]);
  await expect(resolveFeedbackToken(client, 55, 'c'.repeat(64))).resolves.toBeNull();
});

test('marks the token used on the table that holds it', async () => {
  const client = fakeClient([
    ['UPDATE consulting_sessions_scheduled', { rows: [] }],
    ['UPDATE consulting_sessions', { rows: [] }],
  ]);
  await markFeedbackTokenUsed(client, { scheduledId: 7, sessionId: 55 });
  await markFeedbackTokenUsed(client, { scheduledId: null, sessionId: 56 });
  expect(client.query).toHaveBeenCalledWith(
    expect.stringContaining('UPDATE consulting_sessions_scheduled'),
    [7],
  );
  expect(client.query).toHaveBeenCalledWith(
    expect.stringContaining('UPDATE consulting_sessions'),
    [56],
  );
});

test('records follow-ups keyed to the scheduled row or the session', async () => {
  const client = fakeClient([
    ['INSERT INTO consulting_session_followups', { rows: [] }],
  ]);
  await recordFollowup(client, { scheduledId: 7, sessionId: 55, followupType: 'post_session' });
  await recordFollowup(client, { scheduledId: null, sessionId: 56, followupType: 'post_session' });
  expect(client.query).toHaveBeenCalledWith(
    expect.stringContaining('INSERT INTO consulting_session_followups (session_scheduled_id'),
    [7, 'post_session'],
  );
  expect(client.query).toHaveBeenCalledWith(
    expect.stringContaining('INSERT INTO consulting_session_followups (session_id'),
    [56, 'post_session'],
  );
});
