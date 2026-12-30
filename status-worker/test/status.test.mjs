import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyStale, badgeSvg, deriveHeadline, latencyStats, nextComponentState, uptimeBars } from '../src/status.js';
import { decryptPII, encryptPII } from '../src/crypto.js';
import { MemoryStore } from '../src/store.js';
import { runProbes } from '../src/probes.js';
import { handleRequest } from '../src/index.js';
import { LOCALES } from '../public/app.js';

const KEY = 'test-pii-key-material-0123456789abcdef';

test('headline never overclaims and stale means unknown', () => {
  const comps = [{ id: 'web', name: 'Web app', state: 'operational' }];
  assert.equal(deriveHeadline(comps).title, 'Core systems operational');
  assert.equal(deriveHeadline(comps, { stale: true }).state, 'unknown');
  const { stale, components } = applyStale(comps, new Date(Date.now() - 4 * 60_000).toISOString());
  assert.equal(stale, true);
  assert.equal(components[0].state, 'unknown');
  assert.match(badgeSvg('unknown'), /unknown/);
});

test('flap damping needs three confirming checks both ways', () => {
  let s = { state: 'unknown', streak: 0, pending: null };
  s = nextComponentState(s, 'operational'); assert.equal(s.state, 'unknown');
  s = nextComponentState(s, 'operational'); assert.equal(s.state, 'unknown');
  s = nextComponentState(s, 'operational'); assert.equal(s.state, 'operational');
  s = nextComponentState(s, 'major_outage'); assert.equal(s.state, 'operational');
});

test('percentiles and honest uptime bars', () => {
  assert.deepEqual(latencyStats([100, 200, 300, 400]), { p50: 200, p95: 400, p99: 400, samples: 4 });
  const { bars, uptime90d } = uptimeBars([{ day: new Date().toISOString().slice(0, 10), checks: 100, failures: 1 }]);
  assert.equal(bars.length, 90);
  assert.equal(bars[0].state, 'no_data');
  assert.equal(uptime90d, 99);
});

test('subscriber PII encrypts with AAD and decrypts only with right purpose', async () => {
  const ct = await encryptPII(KEY, 'person@example.com', 'subscriber-email');
  assert.ok(!ct.includes('person@example.com'));
  assert.equal(await decryptPII(KEY, ct, 'subscriber-email'), 'person@example.com');
  await assert.rejects(decryptPII(KEY, ct, 'webhook-email'));
});

test('tunnel-stopped drill: origin down, worker still serves honest status', async () => {
  const store = new MemoryStore();
  const originDown = async () => { throw new Error('tunnel stopped'); };
  for (let i = 0; i < 3; i += 1) await runProbes({}, store, { fetchFn: originDown });
  const res = await handleRequest(new Request('https://status.oxsteed.com/api/v2/status.json'), {}, store);
  const data = await res.json();
  assert.equal(res.status, 200);
  assert.notEqual(data.headline.state, 'operational');
  const badge = await (await handleRequest(new Request('https://status.oxsteed.com/badge.svg'), {}, store)).text();
  assert.ok(!badge.includes('>operational<'));
});

test('subscribe double opt-in stores no plaintext email', async () => {
  const store = new MemoryStore();
  const sent = [];
  const fetchFn = async (_url, opts) => { sent.push(JSON.parse(opts.body)); return new Response('{}', { status: 200 }); };
  const env = { STATUS_PII_KEY: KEY, RESEND_API_KEY: 'test', STATUS_SITE_URL: 'https://status.oxsteed.com' };
  const res = await handleRequest(new Request('https://status.oxsteed.com/api/subscribe', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'Person@Example.com' }),
  }), env, store, fetchFn);
  assert.equal(res.status, 202);
  assert.ok(!JSON.stringify(store.subscribers).includes('person@example.com'));
  const token = sent[0].text.match(/token=([\w-]+)/)[1];
  const confirm = await handleRequest(new Request(`https://status.oxsteed.com/confirm?token=${token}`, { method: 'POST' }), env, store);
  assert.equal(confirm.status, 200);
  assert.equal(store.subscribers[0].confirmed, true);
});

