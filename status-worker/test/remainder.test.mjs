import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { MemoryStore } from '../src/store.js';
import { handleRequest } from '../src/index.js';
import { runProbes } from '../src/probes.js';
import { hmacHex } from '../src/crypto.js';
import {
  aggregateRawStates, evaluateSoak, parseVantageRegistry, publicVantages,
} from '../src/vantages.js';
import { normalizePhone, subscribeChannels } from '../src/sms.js';
import { TEMPLATES } from '../public/admin.js';

const KEY = 'test-pii-key-material-0123456789abcdef';
const SMS_ENV = {
  STATUS_PII_KEY: KEY, STATUS_SITE_URL: 'https://status.oxsteed.com',
  TWILIO_ACCOUNT_SID: 'ACtest', TWILIO_AUTH_TOKEN: 'twilio-test-token',
  TWILIO_MESSAGING_SERVICE_SID: 'MGtest',
};

test('vantage registry fails closed to edge only and caps size', () => {
  assert.deepEqual(parseVantageRegistry({}).map((v) => v.id), ['cloudflare-edge']);
  assert.deepEqual(parseVantageRegistry({ STATUS_PROBE_VANTAGES: 'not json' }).map((v) => v.id),
    ['cloudflare-edge']);
  const reg = parseVantageRegistry({
    STATUS_PROBE_VANTAGES: JSON.stringify([
      { id: 'haiti-pap', label: 'Port-au-Prince', region: 'HT' },
      { id: 'cloudflare-edge', label: 'spoof' },
      { id: 'BAD ID!', label: 'bad' },
    ]),
  });
  assert.deepEqual(reg.map((v) => v.id), ['cloudflare-edge', 'haiti-pap']);
});

test('vantage aggregation: majority major, minority partial, unknown never votes', () => {
  assert.equal(aggregateRawStates(['operational', 'major_outage', 'major_outage']), 'major_outage');
  assert.equal(aggregateRawStates(['operational', 'operational', 'major_outage']), 'partial_outage');
  assert.equal(aggregateRawStates(['unknown', 'unknown']), 'unknown');
  assert.equal(aggregateRawStates(['unknown', 'operational']), 'operational');
  assert.equal(aggregateRawStates(['operational', 'degraded']), 'degraded');
  assert.equal(aggregateRawStates([]), 'unknown');
});

test('registered vantage with no fresh report is unknown and stale, not omitted', () => {
  const reg = parseVantageRegistry({
    STATUS_PROBE_VANTAGES: JSON.stringify([{ id: 'haiti-pap', label: 'Port-au-Prince', region: 'HT' }]),
  });
  const views = publicVantages(reg, [{
    vantageId: 'haiti-pap', componentId: 'web', rawState: 'operational',
    at: new Date(Date.now() - 3600e3).toISOString(),
  }]);
  const pap = views.find((v) => v.id === 'haiti-pap');
  assert.equal(pap.state, 'unknown');
  assert.equal(pap.stale, true);
  assert.equal(pap.componentsReporting, 0);
});

test('soak evaluator blocks cutover until seven real days per component', () => {
  const now = new Date('2026-12-22T12:00:00Z');
  const days = (n) => Array.from({ length: n }, (_, i) => ({
    day: new Date(Date.UTC(2026, 11, 22 - i)).toISOString().slice(0, 10),
    checks: 1440, failures: 0,
  }));
  const short = evaluateSoak([{ id: 'web' }, { id: 'api' }],
    { web: days(7), api: days(4) }, now);
  assert.equal(short.ready, false);
  assert.ok(short.blockers.some((b) => b.includes('api: 4 of 7')));
  const full = evaluateSoak([{ id: 'web' }], { web: days(7) }, now);
  assert.equal(full.ready, true);
  assert.equal(full.components[0].coveragePct, 100);
  const empty = evaluateSoak([{ id: 'web' }], {}, now);
  assert.equal(empty.ready, false);
  assert.equal(empty.components[0].historySince, null);
});

