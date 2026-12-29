'use strict';

// Separate read models. No caller-supplied payment, package, session or
// payout can establish a link across these three different authorities.
const { shape, uuid, fail } = require('../../services/warehouseCustodyInput');
const merchant = require('./merchantOrderReview');
const { inspectStationParcel } = require('./stationParcelEvidence');

async function reviewOrderStationHandoff(pool, actor, selection) {
  shape(selection, ['orderId']);
  const sale = await merchant.inspect(pool, actor, selection.orderId);
  return Object.freeze({
    orderStatus: sale.orderStatus,
    cardState: sale.cardState,
    issues: Object.freeze(sale.issues),
    unverified: Object.freeze([...sale.unverified, 'package_to_parcel', 'assisted_recipient_session']),
    evidenceOnly: true,
    reconciled: false,
    canAllocate: false,
    canShip: false,
    canReleasePickup: false,
    canPostSettlement: false,
  });
}

// Compare demand per line, even when one line spans several receipt lots.
// In outbound.sql an unreserve accompanies BOTH shipment and cancellation.
// Match that event and its command to the reserve before counting a release.
const OUTBOUND = `
  WITH scoped AS (
    SELECT o.id, o.custody_id, o.state, o.line_count, o.package_code, o.stage_bin, o.wave_id,
      step.command_id AS terminal
    FROM wms_portal_scopes p
    JOIN wms_clients c ON c.id=p.client_id AND c.tenant_id=p.tenant_id
    JOIN wms_out_status o ON o.custody_id=p.id
    LEFT JOIN wms_out_steps step ON step.order_id=o.id AND step.custody_id=p.id AND step.phase=o.state
    WHERE p.owner_id=$1 AND p.country=$2 AND c.business_id=$3
      AND p.tenant_id=$4 AND p.id=$5 AND p.warehouse_id=$6 AND o.id=$7
  ), lines AS (
    SELECT o.id, l.id AS line_id, l.units,
      count(t.id) AS tasks, coalesce(sum(r.reserve_delta),0) AS allocated,
      coalesce(sum(-u.reserve_delta),0) AS released, coalesce(sum(s.ship_units),0) AS shipped,
      bool_and(t.id IS NULL OR (
        r.id IS NOT NULL AND r.reserve_delta>0 AND r.command_id=o.wave_id
        AND CASE WHEN o.state IN ('shipped','cancelled')
          THEN u.id IS NOT NULL AND u.reservation_id=t.id AND u.reserve_delta=-r.reserve_delta
            AND u.command_id=o.terminal
          ELSE u.id IS NULL END
        AND CASE WHEN o.state='shipped'
          THEN s.id IS NOT NULL AND s.ship_units=r.reserve_delta AND s.command_id=o.terminal
          ELSE s.id IS NULL END
      ) IS TRUE) AS balanced
    FROM scoped o
    JOIN wms_out_lines l ON l.order_id=o.id AND l.custody_id=o.custody_id
    LEFT JOIN wms_pick_tasks t ON t.order_id=o.id AND t.order_line=l.id AND t.custody_id=o.custody_id
    LEFT JOIN wms_movements r ON r.id=t.id AND r.task_id=t.id AND r.custody_id=o.custody_id AND r.kind='reserve'
    LEFT JOIN wms_movements u ON u.task_id=t.id AND u.custody_id=o.custody_id AND u.kind='unreserve'
    LEFT JOIN wms_movements s ON s.task_id=t.id AND s.custody_id=o.custody_id AND s.kind='ship'
    GROUP BY o.id,l.id
  )
  SELECT o.state, o.line_count, count(l.line_id)::int AS observed,
    o.package_code IS NOT NULL AND o.stage_bin IS NOT NULL AS staged_package,
    bool_and(l.balanced AND CASE WHEN o.wave_id IS NULL THEN l.tasks=0 AND o.state IN ('new','cancelled')
      ELSE l.allocated=l.units END) AS balanced,
    sum(l.units)::text AS ordered, sum(l.allocated)::text AS allocated,
    sum(l.released)::text AS released, sum(l.shipped)::text AS shipped
  FROM scoped o LEFT JOIN lines l ON l.id=o.id
  GROUP BY o.id,o.state,o.line_count,o.package_code,o.stage_bin`;

async function inspectOutbound(db, actor, selection) {
  shape(selection, ['tenantId', 'custodyId', 'warehouseId', 'outboundId']);
  const { tenantId, custodyId, warehouseId, outboundId } = selection;
  if (![actor?.businessId, warehouseId].every(n => Number.isSafeInteger(n) && n>0 && n<=2147483647)
      || typeof actor.country !== 'string' || !/^[A-Z]{2}$/.test(actor.country)) fail('scope', 404);
  const { rows } = await db.query(OUTBOUND, [uuid(actor.userId), actor.country, actor.businessId,
    uuid(tenantId), uuid(custodyId), warehouseId, uuid(outboundId)]);
  if (rows.length !== 1) fail('scope', 404);
  const [o] = rows;
  const issues = [];
  if (o.balanced !== true || o.observed !== o.line_count) issues.push('movement_mismatch');
  if (o.state === 'shipped' && (!o.staged_package || o.shipped !== o.ordered)) issues.push('shipment_mismatch');
  if (o.state !== 'shipped') issues.push(o.state === 'cancelled' ? 'outbound_cancelled' : 'shipment_incomplete');
  return Object.freeze({
    state: o.state, ordered: o.ordered, allocated: o.allocated, released: o.released, shipped: o.shipped,
    issues: Object.freeze(issues), evidenceOnly: true, marketplaceLinkVerified: false, parcelLinkVerified: false,
  });
}

module.exports = { reviewOrderStationHandoff, inspectOutbound, inspectStationParcel };