test('admin requires verified Access JWT and incident lifecycle notifies', async () => {
  const store = new MemoryStore();
  const keyPair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
  jwk.kid = 'test-key';
  const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const unsigned = `${b64({ alg: 'RS256', kid: 'test-key' })}.${b64({ email: 'emile@example.com', aud: 'test-aud', exp: Math.floor(Date.now() / 1000) + 3600 })}`;
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', keyPair.privateKey, new TextEncoder().encode(unsigned));
  const jwt = `${unsigned}.${Buffer.from(sig).toString('base64url')}`;
  const env = { STATUS_ADMIN_OWNERS: 'emile@example.com', ACCESS_TEAM_DOMAIN: 'team.example.com', ACCESS_AUD: 'test-aud' };
  const jwksFetch = async () => new Response(JSON.stringify({ keys: [jwk] }), { headers: { 'content-type': 'application/json' } });
  const denied = await handleRequest(new Request('https://status.oxsteed.com/api/admin/incidents', {
    method: 'POST', headers: { 'cf-access-authenticated-user-email': 'emile@example.com' }, body: '{}',
  }), env, store, jwksFetch);
  assert.equal(denied.status, 403);
  const created = await handleRequest(new Request('https://status.oxsteed.com/api/admin/incidents', {
    method: 'POST', headers: { 'cf-access-jwt-assertion': jwt, 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'API degraded', body: 'Investigating now.', componentIds: ['api'] }),
  }), env, store, jwksFetch);
  assert.equal(created.status, 201);
  assert.equal(store.auditLog.length, 1);
});

test('five locales complete with RTL Arabic keys', () => {
  const enKeys = Object.keys(LOCALES.en).sort();
  for (const loc of ['es', 'fr', 'ht', 'ar']) assert.deepEqual(Object.keys(LOCALES[loc]).sort(), enKeys);
});

test('maintenance notifications fire once per phase', async () => {
  const { maintenanceNotifications } = await import('../src/index.js');
  const store = new MemoryStore();
  const now = new Date();
  await store.saveMaintenance({ id: 'm1', title: 'DB upgrade', description: '', componentIds: ['database'],
    startsAt: new Date(now.getTime() + 3600e3).toISOString(), endsAt: new Date(now.getTime() + 7200e3).toISOString() });
  await maintenanceNotifications({}, store, now);
  await maintenanceNotifications({}, store, now);
  assert.ok(store.maintenance[0].notified.before24h);
  assert.equal(store.notifications.filter((n) => n.kind === 'webhook').length, 0);
});


test('stale KV snapshot never renders green when store fails', async () => {
  const store = new MemoryStore();
  await store.publishSnapshot({
    headline: { state: 'operational', title: 'Core systems operational', scope: 'x' },
    stale: false, updatedAt: new Date(Date.now() - 3600e3).toISOString(),
    generatedAt: new Date(Date.now() - 3600e3).toISOString(),
    components: [{ id: 'web', name: 'Web app', state: 'operational' }],
    incidents: [], recentIncidents: [], maintenance: [],
  });
  store.getComponents = async () => { throw new Error('d1 down'); };
  const data = await (await handleRequest(new Request('https://status.oxsteed.com/api/v2/status.json'), {}, store)).json();
  assert.equal(data.stale, true);
  assert.equal(data.headline.state, 'unknown');
});

test('resubscribe after unsubscribe restores cipher and preferences', async () => {
  const store = new MemoryStore();
  const sent = [];
  const fetchFn = async (_u, opts) => { sent.push(JSON.parse(opts.body)); return new Response('{}', { status: 200 }); };
  const env = { STATUS_PII_KEY: KEY, RESEND_API_KEY: 'test', STATUS_SITE_URL: 'https://status.oxsteed.com' };
  const subscribe = () => handleRequest(new Request('https://status.oxsteed.com/api/subscribe', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'a@example.com', componentIds: ['credit'], maintenance: false }),
  }), env, store, fetchFn);
  await subscribe();
  let token = sent.at(-1).text.match(/token=([\w-]+)/)[1];
  await handleRequest(new Request(`https://status.oxsteed.com/confirm?token=${token}`, { method: 'POST' }), env, store);
  const { hmacHex } = await import('../src/crypto.js');
  const unsub = `${store.subscribers[0].id}.${await hmacHex(KEY, `unsubscribe:${store.subscribers[0].id}`)}`;
  await handleRequest(new Request(`https://status.oxsteed.com/unsubscribe?token=${unsub}`, { method: 'POST' }), env, store);
  assert.equal(store.subscribers[0].emailCipher, null);
  await subscribe();
  token = sent.at(-1).text.match(/token=([\w-]+)/)[1];
  await handleRequest(new Request(`https://status.oxsteed.com/confirm?token=${token}`, { method: 'POST' }), env, store);
  assert.equal(store.subscribers[0].confirmed, true);
  assert.ok(store.subscribers[0].emailCipher);
  assert.deepEqual(store.subscribers[0].componentIds, ['credit']);
  assert.equal(store.subscribers[0].maintenance, false);
});

