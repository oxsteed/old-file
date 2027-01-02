'use strict';
// OxSteed Verify cryptographic core (approved spec 2026-12-15).
//
// Fail closed by construction:
//   * No embedding key in the environment means no embedding is stored
//     or read. There is no plaintext fallback and no derived-from-
//     secret default.
//   * No credential signing key means no credential is issued. An
//     unsigned or self-invented credential would be worse than none.
//   * Keys are operator-supplied (Coolify env), never generated here,
//     never returned by any endpoint.
//
// Embedding keys are per-tenant: the master key derives a distinct
// AES-256 key per tenant scope via HKDF, so one tenant scope cannot
// decrypt another scope even with database access to both rows.
const crypto = require('crypto');
const { AppError } = require('../middleware/errorHandler');

function fail(msg, code, status = 400) { throw new AppError(msg, status, code); }
function sha256(s) { return crypto.createHash('sha256').update(String(s)).digest('hex'); }

// ── OxSteed ID ──────────────────────────────────────────────────────
// Durable network identifier, spoken in Creole over a bad connection
// and typed on a cheap phone: entity prefix letter, twelve digits in
// three groups of four, last digit is a Luhn check digit so a typo
// fails immediately. Plainly not government identification.
const ENTITY_PREFIX = {
  person: 'P', business: 'B', restaurant: 'R',
  helper: 'H', station: 'S', circle: 'C',
};
function luhnCheckDigit(digits) {
  let sum = 0;
  // Check digit will sit at the end; payload digits double from the
  // rightmost payload digit leftwards, alternating.
  for (let i = digits.length - 1, dbl = true; i >= 0; i -= 1, dbl = !dbl) {
    let d = digits.charCodeAt(i) - 48;
    if (dbl) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return String((10 - (sum % 10)) % 10);
}
function formatOxsteedId(entityType, payloadDigits) {
  const prefix = ENTITY_PREFIX[entityType];
  if (!prefix) fail('Unknown entity type', 'verify_entity_type_invalid');
  if (!/^\d{11}$/.test(payloadDigits)) fail('OxSteed ID payload must be 11 digits', 'verify_id_payload_invalid');
  const full = payloadDigits + luhnCheckDigit(payloadDigits);
  return `OX${prefix}-${full.slice(0, 4)}-${full.slice(4, 8)}-${full.slice(8, 12)}`;
}
function generateOxsteedId(entityType = 'person') {
  // 11 random digits, first never zero so the spoken form keeps its
  // length. Collision handling is the caller's unique-index retry.
  let payload = String(crypto.randomInt(1, 10));
  for (let i = 0; i < 10; i += 1) payload += String(crypto.randomInt(0, 10));
  return formatOxsteedId(entityType, payload);
}
function parseOxsteedId(value) {
  const compact = String(value || '').toUpperCase().replace(/[\s-]/g, '');
  const m = compact.match(/^OX([PBRHSC])(\d{12})$/);
  if (!m) return null;
  const [, prefix, digits] = m;
  if (luhnCheckDigit(digits.slice(0, 11)) !== digits[11]) return null;
  const entityType = Object.keys(ENTITY_PREFIX).find((k) => ENTITY_PREFIX[k] === prefix);
  return { entityType, oxsteedId: formatOxsteedId(entityType, digits.slice(0, 11)) };
}
function isValidOxsteedId(value) { return parseOxsteedId(value) !== null; }

// ── Age gate ────────────────────────────────────────────────────────
// Children are excluded, no exceptions. Only the birth year is kept;
// the full date of birth is used for the gate and then discarded.
function ageGate(dateOfBirth, now = new Date()) {
  const dob = new Date(dateOfBirth);
  if (Number.isNaN(dob.getTime())) fail('dateOfBirth is required', 'verify_dob_required');
  let age = now.getUTCFullYear() - dob.getUTCFullYear();
  const monthDelta = now.getUTCMonth() - dob.getUTCMonth();
  if (monthDelta < 0 || (monthDelta === 0 && now.getUTCDate() < dob.getUTCDate())) age -= 1;
  if (age < 18) fail('OxSteed Verify enrollment is for adults only', 'verify_under_18', 403);
  if (age > 130) fail('dateOfBirth is not plausible', 'verify_dob_invalid');
  return { age, birthYear: dob.getUTCFullYear() };
}

// ── Embedding encryption ────────────────────────────────────────────
// Parent-key versioning (encryption Phase 1): VERIFY_EMBEDDING_KEY_B64 is
// the ACTIVE parent key at VERIFY_EMBEDDING_KEY_VERSION (default 1, the
// historical version). Retired parents live in
// VERIFY_EMBEDDING_RETIRED_KEYS_B64 as JSON {"<version>":"<base64>"} so
// rows written under an old parent stay readable until re-encrypted.
// Per-tenant HKDF derivation is unchanged. Unknown versions fail closed.
function activeEmbeddingKeyVersion() {
  const version = Number(process.env.VERIFY_EMBEDDING_KEY_VERSION || 1);
  if (!Number.isInteger(version) || version < 1) {
    fail('VERIFY_EMBEDDING_KEY_VERSION must be a positive integer',
      'verify_embedding_key_invalid', 503);
  }
  return version;
}
function decodeEmbeddingKey(raw, name) {
  const key = Buffer.from(String(raw || ''), 'base64');
  if (key.length !== 32) {
    fail(`${name} must decode to 32 bytes`, 'verify_embedding_key_invalid', 503);
  }
  return key;
}
function masterKey(version = activeEmbeddingKeyVersion()) {
  const wanted = Number(version);
  if (wanted === activeEmbeddingKeyVersion()) {
    const raw = process.env.VERIFY_EMBEDDING_KEY_B64 || '';
    if (!raw) {
      fail('Embedding encryption key is not configured; face enrollment is unavailable',
        'verify_embedding_key_missing', 503);
    }
    return decodeEmbeddingKey(raw, 'VERIFY_EMBEDDING_KEY_B64');
  }
  let retired = {};
  try { retired = JSON.parse(process.env.VERIFY_EMBEDDING_RETIRED_KEYS_B64 || '{}'); } catch {
    fail('VERIFY_EMBEDDING_RETIRED_KEYS_B64 is not valid JSON',
      'verify_embedding_key_invalid', 503);
  }
  const raw = retired[String(wanted)];
  if (!raw) {
    fail(`No embedding parent key is configured for version ${wanted}; refusing to guess`,
      'verify_embedding_key_missing', 503);
  }
  return decodeEmbeddingKey(raw, `VERIFY_EMBEDDING_RETIRED_KEYS_B64[${wanted}]`);
}
function embeddingKeyConfigured() {
  try { masterKey(); return true; } catch { return false; }
}
function scopeKey(tenantId, version = activeEmbeddingKeyVersion()) {
  const salt = tenantId ? `tenant:${tenantId}` : 'oxsteed';
  return Buffer.from(crypto.hkdfSync(
    'sha256', masterKey(version), salt, 'oxsteed-verify-embedding-v1', 32));
}
function validateEmbedding(vector) {
  if ((!Array.isArray(vector) && !ArrayBuffer.isView(vector))
    || vector.length < 8 || vector.length > 4096) {
    fail('embedding must be an array of 8 to 4096 numbers', 'verify_embedding_invalid');
  }
  const out = new Float32Array(vector.length);
  let norm = 0;
  for (let i = 0; i < vector.length; i += 1) {
    const n = Number(vector[i]);
    if (!Number.isFinite(n)) fail('embedding values must be finite numbers', 'verify_embedding_invalid');
    out[i] = n; norm += n * n;
  }
  if (norm === 0) fail('embedding must not be the zero vector', 'verify_embedding_invalid');
  return out;
}
function encryptEmbedding(vector, tenantId = null) {
  const plain = validateEmbedding(vector);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', scopeKey(tenantId), iv);
  const body = Buffer.from(plain.buffer, plain.byteOffset, plain.byteLength);
  const ciphertext = Buffer.concat([cipher.update(body), cipher.final()]);
  return {
    ciphertext: ciphertext.toString('base64'),
    iv: iv.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
    dimensions: plain.length,
    keyVersion: activeEmbeddingKeyVersion(),
  };
}
// Persisted Verify envelopes and PIN fields use canonical *standard*
// base64, not a decoder's permissive alternate alphabets or pad aliases.
function canonicalBase64(value, expectedBytes, maxBytes = expectedBytes) {
  if (typeof value !== 'string' || !value.length
      || (maxBytes !== undefined && value.length > 4 * Math.ceil(maxBytes / 3))
      || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw new Error('Invalid stored encoding');
  const bytes = Buffer.from(value, 'base64');
  if (bytes.toString('base64') !== value
      || (expectedBytes !== undefined && bytes.length !== expectedBytes)
      || (maxBytes !== undefined && bytes.length > maxBytes)) throw new Error('Invalid stored encoding');
  return bytes;
}
function decryptEmbedding(row, tenantId = null, derivedKey = null) {
  // A template that cannot be read (wrong or rotated key, corrupted
  // row) is an operator configuration failure, not a caller error
  // and never a clear verdict: fail closed 503 everywhere, including
  // the dedup-review rescan, instead of leaking a raw crypto 500.
  const key = derivedKey || scopeKey(tenantId, row.key_version ?? row.keyVersion ?? 1);
  try {
    const iv = canonicalBase64(row.iv, 12);
    // Database rows use snake_case; the writer's direct return uses
    // camelCase. Present conflicting representations are not a fallback.
    const snake = Object.hasOwn(row, 'auth_tag');
    if (snake && Object.hasOwn(row, 'authTag') && row.auth_tag !== row.authTag) throw new Error('Invalid stored envelope');
    const tag = canonicalBase64(snake ? row.auth_tag : row.authTag, 16);
    const ciphertext = canonicalBase64(row.ciphertext, undefined, 4096 * 4);
    // These bounds match the writer and existing dimensions constraint.
    // A corrupted authenticated shape must not become a clear verdict.
    if (ciphertext.length < 8 * 4 || ciphertext.length % 4 !== 0
        || (row.dimensions !== undefined && row.dimensions !== ciphertext.length / 4)) {
      throw new Error('Invalid stored envelope');
    }
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    const copy = new Float32Array(plain.length / 4);
    copy.set(new Float32Array(plain.buffer, plain.byteOffset, plain.length / 4));
    return copy;
  } catch {
    fail('Stored face templates cannot be read with the configured key',
      'verify_embedding_unreadable', 503);
  }
}
function cosineSimilarity(a, b) {
  if (!a || !b || a.length !== b.length || a.length === 0) return null;
  let dot = 0; let na = 0; let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return null;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}
// Deduplication verdict from the best in-scope similarity. The caller
// never learns which enrollment matched; borderline goes to review.
function dedupVerdict(bestScore, { matchThreshold = 0.62, reviewThreshold = 0.50 } = {}) {
  if (bestScore === null || bestScore === undefined) return 'clear';
  if (bestScore >= matchThreshold) return 'duplicate';
  if (bestScore >= reviewThreshold) return 'review';
  return 'clear';
}

// ── Credentials (Ed25519, offline verifiable) ───────────────────────
// Token: base64url(payloadJson).base64url(signature). Any station or
// merchant with the public key verifies signature and expiry with no
// network; revocation is the online check that bounds the risk.
function signingKey() {
  const pem = process.env.VERIFY_CREDENTIAL_PRIVATE_KEY_PEM || '';
  if (!pem) {
    fail('Credential signing key is not configured; credential issuance is unavailable',
      'verify_signing_key_missing', 503);
  }
  let key;
  try { key = crypto.createPrivateKey(pem.replace(/\\n/g, '\n')); } catch {
    fail('VERIFY_CREDENTIAL_PRIVATE_KEY_PEM is not a valid private key',
      'verify_signing_key_invalid', 503);
  }
  if (key.asymmetricKeyType !== 'ed25519') {
    fail('VERIFY_CREDENTIAL_PRIVATE_KEY_PEM must be an Ed25519 key',
      'verify_signing_key_invalid', 503);
  }
  return key;
}
function publicKey() {
  const pem = process.env.VERIFY_CREDENTIAL_PUBLIC_KEY_PEM || '';
  if (pem) {
    let key;
    try { key = crypto.createPublicKey(pem.replace(/\\n/g, '\n')); } catch {
      fail('VERIFY_CREDENTIAL_PUBLIC_KEY_PEM is not a valid public key',
        'verify_public_key_invalid', 503);
    }
    if (key.asymmetricKeyType !== 'ed25519') {
      fail('VERIFY_CREDENTIAL_PUBLIC_KEY_PEM must be an Ed25519 key',
        'verify_public_key_invalid', 503);
    }
    return key;
  }
  // Derive from the private key when only it is configured.
  return crypto.createPublicKey(signingKey());
}
function credentialSigningKey() {
  const key = signingKey();
  if (process.env.VERIFY_CREDENTIAL_PUBLIC_KEY_PEM) {
    const derived = crypto.createPublicKey(key).export({ type: 'spki', format: 'der' });
    const configured = publicKey().export({ type: 'spki', format: 'der' });
    if (!derived.equals(configured)) {
      fail('Credential signing and verification keys do not match',
        'verify_signing_key_invalid', 503);
    }
  }
  return key;
}
function credentialKeysConfigured() {
  try { credentialSigningKey(); return true; } catch { return false; }
}
function b64url(buf) {
  return Buffer.from(buf).toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64url(s) {
  return Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}
function signCredential(payload) {
  const body = b64url(JSON.stringify(payload));
  const sig = crypto.sign(null, Buffer.from(body), credentialSigningKey());
  return `${body}.${b64url(sig)}`;
}
function verifyCredentialToken(token, now = new Date()) {
  const parts = String(token || '').split('.');
  if (parts.length !== 2) return { valid: false, reason: 'malformed' };
  let payload;
  try { payload = JSON.parse(fromB64url(parts[0]).toString('utf8')); } catch {
    return { valid: false, reason: 'malformed' };
  }
  let ok = false;
  try {
    ok = crypto.verify(null, Buffer.from(parts[0]), publicKey(), fromB64url(parts[1]));
  } catch (err) {
    if (err instanceof AppError) throw err;
    return { valid: false, reason: 'bad_signature' };
  }
  if (!ok) return { valid: false, reason: 'bad_signature' };
  if (payload.exp && new Date(payload.exp).getTime() <= now.getTime()) {
    return { valid: false, reason: 'expired', payload };
  }
  return { valid: true, payload };
}

// ── Tenant API keys ─────────────────────────────────────────────────
// Shown once at issue; only the SHA-256 hash is stored.
function generateTenantKey() {
  const secret = crypto.randomBytes(32).toString('base64url');
  const key = `oxv_${secret}`;
  return { key, keyPrefix: key.slice(0, 12), keyHash: sha256(key) };
}
function hashTenantKey(key) { return sha256(String(key || '')); }
// ── Trusted face adapter attestation ────────────────────────────────
// A raw embedding plus a self-asserted liveness flag proves nothing:
// any authenticated caller can invent a random vector, pass dedup,
// and mint Tier 1. Face enrollment, face match, tenant dedup, and
// recovery face evidence therefore require an attestation signed by
// the trusted adapter (the licensed model integration) with a shared
// secret only that adapter and this server hold. No secret or no
// model allowlist configured means face paths fail closed with 503;
// there is no unsigned fallback. The attestation binds purpose,
// subject, model, liveness verdict, the exact embedding hash, a
// short expiry, and a single-use nonce (replay is refused by the
// service layer nonce table).
function adapterSecret() {
  const secret = process.env.VERIFY_FACE_ADAPTER_SECRET || '';
  if (secret.length < 32) {
    fail('Trusted face adapter is not configured; face verification is unavailable',
      'verify_face_adapter_not_configured', 503);
  }
  return secret;
}
function adapterModels() {
  // VERIFY_FACE_ADAPTER_MODELS="model-a:512,model-b:256". The
  // dimension is part of the trust decision: a vector from another
  // model, or the right model at the wrong dimension, is not
  // comparable and must never read as clear.
  const raw = process.env.VERIFY_FACE_ADAPTER_MODELS || '';
  const models = new Map();
  for (const part of raw.split(',').map((s) => s.trim()).filter(Boolean)) {
    const idx = part.lastIndexOf(':');
    if (idx <= 0) continue;
    const modelId = part.slice(0, idx).trim();
    const dimensions = Number(part.slice(idx + 1));
    if (modelId && Number.isInteger(dimensions) && dimensions >= 8 && dimensions <= 4096) {
      models.set(modelId, dimensions);
    }
  }
  return models;
}
function faceAdapterConfigured() {
  try { adapterSecret(); } catch { return false; }
  return adapterModels().size > 0;
}
function embeddingHash(vector) {
  const v = validateEmbedding(vector);
  return crypto.createHash('sha256')
    .update(Buffer.from(v.buffer, v.byteOffset, v.byteLength)).digest('hex');
}
function attestationCanonical(a) {
  return JSON.stringify({
    adapterId: a.adapterId, purpose: a.purpose, subject: a.subject,
    modelId: a.modelId, livenessVerdict: a.livenessVerdict,
    embeddingHash: a.embeddingHash, issuedAt: a.issuedAt,
    expiresAt: a.expiresAt, nonce: a.nonce,
  });
}
// Adapter-side only. No route calls this; it exists so the licensed
// model integration (and tests) mint attestations in one canonical
// shape instead of reimplementing the signing string.
function signAdapterAttestation({ adapterId = 'face-adapter', purpose, subject,
  modelId, livenessVerdict = 'pass', embedding, ttlSeconds = 300 }) {
  const now = Date.now();
  const attestation = {
    adapterId, purpose, subject: String(subject), modelId,
    livenessVerdict, embeddingHash: embeddingHash(embedding),
    issuedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + ttlSeconds * 1000).toISOString(),
    nonce: crypto.randomBytes(24).toString('base64url'),
  };
  attestation.signature = crypto.createHmac('sha256', adapterSecret())
    .update(attestationCanonical(attestation)).digest('hex');
  return attestation;
}
function verifyAdapterAttestation({ attestation, purpose, subject, embedding,
  modelId, livenessVerdict = 'pass', now = new Date() }) {
  const secret = adapterSecret();
  const models = adapterModels();
  if (!models.size) {
    fail('Trusted face adapter model allowlist is not configured; face verification is unavailable',
      'verify_face_adapter_not_configured', 503);
  }
  const vector = validateEmbedding(embedding);
  const invalid = (msg) => fail(msg, 'verify_face_attestation_invalid', 403);
  if (!modelId || !models.has(String(modelId))) {
    fail('Face model is not on the trusted adapter allowlist', 'verify_face_model_not_allowed', 403);
  }
  if (models.get(String(modelId)) !== vector.length) {
    fail('Embedding dimension does not match the trusted model', 'verify_face_model_dimension_mismatch', 403);
  }
  if (livenessVerdict !== 'pass') {
    fail('A passing liveness verdict from the trusted adapter is required', 'verify_liveness_required');
  }
  const a = attestation || {};
  for (const field of ['adapterId', 'purpose', 'subject', 'modelId', 'livenessVerdict',
    'embeddingHash', 'issuedAt', 'expiresAt', 'nonce', 'signature']) {
    if (typeof a[field] !== 'string' || !a[field]) invalid('Face attestation is incomplete');
  }
  if (a.purpose !== purpose) invalid('Face attestation purpose does not match this check');
  if (a.subject !== String(subject)) invalid('Face attestation subject does not match this check');
  if (a.modelId !== String(modelId)) invalid('Face attestation model does not match');
  if (a.livenessVerdict !== 'pass') invalid('Face attestation liveness did not pass');
  if (a.embeddingHash !== embeddingHash(vector)) invalid('Face attestation does not bind this embedding');
  if (a.nonce.length < 16 || a.nonce.length > 128) invalid('Face attestation nonce is invalid');
  const issued = new Date(a.issuedAt).getTime();
  const expires = new Date(a.expiresAt).getTime();
  if (!Number.isFinite(issued) || !Number.isFinite(expires)
    || expires <= now.getTime() || issued > now.getTime() + 60000
    || expires - issued > 10 * 60 * 1000) {
    invalid('Face attestation is expired or not yet valid');
  }
  const expected = crypto.createHmac('sha256', secret)
    .update(attestationCanonical(a)).digest();
  const given = Buffer.from(a.signature, 'hex');
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
    invalid('Face attestation signature is invalid');
  }
  return { adapterId: a.adapterId, modelId: a.modelId, nonce: a.nonce, expiresAt: a.expiresAt };
}

// ── Recovery PIN ────────────────────────────────────────────────────
// Scrypt hash only; the PIN itself is never stored or logged. Face
// plus PIN recovery checks both factors against evidence recorded at
// request time, never an agent code or SMS alone.
function hashPin(pin) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(pin), salt, 32);
  return `scrypt:${salt.toString('base64')}:${hash.toString('base64')}`;
}
function verifyPin(pin, stored) {
  if (typeof stored !== 'string' || stored.length !== 76) return false;
  const parts = stored.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  try {
    // The writer always emits a 16-byte salt and a 32-byte scrypt hash.
    // Never derive a verifier length from untrusted stored material.
    const salt = canonicalBase64(parts[1], 16);
    const expected = canonicalBase64(parts[2], 32);
    const given = crypto.scryptSync(String(pin), salt, 32);
    return crypto.timingSafeEqual(given, expected);
  } catch { return false; }
}

module.exports = {
  ENTITY_PREFIX, formatOxsteedId, generateOxsteedId, parseOxsteedId,
  isValidOxsteedId, ageGate, embeddingKeyConfigured, validateEmbedding,
  encryptEmbedding, decryptEmbedding, cosineSimilarity, dedupVerdict,
  credentialKeysConfigured, signCredential, verifyCredentialToken,
  generateTenantKey, hashTenantKey, sha256, faceAdapterConfigured,
  signAdapterAttestation, verifyAdapterAttestation, embeddingHash,
  hashPin, verifyPin, scopeKey, activeEmbeddingKeyVersion,
};
