'use strict';

/**
 * Persona matrix runner: isolated session per persona, harmless
 * scenarios, permission/money/notification assertions, JSON receipt.
 *
 * Session isolation is structural: each persona gets its own
 * PersonaSession with its own cookie jar and access token; there is
 * no shared jar to leak between personas. The identity scenarios then
 * prove the server agrees each session is who it claims to be.
 */

const { marker, agreementName, personaById } = require('./personas.cjs');
const { assertSafeBaseUrl } = require('./guard.cjs');
const { scenariosForGroups, groupForSlot, validateScenarios } = require('./scenarios.cjs');

class PersonaSession {
  constructor(personaId, fetchImpl) {
    this.personaId = personaId;
    this.fetchImpl = fetchImpl;
    this.cookies = new Map();
    this.accessToken = null;
    this.user = null;
  }

  absorbCookies(headers) {
    const raw = typeof headers.getSetCookie === 'function'
      ? headers.getSetCookie()
      : [headers.get('set-cookie')].filter(Boolean);
    for (const line of raw) {
      const pair = String(line).split(';')[0];
      const eq = pair.indexOf('=');
      if (eq > 0) this.cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
  }

  async request(baseUrl, method, path, body) {
    const headers = { 'x-oxsteed-client': 'native', accept: 'application/json' };
    if (this.accessToken) headers.authorization = `Bearer ${this.accessToken}`;
    if (this.cookies.size > 0) {
      headers.cookie = [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    }
    const csrf = this.cookies.get('oxsteed_csrf') || this.cookies.get('csrf_token');
    if (csrf && method !== 'GET') headers['x-csrf-token'] = decodeURIComponent(csrf);
    let payload;
    if (body !== undefined) {
      headers['content-type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const res = await this.fetchImpl(`${baseUrl}${path}`, {
      method, headers, body: payload, redirect: 'manual',
    });
    this.absorbCookies(res.headers);
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* non-JSON body stays text */ }
    return { status: res.status, text, json };
  }

  async login(baseUrl, { email, password }) {
    const res = await this.request(baseUrl, 'POST', '/api/auth/login', {
      email,
      password,
      termsAgreed: true,
      agreementName: agreementName(this.personaId),
    });
    if (res.status !== 200) {
      throw new Error(`login failed for ${this.personaId}: HTTP ${res.status} ${res.text.slice(0, 200)}`);
    }
    this.accessToken = res.json?.accessToken || res.json?.token || null;
    this.user = res.json?.user || null;
    if (!this.accessToken && this.cookies.size === 0) {
      throw new Error(`login for ${this.personaId} returned no token and no session cookie`);
    }
    return res;
  }
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// "probe for customer" must not match "probe for customer-b".
function containsPersonaProbe(text, runId, personaId) {
  const pattern = new RegExp(
    `${escapeRegExp(marker(runId))} probe for ${escapeRegExp(personaId)}(?![a-z0-9-])`,
  );
  return pattern.test(text);
}

function moneyFingerprint(json) {
  if (!json || typeof json !== 'object') return null;
  const fields = {};
  const walk = (value, path) => {
    if (value === null || typeof value !== 'object') {
      if (/balance|amount|minor|available|held|total/i.test(path)
          && (typeof value === 'number' || /^-?\d+(\.\d+)?$/.test(String(value)))) {
        fields[path] = String(value);
      }
      return;
    }
    for (const [key, child] of Object.entries(value)) walk(child, path ? `${path}.${key}` : key);
  };
  walk(json, '');
  return fields;
}

async function evaluateScenario({ scenario, session, baseUrl, runId, manifestByPersona }) {
  const failures = [];
  const res = await session.request(baseUrl, scenario.method, scenario.path);
  const expect = scenario.expect;

  if (!expect.statusIn.includes(res.status)) {
    failures.push(`status ${res.status} not in [${expect.statusIn.join(', ')}]`);
  }
  if (expect.identityIsActor && res.status === 200) {
    const expected = manifestByPersona[scenario.actor];
    const actualId = res.json?.user?.id || res.json?.id || null;
    const actualEmail = res.json?.user?.email || res.json?.email || null;
    if (expected && actualId !== expected.userId && actualEmail !== expected.email) {
      failures.push(`identity mismatch: session for ${scenario.actor} resolved to ${actualEmail || actualId || 'unknown'}`);
    }
  }
  if (expect.bodyContainsRunMarker && !res.text.includes(marker(runId))) {
    failures.push(`body does not contain run marker ${marker(runId)}`);
  }
  if (expect.bodyNotContainsRunMarker && res.text.includes(marker(runId))) {
    failures.push(`body leaks run marker ${marker(runId)} to ${scenario.actor}`);
  }
  if (expect.bodyContainsPersonaMarker
      && !containsPersonaProbe(res.text, runId, expect.bodyContainsPersonaMarker)) {
    failures.push(`body does not contain probe for ${expect.bodyContainsPersonaMarker}`);
  }
  if (expect.bodyNotContainsPersonaMarker
      && containsPersonaProbe(res.text, runId, expect.bodyNotContainsPersonaMarker)) {
    failures.push(`wrong-person leak: ${scenario.actor} received probe for ${expect.bodyNotContainsPersonaMarker}`);
  }
  if (expect.adminTotpGate && res.status === 403
      && !/totp|two.factor|2fa|enroll/i.test(res.text)) {
    failures.push('admin 403 is not recognizably the TOTP enrollment gate');
  }
  if (expect.moneyUnchanged && res.status === 200) {
    const before = moneyFingerprint(res.json);
    const again = await session.request(baseUrl, 'GET', scenario.path);
    const after = moneyFingerprint(again.json);
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      failures.push(`money fields changed across read-only requests: ${JSON.stringify(before)} -> ${JSON.stringify(after)}`);
    }
  }

  return {
    id: scenario.id,
    group: scenario.group,
    actor: scenario.actor,
    method: scenario.method,
    path: scenario.path,
    status: res.status,
    pass: failures.length === 0,
    failures,
    note: scenario.note,
  };
}

/**
 * Run the matrix. manifest is the seed manifest ({runId, password,
 * personas:[{personaId,userId,email}]}). fetchImpl is injectable for
 * unit tests; production runs use global fetch.
 */
async function runMatrix({
  baseUrl,
  manifest,
  groups = null,
  allowMutations = false,
  env = process.env,
  fetchImpl = globalThis.fetch,
}) {
  const problems = validateScenarios();
  if (problems.length > 0) throw new Error(`invalid scenarios: ${problems.join('; ')}`);
  const target = assertSafeBaseUrl(baseUrl, { env, allowMutations });
  const scenarios = scenariosForGroups(groups);
  for (const s of scenarios) {
    if (s.mutation === true && !allowMutations) {
      throw new Error(`scenario ${s.id} is a mutation; pass --allow-mutations against a local/test target`);
    }
  }
  const cleanBase = String(baseUrl).replace(/\/$/, '');
  const manifestByPersona = Object.fromEntries(
    (manifest.personas || []).map((p) => [p.personaId, p]),
  );

  const sessions = new Map();
  const loginFailures = [];
  for (const s of scenarios) {
    if (sessions.has(s.actor)) continue;
    const session = new PersonaSession(s.actor, fetchImpl);
    sessions.set(s.actor, session);
    if (personaById(s.actor).role === null) continue;
    const entry = manifestByPersona[s.actor];
    if (!entry || !manifest.password) {
      loginFailures.push({ personaId: s.actor, error: 'missing manifest entry or password' });
      continue;
    }
    try {
      await session.login(cleanBase, { email: entry.email, password: manifest.password });
    } catch (err) {
      loginFailures.push({ personaId: s.actor, error: err.message });
    }
  }

  const results = [];
  for (const scenario of scenarios) {
    const session = sessions.get(scenario.actor);
    const loginFailed = loginFailures.some((f) => f.personaId === scenario.actor);
    if (loginFailed) {
      results.push({
        id: scenario.id, group: scenario.group, actor: scenario.actor,
        method: scenario.method, path: scenario.path, status: null,
        pass: false, failures: ['persona login failed; scenario not run'], note: scenario.note,
      });
      continue;
    }
    results.push(await evaluateScenario({
      scenario, session, baseUrl: cleanBase, runId: manifest.runId, manifestByPersona,
    }));
  }

  const passed = results.filter((r) => r.pass).length;
  return {
    runId: manifest.runId,
    baseUrl: cleanBase,
    liveTarget: target.live,
    groups: groups && groups.length > 0 ? groups : 'all',
    startedAt: new Date().toISOString(),
    loginFailures,
    summary: { total: results.length, passed, failed: results.length - passed },
    results,
  };
}

async function cli(argv) {
  const arg = (flag) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : null;
  };
  if (argv.includes('--due-group')) {
    console.log(groupForSlot());
    return;
  }
  const manifestPath = arg('--manifest');
  const baseUrl = arg('--base-url') || process.env.PERSONA_MATRIX_BASE_URL;
  if (!manifestPath || !baseUrl) {
    throw new Error('Usage: node scripts/persona-matrix/runner.cjs --manifest <path> --base-url <url> [--group <name>] [--allow-mutations]');
  }
  const manifest = JSON.parse(require('fs').readFileSync(manifestPath, 'utf8'));
  const group = arg('--group');
  const report = await runMatrix({
    baseUrl,
    manifest,
    groups: group ? [group] : null,
    allowMutations: argv.includes('--allow-mutations'),
  });
  console.log(JSON.stringify(report, null, 2));
  if (report.summary.failed > 0) process.exit(1);
}

if (require.main === module) {
  cli(process.argv.slice(2)).catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

module.exports = { PersonaSession, runMatrix, containsPersonaProbe, moneyFingerprint };
