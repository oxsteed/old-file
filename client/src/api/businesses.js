// client/src/api/businesses.js
// Business Hub API helpers - businesses, analytics, invoices, tax, goals.
import api from './axios';

// ── Businesses ────────────────────────────────────────────────────────────────
export const listBusinesses        = ()              => api.get('/businesses').then(r => r.data?.businesses || []);
export const createBusiness        = (payload)       => api.post('/businesses', payload).then(r => r.data?.business);
export const createBusinessWithSetup = (payload, idempotencyKey) =>
  api.post('/businesses', payload, {
    headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
  }).then(r => r.data);
export const listBusinessCategories = () => api.get('/businesses/categories').then(r => r.data);
export const getBusinessOnboarding = (id) => api.get(`/businesses/${id}/onboarding`).then(r => r.data);
export const saveBusinessOnboarding = (id, payload) => api.put(`/businesses/${id}/onboarding`, payload).then(r => r.data);
export const completeBusinessOnboarding = (id) => api.post(`/businesses/${id}/onboarding/complete`).then(r => r.data);
export const updateBusiness        = (id, payload)   => api.put(`/businesses/${id}`, payload).then(r => r.data?.business);
export const setPrimary            = (id)            => api.put(`/businesses/${id}/primary`).then(r => r.data?.business);
export const deleteBusiness        = (id)            => api.delete(`/businesses/${id}`).then(r => r.data);
// Upload logo and/or cover photo (multipart/form-data)
export const uploadBusinessPhotos  = (id, logoFile, coverFile, expectedVersion) => {
  const fd = new FormData();
  if (logoFile)  fd.append('logo',  logoFile);
  if (coverFile) fd.append('cover', coverFile);
  if (expectedVersion != null) fd.append('expected_profile_version',String(expectedVersion));
  // Let the browser set multipart boundary (manual Content-Type breaks uploads).
  return api.put(`/businesses/${id}/photos`, fd).then(r => r.data);
};
// Public - no auth required
export const getBusinessPublicProfile = (id, signal) => api.get(`/businesses/${id}/public`, { signal }).then(r => r.data);
// Owner/manager - unpublished drafts included. Same payload as profile-edit.
export const getBusiness               = (id)        => api.get(`/businesses/${id}`).then(r => r.data);
// Owner/manager - full address for Business Hub editor
export const getBusinessProfileForEditor = (id)      => api.get(`/businesses/${id}/profile-edit`).then(r => r.data);

// ── Analytics ─────────────────────────────────────────────────────────────────
export const getAnalytics    = (id)            => api.get(`/businesses/${id}/analytics`).then(r => r.data);

// ── Invoices ──────────────────────────────────────────────────────────────────
export const listInvoices    = (id, params={}) => api.get(`/businesses/${id}/invoices`, { params }).then(r => r.data);
export const getInvoice      = (id, invId)     => api.get(`/businesses/${id}/invoices/${invId}`).then(r => r.data?.invoice);
export const createInvoice=(id,payload,requestId)=>api.post(`/businesses/${id}/invoices`,payload,requestId?{headers:{'Idempotency-Key':requestId}}:undefined).then(r=>r.data?.invoice);
export const updateInvoice   = (id, invId, p)  => api.put(`/businesses/${id}/invoices/${invId}`, p).then(r => r.data?.invoice);
export const sendInvoice     = (id, invId)     => api.post(`/businesses/${id}/invoices/${invId}/send`).then(r => r.data);
export const submitInvoicePaymentProof = (id, invId, payload) =>
  api.post(`/businesses/${id}/invoices/${invId}/pay/proof`, payload).then((r) => r.data);
export const markInvoicePaid = (id, invId, payload = {}) =>
  api.post(`/businesses/${id}/invoices/${invId}/pay`, typeof payload === 'number' ? { amount: payload } : payload).then((r) => r.data?.invoice);
export const deleteInvoice   = (id, invId)     => api.delete(`/businesses/${id}/invoices/${invId}`).then(r => r.data);

// Group 14 Slice 5b (706, D-423): invoice-to-payment matching is a manual
// link, never auto-matching. Link an existing payment record to an invoice
// and read the invoice paired with its linked payments plus the
// linked/paid/remaining totals. Linking never changes amount_paid, status,
// or paid_at — POST .../pay stays the only writer of those.
export const linkInvoicePayment = (id, invId, payload) =>
  api.post(`/businesses/${id}/invoices/${invId}/link-payment`, payload).then(r => r.data?.payment);
export const getInvoicePayments = (id, invId) =>
  api.get(`/businesses/${id}/invoices/${invId}/payments`).then(r => r.data);
