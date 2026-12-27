'use strict';
/**
 * Versioned envelope keyring (encryption hardening spec sections 5, 13 step 2).
 *
 * Ciphertext format: v2.<keyId>.<iv>.<ciphertext>.<tag>
 *   AES-256-GCM, random 96-bit IV, segments base64url. AAD binds the
 *   ciphertext to purpose + table + column + binding id (row PK or owning
 *   entity id) so a blob transplanted to another row/column fails auth.
 * Legacy v1 blobs (ivHex:tagHex:cipherHex under ENCRYPTION_KEY) stay
 * readable; every new write is v2. The rotation sweeper converts the tail.
 *
 * Key hierarchy:
 *   KEK (OXSTEED_KEK, 64 hex) wraps per-purpose DEKs. DEKs are supplied
 *   wrapped in OXSTEED_DEK_KEYRING (JSON, see docs/encryption-keyring-runbook.md).
 *   Bootstrap mode: when no explicit keyring is configured, DEKs are derived
 *   from the KEK via HKDF per purpose (keyId "<purpose>-bootstrap-1") so an
 *   existing deployment that only has ENCRYPTION_KEY writes v2 immediately
 *   with no flag day. ENCRYPTION_KEY doubles as the initial KEK source only
 *   in that bootstrap mode; scripts/generateEncryptionKeyring.js produces an
 *   explicit wrapped keyring under a fresh OXSTEED_KEK (including the
 *   bootstrap DEKs wrapped as retired keys), which is the real rotation
 *   path off ENCRYPTION_KEY. After the sweeper reports zero bootstrap and
 *   zero v1 blobs, the retired entries and ENCRYPTION_KEY can be removed.
 *
 * Fail closed: missing/invalid KEK, malformed keyring, a purpose with no
 * active key, or a blob naming an unknown keyId all throw. No fallback
 * secrets anywhere in this module.
 */
const crypto = require('crypto');

const PURPOSES = Object.freeze([
  'identity', 'contact', 'address', 'tax', 'payout', 'payroll', 'background',
  'messaging', 'exports', 'tokens', 'uploads', 'jsonb',
]);
const DEFAULT_PURPOSE = 'tokens';
const KEY_ID_PATTERN = /^[a-z][a-z0-9-]{1,63}$/;
const V1_PATTERN = /^[0-9a-fA-F]{32}:[0-9a-fA-F]{32}:[0-9a-fA-F]*$/;

function b64url(buf) { return Buffer.from(buf).toString('base64url'); }
// Node's base64url decoder tolerates padding, alternate alphabets, junk,
// and noncanonical trailing bits. The persisted format is canonical and
// authentication must use the full 128-bit tag emitted by every writer.
function canonicalSegment(value, expectedBytes, { allowEmpty = false } = {}) {
  if (typeof value !== 'string' || (!allowEmpty && !value.length)
      || (expectedBytes !== undefined && value.length !== Math.ceil(expectedBytes * 4 / 3))) return null;
  // Native strict-reencoding is sufficient to reject all alias alphabets,
  // junk and padding. Avoid a regexp over multi-MiB upload ciphertext.
  const decoded = Buffer.from(value, 'base64url');
  if (b64url(decoded) !== value
      || (expectedBytes !== undefined && decoded.length !== expectedBytes)) return null;
  return decoded;
}

function parseV2(value) {
  if (typeof value !== 'string') return null;
  const parts = value.split('.');
  if (parts.length !== 5 || parts[0] !== 'v2' || !KEY_ID_PATTERN.test(parts[1])) return null;
  const iv = canonicalSegment(parts[2], 12);
  const ciphertext = canonicalSegment(parts[3], undefined, { allowEmpty: true });
  const tag = canonicalSegment(parts[4], 16);
  return iv && ciphertext && tag ? { keyId: parts[1], iv, ciphertext, tag } : null;
}

function parseHexKey(name, value) {
  if (!/^[0-9a-fA-F]{64}$/.test(String(value || '').trim())) {
    throw new Error(`${name} must be exactly 64 hexadecimal characters (32 bytes)`);
  }
  return Buffer.from(String(value).trim(), 'hex');
}

