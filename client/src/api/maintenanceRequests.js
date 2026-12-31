import api from './axios';

export const getMaintenanceBusiness = (businessId) =>
  api.get(`/maintenance-requests/public/${businessId}`).then((r) => r.data);

export const createMaintenanceRequest = (businessId, formData) =>
  api.post(`/maintenance-requests/public/${businessId}`, formData).then((r) => r.data?.request);

export const listBusinessMaintenanceRequests = (businessId, params = {}) =>
  api.get(`/maintenance-requests/business/${businessId}`, { params }).then((r) => r.data);

// G-17: canonical properties for a business.
export const listBusinessProperties = (businessId, params = {}, { strict = false } = {}) =>
  api.get(`/maintenance-requests/business/${businessId}/properties`, { params }).then((r) => {
    if (strict && !Array.isArray(r.data?.properties)) throw new Error('Invalid property list');
    return r.data?.properties || [];
  });

export const createBusinessProperty = (businessId, payload) =>
  api.post(`/maintenance-requests/business/${businessId}/properties`, payload).then((r) => r.data?.property);

// Requests assigned to the signed-in helper (their work queue).
// G6-8 (slice E): accepts {limit, offset}; returns the page plus total.
export const listAssignedMaintenanceRequests = (params = {}) =>
  api.get('/maintenance-requests/assigned', { params }).then((r) => r.data);

export const updateMaintenanceRequest = (requestId, payload) =>
  api.patch(`/maintenance-requests/${requestId}`, payload).then((r) => r.data?.request);

export const convertMaintenanceRequestToJob = (requestId) =>
  api.post(`/maintenance-requests/${requestId}/convert-to-job`).then((r) => r.data);

export const getMaintenanceRequest = (requestId) =>
  api.get(`/maintenance-requests/${requestId}`).then((r) => r.data);

// 323 (D-434): the signed-in occupant's own requests, with the entry-window
// picker. The server scopes both calls to the requester; a stranger gets 404.
// G6-8 (slice E): accepts {limit, offset}; returns the page plus total.
export const listMyMaintenanceRequests = (params = {}) =>
  api.get('/maintenance-requests/my', { params }).then((r) => r.data);

export const getOccupantEntry = (requestId) =>
  api.get(`/me/property/entry/${requestId}`).then((r) => r.data);

export const selectEntryWindow = (requestId, start, { consent, end } = {}) =>
  api.post(`/me/property/entry/${requestId}/window`, { start, ...(end ? { end } : {}), ...(consent ? { consent } : {}) }).then((r) => r.data);
