'use strict';

// Staged read-only review, not a payment or allocation API. The current
// legacy checkout cannot create WMS purchase lineage; do not guess a link
// from a matching merchant, amount, catalog product or operator assertion.
const {shape,uuid,fail}=require('../../services/warehouseCustodyInput');
const {missingBindingEvidence}=require('./checkoutHoldBindingContract');
function id(v){
  if(typeof v!=='string'||!/^[1-9]\d{0,18}$/.test(v)||BigInt(v)>9223372036854775807n)fail('request');
  return v;
}
function minor(v){
  if(typeof v!=='string'||!/^(0|[1-9]\d{0,18})$/.test(v)||BigInt(v)>9223372036854775807n)fail('funding_evidence',409);
  return BigInt(v);
}
async function inspectFundedOrderCustody(pool,actor,raw){
  shape(raw,['custodyId','holdOrderId','marketplaceOrderId','marketplaceOrderItemId']);
  const custody=uuid(raw.custodyId),holdId=uuid(raw.holdOrderId),orderId=id(raw.marketplaceOrderId),
    lineId=id(raw.marketplaceOrderItemId),actorId=uuid(actor?.userId);
  if(typeof actor?.country!=='string'||!/^[A-Z]{2}$/.test(actor.country))fail('request');
  const db=await pool.connect();
  try{
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const hold=(await db.query(`SELECT h.business_product_id,h.variant_id,h.sku_id,h.offer_id,h.units::text,
      h.lot,h.serial,s.state,o.currency,o.decimals,o.unit_minor::text,o.actor_id AS merchant_owner_id,cl.business_id,
      (SELECT count(*)::int FROM wms_out_lines l WHERE l.order_id=h.order_id AND l.custody_id=h.custody_id
        AND l.sku_id=h.sku_id AND l.units=h.units AND l.lot IS NOT DISTINCT FROM h.lot
        AND l.serial IS NOT DISTINCT FROM h.serial) AS exact_manifest,
      (SELECT coalesce(sum(m.reserve_delta),0)::text FROM wms_pick_tasks t JOIN wms_movements m ON m.id=t.id
        JOIN wms_receipt_lines r ON r.id=t.receipt_line AND r.custody_id=t.custody_id
        JOIN wms_assembly_outputs x ON x.lpn_id=r.lpn_id AND x.custody_id=r.custody_id
        JOIN wms_assembly_quality_releases q ON q.plan_id=x.plan_id
        WHERE t.order_id=h.order_id AND t.custody_id=h.custody_id AND m.kind='reserve' AND r.sku_id=h.sku_id
          AND (h.lot IS NULL OR r.lot=h.lot) AND (h.serial IS NULL OR r.serial=h.serial)
          AND NOT EXISTS(SELECT 1 FROM wms_movements reversal WHERE reversal.reservation_id=m.id AND reversal.kind='unreserve')) AS exact_reserved
      FROM wms_commerce_order_holds h JOIN wms_out_status s ON s.id=h.order_id AND s.custody_id=h.custody_id
      JOIN wms_commerce_offers o ON o.id=h.offer_id AND o.business_product_id=h.business_product_id
      JOIN wms_custodies c ON c.id=h.custody_id AND c.active
      JOIN wms_clients cl ON cl.id=c.client_id AND cl.tenant_id=c.tenant_id AND cl.active AND cl.owner_kind='merchant'
      JOIN wms_tenants t ON t.id=c.tenant_id AND t.active
      JOIN businesses op ON op.id=t.operator_business_id AND op.is_active AND op.deleted_at IS NULL
      JOIN warehouses w ON w.id=c.warehouse_id AND w.is_active AND w.country=$3
      JOIN wms_assignments a ON a.custody_id=c.id AND a.user_id=$4
      JOIN users u ON u.id=a.user_id AND u.is_active AND u.deleted_at IS NULL AND upper(trim(u.country))=$3
      JOIN wms_dispatch_grants g ON g.custody_id=c.id AND g.user_id=a.user_id AND g.can_plan
      JOIN wms_commerce_hold_grants p ON p.custody_id=c.id AND p.user_id=a.user_id AND p.can_prepare
      WHERE h.custody_id=$1 AND h.order_id=$2`,[custody,holdId,actor.country,actorId])).rows;
    if(hold.length!==1)fail('commerce_scope',404);
    const h=hold[0];
    // Only an exact single-item/single-seller candidate can be reviewed here.
    // All other sellers receive the same 404, not details about another order.
    const orders=(await db.query(`SELECT o.status,s.status AS child_status,o.currency_code,s.currency_code AS child_currency,
      o.subtotal_cents::text,o.tax_cents::text,o.shipping_cents::text,o.discount_cents::text,o.total_cents::text,
      s.subtotal_cents::text AS child_subtotal,s.tax_cents::text AS child_tax,s.shipping_cents::text AS child_shipping,
      s.discount_cents::text AS child_discount,s.total_cents::text AS child_total,
      l.quantity::text,l.unit_price_cents::text,l.total_price_cents::text,l.fulfilled_quantity,
      p.business_product_id,p.currency AS product_currency,p.is_digital,
      (o.payment_method IS DISTINCT FROM 'card' OR o.bonus_paid_minor<>0 OR o.credit_paid_minor<>0 OR
        s.bonus_paid_minor<>0 OR s.credit_paid_minor<>0 OR s.manual_paid_minor<>0 OR
        EXISTS(SELECT 1 FROM marketplace_manual_payments m WHERE m.order_id=o.id) OR
        EXISTS(SELECT 1 FROM marketplace_credit_allocations a WHERE a.order_id=o.id)) AS other_tender,
      EXISTS(SELECT 1 FROM marketplace_stock_reservations r WHERE r.order_id=o.id) AS legacy_stock,
      EXISTS(SELECT 1 FROM order_return_requests r WHERE r.order_id=o.id AND r.status NOT IN ('declined','cancelled')) AS return_review
      FROM marketplace_orders o JOIN marketplace_suborders s ON s.order_id=o.id
      JOIN marketplace_order_items l ON l.order_id=o.id AND l.suborder_id=s.id
      JOIN marketplace_products p ON p.id=l.product_id AND p.source='business' AND p.source_business_id=s.seller_business_id
      JOIN businesses b ON b.id=s.seller_business_id AND b.user_id=s.seller_owner_id AND b.is_active AND b.deleted_at IS NULL
      WHERE o.id=$1 AND l.id=$2 AND s.seller_business_id=$3 AND s.seller_owner_id=$4
        AND NOT EXISTS(SELECT 1 FROM marketplace_suborders z WHERE z.order_id=o.id AND z.id<>s.id)
        AND NOT EXISTS(SELECT 1 FROM marketplace_order_items z WHERE z.order_id=o.id AND z.id<>l.id)`,
      [orderId,lineId,h.business_id,h.merchant_owner_id])).rows;
    if(orders.length!==1)fail('commerce_scope',404);
    const o=orders[0],issues=[];
    if(h.state!=='allocated'||h.exact_manifest!==1||minor(h.exact_reserved)!==minor(h.units))issues.push('custody_hold_unavailable');
    if(o.business_product_id!==h.business_product_id||o.is_digital!==false)issues.push('product_binding_mismatch');
    if(minor(o.quantity)!==minor(h.units)||minor(o.unit_price_cents)!==minor(h.unit_minor)||
      minor(o.quantity)*minor(o.unit_price_cents)!==minor(o.total_price_cents))issues.push('line_amount_mismatch');
    if(o.currency_code!==h.currency||o.child_currency!==h.currency||o.product_currency!==h.currency)issues.push('currency_mismatch');
    if(o.legacy_stock!==false)issues.push('legacy_stock_not_wms_custody');
    if(o.fulfilled_quantity!==0||o.return_review!==false)issues.push('fulfillment_or_return_review');
    if(!['paid','processing'].includes(o.status)||o.child_status!==o.status)issues.push('order_not_paid');
    const total=minor(o.total_cents);
    if(total===0n||minor(o.subtotal_cents)!==minor(o.total_price_cents)||
      minor(o.subtotal_cents)+minor(o.tax_cents)+minor(o.shipping_cents)-minor(o.discount_cents)!==total||
      ['subtotal','tax','shipping','discount','total'].some(f=>minor(o[f+'_cents'])!==minor(o['child_'+f])))issues.push('order_allocation_mismatch');
    const charges=(await db.query(`SELECT t.status,t.currency,t.amount_cents::text,t.refunded_amount_cents::text,
      t.completed_at IS NOT NULL completed,t.payment_intent_id ~ '^pi_[A-Za-z0-9]+$' card_reference,
      (coalesce(t.metadata ? 'externalDisputeIds',false) OR EXISTS(SELECT 1 FROM stripe_chargebacks c WHERE c.stripe_payment_intent_id=t.payment_intent_id)) dispute,
      EXISTS(SELECT 1 FROM marketplace_transaction_refunds r WHERE r.order_id=t.order_id OR r.transaction_id=t.id) refund
      FROM marketplace_transactions t WHERE t.order_id=$1 LIMIT 2`,[orderId])).rows;
    let recordedCardState='unconfirmed';
    if(o.other_tender!==false)issues.push('separate_tender_review');
    else if(charges.length===1){
      const t=charges[0];
      if(t.refund!==false||t.dispute!==false||minor(t.refunded_amount_cents)!==0n)issues.push('refund_or_dispute_review');
      else if(t.status==='succeeded'&&t.completed===true&&t.card_reference===true&&
        String(t.currency).toUpperCase()===o.currency_code&&minor(t.amount_cents)===total&&total>0n&&
        ['paid','processing'].includes(o.status)&&o.child_status===o.status)
        recordedCardState='matching_local_card_record';
    }
    if(recordedCardState!=='matching_local_card_record')issues.push('card_record_unconfirmed');
    const result=missingBindingEvidence(issues,recordedCardState);
    await db.query('COMMIT');return result;
  }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e;}finally{db.release();}
}
module.exports={inspectFundedOrderCustody};
