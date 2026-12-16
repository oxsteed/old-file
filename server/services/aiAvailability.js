'use strict';

/**
 * Real AI availability (item 13, Emile 2026-12-11): no user sees anything
 * about AI unless it is available at that moment. Configuration alone is
 * not availability: the self-hosted Ollama server (the only provider, no
 * fallback) must answer a health probe and hold the configured chat model.
 *
 * Fail closed everywhere: unconfigured, unreachable, slow, non-200,
 * malformed, or model-missing all mean unavailable. Results are cached
 * briefly and single-flighted so capability reads never stampede Ollama.
 * Real chat outcomes also feed the cache (localAiChat reports them), so a
 * failure mid-conversation flips availability immediately instead of
 * waiting for the next probe.
 */

const { resolveOllamaUrl, supportChatModels } = require('./supportChatProviders');

const DEFAULT_TTL_MS = 30_000;
const DEFAULT_TIMEOUT_MS = 1_500;

let cache = null; // { available, reason, checkedAt, expiresAt }
let inflight = null;

function clampEnvMs(env, name, fallback, min, max) {
  const raw = Number(env?.[name]);
  if (!Number.isFinite(raw) || raw <= 0) return fallback;
  return Math.min(max, Math.max(min, Math.round(raw)));
}

function ttlMs(env) {
  return clampEnvMs(env, 'AI_AVAILABILITY_TTL_MS', DEFAULT_TTL_MS, 5_000, 300_000);
}

function probeTimeoutMs(env) {
  return clampEnvMs(env, 'AI_AVAILABILITY_TIMEOUT_MS', DEFAULT_TIMEOUT_MS, 250, 5_000);
}

function modelPresent(models, wanted) {
  if (!Array.isArray(models) || !wanted) return false;
  const names = models
    .map((m) => (typeof m?.name === 'string' ? m.name : typeof m?.model === 'string' ? m.model : ''))
    .filter(Boolean);
  // Ollama lists "qwen2.5:3b"; a bare "qwen2.5" config means ":latest".
  const wantedFull = wanted.includes(':') ? wanted : `${wanted}:latest`;
  return names.some((name) => name === wanted || name === wantedFull);
}

async function probe({ env, fetchImpl }) {
  const base = resolveOllamaUrl(env.OLLAMA_URL).replace(/\/$/, '');
  if (!base) return { available: false, reason: 'not_configured' };
  try {
    const res = await fetchImpl(`${base}/api/tags`, {
      method: 'GET',
      signal: AbortSignal.timeout(probeTimeoutMs(env)),
    });
    if (!res || !res.ok) return { available: false, reason: 'provider_unhealthy' };
    let data;
    try {
      data = typeof res.json === 'function' ? await res.json() : null;
    } catch {
      return { available: false, reason: 'provider_unhealthy' };
    }
    // Every configured per-locale model must be present: checking only the
    // English model would show AI surfaces to a locale whose model is
    // missing and fail on send, which is what item 13 exists to prevent.
    if (!supportChatModels(env).every((model) => modelPresent(data?.models, model))) {
      return { available: false, reason: 'model_missing' };
    }
    return { available: true, reason: 'ok' };
  } catch {
    return { available: false, reason: 'provider_unreachable' };
  }
}

/**
 * Awaited availability: serves the cache while fresh, otherwise probes
 * (single-flight). Never throws; unknown means unavailable.
 */
async function getAiAvailability({ env = process.env, fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  const at = now();
  if (cache && cache.expiresAt > at) return { ...cache };
  if (!inflight) {
    inflight = probe({ env, fetchImpl })
      .then((result) => {
        const checkedAt = now();
        cache = { ...result, checkedAt, expiresAt: checkedAt + ttlMs(env) };
        return { ...cache };
      })
      .catch(() => {
        const checkedAt = now();
        cache = { available: false, reason: 'provider_unreachable', checkedAt, expiresAt: checkedAt + ttlMs(env) };
        return { ...cache };
      })
      .finally(() => { inflight = null; });
  }
  return inflight;
}

/**
 * Synchronous peek for callers that cannot await (status payloads). Fail
 * closed: no fresh verified result means unavailable, and a background
 * probe is kicked so the next read can be truthful.
 */
function peekAiAvailability({ env = process.env, fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  const at = now();
  if (cache && cache.expiresAt > at) return { ...cache };
  void getAiAvailability({ env, fetchImpl, now }).catch(() => {});
  return { available: false, reason: cache ? 'stale' : 'unchecked', checkedAt: cache?.checkedAt ?? null };
}

function isAiAvailableNow(opts) {
  return peekAiAvailability(opts).available === true;
}

/**
 * A real chat call just succeeded or failed: that is fresher truth than a
 * probe. Success marks available; failure marks unavailable at once.
 * Unconfigured outcomes are not provider health and are ignored.
 */
function recordAiCallOutcome(ok, { env = process.env, now = Date.now } = {}) {
  if (!resolveOllamaUrl(env.OLLAMA_URL)) return;
  const checkedAt = now();
  cache = {
    available: ok === true,
    reason: ok === true ? 'ok' : 'call_failed',
    checkedAt,
    expiresAt: checkedAt + ttlMs(env),
  };
}

function resetAiAvailabilityCache() {
  cache = null;
  inflight = null;
}

module.exports = {
  getAiAvailability,
  peekAiAvailability,
  isAiAvailableNow,
  recordAiCallOutcome,
  resetAiAvailabilityCache,
  modelPresent,
};
