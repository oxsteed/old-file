// Shared in-memory authentication state only. Importing this tiny flag from
// AuthProvider must not pull in the restaurant API bundle on the homepage.
let staffSessionActive = false;

export function setDisplayDeviceStaffSession(active) {
  staffSessionActive = Boolean(active);
}

export function hasDisplayDeviceStaffSession() {
  return staffSessionActive;
}
