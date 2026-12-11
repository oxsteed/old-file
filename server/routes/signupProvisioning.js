'use strict';

/**
 * Signup provisioning requests (PR #804 G-4 / G-23 / G-35).
 *   app.use('/api/me', meRouter)                                applicant
 *   app.use('/api/admin/signup-provisioning-requests', adminRouter) reviewers
 *
 * Thin HTTP layer: validation, flags and error mapping. The service owns
 * authority; a decision here grants nothing by itself.
 */

const express = require('express');
const { authenticate } = require('../middleware/auth');
const { requireAdmin } = require('../middleware/adminAuth');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const logger = require('../utils/logger');
const service = require('../services/signupProvisioningService');
const { notifyReviewCaseAssigned } = require('../services/reviewCaseAssignmentNotifications');
// Group 19 second half, G19-A9 (D-1396): provisioning lifecycle notices.
const {
  notifyProvisioningDecided,
  notifyProvisioningHandedOff,
  notifyProvisioningIssued,
  notifyProvisioningIssuanceFailed,
  notifyProvisioningOwnerReady,
  notifyProvisioningComplete,
} = require('../services/provisioningNotifications');

function fail(res, e, ctx) {
  const status = e && (e.statusCode || e.status);
  if (status && status < 500 && e.code) {
    const body = { error: e.message, code: e.code };
    if (e.fields && Object.keys(e.fields).length) body.fields = e.fields;
    if (e.current) body.current = e.current;
    return res.status(status).json(body);
  }
  logger.error('signup provisioning request failed', { ctx, error: e && e.message, code: e && e.code });
  return res.status(500).json({ error: 'Something went wrong. Please try again.', code: 'internal_error' });
}

const wrap = (ctx, fn) => async (req, res) => {
  try { await fn(req, res); } catch (e) { return fail(res, e, ctx); }
};

// G17-A5: every provisioning mutation honors Idempotency-Key through the
// same wrapper as the access half. The fingerprint binds the action, the
// target id and the request body; a retry with the same key replays the
// stored response instead of re-running the mutation (a retried escalate
// no longer double-writes, a retried transfer replays its success).
// Notices fire only on the first run, never on a replay.
async function mutate(req, action, work) {
  const { replay, body } = await service.idempotentMutation(
    req.user.id,
    req.get('Idempotency-Key') || null,
    `provisioning:${action}`,
    req.params.id || req.params.exceptionId || null,
    req.body || {},
    work,
  );
  return { result: body, replay };
}

const meRouter = express.Router();

meRouter.get('/signup-provisioning-requests', authenticate, wrap('me.provisioning.list', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json({ requests: await service.listMine(req.user.id) });
}));

// D-1053 (Group 17 slice 5, 875): the applicant's decision receipt for a
// decided request. Owner-only; no terminal decision yet is a 404.
meRouter.get('/signup-provisioning-requests/:id/receipt', authenticate, wrap('me.provisioning.receipt', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json(await service.getReceipt({ userId: req.user.id, id: req.params.id }));
}));

// Only the partner invite-only path creates a request from the client: a
// non-helper who picks the partner card asks for partner access. Staff and
// device requests are created by signup itself (signupIntent.finalize), so
// they cannot be re-created from here.
meRouter.post('/signup-provisioning-requests', authenticate, rejectImpersonated, wrap('me.provisioning.create', async (req, res) => {
  const body = req.body || {};
  if (body.kind !== 'partner_application') {
    return res.status(400).json({ error: 'Only a partner application can be requested here.', code: 'validation_failed' });
  }
  const { result } = await mutate(req, 'create', () => service.createRequest(req.user.id, {
    kind: 'partner_application',
    intent: 'join_partner',
    note: body.note,
    intake: body.intake,
  }));
  return res.status(result.created ? 201 : 200).json(result);
}));

// Group 19 second half, item 951 (D-1391): the applicant completes the
// structured intake on their own pending request. Signup-created rows
// start with no intake, so this is how the reviewer gets the full ask.
meRouter.post('/signup-provisioning-requests/:id/intake', authenticate, rejectImpersonated, wrap('me.provisioning.intake', async (req, res) => {
  const { result } = await mutate(req, 'intake', () => service.completeIntake({ userId: req.user.id, id: req.params.id, intake: (req.body || {}).intake }));
  return res.json(result);
}));

