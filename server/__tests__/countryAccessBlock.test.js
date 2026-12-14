'use strict';

// Item 28 (Emile, 2026-12-13): country allowlist block. Unit suite with an
// in-memory fake behind the shared pg mock; the DB-backed companion is
// countryAccessBlock.db.test.js.

const { mockQuery, resetMocks } = require('./setup');
const service = require('../services/countryAccessService');
const {
  createCountryAccessGate,
  createSocketCountryGate,
  pickLocale,
} = require('../middleware/countryAccessGate');

const ACTOR = '00000000-0000-4000-8000-000000000001';

// Fake country_access table: code -> { is_open, reason, updated_by }
let table;
let auditRows;
let failReads;

function installFakeDb() {
  mockQuery.mockImplementation(async (sql, params = []) => {
    const text = String(sql);
    if (text.includes('FROM country_access WHERE is_open')) {
      if (failReads) throw new Error('db down');
      return {
        rows: Object.entries(table)
          .filter(([, row]) => row.is_open)
          .map(([country_code]) => ({ country_code })),
      };
    }
    if (text.includes('FROM country_access ca')) {
      return {
        rows: Object.entries(table).map(([country_code, row]) => ({
          country_code,
          is_open: row.is_open,
          reason: row.reason,
          updated_at: new Date('2026-12-13T00:00:00Z'),
          updated_by: row.updated_by,
          first_name: 'Test',
          last_name: 'Admin',
          email: 'admin@example.invalid',
        })),
      };
    }
    if (text.includes('FROM country_access_audit a')) {
      return {
        rows: auditRows.map((row, index) => ({
          id: index + 1,
          country_code: row[0],
          action: row[1],
          previous_is_open: row[2],
          reason: row[3],
          actor_id: row[4],
          created_at: new Date('2026-12-13T00:00:00Z'),
          first_name: 'Test',
          last_name: 'Admin',
          email: 'admin@example.invalid',
        })),
      };
    }
    if (text.includes('FOR UPDATE')) {
      const row = table[params[0]];
      return { rows: row ? [{ is_open: row.is_open }] : [] };
    }
    if (text.includes('INSERT INTO country_access (')) {
      const [code, isOpen, reason, actorId] = params;
      table[code] = { is_open: isOpen, reason, updated_by: actorId };
      return {
        rows: [{
          country_code: code,
          is_open: isOpen,
          reason,
          updated_at: new Date('2026-12-13T00:00:00Z'),
          updated_by: actorId,
        }],
      };
    }
    if (text.includes('INSERT INTO country_access_audit')) {
      auditRows.push(params);
      return { rows: [] };
    }
    return { rows: [], rowCount: 0 }; // BEGIN / COMMIT / ROLLBACK
  });
}

function reqDouble(overrides = {}) {
  return {
    method: 'GET',
    path: '/',
    headers: {},
    ...overrides,
  };
}

function resDouble() {
  return {
    statusCode: null,
    payload: null,
    body: null,
    headers: {},
    contentType: null,
    set(name, value) { this.headers[name] = value; return this; },
    type(value) { this.contentType = value; return this; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.payload = payload; return this; },
    send(body) { this.body = body; return this; },
  };
}

async function runGate(req) {
  const gate = createCountryAccessGate(service);
  const res = resDouble();
  let nextCalled = false;
  await gate(req, res, () => { nextCalled = true; });
  return { res, nextCalled };
}

beforeEach(() => {
  resetMocks();
  table = {
    US: { is_open: true, reason: 'Seeded open', updated_by: null },
    HT: { is_open: true, reason: 'Seeded open', updated_by: null },
  };
  auditRows = [];
  failReads = false;
  installFakeDb();
  service._resetCacheForTests();
});

