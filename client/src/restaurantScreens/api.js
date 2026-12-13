import api from "../api/axios";
const key = (id) => `oxsteed:screen-device:${id}`;
export function getDevice(id) {
  try {
    return JSON.parse(localStorage.getItem(key(id)) || "null");
  } catch {
    return null;
  }
}
export function saveDevice(id, value) {
  localStorage.setItem(key(id), JSON.stringify(value));
}
export function clearDevice(id) {
  localStorage.removeItem(key(id));
}
export function deviceOptions(device) {
  return device
    ? { headers: { "X-Device-Token": device.token }, timeout: 10000 }
    : { timeout: 10000 };
}
export function base(id, device) {
  return device
    ? `/restaurants/${id}/devices/${device.id}`
    : `/restaurants/${id}/screens`;
}
export const screenSnapshot = (id, device, params, signal) =>
  api
    .get(`${base(id, device)}/${device ? "screen-snapshot" : "snapshot"}`, {
      ...deviceOptions(device),
      params,
      signal,
    })
    .then((r) => r.data);
export const screenChanges = (id, device, cursor, signal) =>
  api
    .get(`${base(id, device)}/${device ? "screen-changes" : "changes"}`, {
      ...deviceOptions(device),
      params: { cursor },
      signal,
    })
    .then((r) => r.data);
export const screenControl = (id) =>
  api.get(`/restaurants/${id}/screens/control`).then((r) => r.data);
export const enableScreens = (id, enabled) =>
  api
    .put(`/restaurants/${id}/screens/enabled`, { enabled })
    .then((r) => r.data);
export const createPairing = (id, payload) =>
  api
    .post(`/restaurants/${id}/devices/pairing-codes`, payload)
    .then((r) => r.data);
export const pairDevice = (id, code) =>
  api
    .post(`/restaurants/${id}/devices/pair`, {
      pairingCode: code,
      platform: "web",
      appVersion: "screens-v2",
    })
    .then((r) => r.data);
export const updateDevice = (id, deviceId, payload) =>
  api
    .patch(`/restaurants/${id}/devices/${deviceId}`, payload)
    .then((r) => r.data);
export const heartbeat = (id, device, payload) =>
  api
    .post(
      `/restaurants/${id}/devices/${device.id}/heartbeat`,
      payload,
      deviceOptions(device),
    )
    .then((r) => r.data);
export const runtimeConfig = (id, device) =>
  api
    .get(
      `/restaurants/${id}/devices/${device.id}/runtime-config`,
      deviceOptions(device),
    )
    .then((r) => r.data);
export const importTicket = (id, device, operation) =>
  api
    .post(
      `${base(id, device)}/offline-tickets`,
      {
        id: operation.id,
        payload: operation.payload,
        expectedTotalCents: operation.expectedTotalCents,
        locationId: operation.locationId ?? null,
      },
      deviceOptions(device),
    )
    .then((r) => r.data);
export const acceptTicket = (
  id,
  ticketId,
  approvedTotalCents,
  approvedFingerprint,
) =>
  api
    .post(`/restaurants/${id}/screens/offline-tickets/${ticketId}/accept`, {
      approvedTotalCents,
      approvedFingerprint,
    })
    .then((r) => r.data);
export const dismissTicket = (id, ticketId) =>
  api
    .post(`/restaurants/${id}/screens/offline-tickets/${ticketId}/dismiss`)
    .then((r) => r.data);
export function kitchenAction(id, device, type, entityId, payload) {
  const path = device
    ? `${base(id, device)}/screen-${type === "kitchen_item" ? "items" : "orders"}/${entityId}/action`
    : `/restaurants/${id}/kitchen/${type === "kitchen_item" ? "items" : "orders"}/${entityId}/action`;
  return api
    .post(path, payload, {
      ...deviceOptions(device),
      headers: {
        ...deviceOptions(device).headers,
        "Idempotency-Key": payload.idempotencyKey,
      },
    })
    .then((r) => r.data);
}
export const placeDeviceOrder = (id, device, payload) =>
  api
    .post(`${base(id, device)}/screen-orders`, payload, {
      ...deviceOptions(device),
      headers: {
        ...deviceOptions(device).headers,
        "Idempotency-Key": payload.client_order_id,
      },
    })
    .then((r) => r.data);

export const placeDeviceCreditOrder = (id, device, attemptId, payload) =>
  api.post(`${base(id, device)}/screen-credit-orders`, payload, {
    ...deviceOptions(device),
    skipSessionRefresh: true,
    headers: { ...deviceOptions(device).headers, "Idempotency-Key": attemptId },
  }).then((r) => r.data.receipt);

export const getDeviceCreditReceipt = (id, device, attemptId) =>
  api.get(`${base(id, device)}/screen-credit-orders/${encodeURIComponent(attemptId)}`,
    { ...deviceOptions(device), skipSessionRefresh: true },
  ).then((r) => r.data.receipt);

// Group 13 Slice 4g: the cashier surface on the kiosk. Device-authenticated
// (X-Device-Token) against the credit-kiosks routes, same as the credit
// receipt read above.
const cashierBase = (id, device) =>
  `/restaurants/${id}/credit-kiosks/${device.id}/cashier`;

// 681: locations this device is authorized for (the paired location
// alone; a device with no binding authorizes nothing).
export const getCashierLocations = (id, device) =>
  api.get(`${cashierBase(id, device)}/locations`,
    { ...deviceOptions(device), skipSessionRefresh: true },
  ).then((r) => r.data);

// 684: cashier transaction lookup over the device's authorized
// transactions (683: the same read with no filters is the list).
export const listCashierTransactions = (id, device, params) =>
  api.get(`${cashierBase(id, device)}/transactions`,
    { ...deviceOptions(device), params, skipSessionRefresh: true },
  ).then((r) => r.data);