test('phone normalization requires E.164, never guesses a country', () => {
  assert.equal(normalizePhone('+1 (555) 010-2030'), '+15550102030');
  assert.equal(normalizePhone('5550102030'), null);
  assert.equal(normalizePhone('+50912345678'), '+50912345678');
  assert.equal(normalizePhone(''), null);
});

test('SMS subscribe double opt-in: code confirms, no plaintext phone stored', async () => {
  const store = new MemoryStore();
  const sent = [];
  const fetchFn = async (url, opts) => {
    sent.push({ url, body: new URLSearchParams(opts.body) });
    return new Response('{}', { status: 201 });
  };
  const res = await handleRequest(new Request('https://status.oxsteed.com/api/subscribe', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ channel: 'sms', phone: '+15550102030', componentIds: ['credit'] }),
  }), SMS_ENV, store, fetchFn);
  assert.equal(res.status, 202);
  assert.ok(!JSON.stringify(store.subscribers).includes('+15550102030'));
  assert.equal(store.subscribers[0].confirmed, false);
  const code = sent[0].body.get('Body').match(/code: (\d{6})/)[1];
  const wrong = await handleRequest(new Request('https://status.oxsteed.com/api/subscribe/confirm-sms', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ phone: '+15550102030', code: '000000' === code ? '111111' : '000000' }),
  }), SMS_ENV, store, fetchFn);
  assert.equal(wrong.status, 400);
  const ok = await handleRequest(new Request('https://status.oxsteed.com/api/subscribe/confirm-sms', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ phone: '+15550102030', code }),
  }), SMS_ENV, store, fetchFn);
  assert.equal(ok.status, 200);
  assert.equal(store.subscribers[0].confirmed, true);
  assert.deepEqual(store.subscribers[0].componentIds, ['credit']);
});

test('SMS subscribe refuses honestly when provider unconfigured', async () => {
  const store = new MemoryStore();
  const res = await handleRequest(new Request('https://status.oxsteed.com/api/subscribe', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ channel: 'sms', phone: '+15550102030' }),
  }), { STATUS_PII_KEY: KEY }, store);
  assert.equal(res.status, 503);
  assert.equal(store.subscribers.length, 0);
  assert.deepEqual(subscribeChannels({ STATUS_PII_KEY: KEY }), { email: false, sms: false });
  assert.deepEqual(subscribeChannels(SMS_ENV), { email: false, sms: true });
});

test('incident notification reaches SMS subscribers with STOP and delete link', async () => {
  const store = new MemoryStore();
  const { encryptPII, blindIndex } = await import('../src/crypto.js');
  await store.saveSubscriber({
    id: 'sub1', blindIndex: await blindIndex(KEY, 'sms:+15550102030'), channel: 'sms',
    phoneCipher: await encryptPII(KEY, '+15550102030', 'subscriber-phone:sub1'),
    confirmed: true, componentIds: [], maintenance: true,
  });
  const sent = [];
  const fetchFn = async (url, opts) => { sent.push(new URLSearchParams(opts.body)); return new Response('{}', { status: 201 }); };
  const { notifySubscribers } = await import('../src/notify.js');
  const out = await notifySubscribers(SMS_ENV, store,
    { subject: 'OxSteed status: API down', text: 'Investigating.', componentIds: ['api'], ref: 'i1' }, fetchFn);
  assert.equal(out.smsSent, 1);
  assert.match(sent[0].get('Body'), /STOP/);
  assert.match(sent[0].get('Body'), /unsubscribe\?token=/);
  assert.equal(store.notifications[0].kind, 'sms');
});

