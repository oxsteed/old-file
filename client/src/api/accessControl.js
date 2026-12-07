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
// Slice 4: legal-clearance hold. Setting is one admin; clearing needs a
// second, distinct admin with a reason (two-admin decision).
export const setLegalHold = (key, reason) => data(api.post(`${A}/features/${encodeURIComponent(key)}/legal-hold`, { reason }));
export const proposeLegalHoldClear = (key, reason) => data(api.post(`${A}/features/${encodeURIComponent(key)}/legal-hold/clear`, { reason }));
export const approveLegalHoldClear = (id, note) => data(api.post(`${A}/legal-hold-clears/${id}/approve`, { note }));
export const rejectLegalHoldClear = (id, note) => data(api.post(`${A}/legal-hold-clears/${id}/reject`, { note }));
export const cancelLegalHoldClear = (id, note) => data(api.post(`${A}/legal-hold-clears/${id}/cancel`, { note }));
export const createFeatureInvites = (key, body) => data(api.post(`${A}/features/${encodeURIComponent(key)}/invites`, body));
export const revokeFeatureInvite = (id, reason) => data(api.post(`${A}/invites/${id}/revoke`, { reason }));
export const revokeInvestorInvitation = (id, reason) => data(api.post(`/investor-invitations/admin/${encodeURIComponent(id)}/revoke`, { reason }));
export const revokeFeatureGrant = (id, reason) => data(api.post(`${A}/grants/${id}/revoke`, { reason }));
export const fetchFeatureInvites = (params = {}) => data(api.get(`${A}/invites`, { params }));
export const fetchInviteRequests = (params = {}) => data(api.get(`${A}/requests`, { params }));
export const approveInviteRequest = (id, note) => data(api.post(`${A}/requests/${id}/approve`, { note }));
export const denyInviteRequest = (id, note) => data(api.post(`${A}/requests/${id}/deny`, { note }));
// Slice 2/3: minimal-visibility Didit summary + email-age flag for one
// user, for the two-admin review queue. Never returns document numbers,
// national identifiers, addresses, or document images.
export const fetchIdentitySummary = (userId) => data(api.get(`${A}/identity/${encodeURIComponent(userId)}`));
export const fetchAccessAudit = (params = {}) => data(api.get(`${A}/audit`, { params }));
export const fetchFeatureLicenses = () => data(api.get(`${A}/licenses`));

// Sectors, bulk switching, starter set, multi-sector invites.
export const fetchAccessSectors = () => data(api.get(`${A}/sectors`));
export const fetchAccessSector = (key) => data(api.get(`${A}/sectors/${encodeURIComponent(key)}`));
export const previewSectorBulk = (keys, level) => data(api.post(`${A}/sectors/bulk/preview`, { keys, level }));
export const applySectorBulk = (keys, level, reason) => data(api.post(`${A}/sectors/bulk`, { keys, level, reason }));
export const previewFeatureBulk = (keys, level) => data(api.post(`${A}/features-bulk/preview`, { keys, level }));
export const applyFeatureBulk = (keys, level, reason) => data(api.post(`${A}/features-bulk`, { keys, level, reason }));
export const approveSectorChange = (id, note) => data(api.post(`${A}/sector-changes/${id}/approve`, { note }));
export const rejectSectorChange = (id, note) => data(api.post(`${A}/sector-changes/${id}/reject`, { note }));
export const cancelSectorChange = (id, note) => data(api.post(`${A}/sector-changes/${id}/cancel`, { note }));
export const approveAccessBatch = (id, note) => data(api.post(`${A}/batches/${id}/approve`, { note }));
export const fetchStarterSet = () => data(api.get(`${A}/starter`));
export const saveStarterSet = (body) => data(api.put(`${A}/starter`, body));
export const previewSectorInvite = (sectorKeys) => data(api.post(`${A}/sector-invites/preview`, { sectorKeys }));
export const createSectorInvites = (body) => data(api.post(`${A}/sector-invites`, body));
export const fetchSectorInvites = (params = {}) => data(api.get(`${A}/sector-invites`, { params }));
export const revokeSectorInvite = (id, reason) => data(api.post(`${A}/sector-invites/${id}/revoke`, { reason }));
export const revokeSectorGrant = (id, reason) => data(api.post(`${A}/sector-grants/${id}/revoke`, { reason }));

// ── Person-facing: /api/feature-access ─────────────────────────────────
export const fetchMyFeatureAccess = () => data(api.get('/feature-access'));
export const fetchFeatureStatus = (key) => data(api.get(`/feature-access/${encodeURIComponent(key)}`));
export const redeemFeatureInvite = (key, code) => data(api.post(`/feature-access/${encodeURIComponent(key)}/redeem`, { code }));
export const requestFeatureInvite = (key, note) => data(api.post(`/feature-access/${encodeURIComponent(key)}/request`, { note }));
export const fetchSectorStatus = (key) => data(api.get(`/feature-access/sectors/${encodeURIComponent(key)}`));
export const fetchAccessAreas = () => data(api.get('/feature-access/areas'));
export const redeemSectorInvite = (code) => data(api.post('/feature-access/sectors/redeem', { code }));

// Country access (D-1466..D-1469): allowed countries per feature and
// per-person exceptions (money features need a second admin).
export const fetchCountryRules = () => data(api.get(`${A}/countries`));
export const saveCountryRule = (key, countries, reason) => data(api.put(`${A}/features/${encodeURIComponent(key)}/countries`, { countries, reason }));
export const fetchCountryExceptions = (params = {}) => data(api.get(`${A}/country-exceptions`, { params }));
export const createCountryException = (body) => data(api.post(`${A}/country-exceptions`, body));
export const approveCountryException = (id, note) => data(api.post(`${A}/country-exceptions/${encodeURIComponent(id)}/approve`, { note }));
export const rejectCountryException = (id, reason) => data(api.post(`${A}/country-exceptions/${encodeURIComponent(id)}/reject`, { reason }));
export const revokeCountryException = (id, reason) => data(api.post(`${A}/country-exceptions/${encodeURIComponent(id)}/revoke`, { reason }));
