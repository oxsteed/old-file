'use strict';
// OxSteed Verify pure core (approved spec 2026-12-15, section 17):
// OxSteed ID check digit, adult gate, encrypted embeddings with
// per-tenant keys, deduplication verdicts, offline credentials.
const crypto = require('crypto');
const vc = require('../services/verifyCrypto');

const OLD_ENV = { ...process.env };
beforeAll(() => {
  process.env.VERIFY_EMBEDDING_KEY_B64 = crypto.randomBytes(32).toString('base64');
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  process.env.VERIFY_CREDENTIAL_PRIVATE_KEY_PEM =
    privateKey.export({ type: 'pkcs8', format: 'pem' });
  process.env.VERIFY_CREDENTIAL_PUBLIC_KEY_PEM =
    publicKey.export({ type: 'spki', format: 'pem' });
  process.env.VERIFY_FACE_ADAPTER_SECRET = 'test-adapter-secret-at-least-32-chars!!';
  process.env.VERIFY_FACE_ADAPTER_MODELS = 'test-model:64,other-model:32';
});
afterAll(() => { process.env = OLD_ENV; });

describe('OxSteed ID', () => {
  test('generated IDs validate and carry the entity prefix', () => {
    for (const [type, prefix] of [['person', 'OXP'], ['station', 'OXS'], ['business', 'OXB']]) {
      const id = vc.generateOxsteedId(type);
      expect(id.startsWith(`${prefix}-`)).toBe(true);
      expect(vc.isValidOxsteedId(id)).toBe(true);
      expect(vc.parseOxsteedId(id).entityType).toBe(type);
    }
  });
  test('a single digit typo fails the check digit', () => {
    const id = vc.formatOxsteedId('person', '12345678901');
    expect(vc.isValidOxsteedId(id)).toBe(true);
    const typo = id.replace('1234', '1235');
    expect(vc.isValidOxsteedId(typo)).toBe(false);
  });
  test('spoken form without dashes parses to the grouped form', () => {
    const id = vc.formatOxsteedId('helper', '98765432109');
    expect(vc.parseOxsteedId(id.replace(/-/g, '').toLowerCase()).oxsteedId).toBe(id);
  });
  test('garbage is rejected, never guessed', () => {
    expect(vc.parseOxsteedId('OXP-0000')).toBeNull();
    expect(vc.parseOxsteedId('')).toBeNull();
    expect(vc.parseOxsteedId(null)).toBeNull();
  });
});

describe('adult gate', () => {
  test('under 18 is refused, 18 passes, only birth year kept', () => {
    const now = new Date('2026-12-16T12:00:00Z');
    expect(() => vc.ageGate('2008-12-17', now)).toThrow(/adults only/);
    expect(vc.ageGate('2008-12-16', now)).toEqual({ age: 18, birthYear: 2008 });
    expect(() => vc.ageGate('not-a-date', now)).toThrow();
  });
});

// Noncanonical trailing pad bits decode to the same bytes. Writers
// always emit the canonical representation, so such aliases must fail.
function base64Alias(value) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const last = value.indexOf('=') - 1;
  if (last < 0) throw new Error('fixture must have padding');
  const alias = value.slice(0, last) + alphabet[alphabet.indexOf(value[last]) + 1] + value.slice(last + 1);
  expect(Buffer.from(alias, 'base64')).toEqual(Buffer.from(value, 'base64'));
  return alias;
}

