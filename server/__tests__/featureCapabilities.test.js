'use strict';

// Regression test: the Ask AI buttons on the Learn page dispatch an event that
// only the AI support chat widget handles, and that widget is only mounted
// when the `aiSupport` capability is available. The capability must reflect
// exactly the provider the chat calls: the self-hosted Ollama server only
// (security review 2026-11-10 F-04).
// AI support chat review bug #6: OPENAI_API_KEY or META_AI_API_KEY alone used
// to turn the widget on even though every message then failed with a 502.
// Item 13 (D-2263): configuration alone is not availability either. The
// capability is on only while Ollama health is verified; unknown or
// unchecked fails closed.

const { getPublicCapabilities, getPublicCapabilitiesAsync } = require('../services/featureCapabilities');
const { resetAiAvailabilityCache } = require('../services/aiAvailability');
const { resolveOllamaUrl } = require('../services/supportChatProviders');

const AI_KEYS = ['OPENAI_API_KEY', 'META_AI_API_KEY', 'OPENROUTER_API_KEY', 'OLLAMA_URL', 'OLLAMA_MODEL'];

test('public signup configuration follows the server customer-first flag', () => {
  const saved = process.env.ACCESS_CUSTOMER_FIRST_SIGNUP;
  try {
    // Progressive access is the default rollout; an explicit false remains
    // the rollback contract.
    process.env.ACCESS_CUSTOMER_FIRST_SIGNUP = 'false';
    expect(getPublicCapabilities().customerFirstSignup.available).toBe(false);
    process.env.ACCESS_CUSTOMER_FIRST_SIGNUP = 'true';
    expect(getPublicCapabilities().customerFirstSignup.available).toBe(true);
  } finally {
    if (saved === undefined) delete process.env.ACCESS_CUSTOMER_FIRST_SIGNUP;
    else process.env.ACCESS_CUSTOMER_FIRST_SIGNUP = saved;
  }
});

describe('aiSupport capability follows the chat provider chain', () => {
  let saved;

  let savedFetch;
  beforeEach(() => {
    resetAiAvailabilityCache();
    savedFetch = global.fetch;
    saved = {};
    for (const k of AI_KEYS) {
      saved[k] = process.env[k];
      delete process.env[k];
    }
  });

  afterEach(() => {
    resetAiAvailabilityCache();
    global.fetch = savedFetch;
    for (const k of AI_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  test('unavailable when no AI provider is configured', () => {
    const caps = getPublicCapabilities();
    expect(caps.aiSupport.available).toBe(false);
    expect(caps.aiSupport.status).toBe('unavailable');
  });


  test.each([
    ['http://localhost:11434'],
    ['http://ollama-api:11434'],
    ['http://[::1]:11434'],
  ])('configured but unverified is unavailable; verified healthy is available (%s)', async (url) => {
    process.env.OLLAMA_URL = url;
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ models: [{ name: 'qwen2.5:3b' }] }),
    }));
    // Sync read before any verified probe: fail closed, never claim AI.
    expect(getPublicCapabilities().aiSupport.available).toBe(false);
    const caps = await getPublicCapabilitiesAsync();
    expect(caps.aiSupport.available).toBe(true);
  });

  test('configured but Ollama down is unavailable', async () => {
    process.env.OLLAMA_URL = 'http://localhost:11434';
    global.fetch = jest.fn(async () => { throw new Error('ECONNREFUSED'); });
    const caps = await getPublicCapabilitiesAsync();
    expect(caps.aiSupport.available).toBe(false);
    expect(caps.aiSupport.status).toBe('unavailable');
  });

  test.each([
    ['OPENAI_API_KEY'],
    ['META_AI_API_KEY'],
    ['OPENROUTER_API_KEY'],
  ])('unavailable with only %s set (external AI is never used)', (key) => {
    process.env[key] = 'test-value';
    expect(getPublicCapabilities().aiSupport.available).toBe(false);
  });

  test.each([
    ['http://evil.example.com:11434'],
    ['ftp://localhost:11434'],
    ['not a url'],
  ])('an OLLAMA_URL the chat would reject does not count (%s)', (url) => {
    process.env.OLLAMA_URL = url;
    expect(getPublicCapabilities().aiSupport.available).toBe(false);
  });

  test('ignores blank values', () => {
    process.env.OPENROUTER_API_KEY = '   ';
    process.env.OLLAMA_URL = '  ';
    expect(getPublicCapabilities().aiSupport.available).toBe(false);
  });
});

test('the chat controller and capability share one Ollama validator', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'controllers', 'chatController.js'), 'utf8');
  const client = require('fs').readFileSync(require('path').join(__dirname, '..', 'services', 'localAiChat.js'), 'utf8');
  expect(src).toMatch(/require\('\.\.\/services\/localAiChat'\)/);
  expect(client).toMatch(/resolveOllamaUrl\(env\.OLLAMA_URL\)/);
  expect(src).not.toMatch(/allowMeta/);
  expect(resolveOllamaUrl('http://127.0.0.1:11434')).toBe('http://127.0.0.1:11434');
});

test('no stale Meta provider comments remain on the chat route', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'routes', 'chat.js'), 'utf8');
  expect(src).not.toMatch(/Meta-first|skip Meta/);
});