// Group 19 second half, item 959 (D-1395): the applicant acknowledges
// receipt of the issued credential, once-only, after issuance.
meRouter.post('/signup-provisioning-requests/:id/acknowledge-owner', authenticate, rejectImpersonated, wrap('me.provisioning.acknowledgeOwner', async (req, res) => {
  const { result, replay } = await mutate(req, 'acknowledge-owner', () => service.acknowledgeOwner({ userId: req.user.id, id: req.params.id, note: req.body?.note, expectedVersion: req.body?.expectedVersion }));
  // Group 19 second half, G19-A9 (D-1396): when this ack completes the
  // second of the two pre-close steps, the case owner is told the case
  // is ready for final acknowledgment.
  if (!replay && result.request.ownerAcknowledgedAt && result.request.activationVerifiedAt) {
    await notifyProvisioningOwnerReady({ requestId: req.params.id, kind: result.request.kind, actorId: req.user.id, version: result.request.version });
  }
  return res.json(result);
}));

// Group 19 second half, item 960 (D-1395): the applicant attests they
// used the issued credential (applicant_attestation), once-only.
meRouter.post('/signup-provisioning-requests/:id/verify-activation', authenticate, rejectImpersonated, wrap('me.provisioning.verifyActivation', async (req, res) => {
  const { result, replay } = await mutate(req, 'verify-activation-owner', () => service.verifyActivation({ userId: req.user.id, id: req.params.id, note: req.body?.note, expectedVersion: req.body?.expectedVersion }));
  // Group 19 second half, G19-A9 (D-1396): see acknowledge-owner above.
  if (!replay && result.request.ownerAcknowledgedAt && result.request.activationVerifiedAt) {
    await notifyProvisioningOwnerReady({ requestId: req.params.id, kind: result.request.kind, actorId: req.user.id, version: result.request.version });
  }
  return res.json(result);
}));

const adminRouter = express.Router();
adminRouter.use(authenticate, requireAdmin);

adminRouter.get('/', wrap('admin.provisioning.list', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json(await service.listQueue({ status: req.query.status || 'pending', kind: req.query.kind || null, assigned: req.query.assigned || null, team: req.query.team || null, limit: req.query.limit, after: req.query.after || null, reviewer: req.user }));
}));

// D-1063 (Group 17 slice 7, 885): the exception tracker. Registered
// above /:id so the literal path is never read as an id.
adminRouter.get('/exceptions', wrap('admin.provisioning.exceptions', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json(await service.listExceptions({ reviewer: req.user }));
}));

adminRouter.get('/:id/reviewers', wrap('admin.provisioning.reviewers', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json(await service.listEligibleReviewers({ reviewerId: req.user.id, id: req.params.id }));
}));

// D-1054/D-1055/D-1057/D-1058 (Group 17 slice 6): correct the decision
// note, save the private note, preview the disclosure, and read the
// retention summary.
adminRouter.post('/:id/decision-note', rejectImpersonated, wrap('admin.provisioning.decision-note', async (req, res) => {
  const { result } = await mutate(req, 'decision-note', () => service.editDecisionNote({ reviewerId: req.user.id, id: req.params.id, note: req.body?.note, expectedVersion: req.body?.expectedVersion }));
  return res.json(result);
}));

adminRouter.put('/:id/private-note', rejectImpersonated, wrap('admin.provisioning.private-note', async (req, res) => {
  const { result } = await mutate(req, 'private-note', () => service.savePrivateNote({ reviewerId: req.user.id, id: req.params.id, note: req.body?.note, expectedVersion: req.body?.expectedVersion }));
  return res.json(result);
}));

adminRouter.get('/:id/disclosure-preview', wrap('admin.provisioning.disclosure-preview', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json(await service.getDisclosurePreview({ reviewerId: req.user.id, id: req.params.id }));
}));

adminRouter.get('/:id/retention', wrap('admin.provisioning.retention', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json(await service.getRetention({ reviewerId: req.user.id, id: req.params.id }));
}));

// D-1042/D-1043 (Group 17 slice 3, 864/865): one request with its
// timeline, duplicates, and linked duplicate, if any.
adminRouter.get('/:id', wrap('admin.provisioning.get', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  return res.json(await service.getForReview({ reviewerId: req.user.id, id: req.params.id }));
}));

// D-1043: link / unlink a duplicate request.
adminRouter.post('/:id/link-duplicate', rejectImpersonated, wrap('admin.provisioning.link-duplicate', async (req, res) => {
  const { result } = await mutate(req, 'link-duplicate', () => service.linkDuplicate({ reviewerId: req.user.id, id: req.params.id, duplicateOfId: req.body?.duplicateOfId }));
  return res.json(result);
}));

