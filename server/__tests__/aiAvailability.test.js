'use strict';

// Item 13 (D-2263): AI availability is verified health, fail closed.
// Configuration alone never makes AI available.

const {
  getAiAvailability,
  peekAiAvailability,
  recordAiCallOutcome,
  resetAiAvailabilityCache,
} = require('../services/aiAvailability');

const ENV = { OLLAMA_URL: 'http://localhost:11434', OLLAMA_MODEL: 'qwen2.5:3b' };

function tagsFetch(models, { ok = true, status = 200 } = {}) {
  return jest.fn(async () => ({
    ok,
    status,
    json: async () => ({ models }),
  }));
}

beforeEach(() => resetAiAvailabilityCache());
afterEach(() => resetAiAvailabilityCache());

test('unconfigured is unavailable and never probes', async () => {
  const fetchImpl = tagsFetch([{ name: 'qwen2.5:3b' }]);
  const result = await getAiAvailability({ env: {}, fetchImpl });
  expect(result.available).toBe(false);
  expect(result.reason).toBe('not_configured');
  expect(fetchImpl).not.toHaveBeenCalled();
});

test('non-allowlisted OLLAMA_URL is unavailable and never probes', async () => {
  const fetchImpl = tagsFetch([{ name: 'qwen2.5:3b' }]);
  const result = await getAiAvailability({ env: { OLLAMA_URL: 'http://evil.example.com:11434' }, fetchImpl });
  expect(result.available).toBe(false);
  expect(fetchImpl).not.toHaveBeenCalled();
});

test('healthy Ollama holding the configured model is available', async () => {
  const fetchImpl = tagsFetch([{ name: 'qwen2.5:3b' }]);
  const result = await getAiAvailability({ env: ENV, fetchImpl });
  expect(result.available).toBe(true);
  expect(fetchImpl).toHaveBeenCalledWith(
    'http://localhost:11434/api/tags',
    expect.objectContaining({ method: 'GET' }),
  );
});

test('reachable Ollama without the configured model is unavailable', async () => {
  const result = await getAiAvailability({ env: ENV, fetchImpl: tagsFetch([{ name: 'llama3:8b' }]) });
  expect(result.available).toBe(false);
  expect(result.reason).toBe('model_missing');
});

test('non-200, malformed, and unreachable all fail closed', async () => {
  let result = await getAiAvailability({ env: ENV, fetchImpl: tagsFetch([], { ok: false, status: 503 }) });
  expect(result.available).toBe(false);

  resetAiAvailabilityCache();
  result = await getAiAvailability({
    env: ENV,
    fetchImpl: jest.fn(async () => ({ ok: true, status: 200, json: async () => { throw new Error('bad json'); } })),
  });
  expect(result.available).toBe(false);

  resetAiAvailabilityCache();
  result = await getAiAvailability({
    env: ENV,
    fetchImpl: jest.fn(async () => { throw new Error('ECONNREFUSED'); }),
  });
  expect(result.available).toBe(false);
  expect(result.reason).toBe('provider_unreachable');
});

test('probe is cached and single-flighted within the TTL', async () => {
  const fetchImpl = tagsFetch([{ name: 'qwen2.5:3b' }]);
  const [a, b] = await Promise.all([
    getAiAvailability({ env: ENV, fetchImpl }),
    getAiAvailability({ env: ENV, fetchImpl }),
  ]);
  expect(a.available).toBe(true);
  expect(b.available).toBe(true);
  await getAiAvailability({ env: ENV, fetchImpl });
  expect(fetchImpl).toHaveBeenCalledTimes(1);
});

test('stale cache re-probes and a provider that died flips unavailable', async () => {
  let now = 1_000_000;
  const clock = () => now;
  let result = await getAiAvailability({ env: ENV, fetchImpl: tagsFetch([{ name: 'qwen2.5:3b' }]), now: clock });
  expect(result.available).toBe(true);
  now += 31_000;
  result = await getAiAvailability({
    env: ENV,
    fetchImpl: jest.fn(async () => { throw new Error('down'); }),
    now: clock,
  });
  expect(result.available).toBe(false);
});

test('peek fails closed when unchecked or stale, serves fresh truth', async () => {
  const fetchImpl = tagsFetch([{ name: 'qwen2.5:3b' }]);
  // Never checked: unavailable even though config is present.
  expect(peekAiAvailability({ env: ENV, fetchImpl }).available).toBe(false);
  // Background probe kicked by peek lands; next peek is truthful.
  await getAiAvailability({ env: ENV, fetchImpl });
  expect(peekAiAvailability({ env: ENV, fetchImpl }).available).toBe(true);
});

test('a failed real call flips availability immediately; success restores it', async () => {
  await getAiAvailability({ env: ENV, fetchImpl: tagsFetch([{ name: 'qwen2.5:3b' }]) });
  expect(peekAiAvailability({ env: ENV }).available).toBe(true);
  recordAiCallOutcome(false, { env: ENV });
  expect(peekAiAvailability({ env: ENV }).available).toBe(false);
  recordAiCallOutcome(true, { env: ENV });
  expect(peekAiAvailability({ env: ENV }).available).toBe(true);
});

test('call outcomes never invent availability when unconfigured', () => {
  recordAiCallOutcome(true, { env: {} });
  expect(peekAiAvailability({ env: {}, fetchImpl: tagsFetch([]) }).available).toBe(false);
});

test('a missing per-locale model fails closed even when English is present', async () => {
  const env = { ...ENV, OLLAMA_MODEL_HT: 'ht-model:3b' };
  let result = await getAiAvailability({ env, fetchImpl: tagsFetch([{ name: 'qwen2.5:3b' }]) });
  expect(result.available).toBe(false);
  expect(result.reason).toBe('model_missing');

  resetAiAvailabilityCache();
  result = await getAiAvailability({
    env,
    fetchImpl: tagsFetch([{ name: 'qwen2.5:3b' }, { name: 'ht-model:3b' }]),
  });
  expect(result.available).toBe(true);
});