/** KEK source: OXSTEED_KEK preferred; ENCRYPTION_KEY is the bootstrap source. */
function kekFromEnv(env) {
  if (env.OXSTEED_KEK) return { key: parseHexKey('OXSTEED_KEK', env.OXSTEED_KEK), source: 'OXSTEED_KEK' };
  if (env.ENCRYPTION_KEY) return { key: parseHexKey('ENCRYPTION_KEY', env.ENCRYPTION_KEY), source: 'ENCRYPTION_KEY-bootstrap' };
  throw new Error('Encryption keyring is not configured: set OXSTEED_KEK (preferred) or ENCRYPTION_KEY');
}

function legacyKeyFromEnv(env) {
  if (!env.ENCRYPTION_KEY) {
    throw new Error('ENCRYPTION_KEY is required to read legacy v1 ciphertexts');
  }
  return parseHexKey('ENCRYPTION_KEY', env.ENCRYPTION_KEY);
}

function deriveBootstrapDek(kek, purpose) {
  return Buffer.from(crypto.hkdfSync(
    'sha256', kek, 'oxsteed-dek-bootstrap-v1', `oxsteed-dek:${purpose}:bootstrap-1`, 32));
}
function bootstrapKeyId(purpose) { return `${purpose}-bootstrap-1`; }

/** Wrap a DEK under the KEK: w1.<iv>.<ciphertext>.<tag> base64url, AAD keyId+purpose. */
function wrapDek(kek, keyId, purpose, dek) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', kek, iv);
  cipher.setAAD(Buffer.from(`oxsteed-dek-wrap|${keyId}|${purpose}`, 'utf8'));
  const ct = Buffer.concat([cipher.update(dek), cipher.final()]);
  return `w1.${b64url(iv)}.${b64url(ct)}.${b64url(cipher.getAuthTag())}`;
}
function unwrapDek(kek, keyId, purpose, wrapped) {
  const parts = typeof wrapped === 'string' ? wrapped.split('.') : [];
  const iv = canonicalSegment(parts[1], 12);
  const ciphertext = canonicalSegment(parts[2], 32);
  const tag = canonicalSegment(parts[3], 16);
  if (parts.length !== 4 || parts[0] !== 'w1' || !iv || !ciphertext || !tag) {
    throw new Error(`Wrapped DEK for key ${keyId} has an invalid format`);
  }
  const decipher = crypto.createDecipheriv('aes-256-gcm', kek, iv, { authTagLength: 16 });
  decipher.setAAD(Buffer.from(`oxsteed-dek-wrap|${keyId}|${purpose}`, 'utf8'));
  decipher.setAuthTag(tag);
  const dek = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  if (dek.length !== 32) throw new Error(`Wrapped DEK for key ${keyId} did not unwrap to 32 bytes`);
  return dek;
}

/**
 * Load and validate the keyring from env. Throws (fail closed) on any
 * malformed configuration. Returns { mode, kekSource, keys: Map keyId ->
 * {keyId, purpose, status, dek}, activeByPurpose: Map purpose -> entry }.
 */
