'use strict';

/**
 * Isolated blind-index generation foundation. Existing blindIndex() remains
 * the sole active writer/reader and its root selection is unchanged.
 * Candidate material is never read until a separate reviewed source gate.
 */
const crypto = require('node:crypto');
const { blindIndex, blindIndexKeySource, PURPOSES, NORMALIZERS } = require('../utils/blindIndex');
const activation = require('./blindIndexGenerationActivation');

const LEGACY_GENERATION_ID = 'legacy-unversioned';
const GENERATION_RE = /^bi-[a-z0-9](?:[a-z0-9-]{0,59}[a-z0-9])?$/;
const PROBE = 'oxsteed-blind-index-generation-v1-public-probe';
const CANDIDATE_KEY = 'OXSTEED_BLIND_INDEX_NEXT_KEY';
const CANDIDATE_ID = 'OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID';

function unavailable(code) {
  // Error text must never include provided keys, row values, or ID input.
  const err = new Error('Blind-index generation unavailable');
  err.code = code;
  return err;
}

function fixedProbe(env, text = PROBE) {
  return blindIndex('contact-email', 'generic', text, env);
}

function sameProbe(a, b) {
  // Both inputs are internally produced fixed-width HMAC SHA-256 hex
  // digests; no secret-dependent early comparison or length difference.
  return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

function createContext(env) {
  const nextKey = env?.[CANDIDATE_KEY];
  const generationId = env?.[CANDIDATE_ID];
  // A new candidate must be explicit, canonical 256-bit hexadecimal.
  // The existing root parser still accepts its historical formats.
  if (typeof nextKey !== 'string' || !/^[a-fA-F0-9]{64}$/.test(nextKey) || /^0{64}$/.test(nextKey)) {
    throw unavailable('blind_index_next_key_invalid');
  }
  if (typeof generationId !== 'string' || !GENERATION_RE.test(generationId)
      || generationId === 'bi-legacy' || generationId === 'bi-legacy-unversioned') {
    throw unavailable('blind_index_next_generation_invalid');
  }

  // Pin exactly the active root inputs. Never give the current helper
  // OXSTEED_BLIND_INDEX_NEXT_KEY, and never replace process.env.
  const legacyEnv = Object.freeze({
    OXSTEED_BLIND_INDEX_KEY: env.OXSTEED_BLIND_INDEX_KEY,
    ENCRYPTION_KEY: env.ENCRYPTION_KEY,
  });
  let legacyProbe, legacySource;
  try {
    legacySource = blindIndexKeySource(legacyEnv);
    legacyProbe = fixedProbe(legacyEnv);
  } catch (_) {
    throw unavailable('blind_index_legacy_root_invalid');
  }
  const unboundCandidateEnv = { OXSTEED_BLIND_INDEX_KEY: nextKey };
  const unboundProbe = fixedProbe(unboundCandidateEnv);
  const sameAsActive = sameProbe(legacyProbe, unboundProbe);
  // Even when a dedicated old root is already active, the v1 encryption
  // key may still have been the root used for earlier historical evidence.
  // Never reuse that valid fallback key as the candidate.
  const fallbackEnv = { ENCRYPTION_KEY: legacyEnv.ENCRYPTION_KEY };
  const hasFallback = blindIndexKeySource(fallbackEnv) === 'derived-from-encryption-key';
  const sameAsFallback = hasFallback && sameProbe(fixedProbe(fallbackEnv), unboundProbe);
  if (sameAsActive || sameAsFallback) {
    throw unavailable('blind_index_next_key_reused');
  }

  // The successor domain binds the public generation ID cryptographically;
  // relabeling the same candidate key cannot silently reproduce its index.
  // Further purpose/kind domain separation and normalization are the original
  // blindIndex() implementation, not a reimplementation of its rules.
  const raw = Buffer.from(nextKey, 'hex');
  let generationRoot;
  let candidateEnv;
  try {
    generationRoot = Buffer.from(crypto.hkdfSync(
      'sha256', raw, Buffer.from('oxsteed-blind-index-generation-v1'),
      Buffer.from(`generation:${generationId}`), 32,
    ));
    candidateEnv = Object.freeze({ OXSTEED_BLIND_INDEX_KEY: generationRoot.toString('hex') });
  } catch (_) {
    throw unavailable('blind_index_next_key_derivation_failed');
  } finally {
    raw.fill(0);
    if (generationRoot) generationRoot.fill(0);
  }
  const proof = Object.freeze({
    legacyGenerationId: LEGACY_GENERATION_ID,
    legacyRootSource: legacySource,
    legacyProbe,
    candidateGenerationId: generationId,
    candidateProbe: fixedProbe(candidateEnv),
  });

  return Object.freeze({
    // Report opaque fixed-public-text HMAC probes only; never return raw
    // key material or a derived key. A probe is continuity evidence, not
    // authenticated provenance or approval to activate a release.
    keyProof() { return proof; },
    indexPair(purpose, kind, value) {
      if (!PURPOSES.includes(purpose) || typeof kind !== 'string' || !Object.hasOwn(NORMALIZERS, kind)) {
        throw unavailable('blind_index_generation_input_invalid');
      }
      let legacyIndex, candidateIndex;
      try {
        legacyIndex = blindIndex(purpose, kind, value, legacyEnv);
        candidateIndex = blindIndex(purpose, kind, value, candidateEnv);
      } catch (_) {
        throw unavailable('blind_index_generation_input_invalid');
      }
      return Object.freeze({
        legacy: Object.freeze({ generationId: LEGACY_GENERATION_ID, index: legacyIndex }),
        candidate: Object.freeze({ generationId, index: candidateIndex }),
      });
    },
  });
}

function createBlindIndexGenerationContext({ env = process.env } = {}) {
  if (activation.candidateGenerationEnabled !== true) {
    throw unavailable('blind_index_candidate_generation_inactive');
  }
  return createContext(env);
}

module.exports = Object.freeze({
  LEGACY_GENERATION_ID,
  createBlindIndexGenerationContext,
  // Pure synthetic seam. No production or startup caller can select this
  // path, and it requires an explicitly supplied isolated environment.
  ...(process.env.NODE_ENV === 'test' ? {
    testOnly: Object.freeze({
      createContext(env) {
        if (!env || env === process.env) throw unavailable('blind_index_synthetic_environment_required');
        return createContext(env);
      },
    }),
  } : {}),
});
