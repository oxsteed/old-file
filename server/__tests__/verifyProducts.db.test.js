'use strict';
/** Verify products DB seams (D-2513..D-2518). */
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
const describeDb = valid ? describe : describe.skip;
if (valid) { process.env.DATABASE_URL = TEST_URL; }

const crypto = require('crypto');
process.env.VERIFY_EMBEDDING_KEY_B64 =
  Buffer.from('oxsteed-verify-test-key-32byte!!').toString('base64');
process.env.VERIFY_FACE_ADAPTER_SECRET = 'verify-products-db-test-adapter-secret-0123456789';
process.env.VERIFY_FACE_ADAPTER_MODELS = 'test-model:64';
const keyPair = crypto.generateKeyPairSync('ed25519');
process.env.VERIFY_CREDENTIAL_PRIVATE_KEY_PEM =
  keyPair.privateKey.export({ type: 'pkcs8', format: 'pem' });
process.env.VERIFY_CREDENTIAL_PUBLIC_KEY_PEM =
  keyPair.publicKey.export({ type: 'spki', format: 'pem' });
if (!process.env.ENCRYPTION_KEY && !process.env.OXSTEED_KEK) {
  process.env.ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
}
const vc = require('../services/verifyCrypto');

describeDb('verify products', () => {
  jest.setTimeout(60000);
  let pool; let verify;
  let holder; let operator; let admin; let stationId; let identity;
  const tag = `vp${Date.now()}`;
  const vec = (seed) => {
    let s = (seed * 7919 + 13) >>> 0;
    return Array.from({ length: 64 }, () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return (s / 4294967296) * 2 - 1;
    });
  };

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
    holder = await mk('holder'); operator = await mk('operator');
    admin = await mk('admin', 'admin');
    const { rows } = await pool.query(
      `INSERT INTO credit_stations(owner_user_id, name, country_code, status)
       VALUES ($1,$2,'HT','active') RETURNING id`,
      [operator, `${tag} station`]);
    stationId = rows[0].id;
    const enrolled = await verify.enroll({
      userId: holder, dateOfBirth: '1990-05-01', countryCode: 'HT',
    });
    identity = enrolled.identity;
    await verify.grantConsent({ userId: holder, purpose: 'face_dedup', locale: 'ht' });
    const embedding = vec(Date.now() % 100000);
    await verify.enrollEmbedding({
      userId: holder, embedding, modelId: 'test-model', livenessVerdict: 'pass',
      attestation: vc.signAdapterAttestation({
        purpose: 'face_enroll', subject: holder, embedding, modelId: 'test-model',
      }),
    });
  });

  afterAll(async () => {
    await verify.setConfig({ key: 'printed_card_price_minor', value: 0, actorUserId: admin })
      .catch(() => {});
  });

  test('paid printed reissue withholds token until station settlement', async () => {
    const first = await verify.issueCredential({ userId: holder, kind: 'printed_card' });
    expect(first.printedCard.printedFree).toBe(true);
    expect(first.token).toBeTruthy();
    expect(first.printJob.status).toBe('printed');
    await verify.setConfig({
      key: 'printed_card_price_minor', value: 500, actorUserId: admin,
    });
    await expect(verify.issueCredential({ userId: holder, kind: 'printed_card' }))
      .rejects.toMatchObject({ code: 'verify_printed_card_station_required' });
    const paid = await verify.issueCredential({
      userId: holder, kind: 'printed_card', stationId,
    });
    expect(paid.token).toBeNull();
    expect(paid.printedCard.qrToken).toBeNull();
    expect(paid.printJob).toMatchObject({
      status: 'queued', paymentStatus: 'due', priceMinor: 500,
    });
    // Prior card rotated away.
    expect((await verify.verifyCredential({ token: first.token })).valid).toBe(false);
    await expect(verify.markPrintJobPrinted({
      operatorUserId: holder, jobId: paid.printJob.id, paymentCollected: true,
    })).rejects.toMatchObject({ code: 'verify_print_job_operator_mismatch' });
    await expect(verify.markPrintJobPrinted({
      operatorUserId: operator, jobId: paid.printJob.id, paymentCollected: false,
    })).rejects.toMatchObject({ code: 'verify_printed_card_payment_required' });
    const printed = await verify.markPrintJobPrinted({
      operatorUserId: operator, jobId: paid.printJob.id, paymentCollected: true,
    });
    expect(printed.job).toMatchObject({
      status: 'printed', paymentStatus: 'paid_at_station',
    });
    expect((await verify.verifyCredential(
      { token: printed.printedCard.qrToken })).valid).toBe(true);
    await verify.setConfig({
      key: 'printed_card_price_minor', value: 0, actorUserId: admin,
    });
  });

  test('unbound institutional referrals are held without usage events; terminal replay and expiry survive', async () => {
    const tenant = await verify.createTenant({ name: `${tag} tenant`, sandbox: false, actorUserId: admin });
    const key = await verify.issueTenantKey({
      tenantId: tenant.id, scopes: ['assisted_enrollment'], actorUserId: admin,
    });
    const authed = await verify.authenticateTenantKey(key.key);
    await verify.setTenantWebhook({
      tenantId: tenant.id, webhookUrl: 'https://hooks.example.com/verify', actorUserId: admin,
    });
    const terms = { tenant: authed, subjectRef: 'subject-1', consentRef: 'consent-1',
      stationId, currencyCode: 'USD' };
    await expect(verify.tenantAssistedEnrollment({ ...terms, idempotencyKey: `${tag}-new-assisted` }))
      .rejects.toMatchObject({ code: 'verify_sponsored_binding_required' });
    const { rows: [empty] } = await pool.query(
      'SELECT count(*)::int AS n FROM verify_provider_sessions WHERE tenant_id=$1', [tenant.id]);
    expect(empty.n).toBe(0);

    // Seed only disposable historical pre-hold sessions, not new authority.
    const referralCode = 'OXA-SYNTHETIC-REFERRAL';
    const subjectHash = vc.sha256(`${tenant.id}:subject-1`);
    const consentHash = vc.sha256('consent-1');
    const requestHash = vc.sha256(JSON.stringify({
      product: 'assisted_enrollment', subjectRefHash: subjectHash,
      consentRefHash: consentHash, currencyCode: 'USD', stationId,
    }));
    const historical = async suffix => {
      const idempotencyKey = `${tag}-historical-${suffix}`;
      const { rows: [row] } = await pool.query(
        `INSERT INTO verify_provider_sessions
         (tenant_id,product,subject_ref_hash,consent_ref_hash,currency_code,
          price_minor,idempotency_key,request_hash,provider,station_id,referral_code_hash,expires_at)
         VALUES($1,'assisted_enrollment',$2,$3,'USD',150,$4,$5,'station',$6,$7,NOW()+INTERVAL '1 hour')
         RETURNING id`,
        [tenant.id, subjectHash, consentHash, idempotencyKey, requestHash, stationId, vc.sha256(referralCode)]);
      return { id: row.id, idempotencyKey };
    };
    const pending = await historical('pending');
    const replay = await verify.tenantAssistedEnrollment({ ...terms, idempotencyKey: pending.idempotencyKey });
    expect(replay).toMatchObject({ status: 'pending', priceMinor: 150, replayed: true });
    expect(replay.referralCode).toBeUndefined();
    await expect(verify.tenantAssistedEnrollment({ ...terms, subjectRef: 'another', idempotencyKey: pending.idempotencyKey }))
      .rejects.toMatchObject({ code: 'verify_idempotency_conflict' });
    const args = { operatorUserId: operator, sessionId: pending.id,
      referralCode, verdict: 'pass', oxsteedId: identity.oxsteedId };
    await expect(verify.settleAssistedSession({ ...args, operatorUserId: holder }))
      .rejects.toMatchObject({ code: 'verify_assisted_operator_mismatch' });
    await expect(verify.settleAssistedSession({ ...args, referralCode: 'OXA-WRONG' }))
      .rejects.toMatchObject({ code: 'verify_referral_code_invalid' });
    for (const verdict of ['pass', 'fail', 'review']) {
      await expect(verify.settleAssistedSession({ ...args, verdict }))
        .rejects.toMatchObject({ code: 'verify_sponsored_binding_required' });
    }
    const { rows: [still] } = await pool.query(
      'SELECT status,identity_id,event_id,completed_at FROM verify_provider_sessions WHERE id=$1', [pending.id]);
    expect(still).toEqual({ status: 'pending', identity_id: null, event_id: null, completed_at: null });
    expect(await verify.tenantGetSession({ tenant: authed, sessionId: pending.id }))
      .toMatchObject({ status: 'pending', eventId: null });
    await pool.query("UPDATE verify_provider_sessions SET expires_at=NOW()-INTERVAL '1 second' WHERE id=$1",[pending.id]);
    expect(await verify.settleAssistedSession(args)).toMatchObject({ status: 'expired', eventId: null });
    const { rows: [noEffects] } = await pool.query(
      `SELECT (SELECT count(*)::int FROM verify_events WHERE tenant_id=$1) AS events,
              (SELECT count(*)::int FROM verify_webhook_deliveries WHERE tenant_id=$1) AS deliveries`,[tenant.id]);
    expect(noEffects).toEqual({ events: 0, deliveries: 0 });

    // An already stored historical terminal verdict remains a read-only
    // replay. This seeded fixture is not a new verified settlement.
    const done = await historical('completed');
    const { rows: [historicEvent] } = await pool.query(
      `INSERT INTO verify_events(tenant_id,identity_id,product,verdict,price_minor,currency_code,idempotency_key,request_hash,sandbox)
       VALUES($1,$2,'assisted_enrollment','pass',150,'USD',$3,$4,FALSE) RETURNING id`,
      [tenant.id, identity.id, 'session:' + done.id, requestHash]);
    await pool.query(
      "UPDATE verify_provider_sessions SET status='pass',event_id=$2,identity_id=$3,completed_at=NOW() WHERE id=$1",
      [done.id, historicEvent.id, identity.id]);
    const historicalReplay = await verify.tenantAssistedEnrollment({ ...terms, idempotencyKey: done.idempotencyKey });
    expect(historicalReplay).toMatchObject({ status: 'pass', eventId: historicEvent.id, priceMinor: 150, replayed: true });
    expect(historicalReplay.referralCode).toBeUndefined();
    const terminal = await verify.settleAssistedSession({ ...args, sessionId: done.id, verdict: 'fail' });
    expect(terminal).toMatchObject({ status: 'pass', eventId: historicEvent.id, duplicate: true });
    const { rows: [effects] } = await pool.query(
      `SELECT (SELECT count(*)::int FROM verify_events WHERE tenant_id=$1) AS events,
              (SELECT count(*)::int FROM verify_webhook_deliveries WHERE tenant_id=$1) AS deliveries`,[tenant.id]);
    expect(effects).toEqual({ events: 1, deliveries: 0 });
  });

  test('provider webhook settlement is exactly once and expiry is unpriced', async () => {
    const tenant = await verify.createTenant({
      name: `${tag} provider tenant`, sandbox: false, actorUserId: admin,
    });
    const key = await verify.issueTenantKey({
      tenantId: tenant.id, scopes: ['document_check'], actorUserId: admin,
    });
    const authed = await verify.authenticateTenantKey(key.key);
    const hook = await verify.setTenantWebhook({
      tenantId: tenant.id, webhookUrl: 'https://hooks.example.com/verify', actorUserId: admin,
    });
    expect(hook.webhookSecret).toMatch(/^oxv_whsec_/);
    const mkSession = async (providerId, product = 'document_check') => {
      const { rows } = await pool.query(
        `INSERT INTO verify_provider_sessions
           (tenant_id, product, subject_ref_hash, consent_ref_hash, currency_code,
            price_minor, request_hash, provider, provider_session_id, expires_at)
         VALUES ($1,$2,$3,$4,'USD',33,$5,'didit',$6, now() + INTERVAL '1 day')
         RETURNING id`,
        [tenant.id, product, vc.sha256(`${tag}-${providerId}`),
          vc.sha256('consent'), vc.sha256(`req-${providerId}`), providerId]);
      return rows[0].id;
    };
    const doc1 = await mkSession(`${tag}-doc-1`);
    const settled = await verify.settleProviderWebhook({
      providerSessionId: `${tag}-doc-1`, rawStatus: 'Approved',
      vendorData: `verify:${doc1}`,
    });
    expect(settled).toMatchObject({ matched: true, status: 'pass' });
    const dup = await verify.settleProviderWebhook({
      providerSessionId: `${tag}-doc-1`, rawStatus: 'Declined',
      vendorData: `verify:${doc1}`,
    });
    expect(dup).toMatchObject({ matched: true, duplicate: true, status: 'pass' });
    const doc2 = await mkSession(`${tag}-doc-2`);
    const expired = await verify.settleProviderWebhook({
      providerSessionId: `${tag}-doc-2`, rawStatus: 'Expired',
      vendorData: `verify:${doc2}`,
    });
    expect(expired).toMatchObject({ matched: true, status: 'expired' });
    const { rows: events } = await pool.query(
      `SELECT verdict, price_minor FROM verify_events WHERE tenant_id=$1`,
      [tenant.id]);
    expect(events).toHaveLength(1);
    expect(Number(events[0].price_minor)).toBe(33);
    // Preserve the real supported provider event's durable webhook
    // delivery, signature and privacy assertions from the old assisted case.
    const deliveries = await verify.tenantWebhookDeliveries({ tenant: authed });
    expect(deliveries.deliveries).toHaveLength(1);
    let deliveredBody = null;
    let deliveredSig = null;
    const attempt = await verify.attemptWebhookDelivery(deliveries.deliveries[0].id, {
      fetchImpl: async (_url, opts) => {
        deliveredBody = JSON.parse(opts.body);
        deliveredSig = opts.headers['X-OxSteed-Verify-Signature'];
        return { status: 200 };
      },
    });
    expect(attempt.delivered).toBe(true);
    expect(deliveredBody).toMatchObject({ type: 'verify.verdict', product: 'document_check', verdict: 'pass' });
    expect(JSON.stringify(deliveredBody)).not.toContain(`${tag}-doc-1`);
    expect(deliveredSig).toMatch(/^sha256=[0-9a-f]{64}$/);
    const unknown = await verify.settleProviderWebhook({
      providerSessionId: `${tag}-unknown`, rawStatus: 'Approved',
      vendorData: `verify:${doc1}`,
    });
    expect(unknown).toEqual({ matched: false });
    // An ordinary OxSteed user session (vendor_data is the user id,
    // not the verify label) never enters tenant settlement, even
    // when its provider session id collides with a tenant row.
    const userSession = await verify.settleProviderWebhook({
      providerSessionId: `${tag}-doc-2`, rawStatus: 'Approved',
      vendorData: admin,
    });
    expect(userSession).toEqual({ matched: false });
    const unlabeled = await verify.settleProviderWebhook({
      providerSessionId: `${tag}-doc-2`, rawStatus: 'Approved',
    });
    expect(unlabeled).toEqual({ matched: false });
  });

  test('sandbox stays synthetic and zero-priced; tenant billing cannot be self-asserted', async () => {
    const tenant = await verify.createTenant({
      name: `${tag} sandbox`, sandbox: true, actorUserId: admin,
    });
    const key = await verify.issueTenantKey({
      tenantId: tenant.id, scopes: ['document_check','assisted_enrollment'], actorUserId: admin,
    });
    const authed = await verify.authenticateTenantKey(key.key);
    const out = await verify.tenantDocumentCheck({
      tenant: authed, subjectRef: 's1', consentRef: 'c1',
      syntheticVerdict: 'review', idempotencyKey: `${tag}-sandbox`,
    });
    expect(out).toMatchObject({
      verdict: 'review', priceMinor: 0, sandbox: true, synthetic: true,
    });
    expect(await verify.tenantAssistedEnrollment({
      tenant: authed, subjectRef: 'sandbox-subject', consentRef: 'sandbox-consent',
      syntheticVerdict: 'pass', idempotencyKey: `${tag}-sandbox-assisted`,
    })).toMatchObject({ verdict: 'pass', priceMinor: 0, sandbox: true, synthetic: true });
    await expect(verify.startEnrollmentSession({
      userId: holder, kind: 'assisted', stationId, tenantId: tenant.id,
    })).rejects.toMatchObject({ code: 'verify_tenant_session_forbidden' });
  });
});