// G14-A4 (D-853): unlink a wrong payment link. Finance-write-gated and
// audit-logged server-side; unlinking never changes amount_paid, status,
// or paid_at — only the link row is deleted.
export const unlinkInvoicePayment = (id, invId, linkId) =>
  api.delete(`/businesses/${id}/invoices/${invId}/payments/${linkId}`).then(r => r.data?.payment);

// ── Tax estimates ─────────────────────────────────────────────────────────────
export const getTax          = (id)            => api.get(`/businesses/${id}/tax`).then(r => r.data);
export const refreshTax      = (id)            => api.post(`/businesses/${id}/tax/refresh`).then(r => r.data);
export const markTaxPaid     = (id, estId, amount) => api.post(`/businesses/${id}/tax/${estId}/pay`, { amount }).then(r => r.data?.estimate);

// ── Goals ─────────────────────────────────────────────────────────────────────
export const listGoals       = (id)            => api.get(`/businesses/${id}/goals`).then(r => r.data?.goals || []);
export const createGoal      = (id, payload)   => api.post(`/businesses/${id}/goals`, payload).then(r => r.data?.goal);
export const updateGoal      = (id, goalId, p) => api.put(`/businesses/${id}/goals/${goalId}`, p).then(r => r.data?.goal);
export const deleteGoal      = (id, goalId)    => api.delete(`/businesses/${id}/goals/${goalId}`).then(r => r.data);

// ── Team members ──────────────────────────────────────────────────────────────
export const listMembers         = (id)           => api.get(`/businesses/${id}/members`).then(r => r.data?.members || []);
export const inviteMember        = (id, payload)  => api.post(`/businesses/${id}/members`, payload).then(r => r.data);
// Cancels a non-active invite. The server applies the same offboarding
// blocker gate as the dedicated remove path if the member is active, so
// an explicit override can be passed through as the DELETE body.
export const revokeMember        = (id, memberId, payload) => api.delete(`/businesses/${id}/members/${memberId}`, payload ? { data: payload } : undefined).then(r => r.data);
export const resendMemberInvite  = (id, memberId) => api.post(`/businesses/${id}/members/${memberId}/resend`).then(r => r.data);
// S-10: expire a pending invite immediately.
export const expireMemberInvite  = (id, memberId) => api.post(`/businesses/${id}/members/${memberId}/expire`).then(r => r.data);
// S-11: offboarding history + rehire.
export const listOffboardingRecords = (id)        => api.get(`/businesses/${id}/members/offboarding`).then(r => r.data?.records || []);
export const rehireMember           = (id, payload) => api.post(`/businesses/${id}/members/rehire`, payload).then(r => r.data);
// Slice B BT-10: owner approval for a rehire invite the owner must clear.
export const approveRehire           = (id, memberId) => api.post(`/businesses/${id}/members/${memberId}/approve-rehire`).then(r => r.data);
export const listJobRoles        = (id)           => api.get(`/businesses/${id}/team/job-roles`).then(r => r.data?.job_roles || []);

// ── Invitations (received by the logged-in user) ──────────────────────────────
export const listMyInvitations = ({ strict = false } = {}) => api.get('/businesses/invitations').then(r => {
  if (strict && !Array.isArray(r.data?.invitations)) throw new Error('Invalid invitation list');
  return r.data?.invitations || [];
});
export const acceptInvitation    = (id)           => api.post(`/businesses/invitations/${id}/accept`).then(r => r.data);
export const declineInvitation   = (id)           => api.post(`/businesses/invitations/${id}/decline`).then(r => r.data);

// ── Businesses I manage as a representative / manager ─────────────────────────
export const listManagedBusinesses = ()           => api.get('/businesses/managed').then(r => r.data?.businesses || []);

// G-22: business-funded Credit top-ups.
export const createBusinessCreditTopup = (businessId, payload, idempotencyKey) =>
  api.post(`/businesses/${businessId}/credit-topups`, payload, { headers: { 'Idempotency-Key': idempotencyKey } }).then(r => r.data);
export const getBusinessCreditTopup = (businessId, topupId) =>
  api.get(`/businesses/${businessId}/credit-topups/${encodeURIComponent(topupId)}`).then(r => r.data);

// D-1588: the named member's server-resolved top-up currency, for the
// funder-side panel (the recipient's verified-country currency, not the
// funder's wallet currency).
export const getBusinessCreditTopupCurrency = (businessId, memberId) =>
  api.get(`/businesses/${businessId}/credit-topups/currency`, { params: { memberId } }).then(r => r.data);

