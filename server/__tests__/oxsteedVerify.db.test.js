'use strict';
// OxSteed Verify DB suite (approved spec 2026-12-15, section 17).
// Runs where STATEMENT_TEST_DATABASE_URL points at the migrated
// disposable database; STATEMENT_REQUIRE_DB_TESTS=true makes a
// missing URL a hard failure instead of a silent skip.
jest.unmock('pg');
jest.unmock('../db');
jest.unmock('../utils/transaction');

const TEST_URL = process.env.STATEMENT_TEST_DATABASE_URL || '';
if (!TEST_URL && process.env.STATEMENT_REQUIRE_DB_TESTS === 'true') {
  throw new Error('STATEMENT_TEST_DATABASE_URL is required when STATEMENT_REQUIRE_DB_TESTS=true');
}
const valid = (() => {
  try {
    const u = new URL(TEST_URL);
    return u.protocol.startsWith('postgres')
      && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
      && u.pathname === '/credit_statement_test';
  } catch { return false; }
})();
if (TEST_URL && !valid && process.env.STATEMENT_REQUIRE_DB_TESTS === 'true') {
  throw new Error('STATEMENT_TEST_DATABASE_URL must be the loopback credit_statement_test database');
}
const describeDb = valid ? describe : describe.skip;
if (valid) { process.env.DATABASE_URL = TEST_URL; }

const crypto = require('crypto');
// Fixed test key so local reruns can read templates stored by prior
// runs in the shared disposable database. Never a production value.
process.env.VERIFY_EMBEDDING_KEY_B64 =
  Buffer.from('oxsteed-verify-test-key-32byte!!').toString('base64');
const keyPair = crypto.generateKeyPairSync('ed25519');
process.env.VERIFY_CREDENTIAL_PRIVATE_KEY_PEM =
  keyPair.privateKey.export({ type: 'pkcs8', format: 'pem' });
process.env.VERIFY_CREDENTIAL_PUBLIC_KEY_PEM =
  keyPair.publicKey.export({ type: 'spki', format: 'pem' });

// Run-unique pseudo-random vectors: dedup scope persists across
// local reruns, and distinct seeds must be uncorrelated.
const RUN_SEED = Date.now() % 100000000;
const vec = (seed) => {
  let s = (RUN_SEED + seed * 7919) >>> 0;
  return Array.from({ length: 64 }, () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s / 4294967296) * 2 - 1;
  });
};

