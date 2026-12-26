'use strict';

const { getCapability } = require('../services/logisticsStateMachine');

// Customer routes must first pass warehouse.view; admin routes retain their
// existing authentication/permission middleware and req.isAdmin contract.
function canSeeAllWarehouse(req) {
  return Boolean(req.isAdmin || getCapability(req.logisticsCapabilities, 'warehouse.manage'));
}

function canSeeAssignedDeliveries(req) {
  return !canSeeAllWarehouse(req) && ['reseller', 'franchise_buyer'].includes(req.logisticsRole);
}

function warehouseBuyerUserId(req) {
  return canSeeAllWarehouse(req) ? (req.query.buyer_user_id || null) : req.user.id;
}

// Both delivery list and dashboard aggregate use the same row-visibility
// predicate. Assignment expands only for the already-authorized roles.
function deliveryVisibility(req) {
  const recipientUserId = canSeeAllWarehouse(req) ? (req.query.recipient_user_id || null) : req.user.id;
  if (!recipientUserId) return { clause: '1=1', params: [] };
  if (canSeeAssignedDeliveries(req)) {
    return {
      clause: '(d.recipient_user_id = $1 OR d.assigned_to = $2)',
      params: [recipientUserId, recipientUserId],
    };
  }
  return { clause: 'd.recipient_user_id = $1', params: [recipientUserId] };
}

module.exports = { canSeeAllWarehouse, canSeeAssignedDeliveries, warehouseBuyerUserId, deliveryVisibility };
