'use strict';
const {AppError}=require('../utils/apiError');
const {buildCartApprovalSnapshot,cartApprovalRevision}=require('./cartApprovalRevision');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const same=(a,b)=>a!=null&&b!=null&&String(a)===String(b);
const fail=(code='shared_cart_review_required',status=409)=>new AppError('Review the approved materials and payer before checkout',status,code);
const lockClause=lock=>lock?' FOR UPDATE':'';

async function loadApproved(db,shareId,actorId,lock=false){
  if(!UUID.test(String(shareId))||!UUID.test(String(actorId)))throw fail('shared_cart_not_found',404);
  const {rows:[share]}=await db.query(`SELECT id,cart_id,customer_id,shared_by FROM shared_carts
     WHERE id=$1 AND customer_id IS NOT NULL AND (expires_at IS NULL OR expires_at>NOW())${lockClause(lock)}`,[shareId]);
  if(!share||!same(actorId,share.customer_id)&&!same(actorId,share.shared_by)||same(share.customer_id,share.shared_by))throw fail('shared_cart_not_found',404);
  const {rows:[cart]}=await db.query(`SELECT id,helper_id,job_id,name,description,currency FROM shopping_carts WHERE id=$1${lockClause(lock)}`,[share.cart_id]);
  if(!cart||!same(cart.helper_id,share.shared_by)||String(cart.currency).trim().toUpperCase()!=='USD')throw fail();
  if(cart.job_id){
    const {rows:[job]}=await db.query(`SELECT client_id,assigned_helper_id FROM jobs WHERE id=$1${lock?' FOR SHARE':''}`,[cart.job_id]);
    if(!job||!same(job.client_id,share.customer_id)||!same(job.assigned_helper_id,share.shared_by))throw fail('shared_cart_scope_mismatch',403);
  }
  const {rows:items}=await db.query(`SELECT i.id,i.product_id,i.quantity,i.unit_price_cents,i.notes,p.name AS product_name,
      p.is_active,p.is_available,p.price_cents,p.currency AS product_currency,to_jsonb(i)->>'business_variant_id' AS business_variant_id
      FROM shopping_cart_items i JOIN marketplace_products p ON p.id=i.product_id WHERE i.cart_id=$1
      ORDER BY i.id${lock?' FOR SHARE OF i,p':''}`,[cart.id]);
  const snapshot=buildCartApprovalSnapshot(cart,items);
  if(!snapshot.items.length||snapshot.items.length!==items.length||items.some(i=>i.business_variant_id!=null||i.is_active!==true||i.is_available!==true||
    !Number.isSafeInteger(Number(i.quantity))||Number(i.quantity)<1||
    !Number.isSafeInteger(Number(i.unit_price_cents))||Number(i.unit_price_cents)<1||
    Number(i.unit_price_cents)!==Number(i.price_cents)||String(i.product_currency).trim().toUpperCase()!=='USD'))throw fail();
  const revision=cartApprovalRevision(snapshot,share.id,share.customer_id);
  const {rows:[approval]}=await db.query(`SELECT id FROM cart_approvals WHERE shared_cart_id=$1 AND cart_id=$2
    AND customer_id=$3 AND review_revision=$4 AND status='approved'${lock?' FOR SHARE':''}`,[share.id,cart.id,share.customer_id,revision]);
  return {share,cart,items,revision,approval};
}
function lines(rows){
  return rows.map(i=>[String(i.product_id??i.productId),Number(i.quantity),Number(i.unit_price_cents??i.unitPriceCents)])
    .sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
}
function assertLines(source,actual){
  if(!Array.isArray(actual)||JSON.stringify(lines(source))!==JSON.stringify(lines(actual)))throw fail();
}
async function createPayerCart(client,{shareId,actorId,reviewRevision}){
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`marketplace-cart-approval:${shareId}`]);
  const {share,cart,items,revision,approval}=await loadApproved(client,shareId,actorId,true);
  if(!approval||revision!==reviewRevision)throw fail();
  const {rows:[existing]}=await client.query('SELECT * FROM marketplace_shared_cart_checkouts WHERE approval_id=$1 FOR UPDATE',[approval.id]);
  if(existing){
    if(!same(existing.payer_id,actorId)||!existing.payer_cart_id)throw fail('shared_cart_other_payer');
    if(existing.order_id){
      const {rows:[order]}=await client.query('SELECT status FROM marketplace_orders WHERE id=$1',[existing.order_id]);
      if(order&&order.status!=='pending'&&order.status!=='cancelled')throw fail('shared_cart_already_purchased');
    }
    return {cartId:existing.payer_cart_id,reviewRevision:revision,replayed:true};
  }
  // No charge, PaymentIntent, wallet hold, referral inference or copies
  // of private notes. The clone belongs only to the actor choosing to pay.
  const {rows:[clone]}=await client.query(`INSERT INTO shopping_carts(helper_id,job_id,currency,status)
    VALUES($1,$2,'USD','draft') RETURNING id`,[actorId,cart.job_id]);
  for(const item of items){
    await client.query('INSERT INTO shopping_cart_items(cart_id,product_id,quantity,unit_price_cents) VALUES($1,$2,$3,$4)',
      [clone.id,item.product_id,item.quantity,item.unit_price_cents]);
  }
  await client.query(`INSERT INTO marketplace_shared_cart_checkouts(approval_id,shared_cart_id,source_cart_id,payer_cart_id,job_id,customer_id,helper_id,payer_id,review_revision)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[approval.id,share.id,cart.id,clone.id,cart.job_id,share.customer_id,share.shared_by,actorId,revision]);
  return {cartId:clone.id,reviewRevision:revision,replayed:false};
}
async function validateApprovedSharedCartCheckout(db,{cartId,payerId,items,lineItems,manual=false,lock=false,existingOrderId=null}){
  let {rows:[handoff]}=await db.query('SELECT * FROM marketplace_shared_cart_checkouts WHERE payer_cart_id=$1',[cartId]);
  if(!handoff){
    const {rows:[source]}=await db.query('SELECT id FROM shared_carts WHERE cart_id=$1 AND customer_id IS NOT NULL LIMIT 1',[cartId]);
    if(source)throw fail('shared_cart_explicit_payer_required');
    return null;
  }
  if(manual)throw fail('shared_cart_manual_checkout_unavailable');
  if(!same(handoff.payer_id,payerId)||!handoff.shared_cart_id||!handoff.approval_id)throw fail('shared_cart_scope_mismatch',403);
  if(lock)await db.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`marketplace-cart-approval:${handoff.shared_cart_id}`]);
  const approved=await loadApproved(db,handoff.shared_cart_id,payerId,lock);
  if(lock){const locked=await db.query('SELECT * FROM marketplace_shared_cart_checkouts WHERE id=$1 FOR UPDATE',[handoff.id]);handoff=locked.rows[0];if(!handoff||!same(handoff.payer_cart_id,cartId)||!same(handoff.payer_id,payerId))throw fail();}
  if(!approved.approval||!same(approved.approval.id,handoff.approval_id)||!same(approved.cart.id,handoff.source_cart_id)||
      approved.revision!==handoff.review_revision||!same(approved.share.customer_id,handoff.customer_id)||!same(approved.share.shared_by,handoff.helper_id))throw fail();
  const {rows:[clone]}=await db.query(`SELECT id,helper_id,currency,job_id FROM shopping_carts WHERE id=$1${lock?' FOR UPDATE':''}`,[cartId]);
  if(!clone||!same(clone.helper_id,payerId)||String(clone.currency).trim().toUpperCase()!=='USD'||
     String(clone.job_id||'')!==String(handoff.job_id||''))throw fail();
  const {rows:cloneItems}=await db.query(`SELECT product_id,quantity,unit_price_cents,to_jsonb(shopping_cart_items)->>'business_variant_id' AS business_variant_id FROM shopping_cart_items WHERE cart_id=$1${lock?' FOR SHARE':''}`,[cartId]);
  if(cloneItems.some(item=>item.business_variant_id!=null)||items?.some(item=>item.business_variant_id!=null)||lineItems?.some(item=>item.business_variant_id!=null))throw fail('shared_cart_variant_review_required');
  assertLines(approved.items,cloneItems);
  if(items)assertLines(approved.items,items);
  if(lineItems)assertLines(approved.items,lineItems);
  if(existingOrderId!=null&&!same(handoff.order_id,existingOrderId))throw fail('shared_cart_already_purchased');
  if(handoff.order_id){
    const {rows:[previous]}=await db.query('SELECT status FROM marketplace_orders WHERE id=$1',[handoff.order_id]);
    if(!previous||!['pending','cancelled'].includes(previous.status))throw fail('shared_cart_already_purchased');
  }
  if(lock)await db.query("SELECT set_config('oxsteed.approved_cart_checkout',$1,true)",[String(handoff.id)]);
  return handoff;
}
async function bindApprovedSharedCartOrder(client,{handoff,orderId,payerId,cartId}){
  if(!handoff)return;
  const {rows:[bound]}=await client.query(`UPDATE marketplace_shared_cart_checkouts h SET order_id=$2 WHERE h.id=$1
    AND h.payer_id=$3 AND h.payer_cart_id=$4 AND EXISTS(SELECT 1 FROM marketplace_orders o WHERE o.id=$2 AND o.customer_id=$3 AND o.cart_id=$4)
    AND (h.order_id IS NULL OR EXISTS(SELECT 1 FROM marketplace_orders o WHERE o.id=h.order_id AND o.status='cancelled'
      AND NOT EXISTS(SELECT 1 FROM marketplace_transactions t WHERE t.order_id=o.id AND t.status<>'canceled'))) RETURNING id`,
    [handoff.id,orderId,payerId,cartId]);
  if(!bound)throw fail('shared_cart_already_purchased');
}
async function statusForShare(db,{shareId,actorId}){
  const current=await loadApproved(db,shareId,actorId,false);
  if(!current.approval)return {approved:false,reviewRevision:current.revision};
  const {rows:[handoff]}=await db.query(`SELECT h.payer_id,h.payer_cart_id,h.order_id,h.customer_id,h.helper_id,o.status,
     o.shipped_at,o.delivered_at,(SELECT COALESCE(SUM(i.quantity),0)::int FROM marketplace_order_items i WHERE i.order_id=o.id) AS ordered,
     (SELECT COALESCE(SUM(i.fulfilled_quantity),0)::int FROM marketplace_order_items i WHERE i.order_id=o.id) AS fulfilled,
     EXISTS(SELECT 1 FROM affiliate_supplier_order_delays d WHERE d.order_id=o.id AND d.status='open') AS delayed
      FROM marketplace_shared_cart_checkouts h LEFT JOIN marketplace_orders o ON o.id=h.order_id WHERE h.approval_id=$1`,[current.approval.id]);
  return {approved:true,reviewRevision:current.revision,payerRole:handoff?(same(handoff.payer_id,handoff.customer_id)?'customer':'helper'):null,
    checkoutCartId:handoff&&same(handoff.payer_id,actorId)&&(!handoff.status||handoff.status==='pending'||handoff.status==='cancelled')?handoff.payer_cart_id:null,
    orderId:handoff&&same(handoff.payer_id,actorId)?handoff.order_id:null,status:handoff?.status||null,
    shippedAt:handoff?.shipped_at||null,deliveredAt:handoff?.delivered_at||null,expectedArrival:null,
    ordered:Number(handoff?.ordered||0),fulfilled:Number(handoff?.fulfilled||0),delayed:handoff?.delayed===true};
}
async function listJobMaterials(db,{jobId,actorId}){
  if(!UUID.test(String(jobId))||!UUID.test(String(actorId)))throw fail('shared_cart_not_found',404);
  const {rows:[job]}=await db.query('SELECT client_id,assigned_helper_id FROM jobs WHERE id=$1',[jobId]);
  if(!job||(!same(job.client_id,actorId)&&!same(job.assigned_helper_id,actorId)))throw fail('shared_cart_not_found',404);
  const {rows}=await db.query(`SELECT h.id,h.shared_cart_id,h.payer_id,h.customer_id,h.order_id,o.status,o.shipped_at,o.delivered_at,
     COALESCE((SELECT SUM(i.quantity)::int FROM marketplace_order_items i WHERE i.order_id=o.id),0) AS ordered,
     COALESCE((SELECT SUM(i.fulfilled_quantity)::int FROM marketplace_order_items i WHERE i.order_id=o.id),0) AS fulfilled,
     EXISTS(SELECT 1 FROM affiliate_supplier_order_delays d WHERE d.order_id=o.id AND d.status='open') AS delayed
    FROM marketplace_shared_cart_checkouts h LEFT JOIN marketplace_orders o ON o.id=h.order_id
    WHERE h.job_id=$1 AND h.customer_id=$2 AND h.helper_id=$3 ORDER BY h.created_at DESC LIMIT 50`,
    [jobId,job.client_id,job.assigned_helper_id]);
  return rows.map(row=>({id:row.id,sharedCartId:row.shared_cart_id,payerRole:same(row.payer_id,row.customer_id)?'customer':'helper',
    orderId:same(row.payer_id,actorId)?row.order_id:null,status:row.status||null,shippedAt:row.shipped_at||null,deliveredAt:row.delivered_at||null,
    expectedArrival:null,ordered:Number(row.ordered),fulfilled:Number(row.fulfilled),delayed:row.delayed===true}));
}
module.exports={createPayerCart,validateApprovedSharedCartCheckout,bindApprovedSharedCartOrder,statusForShare,listJobMaterials};
