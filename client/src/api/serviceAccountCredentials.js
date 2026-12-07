// Service-account credential inventory (Group 19 slice 4, 961/G19-A8).
// Server: server/routes/serviceAccountCredentials.js. The admin list is
// kind-scoped to the reviewer's provisioning kinds; the applicant list
// is owner-scoped. Revoke is audit-logged server-side and, for a
// business API key, clears the live key at the same time.
import api from './axios';
import adminApi from '../admin/lib/adminApi';

export const adminListServiceAccountCredentials = (params = {}) =>
  adminApi.get('/admin/service-account-credentials', { params }).then((r) => r.data);

export const adminRevokeServiceAccountCredential = (id, reason) =>
  adminApi.post(`/admin/service-account-credentials/${encodeURIComponent(id)}/revoke`, {
    ...(reason ? { reason } : {}),
  }).then((r) => r.data);

export const listMyServiceAccountCredentials = () =>
  api.get('/me/service-account-credentials').then((r) => r.data);

export default {
  adminListServiceAccountCredentials,
  adminRevokeServiceAccountCredential,
  listMyServiceAccountCredentials,
};
