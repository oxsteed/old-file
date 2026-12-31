'use strict';

// These are separate source approvals, not writer-stage or read switches.
// No env, supplied options, role, or NODE_ENV may authorize maintenance.
// Primary production maintenance additionally requires the approved
// erasure-aware V2 lifecycle; the legacy V1 algorithm survives only as a
// historical synthetic fixture.
const PRIMARY_MESSAGE_OWNER_MAINTENANCE_APPROVED = false;
const MESSAGE_EDIT_HISTORY_OWNER_MAINTENANCE_APPROVED = false;
function primaryOwnerMaintenanceEnabled(erasureAware) {
  return PRIMARY_MESSAGE_OWNER_MAINTENANCE_APPROVED && erasureAware === true;
}
function editHistoryOwnerMaintenanceEnabled() {
  return MESSAGE_EDIT_HISTORY_OWNER_MAINTENANCE_APPROVED;
}
module.exports = Object.freeze({
  PRIMARY_MESSAGE_OWNER_MAINTENANCE_APPROVED,
  MESSAGE_EDIT_HISTORY_OWNER_MAINTENANCE_APPROVED,
  primaryOwnerMaintenanceEnabled,
  editHistoryOwnerMaintenanceEnabled,
});
