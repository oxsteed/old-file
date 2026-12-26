'use strict';

// Session persistence (D-2760..D-2768, 2026-12-22): reload must not log a
// signed-in person out. These pin the issuance truth every login path
// shares: unique token ids, admin/remember windows, cookie/row alignment,
// and the auth-session rate-limit exemption.

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-session-persistence';

const jwt = require('jsonwebtoken');
const { generateTokens } = require('../middleware/auth');
const { insertSession, sessionWindowMs } = require('../utils/sessionIssuance');
const { parseDurationMs, setSessionCookies } = require('../utils/authCookies');
const { isAuthSessionRequest } = require('../middleware/rateLimiter');

describe('unique token ids (D-2760)', () => {
  test('two token pairs minted in the same second are never identical', () => {
    const user = { id: 7, email: 'a@example.com', role: 'customer' };
    const a = generateTokens(user);
    const b = generateTokens(user);
    expect(a.refreshToken).not.toBe(b.refreshToken);
    expect(a.accessToken).not.toBe(b.accessToken);
    const ra = jwt.decode(a.refreshToken);
    const rb = jwt.decode(b.refreshToken);
    expect(ra.jti).toBeTruthy();
    expect(ra.jti).not.toBe(rb.jti);
    expect(jwt.decode(a.accessToken).jti).toBeTruthy();
  });

  test('rotation with the same sid still mints a fresh refresh token', () => {
    const user = { id: 7, email: 'a@example.com', role: 'super_admin' };
    const a = generateTokens(user, { sid: 'same-sid' });
    const b = generateTokens(user, { sid: 'same-sid' });
    expect(a.refreshToken).not.toBe(b.refreshToken);
    expect(jwt.decode(b.accessToken).sid).toBe('same-sid');
  });
});

describe('one issuance truth (D-2760)', () => {
  test('windows: admin 12h, remember-me 30d, default 7d', () => {
    expect(sessionWindowMs({ role: 'super_admin' }, { rememberMe: true })).toBe(12 * 60 * 60 * 1000);
    expect(sessionWindowMs({ role: 'admin' })).toBe(12 * 60 * 60 * 1000);
    expect(sessionWindowMs({ role: 'customer' }, { rememberMe: true })).toBe(30 * 86400000);
    expect(sessionWindowMs({ role: 'customer' })).toBe(7 * 86400000);
  });

  test('insertSession persists remember-me and caps expiry at the absolute deadline', async () => {
    const calls = [];
    const db = { query: async (sql, params) => { calls.push([sql, params]); return { rows: [{ expires_at: params[3] }] }; } };
    const deadline = new Date(Date.now() + 2 * 86400000);
    const tokens = generateTokens({ id: 9, email: 'b@example.com', role: 'customer' });
    const issued = await insertSession(db, {
      user: { id: 9, role: 'customer' }, tokens, rememberMe: true,
      absoluteExpiresAt: deadline.toISOString(),
    });
    expect(issued.rememberMe).toBe(true);
    expect(new Date(calls[0][1][3]).getTime()).toBeLessThanOrEqual(deadline.getTime());
    expect(calls[0][1][4]).toBe(deadline.toISOString());
    expect(calls[0][1][5]).toBe(true);
    expect(calls[0][0]).toMatch(/last_activity_at/);
  });

  test('admin insertSession never records remember-me', async () => {
    const calls = [];
    const db = { query: async (sql, params) => { calls.push([sql, params]); return { rows: [{ expires_at: params[3] }] }; } };
    const tokens = generateTokens({ id: 1, email: 'root@example.com', role: 'super_admin' });
    const issued = await insertSession(db, {
      user: { id: 1, role: 'super_admin' }, tokens, rememberMe: true,
    });
    expect(issued.rememberMe).toBe(false);
    expect(calls[0][1][5]).toBe(false);
    expect(new Date(calls[0][1][3]).getTime()).toBeLessThanOrEqual(Date.now() + 12 * 60 * 60 * 1000 + 5000);
    expect(calls[0][1][4]).toBeTruthy(); // explicit absolute deadline
  });
});

describe('cookie alignment', () => {
  test('parseDurationMs matches JWT lifetime units', () => {
    expect(parseDurationMs('15m', 1)).toBe(15 * 60 * 1000);
    expect(parseDurationMs('2h', 1)).toBe(2 * 60 * 60 * 1000);
    expect(parseDurationMs('bogus', 123)).toBe(123);
    expect(parseDurationMs(undefined, 123)).toBe(123);
  });

  test('refresh cookie Max-Age follows the issued session expiry', () => {
    const cookies = [];
    const res = { cookie: (name, value, opts) => cookies.push([name, opts]) };
    setSessionCookies(res, { accessToken: 'a', refreshToken: 'r' }, { maxAgeMs: 3600000 });
    const refresh = cookies.find(([name]) => name === 'oxsteed_rt');
    expect(refresh[1].maxAge).toBe(3600000);
    expect(refresh[1].httpOnly).toBe(true);
  });
});

describe('auth-session rate-limit exemption (D-2764)', () => {
  test('refresh/logout are session requests, other mutations are not', () => {
    expect(isAuthSessionRequest({ originalUrl: '/api/auth/refresh' })).toBe(true);
    expect(isAuthSessionRequest({ originalUrl: '/api/auth/logout?x=1' })).toBe(true);
    expect(isAuthSessionRequest({ originalUrl: '/api/auth/login' })).toBe(false);
    expect(isAuthSessionRequest({ originalUrl: '/api/jobs' })).toBe(false);
  });
});