describe('countryAccessService', () => {
  test('US and HT are open by default, other countries closed', async () => {
    await expect(service.isCountryOpen('US')).resolves.toBe(true);
    await expect(service.isCountryOpen('HT')).resolves.toBe(true);
    await expect(service.isCountryOpen('DO')).resolves.toBe(false);
    await expect(service.isCountryOpen('FR')).resolves.toBe(false);
  });

  test('absent, invalid, and unknown countries fail open', async () => {
    await expect(service.isCountryOpen(null)).resolves.toBe(true);
    await expect(service.isCountryOpen('')).resolves.toBe(true);
    await expect(service.isCountryOpen('XX')).resolves.toBe(true);
    await expect(service.isCountryOpen('T1')).resolves.toBe(true);
    await expect(service.isCountryOpen('USA')).resolves.toBe(true);
    expect(service.countryFromHeaders({ headers: {} })).toBeNull();
    expect(service.countryFromHeaders({ headers: { 'cf-ipcountry': 'xx' } })).toBeNull();
    expect(service.countryFromHeaders({ headers: { 'cf-ipcountry': 'do' } })).toBe('DO');
  });

  test('allowlist read failure with no cached copy fails open', async () => {
    failReads = true;
    await expect(service.isCountryOpen('DO')).resolves.toBe(true);
  });

  test('stale cache keeps enforcing during a DB blip', async () => {
    await expect(service.isCountryOpen('DO')).resolves.toBe(false);
    failReads = true;
    service.invalidateCache();
    await expect(service.isCountryOpen('DO')).resolves.toBe(false);
    await expect(service.isCountryOpen('US')).resolves.toBe(true);
  });

  test('opening a country writes state and audit row, then it passes', async () => {
    const result = await service.setCountryAccess({
      code: 'DO', isOpen: true, reason: 'Diaspora launch', actorId: ACTOR,
    });
    expect(result.isOpen).toBe(true);
    expect(result.previousIsOpen).toBe(false);
    expect(auditRows).toEqual([['DO', 'open', false, 'Diaspora launch', ACTOR]]);
    await expect(service.isCountryOpen('DO')).resolves.toBe(true);
  });

  test('closing an opened country blocks it again and audits', async () => {
    await service.setCountryAccess({ code: 'DO', isOpen: true, reason: 'Open', actorId: ACTOR });
    await expect(service.isCountryOpen('DO')).resolves.toBe(true);
    await service.setCountryAccess({ code: 'DO', isOpen: false, reason: 'Pause', actorId: ACTOR });
    await expect(service.isCountryOpen('DO')).resolves.toBe(false);
    expect(auditRows).toEqual([
      ['DO', 'open', false, 'Open', ACTOR],
      ['DO', 'close', true, 'Pause', ACTOR],
    ]);
  });

  test('reason is required and unknown codes cannot be opened', async () => {
    await expect(service.setCountryAccess({
      code: 'DO', isOpen: true, reason: '  ', actorId: ACTOR,
    })).rejects.toMatchObject({ code: 'reason_required', status: 400 });
    await expect(service.setCountryAccess({
      code: 'XX', isOpen: true, reason: 'Nope', actorId: ACTOR,
    })).rejects.toMatchObject({ code: 'invalid_country_code', status: 400 });
    expect(auditRows).toEqual([]);
  });

  test('listCountries returns every ISO code with stored state merged', async () => {
    const countries = await service.listCountries();
    expect(countries).toHaveLength(249);
    expect(countries.find((c) => c.code === 'US')).toMatchObject({ isOpen: true, name: 'United States' });
    expect(countries.find((c) => c.code === 'HT')).toMatchObject({ isOpen: true, name: 'Haiti' });
    expect(countries.find((c) => c.code === 'DO')).toMatchObject({ isOpen: false });
  });
});

