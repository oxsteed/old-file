'use strict';

const { AppError } = require('../middleware/errorHandler');

function requireProof(ok) {
  if (!ok) throw new AppError('Hub custody evidence incomplete', 409, 'hub_commerce_custody');
}

// The caller locks the shipment before the order, as in parcel delivery.
// Never infer a transfer from the mutable status or a scanned package label.
// The historical QA release and shipped quantity survive selling the last unit.
async function assertDispatched(db, order, shipment, { arrival = false } = {}) {
  requireProof(order.shipment_id === shipment.id && shipment.hub_marketplace_order_id === order.id &&
    shipment.recipient_user_id === order.buyer_user_id && shipment.dest_station_id === order.station_id &&
    shipment.payment_mode === 'credit_escrow' && shipment.escrow_state === 'held' &&
    shipment.service_type === 'station_station' && shipment.currency === 'HTG' &&
    String(shipment.declared_value_minor) === String(order.total_minor) &&
    String(shipment.sender_paid_minor) === String(shipment.total_minor) &&
    Number(shipment.total_minor) > 0 && !shipment.pending_handoff && !order.return_shipment_id);

  const { rows } = await db.query(`
    SELECT o.id
      FROM hub_marketplace_orders o
      JOIN hub_commerce_sites site ON site.custody_id=o.custody_id AND site.origin_station_id=$2
      JOIN wms_custodies c ON c.id=o.custody_id AND c.active
      JOIN wms_tenants t ON t.id=c.tenant_id AND t.active
      JOIN wms_clients cl ON cl.id=c.client_id AND cl.active AND cl.business_id=o.seller_business_id
      JOIN warehouses wh ON wh.id=c.warehouse_id AND wh.is_active AND wh.country='HT'
      JOIN businesses b ON b.id=o.seller_business_id AND b.user_id=$3 AND b.is_active AND b.deleted_at IS NULL
      JOIN marketplace_orders m ON m.id=o.canonical_marketplace_order_id AND m.hub_marketplace_order_id=o.id
        AND m.customer_id=o.buyer_user_id AND m.status='pending' AND m.payment_method='hub_credit_hold'
        AND m.currency_code='HTG' AND m.fulfillment_method='pickup' AND m.shipping_cents=0
        AND m.subtotal_cents=o.unit_minor::numeric*o.quantity AND m.tax_cents=o.tax_minor
        AND m.total_cents=o.total_minor AND m.total_cents=m.subtotal_cents::numeric+m.tax_cents
      JOIN hub_marketplace_listings l ON l.marketplace_product_id=o.marketplace_product_id
        AND l.offer_id=o.offer_id AND l.custody_id=o.custody_id
      JOIN wms_commerce_order_holds h ON h.custody_id=o.custody_id AND h.order_id=o.wms_order_id
        AND h.request_id=o.id AND h.offer_id=o.offer_id AND h.units=o.quantity
        AND h.business_product_id=l.business_product_id AND h.lot=l.lot
      JOIN wms_out_status w ON w.id=h.order_id AND w.custody_id=o.custody_id
        AND w.state='shipped' AND w.package_code=o.package_code AND w.line_count=1
      JOIN wms_out_steps step ON step.order_id=w.id AND step.custody_id=w.custody_id AND step.phase='shipped'
      JOIN hub_marketplace_dispatch_permits permit ON permit.id=step.command_id AND permit.action='ship'
        AND permit.order_id=o.id AND permit.custody_id=o.custody_id
      JOIN wms_assembly_quality_releases qa ON qa.custody_id=o.custody_id AND qa.plan_id=l.plan_id
     WHERE o.id=$1 AND o.currency_code='HTG' AND o.shipping_minor=0
       AND (SELECT count(*)=1 AND bool_and(i.product_id=o.marketplace_product_id AND i.quantity=o.quantity
            AND i.unit_price_cents=o.unit_minor AND i.total_price_cents=m.subtotal_cents)
              FROM marketplace_order_items i WHERE i.order_id=m.id)
       AND (SELECT sum(mv.ship_units)=o.quantity AND count(*)=count(mv.id)
              AND count(*)=count(r.id) AND count(*)=count(DISTINCT task.id)
              FROM wms_pick_tasks task
              LEFT JOIN wms_receipt_lines r ON r.id=task.receipt_line AND r.custody_id=o.custody_id
                AND r.tenant_id=c.tenant_id AND r.client_id=c.client_id AND r.warehouse_id=c.warehouse_id
                AND r.sku_id=h.sku_id AND r.lot=h.lot AND r.assembly_plan_id=qa.plan_id
                AND r.lpn_id=task.lpn_id AND r.lpn_id=qa.lpn_id
              LEFT JOIN wms_movements mv ON mv.task_id=task.id AND mv.kind='ship'
                AND mv.custody_id=o.custody_id AND mv.command_id=step.command_id
                AND mv.dispatch_line=r.id AND mv.lpn_id=r.lpn_id
             WHERE task.order_id=w.id AND task.custody_id=o.custody_id)
       AND (SELECT sum(CASE WHEN e.kind='hold' THEN e.amount_minor ELSE -e.amount_minor END)=$5
              FROM logistics_escrow_entries e WHERE e.shipment_id=$4 AND e.currency='HTG'
                AND e.payee_user_id=b.user_id AND e.kind IN ('hold','refund'))
     FOR SHARE OF m, b, wh, c, t, cl, site`,
  [order.id, shipment.origin_station_id, shipment.sender_user_id, shipment.id, shipment.total_minor]);
  requireProof(rows.length === 1);
  if (arrival) await assertReceipt(db, shipment);
}

