'use strict';
// OxSteed Verify API (approved spec 2026-12-15, section 17).
// Mounted at /api/verify. Verification events, never data sale: no
// route returns an embedding, a face, a document image, or a
// candidate identity. Raw biometric payloads are rejected outright.
// Admin surfaces carry verdicts and scores only.
const router = require('express').Router();
const { authenticate } = require('../middleware/auth');
const { requireAdmin, requirePermission } = require('../middleware/adminAuth');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const { strictLimiter, authenticatedLimiter } = require('../middleware/rateLimiter');
const verify = require('../services/oxsteedVerifyService');
const { requireSensitiveReauth } = require('../middleware/requireSensitiveReauth');

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const uid = (req) => req.user && req.user.id;
const noStore = (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); };
router.use(noStore);

// Public credential verification: signature and expiry offline, then
// revocation online. Claims only, never document numbers.
router.post('/credentials/verify', strictLimiter, wrap(async (req, res) =>
  res.json(await verify.verifyCredential({ token: req.body.token }))));

// Developer docs and pricing: one catalog truth, verdicts only.
router.get('/products', strictLimiter, wrap(async (req, res) =>
  res.json(await verify.getProductCatalog())));

// External verification service: tenant API key, verdicts only.
const tenantAuth = wrap(async (req, res, next) => {
  req.verifyTenant = await verify.authenticateTenantKey(
    req.get('x-verify-key') || req.get('x-api-key'));
  next();
});
router.post('/tenant/tier-attestation', strictLimiter, tenantAuth, wrap(async (req, res) =>
  res.json(await verify.tenantTierAttestation({
    tenant: req.verifyTenant, oxsteedId: req.body.oxsteedId,
    currencyCode: req.body.currencyCode || 'USD',
    idempotencyKey: req.body.idempotencyKey || req.get('Idempotency-Key'),
  }))));
router.post('/tenant/dedup-check', strictLimiter, tenantAuth, wrap(async (req, res) => {
  verify.rejectRawImages(req.body);
  return res.json(await verify.tenantDedupCheck({
    tenant: req.verifyTenant, embedding: req.body.embedding,
    modelId: req.body.modelId, livenessVerdict: req.body.livenessVerdict,
    attestation: req.body.attestation,
    currencyCode: req.body.currencyCode || 'USD',
    idempotencyKey: req.body.idempotencyKey || req.get('Idempotency-Key'),
  }));
}));
// Tenant dedup enrollment populates the tenant scope the check
// scans: hashed subject reference, tenant-attested consent
// reference, trusted adapter attestation. Verdicts only back.
router.post('/tenant/dedup-enroll', strictLimiter, tenantAuth, wrap(async (req, res) => {
  verify.rejectRawImages(req.body);
  return res.json(await verify.tenantDedupEnroll({
    tenant: req.verifyTenant, subjectRef: req.body.subjectRef,
    consentRef: req.body.consentRef, embedding: req.body.embedding,
    modelId: req.body.modelId, livenessVerdict: req.body.livenessVerdict,
    attestation: req.body.attestation,
    currencyCode: req.body.currencyCode || 'USD',
    idempotencyKey: req.body.idempotencyKey || req.get('Idempotency-Key'),
  }));
}));

for (const [path, method] of [
  ['/tenant/document-check', 'tenantDocumentCheck'],
  ['/tenant/liveness-face-match', 'tenantLivenessFaceMatch'],
  ['/tenant/assisted-enrollment', 'tenantAssistedEnrollment'],
]) {
  router.post(path, strictLimiter, tenantAuth, wrap(async (req, res) => {
    verify.rejectRawImages(req.body);
    return res.json(await verify[method]({
      tenant: req.verifyTenant, subjectRef: req.body.subjectRef,
      consentRef: req.body.consentRef, syntheticVerdict: req.body.syntheticVerdict,
      stationId: req.body.stationId || null,
      currencyCode: req.body.currencyCode || 'USD',
      idempotencyKey: req.body.idempotencyKey || req.get('Idempotency-Key'),
    }));
  }));
}
// Tenant session polling and webhook delivery management. Own
// sessions and deliveries only; verdicts and prices only.
router.get('/tenant/sessions/:id', strictLimiter, tenantAuth, wrap(async (req, res) =>
  res.json(await verify.tenantGetSession({
    tenant: req.verifyTenant, sessionId: req.params.id,
  }))));
