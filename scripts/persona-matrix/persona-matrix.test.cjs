'use strict';

/**
 * Persona matrix regression gate. Run: node --test scripts/persona-matrix/persona-matrix.test.cjs
 * Wired into CI beside the isolated Credit fixture tests.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  PERSONAS, REQUIRED_PERSONA_IDS, MARKER_DOMAIN, marker,
  personaEmail, personaUserId, agreementName,
} = require('./personas.cjs');
const { assertDisposableDatabase, assertSafeBaseUrl } = require('./guard.cjs');
const { buildSeedPlan, applySeed, cleanupSeed } = require('./seed.cjs');
const { GROUPS, SCENARIOS, scenariosForGroups, groupForSlot, validateScenarios } = require('./scenarios.cjs');
const { PersonaSession, runMatrix, containsPersonaProbe } = require('./runner.cjs');

const RUN_ID = 'test-run-1';

test('registry covers every required persona plus the wrong-person twin', () => {
  const ids = PERSONAS.map((p) => p.id);
  for (const required of REQUIRED_PERSONA_IDS) assert.ok(ids.includes(required), required);
  assert.ok(ids.includes('customer-b'));
  assert.equal(new Set(ids).size, ids.length, 'persona ids unique');
  assert.equal(PERSONAS.find((p) => p.id === 'guest').role, null);
});

test('seed identities are deterministic, marked, and login-name clean', () => {
  assert.equal(personaUserId(RUN_ID, 'customer'), personaUserId(RUN_ID, 'customer'));
  assert.notEqual(personaUserId(RUN_ID, 'customer'), personaUserId(RUN_ID, 'customer-b'));
  assert.match(personaUserId(RUN_ID, 'customer'), /^[0-9a-f-]{36}$/);
  assert.equal(personaEmail(RUN_ID, 'customer'), `${RUN_ID}.customer@${MARKER_DOMAIN}`);
  // Login signature must match account name: two clean words, no marker.
  for (const p of PERSONAS.filter((x) => x.role)) {
    assert.match(agreementName(p.id), /^[A-Za-z]+ [A-Za-z]+$/);
  }
  assert.throws(() => marker('Bad Run!'), /Invalid persona-matrix run id/);
});

test('database guard fails closed', () => {
  const okEnv = { PERSONA_MATRIX_ALLOW_SEED: '1' };
  assert.deepEqual(
    assertDisposableDatabase('postgres://u:p@127.0.0.1:5432/persona_matrix_test', okEnv),
    { host: '127.0.0.1', port: '5432', database: 'persona_matrix_test' },
  );
  assert.throws(() => assertDisposableDatabase('postgres://u:p@127.0.0.1:5432/persona_matrix_test', {}), /ALLOW_SEED/);
  assert.throws(
    () => assertDisposableDatabase('postgres://u:p@127.0.0.1:5432/persona_matrix_test', { ...okEnv, NODE_ENV: 'production' }),
    /production/,
  );
  assert.throws(() => assertDisposableDatabase('postgres://u:p@db.oxsteed.com:5432/persona_test', okEnv), /oxsteed\.com/);
  assert.throws(() => assertDisposableDatabase('postgres://u:p@db.example.com:5432/persona_test', okEnv), /local\/test/);
  assert.throws(() => assertDisposableDatabase('postgres://u:p@127.0.0.1:5432/oxsteed_prod', okEnv), /disposable/);
});

test('base URL guard: local always, public read-only only with opt-in, mutations never public', () => {
  assert.equal(assertSafeBaseUrl('http://127.0.0.1:3000', { env: {} }).live, false);
  assert.throws(() => assertSafeBaseUrl('https://oxsteed.com', { env: {} }), /ALLOW_LIVE_READONLY/);
  assert.equal(
    assertSafeBaseUrl('https://oxsteed.com', { env: { PERSONA_MATRIX_ALLOW_LIVE_READONLY: '1' } }).live,
    true,
  );
  assert.throws(
    () => assertSafeBaseUrl('https://oxsteed.com', {
      env: { PERSONA_MATRIX_ALLOW_LIVE_READONLY: '1' }, allowMutations: true,
    }),
    /never run against a public host/,
  );
});

test('seed plan is harmless and fully marked', () => {
  const plan = buildSeedPlan(RUN_ID);
  assert.equal(plan.restaurant.status, 'draft', 'seeded restaurant is never orderable');
  assert.equal(plan.station.status, 'pending_training');
  assert.equal(plan.station.bond_minor, 0, 'no money seeded');
  for (const user of plan.users) assert.ok(user.email.endsWith(`@${MARKER_DOMAIN}`));
  for (const n of plan.notifications) assert.ok(n.title.startsWith(marker(RUN_ID)));
  for (const b of plan.businesses) assert.ok(b.business_name.startsWith(marker(RUN_ID)));
  assert.ok(plan.station.name.startsWith(marker(RUN_ID)));
  assert.equal(plan.users.find((u) => u.personaId === 'admin').role, 'admin');
});

// Fake query: information_schema answers from a column map, everything
// else records the statement and returns a row.
function fakeDb(columnsByTable) {
  const statements = [];
  const query = async (sql, params = []) => {
    statements.push({ sql, params });
    if (sql.includes('information_schema.columns')) {
      const cols = columnsByTable[params[0]] || [];
      return { rows: cols.map((column_name) => ({ column_name })), rowCount: cols.length };
    }
    if (sql.startsWith('SELECT id FROM')) return { rows: [], rowCount: 0 };
    if (sql.startsWith('INSERT INTO')) return { rows: [{ id: 42 }], rowCount: 1 };
    if (sql.startsWith('DELETE FROM')) return { rows: [], rowCount: 3 };
    return { rows: [], rowCount: 0 };
  };
  return { query, statements };
}

const FULL_COLUMNS = {
  users: ['id', 'email', 'password_hash', 'first_name', 'last_name', 'role', 'email_verified',
    'is_active', 'totp_enabled', 'preferred_language', 'terms_accepted', 'onboarding_status',
    'onboarding_completed', 'contact_completed', 'profile_completed', 'tier_selected', 'w9_completed'],
  businesses: ['id', 'user_id', 'business_name', 'business_type', 'is_primary', 'is_active'],
  food_restaurants: ['id', 'business_id', 'owner_user_id', 'slug', 'display_name', 'status',
    'address_country', 'timezone', 'currency_code'],
  credit_stations: ['id', 'owner_user_id', 'name', 'country_code', 'tier', 'status', 'bond_minor', 'bond_currency'],
  notifications: ['id', 'user_id', 'type', 'title', 'body', 'data', 'is_read'],
};

test('applySeed seeds every leg and reports linkage skips honestly', async () => {
  const { query, statements } = fakeDb(FULL_COLUMNS);
  const { legs } = await applySeed({ runId: RUN_ID, passwordHash: '$2b$10$fakehashfakehashfakehashfakehashfakehashfakeha', query });
  const byLeg = Object.fromEntries(legs.map((l) => [l.leg, l]));
  assert.equal(byLeg['user:customer'].status, 'seeded');
  assert.equal(byLeg['user:admin'].status, 'seeded');
  assert.equal(byLeg.restaurant.status, 'seeded');
  assert.equal(byLeg.station.status, 'seeded');
  assert.equal(byLeg['notification:runner'].status, 'seeded');
  assert.equal(byLeg['linkage:manager'].status, 'skipped');
  assert.match(byLeg['linkage:manager'].reason, /invite flow/);
  const userInsert = statements.find((s) => s.sql.startsWith('INSERT INTO users'));
  assert.ok(userInsert.sql.includes('totp_enabled'), 'admin seeded without TOTP on purpose');
});

test('applySeed degrades a missing table to a skipped leg, not a crash', async () => {
  const columns = { ...FULL_COLUMNS };
  delete columns.credit_stations;
  const { query } = fakeDb(columns);
  const { legs } = await applySeed({ runId: RUN_ID, passwordHash: 'x', query });
  assert.equal(legs.find((l) => l.leg === 'station').status, 'skipped');
  assert.equal(legs.find((l) => l.leg === 'user:station').status, 'seeded');
});

test('cleanup deletes only marked rows, stations before users', async () => {
  const { query, statements } = fakeDb(FULL_COLUMNS);
  const results = await cleanupSeed({ runId: RUN_ID, query });
  const deletes = statements.filter((s) => s.sql.startsWith('DELETE FROM'));
  assert.deepEqual(
    deletes.map((d) => d.sql.split(' ')[2]),
    ['notifications', 'credit_stations', 'food_restaurants', 'businesses', 'users'],
    'FK-safe order: credit_stations RESTRICTs users',
  );
  for (const d of deletes) {
    assert.ok(d.sql.includes('LIKE $1'), `cleanup scoped by marker: ${d.sql}`);
    assert.ok(
      d.params[0].includes(RUN_ID),
      `cleanup param carries the run id: ${d.params[0]}`,
    );
  }
  assert.ok(deletes.at(-1).params[0].endsWith(`@${MARKER_DOMAIN}`));
  assert.equal(results.every((r) => r.status === 'cleaned'), true);
});

test('scenarios are valid, read-only, and cover every group and persona', () => {
  assert.deepEqual(validateScenarios(), []);
  assert.ok(SCENARIOS.every((s) => s.method === 'GET'), 'shipped matrix never mutates');
  for (const group of GROUPS) assert.ok(scenariosForGroups([group]).length > 0, group);
  const actors = new Set(SCENARIOS.map((s) => s.actor));
  for (const p of PERSONAS) assert.ok(actors.has(p.id), `persona exercised: ${p.id}`);
  assert.throws(() => scenariosForGroups(['nope']), /Unknown persona-matrix group/);
});

test('six-hour rotation is deterministic and cycles all groups', () => {
  const start = new Date('2026-12-22T00:00:00Z').getTime();
  const seen = new Set();
  for (let slot = 0; slot < GROUPS.length; slot += 1) {
    seen.add(groupForSlot(new Date(start + slot * 6 * 60 * 60 * 1000)));
  }
  assert.equal(seen.size, GROUPS.length);
  assert.equal(groupForSlot(new Date(start)), groupForSlot(new Date(start + 60 * 1000)));
});

test('probe matching does not confuse customer with customer-b', () => {
  const text = `${marker(RUN_ID)} probe for customer-b`;
  assert.equal(containsPersonaProbe(text, RUN_ID, 'customer-b'), true);
  assert.equal(containsPersonaProbe(text, RUN_ID, 'customer'), false);
});

function fakeResponse(status, body, cookies = []) {
  return {
    status,
    headers: {
      get: (name) => (name.toLowerCase() === 'set-cookie' ? cookies.join(', ') || null : null),
      getSetCookie: () => cookies,
    },
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  };
}

// Fake server: login issues a per-persona token; /api/auth/me echoes
// the token owner; notifications contain only the owner probe; credit
// account is stable; admin dashboard is TOTP-gated.
function fakeServer({ swapIdentity = false, leakNotification = false, moveMoney = false } = {}) {
  const owners = new Map();
  let creditReads = 0;
  return async (url, options = {}) => {
    const path = new URL(url).pathname;
    const auth = options.headers?.authorization || '';
    const tokenPersona = auth.replace('Bearer token-', '');
    if (path === '/api/auth/login') {
      const { email } = JSON.parse(options.body);
      const personaId = email.split('.')[1].split('@')[0];
      owners.set(personaId, email);
      return fakeResponse(200, {
        success: true, accessToken: `token-${personaId}`,
        user: { id: personaUserId(RUN_ID, personaId), email },
      }, [`oxsteed_access=cookie-${personaId}; Path=/; HttpOnly`]);
    }
    if (path === '/health') return fakeResponse(200, { ok: true });
    if (!tokenPersona || !owners.has(tokenPersona)) return fakeResponse(401, { error: 'unauthorized' });
    if (path === '/api/auth/me') {
      const who = swapIdentity && tokenPersona === 'customer' ? 'customer-b' : tokenPersona;
      return fakeResponse(200, { user: { id: personaUserId(RUN_ID, who), email: owners.get(who) } });
    }
    if (path === '/api/admin/dashboard') {
      return tokenPersona === 'admin'
        ? fakeResponse(403, { error: 'TOTP enrollment required' })
        : fakeResponse(403, { error: 'forbidden' });
    }
    if (path === '/api/notifications') {
      const probeFor = leakNotification && tokenPersona === 'customer' ? 'customer-b' : tokenPersona;
      return fakeResponse(200, { notifications: [{ title: `${marker(RUN_ID)} probe for ${probeFor}` }] });
    }
    if (path === '/api/oxsteed-credit/account') {
      creditReads += 1;
      return fakeResponse(200, { account: { balance_minor: moveMoney ? creditReads : 0 } });
    }
    if (path === '/api/credit-cashback/stations/mine') {
      return fakeResponse(200, {
        stations: tokenPersona === 'station' ? [{ name: `${marker(RUN_ID)} Station` }] : [],
      });
    }
    if (path === '/api/runner/workspaces') return fakeResponse(200, { workspaces: [] });
    return fakeResponse(404, { error: 'not found' });
  };
}

function fakeManifest() {
  return {
    runId: RUN_ID,
    password: 'test-password-not-real',
    personas: PERSONAS.filter((p) => p.role).map((p) => ({
      personaId: p.id, userId: personaUserId(RUN_ID, p.id), email: personaEmail(RUN_ID, p.id),
    })),
  };
}

test('full matrix passes against a well-behaved server', async () => {
  const report = await runMatrix({
    baseUrl: 'http://127.0.0.1:3000', manifest: fakeManifest(), fetchImpl: fakeServer(),
  });
  assert.deepEqual(report.loginFailures, []);
  assert.equal(report.summary.failed, 0, JSON.stringify(report.results.filter((r) => !r.pass), null, 2));
  assert.equal(report.summary.total, SCENARIOS.length);
});

test('identity swap between sessions is caught', async () => {
  const report = await runMatrix({
    baseUrl: 'http://127.0.0.1:3000', manifest: fakeManifest(),
    groups: ['identity'], fetchImpl: fakeServer({ swapIdentity: true }),
  });
  const failed = report.results.filter((r) => !r.pass);
  assert.equal(failed.length, 1);
  assert.equal(failed[0].id, 'identity-customer');
  assert.match(failed[0].failures[0], /identity mismatch/);
});

test('wrong-person notification leak is caught', async () => {
  const report = await runMatrix({
    baseUrl: 'http://127.0.0.1:3000', manifest: fakeManifest(),
    groups: ['notifications'], fetchImpl: fakeServer({ leakNotification: true }),
  });
  const failedIds = report.results.filter((r) => !r.pass).map((r) => r.id);
  assert.ok(failedIds.includes('inbox-wrong-person-customer'));
  assert.ok(failedIds.includes('inbox-own-customer'));
});

test('money moving across read-only requests is caught', async () => {
  const report = await runMatrix({
    baseUrl: 'http://127.0.0.1:3000', manifest: fakeManifest(),
    groups: ['money'], fetchImpl: fakeServer({ moveMoney: true }),
  });
  const failed = report.results.filter((r) => !r.pass);
  assert.ok(failed.length > 0);
  assert.match(failed[0].failures.join(' '), /money fields changed/);
});

test('sessions never share cookies or tokens', async () => {
  const fetchImpl = fakeServer();
  const a = new PersonaSession('customer', fetchImpl);
  const b = new PersonaSession('customer-b', fetchImpl);
  await a.login('http://127.0.0.1:3000', { email: personaEmail(RUN_ID, 'customer'), password: 'x' });
  await b.login('http://127.0.0.1:3000', { email: personaEmail(RUN_ID, 'customer-b'), password: 'x' });
  assert.equal(a.accessToken, 'token-customer');
  assert.equal(b.accessToken, 'token-customer-b');
  assert.equal(a.cookies.get('oxsteed_access'), 'cookie-customer');
  assert.equal(b.cookies.get('oxsteed_access'), 'cookie-customer-b');
});

test('runner refuses a public target without the live-readonly opt-in', async () => {
  await assert.rejects(
    runMatrix({ baseUrl: 'https://oxsteed.com', manifest: fakeManifest(), env: {}, fetchImpl: fakeServer() }),
    /ALLOW_LIVE_READONLY/,
  );
});
