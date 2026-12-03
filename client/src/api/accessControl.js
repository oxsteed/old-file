import api from './axios';

// ── Admin: /api/admin/access-control ───────────────────────────────────
const A = '/admin/access-control';
const data = (p) => p.then((r) => r.data);

export const fetchAccessFeatures = () => data(api.get(`${A}/features`));
export const fetchAccessFeature = (key) => data(api.get(`${A}/features/${encodeURIComponent(key)}`));
export const setAccessLevel = (key, level, reason) => data(api.post(`${A}/features/${encodeURIComponent(key)}/level`, { level, reason }));
export const approveAccessChange = (id, note) => data(api.post(`${A}/changes/${id}/approve`, { note }));
export const rejectAccessChange = (id, note) => data(api.post(`${A}/changes/${id}/reject`, { note }));
export const cancelAccessChange = (id, note) => data(api.post(`${A}/changes/${id}/cancel`, { note }));
export const saveFeatureLicense = (key, body) => data(api.put(`${A}/features/${encodeURIComponent(key)}/license`, body));
export const removeFeatureLicense = (key, reason) => data(api.delete(`${A}/features/${encodeURIComponent(key)}/license`, { data: { reason } }));
export const markFeatureRequiresLicense = (key, reason) => data(api.post(`${A}/features/${encodeURIComponent(key)}/requires-license`, { reason }));
export const createFeatureInvites = (key, body) => data(api.post(`${A}/features/${encodeURIComponent(key)}/invites`, body));
export const revokeFeatureInvite = (id, reason) => data(api.post(`${A}/invites/${id}/revoke`, { reason }));
export const revokeFeatureGrant = (id, reason) => data(api.post(`${A}/grants/${id}/revoke`, { reason }));
export const fetchFeatureInvites = (params = {}) => data(api.get(`${A}/invites`, { params }));
export const fetchInviteRequests = (params = {}) => data(api.get(`${A}/requests`, { params }));
export const approveInviteRequest = (id, note) => data(api.post(`${A}/requests/${id}/approve`, { note }));
export const denyInviteRequest = (id, note) => data(api.post(`${A}/requests/${id}/deny`, { note }));
export const fetchAccessAudit = (params = {}) => data(api.get(`${A}/audit`, { params }));
export const fetchFeatureLicenses = () => data(api.get(`${A}/licenses`));

// ── Person-facing: /api/feature-access ─────────────────────────────────
export const fetchMyFeatureAccess = () => data(api.get('/feature-access'));
export const fetchFeatureStatus = (key) => data(api.get(`/feature-access/${encodeURIComponent(key)}`));
export const redeemFeatureInvite = (key, code) => data(api.post(`/feature-access/${encodeURIComponent(key)}/redeem`, { code }));
export const requestFeatureInvite = (key, note) => data(api.post(`/feature-access/${encodeURIComponent(key)}/request`, { note }));