describe('countryAccessGate middleware', () => {
  test('blocked country page request gets self-contained 403 HTML', async () => {
    const { res, nextCalled } = await runGate(reqDouble({
      path: '/',
      headers: { 'cf-ipcountry': 'DO', accept: 'text/html' },
    }));
    expect(nextCalled).toBe(false);
    expect(res.statusCode).toBe(403);
    expect(res.contentType).toBe('html');
    expect(res.body).toContain('not available in your country');
    expect(res.body).toContain('DO');
    expect(res.body).not.toContain('<script');
    expect(res.headers['Cache-Control']).toBe('no-store');
  });

  test('blocked country API request gets 403 JSON with stable code', async () => {
    const { res, nextCalled } = await runGate(reqDouble({
      path: '/api/jobs',
      headers: { 'cf-ipcountry': 'FR', accept: 'application/json' },
    }));
    expect(nextCalled).toBe(false);
    expect(res.statusCode).toBe(403);
    expect(res.payload).toMatchObject({ code: 'country_unavailable', country: 'FR' });
  });

  test('admins are blocked too: auth context changes nothing', async () => {
    const { res, nextCalled } = await runGate(reqDouble({
      method: 'GET',
      path: '/admin/country-access',
      headers: { 'cf-ipcountry': 'CA', accept: 'text/html', authorization: 'Bearer whatever' },
      user: { id: ACTOR, role: 'super_admin' },
      isSuper: true,
    }));
    expect(nextCalled).toBe(false);
    expect(res.statusCode).toBe(403);

    const api = await runGate(reqDouble({
      method: 'PUT',
      path: '/api/admin/country-access/CA',
      headers: { 'cf-ipcountry': 'CA', accept: 'application/json' },
      user: { id: ACTOR, role: 'super_admin' },
      isSuper: true,
    }));
    expect(api.nextCalled).toBe(false);
    expect(api.res.statusCode).toBe(403);
    expect(api.res.payload.code).toBe('country_unavailable');
  });

  test('absent or invalid header passes (local, dev, direct origin)', async () => {
    for (const headers of [{}, { 'cf-ipcountry': 'XX' }, { 'cf-ipcountry': 'T1' }, { 'cf-ipcountry': '?' }]) {
      const { nextCalled } = await runGate(reqDouble({ path: '/api/jobs', headers }));
      expect(nextCalled).toBe(true);
    }
  });

  test('open countries pass', async () => {
    for (const code of ['US', 'HT']) {
      const { nextCalled } = await runGate(reqDouble({
        path: '/',
        headers: { 'cf-ipcountry': code },
      }));
      expect(nextCalled).toBe(true);
    }
  });

  test('health endpoints are exempt', async () => {
    for (const path of ['/health', '/api/health']) {
      const { nextCalled } = await runGate(reqDouble({
        path,
        headers: { 'cf-ipcountry': 'DO' },
      }));
      expect(nextCalled).toBe(true);
    }
    // Deep health, readiness, and version stay blocked.
    for (const path of ['/api/health/deep', '/ready', '/api/ready', '/api/version']) {
      const { res, nextCalled } = await runGate(reqDouble({
        path,
        headers: { 'cf-ipcountry': 'DO', accept: 'application/json' },
      }));
      expect(nextCalled).toBe(false);
      expect(res.statusCode).toBe(403);
    }
    // Non-GET health is not exempt either.
    const post = await runGate(reqDouble({
      method: 'POST',
      path: '/health',
      headers: { 'cf-ipcountry': 'DO' },
    }));
    expect(post.nextCalled).toBe(false);
  });

  // Emile 2026-12-13 19:02 option 1: signed provider webhook routes are
  // exempt so providers in closed countries can deliver; each handler
  // verifies its signature and fails closed on its own.
  test('signed provider webhook routes pass from a blocked country', async () => {
    const paths = [
      '/api/webhooks/stripe',
      '/api/webhooks/stripe/connect',
      '/api/webhooks/didit',
      '/api/webhooks/resend',
      '/api/careers/webhooks/checkr',
      '/api/careers/webhooks/eor',
      '/api/careers/webhooks/stripe',
      '/api/verification/webhooks/checkr',
      '/api/verification/webhooks/identity',
      '/api/didit/webhook',
      '/api/delivery/webhooks/phone-relay',
      '/api/support/webhooks/email',
      '/api/support/webhooks/sms',
      '/api/support/webhooks/phone',
      '/api/support/webhooks/social',
      '/api/restaurant-marketplaces/42/webhook',
      '/api/delivery/webhooks/telematics/geotab',
      '/api/partners/acme/postback',
    ];
    for (const path of paths) {
      const { nextCalled } = await runGate(reqDouble({
        method: 'POST',
        path,
        headers: { 'cf-ipcountry': 'DO', accept: 'application/json' },
      }));
      expect([path, nextCalled]).toEqual([path, true]);
    }
  });

  test('webhook exemption is POST-only and exact-path only', async () => {
    const blocked = [
      ['GET', '/api/webhooks/stripe'],
      ['PUT', '/api/webhooks/stripe'],
      ['POST', '/api/webhooks/unknown'],
      ['POST', '/api/webhooks/stripe/extra'],
      ['POST', '/api/webhooks'],
      ['POST', '/api/support/webhooks/unknown-channel'],
      ['POST', '/api/support/webhooks/email/extra'],
      ['POST', '/api/restaurant-marketplaces/42/webhook/extra'],
      ['POST', '/api/partners/acme/postback/extra'],
      // Age verification callback: no registered provider verifies a
      // signature in code today, so it is not exempt.
      ['POST', '/api/activity/age-verification/callback/none'],
      ['POST', '/api/jobs'],
      ['GET', '/api/admin/country-access'],
    ];
    for (const [method, path] of blocked) {
      const { res, nextCalled } = await runGate(reqDouble({
        method,
        path,
        headers: { 'cf-ipcountry': 'DO', accept: 'application/json' },
      }));
      expect([method, path, nextCalled]).toEqual([method, path, false]);
      expect(res.payload.code).toBe('country_unavailable');
    }
  });

  test('unsigned webhook delivery that passes the gate is rejected by its handler', async () => {
    const { nextCalled } = await runGate(reqDouble({
      method: 'POST',
      path: '/api/webhooks/resend',
      headers: { 'cf-ipcountry': 'DO', accept: 'application/json' },
    }));
    expect(nextCalled).toBe(true);

    const { resendWebhook } = require('../services/resendWebhookService');
    const previous = process.env.RESEND_WEBHOOK_SECRET;
    process.env.RESEND_WEBHOOK_SECRET = 'whsec_' + Buffer.from('test-secret').toString('base64');
    try {
      for (const headers of [{}, { 'svix-id': 'msg_1', 'svix-timestamp': '1', 'svix-signature': 'v1,bad' }]) {
        let status = null;
        let payload = null;
        const req = {
          body: Buffer.from('{}'),
          get: (name) => headers[name.toLowerCase()],
        };
        const res = {
          status(code) { status = code; return this; },
          json(body) { payload = body; return this; },
        };
        await resendWebhook(req, res, (err) => { throw err; });
        expect(status).toBe(401);
        expect(payload.code).toBe('webhook_signature_invalid');
      }
    } finally {
      if (previous === undefined) delete process.env.RESEND_WEBHOOK_SECRET;
      else process.env.RESEND_WEBHOOK_SECRET = previous;
    }
  });

  test('newly opened country passes and closed again blocks, end to end', async () => {
    const blocked = await runGate(reqDouble({ path: '/', headers: { 'cf-ipcountry': 'JM' } }));
    expect(blocked.nextCalled).toBe(false);
    await service.setCountryAccess({ code: 'JM', isOpen: true, reason: 'Launch', actorId: ACTOR });
    const opened = await runGate(reqDouble({ path: '/', headers: { 'cf-ipcountry': 'JM' } }));
    expect(opened.nextCalled).toBe(true);
    await service.setCountryAccess({ code: 'JM', isOpen: false, reason: 'Rollback', actorId: ACTOR });
    const closed = await runGate(reqDouble({ path: '/', headers: { 'cf-ipcountry': 'JM' } }));
    expect(closed.nextCalled).toBe(false);
    expect(closed.res.statusCode).toBe(403);
  });

  test('blocked page honors Accept-Language across the five locales', async () => {
    const cases = [
      ['es-DO,es;q=0.9,en;q=0.5', 'lang="es"'],
      ['fr-FR', 'lang="fr"'],
      ['ht', 'lang="ht"'],
      ['ar-EG', 'lang="ar" dir="rtl"'],
      ['de-DE,de;q=0.9', 'lang="en"'],
      ['fr;q=0.4,es;q=0.9', 'lang="es"'],
    ];
    for (const [acceptLanguage, marker] of cases) {
      const { res } = await runGate(reqDouble({
        path: '/',
        headers: { 'cf-ipcountry': 'DO', accept: 'text/html', 'accept-language': acceptLanguage },
      }));
      expect(res.body).toContain(marker);
      expect(res.body).not.toContain('—'); // no em dashes in user-visible prose
    }
    expect(pickLocale(undefined)).toBe('en');
  });
});