test('public incidents strip admin author and hide auto drafts', async () => {
  const store = new MemoryStore();
  await store.saveIncident({ id: 'i1', title: 'T', status: 'investigating', startedAt: new Date().toISOString(), componentIds: [], updates: [{ at: new Date().toISOString(), status: 'investigating', body: 'b', author: 'emile@example.com' }] });
  await store.saveIncident({ id: 'i2', title: 'Draft', status: 'investigating', autoDraft: true, startedAt: new Date().toISOString(), componentIds: [], updates: [] });
  const data = await (await handleRequest(new Request('https://status.oxsteed.com/api/v2/incidents.json'), {}, store)).json();
  assert.equal(data.incidents.length, 1);
  assert.ok(!JSON.stringify(data).includes('emile@example.com'));
});


test('confirmed subscriber preferences cannot be hijacked without confirmation', async () => {
  const store = new MemoryStore();
  const sent = [];
  const fetchFn = async (_u, opts) => { sent.push(JSON.parse(opts.body)); return new Response('{}', { status: 200 }); };
  const env = { STATUS_PII_KEY: KEY, RESEND_API_KEY: 'test', STATUS_SITE_URL: 'https://status.oxsteed.com' };
  const post = (componentIds) => handleRequest(new Request('https://status.oxsteed.com/api/subscribe', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'victim@example.com', componentIds, maintenance: true }),
  }), env, store, fetchFn);
  await post(['credit']);
  const token = sent.at(-1).text.match(/token=([\w-]+)/)[1];
  await handleRequest(new Request(`https://status.oxsteed.com/confirm?token=${token}`, { method: 'POST' }), env, store);
  await post(['web']);
  assert.deepEqual(store.subscribers[0].componentIds, ['credit']);
});


test('overnight maintenance with no sample details retains final-day failures', async () => {
  const { componentExtras } = await import('../src/probes.js');
  const store = new MemoryStore();
  const end = new Date(); end.setUTCHours(1, 0, 0, 0);
  const start = new Date(end.getTime() - 26 * 3600e3); // 23:00 two days prior
  await store.saveMaintenance({ id: 'm-over', title: 'Overnight', componentIds: ['web'],
    startsAt: start.toISOString(), endsAt: end.toISOString(),
    announcedAt: new Date(start.getTime() - 96 * 3600e3).toISOString() });
  store.rollups.push({ componentId: 'web', day: end.toISOString().slice(0, 10), checks: 100, failures: 50 });
  const extras = await componentExtras(store, 'web');
  const bar = extras.bars.find((b) => b.day === end.toISOString().slice(0, 10));
  assert.equal(bar.state, 'outage');
  assert.equal(bar.maintenanceUnadjusted, true);
  assert.equal(extras.uptime90d, 50);
});

test('wired probe defaults cover payments credit verify search database', async () => {
  const { COMPONENTS } = await import('../src/components.js');
  const byId = Object.fromEntries(COMPONENTS.map((c) => [c.id, c]));
  for (const id of ['payments', 'credit', 'verify', 'search-maps', 'database']) {
    assert.match(byId[id].defaultUrl, new RegExp(`/api/health/probes/${id}$`));
  }
  assert.ok(!JSON.stringify(COMPONENTS).includes('/api/health/deep'));
});

test('probe payload unknown stays unknown, degraded stays degraded', async () => {
  const { probeHttp } = await import('../src/probes.js');
  const reply = (status, body) => async () => new Response(JSON.stringify(body), { status });
  assert.equal((await probeHttp('https://x', { fetchFn: reply(503, { status: 'unknown' }) })).rawState, 'unknown');
  assert.equal((await probeHttp('https://x', { fetchFn: reply(503, { status: 'degraded' }) })).rawState, 'degraded');
  assert.equal((await probeHttp('https://x', { fetchFn: reply(200, { status: 'ok' }) })).rawState, 'operational');
  assert.equal((await probeHttp('https://x', { fetchFn: reply(503, {}) })).rawState, 'major_outage');
});