adminRouter.post('/:id/unlink-duplicate', rejectImpersonated, wrap('admin.provisioning.unlink-duplicate', async (req, res) => {
  const { result } = await mutate(req, 'unlink-duplicate', () => service.unlinkDuplicate({ reviewerId: req.user.id, id: req.params.id }));
  return res.json(result);
}));

// D-1034 (Group 17 slice 2, 856): claim a pending request.
adminRouter.post('/:id/claim', rejectImpersonated, wrap('admin.provisioning.claim', async (req, res) => {
  const { result } = await mutate(req, 'claim', () => service.claim({ reviewerId: req.user.id, id: req.params.id }));
  return res.json(result);
}));

// D-1035/D-1037 (Group 17 slice 2, 857/859): transfer a claimed request
// to another eligible reviewer, then tell the new owner. The notice fires
// after the transfer commits; the notifier contains its own failures, so
// a notification failure can never fail the transfer response. The key
// binds the transfer (request + new assigned_at), so a retry dedupes.
adminRouter.post('/:id/transfer', rejectImpersonated, wrap('admin.provisioning.transfer', async (req, res) => {
  const { result, replay } = await mutate(req, 'transfer', () => service.transfer({ reviewerId: req.user.id, id: req.params.id, toReviewerId: req.body?.toReviewerId, note: req.body?.note }));
  if (!replay) await notifyReviewCaseAssigned({
    kind: 'provisioning', caseId: String(req.params.id), caseLabel: result.request.kind,
    toReviewerId: result.request.assignedReviewerId, actorId: req.user.id,
    idempotencyKey: `review-prov-transfer:${req.params.id}:${new Date(result.request.assignedAt).toISOString()}`,
  });
  return res.json(result);
}));

// D-1038 (Group 17 slice 2, 860): escalate a pending request with a reason.
adminRouter.post('/:id/escalate', rejectImpersonated, wrap('admin.provisioning.escalate', async (req, res) => {
  const { result } = await mutate(req, 'escalate', () => service.escalate({ reviewerId: req.user.id, id: req.params.id, reason: req.body?.reason }));
  return res.json(result);
}));

// D-1059..D-1063 (Group 17 slice 7): hand an approved request off to
// its owning team, record the issuance the team reports, acknowledge
// completion, and file / resolve provisioning exceptions.
adminRouter.post('/:id/handoff', rejectImpersonated, wrap('admin.provisioning.handoff', async (req, res) => {
  const { result, replay } = await mutate(req, 'handoff', () => service.handoff({ reviewerId: req.user.id, id: req.params.id, team: req.body?.team, note: req.body?.note, expectedVersion: req.body?.expectedVersion, manifest: req.body?.manifest }));
  // Group 19 second half, G19-A9 (D-1396): tell the applicant and the
  // kind's reviewers the case moved to its owning team. The notice
  // fires after the handoff commits and never fails the response.
  if (!replay) await notifyProvisioningHandedOff({
    requestId: req.params.id, applicantId: result.request.userId, kind: result.request.kind,
    team: result.request.owningTeam, actorId: req.user.id, version: result.request.version,
  });
  return res.json(result);
}));

// Group 19 second half, item 957 (D-1394): record or replace the
// approved scope manifest on an approved request that has not been
// issued yet. The escape hatch for a row handed off before any
// manifest was recorded; issuance still requires one.
adminRouter.post('/:id/manifest', rejectImpersonated, wrap('admin.provisioning.manifest', async (req, res) => {
  const { result } = await mutate(req, 'manifest', () => service.setManifest({ reviewerId: req.user.id, id: req.params.id, manifest: req.body?.manifest, expectedVersion: req.body?.expectedVersion }));
  return res.json(result);
}));

adminRouter.post('/:id/issuance', rejectImpersonated, wrap('admin.provisioning.issuance', async (req, res) => {
  const { result, replay } = await mutate(req, 'issuance', () => service.reportIssuance({ reviewerId: req.user.id, id: req.params.id, outcome: req.body?.outcome, reference: req.body?.reference, note: req.body?.note, expectedVersion: req.body?.expectedVersion }));
  // Group 19 second half, G19-A9 (D-1396): the applicant is told either
  // way. An issued credential asks them to acknowledge receipt and
  // confirm it works; a failed one says the team will follow up.
  if (!replay && result.request.issuanceStatus === 'issued') {
    await notifyProvisioningIssued({ requestId: req.params.id, applicantId: result.request.userId, kind: result.request.kind, version: result.request.version });
  } else if (!replay && result.request.issuanceStatus === 'failed') {
    await notifyProvisioningIssuanceFailed({ requestId: req.params.id, applicantId: result.request.userId, kind: result.request.kind, version: result.request.version });
  }
  return res.json(result);
}));

