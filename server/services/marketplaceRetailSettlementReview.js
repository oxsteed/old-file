'use strict';
const {createHash}=require('node:crypto');
const pool=require('../db');
const AppError=require('../utils/appError');
const {withTransaction}=require('../utils/transaction');
const {logAdminAction}=require('./auditService');
const settlementPlan=require('./marketplaceRetailSettlementPlan');
const enabled=()=>process.env.MARKETPLACE_RETAIL_SETTLEMENT_REVIEW_ENABLED==='true';
const unavailable=()=>new AppError('Retail evidence review is disabled',409,'retail_review_disabled');
const fail=(message,code='retail_review_ineligible',status=409)=>new AppError(message,status,code);
function positive(value){const x=String(value??'');if(!/^[1-9]\d{0,18}$/.test(x)||BigInt(x)>9223372036854775807n)throw fail('Invalid review identifier','retail_review_invalid',400);return x;}
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const str=v=>v==null?null:String(v);
const zero=v=>v!=null&&/^0+$/.test(String(v));
const amount=v=>typeof v!=='boolean'&&/^\d+$/.test(String(v??''))?BigInt(v):null;

// Only operational evidence leaves this projection. No payment intent,
// customer ID, merchant destination or contact data is returned.
const evidenceSql=`SELECT s.id AS suborder_id,s.order_id,s.seller_business_id,b.business_name,
 s.status AS child_status,s.fulfillment_state,s.currency_code,s.subtotal_cents,s.total_cents,
 s.tax_cents,s.shipping_cents,s.discount_cents,s.credit_paid_minor,s.bonus_paid_minor,s.manual_paid_minor,
 o.status AS order_status,o.total_cents AS order_total,o.subtotal_cents AS order_subtotal,
 o.tax_cents AS order_tax,o.shipping_cents AS order_shipping,o.discount_cents AS order_discount,
 o.platform_fee_cents,o.credit_paid_minor AS order_credit,o.bonus_paid_minor AS order_bonus,
 o.hub_marketplace_order_id IS NULL AS ordinary_retail,(b.user_id=s.seller_owner_id AND b.is_active AND b.deleted_at IS NULL) AS owner_matches,
 COALESCE(p.n,0)::int AS payment_count,p.total AS paid_total,COALESCE(p.valid,FALSE) AS card_evidence,p.payment_revision,p.refunded AS paid_refunded,
 COALESCE(ct.n,0)::int AS children_count,ct.total AS children_total,ct.subtotal AS children_subtotal,
 COALESCE(ct.zero_extras,FALSE) AS children_zero_extras,
 COALESCE(i.n,0)::int AS item_count,i.total AS item_total,COALESCE(i.all_received,FALSE) AS all_received,i.line_revision,
 (SELECT COUNT(*)::int FROM marketplace_order_items bad WHERE bad.order_id=o.id
  AND NOT EXISTS(SELECT 1 FROM marketplace_suborders z WHERE z.id=bad.suborder_id AND z.order_id=o.id AND z.seller_business_id IS NOT NULL)) AS unmatched_items,
 COALESCE(rf.n,0)::int AS refund_count,rf.total AS refund_total,rf.child_total AS child_refunded,COALESCE(rf.valid,FALSE) AS exact_refunds,rf.refund_revision,
 (SELECT MAX(sh.received_at) FROM marketplace_shipments sh WHERE sh.order_id=o.id AND sh.suborder_id=s.id AND EXISTS(
   SELECT 1 FROM marketplace_shipment_lines sl JOIN marketplace_order_items oi ON oi.id=sl.order_item_id AND oi.suborder_id=s.id AND oi.order_id=o.id
   WHERE sl.shipment_id=sh.id AND sl.suborder_id=s.id)) AS last_received_at,
 clock_timestamp() AS observed_at,
 (SELECT COUNT(*)::int FROM order_return_requests r WHERE r.order_id=o.id) AS return_count,
 (SELECT COUNT(*)::int FROM marketplace_transactions m JOIN stripe_chargebacks cb ON cb.stripe_payment_intent_id=m.payment_intent_id
  WHERE m.order_id=o.id AND cb.stripe_status IS DISTINCT FROM 'won') AS dispute_count
 FROM marketplace_suborders s JOIN marketplace_orders o ON o.id=s.order_id
 JOIN businesses b ON b.id=s.seller_business_id
 LEFT JOIN LATERAL (SELECT COUNT(*) AS n,SUM(m.amount_cents) AS total,STRING_AGG(m.id::text||':'||COALESCE(m.completed_at::text,''),',' ORDER BY m.id) AS payment_revision,
   SUM(COALESCE(m.refunded_amount_cents,0)) AS refunded,
   BOOL_AND(m.status IN ('succeeded','refunded') AND m.completed_at IS NOT NULL AND UPPER(m.currency)='USD'
    AND LEFT(m.payment_intent_id,3)='pi_' AND COALESCE(m.refunded_amount_cents,0) BETWEEN 0 AND m.amount_cents
    AND (m.status='refunded')=(COALESCE(m.refunded_amount_cents,0)=m.amount_cents)) AS valid
   FROM marketplace_transactions m WHERE m.order_id=o.id) p ON TRUE
 LEFT JOIN LATERAL (SELECT COUNT(*) AS n,SUM(z.total_cents) AS total,SUM(z.subtotal_cents) AS subtotal,
   BOOL_AND(z.seller_business_id IS NOT NULL AND z.currency_code='USD'
   AND z.tax_cents=0 AND z.shipping_cents=0 AND z.discount_cents=0 AND z.bonus_paid_minor=0
   AND z.credit_paid_minor=0 AND z.manual_paid_minor=0) AS zero_extras FROM marketplace_suborders z WHERE z.order_id=o.id) ct ON TRUE
 LEFT JOIN LATERAL (SELECT COUNT(*) AS n,SUM(x.total_price_cents) AS total,
   STRING_AGG(x.id::text||':'||x.quantity::text||':'||x.fulfilled_quantity::text||':'||x.total_price_cents::text||':'||
     COALESCE((SELECT STRING_AGG(sh.id::text||':'||sl.quantity::text||':'||sh.received_at::text,',' ORDER BY sh.id)
       FROM marketplace_shipment_lines sl JOIN marketplace_shipments sh ON sh.id=sl.shipment_id AND sh.suborder_id=s.id
       AND sh.order_id=o.id AND sh.received_at IS NOT NULL WHERE sl.order_item_id=x.id AND sl.suborder_id=s.id),''),
     ';' ORDER BY x.id) AS line_revision,
   BOOL_AND(x.quantity>0 AND x.fulfilled_quantity=x.quantity
   AND x.quantity=COALESCE((SELECT SUM(sl.quantity) FROM marketplace_shipment_lines sl JOIN marketplace_shipments sh
     ON sh.id=sl.shipment_id AND sh.suborder_id=s.id AND sh.order_id=o.id AND sh.received_at IS NOT NULL
     WHERE sl.order_item_id=x.id AND sl.suborder_id=s.id),0)) AS all_received
   FROM marketplace_order_items x WHERE x.order_id=o.id AND x.suborder_id=s.id) i ON TRUE
 LEFT JOIN LATERAL (
   SELECT COUNT(*) AS n,SUM(r.amount_cents) AS total,
     SUM(CASE WHEN l.suborder_id=s.id THEN r.amount_cents ELSE 0 END) AS child_total,
     BOOL_AND(COALESCE(r.status='succeeded' AND r.settled_at IS NOT NULL AND r.settlement_kind='card'
       AND LEFT(r.provider_refund_id,3)='re_' AND r.amount_cents>0 AND mt.id IS NOT NULL
       AND l.order_id=o.id AND z.order_id=o.id AND l.amount_minor=r.amount_cents AND l.cash_minor=r.amount_cents
       AND l.bonus_minor=0 AND l.credit_minor=0 AND rr.order_id=o.id AND rr.seller_suborder_id=l.suborder_id
       AND rr.scope_version=1 AND rr.status='refunded' AND a.n>0 AND a.gross=r.amount_cents AND a.valid,FALSE)) AS valid,
     STRING_AGG(r.id::text||':'||r.amount_cents::text||':'||r.status||':'||COALESCE(r.settled_at::text,'')||':'||
       COALESCE(l.suborder_id::text,'')||':'||COALESCE(a.revision,''),';' ORDER BY r.id) AS refund_revision
   FROM marketplace_transaction_refunds r
   LEFT JOIN marketplace_transactions mt ON mt.id=r.transaction_id AND mt.order_id=o.id AND mt.payment_intent_id=r.payment_intent_id
   LEFT JOIN marketplace_return_refund_links l ON l.refund_id=r.id
   LEFT JOIN marketplace_suborders z ON z.id=l.suborder_id
   LEFT JOIN order_return_requests rr ON rr.id=l.return_request_id
   LEFT JOIN LATERAL (
     SELECT COUNT(*) AS n,SUM(a.gross_merchandise_minor) AS gross,
       BOOL_AND(COALESCE(oi.order_id=o.id AND oi.suborder_id=l.suborder_id AND a.allocation_start IS NOT NULL
         AND a.gross_merchandise_minor=a.buyer_portion_minor AND a.cash_minor=a.buyer_portion_minor
         AND a.discount_minor=0 AND a.tax_minor=0 AND a.freight_minor=0 AND a.bonus_minor=0 AND a.credit_minor=0
         AND a.quantity>0 AND a.allocation_start+a.quantity<=oi.quantity,FALSE)) AS valid,
       STRING_AGG(a.order_item_id::text||':'||a.allocation_start::text||':'||a.quantity::text||':'||a.gross_merchandise_minor::text,',' ORDER BY a.order_item_id) AS revision
     FROM marketplace_refund_item_allocations a JOIN marketplace_order_items oi ON oi.id=a.order_item_id WHERE a.refund_id=r.id
   ) a ON TRUE
   WHERE r.order_id=o.id
 ) rf ON TRUE
 WHERE s.seller_business_id IS NOT NULL AND o.hub_marketplace_order_id IS NULL`;
