'use strict';
/**
 * Encryption Phase 1 keyring: v2 envelope format, AAD transplant
 * resistance, legacy v1 dual-read, explicit wrapped keyring rotation,
 * unknown-key fail-closed, startup validation, and versioned TIN HMAC
 * with legacy verify (dedupe must not break).
 */
const crypto = require('crypto');
const keyring = require('../utils/encryptionKeyring');

const LEGACY_KEY_HEX = 'a'.repeat(64);
const CTX = { purpose: 'tax', table: 'w9_records', column: 'tin_encrypted', rowId: 42 };

function legacyV1(plaintext, keyHex = LEGACY_KEY_HEX) {
  const key = Buffer.from(keyHex, 'hex');
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = cipher.update(plaintext, 'utf8', 'hex') + cipher.final('hex');
  return `${iv.toString('hex')}:${cipher.getAuthTag().toString('hex')}:${ct}`;
}

describe('v2 envelope keyring (bootstrap-derived DEKs)', () => {
  const env = { ENCRYPTION_KEY: LEGACY_KEY_HEX };
  afterEach(() => keyring.resetKeyringCacheForTests());

  test('writes v2.<keyId>.<iv>.<ciphertext>.<tag> and round-trips', () => {
    const blob = keyring.encryptValue('123-45-6789', CTX, env);
    expect(blob).toMatch(/^v2\.tax-bootstrap-1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(keyring.decryptValue(blob, CTX, env)).toBe('123-45-6789');
    expect(keyring.classifyCiphertext(blob)).toEqual(
      expect.objectContaining({ format: 'v2', keyId: 'tax-bootstrap-1', wellFormed: true }));
  });

  test('rejects truncated tags and noncanonical segment encodings before decrypting', () => {
    const blob = keyring.encryptValue('synthetic fixture', CTX, env);
    const parts = blob.split('.');
    const short = [...parts];
    short[4] = Buffer.from(parts[4], 'base64url').subarray(0, 12).toString('base64url');
    const padded = [...parts];
    padded[3] += '=';
    const junk = [...parts];
    junk[3] += '!';
    const badIv = [...parts];
    badIv[2] = Buffer.alloc(11).toString('base64url');
    const alternate = [...parts];
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    alternate[4] = parts[4].slice(0, -1) + alphabet[alphabet.indexOf(parts[4].slice(-1)) + 1];
    expect(Buffer.from(alternate[4], 'base64url')).toEqual(Buffer.from(parts[4], 'base64url'));
    for (const malformed of [short, padded, junk, badIv, alternate]) {
      const value = malformed.join('.');
      expect(keyring.classifyCiphertext(value)).toEqual(
        expect.objectContaining({ format: 'v2', wellFormed: false }));
      expect(() => keyring.decryptValue(value, CTX, env)).toThrow(/Invalid v2 ciphertext format/);
    }
    expect(keyring.decryptValue(blob, CTX, env)).toBe('synthetic fixture');
    const empty = keyring.encryptValue('', CTX, env);
    expect(keyring.classifyCiphertext(empty).wellFormed).toBe(true);
    expect(keyring.decryptValue(empty, CTX, env)).toBe('');
  });

  test('rejects an odd hexadecimal suffix without treating the legacy envelope as cleartext', () => {
    const blob = legacyV1('legacy fixture');
    expect(keyring.classifyCiphertext(blob + 'f').format).toBe('v1');
    expect(() => keyring.decryptValue(blob + 'f', CTX, env)).toThrow(/Invalid v1 ciphertext format/);
    expect(keyring.decryptValue(blob, CTX, env)).toBe('legacy fixture');
    expect(keyring.decryptValue(legacyV1(''), CTX, env)).toBe('');
  });

  test('random IV: same plaintext encrypts differently', () => {
    expect(keyring.encryptValue('x', CTX, env)).not.toBe(keyring.encryptValue('x', CTX, env));
  });

  test('AAD transplant to another row, column, table, or purpose fails', () => {
    const blob = keyring.encryptValue('secret', CTX, env);
    expect(() => keyring.decryptValue(blob, { ...CTX, rowId: 43 }, env)).toThrow();
    expect(() => keyring.decryptValue(blob, { ...CTX, column: 'other' }, env)).toThrow();
    expect(() => keyring.decryptValue(blob, { ...CTX, table: 'users' }, env)).toThrow();
    expect(() => keyring.decryptValue(blob, { ...CTX, purpose: 'payout' }, env)).toThrow();
  });

  test('per-purpose DEKs: a tax blob does not decrypt under the payout key', () => {
    const blob = keyring.encryptValue('secret', CTX, env);
    const swapped = blob.replace('v2.tax-bootstrap-1.', 'v2.payout-bootstrap-1.');
    expect(() => keyring.decryptValue(swapped, { ...CTX, purpose: 'payout' }, env)).toThrow();
  });

  test('legacy v1 blobs remain readable (dual-read)', () => {
    const blob = legacyV1('legacy-tin');
    expect(keyring.classifyCiphertext(blob).format).toBe('v1');
    expect(keyring.decryptValue(blob, CTX, env)).toBe('legacy-tin');
  });

  test('unknown keyId fails closed', () => {
    const blob = keyring.encryptValue('secret', CTX, env)
      .replace('v2.tax-bootstrap-1.', 'v2.tax-2099z.');
    expect(() => keyring.decryptValue(blob, CTX, env)).toThrow(/Unknown encryption keyId/);
  });

  test('missing key material fails closed; no fallback secret', () => {
    expect(() => keyring.encryptValue('x', CTX, {})).toThrow(/not configured/);
    expect(() => keyring.validateKeyringOrThrow({})).toThrow();
    expect(() => keyring.validateKeyringOrThrow({ ENCRYPTION_KEY: 'short' })).toThrow(/64 hexadecimal/);
  });

  test('startup validation passes in bootstrap mode and reports it honestly', () => {
    expect(keyring.validateKeyringOrThrow(env)).toEqual(
      { mode: 'bootstrap-derived', kekSource: 'ENCRYPTION_KEY-bootstrap' });
    const status = keyring.keyringStatus(env);
    expect(status.bootstrap).toBe(true);
    expect(status.activeKeyIds.tax).toBe('tax-bootstrap-1');
    expect(JSON.stringify(status)).not.toContain(LEGACY_KEY_HEX);
  });
});

describe('explicit wrapped keyring and rotation off ENCRYPTION_KEY', () => {
  afterEach(() => keyring.resetKeyringCacheForTests());

  test('bootstrap blobs stay readable as retired keys under a fresh KEK; new writes use active keys', () => {
    const bootstrapEnv = { ENCRYPTION_KEY: LEGACY_KEY_HEX };
    const oldBlob = keyring.encryptValue('before-rotation', CTX, bootstrapEnv);
    const newKekHex = crypto.randomBytes(32).toString('hex');
    const entries = keyring.generateExplicitKeyring({
      newKekHex, oldEncryptionKeyHex: LEGACY_KEY_HEX, version: '2026a',
    });
    const rotatedEnv = {
      ENCRYPTION_KEY: LEGACY_KEY_HEX,
      OXSTEED_KEK: newKekHex,
      OXSTEED_DEK_KEYRING: JSON.stringify(entries),
    };
    expect(keyring.decryptValue(oldBlob, CTX, rotatedEnv)).toBe('before-rotation');
    const newBlob = keyring.encryptValue('after-rotation', CTX, rotatedEnv);
    expect(newBlob.startsWith('v2.tax-2026a.')).toBe(true);
    expect(keyring.decryptValue(newBlob, CTX, rotatedEnv)).toBe('after-rotation');
    // The old bootstrap-only environment cannot read new-key blobs.
    expect(() => keyring.decryptValue(newBlob, CTX, bootstrapEnv)).toThrow(/Unknown encryption keyId/);
    expect(keyring.validateKeyringOrThrow(rotatedEnv).mode).toBe('explicit-wrapped');
  });

  test('retired key removal makes retired blobs unreadable (rotation drill end state)', () => {
    const bootstrapEnv = { ENCRYPTION_KEY: LEGACY_KEY_HEX };
    const oldBlob = keyring.encryptValue('before-rotation', CTX, bootstrapEnv);
    const newKekHex = crypto.randomBytes(32).toString('hex');
    const entries = keyring.generateExplicitKeyring({ newKekHex, version: '2026a' });
    const env = { OXSTEED_KEK: newKekHex, OXSTEED_DEK_KEYRING: JSON.stringify(entries) };
    expect(() => keyring.decryptValue(oldBlob, CTX, env)).toThrow(/Unknown encryption keyId/);
  });

  test('partial keyring (missing purpose) refuses to load', () => {
    const newKekHex = crypto.randomBytes(32).toString('hex');
    const entries = keyring.generateExplicitKeyring({ newKekHex, version: '2026a' })
      .filter((e) => e.purpose !== 'messaging');
    expect(() => keyring.loadKeyring({
      OXSTEED_KEK: newKekHex, OXSTEED_DEK_KEYRING: JSON.stringify(entries),
    })).toThrow(/no active key for purpose messaging/);
  });

  test('wrapped DEKs require exactly 96-bit IV, 32-byte ciphertext and full 128-bit tag', () => {
    const kek = 'b'.repeat(64);
    const entries = keyring.generateExplicitKeyring({ newKekHex: kek, version: '2026a' });
    const parts = entries[0].wrapped.split('.');
    const short = [...parts];
    short[3] = Buffer.from(parts[3], 'base64url').subarray(0, 12).toString('base64url');
    const padded = [...parts];
    padded[2] += '=';
    const shortCipher = [...parts];
    shortCipher[2] = Buffer.alloc(31).toString('base64url');
    const badIv = [...parts];
    badIv[1] = Buffer.alloc(13).toString('base64url');
    for (const malformed of [short, padded, shortCipher, badIv]) {
      const tampered = [{ ...entries[0], wrapped: malformed.join('.') }, ...entries.slice(1)];
      expect(() => keyring.loadKeyring({
        OXSTEED_KEK: kek, OXSTEED_DEK_KEYRING: JSON.stringify(tampered),
      })).toThrow(/invalid format/);
    }
    expect(keyring.loadKeyring({
      OXSTEED_KEK: kek, OXSTEED_DEK_KEYRING: JSON.stringify(entries),
    }).mode).toBe('explicit-wrapped');
  });

  test('wrong KEK cannot unwrap DEKs', () => {
    const entries = keyring.generateExplicitKeyring({
      newKekHex: crypto.randomBytes(32).toString('hex'), version: '2026a',
    });
    expect(() => keyring.loadKeyring({
      OXSTEED_KEK: crypto.randomBytes(32).toString('hex'),
      OXSTEED_DEK_KEYRING: JSON.stringify(entries),
    })).toThrow();
  });
});

describe('versioned TIN HMAC with legacy dual-verify', () => {
  const env = { ENCRYPTION_KEY: LEGACY_KEY_HEX };
  afterEach(() => keyring.resetKeyringCacheForTests());

  test('new hashes are versioned and verify; legacy bare-hex still verifies', () => {
    const stored = keyring.hashTinValue('123456789', env);
    expect(stored).toMatch(/^v2\.tin-hmac-1\.[0-9a-f]{64}$/);
    expect(keyring.verifyTinHash('123456789', stored, env)).toBe(true);
    expect(keyring.verifyTinHash('987654321', stored, env)).toBe(false);
    const legacy = crypto.createHmac('sha256', Buffer.from(LEGACY_KEY_HEX, 'hex'))
      .update('123456789').digest('hex');
    expect(keyring.verifyTinHash('123456789', legacy, env)).toBe(true);
    expect(keyring.tinHashCandidates('123456789', env)).toEqual([stored, legacy]);
  });

  test('dedicated OXSTEED_TIN_HMAC_KEY changes new hashes; legacy still in candidates', () => {
    const dedicated = { ...env, OXSTEED_TIN_HMAC_KEY: 'b'.repeat(64) };
    const stored = keyring.hashTinValue('123456789', dedicated);
    expect(stored).not.toBe(keyring.hashTinValue('123456789', env));
    expect(keyring.verifyTinHash('123456789', stored, dedicated)).toBe(true);
    expect(keyring.tinHashCandidates('123456789', dedicated)).toHaveLength(2);
  });
});

describe('verifyCrypto parent-key versioning', () => {
  const vc = require('../services/verifyCrypto');
  const saved = { ...process.env };
  afterEach(() => {
    process.env.VERIFY_EMBEDDING_KEY_B64 = saved.VERIFY_EMBEDDING_KEY_B64;
    delete process.env.VERIFY_EMBEDDING_KEY_VERSION;
    delete process.env.VERIFY_EMBEDDING_RETIRED_KEYS_B64;
  });

  test('rows written under a retired parent stay readable; new writes carry the active version', () => {
    const oldKey = crypto.randomBytes(32).toString('base64');
    const newKey = crypto.randomBytes(32).toString('base64');
    process.env.VERIFY_EMBEDDING_KEY_B64 = oldKey;
    delete process.env.VERIFY_EMBEDDING_KEY_VERSION;
    const vector = Array.from({ length: 16 }, (_, i) => i / 16);
    const stored = vc.encryptEmbedding(vector, 'tenant-1');
    expect(stored.keyVersion).toBe(1);

    process.env.VERIFY_EMBEDDING_KEY_B64 = newKey;
    process.env.VERIFY_EMBEDDING_KEY_VERSION = '2';
    process.env.VERIFY_EMBEDDING_RETIRED_KEYS_B64 = JSON.stringify({ 1: oldKey });
    const read = vc.decryptEmbedding(
      { ciphertext: stored.ciphertext, iv: stored.iv, auth_tag: stored.authTag, key_version: 1 },
      'tenant-1');
    expect(read).toHaveLength(16);
    expect(vc.encryptEmbedding(vector, 'tenant-1').keyVersion).toBe(2);

    delete process.env.VERIFY_EMBEDDING_RETIRED_KEYS_B64;
    expect(() => vc.decryptEmbedding(
      { ciphertext: stored.ciphertext, iv: stored.iv, auth_tag: stored.authTag, key_version: 1 },
      'tenant-1')).toThrow(/version 1/);
  });
});
