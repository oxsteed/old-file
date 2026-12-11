// Signup provisioning requests (PR #804 G-4 / G-23 / G-35).
// Server: server/routes/signupProvisioning.js. A decision records who
// decided and when; it grants nothing by itself.
import api from './axios';

// G17-A5: every mutation sends an Idempotency-Key, same pattern as
// api/access.js. Callers that retry pass a stable key for the action;
// without one a fresh key is generated per call, so a double click or a
// network retry of the same call never double-writes server-side.
function newKey() {
  try { return crypto.randomUUID(); } catch { return `${Date.now()}-${Math.random().toString(36).slice(2)}`; }
}
const withKey = (key) => ({ headers: { 'Idempotency-Key': key || newKey() } });

export const listMyProvisioningRequests = () =>
  api.get('/me/signup-provisioning-requests').then((r) => r.data);

export const createPartnerApplicationRequest = (note, intake, key) =>
  api.post('/me/signup-provisioning-requests', {
    kind: 'partner_application',
    ...(note ? { note } : {}),
    ...(intake ? { intake } : {}),
  }, withKey(key)).then((r) => r.data);

// Group 19 second half, item 951 (D-1391): the applicant completes the
// structured intake on their own pending request.
export const completeProvisioningIntake = (id, intake, key) =>
  api.post(`/me/signup-provisioning-requests/${encodeURIComponent(id)}/intake`, { intake }, withKey(key)).then((r) => r.data);

// Group 19 second half, items 959/960 (D-1395): the applicant
// acknowledges receipt of the issued credential and attests they used
// it. Both are once-only and only after issuance was reported.
export const acknowledgeProvisioningOwner = (id, note, expectedVersion, key) =>
  api.post(`/me/signup-provisioning-requests/${encodeURIComponent(id)}/acknowledge-owner`, {
    ...(note ? { note } : {}),
    ...(Number.isInteger(expectedVersion) ? { expectedVersion } : {}),
  }, withKey(key)).then((r) => r.data);

export const verifyProvisioningActivation = (id, note, expectedVersion, key) =>
  api.post(`/me/signup-provisioning-requests/${encodeURIComponent(id)}/verify-activation`, {
    ...(note ? { note } : {}),
    ...(Number.isInteger(expectedVersion) ? { expectedVersion } : {}),
  }, withKey(key)).then((r) => r.data);

export const adminListProvisioningRequests = (params = {}) =>
  api.get('/admin/signup-provisioning-requests', { params }).then((r) => r.data);

export const adminDecideProvisioningRequest = (id, decision, note, expectedVersion, manifest, key) =>
  api.post(`/admin/signup-provisioning-requests/${encodeURIComponent(id)}/${decision}`, {
    ...(note ? { note } : {}),
    ...(Number.isInteger(expectedVersion) ? { expectedVersion } : {}),
    ...(manifest ? { manifest } : {}),
  }, withKey(key)).then((r) => r.data);

// D-1053 (Group 17 slice 5, 875): the applicant's decision receipt for a
// decided provisioning request. Owner-only; no terminal decision yet is
// a 404.
export const getMyProvisioningReceipt = (id) =>
  api.get(`/me/signup-provisioning-requests/${encodeURIComponent(id)}/receipt`).then((r) => r.data);

// D-1034/D-1035/D-1038 (Group 17 slice 2, 856/857/860): claim, transfer
// and escalate a provisioning request; list the reviewers eligible to
// own it for the transfer picker.
export const adminClaimProvisioningRequest = (id, key) =>
  api.post(`/admin/signup-provisioning-requests/${encodeURIComponent(id)}/claim`, {}, withKey(key)).then((r) => r.data);

export const adminTransferProvisioningRequest = (id, toReviewerId, note, key) =>
  api.post(`/admin/signup-provisioning-requests/${encodeURIComponent(id)}/transfer`, {
    toReviewerId,
    ...(note ? { note } : {}),
  }, withKey(key)).then((r) => r.data);

export const adminEscalateProvisioningRequest = (id, reason, key) =>
  api.post(`/admin/signup-provisioning-requests/${encodeURIComponent(id)}/escalate`, { reason }, withKey(key)).then((r) => r.data);

export const adminListProvisioningReviewers = (id) =>
  api.get(`/admin/signup-provisioning-requests/${encodeURIComponent(id)}/reviewers`).then((r) => r.data);

// D-1042/D-1043 (Group 17 slice 3): the provisioning detail with its
// timeline and duplicates, and duplicate linking on the row.
export const adminGetProvisioningRequest = (id) =>
  api.get(`/admin/signup-provisioning-requests/${encodeURIComponent(id)}`).then((r) => r.data);

export const adminLinkProvisioningDuplicate = (id, duplicateOfId, key) =>
  api.post(`/admin/signup-provisioning-requests/${encodeURIComponent(id)}/link-duplicate`, { duplicateOfId }, withKey(key)).then((r) => r.data);

export const adminUnlinkProvisioningDuplicate = (id, key) =>
  api.post(`/admin/signup-provisioning-requests/${encodeURIComponent(id)}/unlink-duplicate`, {}, withKey(key)).then((r) => r.data);