function loadKeyring(env = process.env) {
  const { key: kek, source: kekSource } = kekFromEnv(env);
  const keys = new Map();
  const activeByPurpose = new Map();
  const raw = String(env.OXSTEED_DEK_KEYRING || '').trim();
  let mode = 'bootstrap-derived';
  if (raw) {
    mode = 'explicit-wrapped';
    let parsed;
    try { parsed = JSON.parse(raw); } catch {
      throw new Error('OXSTEED_DEK_KEYRING is not valid JSON');
    }
    const entries = Array.isArray(parsed) ? parsed : parsed.keys;
    if (!Array.isArray(entries) || entries.length === 0) {
      throw new Error('OXSTEED_DEK_KEYRING must be a non-empty JSON array of key entries (or {keys:[...]})');
    }
    for (const entry of entries) {
      const { keyId, purpose, status, wrapped } = entry || {};
      if (!KEY_ID_PATTERN.test(String(keyId || ''))) throw new Error(`OXSTEED_DEK_KEYRING entry has invalid keyId: ${keyId}`);
      if (!PURPOSES.includes(purpose)) throw new Error(`OXSTEED_DEK_KEYRING key ${keyId} has unknown purpose: ${purpose}`);
      if (!['active', 'retired'].includes(status)) throw new Error(`OXSTEED_DEK_KEYRING key ${keyId} has invalid status: ${status}`);
      if (keys.has(keyId)) throw new Error(`OXSTEED_DEK_KEYRING has duplicate keyId: ${keyId}`);
      const dek = unwrapDek(kek, keyId, purpose, wrapped);
      const record = { keyId, purpose, status, dek };
      keys.set(keyId, record);
      if (status === 'active') {
        if (activeByPurpose.has(purpose)) throw new Error(`OXSTEED_DEK_KEYRING has two active keys for purpose ${purpose}`);
        activeByPurpose.set(purpose, record);
      }
    }
    for (const purpose of PURPOSES) {
      if (!activeByPurpose.has(purpose)) {
        throw new Error(`OXSTEED_DEK_KEYRING has no active key for purpose ${purpose}; refusing to start with a partial keyring`);
      }
    }
  } else {
    for (const purpose of PURPOSES) {
      const record = {
        keyId: bootstrapKeyId(purpose), purpose, status: 'active',
        dek: deriveBootstrapDek(kek, purpose),
      };
      keys.set(record.keyId, record);
      activeByPurpose.set(purpose, record);
    }
  }
  return { mode, kekSource, keys, activeByPurpose };
}

let cached = null;
let cachedEnvFingerprint = null;
function envFingerprint(env) {
  return [env.OXSTEED_KEK || '', env.ENCRYPTION_KEY || '', env.OXSTEED_DEK_KEYRING || '',
    env.OXSTEED_TIN_HMAC_KEY || ''].join('|');
}
function keyring(env = process.env) {
  const fp = envFingerprint(env);
  if (!cached || cachedEnvFingerprint !== fp) {
    cached = loadKeyring(env);
    cachedEnvFingerprint = fp;
  }
  return cached;
}
function resetKeyringCacheForTests() { cached = null; cachedEnvFingerprint = null; }

/** Startup gate: throws with an operator-readable message on bad config. */
function validateKeyringOrThrow(env = process.env) {
  const ring = loadKeyring(env);
  // Prove every active DEK actually round-trips before serving traffic.
  for (const purpose of PURPOSES) {
    const probe = encryptWithKeyring(ring, 'keyring-probe', { purpose, table: 'probe', column: 'probe' });
    if (decryptWithKeyring(ring, probe, { purpose, table: 'probe', column: 'probe' }, env) !== 'keyring-probe') {
      throw new Error(`Encryption keyring self-check failed for purpose ${purpose}`);
    }
  }
  return { mode: ring.mode, kekSource: ring.kekSource };
}

/** Secret-free status for admin surfaces. Never includes key material. */
function keyringStatus(env = process.env) {
  try {
    const ring = keyring(env);
    return {
      configured: true,
      mode: ring.mode,
      kekSource: ring.kekSource,
      bootstrap: ring.mode === 'bootstrap-derived',
      activeKeyIds: Object.fromEntries([...ring.activeByPurpose].map(([p, k]) => [p, k.keyId])),
      retiredKeyIds: [...ring.keys.values()].filter((k) => k.status === 'retired').map((k) => k.keyId),
      legacyV1Readable: Boolean(env.ENCRYPTION_KEY),
      tinHmacDedicatedKey: Boolean(env.OXSTEED_TIN_HMAC_KEY),
    };
  } catch (err) {
    return { configured: false, error: err.message };
  }
}