router.get('/tenant/webhook-deliveries', strictLimiter, tenantAuth, wrap(async (req, res) =>
  res.json(await verify.tenantWebhookDeliveries({ tenant: req.verifyTenant }))));
router.post('/tenant/webhook-deliveries/:id/retry', strictLimiter, tenantAuth,
  wrap(async (req, res) => res.json(await verify.tenantRetryWebhookDelivery({
    tenant: req.verifyTenant, deliveryId: req.params.id,
  }))));

router.use(authenticate);
router.use(authenticatedLimiter);

// Identity center
router.get('/me', wrap(async (req, res) => res.json(await verify.getMyIdentity(uid(req)))));
router.post('/enroll', rejectImpersonated, wrap(async (req, res) =>
  res.status(201).json(await verify.enroll({
    userId: uid(req), dateOfBirth: req.body.dateOfBirth,
    displayName: req.body.displayName || null,
    countryCode: req.body.countryCode || null,
    // Self-serve enrollment is self only; assisted and sponsored
    // claims ride enrollment sessions, not caller assertion.
    enrolledVia: 'self', stationId: null, entityType: 'person',
  }))));
router.post('/consent', rejectImpersonated, wrap(async (req, res) =>
  res.json(await verify.grantConsent({
    userId: uid(req), purpose: req.body.purpose,
    locale: req.body.locale || 'en', evidence: req.body.evidence || {},
  }))));
router.post('/consent/revoke', rejectImpersonated, wrap(async (req, res) =>
  res.json(await verify.revokeConsent({
    userId: uid(req), purpose: req.body.purpose,
    tenantId: req.body.tenantId || null,
  }))));
router.post('/embeddings/delete', rejectImpersonated, wrap(async (req, res) =>
  res.json(await verify.deleteMyEmbeddings({ userId: uid(req) }))));

// Face enrollment and one-to-one match. Embedding vectors only; the
// licensed model adapter produces them, raw images never enter here.
// Replacing an established template requires fresh step-up proof;
// first enrollment does not. The service re-checks under lock, so a
// template created between this check and the write still refuses.
const templateReplaceStepUp = wrap(async (req, res, next) => {
  if (await verify.hasFaceTemplate(uid(req))) {
    return requireSensitiveReauth(req, res, next);
  }
  return next();
});
router.post('/face/enroll', strictLimiter, rejectImpersonated, templateReplaceStepUp,
  wrap(async (req, res) => {
    verify.rejectRawImages(req.body);
    return res.json(await verify.enrollEmbedding({
      userId: uid(req), embedding: req.body.embedding,
      modelId: req.body.modelId, livenessVerdict: req.body.livenessVerdict,
      attestation: req.body.attestation,
      stepUpVerified: Boolean(req.sensitiveReauthAt),
    }));
  }));
router.post('/face/match', strictLimiter, rejectImpersonated, wrap(async (req, res) => {
  verify.rejectRawImages(req.body);
  return res.json(await verify.faceMatch({
    userId: uid(req), embedding: req.body.embedding,
    modelId: req.body.modelId, livenessVerdict: req.body.livenessVerdict,
    attestation: req.body.attestation,
  }));
}));
router.post('/document-tier', rejectImpersonated, wrap(async (req, res) =>
  res.json(await verify.documentTierUpgrade({ userId: uid(req) }))));
router.post('/tier3/request', rejectImpersonated, wrap(async (req, res) =>
  res.json(await verify.requestTier3({
    userId: uid(req), evidence: req.body.evidence || {},
  }))));

// Credentials: QR, wallet pass payload, printed card.
router.post('/credentials', rejectImpersonated, wrap(async (req, res) =>
  res.status(201).json(await verify.issueCredential({
    userId: uid(req), kind: req.body.kind || 'qr',
    stationId: req.body.stationId || null,
  }))));
