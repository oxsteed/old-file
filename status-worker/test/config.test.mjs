import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { validateStatusWorkerConfig } from '../scripts/validate-config.mjs';
import { MemoryStore } from '../src/store.js';
import worker, { handleRequest, maintenanceNotifications } from '../src/index.js';
import { runProbes } from '../src/probes.js';
import { notifySubscribers, sendEmail } from '../src/notify.js';

const wranglerToml = await readFile(new URL('../wrangler.toml', import.meta.url), 'utf8');
const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');
const previewEnv = {
  STATUS_ENVIRONMENT: 'preview',
  STATUS_PREVIEW_READ_ONLY: 'true',
  STATUS_PII_KEY: 'must-not-be-used',
  RESEND_API_KEY: 'must-not-be-used',
};

test('Wrangler config is production-complete and preview fail-closed', () => {
  assert.deepEqual(validateStatusWorkerConfig(wranglerToml, readme), []);
});

test('config gate rejects placeholders, production preview bindings, and copied identity', () => {
  assert.ok(validateStatusWorkerConfig(
    wranglerToml.replace('03fa0036-03a8-440c-9fea-435968078e36', 'REPLACE_WITH_D1_DATABASE_ID'),
    readme,
  ).some((error) => error.includes('placeholder')));

  assert.ok(validateStatusWorkerConfig(
    `${wranglerToml}\n[[previews.d1_databases]]\nbinding = "STATUS_DB"\ndatabase_name = "oxsteed-status"\ndatabase_id = "03fa0036-03a8-440c-9fea-435968078e36"\n`,
    readme,
  ).length > 0);

  assert.ok(validateStatusWorkerConfig(
    wranglerToml.replace(
      '[previews.vars]\nSTATUS_ENVIRONMENT = "preview"',
      '[previews.vars]\nSTATUS_ENVIRONMENT = "preview"\nSTATUS_ADMIN_OWNERS = "emilejeanphilippefr@gmail.com"',
    ),
    readme,
  ).length > 0);
});

test('preview serves honest Unknown state and refuses every mutation', async () => {
  const store = new MemoryStore();
  const status = await handleRequest(
    new Request('https://preview.example/api/v2/status.json'),
    previewEnv,
    store,
  );
  assert.equal(status.status, 200);
  assert.equal((await status.json()).headline.state, 'unknown');

  for (const path of ['/api/subscribe', '/api/webhooks', '/api/heartbeat/web', '/api/admin/incidents']) {
    const response = await handleRequest(
      new Request(`https://preview.example${path}`, { method: 'POST', body: '{}' }),
      previewEnv,
      store,
    );
    assert.equal(response.status, 403, path);
  }
  assert.equal(store.subscribers.length, 0);
  assert.equal(store.incidents.length, 0);
});

test('preview never probes, notifies, or sends email', async () => {
  const store = new MemoryStore();
  let fetches = 0;
  const fetchFn = async () => {
    fetches += 1;
    return new Response('{}', { status: 200 });
  };

  const components = await runProbes(previewEnv, store, { fetchFn });
  assert.ok(components.every((component) => component.state === 'unknown'));
  assert.equal(store.samples.length, 0);

  await store.saveMaintenance({
    id: 'preview-maintenance',
    title: 'Preview maintenance',
    componentIds: ['web'],
    startsAt: new Date(Date.now() - 1000).toISOString(),
    endsAt: new Date(Date.now() + 3600_000).toISOString(),
  });
  await maintenanceNotifications(previewEnv, store, new Date(), fetchFn);
  assert.equal(store.maintenance[0].notified, undefined);

  assert.deepEqual(
    await notifySubscribers(previewEnv, store, { subject: 'x', text: 'y' }, fetchFn),
    { subscribers: 0, sent: 0, smsSent: 0, webhooks: 0 },
  );
  assert.deepEqual(
    await sendEmail(previewEnv, { to: 'a@example.com', subject: 'x', text: 'y' }, fetchFn),
    { sent: false, reason: 'preview_read_only' },
  );
  assert.equal(fetches, 0);
});


test('config gate rejects preview bindings before previews header and quoted secrets', () => {
  const prodBindingFirst = `[[previews.d1_databases]]\nbinding = "STATUS_DB"\ndatabase_name = "oxsteed-status"\ndatabase_id = "03fa0036-03a8-440c-9fea-435968078e36"\n\n${wranglerToml}`;
  assert.ok(validateStatusWorkerConfig(prodBindingFirst, readme).length > 0);
  assert.ok(validateStatusWorkerConfig(
    wranglerToml.replace('ACCESS_AUD = ""', '"RESEND_API_KEY" = "must-not-commit"\nACCESS_AUD = ""'),
    readme,
  ).length > 0);
  assert.ok(validateStatusWorkerConfig(
    wranglerToml.replace('preview_urls = false', 'preview_urls = true'),
    readme,
  ).length > 0);
});

test('preview admin GET, OPTIONS, scheduled, and indexing fail closed', async () => {
  const store = new MemoryStore();
  const admin = await handleRequest(
    new Request('https://preview.example/api/admin/me'),
    previewEnv,
    store,
  );
  assert.equal(admin.status, 403);
  assert.equal(admin.headers.get('x-robots-tag'), 'noindex');

  const options = await handleRequest(
    new Request('https://preview.example/api/subscribe', { method: 'OPTIONS' }),
    previewEnv,
    store,
  );
  assert.equal(options.headers.get('access-control-allow-methods'), 'GET,HEAD');

  let waited = false;
  await worker.scheduled({}, previewEnv, { waitUntil: () => { waited = true; } });
  assert.equal(waited, false);
});