// G-22 (D-1317): the business payment methods a funder can fund from.
// A personal card cannot fund a business-funded top-up.
export const listBusinessPaymentMethods = (businessId) =>
  api.get(`/businesses/${businessId}/payment-methods`).then(r=>{if(!Array.isArray(r.data?.paymentMethods))throw Error('Invalid business payment methods');return r.data.paymentMethods;});

// Group 13 Slice 4f (680): the funder retries a failed business-funded
// top-up from its own record, with the same funder/business/reason.
export const retryBusinessCreditTopup = (businessId, topupId, idempotencyKey) =>
  api.post(`/businesses/${businessId}/credit-topups/${encodeURIComponent(topupId)}/retry`, {}, { headers: { 'Idempotency-Key': idempotencyKey } }).then(r => r.data);
export const listBusinessCreditTopups = (businessId, params = {}) =>
  api.get(`/businesses/${businessId}/credit-topups`, { params }).then(r => {
    if (!Array.isArray(r.data?.topups)) throw new Error('Invalid Credit history response');
    return r.data.topups;
  });

export const listBusinessCreditTopupPage = (businessId, params = {}) =>
  api.get(`/businesses/${businessId}/credit-topups`, { params }).then(r => {
    if (!Array.isArray(r.data?.topups) || !r.data.topups.every(row => row && typeof row === 'object' && !Array.isArray(row)) || !r.data?.pagination) throw new Error('Invalid Credit history page');
    return r.data;
  });

// Slice C item 15 (BO-15): the business owner's Credit revenue read —
// participants, settlements, payouts and totals for one business.
export const getBusinessCreditRevenue = (businessId, params = {}) =>
  api.get(`/businesses/${businessId}/credit-revenue`, { params }).then(r => r.data);

// G-20: business-initiated refund requests. The request always queues for
// platform-admin approval; the requester can never execute the refund.
export const requestJobRefund = (businessId, jobId, payload) =>
  api.post(`/businesses/${businessId}/jobs/${jobId}/refund-request`, payload, {
    headers: { 'Idempotency-Key': payload?.idempotencyKey || `job-refund-${jobId}-${Date.now()}` },
  }).then(r => r.data);
export const listJobRefundRequests = (businessId, jobId) =>
  api.get(`/businesses/${businessId}/jobs/${jobId}/refund-requests`).then(r => r.data?.requests || []);

// ── Per-business calendar (events + linked appointments) ─────────────────────
export const getBusinessCalendar        = (id, params = {}) =>
  api.get(`/businesses/${id}/calendar`, { params }).then(r => r.data?.data || r.data || {});
export const getBusinessCalendarSummary = (id) =>
  api.get(`/businesses/${id}/calendar/summary`).then(r => r.data?.data || r.data || {});
export const createBusinessEvent        = (id, payload) =>
  api.post(`/businesses/${id}/calendar/events`, payload).then(r => r.data?.data?.event || r.data?.event);
export const updateBusinessEvent        = (id, eventId, payload) =>
  api.put(`/businesses/${id}/calendar/events/${eventId}`, payload).then(r => r.data?.data?.event || r.data?.event);
export const deleteBusinessEvent        = (id, eventId) =>
  api.delete(`/businesses/${id}/calendar/events/${eventId}`).then(r => r.data);

// ── Per-business clients (CRM) ────────────────────────────────────────────────
export const listBusinessClients        = (id, params = {}) =>
  api.get(`/businesses/${id}/clients`, { params }).then(r => r.data?.data || r.data || {});
export const createBusinessClient       = (id, payload) =>
  api.post(`/businesses/${id}/clients`, payload).then(r => r.data?.data?.client || r.data?.client);
export const updateBusinessClient       = (id, clientId, payload) =>
  api.put(`/businesses/${id}/clients/${clientId}`, payload).then(r => r.data?.data?.client || r.data?.client);
export const deleteBusinessClient       = (id, clientId) =>
  api.delete(`/businesses/${id}/clients/${clientId}`).then(r => r.data);

// ── Vortex tokens ─────────────────────────────────────────────────────────────
export const listVortexTokens    = (bizId, { strict = false } = {}) =>
  api.get(`/businesses/${bizId}/vortex-tokens`).then(r => {
    const rows = r.data?.tokens;
    if (strict && (!Array.isArray(rows) || rows.some(row => !row || row.id == null || typeof row.status !== 'string'))) throw new Error('Invalid team token list');
    return rows || [];
  });
export const generateVortexToken = (bizId, payload)      => api.post(`/businesses/${bizId}/vortex-tokens`, payload).then(r => r.data?.token);
export const revokeVortexToken   = (bizId, tokenId)      => api.delete(`/businesses/${bizId}/vortex-tokens/${tokenId}`).then(r => r.data);
export const redeemVortexToken   = (token)               => api.post('/businesses/vortex/redeem', { token }).then(r => r.data);