router.post('/credentials/:id/revoke', rejectImpersonated, wrap(async (req, res) =>
  res.json(await verify.revokeCredential({ userId: uid(req), credentialId: req.params.id }))));
// Printed-card fulfillment: holder jobs, station queue, operator
// print settlement (payment attested in person), holder cancel.
router.get('/print-jobs', wrap(async (req, res) =>
  res.json(await verify.myPrintJobs(uid(req)))));
router.get('/print-jobs/station-queue', wrap(async (req, res) =>
  res.json(await verify.stationPrintQueue({ operatorUserId: uid(req) }))));
router.post('/print-jobs/:id/printed', strictLimiter, rejectImpersonated,
  requireSensitiveReauth, wrap(async (req, res) =>
    res.json(await verify.markPrintJobPrinted({
      operatorUserId: uid(req), jobId: req.params.id,
      paymentCollected: req.body.paymentCollected === true,
    }))));
router.post('/print-jobs/:id/cancel', rejectImpersonated, wrap(async (req, res) =>
  res.json(await verify.cancelPrintJob({ userId: uid(req), jobId: req.params.id }))));
// Assisted tenant referral settlement by the bound station operator.
router.post('/assisted-sessions/:id/settle', strictLimiter, rejectImpersonated,
  requireSensitiveReauth, wrap(async (req, res) =>
    res.json(await verify.settleAssistedSession({
      operatorUserId: uid(req), sessionId: req.params.id,
      referralCode: req.body.referralCode, verdict: req.body.verdict,
      oxsteedId: req.body.oxsteedId || null,
    }))));

// Trusted persons and recovery. Recovery never relies on an agent
// code alone and never on SMS alone.
router.post('/trusted-persons', rejectImpersonated, wrap(async (req, res) =>
  res.json(await verify.addTrustedPerson({
    userId: uid(req), trustedOxsteedId: req.body.trustedOxsteedId,
  }))));
router.post('/recovery-pin', strictLimiter, rejectImpersonated, requireSensitiveReauth,
  wrap(async (req, res) => res.json(await verify.setRecoveryPin({
    userId: uid(req), pin: req.body.pin,
  }))));
router.post('/recovery', strictLimiter, rejectImpersonated, wrap(async (req, res) => {
  verify.rejectRawImages(req.body);
  return res.json(await verify.requestRecovery({
    requesterUserId: uid(req), oxsteedId: req.body.oxsteedId, method: req.body.method,
    embedding: req.body.embedding || null, modelId: req.body.modelId || null,
    livenessVerdict: req.body.livenessVerdict || 'pass',
    attestation: req.body.attestation || null, pin: req.body.pin || null,
  }));
}));
router.get('/recovery', wrap(async (req, res) =>
  res.json({ requests: await verify.myRecoveryRequests(uid(req)) })));
router.post('/recovery/:id/trusted-decide', strictLimiter, rejectImpersonated, requireSensitiveReauth, wrap(async (req, res) =>
  res.json(await verify.decideRecovery({
    recoveryId: req.params.id, deciderUserId: uid(req),
    approve: Boolean(req.body.approve), viaTrustedPerson: true,
  }))));
// Station-operator recovery: the decider bound to the station that
// ran the procedure is usually not an admin, so this path is
// authenticated (not admin-gated) with fresh step-up, and the
// service binds the decision to a station the caller operates.
// Discovery is by the OxSteed ID the person presents in person;
// there is no browsable operator queue.
router.get('/recovery/station-pending', wrap(async (req, res) =>
  res.json(await verify.stationRecoveryQueue({
    operatorUserId: uid(req), oxsteedId: req.query.oxsteedId || null,
  }))));
router.post('/recovery/:id/station-decide', strictLimiter, rejectImpersonated, requireSensitiveReauth, wrap(async (req, res) =>
  res.json(await verify.decideRecovery({
    recoveryId: req.params.id, deciderUserId: uid(req),
    approve: Boolean(req.body.approve), viaStationOperator: true,
    stationId: req.body.stationId || null, note: req.body.note || null,
  }))));