// D-1054..D-1058 (Group 17 slice 6): correct the decision note on a
// decided request, save the reviewer-only private note, and read the
// disclosure preview and the retention summary for the case.
export const adminEditProvisioningDecisionNote = (id, note, expectedVersion, key) =>
  api.post(`/admin/signup-provisioning-requests/${encodeURIComponent(id)}/decision-note`, {
    note,
    ...(Number.isInteger(expectedVersion) ? { expectedVersion } : {}),
  }, withKey(key)).then((r) => r.data);

export const adminSaveProvisioningPrivateNote = (id, note, expectedVersion, key) =>
  api.put(`/admin/signup-provisioning-requests/${encodeURIComponent(id)}/private-note`, {
    note,
    ...(expectedVersion !== undefined ? { expectedVersion } : {}),
  }, withKey(key)).then((r) => r.data);

export const adminGetProvisioningDisclosurePreview = (id) =>
  api.get(`/admin/signup-provisioning-requests/${encodeURIComponent(id)}/disclosure-preview`).then((r) => r.data);

export const adminGetProvisioningRetention = (id) =>
  api.get(`/admin/signup-provisioning-requests/${encodeURIComponent(id)}/retention`).then((r) => r.data);

// D-1059..D-1063 (Group 17 slice 7): route an approved request to its
// owning team, record the issuance the team reports, acknowledge
// completion, and file / resolve provisioning exceptions. The tracker
// lists open exceptions plus cases stalled in pending issuance.
export const adminHandoffProvisioningRequest = (id, team, note, expectedVersion, manifest, key) =>
  api.post(`/admin/signup-provisioning-requests/${encodeURIComponent(id)}/handoff`, {
    ...(team ? { team } : {}),
    ...(note ? { note } : {}),
    ...(Number.isInteger(expectedVersion) ? { expectedVersion } : {}),
    ...(manifest ? { manifest } : {}),
  }, withKey(key)).then((r) => r.data);

// Group 19 second half, item 957 (D-1394): record or replace the
// approved scope manifest on an approved request that has not been
// issued yet.
export const adminSetProvisioningManifest = (id, manifest, expectedVersion, key) =>
  api.post(`/admin/signup-provisioning-requests/${encodeURIComponent(id)}/manifest`, {
    manifest,
    ...(Number.isInteger(expectedVersion) ? { expectedVersion } : {}),
  }, withKey(key)).then((r) => r.data);

export const adminReportProvisioningIssuance = (id, outcome, reference, note, expectedVersion, key) =>
  api.post(`/admin/signup-provisioning-requests/${encodeURIComponent(id)}/issuance`, {
    outcome,
    ...(reference ? { reference } : {}),
    ...(note ? { note } : {}),
    ...(Number.isInteger(expectedVersion) ? { expectedVersion } : {}),
  }, withKey(key)).then((r) => r.data);

export const adminAcknowledgeProvisioningRequest = (id, note, expectedVersion, key) =>
  api.post(`/admin/signup-provisioning-requests/${encodeURIComponent(id)}/acknowledge`, {
    ...(note ? { note } : {}),
    ...(Number.isInteger(expectedVersion) ? { expectedVersion } : {}),
  }, withKey(key)).then((r) => r.data);

// Group 19 second half, item 960 (D-1395): the owning team attests
// they verified the issued credential works (team_attestation).
export const adminVerifyProvisioningActivation = (id, note, expectedVersion, key) =>
  api.post(`/admin/signup-provisioning-requests/${encodeURIComponent(id)}/verify-activation`, {
    ...(note ? { note } : {}),
    ...(Number.isInteger(expectedVersion) ? { expectedVersion } : {}),
  }, withKey(key)).then((r) => r.data);

export const adminFileProvisioningException = (id, reason, detail, key) =>
  api.post(`/admin/signup-provisioning-requests/${encodeURIComponent(id)}/exceptions`, {
    reason,
    ...(detail ? { detail } : {}),
  }, withKey(key)).then((r) => r.data);

export const adminResolveProvisioningException = (exceptionId, resolution, key) =>
  api.post(`/admin/signup-provisioning-requests/exceptions/${encodeURIComponent(exceptionId)}/resolve`, {
    resolution,
  }, withKey(key)).then((r) => r.data);

export const adminListProvisioningExceptions = () =>
  api.get('/admin/signup-provisioning-requests/exceptions').then((r) => r.data);

export default {
  listMyProvisioningRequests,
  getMyProvisioningReceipt,
  createPartnerApplicationRequest,
  completeProvisioningIntake,
  acknowledgeProvisioningOwner,
  verifyProvisioningActivation,
  adminListProvisioningRequests,
  adminDecideProvisioningRequest,
  adminClaimProvisioningRequest,
  adminTransferProvisioningRequest,
  adminEscalateProvisioningRequest,
  adminListProvisioningReviewers,
  adminGetProvisioningRequest,
  adminLinkProvisioningDuplicate,
  adminUnlinkProvisioningDuplicate,
  adminEditProvisioningDecisionNote,
  adminSaveProvisioningPrivateNote,
  adminGetProvisioningDisclosurePreview,
  adminGetProvisioningRetention,
  adminHandoffProvisioningRequest,
  adminSetProvisioningManifest,
  adminReportProvisioningIssuance,
  adminVerifyProvisioningActivation,
  adminAcknowledgeProvisioningRequest,
  adminFileProvisioningException,
  adminResolveProvisioningException,
  adminListProvisioningExceptions,
};