function normalizeContext(context) {
  const ctx = context || {};
  const purpose = ctx.purpose || DEFAULT_PURPOSE;
  if (!PURPOSES.includes(purpose)) throw new Error(`Unknown encryption purpose: ${purpose}`);
  return {
    purpose,
    table: ctx.table ? String(ctx.table) : '',
    column: ctx.column ? String(ctx.column) : '',
    rowId: ctx.rowId === undefined || ctx.rowId === null ? '' : String(ctx.rowId),
  };
}
function aadFor(ctx) {
  return Buffer.from(
    `oxsteed-v2|purpose=${ctx.purpose}|table=${ctx.table}|column=${ctx.column}|row=${ctx.rowId}`, 'utf8');
}

function encryptWithKeyring(ring, plaintext, context) {
  const ctx = normalizeContext(context);
  const active = ring.activeByPurpose.get(ctx.purpose);
  if (!active) throw new Error(`No active encryption key for purpose ${ctx.purpose}`);
  const iv = crypto.randomBytes(12); // 96-bit IV per spec 5.1
  const cipher = crypto.createCipheriv('aes-256-gcm', active.dek, iv);
  cipher.setAAD(aadFor(ctx));
  const ct = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  return `v2.${active.keyId}.${b64url(iv)}.${b64url(ct)}.${b64url(cipher.getAuthTag())}`;
}

function classifyCiphertext(value) {
  if (typeof value !== 'string' || value.length === 0) return { format: 'empty' };
  if (value.startsWith('v2.')) {
    const parts = value.split('.');
    return {
      format: 'v2',
      keyId: KEY_ID_PATTERN.test(parts[1] || '') ? parts[1] : null,
      wellFormed: Boolean(parseV2(value)),
    };
  }
  if (V1_PATTERN.test(value)) return { format: 'v1' };
  return { format: 'unknown' };
}

function decryptWithKeyring(ring, ciphertext, context, env = process.env) {
  const ctx = normalizeContext(context);
  if (typeof ciphertext === 'string' && ciphertext.startsWith('v2.')) {
    // Preserve the v2 discriminator even if the encoding is malformed;
    // legacy dual-read callers must never fall back to plaintext.
    const parsed = parseV2(ciphertext);
    if (!parsed) throw new Error('Invalid v2 ciphertext format');
    const entry = ring.keys.get(parsed.keyId);
    if (!entry) {
      // Fail closed: a blob naming an unknown keyId is never guessed at.
      throw new Error(`Unknown encryption keyId ${parsed.keyId}; refusing to decrypt`);
    }
    if (entry.purpose !== ctx.purpose) {
      throw new Error(`Encryption key ${parsed.keyId} belongs to purpose ${entry.purpose}, not ${ctx.purpose}`);
    }
    const decipher = crypto.createDecipheriv('aes-256-gcm', entry.dek, parsed.iv, { authTagLength: 16 });
    decipher.setAAD(aadFor(ctx));
    decipher.setAuthTag(parsed.tag);
    return Buffer.concat([decipher.update(parsed.ciphertext), decipher.final()]).toString('utf8');
  }
  if (classifyCiphertext(ciphertext).format === 'v1') {
    const [ivHex, tagHex, ctHex] = ciphertext.split(':');
    // Buffer.from(hex) truncates an unmatched trailing nibble. Keep the
    // recognized legacy envelope classified as ciphertext but reject it.
    if (ctHex.length % 2 !== 0) throw new Error('Invalid v1 ciphertext format');
    const decipher = crypto.createDecipheriv('aes-256-gcm', legacyKeyFromEnv(env), Buffer.from(ivHex, 'hex'), { authTagLength: 16 });
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    return Buffer.concat([decipher.update(Buffer.from(ctHex, 'hex')), decipher.final()]).toString('utf8');
  }
  throw new Error('Invalid ciphertext format');
}

function encryptValue(plaintext, context, env = process.env) {
  return encryptWithKeyring(keyring(env), plaintext, context);
}
function decryptValue(ciphertext, context, env = process.env) {
  return decryptWithKeyring(keyring(env), ciphertext, context, env);
}

