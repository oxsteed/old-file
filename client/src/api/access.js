// Progressive account access (docs/progressive-access/SPEC.md) API client.
// Server: server/routes/progressiveAccess.js. Every write carries an
// Idempotency-Key so a double click or retry after a network drop never
// creates a second application or decision.
import api from './axios';
import { assertCurrentAuthEpoch, currentAuthEpoch } from './authSessionEpoch';

const newKey = () => {
  try { return crypto.randomUUID(); } catch { return `${Date.now()}-${Math.random().toString(36).slice(2)}`; }
};
const withKey = (key) => ({ headers: { 'Idempotency-Key': key || newKey() } });

export const accessAPI = {
  getAccess: async (accountId) => {
    const epoch = currentAuthEpoch();
    const { data } = await api.get('/me/access');
    assertCurrentAuthEpoch(epoch);
    // A cookie can change in another tab before this tab receives its session event.
    if (data?.accountId !== String(accountId)) {
      const error = new Error('Access belongs to a different authentication session.');
      error.code = 'AUTH_SESSION_CHANGED';
      throw error;
    }
    return data;
  },
  listPolicies: () => api.get('/me/access-policies').then((r) => r.data),
  getPolicy: (capability) => api.get(`/me/access-policies/${encodeURIComponent(capability)}`).then((r) => r.data),
  listRequests: (params = {}) => api.get('/me/access-requests', { params }).then((r) => r.data),
  getRequest: (id) => api.get(`/me/access-requests/${encodeURIComponent(id)}`).then((r) => r.data),
  // D-1053 (Group 17 slice 5, 875): the applicant's decision receipt for
  // a decided request. Owner-only; no terminal decision yet is a 404.
  getRequestReceipt: (id) => api.get(`/me/access-requests/${encodeURIComponent(id)}/receipt`).then((r) => r.data),
  // G-33: the applicant's own grants, every status, with the reason a
  // grant was suspended or revoked.
  listMyGrants: () => api.get('/me/access-grants').then((r) => r.data?.grants || []),
  // G1-B11: one chronological history merging request decisions and
  // grant changes.
  getAccessHistory: () => api.get('/me/access-history').then((r) => r.data?.events || []),
  createRequest: (body, key) => api.post('/me/access-requests', body, withKey(key)).then((r) => r.data),
  updateRequest: (id, { expectedVersion, answers }, key) => api
    .patch(`/me/access-requests/${encodeURIComponent(id)}`, { expectedVersion, answers }, withKey(key)).then((r) => r.data),
  transition: (id, action, { expectedVersion, answers } = {}, key) => api
    .post(`/me/access-requests/${encodeURIComponent(id)}/${action}`, { expectedVersion, answers }, withKey(key)).then((r) => r.data),

  // Reviewer (admin) endpoints.
  reviewQueue: (params = {}) => api.get('/admin/access-requests', { params }).then((r) => r.data),
  reviewGet: (id) => api.get(`/admin/access-requests/${encodeURIComponent(id)}`).then((r) => r.data),
  reviewDecide: (id, body, key) => api.post(`/admin/access-requests/${encodeURIComponent(id)}/decision`, body, withKey(key)).then((r) => r.data),
  // D-1035 (Group 17 slice 2, 857): transfer a claimed case to another
  // eligible reviewer; the new owner is notified server-side.
  reviewTransfer: (id, body, key) => api.post(`/admin/access-requests/${encodeURIComponent(id)}/transfer`, body, withKey(key)).then((r) => r.data),
  reviewReviewers: (id) => api.get(`/admin/access-requests/${encodeURIComponent(id)}/reviewers`).then((r) => r.data),
  // D-1040/D-1043 (Group 17 slice 3): reviewer attachment download and
  // duplicate linking on an access case.
  reviewLinkDuplicate: (id, body, key) => api.post(`/admin/access-requests/${encodeURIComponent(id)}/link-duplicate`, body, withKey(key)).then((r) => r.data),
  reviewUnlinkDuplicate: (id, body, key) => api.post(`/admin/access-requests/${encodeURIComponent(id)}/unlink-duplicate`, body, withKey(key)).then((r) => r.data),
  reviewAttachmentDownload: (id, attachmentId, signal) => api.get(`/admin/access-requests/${encodeURIComponent(id)}/attachments/${encodeURIComponent(attachmentId)}/download`, {signal}).then((r) => r.data),
  reviewAttachmentContent: (id, attachmentId, signal) => api.get(`/admin/access-requests/${encodeURIComponent(id)}/attachments/${encodeURIComponent(attachmentId)}/download`, {signal,params:{content:1},responseType:'blob'}).then(r=>r.data),
  // D-1044/D-1047 (Group 17 slice 4): question templates for a
  // capability, and reminding the applicant a case waits on information.
  reviewQuestionTemplates: (capability) => api.get('/admin/access-requests/question-templates', { params: { capability } }).then((r) => r.data),
  reviewRemind: (id, body, key) => api.post(`/admin/access-requests/${encodeURIComponent(id)}/remind`, body, withKey(key)).then((r) => r.data),
  // D-1054..D-1058 (Group 17 slice 6): correct the public reason on a
  // decided case, save the reviewer-only private note, restrict or
  // unrestrict a supporting file, and read the disclosure preview and
  // the retention summary for the case.
  reviewEditPublicReason: (id, body, key) => api.post(`/admin/access-requests/${encodeURIComponent(id)}/public-reason`, body, withKey(key)).then((r) => r.data),
  reviewSavePrivateNote: (id, body) => api.put(`/admin/access-requests/${encodeURIComponent(id)}/private-note`, body).then((r) => r.data),
  reviewSetAttachmentRestricted: (id, attachmentId, body, key) => api.post(`/admin/access-requests/${encodeURIComponent(id)}/attachments/${encodeURIComponent(attachmentId)}/restrict`, body, withKey(key)).then((r) => r.data),
  reviewDisclosurePreview: (id) => api.get(`/admin/access-requests/${encodeURIComponent(id)}/disclosure-preview`).then((r) => r.data),
  reviewRetention: (id) => api.get(`/admin/access-requests/${encodeURIComponent(id)}/retention`).then((r) => r.data),
  // D-1064..D-1068 (Group 17 slice 8): the grant-change queue and its
  // review reads, plus the grant change itself (suspend / reinstate /
  // revoke / expire) and closing a reinstatement follow-up.
  reviewGrantChanges: (params = {}) => api.get('/admin/access-requests/grant-changes', { params }).then((r) => r.data),
  reviewGrantChangeDetail: (grantId) => api.get(`/admin/access-requests/grants/${encodeURIComponent(grantId)}/changes`).then((r) => r.data),
  reviewRevocationPreview: (grantId) => api.get(`/admin/access-requests/grants/${encodeURIComponent(grantId)}/revocation-preview`).then((r) => r.data),
  reviewRelatedAccess: (grantId) => api.get(`/admin/access-requests/grants/${encodeURIComponent(grantId)}/related-access`).then((r) => r.data),
  reviewGrantChange: (grantId, body, key) => api.post(`/admin/access-requests/grants/${encodeURIComponent(grantId)}`, body, withKey(key)).then((r) => r.data),
  reviewCompleteFollowup: (changeId, body) => api.post(`/admin/access-requests/grant-changes/${encodeURIComponent(changeId)}/followup`, body).then((r) => r.data),
  // D-1069..D-1073 (Group 17 slice 9): manage policy — the change
  // preview, the eligibility audit, recorded versions, the applicant
  // copy review, and rollback plans.
  reviewPolicyList: () => api.get('/admin/access-requests/policy').then((r) => r.data),
  reviewPolicyPreview: (body) => api.post('/admin/access-requests/policy/preview', body).then((r) => r.data),
  reviewPolicyEligibility: () => api.get('/admin/access-requests/policy/eligibility').then((r) => r.data),
  reviewPolicyRecordVersion: (body) => api.post('/admin/access-requests/policy/versions', body).then((r) => r.data),
  reviewPolicyVersions: (capability) => api.get(`/admin/access-requests/policy/${encodeURIComponent(capability)}/versions`).then((r) => r.data),
  reviewPolicyApplicantCopy: (capability) => api.get(`/admin/access-requests/policy/${encodeURIComponent(capability)}/applicant-copy`).then((r) => r.data),
  reviewPolicyRollbackPlan: (capability, targetVersion) => api.get(`/admin/access-requests/policy/${encodeURIComponent(capability)}/rollback-plan`, { params: { targetVersion } }).then((r) => r.data),
  reviewPolicySaveRollbackPlan: (body) => api.post('/admin/access-requests/policy/rollback-plans', body).then((r) => r.data),
  reviewPolicyRollbackPlans: (capability) => api.get(`/admin/access-requests/policy/${encodeURIComponent(capability)}/rollback-plans`).then((r) => r.data),
  // D-1074..D-1078 (Group 17 slice 10): track operations — the queue age
  // report, decision volume, pending information, provisioning delay,
  // and decision quality sampling. All read-only except creating a
  // sample run and reviewing a sample.
  reviewQueueAge: (params = {}) => api.get('/admin/access-requests/reports/queue-age', { params }).then((r) => r.data),
  reviewDecisionVolume: (days = 30) => api.get('/admin/access-requests/reports/decision-volume', { params: { days } }).then((r) => r.data),
  reviewPendingInformation: (params = {}) => api.get('/admin/access-requests/reports/pending-information', { params }).then((r) => r.data),
  reviewProvisioningDelay: (params = {}) => api.get('/admin/access-requests/reports/provisioning-delay', { params }).then((r) => r.data),
  reviewCreateQualitySample: (body) => api.post('/admin/access-requests/reports/quality-samples', body).then((r) => r.data),
  reviewListQualitySamples: (params = {}) => api.get('/admin/access-requests/reports/quality-samples', { params }).then((r) => r.data),
  reviewQualitySample: (sampleId, body) => api.post(`/admin/access-requests/reports/quality-samples/${encodeURIComponent(sampleId)}/review`, body).then((r) => r.data),
  // D-1040 (Group 17 slice 3): the applicant's own supporting files on a
  // draft or needs-information application.
  listMyAttachments: (id) => api.get(`/me/access-requests/${encodeURIComponent(id)}/attachments`).then((r) => r.data),
  addMyAttachment: (id, file, key) => {
    const form = new FormData();
    form.append('file', file);
    return api.post(`/me/access-requests/${encodeURIComponent(id)}/attachments`, form, withKey(key)).then((r) => r.data);
  },
  deleteMyAttachment: (id, attachmentId) => api.delete(`/me/access-requests/${encodeURIComponent(id)}/attachments/${encodeURIComponent(attachmentId)}`).then((r) => r.data),
};

export const APPLICANT_ACTIONS = Object.freeze(['submit', 'resubmit', 'withdraw']);

export default accessAPI;
