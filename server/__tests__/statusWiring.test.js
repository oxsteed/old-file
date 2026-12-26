'use strict';

// Status wiring checkpoint gate: honest Unknown, status-only payloads,
// exact-path exemptions, heartbeat honesty, redirect readiness inert
// until cutover. Two-pass review targets: no internals leak, no prefix
// exemption ride-in, no fake green from unconfigured subsystems.

const crypto = require('crypto');
const {
  PROBE_PATHS, probeComponentStatus, createStatusProbeHandler,
  statusPageRedirectTarget, createStatusRedirectMiddleware,
} = require('../services/statusProbes');
const {
  readyComponents, heartbeatConfig, sendHeartbeats,
} = require('../services/statusHeartbeat');
const { isHealthRequest } = require('../middleware/countryAccessGate');
const { EXEMPT_PATHS: originExempt } = require('../middleware/originLock');

// Batch C: the database probe proves applied migrations match the
// release, so the ok pool serves the full expected migration set.
const { expectedMigrationFiles } = require('../services/readinessService');
const okPool = {
  query: jest.fn(async (sql) => (String(sql).includes('_migrations')
    ? { rows: expectedMigrationFiles().map((filename) => ({ filename })) }
    : { rows: [] })),
};
const downPool = { query: jest.fn(async () => { throw new Error('db down at secret-host'); }) };
const fullEnv = {
  STRIPE_SECRET_KEY: 'rk_test_x',
  STRIPE_PUBLISHABLE_KEY: 'pk_test_x',
  DIDIT_MONEY_WORKFLOW_ID: 'wf-money',
  STRIPE_WEBHOOK_SECRET: 'whsec_test_x',
  OXSTEED_CREDIT_LEDGER_HMAC_SECRET: 'x'.repeat(40),
  DIDIT_API_KEY: 'k', DIDIT_WORKFLOW_ID: 'w', GOOGLE_MAPS_API_KEY: 'g',
};

