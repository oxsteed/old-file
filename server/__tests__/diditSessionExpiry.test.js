'use strict';
// G13-A3-R1 (D-1926): a Didit session whose expiry webhook never arrives
// must not trap enrollment. The expiry is stored at mint (provider
// `expires_at` when returned, else mint + 7 days), reuse refuses a
// session past its expiry, and getStatus derives `expired` for a pending
// past-expiry session. Legacy payloads without a stored expiry fall back
// to the mints ledger age.
const { mockQuery, resetMocks } = require('./setup');
const { encrypt, decrypt } = require('../utils/encryption');
const { createSession, getStatus, requireDiditPayload } = require('../controllers/diditController');

beforeEach(() => { resetMocks(); jest.clearAllMocks(); });

function withApiKey(fn) {
  const prevKey = process.env.DIDIT_API_KEY;
  process.env.DIDIT_API_KEY = 'test-key';
  return fn().finally(() => {
    if (prevKey === undefined) delete process.env.DIDIT_API_KEY; else process.env.DIDIT_API_KEY = prevKey;
  });
}

function mockFetchSession(sessionId, extra = {}) {
  const original = global.fetch;
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({
      session_id: sessionId, session_token: 't', url: `https://verify.example.test/${sessionId}`, ...extra,
    }),
  });
  return () => { global.fetch = original; };
}

function pendingRowWithPayload(payload, userId) {
  return {
    didit_status: 'pending',
    didit_session_id: 'dead-1',
    didit_session_payload_ciphertext: encrypt(JSON.stringify(payload), { purpose: 'identity', table: 'users', column: 'didit_session_payload_ciphertext', rowId: userId }),
    identity_verified: false,
    id_verified: false,
  };
}

const LIVE_PAYLOAD = {
  verificationUrl: 'https://verify.example.test/dead',
  verification_url: 'https://verify.example.test/dead',
  sessionToken: 'dead-t',
  session_token: 'dead-t',
};

test('reuse refuses a session past its stored expiry and mints fresh', async () => {
  const restoreFetch = mockFetchSession('fresh-exp');
  const past = new Date(Date.now() - 60 * 1000).toISOString();
  mockQuery
    .mockResolvedValueOnce({ rows: [pendingRowWithPayload({ ...LIVE_PAYLOAD, expiresAt: past, expires_at: past }, 'user-exp')] })
    .mockResolvedValueOnce({ rows: [{ count: '0' }] })
    .mockResolvedValue({ rows: [], rowCount: 1 });
  const res = { json: jest.fn(), status: jest.fn().mockReturnThis() };
  try {
    await withApiKey(() => createSession({ user: { id: 'user-exp' } }, res));
  } finally {
    restoreFetch();
  }
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'fresh-exp' }));
  expect(res.json.mock.calls[0][0].reused).toBeUndefined();
});

test('reuse refuses a legacy session with no stored expiry once its mint is older than the TTL', async () => {
  const restoreFetch = mockFetchSession('fresh-legacy');
  const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
  mockQuery
    .mockResolvedValueOnce({ rows: [pendingRowWithPayload(LIVE_PAYLOAD, 'user-legacy')] })
    .mockResolvedValueOnce({ rows: [{ minted_at: eightDaysAgo }] })
    .mockResolvedValueOnce({ rows: [{ count: '0' }] })
    .mockResolvedValue({ rows: [], rowCount: 1 });
  const res = { json: jest.fn(), status: jest.fn().mockReturnThis() };
  try {
    await withApiKey(() => createSession({ user: { id: 'user-legacy' } }, res));
  } finally {
    restoreFetch();
  }
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'fresh-legacy' }));
  expect(res.json.mock.calls[0][0].reused).toBeUndefined();
});

test('reuse still returns a live session whose mint is recent and whose payload has no expiry', async () => {
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  mockQuery
    .mockResolvedValueOnce({ rows: [pendingRowWithPayload(LIVE_PAYLOAD, 'user-live')] })
    .mockResolvedValueOnce({ rows: [{ minted_at: oneHourAgo }] })
    .mockResolvedValue({ rows: [], rowCount: 1 });
  const res = { json: jest.fn(), status: jest.fn().mockReturnThis() };
  await withApiKey(() => createSession({ user: { id: 'user-live' } }, res));
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ reused: true, sessionId: 'dead-1' }));
});

