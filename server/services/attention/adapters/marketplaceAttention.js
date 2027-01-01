'use strict';

// Retail has no durable merchant SLA clock yet. Surface only actual
// unresolved seller-owned work and explicit delay evidence. Do not label
// a timestamp as missed, send notifications, or open cases on a sweep.
const {buildItem,makeTracker}=require('../utils');

const mayAct=ctx=>['owner','manager'].includes(ctx.role)
  && ctx.permissions?.has('products.view') && ctx.permissions.has('products.manage')
  // No retail fulfillment location allocation exists: store-restricted
  // staff cannot infer a business-wide marketplace queue.
  && ctx.locationIds==null;
const dest=(business,params)=>({type:'route',route:`/business/${business.id}/workspace/products`,params});
async function collectFulfillment(business,ctx){
 const items=[],freshness=[],track=makeTracker(freshness,'marketplace_suborders');
 if(!mayAct(ctx))return {items,freshness};
 for(const table of ['marketplace_suborders','marketplace_orders','marketplace_order_items','marketplace_shipment_lines','affiliate_supplier_order_delays','marketplace_transaction_refunds']){
   if(!(await ctx.tableExists(table))){track.done(true,'retail fulfillment source unavailable');return {items,freshness};}
 }
 const hasSla=await ctx.tableExists('marketplace_sla_obligations');
 const target=hasSla?"(SELECT due_at FROM marketplace_sla_obligations x WHERE x.suborder_id=s.id AND x.resolved_at IS NULL AND x.stage=CASE WHEN s.fulfillment_state='awaiting_acceptance' THEN 'acceptance' ELSE 'shipment' END ORDER BY due_at LIMIT 1)":'NULL::timestamptz';
 const {rows}=await ctx.pool.query(`SELECT s.id,s.order_id,s.created_at,s.updated_at,s.fulfillment_state,${target} AS due_at,
   EXISTS(SELECT 1 FROM marketplace_order_items i WHERE i.order_id=s.order_id AND i.suborder_id=s.id
     AND i.quantity>COALESCE((SELECT SUM(l.quantity) FROM marketplace_shipment_lines l WHERE l.order_item_id=i.id AND l.suborder_id=s.id),0)) AS unallocated,
   EXISTS(SELECT 1 FROM affiliate_supplier_order_delays d JOIN affiliate_programs p ON p.id=d.affiliate_program_id
     WHERE d.order_id=s.order_id AND d.status='open' AND p.helper_id=b.user_id
     AND EXISTS(SELECT 1 FROM marketplace_order_items i WHERE i.order_id=s.order_id AND i.suborder_id=s.id AND i.affiliate_program_id=p.id AND i.affiliate_helper_id=p.helper_id)
     AND NOT EXISTS(SELECT 1 FROM marketplace_order_items i WHERE i.order_id=s.order_id AND i.affiliate_program_id=p.id AND i.affiliate_helper_id=p.helper_id AND i.suborder_id IS DISTINCT FROM s.id)) AS explicit_delay
  FROM marketplace_suborders s JOIN marketplace_orders o ON o.id=s.order_id
  JOIN businesses b ON b.id=s.seller_business_id AND b.is_active AND b.deleted_at IS NULL
  WHERE s.seller_business_id=$1 AND EXISTS(SELECT 1 FROM businesses auth_b WHERE auth_b.id=$1 AND auth_b.is_active AND auth_b.deleted_at IS NULL
     AND (auth_b.user_id=$2 OR EXISTS(SELECT 1 FROM business_members bm WHERE bm.business_id=auth_b.id AND bm.member_id=$2
       AND bm.role='manager' AND bm.status='active' AND (bm.access_valid_until IS NULL OR bm.access_valid_until>statement_timestamp())))) AND s.status IN ('paid','processing') AND o.status IN ('paid','processing')
    AND o.hub_marketplace_order_id IS NULL AND NOT EXISTS(SELECT 1 FROM marketplace_transaction_refunds f WHERE f.order_id=o.id AND f.cancellation_requested AND f.status='pending')
    AND s.fulfillment_state IN ('awaiting_acceptance','accepted','shipping')`,[business.id,ctx.userId]);
 for(const row of rows){
  track.touch(row.updated_at||row.created_at);
  const reason=row.explicit_delay?'marketplaceReportedDelay':row.fulfillment_state==='awaiting_acceptance'?'marketplaceAcceptance':row.unallocated?'marketplaceDispatch':null;
  if(!reason)continue; // The buyer/carrier now owns the next step.
  items.push(buildItem({business,category:'orders_fulfillment',sourceType:'marketplace_suborder',sourceId:row.id,
   reason:'attention.reasons.'+reason,reasonParams:{order:row.order_id},urgency:row.due_at&&new Date(row.due_at)<ctx.now?'urgent':row.explicit_delay?'high':'normal',
   createdAt:row.created_at,deadlineAt:row.due_at||null,taskDestination:dest(business,{marketplaceOrder:row.order_id})},ctx));
 }
 track.done(false);
 return {items,freshness};
}
async function collectRefunds(business,ctx){
 const items=[],freshness=[],track=makeTracker(freshness,'marketplace_physical_returns'),manual=makeTracker(freshness,'marketplace_manual_refund_evidence');
 if(!mayAct(ctx))return {items,freshness};
 if(await ctx.tableExists('order_return_requests')&&await ctx.tableExists('marketplace_return_receipts')){
  const {rows}=await ctx.pool.query(`SELECT r.id,r.order_id,r.status,r.created_at,r.updated_at
    FROM order_return_requests r JOIN marketplace_suborders s ON s.id=r.seller_suborder_id AND s.order_id=r.order_id
    JOIN marketplace_orders o ON o.id=r.order_id
    WHERE s.seller_business_id=$1 AND EXISTS(SELECT 1 FROM businesses auth_b WHERE auth_b.id=$1 AND auth_b.is_active AND auth_b.deleted_at IS NULL
     AND (auth_b.user_id=$2 OR EXISTS(SELECT 1 FROM business_members bm WHERE bm.business_id=auth_b.id AND bm.member_id=$2
       AND bm.role='manager' AND bm.status='active' AND (bm.access_valid_until IS NULL OR bm.access_valid_until>statement_timestamp())))) AND o.hub_marketplace_order_id IS NULL
      AND r.status IN ('requested','return_shipped')
      AND EXISTS(SELECT 1 FROM order_return_request_lines l WHERE l.return_request_id=r.id)
      AND NOT EXISTS(SELECT 1 FROM order_return_request_lines l JOIN marketplace_order_items i ON i.id=l.order_item_id
        WHERE l.return_request_id=r.id AND (i.order_id<>r.order_id OR i.suborder_id IS DISTINCT FROM s.id))`,[business.id,ctx.userId]);
  for(const row of rows){
   track.touch(row.updated_at||row.created_at);
   items.push(buildItem({business,category:'refunds_disputes',sourceType:'marketplace_return',sourceId:row.id,
    reason:'attention.reasons.'+(row.status==='requested'?'marketplaceReturnReview':'marketplaceReturnReceipt'),
    reasonParams:{order:row.order_id},urgency:'normal',createdAt:row.created_at,deadlineAt:null,
    taskDestination:dest(business,{marketplaceReturn:row.id})},ctx));
  }
  track.done(false);
 }else track.done(true,'retail physical returns source unavailable');
 if(await ctx.tableExists('marketplace_manual_refund_evidence')){
  // Only the actual immutable original payee can attest. A role alone
  // cannot authorize this action and no generic refund is attributed.
  const hasSla=await ctx.tableExists('marketplace_sla_obligations');
  const target=hasSla?"(SELECT due_at FROM marketplace_sla_obligations x WHERE x.refund_id=e.refund_id AND x.stage='refund_evidence' AND x.resolved_at IS NULL LIMIT 1)":'NULL::timestamptz';
  const {rows}=await ctx.pool.query(`SELECT e.refund_id,r.order_id,e.created_at,${target} AS due_at
    FROM marketplace_manual_refund_evidence e
    JOIN marketplace_transaction_refunds r ON r.id=e.refund_id
    JOIN marketplace_orders o ON o.id=r.order_id
    JOIN marketplace_manual_payments m ON m.id=e.manual_payment_id AND m.order_id=r.order_id
    WHERE e.payee_id=$2 AND m.payee_id=e.payee_id AND m.payer_id=e.payer_id
      AND r.status='pending' AND e.merchant_attested_at IS NULL AND o.hub_marketplace_order_id IS NULL
      AND EXISTS(SELECT 1 FROM marketplace_suborders s WHERE s.order_id=r.order_id AND s.seller_business_id=$1)
      AND NOT EXISTS(SELECT 1 FROM marketplace_suborders s WHERE s.order_id=r.order_id AND s.seller_business_id IS DISTINCT FROM $1)
      AND EXISTS(SELECT 1 FROM businesses auth_b WHERE auth_b.id=$1 AND auth_b.is_active AND auth_b.deleted_at IS NULL
     AND (auth_b.user_id=$2 OR EXISTS(SELECT 1 FROM business_members bm WHERE bm.business_id=auth_b.id AND bm.member_id=$2
       AND bm.role='manager' AND bm.status='active' AND (bm.access_valid_until IS NULL OR bm.access_valid_until>statement_timestamp()))))`,[business.id,ctx.userId]);
  for(const row of rows){
   manual.touch(row.created_at);
   items.push(buildItem({business,category:'refunds_disputes',sourceType:'marketplace_manual_refund',sourceId:row.refund_id,
    reason:'attention.reasons.marketplaceRefundEvidence',reasonParams:{order:row.order_id},urgency:row.due_at&&new Date(row.due_at)<ctx.now?'urgent':'normal',
    createdAt:row.created_at,deadlineAt:row.due_at||null,taskDestination:dest(business,{marketplaceOrder:row.order_id})},ctx));
  }
  manual.done(false);
 }else manual.done(true,'retail outside refund evidence source unavailable');
 return {items,freshness};
}
module.exports={collectFulfillment,collectRefunds};