describe('status probe signals', () => {
  test('unconfigured money and verify components are unknown, never ok', async () => {
    for (const id of ['payments', 'credit', 'verify']) {
      await expect(probeComponentStatus(id, { pool: okPool, env: {} })).resolves.toBe('unknown');
    }
  });

  test('configured components prove ok, database failure degrades', async () => {
    for (const id of ['payments', 'credit', 'verify', 'search-maps', 'database']) {
      await expect(probeComponentStatus(id, { pool: okPool, env: fullEnv })).resolves.toBe('ok');
      await expect(probeComponentStatus(id, { pool: downPool, env: fullEnv })).resolves.toBe('degraded');
    }
  });

  test('search without maps key is degraded, not operational', async () => {
    const env = { ...fullEnv };
    delete env.GOOGLE_MAPS_API_KEY;
    await expect(probeComponentStatus('search-maps', { pool: okPool, env })).resolves.toBe('degraded');
  });


  test('payments degrades on broken key shape, not just missing key', async () => {
    const mismatch = { ...fullEnv, STRIPE_PUBLISHABLE_KEY: 'pk_live_x' };
    await expect(probeComponentStatus('payments', { pool: okPool, env: mismatch })).resolves.toBe('degraded');
    const pkInSecret = { ...fullEnv, STRIPE_SECRET_KEY: 'pk_test_x' };
    await expect(probeComponentStatus('payments', { pool: okPool, env: pkInSecret })).resolves.toBe('degraded');
    const noWebhook = { ...fullEnv };
    delete noWebhook.STRIPE_WEBHOOK_SECRET;
    await expect(probeComponentStatus('payments', { pool: okPool, env: noWebhook })).resolves.toBe('degraded');
  });

  test('verify: default base workflow, money tier partial is degraded', async () => {
    const baseOnly = { ...fullEnv };
    delete baseOnly.DIDIT_WORKFLOW_ID;
    delete baseOnly.DIDIT_MONEY_WORKFLOW_ID;
    await expect(probeComponentStatus('verify', { pool: okPool, env: baseOnly })).resolves.toBe('degraded');
    await expect(probeComponentStatus('verify', { pool: okPool, env: { ...baseOnly, DIDIT_MONEY_WORKFLOW_ID: 'm' } })).resolves.toBe('ok');
  });

  test('search-maps ok on AWS Location without Google key', async () => {
    const env = { ...fullEnv, AWS_LOCATION_ACCESS_KEY_ID: 'a', AWS_LOCATION_SECRET_ACCESS_KEY: 'b' };
    delete env.GOOGLE_MAPS_API_KEY;
    await expect(probeComponentStatus('search-maps', { pool: okPool, env })).resolves.toBe('ok');
  });

  test('database claims cache only when Redis is configured and answering', async () => {
    const env = { ...fullEnv, REDIS_URL: 'redis://cache:6379' };
    await expect(probeComponentStatus('database', { pool: okPool, env, redisClient: { ping: async () => 'PONG' } })).resolves.toBe('ok');
    await expect(probeComponentStatus('database', { pool: okPool, env, redisClient: { ping: async () => { throw new Error('down'); } } })).resolves.toBe('degraded');
    await expect(probeComponentStatus('database', { pool: okPool, env, redisClient: null })).resolves.toBe('degraded');
  });

  test('handler payload is status only, no internals', async () => {
    const handler = createStatusProbeHandler({ pool: downPool, env: fullEnv });
    const res = {
      headers: {}, statusCode: null, body: null,
      set(k, v) { this.headers[k] = v; },
      status(c) { this.statusCode = c; return this; },
      json(b) { this.body = b; return this; },
    };
    await handler({ params: { component: 'credit' } }, res);
    expect(res.statusCode).toBe(503);
    expect(res.body).toEqual({ status: 'degraded', component: 'credit' });
    expect(JSON.stringify(res.body)).not.toMatch(/secret-host|db down/);
    const res404 = { ...res, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    await handler({ params: { component: 'nope' } }, res404);
    expect(res404.statusCode).toBe(404);
  });

  test('exact probe paths exempt, prefix ride-ins and POST are not', () => {
    for (const path of PROBE_PATHS) {
      expect(isHealthRequest({ method: 'GET', path })).toBe(true);
      expect(originExempt.has(path)).toBe(true);
    }
    expect(isHealthRequest({ method: 'GET', path: '/api/health/probes/payments/extra' })).toBe(false);
    expect(isHealthRequest({ method: 'POST', path: '/api/health/probes/payments' })).toBe(false);
    expect(isHealthRequest({ method: 'GET', path: '/api/health/deep' })).toBe(false);
  });
});

describe('status heartbeat sender', () => {
  test('idle without secret or URL, sends nothing', async () => {
    expect(heartbeatConfig({})).toBeNull();
    expect(heartbeatConfig({ STATUS_HEARTBEAT_SECRET: 's' })).toBeNull();
    expect(heartbeatConfig({ STATUS_HEARTBEAT_SECRET: 's', STATUS_URL: 'http://status.example.com' })).toBeNull();
    const fetchFn = jest.fn();
    await expect(sendHeartbeats({ env: {}, fetchFn })).resolves.toEqual({ sent: [], skipped: true });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  test('only configured subsystems beat, signatures match Worker contract', async () => {
    expect(readyComponents({})).toEqual(['uploads', 'jobs', 'logistics']);
    expect(readyComponents({ RESEND_API_KEY: 're_x', OXSTEED_MEDIA_LAUNCHED: 'false' }))
      .toEqual(['email-sms', 'jobs', 'logistics']);
    const calls = [];
    const fetchFn = jest.fn(async (url, opts) => { calls.push([url, opts]); return { ok: true, status: 200 }; });
    const env = { STATUS_HEARTBEAT_SECRET: 'shh', STATUS_URL: 'https://status.oxsteed.com/', RESEND_API_KEY: 're_x' };
    const result = await sendHeartbeats({ env, fetchFn, now: () => 1700000000 });
    expect(result.sent).toEqual(['email-sms', 'uploads', 'jobs', 'logistics']);
    const [url, opts] = calls[0];
    expect(url).toBe('https://status.oxsteed.com/api/heartbeat/email-sms');
    const expected = crypto.createHmac('sha256', 'shh').update('email-sms.1700000000').digest('hex');
    expect(opts.headers['x-oxsteed-heartbeat']).toBe(expected);
  });

  test('heartbeat failure never throws into app work', async () => {
    const env = { STATUS_HEARTBEAT_SECRET: 's', STATUS_URL: 'https://status.oxsteed.com' };
    const fetchFn = jest.fn(async () => { throw new Error('status down'); });
    await expect(sendHeartbeats({ env, fetchFn })).resolves.toEqual({ sent: [], skipped: false });
  });
});

describe('redirect readiness without cutover', () => {
  test('inert until a clean https STATUS_PAGE_URL is set', () => {
    expect(statusPageRedirectTarget({})).toBeNull();
    expect(statusPageRedirectTarget({ STATUS_PAGE_URL: 'not a url' })).toBeNull();
    expect(statusPageRedirectTarget({ STATUS_PAGE_URL: 'http://status.oxsteed.com' })).toBeNull();
    expect(statusPageRedirectTarget({ STATUS_PAGE_URL: 'https://user:pass@status.oxsteed.com' })).toBeNull();
    expect(statusPageRedirectTarget({ STATUS_PAGE_URL: 'https://oxsteed.com/status' })).toBeNull();
    expect(statusPageRedirectTarget({ STATUS_PAGE_URL: 'https://status.oxsteed.com' }))
      .toBe('https://status.oxsteed.com/');
  });

  test('middleware passes through when unset, redirects only /status when set', () => {
    const run = (env, method, path) => {
      const out = { next: false, redirected: null };
      createStatusRedirectMiddleware({ env })(
        { method, path },
        { set() {}, redirect(code, target) { out.redirected = [code, target]; } },
        () => { out.next = true; },
      );
      return out;
    };
    expect(run({}, 'GET', '/status').next).toBe(true);
    const env = { STATUS_PAGE_URL: 'https://status.oxsteed.com' };
    expect(run(env, 'GET', '/status').redirected).toEqual([302, 'https://status.oxsteed.com/']);
    expect(run(env, 'POST', '/status').next).toBe(true);
    expect(run(env, 'GET', '/status/extra').next).toBe(true);
  });
});