function asArray(payload, ...keys) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  if (Array.isArray(payload.data)) return payload.data;
  for (const key of keys) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  return [];
}

// ── Business content: Services ─────────────────────────────────────────────────
export const listBusinessServices = (bizId, { strict = false } = {}) => api.get(`/businesses/${bizId}/services`).then(r => {
  if (strict && !Array.isArray(r.data) && !Array.isArray(r.data?.services) && !Array.isArray(r.data?.data)) throw new Error('Invalid business service catalog response');
  return asArray(r.data, 'services');
});
export const createBusinessService = (bizId, payload)    => api.post(`/businesses/${bizId}/services`, payload).then(r => r.data);
export const updateBusinessService = (bizId, svcId, p)   => api.put(`/businesses/${bizId}/services/${svcId}`, p).then(r => r.data);
export const deleteBusinessService = (bizId, svcId)      => api.delete(`/businesses/${bizId}/services/${svcId}`).then(r => r.data);

// ── Business content: Gallery ──────────────────────────────────────────────────
export const listBusinessGallery   = (bizId)             => api.get(`/businesses/${bizId}/gallery`).then(r => r.data || []);
export const addBusinessPhoto      = (bizId, payload)    => api.post(`/businesses/${bizId}/gallery`, payload).then(r => r.data);
export const updateBusinessPhoto   = (bizId, photoId, p) => api.put(`/businesses/${bizId}/gallery/${photoId}`, p).then(r => r.data);
export const deleteBusinessPhoto   = (bizId, photoId)    => api.delete(`/businesses/${bizId}/gallery/${photoId}`).then(r => r.data);

// ── Business content: Policies ─────────────────────────────────────────────────
export const listBusinessPolicies  = (bizId)             => api.get(`/businesses/${bizId}/policies`).then(r => r.data || []);
export const createBusinessPolicy  = (bizId, payload)    => api.post(`/businesses/${bizId}/policies`, payload).then(r => r.data);
export const updateBusinessPolicy  = (bizId, policyId, p) => api.put(`/businesses/${bizId}/policies/${policyId}`, p).then(r => r.data);
export const deleteBusinessPolicy  = (bizId, policyId)   => api.delete(`/businesses/${bizId}/policies/${policyId}`).then(r => r.data);

// ── Business content: FAQs ─────────────────────────────────────────────────────
export const listBusinessFAQs      = (bizId)             => api.get(`/businesses/${bizId}/faqs`).then(r => r.data || []);
export const createBusinessFAQ     = (bizId, payload)    => api.post(`/businesses/${bizId}/faqs`, payload).then(r => r.data);
export const updateBusinessFAQ     = (bizId, faqId, p)   => api.put(`/businesses/${bizId}/faqs/${faqId}`, p).then(r => r.data);
export const deleteBusinessFAQ     = (bizId, faqId)      => api.delete(`/businesses/${bizId}/faqs/${faqId}`).then(r => r.data);

// ── Business content: Hours ────────────────────────────────────────────────────
export const listBusinessHours = (bizId, { strict = false } = {}) => api.get(`/businesses/${bizId}/hours`).then(r => {
  if (strict && !Array.isArray(r.data) && !Array.isArray(r.data?.hours) && !Array.isArray(r.data?.data)) throw new Error('Invalid business hours response');
  return asArray(r.data, 'hours');
});
export const updateBusinessHours   = (bizId, payload)    => api.put(`/businesses/${bizId}/hours`, payload).then(r => r.data);

// ── Business content: Skills ───────────────────────────────────────────────────
export const listBusinessSkills    = (bizId)             => api.get(`/businesses/${bizId}/skills`).then(r => r.data || []);
export const updateBusinessSkills  = (bizId, payload)    => api.put(`/businesses/${bizId}/skills`, payload).then(r => r.data);

// ── Attention inbox ───────────────────────────────────────────────────────────
// GET /api/businesses/attention — aggregated open items across the owner's
// businesses. Pass an AbortSignal to cancel obsolete requests.
export const getAttention = (params = {}, signal) =>
  api.get('/businesses/attention', { params, signal }).then(r => r.data);

// ── Business-scoped Customer 360 (read-only, audited) ─────────────────────────
export const listBusinessCustomers360   = (id, params = {}, config = {}) =>
  api.get(`/businesses/${id}/customer360/customers`, { params, ...config }).then(r => r.data);
export const getBusinessCustomer360     = (id, key, config = {}) =>
  api.get(`/businesses/${id}/customer360/customers/${encodeURIComponent(key)}`, config).then(r => r.data);
