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

  test('health endpoints are the sole exemption', async () => {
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
