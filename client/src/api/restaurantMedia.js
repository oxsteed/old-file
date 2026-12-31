// client/src/api/restaurantMedia.js
//
// Restaurant Media tab (TikTok-style video feed) API helpers.
// Endpoints: GET /restaurants/:id/media, POST ..., POST .../:mediaId/like,
// DELETE .../:mediaId, POST .../:mediaId/flags.

import api from './axios';
import { uploadMediaWithProgress, UPLOAD_ENDPOINTS } from '../utils/restaurantMediaUpload';
import { readSessionStorage } from '../utils/sessionStorage';
import { isMissingMediaMineEndpoint } from '../utils/restaurantMedia';

const API_BASE = api.defaults?.baseURL || '/api';

// Same token lookup the axios interceptor uses, so raw-XHR uploads stay
// authenticated (impersonation sessions included). The normal session
// authenticates via the httpOnly cookie (withCredentials on the XHR).
const uploadAuthHeaders = () => {
  const token = readSessionStorage('oxs:impersonation_token');
  return token ? { Authorization: `Bearer ${token}` } : {};
};

// Extract the machine error code from an axios failure so the UI can map
// it to localized copy. Looks at body.code, body.error.code, and
// body.error (string form), in that order.
export const mediaErrorCode = (err) => {
  const data = err?.response?.data;
  if (!data) return err?.code === 'ERR_NETWORK' ? 'network' : 'unknown';
  if (typeof data.code === 'string' && data.code) return data.code;
  const e = data.error;
  if (typeof e === 'string' && e) return e;
  if (e && typeof e.code === 'string' && e.code) return e.code;
  return 'unknown';
};

export const listRestaurantMedia = (restaurantId, { page = 1, pageSize = 10 } = {}) =>
  api.get(`/restaurants/${restaurantId}/media`, { params: { page, pageSize } }).then((r) => {
    const items = Array.isArray(r.data?.items) ? r.data.items : [];
    const total = Number(r.data?.total ?? 0) || 0;
    const p = Number(r.data?.page ?? page) || 1;
    const ps = Number(r.data?.pageSize ?? pageSize) || pageSize;
    return {
      media: items,
      page: p,
      pageSize: ps,
      hasMore: p * ps < total,
      viewerCanModerate: Boolean(r.data?.viewer_can_moderate),
      viewerIsOwner: Boolean(r.data?.viewer_is_owner),
    };
  });

// Dec 2 audit batch (D-1102, A9): owner-publish gate — the owner publishes
// a customer submission to OxSteed Media; submissions never federate at
// submit time.
export const publishRestaurantMedia = (restaurantId, mediaId) =>
  api.post(`/restaurants/${restaurantId}/media/${mediaId}/publish`).then((r) => r.data);

export const postRestaurantMedia = (restaurantId, { video_url, caption, dish_ids }) =>
  api.post(`/restaurants/${restaurantId}/media`, { video_url, caption, dish_ids }).then((r) => r.data);

export const toggleRestaurantMediaLike = (restaurantId, mediaId) =>
  api.post(`/restaurants/${restaurantId}/media/${mediaId}/like`).then((r) => ({
    liked: Boolean(r.data?.liked),
    like_count: Number(r.data?.like_count ?? 0) || 0,
  }));

export const deleteRestaurantMedia = (restaurantId, mediaId) =>
  api.delete(`/restaurants/${restaurantId}/media/${mediaId}`).then((r) => r.data);

export const flagRestaurantMedia = (restaurantId, mediaId, { reason, note }) =>
  api.post(`/restaurants/${restaurantId}/media/${mediaId}/flags`, { reason, note }).then((r) => r.data);

// Device uploads. kind: 'photo' | 'video'.
// Server contract: POST /restaurants/:id/media/photo-uploads (201, ready)
// or /video-uploads (202, quarantine) with multipart fields:
//   file, caption, dishIds (JSON array).
// Uses raw XMLHttpRequest because fetch cannot report upload progress;
// onProgress receives a 0..1 fraction. Resolves { status, outcome, item }.
export const uploadRestaurantMediaFile = (restaurantId, { kind, file, caption, dishIds, uploadOperationId }, { onProgress } = {}) => {
  const form = new FormData();
  form.append('file', file, file?.name);
  if(uploadOperationId)form.append('uploadOperationId',uploadOperationId);
  if (caption) form.append('caption', caption);
  form.append('dishIds', JSON.stringify(Array.isArray(dishIds) ? dishIds : []));
  const endpoint = UPLOAD_ENDPOINTS[kind] || UPLOAD_ENDPOINTS.photo;
  return uploadMediaWithProgress({
    url: `${API_BASE}/restaurants/${restaurantId}/media/${endpoint}`,
    formData: form,
    headers: uploadAuthHeaders(),
    onProgress,
  });
};

export const retryRestaurantMediaUpload = (restaurantId, mediaId) =>
  api.post(`/restaurants/${restaurantId}/media/${mediaId}/retry`).then((r) => r.data);

// GET /restaurants/:id/media/mine: the signed-in user's own uploads,
// including non-ready ones (processing/failed). A 404 remains an optional
// feature fallback for older deployments; other failures must reach the UI.
export const getMyRestaurantMedia = async (restaurantId) => {
  try {
    const r = await api.get(`/restaurants/${restaurantId}/media/mine`);
    const items = r.data?.items ?? r.data?.media ?? r.data;
    return Array.isArray(items) ? items : [];
  } catch (err) {
    if (isMissingMediaMineEndpoint(err)) return null;
    throw err;
  }
};