test('mint stores the provider expires_at in the payload', async () => {
  const restoreFetch = mockFetchSession('fresh-prov', { expires_at: '2030-01-01T00:00:00.000Z' });
  mockQuery
    .mockResolvedValueOnce({ rows: [{ didit_status: null, didit_session_id: null, didit_session_payload_ciphertext: null, identity_verified: false, id_verified: false }] })
    .mockResolvedValueOnce({ rows: [{ count: '0' }] })
    .mockResolvedValue({ rows: [], rowCount: 1 });
  const res = { json: jest.fn(), status: jest.fn().mockReturnThis() };
  try {
    await withApiKey(() => createSession({ user: { id: 'user-prov' } }, res));
  } finally {
    restoreFetch();
  }
  const updateCall = mockQuery.mock.calls.find(([sql]) => String(sql).includes('UPDATE users SET didit_session_id'));
  expect(updateCall).toBeDefined();
  const stored = JSON.parse(decrypt(updateCall[1][2], { purpose: 'identity', table: 'users', column: 'didit_session_payload_ciphertext', rowId: 'user-prov' }));
  expect(stored.expiresAt).toBe('2030-01-01T00:00:00.000Z');
});

test('mint without a provider expiry stores the 7-day default TTL', async () => {
  const restoreFetch = mockFetchSession('fresh-def');
  mockQuery
    .mockResolvedValueOnce({ rows: [{ didit_status: null, didit_session_id: null, didit_session_payload_ciphertext: null, identity_verified: false, id_verified: false }] })
    .mockResolvedValueOnce({ rows: [{ count: '0' }] })
    .mockResolvedValue({ rows: [], rowCount: 1 });
  const res = { json: jest.fn(), status: jest.fn().mockReturnThis() };
  const before = Date.now();
  try {
    await withApiKey(() => createSession({ user: { id: 'user-def' } }, res));
  } finally {
    restoreFetch();
  }
  const updateCall = mockQuery.mock.calls.find(([sql]) => String(sql).includes('UPDATE users SET didit_session_id'));
  expect(updateCall).toBeDefined();
  const stored = JSON.parse(decrypt(updateCall[1][2], { purpose: 'identity', table: 'users', column: 'didit_session_payload_ciphertext', rowId: 'user-def' }));
  const storedMs = Date.parse(stored.expiresAt);
  expect(storedMs).toBeGreaterThanOrEqual(before + 7 * 24 * 60 * 60 * 1000 - 60 * 1000);
  expect(storedMs).toBeLessThanOrEqual(before + 7 * 24 * 60 * 60 * 1000 + 60 * 1000);
});

test('getStatus derives expired for a pending session past its stored expiry', async () => {
  const past = new Date(Date.now() - 60 * 1000).toISOString();
  mockQuery.mockResolvedValueOnce({ rows: [{ ...pendingRowWithPayload({ ...LIVE_PAYLOAD, expiresAt: past }, 'user-gs'), didit_verified_at: null }] });
  const res = { json: jest.fn(), status: jest.fn().mockReturnThis() };
  await getStatus({ user: { id: 'user-gs' } }, res);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ status: 'expired', hasSession: true }));
});

test('getStatus keeps pending for a live session', async () => {
  const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  mockQuery.mockResolvedValueOnce({ rows: [{ ...pendingRowWithPayload({ ...LIVE_PAYLOAD, expiresAt: future }, 'user-gs-live'), didit_verified_at: null }] });
  const res = { json: jest.fn(), status: jest.fn().mockReturnThis() };
  await getStatus({ user: { id: 'user-gs-live' } }, res);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ status: 'pending', hasSession: true }));
});

test('requireDiditPayload passes a valid expires_at through and drops an invalid one', () => {
  expect(requireDiditPayload({
    session_id: 's1', session_token: 't1', url: 'https://verify.example.test/s1', expires_at: '2030-06-01T00:00:00Z',
  })).toEqual({
    sessionId: 's1', sessionToken: 't1', verificationUrl: 'https://verify.example.test/s1', expiresAt: '2030-06-01T00:00:00.000Z',
  });
  expect(requireDiditPayload({
    session_id: 's1', session_token: 't1', url: 'https://verify.example.test/s1', expires_at: 'not-a-date',
  })).toEqual({
    sessionId: 's1', sessionToken: 't1', verificationUrl: 'https://verify.example.test/s1',
  });
});