test('signed STOP deletes the number; unsigned STOP changes nothing', async () => {
  const store = new MemoryStore();
  const { encryptPII, blindIndex } = await import('../src/crypto.js');
  await store.saveSubscriber({
    id: 'sub1', blindIndex: await blindIndex(KEY, 'sms:+15550102030'), channel: 'sms',
    phoneCipher: await encryptPII(KEY, '+15550102030', 'subscriber-phone:sub1'),
    confirmed: true, componentIds: [],
  });
  const url = 'https://status.oxsteed.com/api/sms/inbound';
  const params = { From: '+15550102030', Body: 'STOP' };
  const unsigned = await handleRequest(new Request(url, {
    method: 'POST', body: new URLSearchParams(params),
  }), SMS_ENV, store);
  assert.equal(unsigned.status, 403);
  assert.ok(store.subscribers[0].phoneCipher);
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join('');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(SMS_ENV.TWILIO_AUTH_TOKEN),
    { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const sig = btoa(String.fromCharCode(...new Uint8Array(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data)))));
  const signed = await handleRequest(new Request(url, {
    method: 'POST', body: new URLSearchParams(params),
    headers: { 'x-twilio-signature': sig },
  }), SMS_ENV, store);
  assert.equal(signed.status, 200);
  assert.equal(store.subscribers[0].phoneCipher, null);
  assert.equal(store.subscribers[0].confirmed, false);
});

test('external probe report needs registry, signature, and non-heartbeat component', async () => {
  const store = new MemoryStore();
  const env = {
    STATUS_PROBE_SECRET: 'probe-secret',
    STATUS_PROBE_VANTAGES: JSON.stringify([{ id: 'haiti-pap', label: 'Port-au-Prince', region: 'HT' }]),
  };
  const report = async (vantageId, componentId, rawState, secret = 'probe-secret') => {
    const ts = Math.floor(Date.now() / 1000);
    return handleRequest(new Request('https://status.oxsteed.com/api/probe-report', {
      method: 'POST', headers: {
        'content-type': 'application/json', 'x-oxsteed-timestamp': String(ts),
        'x-oxsteed-probe': await hmacHex(secret, `${vantageId}.${componentId}.${rawState}.${ts}`),
      },
      body: JSON.stringify({ vantageId, componentId, rawState, latencyMs: 120 }),
    }), env, store);
  };
  assert.equal((await report('haiti-pap', 'web', 'major_outage')).status, 200);
  assert.equal((await report('invented-region', 'web', 'operational')).status, 404);
  assert.equal((await report('haiti-pap', 'jobs', 'operational')).status, 404);
  assert.equal((await report('haiti-pap', 'web', 'operational', 'wrong')).status, 401);
  assert.equal(store.vantageReports.length, 1);
});

test('failing minority vantage makes component partial, not green or major', async () => {
  const store = new MemoryStore();
  const env = {
    STATUS_PROBE_VANTAGES: JSON.stringify([
      { id: 'haiti-pap', label: 'Port-au-Prince', region: 'HT' },
      { id: 'us-east', label: 'US East', region: 'US' },
    ]),
  };
  await store.saveVantageReport({ vantageId: 'haiti-pap', componentId: 'web', rawState: 'major_outage', at: new Date().toISOString() });
  await store.saveVantageReport({ vantageId: 'us-east', componentId: 'web', rawState: 'operational', at: new Date().toISOString() });
  const okFetch = async () => new Response('OxSteed', { status: 200 });
  let comps;
  for (let i = 0; i < 3; i += 1) comps = await runProbes(env, store, { fetchFn: okFetch });
  const web = comps.find((c) => c.id === 'web');
  assert.equal(web.state, 'partial_outage');
  assert.equal(web.vantageStates['haiti-pap'], 'major_outage');
});

test('snapshot exposes vantages, channels, and soak blockers honestly', async () => {
  const store = new MemoryStore();
  const res = await handleRequest(
    new Request('https://status.oxsteed.com/api/v2/snapshot.json'), {}, store);
  const snap = await res.json();
  assert.equal(snap.vantages.length, 1);
  assert.equal(snap.vantages[0].id, 'cloudflare-edge');
  assert.equal(snap.vantages[0].state, 'unknown');
  assert.deepEqual(snap.channels, { email: false, sms: false });
  assert.equal(snap.soak.ready, false);
  assert.ok(snap.soak.blockers.length >= 12);
  assert.ok(snap.components[0].probeLocation);
});

