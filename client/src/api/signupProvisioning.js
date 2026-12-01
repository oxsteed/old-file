// Signup provisioning requests (PR #804 G-4 / G-23 / G-35).
// Server: server/routes/signupProvisioning.js. A decision records who
// decided and when; it grants nothing by itself.
import api from './axios';

export const listMyProvisioningRequests = () =>
  api.get('/me/signup-provisioning-requests').then((r) => r.data);

export const createPartnerApplicationRequest = (note) =>
  api.post('/me/signup-provisioning-requests', {
    kind: 'partner_application',
    ...(note ? { note } : {}),
  }).then((r) => r.data);

export const adminListProvisioningRequests = (params = {}) =>
  api.get('/admin/signup-provisioning-requests', { params }).then((r) => r.data);

export const adminDecideProvisioningRequest = (id, decision, note) =>
  api.post(`/admin/signup-provisioning-requests/${encodeURIComponent(id)}/${decision}`, {
    ...(note ? { note } : {}),
  }).then((r) => r.data);

// D-1034/D-1035/D-1038 (Group 17 slice 2, 856/857/860): claim, transfer
// and escalate a provisioning request; list the reviewers eligible to
// own it for the transfer picker.
export const adminClaimProvisioningRequest = (id) =>
  api.post(`/admin/signup-provisioning-requests/${encodeURIComponent(id)}/claim`, {}).then((r) => r.data);

export const adminTransferProvisioningRequest = (id, toReviewerId, note) =>
  api.post(`/admin/signup-provisioning-requests/${encodeURIComponent(id)}/transfer`, {
    toReviewerId,
    ...(note ? { note } : {}),
  }).then((r) => r.data);

export const adminEscalateProvisioningRequest = (id, reason) =>
  api.post(`/admin/signup-provisioning-requests/${encodeURIComponent(id)}/escalate`, { reason }).then((r) => r.data);

export const adminListProvisioningReviewers = (id) =>
  api.get(`/admin/signup-provisioning-requests/${encodeURIComponent(id)}/reviewers`).then((r) => r.data);

// D-1042/D-1043 (Group 17 slice 3): the provisioning detail with its
// timeline and duplicates, and duplicate linking on the row.
export const adminGetProvisioningRequest = (id) =>
  api.get(`/admin/signup-provisioning-requests/${encodeURIComponent(id)}`).then((r) => r.data);

export const adminLinkProvisioningDuplicate = (id, duplicateOfId) =>
  api.post(`/admin/signup-provisioning-requests/${encodeURIComponent(id)}/link-duplicate`, { duplicateOfId }).then((r) => r.data);

export const adminUnlinkProvisioningDuplicate = (id) =>
  api.post(`/admin/signup-provisioning-requests/${encodeURIComponent(id)}/unlink-duplicate`, {}).then((r) => r.data);

export default {
  listMyProvisioningRequests,
  createPartnerApplicationRequest,
  adminListProvisioningRequests,
  adminDecideProvisioningRequest,
  adminClaimProvisioningRequest,
  adminTransferProvisioningRequest,
  adminEscalateProvisioningRequest,
  adminListProvisioningReviewers,
  adminGetProvisioningRequest,
  adminLinkProvisioningDuplicate,
  adminUnlinkProvisioningDuplicate,
};