describe('socket country gate', () => {
  async function runSocket(headers) {
    const gate = createSocketCountryGate(service);
    let error = null;
    await gate({ handshake: { headers } }, (err) => { error = err || null; });
    return error;
  }

  test('blocked country handshake is rejected, open and unknown pass', async () => {
    const blocked = await runSocket({ 'cf-ipcountry': 'DO' });
    expect(blocked).toBeInstanceOf(Error);
    expect(blocked.data).toMatchObject({ code: 'country_unavailable', country: 'DO' });
    await expect(runSocket({ 'cf-ipcountry': 'US' })).resolves.toBeNull();
    await expect(runSocket({})).resolves.toBeNull();
  });
});

describe('D-2107 country gate safe legs (C-1/C-3/C-4)', () => {
  const ORIGINAL_NODE_ENV = process.env.NODE_ENV;
  afterEach(() => {
    if (ORIGINAL_NODE_ENV === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = ORIGINAL_NODE_ENV;
    jest.restoreAllMocks();
  });

  test('production blocks explicit Tor (T1) and unknown (XX), open countries pass', async () => {
    process.env.NODE_ENV = 'production';
    for (const code of ['T1', 'XX']) {
      const { res, nextCalled } = await runGate(reqDouble({
        path: '/api/jobs',
        headers: { 'cf-ipcountry': code, accept: 'application/json' },
      }));
      expect(nextCalled).toBe(false);
      expect(res.statusCode).toBe(403);
      expect(res.payload).toMatchObject({ code: 'country_unavailable', country: code });
      // eslint-disable-next-line no-await-in-loop
      await expect(service.isCountryOpen(code)).resolves.toBe(false);
    }
    for (const code of ['US', 'HT']) {
      const { nextCalled } = await runGate(reqDouble({
        path: '/',
        headers: { 'cf-ipcountry': code },
      }));
      expect(nextCalled).toBe(true);
    }
  });

  test('outside production Tor and unknown still pass (local work never locks out)', async () => {
    process.env.NODE_ENV = 'test';
    for (const code of ['T1', 'XX']) {
      const { nextCalled } = await runGate(reqDouble({
        path: '/',
        headers: { 'cf-ipcountry': code },
      }));
      expect(nextCalled).toBe(true);
    }
  });

  test('absent header in production still passes but logs loudly, rate-limited', async () => {
    process.env.NODE_ENV = 'production';
    const logger = require('../utils/logger');
    const warn = jest.spyOn(logger, 'warn').mockImplementation(() => {});
    for (let i = 0; i < 3; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const { nextCalled } = await runGate(reqDouble({ path: '/api/jobs', headers: {} }));
      expect(nextCalled).toBe(true);
    }
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(/CF-IPCountry absent or invalid in production/);
  });

  test('socket handshake verifies the origin secret when configured', async () => {
    const gate = createSocketCountryGate(service, { secret: 'origin-secret-value' });
    const run = async (headers) => {
      let error = null;
      await gate({ handshake: { headers } }, (err) => { error = err || null; });
      return error;
    };
    // Forged open-country header without the secret is refused.
    const forged = await run({ 'cf-ipcountry': 'US' });
    expect(forged).toBeInstanceOf(Error);
    expect(forged.data).toMatchObject({ code: 'origin_locked' });
    const wrong = await run({ 'cf-ipcountry': 'US', 'x-origin-auth': 'wrong-secret-value' });
    expect(wrong.data).toMatchObject({ code: 'origin_locked' });
    // Correct secret plus open country passes; correct secret plus a
    // closed country still hits the country gate.
    await expect(run({ 'cf-ipcountry': 'US', 'x-origin-auth': 'origin-secret-value' })).resolves.toBeNull();
    const closed = await run({ 'cf-ipcountry': 'DO', 'x-origin-auth': 'origin-secret-value' });
    expect(closed.data).toMatchObject({ code: 'country_unavailable', country: 'DO' });
    // No secret configured: behavior unchanged.
    const openGate = createSocketCountryGate(service, { secret: null });
    let error = null;
    await openGate({ handshake: { headers: { 'cf-ipcountry': 'US' } } }, (err) => { error = err || null; });
    expect(error).toBeNull();
  });

  test('C-4: non-ISO codes are refused with an honest error, EU stays manageable', async () => {
    await expect(service.setCountryAccess({
      code: 'UK', isOpen: false, reason: 'Close the UK', actorId: ACTOR,
    })).rejects.toMatchObject({ code: 'invalid_country_code', status: 400 });
    await expect(service.setCountryAccess({
      code: 'UK', isOpen: false, reason: 'Close the UK', actorId: ACTOR,
    })).rejects.toThrow(/GB/);
    await expect(service.setCountryAccess({
      code: 'ZZ', isOpen: true, reason: 'Typo', actorId: ACTOR,
    })).rejects.toMatchObject({ code: 'invalid_country_code', status: 400 });
    expect(auditRows).toEqual([]);
    const eu = await service.setCountryAccess({
      code: 'EU', isOpen: true, reason: 'Edge emits EU', actorId: ACTOR,
    });
    expect(eu.isOpen).toBe(true);
    await expect(service.isCountryOpen('EU')).resolves.toBe(true);
  });

  test('C-3: a load in flight during an admin change cannot re-cache the pre-change set', async () => {
    let reads = 0;
    let releaseFirst;
    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (text.includes('FROM country_access WHERE is_open')) {
        reads += 1;
        if (reads === 1) {
          // Pre-change set (US only), completing after the invalidation.
          await new Promise((resolve) => { releaseFirst = resolve; });
          return { rows: [{ country_code: 'US' }] };
        }
        return { rows: [{ country_code: 'US' }, { country_code: 'DO' }] };
      }
      return { rows: [], rowCount: 0 };
    });
    service._resetCacheForTests();
    const inFlight = service.isCountryOpen('DO');
    // Admin opens DO and commits while the first load is in flight.
    service.invalidateCache();
    releaseFirst();
    await expect(inFlight).resolves.toBe(false); // this request saw the old set
    // The next request must reload, not serve the re-cached old set.
    await expect(service.isCountryOpen('DO')).resolves.toBe(true);
    expect(reads).toBe(2);
  });
});