// Assisted and diaspora-sponsored enrollment sessions.
router.post('/enrollment-sessions', rejectImpersonated, wrap(async (req, res) =>
  res.status(201).json({ session: await verify.startEnrollmentSession({
    userId: uid(req), kind: req.body.kind, stationId: req.body.stationId || null,
    tenantId: req.body.tenantId || null,
  }) })));
router.post('/enrollment-sessions/:id/complete', rejectImpersonated, wrap(async (req, res) =>
  res.json(await verify.completeEnrollmentSession({
    sessionId: req.params.id, userId: uid(req),
  }))));
router.get('/enrollment-sessions/:id', wrap(async (req, res) =>
  res.json({ session: await verify.getEnrollmentSession({
    sessionId: req.params.id, userId: uid(req),
  }) })));

// Admin: verdicts and scores only, tenant management, config without
// deploy, kill switches per product.
const admin = [requireAdmin, requirePermission('manage_operations')];
router.get('/admin/overview', ...admin, wrap(async (req, res) =>
  res.json(await verify.adminOverview())));
router.get('/admin/review-queue', ...admin, wrap(async (req, res) =>
  res.json({ items: await verify.adminReviewQueue() })));
router.post('/admin/review-queue/:id/decide', ...admin, rejectImpersonated, wrap(async (req, res) =>
  res.json(await verify.adminDecideReview({
    reviewId: req.params.id, actorUserId: uid(req),
    approve: Boolean(req.body.approve), note: req.body.note || null,
  }))));
router.put('/admin/config', ...admin, rejectImpersonated, wrap(async (req, res) =>
  res.json({ config: await verify.setConfig({
    key: req.body.key, value: req.body.value, actorUserId: uid(req),
  }) })));
router.post('/admin/identities/:id/status', ...admin, rejectImpersonated, wrap(async (req, res) =>
  res.json(await verify.adminSetIdentityStatus({
    identityId: req.params.id, status: req.body.status, actorUserId: uid(req),
  }))));
router.get('/admin/recovery', ...admin, wrap(async (req, res) =>
  res.json({ items: await verify.adminRecoveryQueue() })));
router.post('/admin/recovery/:id/decide', ...admin, rejectImpersonated, wrap(async (req, res) =>
  res.json(await verify.decideRecovery({
    recoveryId: req.params.id, deciderUserId: uid(req),
    approve: Boolean(req.body.approve), viaTrustedPerson: false,
    stationId: req.body.stationId || null, note: req.body.note || null,
  }))));
router.post('/admin/tenants', ...admin, rejectImpersonated, wrap(async (req, res) =>
  res.status(201).json({ tenant: await verify.createTenant({
    name: req.body.name, pricing: req.body.pricing || {},
    retentionDays: req.body.retentionDays, sandbox: Boolean(req.body.sandbox),
    actorUserId: uid(req),
  }) })));
router.post('/admin/tenants/:id/keys', ...admin, rejectImpersonated, wrap(async (req, res) =>
  res.status(201).json(await verify.issueTenantKey({
    tenantId: req.params.id, scopes: req.body.scopes || [], actorUserId: uid(req),
  }))));
router.post('/admin/tenant-keys/:id/revoke', ...admin, rejectImpersonated, wrap(async (req, res) =>
  res.json(await verify.revokeTenantKey({ keyId: req.params.id, actorUserId: uid(req) }))));
// Tenant webhook endpoint and signing secret (shown once), and the
// delivery retry sweep. No secret is ever read back.
router.put('/admin/tenants/:id/webhook', ...admin, rejectImpersonated, wrap(async (req, res) =>
  res.json(await verify.setTenantWebhook({
    tenantId: req.params.id, webhookUrl: req.body.webhookUrl || null,
    actorUserId: uid(req),
  }))));
router.post('/admin/webhook-deliveries/retry-due', ...admin, rejectImpersonated,
  wrap(async (req, res) => res.json(await verify.retryDueWebhookDeliveries({}))));

module.exports = router;
