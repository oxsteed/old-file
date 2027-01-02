'use strict';
// OxSteed Verify DB suite (approved spec 2026-12-15, section 17;
// PR #1048 hardening D-2271). Runs where STATEMENT_TEST_DATABASE_URL
// points at the migrated disposable database;
// STATEMENT_REQUIRE_DB_TESTS=true makes a missing URL a hard failure
// instead of a silent skip.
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
// Fixed test keys so local reruns can read templates stored by prior
// runs in the shared disposable database. Never production values.
process.env.VERIFY_EMBEDDING_KEY_B64 =
  Buffer.from('oxsteed-verify-test-key-32byte!!').toString('base64');
process.env.VERIFY_FACE_ADAPTER_SECRET = 'test-adapter-secret-at-least-32-chars!!';
process.env.VERIFY_FACE_ADAPTER_MODELS = 'test-model:64,other-model:32';
const keyPair = crypto.generateKeyPairSync('ed25519');
process.env.VERIFY_CREDENTIAL_PRIVATE_KEY_PEM =
  keyPair.privateKey.export({ type: 'pkcs8', format: 'pem' });
process.env.VERIFY_CREDENTIAL_PUBLIC_KEY_PEM =
  keyPair.publicKey.export({ type: 'spki', format: 'pem' });
const vc = require('../services/verifyCrypto');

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
const attest = (purpose, subject, embedding, modelId = 'test-model', livenessVerdict = 'pass') =>
  vc.signAdapterAttestation({ purpose, subject, embedding, modelId, livenessVerdict });