adminRouter.post('/:id/acknowledge', rejectImpersonated, wrap('admin.provisioning.acknowledge', async (req, res) => {
  const { result, replay } = await mutate(req, 'acknowledge', () => service.acknowledge({ reviewerId: req.user.id, id: req.params.id, note: req.body?.note, expectedVersion: req.body?.expectedVersion }));
  // Group 19 second half, G19-A9 (D-1396): provisioning complete, tell
  // the applicant.
  if (!replay) await notifyProvisioningComplete({ requestId: req.params.id, applicantId: result.request.userId, kind: result.request.kind, version: result.request.version });
  return res.json(result);
}));

// Group 19 second half, item 960 (D-1395): the owning team attests
// they verified the issued credential works (team_attestation), the
// alternative to the applicant's own attestation.
adminRouter.post('/:id/verify-activation', rejectImpersonated, wrap('admin.provisioning.verifyActivation', async (req, res) => {
  const { result, replay } = await mutate(req, 'verify-activation-team', () => service.verifyActivationByTeam({ reviewerId: req.user.id, id: req.params.id, note: req.body?.note, expectedVersion: req.body?.expectedVersion }));
  // Group 19 second half, G19-A9 (D-1396): the team's attestation can
  // complete the second pre-close step; the owner-ready notice goes to
  // the case owner, not back to this actor.
  if (!replay && result.request.ownerAcknowledgedAt && result.request.activationVerifiedAt) {
    await notifyProvisioningOwnerReady({ requestId: req.params.id, kind: result.request.kind, actorId: req.user.id, version: result.request.version });
  }
  return res.json(result);
}));

adminRouter.post('/:id/exceptions', rejectImpersonated, wrap('admin.provisioning.exception-file', async (req, res) => {
  const { result } = await mutate(req, 'exception-file', () => service.fileException({ reviewerId: req.user.id, id: req.params.id, reason: req.body?.reason, detail: req.body?.detail }));
  return res.json(result);
}));

adminRouter.post('/exceptions/:exceptionId/resolve', rejectImpersonated, wrap('admin.provisioning.exception-resolve', async (req, res) => {
  const { result } = await mutate(req, 'exception-resolve', () => service.resolveException({ reviewerId: req.user.id, exceptionId: req.params.exceptionId, resolution: req.body?.resolution }));
  return res.json(result);
}));

adminRouter.post('/:id/approve', rejectImpersonated, wrap('admin.provisioning.approve', async (req, res) => {
  // D-1051 (Group 17 slice 5, 873): the decide is optimistic-locked on
  // the version the reviewer opened; a stale read 409s with the current
  // row instead of silently winning a race.
  const { result, replay } = await mutate(req, 'approve', () => service.decide({ reviewerId: req.user.id, id: req.params.id, decision: 'approved', note: req.body?.note, expectedVersion: req.body?.expectedVersion, manifest: req.body?.manifest }));
  // G17-A2: the decide notice D-1396 deferred to this surface. Fires
  // after the decision commits, best-effort, keyed to request + version.
  if (!replay) await notifyProvisioningDecided({
    requestId: req.params.id, applicantId: result.request.userId, kind: result.request.kind,
    decision: 'approved', note: result.request.decisionNote, version: result.request.version,
  });
  return res.json(result);
}));

adminRouter.post('/:id/decline', rejectImpersonated, wrap('admin.provisioning.decline', async (req, res) => {
  // D-1050 (872): a decline requires a reason, enforced server-side.
  const { result, replay } = await mutate(req, 'decline', () => service.decide({ reviewerId: req.user.id, id: req.params.id, decision: 'declined', note: req.body?.note, expectedVersion: req.body?.expectedVersion, manifest: req.body?.manifest }));
  // G17-A2: see approve above. The decline reason rides the notice.
  if (!replay) await notifyProvisioningDecided({
    requestId: req.params.id, applicantId: result.request.userId, kind: result.request.kind,
    decision: 'declined', note: result.request.decisionNote, version: result.request.version,
  });
  return res.json(result);
}));

module.exports = { meRouter, adminRouter };