export const getCashierTransaction = (id, device, transactionId) =>
  api.get(`${cashierBase(id, device)}/transactions/${encodeURIComponent(transactionId)}`,
    { ...deviceOptions(device), skipSessionRefresh: true },
  ).then((r) => r.data.transaction);

// Slice B RC-20: the cashier unlocks with their staff PIN on the kiosk
// itself. The device staff-session endpoint is device-credential only
// (no signed-in account on a kiosk); the returned token rides the
// X-Staff-Session header on shift open/close so the server can record
// the cashier of record. The token is stored per device in sessionStorage
// (never alongside the POS staff session, which is account-authenticated).
const kioskStaffSessionKey = (device) => `oxsteed.kioskStaffSession.${device?.id ?? 'none'}`;
export function readKioskStaffSession(device) {
  try {
    const raw = sessionStorage.getItem(kioskStaffSessionKey(device));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.token || !parsed?.expiresAt) return null;
    if (new Date(parsed.expiresAt).getTime() <= Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}
export function saveKioskStaffSession(device, session) {
  try {
    if (session) sessionStorage.setItem(kioskStaffSessionKey(device), JSON.stringify(session));
    else sessionStorage.removeItem(kioskStaffSessionKey(device));
  } catch {
    // sessionStorage unavailable: the unlock still works for this mount.
  }
}
export const createDeviceStaffSession = (id, device, pin) =>
  api.post(`${base(id, device)}/staff-session`, { pin },
    { ...deviceOptions(device), skipSessionRefresh: true },
  ).then((r) => r.data);
const staffSessionHeaders = (options) => (options?.staffSessionToken
  ? { 'X-Staff-Session': options.staffSessionToken }
  : {});

// 682: the cashier shift — open (idempotent), current shift + summary,
// one shift by id, and the working-location commit for the 681 picker.
export const openCashierShift = (id, device, payload, options) =>
  api.post(`${cashierBase(id, device)}/shifts`, payload || {},
    { ...deviceOptions(device), headers: { ...deviceOptions(device).headers, ...staffSessionHeaders(options) }, skipSessionRefresh: true },
  ).then((r) => r.data);
export const getCurrentCashierShift = (id, device) =>
  api.get(`${cashierBase(id, device)}/shifts/current`,
    { ...deviceOptions(device), skipSessionRefresh: true },
  ).then((r) => r.data);
export const getCashierShift = (id, device, shiftId) =>
  api.get(`${cashierBase(id, device)}/shifts/${encodeURIComponent(shiftId)}`,
    { ...deviceOptions(device), skipSessionRefresh: true },
  ).then((r) => r.data);
export const updateCashierShiftLocation = (id, device, locationId) =>
  api.patch(`${cashierBase(id, device)}/shifts/current/location`, { locationId },
    { ...deviceOptions(device), skipSessionRefresh: true },
  ).then((r) => r.data);
// 685: close the shift, recording the derived closeout checklist.
// G13-B3: payload may carry physicalCashRemainingCents (physical cash
// counted in the cassette at close); null when the cashier did not count.
// Slice B RC-20: options.staffSessionToken names the closer.
export const closeCashierShift = (id, device, shiftId, payload, options) =>
  api.post(`${cashierBase(id, device)}/shifts/${encodeURIComponent(shiftId)}/close`, payload || {},
    { ...deviceOptions(device), headers: { ...deviceOptions(device).headers, ...staffSessionHeaders(options) }, skipSessionRefresh: true },
  ).then((r) => r.data);

// Group 13 Slice 4h (686-690): the location reconciliation surface on the
// kiosk. Same device auth as the 4g cashier surface; every read is scoped
// to the paired location server-side. No money moves here.
export const getCashierReconciliationSummary = (id, device, params) =>
  api.get(`${cashierBase(id, device)}/reconciliation/summary`,
    { ...deviceOptions(device), params, skipSessionRefresh: true },
  ).then((r) => r.data);
export const listCashierReconciliationExceptions = (id, device, params) =>
  api.get(`${cashierBase(id, device)}/reconciliation/exceptions`,
    { ...deviceOptions(device), params, skipSessionRefresh: true },
  ).then((r) => r.data);
export const addCashierReconciliationAnnotation = (id, device, exceptionId, body, options) =>
  api.post(`${cashierBase(id, device)}/reconciliation/exceptions/${encodeURIComponent(exceptionId)}/annotations`,
    { body },
    { ...deviceOptions(device), headers: { ...deviceOptions(device).headers, ...staffSessionHeaders(options) }, skipSessionRefresh: true },
  ).then((r) => r.data);
export const getCashierPeriodClose = (id, device, params) =>
  api.get(`${cashierBase(id, device)}/reconciliation/period-close`,
    { ...deviceOptions(device), params, skipSessionRefresh: true },
  ).then((r) => r.data);
export const recordCashierPeriodClose = (id, device, params, options) =>
  api.post(`${cashierBase(id, device)}/reconciliation/period-close`, params || {},
    { ...deviceOptions(device), headers: { ...deviceOptions(device).headers, ...staffSessionHeaders(options) }, skipSessionRefresh: true },
  ).then((r) => r.data);
export const downloadCashierReconciliationExport = async (id, device, params, options) => {
  const response = await api.get(`${cashierBase(id, device)}/reconciliation/export.csv`,
    { ...deviceOptions(device), headers: { ...deviceOptions(device).headers, ...staffSessionHeaders(options) }, params, skipSessionRefresh: true, responseType: 'blob' });
  const url = window.URL.createObjectURL(response.data);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `oxsteed-credit-reconciliation-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.URL.revokeObjectURL(url);
};