test('retention prune expires raw samples and ancient rollups only', async () => {
  const store = new MemoryStore();
  store.samples.push(
    { componentId: 'web', ok: true, rawState: 'operational', checkedAt: '2026-01-01T00:00:00Z' },
    { componentId: 'web', ok: true, rawState: 'operational', checkedAt: new Date().toISOString() },
  );
  store.rollups.push(
    { componentId: 'web', day: '2024-01-01', checks: 10, failures: 0 },
    { componentId: 'web', day: new Date().toISOString().slice(0, 10), checks: 10, failures: 0 },
  );
  const out = await store.prune();
  assert.equal(out.samplesPruned, 1);
  assert.equal(store.samples.length, 1);
  assert.equal(store.rollups.length, 1);
});

async function adminEnv(store) {
  const keyPair = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
  jwk.kid = 'test-key';
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${b64({ alg: 'RS256', kid: 'test-key' })}.${b64({ email: 'emile@example.com', aud: 'test-aud', exp: Math.floor(Date.now() / 1000) + 3600 })}`;
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', keyPair.privateKey, new TextEncoder().encode(unsigned));
  const jwt = `${unsigned}.${Buffer.from(sig).toString('base64url')}`;
  const env = {
    STATUS_ADMIN_OWNERS: 'emile@example.com', STATUS_ADMIN_COMMANDERS: 'second@example.com',
    ACCESS_TEAM_DOMAIN: 'team.example.com', ACCESS_AUD: 'test-aud',
  };
  const fetchFn = async () => new Response(JSON.stringify({ keys: [jwk] }),
    { headers: { 'content-type': 'application/json' } });
  const call = (path, method = 'GET', body) => handleRequest(new Request(`https://status.oxsteed.com${path}`, {
    method, headers: { 'cf-access-jwt-assertion': jwt, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }), env, store, fetchFn);
  return { env, call };
}

test('admin overview, draft confirm/dismiss, maintenance cancel, audit visible', async () => {
  const store = new MemoryStore();
  await store.saveIncident({
    id: 'draft1', title: 'Major outage: Web app', status: 'investigating', severity: 'major',
    autoDraft: true, componentIds: ['web'], startedAt: new Date().toISOString(),
    updates: [{ at: new Date().toISOString(), status: 'investigating', body: 'Automated detection.', author: 'status-probes' }],
  });
  await store.saveMaintenance({
    id: 'm1', title: 'Upgrade', description: '', componentIds: ['web'],
    startsAt: new Date(Date.now() + 3600e3).toISOString(),
    endsAt: new Date(Date.now() + 7200e3).toISOString(),
  });
  const { call } = await adminEnv(store);
  const overview = await (await call('/api/admin/overview')).json();
  assert.equal(overview.incidents.length, 1);
  assert.equal(overview.soak.ready, false);
  assert.equal(overview.vantages[0].id, 'cloudflare-edge');
  assert.ok('confirmedSms' in overview.subscribers);
  // Confirming without human words is refused.
  assert.equal((await call('/api/admin/incidents/draft1/confirm-draft', 'POST', {})).status, 400);
  const confirmed = await call('/api/admin/incidents/draft1/confirm-draft', 'POST',
    { body: 'We see it and are on it.' });
  assert.equal(confirmed.status, 200);
  assert.equal(store.incidents[0].autoDraft, false);
  assert.equal(store.incidents[0].updates[0].author, 'emile@example.com');
  const cancelled = await call('/api/admin/maintenance/m1/cancel', 'POST', {});
  assert.equal(cancelled.status, 200);
  assert.ok(store.maintenance[0].cancelledAt);
  const after = await (await call('/api/admin/overview')).json();
  assert.ok(after.audit.some((a) => a.action === 'incident.confirm-draft'));
  assert.ok(after.audit.some((a) => a.action === 'maintenance.cancel'));
});

test('admin templates exist in five locales; manual ID entry deleted', async () => {
  assert.deepEqual(Object.keys(TEMPLATES).sort(), ['ar', 'en', 'es', 'fr', 'ht']);
  const adminHtml = await readFile(new URL('../public/admin.html', import.meta.url), 'utf8');
  assert.ok(!adminHtml.includes('Incident ID<input'));
  assert.ok(adminHtml.includes('incident-select'));
  assert.ok(adminHtml.includes('threshold-form'));
  const indexHtml = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.ok(indexHtml.includes('subscribe-channel-sms'));
  assert.ok(indexHtml.includes('id="vantages"'));
});