async function assertReceipt(db, shipment, delivered = false) {
  requireProof(shipment.status === (delivered ? 'delivered' : 'at_dest_station') && shipment.arrived_dest_at &&
    shipment.driver_user_id && ![shipment.recipient_user_id, shipment.sender_user_id].includes(shipment.driver_user_id));
  const {rows} = await db.query(`
    SELECT event_type, actor_user_id, station_id
      FROM logistics_custody_events
     WHERE shipment_id=$1 AND event_type IN ('intake','driver_accepted','dispatched','handoff_pending','arrived_dest','delivered')
     ORDER BY logistics_custody_events.created_at, id FOR SHARE`, [shipment.id]);
  const expected = [
    ['intake', shipment.origin_station_id, false],
    ['driver_accepted', shipment.origin_station_id, true],
    ['dispatched', shipment.origin_station_id, false],
    ['handoff_pending', shipment.dest_station_id, true],
    ['arrived_dest', shipment.dest_station_id, false],
  ];
  if (delivered) expected.push(['delivered', shipment.dest_station_id, false]);
  // Each transition is a separate committed transaction. Use the actual
  // driver for both sides of transit and require an independent countersign.
  requireProof(rows.length === expected.length && expected.every(([event, station, driver], index) => {
    const row = rows[index];
    return row.event_type === event && row.station_id === station && row.actor_user_id &&
      (row.actor_user_id === shipment.driver_user_id) === driver;
  }));
}

// Validate before the canonical parcel transition releases freight escrow.
// An assigned driver may deliver ordinary parcels but cannot replace a
// Station clerk on a Hub return: the later return/refund proof requires
// an independently countersigned physical receipt.
async function assertReturnArrival(db, order, shipment, origin) {
  requireProof(order.return_shipment_id === shipment.id &&
    shipment.hub_marketplace_return_order_id === order.id &&
    shipment.sender_user_id === order.buyer_user_id &&
    shipment.recipient_user_id === order.merchant_user_id &&
    shipment.dest_station_id === origin && shipment.origin_station_id === order.station_id &&
    shipment.status === 'at_dest_station' && shipment.service_type === 'station_station' &&
    shipment.payment_mode === 'credit_escrow' && shipment.escrow_state === 'held' &&
    shipment.currency === 'HTG' && String(shipment.declared_value_minor) === String(order.total_minor) &&
    Number(shipment.total_minor) > 0 &&
    String(shipment.sender_paid_minor) === String(shipment.total_minor) && !shipment.pending_handoff);
  await assertReceipt(db, shipment);
}

async function assertReturnReceipt(db, order, origin) {
  const {rows: [shipment]} = await db.query(`
    SELECT * FROM logistics_shipments
     WHERE id=$1 AND hub_marketplace_return_order_id=$2 AND status='delivered'
       AND sender_user_id=$3 AND recipient_user_id=$4 AND dest_station_id=$5 AND origin_station_id=$6
       AND service_type='station_station' AND payment_mode='credit_escrow' AND escrow_state='released'
       AND currency='HTG' AND declared_value_minor=$7 AND total_minor>0 AND sender_paid_minor=total_minor
       AND delivered_at IS NOT NULL AND pending_handoff IS NULL
     FOR SHARE`, [order.return_shipment_id, order.id, order.buyer_user_id, order.merchant_user_id,
    origin, order.station_id, order.total_minor]);
  if (!shipment) throw new AppError('Hub return incomplete', 409, 'hub_commerce_return');
  await assertReceipt(db, shipment, true);
}

module.exports = { assertDispatched, assertReturnArrival, assertReturnReceipt };