test('heartbeat proves heartbeat components only, never web or payments', async () => {
  const { hmacHex } = await import('../src/crypto.js');
  const store = new MemoryStore();
  const env = { STATUS_HEARTBEAT_SECRET: 'hb-test-secret' };
  const beat = async (id) => {
    const ts = Math.floor(Date.now() / 1000);
    return handleRequest(new Request(`https://status.oxsteed.com/api/heartbeat/${id}`, {
      method: 'POST',
      headers: {
        'x-oxsteed-timestamp': String(ts),
        'x-oxsteed-heartbeat': await hmacHex(env.STATUS_HEARTBEAT_SECRET, `${id}.${ts}`),
      },
    }), env, store);
  };
  assert.equal((await beat('jobs')).status, 200);
  assert.equal((await beat('web')).status, 404);
  assert.equal((await beat('payments')).status, 404);
  assert.equal((await beat('api')).status, 404);
});

test('refresh failure makes recent cached components and vantage state unknown', async () => {
  const store = new MemoryStore();
  const updatedAt = new Date(Date.now() - 45_000).toISOString();
  const generatedAt = updatedAt;
  await store.publishSnapshot({ updatedAt, generatedAt, components: [{ id: 'web', name: 'Web', state: 'operational', vantageStates: { edge: 'operational' } }],
    vantages: [{ id: 'edge', state: 'operational' }] });
  store.getComponents = async () => { throw new Error('store unavailable'); };
  const response = await handleRequest(new Request('https://status.oxsteed.com/api/v2/snapshot.json'), {}, store);
  const snapshot = await response.json();
  assert.equal(snapshot.stale, true);
  assert.equal(snapshot.headline.state, 'unknown');
  assert.equal(snapshot.components[0].state, 'unknown');
  assert.equal(snapshot.components[0].lastKnownState, 'operational');
  assert.equal(snapshot.components[0].lastKnownAt, updatedAt);
  assert.equal(snapshot.components[0].vantageStates.edge, 'unknown');
  assert.equal(snapshot.vantages[0].state, 'unknown');
});

test('maintenance excludes only in-window samples including exclusive midnight end', async () => {
  const { componentExtras } = await import('../src/probes.js');
  const store = new MemoryStore();
  const now = new Date('2026-12-30T02:00:00Z');
  await store.saveMaintenance({ id: 'm', componentIds: ['web'], startsAt: '2026-12-29T23:55:00.000Z',
    endsAt: '2026-12-30T00:00:00.000Z', announcedAt: '2026-12-25T00:00:00.000Z' });
  for (const [checkedAt, ok] of [
    ['2026-12-29T23:54:00.000Z', false], ['2026-12-29T23:56:00.000Z', false],
    ['2026-12-29T23:59:00.000Z', true], ['2026-12-30T00:00:00.000Z', false],
    ['2026-12-30T00:01:00.000Z', true],
  ]) await store.addSample({ componentId: 'web', checkedAt, ok, rawState: ok ? 'operational' : 'major_outage' });
  const { bars, uptime90d } = await componentExtras(store, 'web', now);
  assert.equal(bars.at(-2).checks, 1);
  assert.equal(bars.at(-2).failures, 1);
  assert.equal(bars.at(-1).checks, 2);
  assert.equal(bars.at(-1).maintenance, undefined);
  assert.equal(uptime90d, 33.33);
});

test('human confirmation/dismissal does not repeat one outage; recovery allows new draft', async () => {
  const { ensureMajorOutageDraft } = await import('../src/index.js');
  const store = new MemoryStore();
  const outage = { id: 'web', name: 'Web', state: 'major_outage', majorOutageStartedAt: '2026-12-29T00:00:00Z' };
  await ensureMajorOutageDraft(store, [outage]);
  const first = store.incidents[0];
  await store.saveIncident({ ...first, autoDraft: false });
  await ensureMajorOutageDraft(store, [outage]);
  await store.saveIncident({ ...first, autoDraft: false, dismissed: true, status: 'resolved' });
  await ensureMajorOutageDraft(store, [outage]);
  assert.equal(store.incidents.length, 1);
  await ensureMajorOutageDraft(store, [{ ...outage, state: 'operational' }]);
  await ensureMajorOutageDraft(store, [{ ...outage, majorOutageStartedAt: '2026-12-30T00:00:00Z' }]);
  assert.equal(store.incidents.length, 2);
});