describeDb('oxsteed verify', () => {
  jest.setTimeout(60000);
  let pool; let verify;
  let alice; let bob; let carol; let admin; let dave; let ivan; let judy; let ken;
  const tag = `vx${Date.now()}`;
  const enrollFace = (userId, embedding, opts = {}) => verify.enrollEmbedding({
    userId, embedding, modelId: opts.modelId || 'test-model',
    livenessVerdict: 'pass',
    attestation: attest('face_enroll', userId, embedding, opts.modelId || 'test-model'),
    stepUpVerified: Boolean(opts.stepUpVerified),
  });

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
    dave = await mk('dave'); ivan = await mk('ivan');
    judy = await mk('judy'); ken = await mk('ken');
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
    // Assisted enrollment cannot be self-asserted without a station.
    await expect(verify.enroll({
      userId: bob, dateOfBirth: '1985-03-03', enrolledVia: 'assisted',
    })).rejects.toMatchObject({ code: 'verify_station_invalid' });
  });

  test('face enrollment needs trusted adapter, consent, and liveness, then Tier 1', async () => {
    await verify.grantConsent({ userId: alice, purpose: 'face_dedup', locale: 'ht' });
    await verify.grantConsent({ userId: alice, purpose: 'face_match', locale: 'ht' });
    // Self-asserted embedding and liveness mint nothing.
    await expect(verify.enrollEmbedding({
      userId: alice, embedding: vec(1), modelId: 'test-model', livenessVerdict: 'pass',
    })).rejects.toMatchObject({ code: 'verify_face_attestation_invalid' });
    // Unconfigured adapter fails closed by default.
    const signed = attest('face_enroll', alice, vec(1));
    const saved = process.env.VERIFY_FACE_ADAPTER_SECRET;
    delete process.env.VERIFY_FACE_ADAPTER_SECRET;
    await expect(verify.enrollEmbedding({
      userId: alice, embedding: vec(1), modelId: 'test-model',
      livenessVerdict: 'pass', attestation: signed,
    })).rejects.toMatchObject({ code: 'verify_face_adapter_not_configured' });
    process.env.VERIFY_FACE_ADAPTER_SECRET = saved;
    await expect(verify.enrollEmbedding({
      userId: alice, embedding: vec(1), modelId: 'test-model', livenessVerdict: 'fail',
      attestation: attest('face_enroll', alice, vec(1), 'test-model', 'fail'),
    })).rejects.toMatchObject({ code: 'verify_liveness_required' });
    const done = await enrollFace(alice, vec(1));
    expect(done).toMatchObject({ verdict: 'clear', tier: 1 });
    const { rows } = await pool.query(
      `SELECT e.ciphertext FROM verify_embeddings e
       JOIN verify_identities i ON i.id=e.identity_id
       WHERE i.user_id=$1 AND e.purpose='face_dedup'`, [alice]);
    expect(rows[0].ciphertext).toBeTruthy();
    expect(rows[0].ciphertext).not.toContain(String(vec(1)[1]));
  });

  test('duplicate face is refused pending-only, without revealing the match', async () => {
    await verify.enroll({ userId: bob, dateOfBirth: '1985-03-03', displayName: 'Bob Test' });
    await expect(enrollFace(bob, vec(2)))
      .rejects.toMatchObject({ code: 'verify_consent_required' });
    await verify.grantConsent({ userId: bob, purpose: 'face_dedup', locale: 'en' });
    await expect(enrollFace(bob, vec(1)))
      .rejects.toMatchObject({ code: 'verify_duplicate_face' });
    const mine = await verify.getMyIdentity(bob);
    expect(mine.capabilities.assistedSettlementAvailable).toBe(false);
    expect(mine.identity.tier).toBe(0);
    const { rows } = await pool.query(
      `SELECT e.purpose FROM verify_embeddings e
       JOIN verify_identities i ON i.id=e.identity_id
       WHERE i.user_id=$1 AND e.deleted_at IS NULL`, [bob]);
    expect(rows.map((r) => r.purpose)).toEqual(['face_dedup_pending']);
    const queue = await verify.adminReviewQueue();
    const item = queue.find((q) => q.oxsteed_id === mine.identity.oxsteedId);
    expect(item).toMatchObject({ kind: 'dedup_duplicate', verdict: 'duplicate' });
    expect(Object.keys(item)).not.toContain('ciphertext');
  });

  test('one-to-one face match answers verdict only and refuses replay', async () => {
    const attestation = attest('face_match', alice, vec(1));
    const hit = await verify.faceMatch({
      userId: alice, embedding: vec(1), modelId: 'test-model', attestation,
    });
    expect(hit).toEqual({ verdict: 'match' });
    await expect(verify.faceMatch({
      userId: alice, embedding: vec(1), modelId: 'test-model', attestation,
    })).rejects.toMatchObject({ code: 'verify_face_attestation_replay' });
    const miss = await verify.faceMatch({
      userId: alice, embedding: vec(40), modelId: 'test-model',
      attestation: attest('face_match', alice, vec(40)),
    });
    expect(miss).toEqual({ verdict: 'no_match' });
  });

  test('Tier 2 needs consent and fresh provider evidence, then credentials', async () => {
    await expect(verify.documentTierUpgrade({ userId: alice }))
      .rejects.toMatchObject({ code: 'verify_consent_required' });
    await verify.grantConsent({ userId: alice, purpose: 'document_check', locale: 'ht' });
    // Legacy flippable flags are not evidence.
    await pool.query(
      'UPDATE users SET identity_verified=true, id_verified=true WHERE id=$1', [alice]);
    await expect(verify.documentTierUpgrade({ userId: alice }))
      .rejects.toMatchObject({ code: 'verify_document_not_approved' });
    await pool.query(
      `UPDATE users SET didit_status='verified', didit_verified_at=now(),
              didit_session_id=$2 WHERE id=$1`, [alice, `${tag}-session`]);
    const up = await verify.documentTierUpgrade({ userId: alice });
    expect(up.tier).toBe(2);
    const issued = await verify.issueCredential({ userId: alice, kind: 'printed_card' });
    expect(issued.credential.printedFree).toBe(true);
    expect(issued.printedCard.notGovernmentId).toBe(true);
    expect(issued.credential.claims.name).toBeNull();
    const checked = await verify.verifyCredential({ token: issued.token });
    expect(checked.valid).toBe(true);
    expect(checked.claims.tier).toBe(2);
    await verify.revokeCredential({ userId: alice, credentialId: issued.credential.id });
    expect(await verify.verifyCredential({ token: issued.token }))
      .toMatchObject({ valid: false, reason: 'revoked' });
    const second = await verify.issueCredential({ userId: alice, kind: 'printed_card' });
    expect(second.credential.printedFree).toBe(false);
  });

  test('template replacement at Tier 2 needs match plus step-up and revokes credentials', async () => {
    const qr = await verify.issueCredential({ userId: alice, kind: 'qr' });
    await expect(enrollFace(alice, vec(40), { stepUpVerified: true }))
      .rejects.toMatchObject({ code: 'verify_template_replace_no_match' });
    await expect(enrollFace(alice, vec(1)))
      .rejects.toMatchObject({ code: 'verify_template_replace_stepup_required' });
    // Old template and credential survived both refusals.
    expect((await verify.verifyCredential({ token: qr.token })).valid).toBe(true);
    const replaced = await enrollFace(alice, vec(1), { stepUpVerified: true });
    expect(replaced).toMatchObject({ verdict: 'clear', tier: 2, replaced: true });
    expect(await verify.verifyCredential({ token: qr.token }))
      .toMatchObject({ valid: false, reason: 'revoked' });
    // Duplicate review approval promotes the pending template and
    // grants Tier 1; a note is required for a duplicate.
    const queue = await verify.adminReviewQueue();
    const bobId = (await verify.getMyIdentity(bob)).identity.oxsteedId;
    const item = queue.find((q) => q.oxsteed_id === bobId && q.kind === 'dedup_duplicate');
    await expect(verify.adminDecideReview({
      reviewId: item.id, actorUserId: admin, approve: true,
    })).rejects.toMatchObject({ code: 'verify_review_note_required' });
    const decided = await verify.adminDecideReview({
      reviewId: item.id, actorUserId: admin, approve: true, note: 'false positive verified',
    });
    expect(decided.status).toBe('approved');
    expect((await verify.getMyIdentity(bob)).identity.tier).toBe(1);
  });

  test('tenant attestation is per-use, existence-blind, and replay returns stored verdict', async () => {
    const tenant = await verify.createTenant({ name: `${tag} bank`, actorUserId: admin });
    const issued = await verify.issueTenantKey({
      tenantId: tenant.id, scopes: ['tier_attestation', 'dedup_check', 'dedup_enroll'], actorUserId: admin,
    });
    const auth = await verify.authenticateTenantKey(issued.key);
    const mine = await verify.getMyIdentity(alice);
    const refused = await verify.tenantTierAttestation({
      tenant: auth, oxsteedId: mine.identity.oxsteedId, idempotencyKey: `${tag}-a1`,
    });
    expect(refused).toMatchObject({ verdict: 'not_attested', tier: null, priceMinor: 10 });
    // Unknown ID answers identically: no existence leak.
    const ghost = await verify.tenantTierAttestation({
      tenant: auth, oxsteedId: 'OXP-1234-5678-9015', idempotencyKey: `${tag}-ghost`,
    });
    expect(ghost).toMatchObject({ verdict: 'not_attested', tier: null, priceMinor: 10 });
    await verify.grantConsent({
      userId: alice, purpose: 'tier_attestation', locale: 'fr',
      evidence: { tenantId: tenant.id },
    });
    // Replay of the refused key returns the stored refusal even
    // though consent now exists, and does not consume the consent.
    const replayRefused = await verify.tenantTierAttestation({
      tenant: auth, oxsteedId: mine.identity.oxsteedId, idempotencyKey: `${tag}-a1`,
    });
    expect(replayRefused).toMatchObject({
      verdict: 'not_attested', eventId: refused.eventId, replayed: true,
    });
    const attested = await verify.tenantTierAttestation({
      tenant: auth, oxsteedId: mine.identity.oxsteedId, idempotencyKey: `${tag}-a2`,
    });
    expect(attested).toMatchObject({ verdict: 'attested', tier: 2, priceMinor: 10 });
    const replay = await verify.tenantTierAttestation({
      tenant: auth, oxsteedId: mine.identity.oxsteedId, idempotencyKey: `${tag}-a2`,
    });
    expect(replay).toMatchObject({
      verdict: 'attested', tier: 2, eventId: attested.eventId, replayed: true,
    });
    // Consent was per use: a fresh key without a fresh grant refuses.
    const secondUse = await verify.tenantTierAttestation({
      tenant: auth, oxsteedId: mine.identity.oxsteedId, idempotencyKey: `${tag}-a3`,
    });
    expect(secondUse.verdict).toBe('not_attested');
    // Same key, different request: conflict, never a second answer.
    await expect(verify.tenantTierAttestation({
      tenant: auth, oxsteedId: 'OXP-1234-5678-9015', idempotencyKey: `${tag}-a2`,
    })).rejects.toMatchObject({ code: 'verify_idempotency_conflict' });

    // Tenant dedup scope is populated by enrollment, then checks
    // scan it. Alice's OxSteed-scope template does not leak in.
    const check = (embedding, key, modelId = 'test-model') => verify.tenantDedupCheck({
      tenant: auth, embedding, modelId,
      attestation: attest('tenant_dedup', tenant.id, embedding, modelId),
      idempotencyKey: key,
    });
    const enrollSubject = (subjectRef, embedding, key, modelId = 'test-model') =>
      verify.tenantDedupEnroll({
        tenant: auth, subjectRef, consentRef: `${tag}-consent-${subjectRef}`,
        embedding, modelId,
        attestation: attest('tenant_dedup_enroll',
          `${tenant.id}:${vc.sha256(`${tenant.id}:${subjectRef}`)}`, embedding, modelId),
        idempotencyKey: key,
      });
    expect((await check(vec(1), `${tag}-d0`)).verdict).toBe('clear');
    // A check-only key cannot write templates into the tenant scope.
    const checkOnly = await verify.issueTenantKey({
      tenantId: tenant.id, scopes: ['dedup_check'], actorUserId: admin,
    });
    const checkOnlyAuth = await verify.authenticateTenantKey(checkOnly.key);
    await expect(verify.tenantDedupEnroll({
      tenant: checkOnlyAuth, subjectRef: 'subject-x', consentRef: `${tag}-consent-x`,
      embedding: vec(5), modelId: 'test-model',
      attestation: attest('tenant_dedup_enroll',
        `${tenant.id}:${vc.sha256(`${tenant.id}:subject-x`)}`, vec(5)),
      idempotencyKey: `${tag}-ex`,
    })).rejects.toMatchObject({ code: 'verify_scope_missing' });
    await verify.revokeTenantKey({ keyId: checkOnly.id, actorUserId: admin });
    expect(await enrollSubject('subject-1', vec(1), `${tag}-e1`))
      .toMatchObject({ verdict: 'clear', priceMinor: 20 });
    expect((await check(vec(1), `${tag}-d1`)).verdict).toBe('duplicate');
    const dupEnroll = await enrollSubject('subject-2', vec(1), `${tag}-e2`);
    expect(dupEnroll.verdict).toBe('duplicate');
    // Rejecting the duplicate review deletes only the pending row.
    await verify.adminDecideReview({
      reviewId: dupEnroll.reviewId, actorUserId: admin, approve: false, note: 'confirmed duplicate',
    });
    expect((await check(vec(1), `${tag}-d2`)).verdict).toBe('duplicate');
    // Replay answers from the stored event before attestation is
    // checked: an expired or garbage attestation on a retry of the
    // same request still returns the stored verdict.
    const replayCheck = await verify.tenantDedupCheck({
      tenant: auth, embedding: vec(1), modelId: 'test-model',
      attestation: { garbage: true }, idempotencyKey: `${tag}-d1`,
    });
    expect(replayCheck).toMatchObject({ verdict: 'duplicate', replayed: true });
    const replayEnroll = await verify.tenantDedupEnroll({
      tenant: auth, subjectRef: 'subject-1',
      consentRef: `${tag}-consent-subject-1`,
      embedding: vec(1), modelId: 'test-model',
      attestation: { garbage: true }, idempotencyKey: `${tag}-e1`,
    });
    expect(replayEnroll).toMatchObject({ verdict: 'clear', replayed: true });
    // Same key with a different consent reference is a different
    // request: conflict, never a silent replay.
    await expect(verify.tenantDedupEnroll({
      tenant: auth, subjectRef: 'subject-1', consentRef: `${tag}-consent-other`,
      embedding: vec(1), modelId: 'test-model',
      attestation: { garbage: true }, idempotencyKey: `${tag}-e1`,
    })).rejects.toMatchObject({ code: 'verify_idempotency_conflict' });
    // A different model is incomparable and goes to review, never clear.
    const reviewEnroll = await enrollSubject('subject-3', vec(3).slice(0, 32), `${tag}-e3`, 'other-model');
    expect(reviewEnroll.verdict).toBe('review');
    await verify.adminDecideReview({
      reviewId: reviewEnroll.reviewId, actorUserId: admin, approve: false, note: 'model migration pending',
    });
    await verify.revokeTenantKey({ keyId: issued.id, actorUserId: admin });
    await expect(verify.authenticateTenantKey(issued.key))
      .rejects.toMatchObject({ code: 'verify_tenant_key_invalid' });
  });

  test('concurrent distinct tenant request keys consume exactly one live consent receipt', async () => {
    const tenant = await verify.createTenant({
      name: `${tag} consent-race`, pricing: { tier_attestation: { USD: 17 } }, actorUserId: admin,
    });
    const issued = await verify.issueTenantKey({ tenantId: tenant.id, scopes: ['tier_attestation'], actorUserId: admin });
    const auth = await verify.authenticateTenantKey(issued.key);
    const { identity } = await verify.getMyIdentity(alice);
    const { consent } = await verify.grantConsent({
      userId: alice, purpose: 'tier_attestation', locale: 'ht', evidence: { tenantId: tenant.id },
    });
    const keys = [`${tag}-consent-race-a`, `${tag}-consent-race-b`];
    const call = idempotencyKey => verify.tenantTierAttestation({
      tenant: auth, oxsteedId: identity.oxsteedId, currencyCode: 'USD', idempotencyKey,
    });
    const waitOnConsentUpdate = async (blocker, blockerPid, expected) => {
      const deadline = Date.now() + 5000;
      let waiters = 0;
      do {
        await blocker.query('SELECT pg_stat_clear_snapshot()');
        const { rows: [observation] } = await blocker.query(
          `WITH RECURSIVE chain(first_pid,pid) AS (
             SELECT pid,pid FROM pg_stat_activity
              WHERE datname=current_database() AND pid<>pg_backend_pid()
                AND state='active' AND wait_event_type='Lock'
                AND query LIKE '%UPDATE verify_consent_receipts SET consumed_at=%'
             UNION
             SELECT c.first_pid,b.pid FROM chain c
              CROSS JOIN LATERAL unnest(pg_blocking_pids(c.pid)) AS b(pid)
           )
           SELECT count(DISTINCT first_pid)::int AS n FROM chain WHERE pid=$1`, [blockerPid]);
        waiters = observation.n;
        if (waiters === expected) break;
        await new Promise(resolve => setTimeout(resolve, 20));
      } while (Date.now() < deadline);
      expect(waiters).toBe(expected);
    };
    const blocker = await pool.connect();
    let settled;
    try {
      await blocker.query('BEGIN');
      const { rows: [session] } = await blocker.query('SELECT pg_backend_pid() AS pid');
      await blocker.query('SELECT id FROM verify_consent_receipts WHERE id=$1 FOR UPDATE', [consent.id]);
      // Both actual service transactions must reach the same UPDATE and
      // wait on this exact blocker (directly or through the other waiter).
      // Observe real PG locks, not a fixed sleep or a mocked transaction.
      settled = Promise.allSettled(keys.map(call));
      await waitOnConsentUpdate(blocker, session.pid, 2);
      await blocker.query('COMMIT');
    } finally {
      await blocker.query('ROLLBACK').catch(() => {});
      blocker.release();
      if (settled) await settled;
    }
    const outcomes = await settled;
    expect(outcomes.map(x => x.status)).toEqual(['fulfilled', 'fulfilled']);
    const answers = outcomes.map(x => x.value);
    expect(answers.map(x => x.verdict).sort()).toEqual(['attested', 'not_attested']);
    expect(answers.find(x => x.verdict === 'attested')).toMatchObject({
      tier: identity.tier, oxsteedId: identity.oxsteedId, priceMinor: 17, currencyCode: 'USD',
    });
    const denied = answers.find(x => x.verdict === 'not_attested');
    expect(denied).toMatchObject({ tier: null, priceMinor: 17, currencyCode: 'USD' });
    expect(Object.keys(denied).sort()).toEqual(['currencyCode','eventId','priceMinor','tier','verdict']);
    const { rows: events } = await pool.query(
      `SELECT id,idempotency_key,verdict,consent_receipt_id,price_minor,currency_code
         FROM verify_events WHERE tenant_id=$1 AND idempotency_key=ANY($2::text[])`, [tenant.id, keys]);
    expect(events).toHaveLength(2);
    expect(events.filter(e => e.consent_receipt_id === consent.id)).toHaveLength(1);
    expect(events.find(e => e.verdict === 'not_attested').consent_receipt_id).toBeNull();
    expect(events.every(e => Number(e.price_minor) === 17 && e.currency_code === 'USD')).toBe(true);
    // Each refusal or approval is its own priced verification event,
    // not a payment: retries do not add another event or consume consent.
    for (let i = 0; i < keys.length; i++) {
      const replay = await call(keys[i]);
      expect(replay).toMatchObject({
        eventId: answers[i].eventId, verdict: answers[i].verdict,
        tier: answers[i].tier, priceMinor: 17, replayed: true,
      });
      if (answers[i].verdict === 'not_attested') expect(replay).not.toHaveProperty('oxsteedId');
    }
    const { rows: [after] } = await pool.query(
      `SELECT (SELECT count(*)::int FROM verify_events WHERE tenant_id=$1 AND idempotency_key=ANY($2::text[])) AS events,
              (SELECT count(*)::int FROM verify_consent_receipts WHERE id=$3 AND consumed_at IS NOT NULL) AS consumed,
              (SELECT count(*)::int FROM verify_events WHERE consent_receipt_id=$3) AS uses`,
      [tenant.id, keys, consent.id]);
    expect(after).toEqual({ events: 2, consumed: 1, uses: 1 });
    // A receipt revoked or expired by a concurrent custodian while
    // UPDATE is waiting does not grant a newly completed answer.
    for (const scenario of ['revoked', 'expired']) {
      const { consent: fresh } = await verify.grantConsent({
        userId: alice, purpose: 'tier_attestation', locale: 'ht', evidence: { tenantId: tenant.id },
      });
      const change = await pool.connect();
      let pending;
      try {
        await change.query('BEGIN');
        const { rows: [session] } = await change.query('SELECT pg_backend_pid() AS pid');
        // Model the exact row transition while the old visible version
        // is still valid; commit only after actual service UPDATE waits.
        const sql = scenario === 'revoked'
          ? 'UPDATE verify_consent_receipts SET revoked_at=clock_timestamp() WHERE id=$1'
          : "UPDATE verify_consent_receipts SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1";
        await change.query(sql, [fresh.id]);
        pending = Promise.allSettled([call(`${tag}-consent-race-${scenario}`)]);
        await waitOnConsentUpdate(change, session.pid, 1);
        await change.query('COMMIT');
      } finally {
        await change.query('ROLLBACK').catch(() => {});
        change.release();
        if (pending) await pending;
      }
      const [outcome] = await pending;
      expect(outcome.status).toBe('fulfilled');
      expect(outcome.value).toMatchObject({ verdict:'not_attested', tier:null, priceMinor:17 });
      expect(outcome.value).not.toHaveProperty('oxsteedId');
      const { rows:[state] } = await pool.query(
        `SELECT consumed_at IS NULL AS unconsumed,
             (SELECT count(*)::int FROM verify_events WHERE consent_receipt_id=$1) AS uses
           FROM verify_consent_receipts WHERE id=$1`, [fresh.id]);
      expect(state).toEqual({ unconsumed:true, uses:0 });
    }
    await verify.revokeTenantKey({ keyId: issued.id, actorUserId: admin });
  });

  test('revoking face consent deletes the template; model switch reviews, reject keeps tier', async () => {
    await verify.enroll({ userId: carol, dateOfBirth: '1992-07-07' });
    await verify.grantConsent({ userId: carol, purpose: 'face_dedup', locale: 'es' });
    await verify.grantConsent({ userId: carol, purpose: 'face_match', locale: 'es' });
    expect((await enrollFace(carol, vec(90))).tier).toBe(1);
    const revoked = await verify.revokeConsent({ userId: carol, purpose: 'face_dedup' });
    expect(revoked.tier).toBe(0);
    expect(revoked.deletionReceipt.deleted_count).toBe(1);
    expect(revoked.deletionReceipt.receipt_hash).toHaveLength(64);
    await verify.grantConsent({ userId: carol, purpose: 'face_dedup', locale: 'es' });
    const review = await enrollFace(carol, vec(91).slice(0, 32), { modelId: 'other-model' });
    expect(review).toMatchObject({ verdict: 'review', tier: 0 });
    await verify.adminDecideReview({
      reviewId: review.reviewId, actorUserId: admin, approve: false, note: 'incomparable model',
    });
    expect((await verify.getMyIdentity(carol)).identity.tier).toBe(0);
    expect((await enrollFace(carol, vec(90))).tier).toBe(1);
  });

  test('Tier 3 requires recorded evidence and a noted decision; config validates', async () => {
    await expect(verify.requestTier3({ userId: alice, evidence: {} }))
      .rejects.toMatchObject({ code: 'verify_tier3_evidence_incomplete' });
    const evidence = {
      kind: 'business', evidenceRef: `${tag}-business-license`,
      bondAttested: true, trainingAttested: true,
    };
    const requested = await verify.requestTier3({ userId: alice, evidence });
    const again = await verify.requestTier3({ userId: alice, evidence });
    expect(again).toMatchObject({ reviewId: requested.reviewId, alreadyRequested: true });
    // The deciding admin sees the evidence being validated.
    const tier3Item = (await verify.adminReviewQueue())
      .find((q) => q.id === requested.reviewId);
    expect(tier3Item.evidence).toMatchObject({
      kind: 'business', evidenceRef: `${tag}-business-license`,
      bondAttested: true, trainingAttested: true,
    });
    await expect(verify.adminDecideReview({
      reviewId: requested.reviewId, actorUserId: admin, approve: true,
    })).rejects.toMatchObject({ code: 'verify_review_note_required' });
    await verify.adminDecideReview({
      reviewId: requested.reviewId, actorUserId: admin, approve: true, note: 'bond and training verified',
    });
    expect((await verify.getMyIdentity(alice)).identity.tier).toBe(3);
    await expect(verify.setConfig({
      key: 'dedup_review_threshold', value: 0.99, actorUserId: admin,
    })).rejects.toMatchObject({ code: 'verify_config_value_invalid' });
    await expect(verify.setConfig({
      key: 'pricing', value: { dedup_check: { USD: -1, HTG: 1 } }, actorUserId: admin,
    })).rejects.toMatchObject({ code: 'verify_config_value_invalid' });
    await verify.setConfig({ key: 'printed_card_price_minor', value: 500, actorUserId: admin });
    try {
      await expect(verify.issueCredential({ userId: alice, kind: 'printed_card' }))
        .rejects.toMatchObject({ code: 'verify_printed_card_station_required' });
    } finally {
      await verify.setConfig({ key: 'printed_card_price_minor', value: 0, actorUserId: admin });
    }
  });

  test('concurrent duplicate enrollments serialize on the dedup scope lock', async () => {
    const mk = async (name) => {
      const { rows } = await pool.query(
        `INSERT INTO users (email, password_hash, first_name, last_name, role)
         VALUES ($1,'x',$2,'Test','customer') RETURNING id`,
        [`${tag}-${name}@example.invalid`, name]);
      return rows[0].id;
    };
    const gina = await mk('gina'); const hank = await mk('hank');
    for (const u of [gina, hank]) {
      await verify.enroll({ userId: u, dateOfBirth: '1991-01-01' });
      await verify.grantConsent({ userId: u, purpose: 'face_dedup', locale: 'en' });
    }
    const results = await Promise.allSettled([
      enrollFace(gina, vec(123)), enrollFace(hank, vec(123)),
    ]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(fulfilled[0].value).toMatchObject({ verdict: 'clear', tier: 1 });
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toMatchObject({ code: 'verify_duplicate_face' });
    // A credential whose tier claim went stale reports downgraded.
    const winner = results[0].status === 'fulfilled' ? gina : hank;
    const qr = await verify.issueCredential({ userId: winner, kind: 'qr' });
    await pool.query(
      'UPDATE verify_identities SET tier=0 WHERE user_id=$1', [winner]);
    expect(await verify.verifyCredential({ token: qr.token }))
      .toMatchObject({ valid: false, reason: 'tier_downgraded', currentTier: 0 });
    await pool.query(
      'UPDATE verify_identities SET tier=1 WHERE user_id=$1', [winner]);
  });

  test('recovery is non-oracle and restorative: trusted person rebinds the identity', async () => {
    const aliceIdentity = (await verify.getMyIdentity(alice)).identity;
    const carolIdentity = (await verify.getMyIdentity(carol)).identity;
    await verify.addTrustedPerson({ userId: alice, trustedOxsteedId: carolIdentity.oxsteedId });
    const issued = await verify.issueCredential({ userId: alice, kind: 'qr' });
    const faceEvidence = {
      embedding: vec(1), modelId: 'test-model',
      attestation: attest('recovery_face', aliceIdentity.oxsteedId, vec(1)),
    };
    // The designated trusted person cannot request and self-approve.
    const selfReq = await verify.requestRecovery({
      requesterUserId: carol, oxsteedId: aliceIdentity.oxsteedId,
      method: 'trusted_person', ...faceEvidence,
      attestation: attest('recovery_face', aliceIdentity.oxsteedId, vec(1)),
    });
    expect(selfReq).toEqual({ accepted: true, status: 'pending_review' });
    const carolList = await verify.myRecoveryRequests(carol);
    const selfRow = carolList.find((r) => r.awaiting_me && r.requested_by_me);
    await expect(verify.decideRecovery({
      recoveryId: selfRow.id, deciderUserId: carol, approve: true, viaTrustedPerson: true,
    })).rejects.toMatchObject({ code: 'verify_recovery_self_approve' });
    await verify.decideRecovery({
      recoveryId: selfRow.id, deciderUserId: admin, approve: false, viaTrustedPerson: false,
    });
    const requested = await verify.requestRecovery({
      requesterUserId: dave, oxsteedId: aliceIdentity.oxsteedId,
      method: 'trusted_person', ...faceEvidence,
    });
    const ghost = await verify.requestRecovery({
      requesterUserId: dave, oxsteedId: vc.generateOxsteedId('person'),
      method: 'station_procedure',
    });
    expect(requested).toEqual(ghost);
    const daveList = await verify.myRecoveryRequests(dave);
    expect(daveList.filter((r) => r.requested_by_me && r.status === 'pending'))
      .toHaveLength(2);
    const row = (await verify.myRecoveryRequests(carol))
      .find((r) => r.awaiting_me && r.status === 'pending');
    await expect(verify.decideRecovery({
      recoveryId: row.id, deciderUserId: bob, approve: true, viaTrustedPerson: true,
    })).rejects.toMatchObject({ code: 'verify_recovery_forbidden' });
    const decided = await verify.decideRecovery({
      recoveryId: row.id, deciderUserId: carol, approve: true, viaTrustedPerson: true,
    });
    expect(decided).toMatchObject({ status: 'approved', oxsteedId: aliceIdentity.oxsteedId, tier: 3 });
    expect((await verify.getMyIdentity(dave)).identity.oxsteedId)
      .toBe(aliceIdentity.oxsteedId);
    expect((await verify.getMyIdentity(alice)).identity).toBeNull();
    expect(await verify.verifyCredential({ token: issued.token }))
      .toMatchObject({ valid: false, reason: 'revoked' });
  });

  test('face plus PIN and station procedure recover with evidence, or not at all', async () => {
    const identity = (await verify.getMyIdentity(dave)).identity;
    await verify.setRecoveryPin({ userId: dave, pin: '4821' });
    const request = (pin) => verify.requestRecovery({
      requesterUserId: ivan, oxsteedId: identity.oxsteedId, method: 'face_pin',
      embedding: vec(1), modelId: 'test-model',
      attestation: attest('recovery_face', identity.oxsteedId, vec(1)), pin,
    });
    await request('0000');
    let queue = await verify.adminRecoveryQueue();
    let row = queue.find((r) => r.oxsteed_id === identity.oxsteedId && r.method === 'face_pin');
    await expect(verify.decideRecovery({
      recoveryId: row.id, deciderUserId: admin, approve: true, viaTrustedPerson: false,
    })).rejects.toMatchObject({ code: 'verify_recovery_evidence_insufficient' });
    await verify.decideRecovery({
      recoveryId: row.id, deciderUserId: admin, approve: false, viaTrustedPerson: false,
    });
    await request('4821');
    queue = await verify.adminRecoveryQueue();
    row = queue.find((r) => r.oxsteed_id === identity.oxsteedId && r.method === 'face_pin');
    const decided = await verify.decideRecovery({
      recoveryId: row.id, deciderUserId: admin, approve: true, viaTrustedPerson: false,
    });
    expect(decided.status).toBe('approved');
    expect((await verify.getMyIdentity(ivan)).identity.recoveryPinSet).toBe(true);
    // Station procedure needs a real active station and a note.
    await verify.requestRecovery({
      requesterUserId: judy, oxsteedId: identity.oxsteedId, method: 'station_procedure',
    });
    queue = await verify.adminRecoveryQueue();
    row = queue.find((r) => r.oxsteed_id === identity.oxsteedId && r.method === 'station_procedure');
    await expect(verify.decideRecovery({
      recoveryId: row.id, deciderUserId: admin, approve: true, viaTrustedPerson: false,
    })).rejects.toMatchObject({ code: 'verify_recovery_evidence_insufficient' });
    const { rows: stations } = await pool.query(
      `INSERT INTO credit_stations(owner_user_id, name, country_code, status)
       VALUES ($1,$2,'HT','active') RETURNING id`, [ivan, `${tag} station`]);
    // Citing another operator's station proves nothing: the decider
    // must operate the station that ran the procedure.
    await expect(verify.decideRecovery({
      recoveryId: row.id, deciderUserId: admin, approve: true, viaTrustedPerson: false,
      stationId: stations[0].id, note: 'in-person check with two documents',
    })).rejects.toMatchObject({ code: 'verify_recovery_station_decider_mismatch' });
    const stationDecided = await verify.decideRecovery({
      recoveryId: row.id, deciderUserId: ivan, approve: true, viaTrustedPerson: false,
      stationId: stations[0].id, note: 'in-person check with two documents',
    });
    expect(stationDecided.status).toBe('approved');
    expect((await verify.getMyIdentity(judy)).identity.oxsteedId).toBe(identity.oxsteedId);
    expect((await verify.getMyIdentity(judy)).identity.recoveryPinSet).toBe(false);
  });

  test('enrollment sessions expire honestly and never bill a caller-named tenant', async () => {
    const session = await verify.startEnrollmentSession({ userId: ken, kind: 'self' });
    await pool.query(
      "UPDATE verify_enrollment_sessions SET expires_at=now() - INTERVAL '1 hour' WHERE id=$1",
      [session.id]);
    expect(await verify.completeEnrollmentSession({ sessionId: session.id, userId: ken }))
      .toEqual({ status: 'expired' });
    const { rows } = await pool.query(
      'SELECT status FROM verify_enrollment_sessions WHERE id=$1', [session.id]);
    expect(rows[0].status).toBe('expired');
    const tenant = await verify.createTenant({ name: `${tag} aid`, actorUserId: admin });
    const { rows: stations } = await pool.query(
      `INSERT INTO credit_stations(owner_user_id, name, country_code, status)
       VALUES ($1,$2,'HT','active') RETURNING id`, [admin, `${tag} aid station`]);
    // D-2517: tenant assisted billing starts from the tenant
    // referral the tenant created with its own key. A caller naming
    // a tenant on a self-created session bills nobody and is refused.
    await expect(verify.startEnrollmentSession({
      userId: admin, kind: 'assisted', stationId: stations[0].id, tenantId: tenant.id,
    })).rejects.toMatchObject({ code: 'verify_tenant_session_forbidden' });
    // New nonself invitations cannot be issued without a proven beneficiary.
    for (const kind of ['assisted', 'diaspora_sponsor']) {
      await expect(verify.startEnrollmentSession({ userId: admin, kind, stationId: stations[0].id }))
        .rejects.toMatchObject({ code: 'verify_sponsored_binding_required' });
    }
    await verify.enroll({ userId: ken, dateOfBirth: '1993-04-04' });
    await verify.grantConsent({ userId: ken, purpose: 'face_dedup', locale: 'ht' });
    expect((await enrollFace(ken, vec(77))).tier).toBe(1);
    const own = await verify.startEnrollmentSession({ userId: ken, kind: 'self' });
    await expect(verify.completeEnrollmentSession({ sessionId: own.id, userId: alice }))
      .rejects.toMatchObject({ code: 'verify_session_forbidden' });
    expect(await verify.completeEnrollmentSession({ sessionId: own.id, userId: ken }))
      .toMatchObject({ status: 'completed', tier: 1, event: null });
    await expect(verify.completeEnrollmentSession({ sessionId: own.id, userId: ken }))
      .rejects.toMatchObject({ code: 'verify_session_closed' });

    // Explicit disposable historical rows represent pre-hold sessions.
    // A knowing third party cannot complete either kind, even when active
    // and Tier 1; no generic status/identity update is allowed.
    for (const kind of ['assisted', 'diaspora_sponsor']) {
      const { rows: [pending] } = await pool.query(
        `INSERT INTO verify_enrollment_sessions
           (kind,station_id,created_by_user_id,sponsor_user_id,expires_at)
         VALUES ($1,$2,$3,$4,NOW()+INTERVAL '1 hour') RETURNING id`,
        [kind, stations[0].id, admin, kind === 'diaspora_sponsor' ? admin : null]);
      await expect(verify.completeEnrollmentSession({ sessionId: pending.id, userId: ken }))
        .rejects.toMatchObject({ code: 'verify_sponsored_binding_required' });
      const { rows: [still] } = await pool.query(
        'SELECT status,identity_id,completed_at FROM verify_enrollment_sessions WHERE id=$1', [pending.id]);
      expect(still).toEqual({ status: 'started', identity_id: null, completed_at: null });
      expect(await verify.getEnrollmentSession({ sessionId: pending.id, userId: admin }))
        .toMatchObject({ status: 'started', tier: null });
      await expect(verify.getEnrollmentSession({ sessionId: pending.id, userId: ken }))
        .rejects.toMatchObject({ code: 'verify_session_not_found' });
      await pool.query("UPDATE verify_enrollment_sessions SET expires_at=NOW()-INTERVAL '1 second' WHERE id=$1", [pending.id]);
      expect(await verify.completeEnrollmentSession({ sessionId: pending.id, userId: ken }))
        .toEqual({ status: 'expired' });
    }
  });

  test('pending dedup approval rescans: escalation to duplicate needs a note', async () => {
    const tenant = await verify.createTenant({ name: `${tag} rescan`, actorUserId: admin });
    const issued = await verify.issueTenantKey({
      tenantId: tenant.id, scopes: ['dedup_enroll'], actorUserId: admin,
    });
    const auth = await verify.authenticateTenantKey(issued.key);
    const enrollSubject = (subjectRef, embedding, key) => verify.tenantDedupEnroll({
      tenant: auth, subjectRef, consentRef: `${tag}-consent-${subjectRef}`,
      embedding, modelId: 'test-model',
      attestation: attest('tenant_dedup_enroll',
        `${tenant.id}:${vc.sha256(`${tenant.id}:${subjectRef}`)}`, embedding),
      idempotencyKey: key,
    });
    expect((await enrollSubject('base', vec(210), `${tag}-r0`)).verdict).toBe('clear');
    // Borderline blend against the base template: both subjects sit
    // pending as review, neither scanned against the other pending.
    // The second vector is orthogonalized against the base first, so
    // the blend cosine is a deterministic 0.55 in the review band;
    // a raw random blend wanders across both thresholds run to run.
    const baseVec = vec(210);
    const rawOther = vec(211);
    const dot = baseVec.reduce((sum, v, i) => sum + v * rawOther[i], 0);
    const baseNorm2 = baseVec.reduce((sum, v) => sum + v * v, 0);
    const orth = rawOther.map((v, i) => v - (dot / baseNorm2) * baseVec[i]);
    const orthScale = Math.sqrt(baseNorm2)
      / Math.sqrt(orth.reduce((sum, v) => sum + v * v, 0));
    const blend = baseVec.map((v, i) => 0.55 * v + 0.835 * orthScale * orth[i]);
    const first = await enrollSubject('pend-a', blend, `${tag}-r1`);
    const second = await enrollSubject('pend-b', blend, `${tag}-r2`);
    expect(first.verdict).toBe('review');
    expect(second.verdict).toBe('review');
    // Approving one promotes it; approving the identical other now
    // rescans as duplicate and refuses without a noted override.
    await verify.adminDecideReview({
      reviewId: second.reviewId, actorUserId: admin, approve: true,
    });
    await expect(verify.adminDecideReview({
      reviewId: first.reviewId, actorUserId: admin, approve: true,
    })).rejects.toMatchObject({ code: 'verify_review_rescan_duplicate' });
    const overridden = await verify.adminDecideReview({
      reviewId: first.reviewId, actorUserId: admin, approve: true,
      note: 'same person re-enrolled, verified in person',
    });
    expect(overridden.status).toBe('approved');
    await verify.revokeTenantKey({ keyId: issued.id, actorUserId: admin });
  });

  test('raw biometric payloads are rejected outright', () => {
    expect(() => verify.rejectRawImages({ fingerprint: 'x' })).toThrow(/never accepted/);
    expect(() => verify.rejectRawImages({ selfie: 'data:image/png' })).toThrow(/never accepted/);
    expect(() => verify.rejectRawImages({ embedding: [1] })).not.toThrow();
  });
});