/* ------------------------------------------------------------------ */
/* TIN / fingerprint HMAC: dedicated key, versioned format.            */
/* New writes: v2.<keyId>.<hex>. Legacy bare hex (HMAC under the old   */
/* ENCRYPTION_KEY) verifies via verifyTinHash / tinHashCandidates so   */
/* dedupe lookups keep matching pre-rotation rows.                     */
/* ------------------------------------------------------------------ */
const TIN_HMAC_KEY_ID = 'tin-hmac-1';
function tinHmacKey(env) {
  if (env.OXSTEED_TIN_HMAC_KEY) return parseHexKey('OXSTEED_TIN_HMAC_KEY', env.OXSTEED_TIN_HMAC_KEY);
  // Dedicated derived key, cryptographically separate from every DEK and
  // from the legacy raw-key HMAC. Setting OXSTEED_TIN_HMAC_KEY fully
  // separates custody; see runbook rotation path.
  const { key: kek } = kekFromEnv(env);
  return Buffer.from(crypto.hkdfSync(
    'sha256', kek, 'oxsteed-tin-hmac-v1', 'oxsteed-tin-hmac:tin-hmac-1', 32));
}
function hashTinValue(value, env = process.env) {
  const mac = crypto.createHmac('sha256', tinHmacKey(env)).update(String(value)).digest('hex');
  return `v2.${TIN_HMAC_KEY_ID}.${mac}`;
}
function legacyTinHash(value, env = process.env) {
  return crypto.createHmac('sha256', legacyKeyFromEnv(env)).update(String(value)).digest('hex');
}
/** All stored forms a lookup must match during the dual-read window. */
function tinHashCandidates(value, env = process.env) {
  const candidates = [hashTinValue(value, env)];
  if (env.ENCRYPTION_KEY) {
    const legacy = legacyTinHash(value, env);
    if (!candidates.includes(legacy)) candidates.push(legacy);
  }
  return candidates;
}
function verifyTinHash(value, stored, env = process.env) {
  if (!stored) return false;
  return tinHashCandidates(value, env).some((candidate) => {
    const a = Buffer.from(candidate);
    const b = Buffer.from(String(stored));
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  });
}

/**
 * Operator tooling helper (scripts/generateEncryptionKeyring.js): build an
 * explicit wrapped keyring under a fresh KEK. Optionally wraps the current
 * bootstrap DEKs (derived from the old ENCRYPTION_KEY) as retired keys so
 * v2-bootstrap blobs stay readable until the sweeper converts them.
 */
function generateExplicitKeyring({ newKekHex, oldEncryptionKeyHex = null, version = '2026a' }) {
  const kek = parseHexKey('OXSTEED_KEK', newKekHex);
  if (!/^[a-z0-9]{2,16}$/.test(version)) throw new Error('version must be 2-16 lowercase alphanumerics');
  const entries = [];
  for (const purpose of PURPOSES) {
    const keyId = `${purpose}-${version}`;
    entries.push({ keyId, purpose, status: 'active', wrapped: wrapDek(kek, keyId, purpose, crypto.randomBytes(32)) });
  }
  if (oldEncryptionKeyHex) {
    const oldKek = parseHexKey('ENCRYPTION_KEY', oldEncryptionKeyHex);
    for (const purpose of PURPOSES) {
      const keyId = bootstrapKeyId(purpose);
      entries.push({ keyId, purpose, status: 'retired', wrapped: wrapDek(kek, keyId, purpose, deriveBootstrapDek(oldKek, purpose)) });
    }
  }
  return entries;
}

module.exports = {
  PURPOSES,
  DEFAULT_PURPOSE,
  loadKeyring,
  validateKeyringOrThrow,
  keyringStatus,
  encryptValue,
  decryptValue,
  classifyCiphertext,
  hashTinValue,
  legacyTinHash,
  tinHashCandidates,
  verifyTinHash,
  generateExplicitKeyring,
  wrapDek,
  unwrapDek,
  deriveBootstrapDek,
  bootstrapKeyId,
  resetKeyringCacheForTests,
  _internals: { encryptWithKeyring, decryptWithKeyring, normalizeContext, aadFor },
};