function projection(r){
 const observed={suborderId:str(r.suborder_id),orderId:str(r.order_id),businessId:str(r.seller_business_id),currencyCode:r.currency_code,
  grossMinor:str(r.subtotal_cents),taxMinor:str(r.tax_cents),shippingMinor:str(r.shipping_cents),discountMinor:str(r.discount_cents),
  creditMinor:str(r.credit_paid_minor),bonusMinor:str(r.bonus_paid_minor),manualMinor:str(r.manual_paid_minor),recordedPlatformFeeMinor:str(r.platform_fee_cents),
  childStatus:r.child_status,fulfillmentState:r.fulfillment_state,orderStatus:r.order_status,ownerMatches:r.owner_matches===true,
  paymentCount:Number(r.payment_count),parentPaidMinor:str(r.paid_total),cardEvidence:r.card_evidence===true,
  parentTotalMinor:str(r.order_total),parentSubtotalMinor:str(r.order_subtotal),childrenTotalMinor:str(r.children_total),childrenSubtotalMinor:str(r.children_subtotal),
  childrenCount:Number(r.children_count),childrenZeroExtras:r.children_zero_extras===true,itemCount:Number(r.item_count),itemTotalMinor:str(r.item_total),
  allReceived:r.all_received===true,unmatchedItemCount:Number(r.unmatched_items),refundCount:Number(r.refund_count),returnCount:Number(r.return_count),disputeCount:Number(r.dispute_count)};
 const reasons=[];
 if(!observed.ownerMatches)reasons.push('seller_scope_changed');
 if(r.currency_code!=='USD'||r.ordinary_retail!==true)reasons.push('unsupported_currency_or_source');
 const gross=amount(r.subtotal_cents);
 const refund=observed.refundCount===0?0n:amount(r.child_refunded);
 const exactRefunds=observed.refundCount===0
   ? observed.returnCount===0&&amount(r.paid_refunded)===0n
   : settlementPlan.enabled()&&r.exact_refunds===true&&observed.returnCount===observed.refundCount&&refund!=null&&gross!=null&&refund<=gross&&amount(r.refund_total)===amount(r.paid_refunded);
 const completeChild=r.child_status==='completed'||(r.child_status==='refunded'&&exactRefunds&&gross===refund);
 if(!completeChild||r.fulfillment_state!=='received'||!['paid','processing','completed','refunded'].includes(r.order_status)||!observed.allReceived||observed.itemCount<1)reasons.push('receipt_unverified');
 if([r.tax_cents,r.shipping_cents,r.discount_cents,r.credit_paid_minor,r.bonus_paid_minor,r.manual_paid_minor,r.order_tax,r.order_shipping,r.order_discount,
  r.order_credit,r.order_bonus,r.platform_fee_cents].some(v=>!zero(v))||!observed.childrenZeroExtras)reasons.push('terms_not_supported');
 if(gross==null||gross<=0n||gross!==amount(r.total_cents)||gross!==amount(r.item_total)||observed.unmatchedItemCount!==0||
  observed.paymentCount!==1||!observed.cardEvidence||amount(r.order_total)!==amount(r.paid_total)||amount(r.order_total)!==amount(r.order_subtotal)||
  amount(r.order_total)!==amount(r.children_total)||amount(r.order_subtotal)!==amount(r.children_subtotal)||observed.childrenCount<1)reasons.push('funding_or_lines_unverified');
 if(!exactRefunds||observed.disputeCount)reasons.push('refund_return_or_dispute');
 // Preserve historic no-refund evidence hashes; new return evidence is
 // independently reviewed again and never silently reused after a refund.
 const refundRevision=observed.refundCount?[r.refund_revision,str(r.paid_refunded),str(refund),exactRefunds]:[];
 return {...observed,businessName:r.business_name||null,evidenceHash:hash([observed,r.payment_revision??null,r.line_revision??null,...refundRevision]),reviewable:reasons.length===0,blockers:reasons,
  exactRefundedMerchandiseMinor:exactRefunds?str(refund):null,lastReceivedAt:r.last_received_at??null,observedAt:r.observed_at??null,
  payoutEnabled:false,payableMinor:null,payoutState:'rail_not_available',policyState:'policy_revision_unverified'};
}
async function load(client,suborderId,{lock=false}={}){
 const id=positive(suborderId);
 if(lock){
  const {rows:[r]}=await client.query('SELECT order_id FROM marketplace_suborders WHERE id=$1',[id]);
  if(!r)throw fail('Suborder not found','retail_review_not_found',404);
  await client.query('SELECT id FROM marketplace_orders WHERE id=$1 FOR UPDATE',[r.order_id]);
  await client.query('SELECT id FROM marketplace_suborders WHERE id=$1 AND order_id=$2 FOR UPDATE',[id,r.order_id]);
  await client.query('SELECT b.id FROM businesses b JOIN marketplace_suborders s ON s.seller_business_id=b.id WHERE s.id=$1 FOR UPDATE OF b',[id]);
 }
 const {rows:[r]}=await client.query(evidenceSql+' AND s.id=$1',[id]);
 if(!r)throw fail('Suborder not found','retail_review_not_found',404);
 return projection(r);
}
const showReview=r=>({id:str(r.id),suborderId:str(r.suborder_id),evidenceHash:r.evidence_hash,currencyCode:r.currency_code,observedMerchandiseMinor:str(r.observed_merchandise_minor),state:r.state,createdAt:r.created_at,decidedAt:r.decided_at});
function assertExpected(body){
 if(!body||body.confirm!==true||typeof body.evidenceHash!=='string'||! /^[a-f0-9]{64}$/.test(body.evidenceHash)||Object.keys(body).some(k=>!['confirm','evidenceHash','decision'].includes(k)))throw fail('Confirm exact evidence','retail_review_invalid',400);
}
async function listReviews({db=pool,businessId=null,limit=50,offset=0}={}){
 const n=Math.min(100,Math.max(1,Math.floor(Number(limit))||50)),off=Math.max(0,Math.min(1000000,Math.floor(Number(offset))||0));
 const params=businessId==null?[n,off]:[positive(businessId),n,off];
 const {rows}=await db.query(evidenceSql+" AND o.status IN ('paid','processing','completed','refunded','cancelled')"+(businessId==null?'':' AND s.seller_business_id=$1')+` ORDER BY s.id DESC LIMIT $${params.length-1} OFFSET $${params.length}`,params);
 const entries=rows.map(projection);
 const {rows:reviews}=entries.length?await db.query('SELECT * FROM marketplace_retail_settlement_reviews WHERE suborder_id=ANY($1::bigint[]) ORDER BY id DESC',[entries.map(e=>e.suborderId)]):{rows:[]};
 const policy=await settlementPlan.policy(db);
 return {enabled:enabled(),payoutEnabled:false,payoutState:'rail_not_available',policyState:policy?'reviewed_planning_only':'policy_revision_unverified',
  entries:entries.map(e=>{
   const records=reviews.filter(r=>str(r.suborder_id)===e.suborderId).map(r=>({...showReview(r),current:r.evidence_hash===e.evidenceHash&&e.reviewable}));
   return {...e,reviews:records,settlementWorksheet:settlementPlan.worksheet(e,records,policy)};
  })};
}
const audit=(db,req,id,action,after)=>logAdminAction({client:db,adminId:req.user.id,action,targetType:'retail_settlement_review',targetBigint:id,description:'Retail settlement evidence only; no money movement',after,req,throwOnError:true,orderedClock:true});
async function propose(req,suborderId,body,db=pool){
 if(!enabled())throw unavailable();assertExpected(body);if(body.decision!==undefined)throw fail('Invalid review proposal','retail_review_invalid',400);
 return withTransaction(db,async client=>{
  const evidence=await load(client,suborderId,{lock:true});
  if(!evidence.reviewable||evidence.evidenceHash!==body.evidenceHash)throw fail('Evidence not current','retail_review_changed');
  const {rows:[r]}=await client.query(`INSERT INTO marketplace_retail_settlement_reviews(suborder_id,evidence_hash,currency_code,observed_merchandise_minor)
    VALUES($1,$2,'USD',$3) ON CONFLICT(suborder_id,evidence_hash) DO NOTHING RETURNING *`,[evidence.suborderId,evidence.evidenceHash,evidence.grossMinor]);
  if(!r)throw fail('Review already recorded','retail_review_changed');
  const result=showReview(r);await audit(client,req,r.id,'retail_settlement_review_proposed',result);return result;
 },'retail_evidence_review_propose');
}
async function decide(req,reviewId,body,db=pool){
 if(!enabled())throw unavailable();assertExpected(body);if(!['confirm_evidence','reject'].includes(body.decision))throw fail('Invalid review decision','retail_review_invalid',400);
 return withTransaction(db,async client=>{
  const {rows:[pre]}=await client.query('SELECT suborder_id FROM marketplace_retail_settlement_reviews WHERE id=$1',[positive(reviewId)]);
  if(!pre)throw fail('Review not found','retail_review_not_found',404);
  const evidence=await load(client,pre.suborder_id,{lock:true});
  const {rows:[r]}=await client.query('SELECT * FROM marketplace_retail_settlement_reviews WHERE id=$1 FOR UPDATE',[positive(reviewId)]);
  if(!r||r.state!=='pending_review'||r.evidence_hash!==body.evidenceHash||(body.decision==='confirm_evidence'&&(!evidence.reviewable||evidence.evidenceHash!==body.evidenceHash)))throw fail('Review is not current','retail_review_changed');
  const {rows:[maker]}=await client.query(`SELECT admin_id FROM admin_audit_log WHERE target_type='retail_settlement_review' AND target_bigint=$1 AND action='retail_settlement_review_proposed'`,[r.id]);
  if(!maker?.admin_id||String(maker.admin_id)===String(req.user.id))throw fail('Independent checker required','retail_review_independent_checker',403);
  const state=body.decision==='confirm_evidence'?'evidence_confirmed':'rejected';
  const {rows:[updated]}=await client.query('UPDATE marketplace_retail_settlement_reviews SET state=$2,decided_at=clock_timestamp() WHERE id=$1 AND state=\'pending_review\' RETURNING *',[r.id,state]);
  const result=showReview(updated);await audit(client,req,r.id,state==='evidence_confirmed'?'retail_settlement_evidence_confirmed':'retail_settlement_review_rejected',result);return result;
 },'retail_evidence_review_decide');
}
module.exports={enabled,evidenceSql,projection,load,listReviews,propose,decide};