describe('encrypted embeddings', () => {
  const vector = Array.from({ length: 64 }, (_, i) => Math.sin(i) / 8);
  test('roundtrip preserves the vector, ciphertext hides it', () => {
    const enc = vc.encryptEmbedding(vector, null);
    expect(enc.ciphertext).not.toContain(String(vector[1]));
    const dec = vc.decryptEmbedding(
      { ciphertext: enc.ciphertext, iv: enc.iv, auth_tag: enc.authTag }, null);
    expect(dec.length).toBe(64);
    expect(Math.abs(dec[3] - vector[3])).toBeLessThan(1e-6);
  });
  test('per-tenant keys cannot decrypt another scope', () => {
    const enc = vc.encryptEmbedding(vector, 'tenant-a');
    expect(() => vc.decryptEmbedding(
      { ciphertext: enc.ciphertext, iv: enc.iv, auth_tag: enc.authTag }, 'tenant-b')).toThrow();
    expect(() => vc.decryptEmbedding(
      { ciphertext: enc.ciphertext, iv: enc.iv, auth_tag: enc.authTag }, null)).toThrow();
  });
  test('unreadable template fails closed 503, never a raw crypto error', () => {
    // The dedup-review rescan decrypts the pending template; a wrong
    // or rotated key there must answer 503, not a 500.
    const enc = vc.encryptEmbedding(vector, 'tenant-a');
    let caught = null;
    try {
      vc.decryptEmbedding(
        { ciphertext: enc.ciphertext, iv: enc.iv, auth_tag: enc.authTag }, 'tenant-b');
    } catch (err) { caught = err; }
    expect(caught).toMatchObject({
      code: 'verify_embedding_unreadable', statusCode: 503,
    });
  });
  test('embedding envelopes reject truncated tags and noncanonical aliases with the existing generic 503', () => {
    const encrypted = vc.encryptEmbedding(vector, 'fixture-tenant');
    const row = { ciphertext: encrypted.ciphertext, iv: encrypted.iv, auth_tag: encrypted.authTag, dimensions: vector.length };
    expect(vc.decryptEmbedding(row, 'fixture-tenant')).toHaveLength(vector.length);
    expect(vc.decryptEmbedding(encrypted, 'fixture-tenant')).toHaveLength(vector.length);
    const variants = [
      ...[4, 8, 12, 15].map(length => ({ auth_tag: Buffer.from(row.auth_tag, 'base64').subarray(0, length).toString('base64') })),
      { auth_tag: base64Alias(row.auth_tag) },
      { auth_tag: row.auth_tag + '=' },
      { iv: row.iv + '=' },
      { iv: Buffer.alloc(11).toString('base64') },
      { ciphertext: base64Alias(row.ciphertext) },
      { ciphertext: row.ciphertext + '!' },
      { auth_tag: '', authTag: row.auth_tag },
      { authTag: 'wrong-fixture' },
      { dimensions: vector.length + 1 },
    ];
    for (const variant of variants) {
      let caught; try { vc.decryptEmbedding({ ...row, ...variant }, 'fixture-tenant'); } catch (err) { caught = err; }
      expect(caught).toMatchObject({ code: 'verify_embedding_unreadable', statusCode: 503 });
    }
  });
  test('authenticated but empty ciphertext cannot become a readable template', () => {
    const key = Buffer.alloc(32, 7);
    const iv = Buffer.alloc(12, 1);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([cipher.update(Buffer.alloc(0)), cipher.final()]);
    let caught; try { vc.decryptEmbedding({ ciphertext: ciphertext.toString('base64'), iv: iv.toString('base64'),
      auth_tag: cipher.getAuthTag().toString('base64') }, null, key); } catch (err) { caught = err; }
    expect(caught).toMatchObject({ code: 'verify_embedding_unreadable', statusCode: 503 });
  });
  test('missing key fails closed, no plaintext fallback', () => {
    const saved = process.env.VERIFY_EMBEDDING_KEY_B64;
    delete process.env.VERIFY_EMBEDDING_KEY_B64;
    expect(vc.embeddingKeyConfigured()).toBe(false);
    expect(() => vc.encryptEmbedding(vector, null)).toThrow(/not configured/);
    process.env.VERIFY_EMBEDDING_KEY_B64 = saved;
  });
  test('zero and malformed vectors are refused', () => {
    expect(() => vc.validateEmbedding(new Array(16).fill(0))).toThrow();
    expect(() => vc.validateEmbedding([1, 2])).toThrow();
    expect(() => vc.validateEmbedding(new Array(16).fill(NaN))).toThrow();
  });
});

describe('deduplication verdicts', () => {
  test('thresholds split clear, review, duplicate', () => {
    expect(vc.dedupVerdict(null)).toBe('clear');
    expect(vc.dedupVerdict(0.30)).toBe('clear');
    expect(vc.dedupVerdict(0.55)).toBe('review');
    expect(vc.dedupVerdict(0.90)).toBe('duplicate');
  });
  test('cosine similarity is one for identical, null on mismatch', () => {
    const v = new Float32Array([1, 2, 3]);
    expect(vc.cosineSimilarity(v, v)).toBeCloseTo(1);
    expect(vc.cosineSimilarity(v, new Float32Array([1, 2]))).toBeNull();
  });
});

describe('credentials', () => {
  test('signed credential verifies offline, tampering fails', () => {
    const token = vc.signCredential({
      sub: 'OXP-1234-5678-9012', tier: 2, notGovernmentId: true,
      exp: new Date(Date.now() + 86400000).toISOString(),
    });
    const ok = vc.verifyCredentialToken(token);
    expect(ok.valid).toBe(true);
    expect(ok.payload.tier).toBe(2);
    const [body, sig] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ sub: 'OXP-1234-5678-9012', tier: 3 }))
      .toString('base64url');
    expect(vc.verifyCredentialToken(`${forged}.${sig}`).valid).toBe(false);
    expect(vc.verifyCredentialToken(`${body}.AAAA`).valid).toBe(false);
    expect(vc.verifyCredentialToken('nonsense').valid).toBe(false);
  });
  test('expired credential fails with reason', () => {
    const token = vc.signCredential({ sub: 'x', exp: new Date(Date.now() - 1000).toISOString() });
    expect(vc.verifyCredentialToken(token)).toMatchObject({ valid: false, reason: 'expired' });
  });
  test('missing signing key fails closed', () => {
    const saved = process.env.VERIFY_CREDENTIAL_PRIVATE_KEY_PEM;
    delete process.env.VERIFY_CREDENTIAL_PRIVATE_KEY_PEM;
    expect(vc.credentialKeysConfigured()).toBe(false);
    expect(() => vc.signCredential({ sub: 'x' })).toThrow(/not configured/);
    process.env.VERIFY_CREDENTIAL_PRIVATE_KEY_PEM = saved;
  });
});

