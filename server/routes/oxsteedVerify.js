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

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const uid = (req) => req.user && req.user.id;
const noStore = (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); };
router.use(noStore);

// Public credential verification: signature and expiry offline, then
// revocation online. Claims only, never document numbers.
router.post('/credentials/verify', strictLimiter, wrap(async (req, res) =>
  res.json(await verify.verifyCredential({ token: req.body.token }))));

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
    currencyCode: req.body.currencyCode || 'USD',
    idempotencyKey: req.body.idempotencyKey || req.get('Idempotency-Key'),
  }));
}));

router.use(authenticate);
router.use(authenticatedLimiter);

// Identity center
router.get('/me', wrap(async (req, res) => res.json(await verify.getMyIdentity(uid(req)))));
router.post('/enroll', rejectImpersonated, wrap(async (req, res) =>
  res.status(201).json(await verify.enroll({
    userId: uid(req), dateOfBirth: req.body.dateOfBirth,
    displayName: req.body.displayName || null,
    countryCode: req.body.countryCode || null,
    enrolledVia: req.body.enrolledVia || 'self',
    stationId: req.body.stationId || null,
    entityType: req.body.entityType || 'person',
  }))));
router.post('/consent', rejectImpersonated, wrap(async (req, res) =>
  res.json(await verify.grantConsent({
    userId: uid(req), purpose: req.body.purpose,
    locale: req.body.locale || 'en', evidence: req.body.evidence || {},
  }))));
router.post('/consent/revoke', rejectImpersonated, wrap(async (req, res) =>
  res.json(await verify.revokeConsent({ userId: uid(req), purpose: req.body.purpose }))));
router.post('/embeddings/delete', rejectImpersonated, wrap(async (req, res) =>
  res.json(await verify.deleteMyEmbeddings({ userId: uid(req) }))));

// Face enrollment and one-to-one match. Embedding vectors only; the
// licensed model adapter produces them, raw images never enter here.
router.post('/face/enroll', rejectImpersonated, wrap(async (req, res) => {
  verify.rejectRawImages(req.body);
  return res.json(await verify.enrollEmbedding({
    userId: uid(req), embedding: req.body.embedding,
    modelId: req.body.modelId, livenessVerdict: req.body.livenessVerdict,
  }));
}));
router.post('/face/match', rejectImpersonated, wrap(async (req, res) => {
  verify.rejectRawImages(req.body);
  return res.json(await verify.faceMatch({ userId: uid(req), embedding: req.body.embedding }));
}));
router.post('/document-tier', rejectImpersonated, wrap(async (req, res) =>
  res.json(await verify.documentTierUpgrade({ userId: uid(req) }))));
router.post('/tier3/request', rejectImpersonated, wrap(async (req, res) =>
  res.json(await verify.adminRequestTier3({ userId: uid(req) }))));

// Credentials: QR, wallet pass payload, printed card.
router.post('/credentials', rejectImpersonated, wrap(async (req, res) =>
  res.status(201).json(await verify.issueCredential({
    userId: uid(req), kind: req.body.kind || 'qr',
    stationId: req.body.stationId || null,
  }))));
router.post('/credentials/:id/revoke', rejectImpersonated, wrap(async (req, res) =>
  res.json(await verify.revokeCredential({ userId: uid(req), credentialId: req.params.id }))));

// Trusted persons and recovery. Recovery never relies on an agent
// code alone and never on SMS alone.
router.post('/trusted-persons', rejectImpersonated, wrap(async (req, res) =>
  res.json(await verify.addTrustedPerson({
    userId: uid(req), trustedOxsteedId: req.body.trustedOxsteedId,
  }))));
router.post('/recovery', rejectImpersonated, wrap(async (req, res) =>
  res.json(await verify.requestRecovery({
    requesterUserId: uid(req), oxsteedId: req.body.oxsteedId, method: req.body.method,
  }))));
router.get('/recovery', wrap(async (req, res) =>
  res.json({ requests: await verify.myRecoveryRequests(uid(req)) })));
router.post('/recovery/:id/trusted-decide', rejectImpersonated, wrap(async (req, res) =>
  res.json(await verify.decideRecovery({
    recoveryId: req.params.id, deciderUserId: uid(req),
    approve: Boolean(req.body.approve), viaTrustedPerson: true,
  }))));

// Assisted and diaspora-sponsored enrollment sessions.
router.post('/enrollment-sessions', rejectImpersonated, wrap(async (req, res) =>
  res.status(201).json({ session: await verify.startEnrollmentSession({
    userId: uid(req), kind: req.body.kind, stationId: req.body.stationId || null,
  }) })));
router.post('/enrollment-sessions/:id/complete', rejectImpersonated, wrap(async (req, res) =>
  res.json(await verify.completeEnrollmentSession({
    sessionId: req.params.id, userId: uid(req),
  }))));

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
router.post('/admin/recovery/:id/decide', ...admin, rejectImpersonated, wrap(async (req, res) =>
  res.json(await verify.decideRecovery({
    recoveryId: req.params.id, deciderUserId: uid(req),
    approve: Boolean(req.body.approve), viaTrustedPerson: false,
  }))));
router.post('/admin/tenants', ...admin, rejectImpersonated, wrap(async (req, res) =>
  res.status(201).json({ tenant: await verify.createTenant({
    name: req.body.name, pricing: req.body.pricing || {},
    retentionDays: req.body.retentionDays, actorUserId: uid(req),
  }) })));
router.post('/admin/tenants/:id/keys', ...admin, rejectImpersonated, wrap(async (req, res) =>
  res.status(201).json(await verify.issueTenantKey({
    tenantId: req.params.id, scopes: req.body.scopes || [], actorUserId: uid(req),
  }))));
router.post('/admin/tenant-keys/:id/revoke', ...admin, rejectImpersonated, wrap(async (req, res) =>
  res.json(await verify.revokeTenantKey({ keyId: req.params.id, actorUserId: uid(req) }))));

module.exports = router;
