'use strict';

const { AppError } = require('../middleware/errorHandler');
const {MIXED_RECEIPTS_ACTIVE}=require('./hubMixedReceiving');

// The caller holds the operator's canonical custody lock. Keep this check
// and the receipt in the same transaction. A historic arrival alone cannot
// authorize a new receipt after revocation or release of a rental.
async function receivingGrant(db, scope, appointmentId, palletId) {
  const { rows } = await db.query(`
    SELECT w.asn_id
    FROM dock_arrivals a
    JOIN dock_active d ON d.appointment_id=a.appointment_id
      AND d.event_id=a.placement_id AND d.warehouse_id=a.warehouse_id
    JOIN wms_inbound_windows w ON w.id=d.window_id AND w.custody_id=a.custody_id
    JOIN dock_invitations i ON i.window_id=w.id AND i.grant_id=a.carrier_id AND i.active
    JOIN dock_scopes carrier ON carrier.id=i.grant_id AND carrier.mode='carrier'
      AND carrier.custody_id=a.custody_id AND carrier.warehouse_id=a.warehouse_id
    JOIN wms_capacity_reservations r ON r.custody_id=a.custody_id AND r.warehouse_id=a.warehouse_id
    JOIN hub_ops_rental_funding f ON f.reservation_id=r.id AND f.custody_id=r.custody_id
      AND f.payer_user_id=r.actor_id AND f.amount_minor=r.price_minor
      AND f.currency_code=r.currency AND f.state='paid'
    WHERE a.custody_id=$1 AND a.appointment_id=$2 AND r.id=$3 AND r.actor_id=$4
      AND r.tenant_id=$5 AND r.client_id=$6 AND r.warehouse_id=$7
      AND r.currency='HTG' AND r.resource_kind='pallet' AND r.status='occupied'
      AND r.starts_at<=clock_timestamp() AND clock_timestamp()<r.ends_at
      AND (SELECT count(DISTINCT ${MIXED_RECEIPTS_ACTIVE?"CASE WHEN g.id IS NULL THEN 'l:'||h.lpn_id::text ELSE 'g:'||g.id::text END":"h.lpn_id"}) FROM hub_ops_intakes h
           JOIN wms_line_balances l ON l.lpn_id=h.lpn_id AND l.custody_id=h.custody_id
           ${MIXED_RECEIPTS_ACTIVE?'LEFT JOIN hub_ops_mixed_receipts g ON g.custody_id=h.custody_id AND (g.good_lpn_id=h.lpn_id OR g.damaged_lpn_id=h.lpn_id)':''}
           WHERE h.pallet_id=r.id AND h.custody_id=r.custody_id AND l.on_hand>0)<r.units
    FOR UPDATE OF r`, [scope.id, appointmentId, palletId, scope.owner_id,
    scope.tenant_id, scope.client_id, scope.warehouse_id]);
  if (rows.length !== 1) throw new AppError('Hub receiving unavailable', 409, 'hub_arrival');
  return rows[0];
}

// Stock requires an accepted intake, a closed quantity check and a funded
// pallet. Quarantine remains possible even if the receipt needs review.
// The canonical WMS also enforces the position token, reason and bin policy.
async function assertStockRelease(db, scope, lpnId) {
  const { rows } = await db.query(`
    SELECT l.id
    FROM hub_ops_intakes i
    JOIN wms_lpns l ON l.id=i.lpn_id AND l.custody_id=i.custody_id
    JOIN wms_reconciliations a ON a.asn_id=l.asn_id AND a.custody_id=i.custody_id
      AND a.outcome IN ('exact','short')
    JOIN wms_capacity_reservations r ON r.id=i.pallet_id AND r.custody_id=i.custody_id
    JOIN hub_ops_rental_funding f ON f.reservation_id=r.id AND f.custody_id=r.custody_id
      AND f.payer_user_id=r.actor_id AND f.amount_minor=r.price_minor
      AND f.currency_code='HTG' AND f.state='paid'
    WHERE i.custody_id=$1 AND i.lpn_id=$2 AND r.actor_id=$3 AND r.warehouse_id=$4
      AND r.tenant_id=$5 AND r.client_id=$6 AND r.status='occupied' AND r.resource_kind='pallet'
      AND r.currency='HTG' AND r.starts_at<=clock_timestamp() AND clock_timestamp()<r.ends_at
      AND NOT EXISTS (SELECT 1 FROM wms_asn_status s WHERE s.asn_id=l.asn_id
        AND s.custody_id=i.custody_id AND s.received>s.expected)
    FOR UPDATE OF r`, [scope.id, lpnId, scope.owner_id, scope.warehouse_id, scope.tenant_id, scope.client_id]);
  if (rows.length !== 1) throw new AppError('Receipt requires reconciliation', 409, 'hub_receipt_review');
}

module.exports = { receivingGrant, assertStockRelease };