describe('tenant keys', () => {
  test('key is shown once, only its hash is stored', () => {
    const { key, keyPrefix, keyHash } = vc.generateTenantKey();
    expect(key.startsWith('oxv_')).toBe(true);
    expect(keyHash).toBe(vc.hashTenantKey(key));
    expect(keyHash).not.toContain(key.slice(4, 20));
    expect(key.startsWith(keyPrefix)).toBe(true);
  });
});

describe('trusted face adapter attestation', () => {
  const vector = Array.from({ length: 64 }, (_, i) => Math.cos(i) / 8);
  const base = {
    purpose: 'face_enroll', subject: 'user-1', modelId: 'test-model',
    livenessVerdict: 'pass', embedding: vector,
  };
  test('signed attestation verifies and binds purpose, subject, embedding', () => {
    const attestation = vc.signAdapterAttestation(base);
    expect(vc.faceAdapterConfigured()).toBe(true);
    expect(vc.verifyAdapterAttestation({ attestation, ...base }).adapterId)
      .toBe('face-adapter');
    expect(() => vc.verifyAdapterAttestation({
      attestation, ...base, subject: 'user-2',
    })).toThrow(/subject/);
    expect(() => vc.verifyAdapterAttestation({
      attestation, ...base, purpose: 'face_match',
    })).toThrow(/purpose/);
    const other = Array.from({ length: 64 }, (_, i) => Math.sin(i) / 8);
    expect(() => vc.verifyAdapterAttestation({
      attestation, ...base, embedding: other,
    })).toThrow(/embedding/);
    const forged = { ...attestation, signature: 'ab'.repeat(32) };
    expect(() => vc.verifyAdapterAttestation({ attestation: forged, ...base }))
      .toThrow(/signature/);
  });
  test('unconfigured adapter and unlisted model fail closed', () => {
    const attestation = vc.signAdapterAttestation(base);
    expect(() => vc.verifyAdapterAttestation({
      attestation, ...base, modelId: 'rogue-model',
    })).toThrow(/allowlist/);
    expect(() => vc.verifyAdapterAttestation({
      attestation, ...base, modelId: 'other-model',
    })).toThrow(/dimension/);
    const saved = process.env.VERIFY_FACE_ADAPTER_SECRET;
    delete process.env.VERIFY_FACE_ADAPTER_SECRET;
    expect(vc.faceAdapterConfigured()).toBe(false);
    expect(() => vc.verifyAdapterAttestation({ attestation, ...base }))
      .toThrow(/not configured/);
    process.env.VERIFY_FACE_ADAPTER_SECRET = saved;
  });
  test('recovery PIN hashes and verifies without storing the PIN', () => {
    const stored = vc.hashPin('4821');
    // Salted scrypt format proves the PIN is not stored in plaintext.
    // (A substring check is flaky: random base64 can contain '4821' by chance.)
    expect(stored).toMatch(/^scrypt:[A-Za-z0-9+/]{22}==:[A-Za-z0-9+/]{43}=$/);
    expect(vc.verifyPin('4821', stored)).toBe(true);
    expect(vc.verifyPin('0000', stored)).toBe(false);
    expect(vc.verifyPin('4821', 'garbage')).toBe(false);
  });
  test('recovery PIN rejects malformed, empty, truncated and noncanonical stored hashes', () => {
    const pin = '4821';
    const stored = vc.hashPin(pin);
    const [, salt, hash] = stored.split(':');
    expect(vc.verifyPin(pin, stored)).toBe(true);
    expect(vc.verifyPin('0000', stored)).toBe(false);
    const variants = [
      'scrypt:AA==:',
      `scrypt:${salt}:`,
      `scrypt:${salt}:${Buffer.from(hash,'base64').subarray(0, 12).toString('base64')}`,
      `scrypt:${base64Alias(salt)}:${hash}`,
      `scrypt:${salt}:${base64Alias(hash)}`,
      `scrypt:${salt}:${hash}!`,
      `scrypt:${salt}:${hash.replace(/=+$/, '')}`,
      `scrypt:${Buffer.alloc(15).toString('base64')}:${hash}`,
      `scrypt:${Buffer.alloc(15).toString('base64')}:${crypto.scryptSync(pin, Buffer.alloc(15), 32).toString('base64')}`,
    ];
    for (const variant of variants) expect(vc.verifyPin(pin, variant)).toBe(false);
    expect(vc.verifyPin(pin, null)).toBe(false);
  });

});