describeDb('oxsteed verify', () => {
  jest.setTimeout(60000);
  let pool; let verify;
  let alice; let bob; let carol; let admin;
  const tag = `vx${Date.now()}`;

  beforeAll(async () => {
    pool = require('../db');
    verify = require('../services/oxsteedVerifyService');
    const mk = async (name, role = 'customer') => {
      const { rows } = await pool.query(
        `INSERT INTO users (email, password_hash, first_name, last_name, role)
         VALUES ($1,'x',$2,'Test',$3) RETURNING id`,
        [`${tag}-${name}@example.invalid`, name, role]);
      return rows[0].id;
    };
    alice = await mk('alice'); bob = await mk('bob');
    carol = await mk('carol'); admin = await mk('admin', 'admin');
  });

  test('enrollment issues a durable OxSteed ID at Tier 0, idempotent', async () => {
    const first = await verify.enroll({
      userId: alice, dateOfBirth: '1990-05-01', displayName: 'Alice Test', countryCode: 'HT',
    });
    expect(first.identity.tier).toBe(0);
    expect(first.identity.oxsteedId).toMatch(/^OXP-\d{4}-\d{4}-\d{4}$/);
    expect(first.identity.notGovernmentId).toBe(true);
    const again = await verify.enroll({ userId: alice, dateOfBirth: '1990-05-01' });
    expect(again.alreadyEnrolled).toBe(true);
    expect(again.identity.oxsteedId).toBe(first.identity.oxsteedId);
    await expect(verify.enroll({ userId: bob, dateOfBirth: '2020-01-01' }))
      .rejects.toMatchObject({ code: 'verify_under_18' });
  });

  test('face enrollment needs consent and liveness, then Tier 1', async () => {
    await expect(verify.enrollEmbedding({
      userId: alice, embedding: vec(1), modelId: 'test-model', livenessVerdict: 'pass',
    })).rejects.toMatchObject({ code: 'verify_consent_required' });
    await verify.grantConsent({ userId: alice, purpose: 'face_dedup', locale: 'ht' });
    await expect(verify.enrollEmbedding({
      userId: alice, embedding: vec(1), modelId: 'test-model', livenessVerdict: 'fail',
    })).rejects.toMatchObject({ code: 'verify_liveness_required' });
    const done = await verify.enrollEmbedding({
      userId: alice, embedding: vec(1), modelId: 'test-model', livenessVerdict: 'pass',
    });
    expect(done).toMatchObject({ verdict: 'clear', tier: 1 });
    // Stored as ciphertext only.
    const { rows } = await pool.query(
      `SELECT e.ciphertext FROM verify_embeddings e
       JOIN verify_identities i ON i.id=e.identity_id WHERE i.user_id=$1`, [alice]);
    expect(rows[0].ciphertext).toBeTruthy();
    expect(rows[0].ciphertext).not.toContain(String(vec(1)[1]));
  });

  test('duplicate face is refused without revealing the match', async () => {
    await verify.enroll({ userId: bob, dateOfBirth: '1985-03-03', displayName: 'Bob Test' });
    await verify.grantConsent({ userId: bob, purpose: 'face_dedup', locale: 'en' });
    await expect(verify.enrollEmbedding({
      userId: bob, embedding: vec(1), modelId: 'test-model', livenessVerdict: 'pass',
    })).rejects.toMatchObject({ code: 'verify_duplicate_face' });
    const mine = await verify.getMyIdentity(bob);
    expect(mine.identity.tier).toBe(0);
    const queue = await verify.adminReviewQueue();
    const item = queue.find((q) => q.oxsteed_id === mine.identity.oxsteedId);
    expect(item).toBeTruthy();
    expect(item.verdict).toBe('duplicate');
    // Admin surface carries no embedding or image fields.
    expect(Object.keys(item)).not.toContain('ciphertext');
  });

  test('one-to-one face match answers verdict only', async () => {
    const hit = await verify.faceMatch({ userId: alice, embedding: vec(1) });
    expect(hit.verdict).toBe('match');
    const miss = await verify.faceMatch({ userId: alice, embedding: vec(40) });
    expect(miss.verdict).toBe('no_match');
  });

  test('Tier 2 needs an approved document check, then credentials', async () => {
    await expect(verify.documentTierUpgrade({ userId: alice }))
      .rejects.toMatchObject({ code: 'verify_document_not_approved' });
    await pool.query(
      `UPDATE users SET didit_status='approved', didit_verified_at=now() WHERE id=$1`, [alice]);
    const up = await verify.documentTierUpgrade({ userId: alice });
    expect(up.tier).toBe(2);
    const issued = await verify.issueCredential({ userId: alice, kind: 'printed_card' });
    expect(issued.credential.printedFree).toBe(true);
    expect(issued.printedCard.notGovernmentId).toBe(true);
    const checked = await verify.verifyCredential({ token: issued.token });
    expect(checked.valid).toBe(true);
    expect(checked.claims.tier).toBe(2);
    expect(checked.claims).not.toHaveProperty('documentNumber');
    await verify.revokeCredential({ userId: alice, credentialId: issued.credential.id });
    const after = await verify.verifyCredential({ token: issued.token });
    expect(after).toMatchObject({ valid: false, reason: 'revoked' });
    // Second printed card is not free by default config price zero,
    // but the free flag must be false.
    const second = await verify.issueCredential({ userId: alice, kind: 'printed_card' });
    expect(second.credential.printedFree).toBe(false);
  });

  test('tenant attestation needs per-tenant consent, prices the event', async () => {
    const tenant = await verify.createTenant({ name: `${tag} bank`, actorUserId: admin });
    const issued = await verify.issueTenantKey({
      tenantId: tenant.id, scopes: ['tier_attestation', 'dedup_check'], actorUserId: admin,
    });
    const auth = await verify.authenticateTenantKey(issued.key);
    const mine = await verify.getMyIdentity(alice);
    const refused = await verify.tenantTierAttestation({
      tenant: auth, oxsteedId: mine.identity.oxsteedId, idempotencyKey: `${tag}-a1`,
    });
    expect(refused.verdict).toBe('consent_required');
    expect(refused.tier).toBeNull();
    await verify.grantConsent({
      userId: alice, purpose: 'tier_attestation', locale: 'fr',
      evidence: { tenantId: tenant.id },
    });
    const attested = await verify.tenantTierAttestation({
      tenant: auth, oxsteedId: mine.identity.oxsteedId, idempotencyKey: `${tag}-a2`,
    });
    expect(attested).toMatchObject({ verdict: 'attested', tier: 2, priceMinor: 10 });
    const replay = await verify.tenantTierAttestation({
      tenant: auth, oxsteedId: mine.identity.oxsteedId, idempotencyKey: `${tag}-a2`,
    });
    expect(replay.eventId).toBe(attested.eventId);
    // Tenant dedup scope is empty, so even Alice's vector is clear
    // there: scopes never leak into each other.
    const dedup = await verify.tenantDedupCheck({
      tenant: auth, embedding: vec(1), idempotencyKey: `${tag}-d1`,
    });
    expect(dedup.verdict).toBe('clear');
    await verify.revokeTenantKey({ keyId: issued.id, actorUserId: admin });
    await expect(verify.authenticateTenantKey(issued.key))
      .rejects.toMatchObject({ code: 'verify_tenant_key_invalid' });
  });

  test('revoking face consent deletes the template with a receipt', async () => {
    await verify.enroll({ userId: carol, dateOfBirth: '1992-07-07' });
    await verify.grantConsent({ userId: carol, purpose: 'face_dedup', locale: 'es' });
    const done = await verify.enrollEmbedding({
      userId: carol, embedding: vec(90), modelId: 'test-model', livenessVerdict: 'pass',
    });
    expect(done.tier).toBe(1);
    const revoked = await verify.revokeConsent({ userId: carol, purpose: 'face_dedup' });
    expect(revoked.tier).toBe(0);
    expect(revoked.deletionReceipt.deleted_count).toBe(1);
    expect(revoked.deletionReceipt.receipt_hash).toHaveLength(64);
    const { rows } = await pool.query(
      `SELECT e.ciphertext, e.deleted_at FROM verify_embeddings e
       JOIN verify_identities i ON i.id=e.identity_id WHERE i.user_id=$1`, [carol]);
    expect(rows[0].ciphertext).toBeNull();
    expect(rows[0].deleted_at).toBeTruthy();
  });

  test('recovery by trusted person revokes old credentials', async () => {
    const aliceIdentity = (await verify.getMyIdentity(alice)).identity;
    const carolIdentity = (await verify.getMyIdentity(carol)).identity;
    await verify.addTrustedPerson({ userId: alice, trustedOxsteedId: carolIdentity.oxsteedId });
    const issued = await verify.issueCredential({ userId: alice, kind: 'qr' });
    const requested = await verify.requestRecovery({
      requesterUserId: bob, oxsteedId: aliceIdentity.oxsteedId, method: 'trusted_person',
    });
    expect(requested.accepted).toBe(true);
    await expect(verify.decideRecovery({
      recoveryId: requested.recovery.id, deciderUserId: bob, approve: true, viaTrustedPerson: true,
    })).rejects.toMatchObject({ code: 'verify_recovery_forbidden' });
    const decided = await verify.decideRecovery({
      recoveryId: requested.recovery.id, deciderUserId: carol, approve: true, viaTrustedPerson: true,
    });
    expect(decided.status).toBe('approved');
    const checked = await verify.verifyCredential({ token: issued.token });
    expect(checked).toMatchObject({ valid: false, reason: 'revoked' });
    // Unknown IDs get the same accepted answer, no probing oracle.
    const ghost = await verify.requestRecovery({
      requesterUserId: bob, oxsteedId: 'OXP-1234-5678-9015', method: 'station_procedure',
    });
    expect(ghost.accepted).toBe(true);
  });

  test('raw biometric payloads are rejected outright', () => {
    expect(() => verify.rejectRawImages({ fingerprint: 'x' }))
      .toThrow(/never accepted/);
    expect(() => verify.rejectRawImages({ selfie: 'data:image/png' }))
      .toThrow(/never accepted/);
    expect(() => verify.rejectRawImages({ embedding: [1] })).not.toThrow();
  });
});
