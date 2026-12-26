'use strict';

// Mobile/PWA audit HIGH2: subscribe must not store arbitrary URLs the
// server will later POST to (authenticated SSRF), must not reassign an
// endpoint between accounts, and must cap active subscriptions per user.
const mockClient = { query: jest.fn(), release: jest.fn() };
jest.mock('../db', () => ({ query: jest.fn(), connect: jest.fn(() => Promise.resolve(mockClient)) }));
jest.mock('../services/webPushService', () => ({}));
jest.mock('../utils/logger', () => ({ info: jest.fn(), error: jest.fn(), warn: jest.fn() }));
const db = require('../db');
const { subscribe } = require('../controllers/webPushController');
const { isValidPushEndpoint, isValidPushKeys } = require('../utils/pushEndpoint');

const p256dh = Buffer.concat([Buffer.from([0x04]), Buffer.alloc(64, 7)]).toString('base64url');
const auth = Buffer.alloc(16, 9).toString('base64url');
const good = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc123', keys: { p256dh, auth } };

function res() {
  const r = { statusCode: 200 };
  r.status = jest.fn((c) => { r.statusCode = c; return r; });
  r.json = jest.fn((b) => { r.body = b; return r; });
  return r;
}
const req = (body) => ({ user: { id: 'u1' }, body, headers: {} });

beforeEach(() => { jest.clearAllMocks(); db.query.mockReset(); });

test.each([
  'http://fcm.googleapis.com/fcm/send/abc',
  'https://127.0.0.1/admin',
  'https://10.0.0.5/internal',
  'https://192.168.1.1/router',
  'https://169.254.169.254/latest/meta-data',
  'https://[::1]/admin',
  'https://localhost:8443/admin',
  'https://intranet/admin',
  'https://metadata.google.internal/computeMetadata/v1',
  'https://user:pass@fcm.googleapis.com/fcm/send/abc',
  'https://fcm.googleapis.com:8443/fcm/send/abc',
  'not a url',
])('rejects SSRF-shaped endpoint %s before any DB write', async (endpoint) => {
  const r = res();
  await subscribe(req({ ...good, endpoint }), r);
  expect(r.statusCode).toBe(400);
  expect(db.query).not.toHaveBeenCalled();
});

test('rejects malformed push keys', async () => {
  const r = res();
  await subscribe(req({ endpoint: good.endpoint, keys: { p256dh: 'p', auth: 'a' } }), r);
  expect(r.statusCode).toBe(400);
  expect(isValidPushKeys(p256dh, auth)).toBe(true);
  expect(isValidPushEndpoint(good.endpoint)).toBe(true);
  expect(isValidPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/abc')).toBe(true);
  expect(isValidPushEndpoint('https://web.push.apple.com/abc')).toBe(true);
});

test('accepts a real push endpoint under the cap', async () => {
  db.query
    .mockResolvedValueOnce({ rows: [{ active: 2, known: false }] })
    .mockResolvedValueOnce({ rows: [{ id: 's1', created_at: 'now' }] });
  const r = res();
  await subscribe(req(good), r);
  expect(r.statusCode).toBe(201);
  const insert = db.query.mock.calls[1][0];
  expect(insert).toMatch(/WHERE push_subscriptions\.user_id = EXCLUDED\.user_id/);
  expect(insert).not.toMatch(/SET user_id/);
});

test('an endpoint owned by another account is a 409, never reassigned', async () => {
  db.query
    .mockResolvedValueOnce({ rows: [{ active: 0, known: false }] })
    .mockResolvedValueOnce({ rows: [] });
  const r = res();
  await subscribe(req(good), r);
  expect(r.statusCode).toBe(409);
});

test('a new endpoint beyond the per-user cap is a 429; a known one refreshes', async () => {
  db.query.mockResolvedValueOnce({ rows: [{ active: 20, known: false }] });
  const r1 = res();
  await subscribe(req(good), r1);
  expect(r1.statusCode).toBe(429);
  expect(db.query).toHaveBeenCalledTimes(1);

  db.query.mockReset();
  db.query
    .mockResolvedValueOnce({ rows: [{ active: 20, known: true }] })
    .mockResolvedValueOnce({ rows: [{ id: 's1', created_at: 'now' }] });
  const r2 = res();
  await subscribe(req(good), r2);
  expect(r2.statusCode).toBe(201);
});
