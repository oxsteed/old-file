'use strict';
// All methods require the caller's real PostgreSQL transaction. Never
// accept amounts or counterparties from the HTTP request for money movement.
const credit=require('./oxsteedCreditService');
const {spendWithCreditInTransaction}=require('./creditSpendAdapter');
const {AppError}=require('../middleware/errorHandler');
const {resolveAccess}=require('./access/featureRegistry');
const {assertHubOperationsEnabled}=require('./hubOperationsGate');
const {batchMaterialCost,linkedMaterialInventory}=require('./hubMaterialProcurementService');

function check(ok,reason='conflict',status=409){if(!ok)throw new AppError('Hub financial operation unavailable',status,'hub_finance_'+reason);}
function minor(value,zero=false){const n=Number(value);check(Number.isSafeInteger(n)&&n>=(zero?0:1)&&String(n)===String(value),'amount',400);return n;}
async function one(db,sql,args){const {rows}=await db.query(sql,args);check(rows.length===1,'scope',404);return rows[0];}
async function walletAllowed(actor){check((await resolveAccess('creditWallet',{id:actor})).allowed,'credit_access',403);}
async function order(db,{orderId,custodyId}) {
  return one(db, 'SELECT * FROM hub_marketplace_orders WHERE id=$1 AND custody_id=$2 FOR UPDATE',[orderId,custodyId]);
}
async function latest(db,id){
  const {rows}=await db.query('SELECT * FROM hub_financial_orders WHERE order_id=$1 ORDER BY attempt DESC LIMIT 1 FOR UPDATE',[id]);return rows[0]||null;
}
function match(f,o){
  check(f&&f.order_id===o.id&&f.custody_id===o.custody_id&&f.buyer_user_id===o.buyer_user_id&&
    String(f.seller_business_id)===String(o.seller_business_id)&&String(f.amount_minor)===String(o.total_minor)&&
    f.currency_code==='HTG'&&Number(f.fee_bps)===Number(o.fee_bps),'terms');
}
async function canonicalHold(db,f){
  const h=await one(db,`SELECT h.*,clock_timestamp()<h.expires_at AS live FROM oxsteed_credit_holds h
    JOIN credit_participants p ON p.partner_id=h.partner_id AND p.participant_type='product_seller'
      AND p.business_id=$2 AND p.id::text=h.metadata->>'participantId'
    WHERE h.id=$1 FOR UPDATE OF h`,[f.hold_id,f.seller_business_id]);
  check(h.customer_id===f.buyer_user_id&&h.currency_code==='HTG'&&String(h.amount_cents)===String(f.amount_minor)&&
    h.reference_type==='hub_marketplace_order'&&h.reference_id===f.order_id,'journal');
  return h;
}
async function holdOrder(db,args,renew=false){
  assertHubOperationsEnabled();
  const o=await order(db,args);
  check(o.buyer_user_id===args.buyerUserId,'scope',403);
  const seller=await one(db,'SELECT user_id FROM businesses WHERE id=$1 AND is_active AND deleted_at IS NULL FOR SHARE',[o.seller_business_id]);
  check(seller.user_id!==o.buyer_user_id,'scope',403);
  check(Number(o.shipping_minor)===0&&BigInt(o.total_minor)===BigInt(o.unit_minor)*BigInt(o.quantity)+BigInt(o.tax_minor),'terms');
  const amount=minor(o.total_minor),feeBps=Number(o.fee_bps);
  // No reviewed nonzero Hub fee or canonical fee reversal exists yet.
  check(feeBps===0,'fee_policy_pending');
  let prior=await latest(db,o.id);
  if(prior){
    match(prior,o);
    const h=await canonicalHold(db,prior);
    if(prior.state==='held'&&h.status==='active'&&h.live){
      return {holdId:prior.hold_id,expiresAt:h.expires_at,state:'held',replayed:true};
    }
    if(renew&&prior.state==='held'&&h.status==='active'&&!h.live){
      await credit.releaseCreditHoldSystemInTransaction(db,{holdId:h.id,reason:'Expired Hub authorization replaced on explicit buyer request'});
      h.status='released';
    }
    check(renew&&['allocated','funds_held','picking','picked','packed','staged','shipped','at_station'].includes(o.state)
      &&prior.state==='held'&&['released','expired'].includes(h.status),'renewal');
    await db.query('UPDATE hub_financial_orders SET state=$2,updated_at=now() WHERE hold_id=$1',[prior.hold_id,h.status]);
  }else check(!renew&&o.state==='allocated','stage');
  await walletAllowed(o.buyer_user_id);
  const expiresAt=new Date(args.expiresAt);
  check(Number.isFinite(expiresAt.getTime())&&expiresAt.getTime()>Date.now()&&expiresAt.getTime()<=Date.now()+24*3600000,'expiry',400);
  const attempt=(prior?.attempt||0)+1;
  const result=await spendWithCreditInTransaction(db,{
    participantRef:{type:'product_seller',subjectId:String(o.seller_business_id)},customerId:o.buyer_user_id,actorUserId:o.buyer_user_id,
    amountCents:amount,currency:'HTG',surface:'products',mode:'hold',orderType:'products',country:'HT',
    referenceType:'hub_marketplace_order',referenceId:o.id,idempotencyKey:'hub-order:'+o.id+':'+attempt,
    expiresAt,metadata:{hubCustodyId:o.custody_id,hubSellerBusinessId:String(o.seller_business_id),hubAttempt:attempt}
  });
  const h=result.hold?.hold;
  check(h?.id&&h.status==='active'&&h.customerId===o.buyer_user_id&&h.amountCents===amount&&h.currencyCode==='HTG'&&
    h.referenceType==='hub_marketplace_order'&&h.referenceId===o.id,'journal');
  const fee=(BigInt(amount)*BigInt(feeBps)/10000n).toString();
  await db.query(`INSERT INTO hub_financial_orders(order_id,attempt,custody_id,buyer_user_id,seller_business_id,amount_minor,
    fee_bps,hold_id,fee_minor) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [o.id,attempt,o.custody_id,o.buyer_user_id,o.seller_business_id,amount,feeBps,h.id,fee]);
  return {holdId:h.id,expiresAt:h.expiresAt,state:'held',replayed:false};
}
async function collectOrder(db,args){
  // A previously accepted shipment may finish after a feature pause;
  // canonical rail freeze still stops a fresh capture. New holds are gated.
  const o=await order(db,args);const f=await latest(db,o.id);match(f,o);
  check(o.shipment_id&&String(o.shipment_id)===String(args.shipmentId),'shipment');
  if(f.state==='captured'&&o.state==='collected')return {purchaseId:f.purchase_id,replayed:true};
  check(o.state==='at_station'&&f.state==='held','stage');
  const h=await canonicalHold(db,f);check(h.status==='active'&&h.live,'expired_hold');
  await credit.assertCreditRailEnabled(db);
  const result=await credit.captureCreditHoldInTransaction(db,{
    holdId:h.id,amountCents:minor(f.amount_minor),currencyCode:'HTG',idempotencyKey:'hub-collect:'+o.id,
    actorType:'system',actorUserId:null,orderType:'products',country:'HT',referenceType:'hub_marketplace_order',referenceId:o.id,
    metadata:{hubShipmentId:String(args.shipmentId)},description:'Hub verified Station collection'
  });
  const p=result.transaction;
  check(p?.id&&p.status==='posted'&&p.transactionType==='purchase'&&p.currencyCode==='HTG'&&
    p.amountCents===minor(f.amount_minor)&&p.referenceType==='hub_marketplace_order'&&p.referenceId===o.id&&String(p.partnerId)===String(h.partner_id),'journal');
  await db.query(`UPDATE hub_financial_orders SET state='captured',purchase_id=$2,
    fee_state=CASE WHEN fee_minor>0 THEN 'accrued' ELSE 'not_due' END,updated_at=now() WHERE hold_id=$1`,[h.id,p.id]);
  return {purchaseId:p.id,replayed:false};
}
async function purchase(db,id,referenceType,referenceId,amount){
  return one(db,`SELECT t.* FROM oxsteed_credit_transactions t WHERE t.id=$1 AND t.transaction_type='purchase'
    AND t.status='posted' AND t.reference_type=$2 AND t.reference_id=$3 AND t.currency_code='HTG'
    AND t.amount_cents=$4 FOR UPDATE`,[id,referenceType,String(referenceId),amount]);
}
async function refundRemaining(db,p,key){
  // Respect external/partial canonical refunds; never issue duplicate money.
  const {rows}=await db.query(`SELECT id,amount_cents FROM oxsteed_credit_transactions WHERE transaction_type='refund'
    AND status='posted' AND reference_type='oxsteed_credit_purchase' AND reference_id=$1
    AND currency_code=$2 AND debit_account_id=$3 AND credit_account_id=$4 AND partner_id IS NOT DISTINCT FROM $5 ORDER BY created_at,id`,
    [String(p.id),p.currency_code,p.credit_account_id,p.debit_account_id,p.partner_id]);
  const remaining=BigInt(p.amount_cents)-rows.reduce((n,r)=>n+BigInt(r.amount_cents),0n);
  check(remaining>=0n,'reconcile');
  if(remaining===0n)return rows.at(-1)?.id||null;
  const result=await credit.refundCreditInTransaction(db,{purchaseTransactionId:p.id,amountCents:minor(remaining.toString()),
    actorType:'system',actorUserId:null,idempotencyKey:key,reason:'Hub authorized cancellation or physical return'});
  check(result.transaction?.id&&result.transaction.status==='posted'&&result.transaction.currencyCode==='HTG','journal');
  return result.transaction.id;
}
async function cancelOrder(db,args) {
  const o=await order(db,args);const f=await latest(db,o.id);if(!f)return {state:'unfunded'};
  match(f,o);
  if(['released','expired','refunded'].includes(f.state))return {state:f.state,refundId:f.refund_id,replayed:true};
  const h=await canonicalHold(db,f);
  if(f.state==='held'){
    check(['cancelled','return_received'].includes(o.state),'stage');
    if(h.status==='active')await credit.releaseCreditHoldSystemInTransaction(db,{holdId:h.id,reason:'Hub cancelled before collection'});
    else check(['released','expired'].includes(h.status),'journal');
    const state=h.status==='expired'?'expired':'released';
    await db.query('UPDATE hub_financial_orders SET state=$2,updated_at=now() WHERE hold_id=$1',[h.id,state]);return {state};
  }
  check(o.state==='return_received'&&f.state==='captured'&&f.fee_state!=='posted'&&h.status==='captured'&&h.captured_transaction_id===f.purchase_id,'stage');
  const p=await purchase(db,f.purchase_id,'hub_marketplace_order',o.id,f.amount_minor);
  const refundId=await refundRemaining(db,p,'hub-refund:'+o.id);
  await db.query(`UPDATE hub_financial_orders SET state='refunded',refund_id=$2,fee_state=CASE WHEN fee_minor>0 THEN 'reversed' ELSE 'not_due' END,
    updated_at=now() WHERE hold_id=$1`,[h.id,refundId]);
  return {state:'refunded',refundId};
}
async function rental(db,id){
  return one(db,`SELECT r.*,t.operator_business_id,b.user_id AS merchant_owner,hs.enabled AND hs.approved_at IS NOT NULL AS hub_ready
    FROM wms_capacity_reservations r JOIN wms_custodies c ON c.id=r.custody_id AND c.active
    JOIN wms_tenants t ON t.id=c.tenant_id AND t.active
    JOIN hub_ops_sites hs ON hs.custody_id=c.id
    JOIN wms_clients m ON m.id=c.client_id AND m.active AND m.owner_kind='merchant'
    JOIN businesses b ON b.id=m.business_id AND b.is_active AND b.deleted_at IS NULL
    JOIN businesses op ON op.id=t.operator_business_id AND op.is_active AND op.deleted_at IS NULL
    JOIN warehouses w ON w.id=c.warehouse_id AND w.is_active AND w.country='HT'
    WHERE r.id=$1 FOR UPDATE OF r`,[id]);
}
async function fundRental(db,{reservationId,actorUserId,acceptedMinor,currency}){
  assertHubOperationsEnabled();
  const candidate=await one(db,'SELECT custody_id FROM wms_capacity_reservations WHERE id=$1',[reservationId]);
  check((await one(db,"SELECT hub_ops_lock_site($1,$2,'merchant') AS ok",[candidate.custody_id,actorUserId])).ok,'scope',403);
  const r=await rental(db,reservationId);check(r.actor_id===actorUserId&&r.merchant_owner===actorUserId&&r.currency==='HTG','scope',403);
  const {rows:[existing]}=await db.query('SELECT * FROM hub_rental_funding WHERE reservation_id=$1 FOR UPDATE',[reservationId]);
  const amount=minor(r.price_minor,true);
  check(currency==='HTG'&&typeof acceptedMinor==='string'&&acceptedMinor===String(amount),'terms',400);
  if(existing){check(['held','confirmed','occupied','released'].includes(r.status),'expired');check(existing.payer_user_id===actorUserId&&String(existing.amount_minor)===String(amount)&&existing.state==='paid','terms');return {state:'paid',purchaseId:existing.purchase_transaction_id,replayed:true};}
  check(r.hub_ready&&r.status==='held'&&new Date(r.expires_at)>new Date(),'expired');
  let p=null;
  if(amount){
    await walletAllowed(actorUserId);
    const result=await spendWithCreditInTransaction(db,{participantRef:{type:'rental_seller',subjectId:String(r.operator_business_id)},
      customerId:actorUserId,actorUserId,amountCents:amount,currency:'HTG',surface:'rentals',mode:'debit',orderType:'rentals',
      country:'HT',referenceType:'hub_rental',referenceId:r.id,idempotencyKey:'hub-rental:'+r.id});
    p=result.purchase?.transaction;
    check(p?.id&&p.status==='posted'&&p.transactionType==='purchase'&&p.currencyCode==='HTG'&&
      p.amountCents===amount&&p.referenceType==='hub_rental'&&p.referenceId===r.id,'journal');
  }
  await db.query(`INSERT INTO hub_rental_funding(reservation_id,custody_id,payer_user_id,operator_business_id,amount_minor,purchase_transaction_id,state)
    VALUES($1,$2,$3,$4,$5,$6,'paid')`,[r.id,r.custody_id,actorUserId,r.operator_business_id,amount,p?.id||null]);
  return {state:'paid',purchaseId:p?.id||null,replayed:false};
}
async function cancelRental(db,{reservationId}){
  const r=await one(db,'SELECT * FROM wms_capacity_reservations WHERE id=$1 FOR UPDATE',[reservationId]);check(['cancelled','expired'].includes(r.status),'stage');
  const {rows:[f]}=await db.query('SELECT * FROM hub_rental_funding WHERE reservation_id=$1 FOR UPDATE',[reservationId]);
  if(!f)return {state:'unfunded'};
  check(f.custody_id===r.custody_id&&f.payer_user_id===r.actor_id&&String(f.amount_minor)===String(r.price_minor)&&f.currency_code==='HTG','terms');
  if(f.state==='refunded')return {state:'refunded',refundId:f.refund_transaction_id,replayed:true};
  let refundId=null;
  if(f.purchase_transaction_id)refundId=await refundRemaining(db,await purchase(db,f.purchase_transaction_id,'hub_rental',r.id,f.amount_minor),'hub-rental-refund:'+r.id);
  await db.query("UPDATE hub_rental_funding SET state='refunded',refund_transaction_id=$2,updated_at=now() WHERE reservation_id=$1",[r.id,refundId]);
  return {state:'refunded',refundId};
}

// Merchant-only statement. Monetary totals originate in posted journal
// transactions, not UI state. Unknown costs / tax allocations remain null.
function allocateVerifiedCost({materialMinor,laborMinor,producedUnits,collectedUnits,onHandUnits,inTransitUnits,released,hasReturn}){
  if(materialMinor==null||laborMinor==null||!released||hasReturn)return null;
  const material=BigInt(materialMinor),labor=BigInt(laborMinor),produced=BigInt(producedUnits),sold=BigInt(collectedUnits),
    onHand=BigInt(onHandUnits),transit=BigInt(inTransitUnits);
  if(material<0n||labor<0n||produced<=0n||sold<0n||onHand<0n||transit<0n||sold+onHand+transit!==produced)return null;
  const total=material+labor,recognized=total*sold/produced;
  return {total,recognized,remaining:total-recognized};
}
// Disposal is a loss, not a sale or proof of additional inventory. Only an
// exact independently executed full-lot disposition can close a failed batch.
function allocateVerifiedDispositionLoss({materialMinor,laborMinor,producedUnits,disposedUnits,collectedUnits,onHandUnits,inTransitUnits,released,hasReturn,dispositionVerified}){
  if(materialMinor==null||laborMinor==null||disposedUnits==null||released||hasReturn||!dispositionVerified)return null;
  const material=BigInt(materialMinor),labor=BigInt(laborMinor),produced=BigInt(producedUnits),disposed=BigInt(disposedUnits);
  if(material<0n||labor<0n||produced<=0n||disposed!==produced||BigInt(collectedUnits)!==0n||BigInt(onHandUnits)!==0n||BigInt(inTransitUnits)!==0n)return null;
  return {total:material+labor,recognized:0n,remaining:0n,loss:material+labor};
}
// Exact strings are the API boundary. Never coerce unknown proof to zero or
// count a reserved customer liability as a charge against business margin.
function verifiedSafeguardExpenses({meter,deposit}){
  const parse=v=>typeof v==='string'&&/^\d+$/.test(v)?BigInt(v):null;
  const meterPaid=parse(meter?.netMinor),meterUnpaid=parse(meter?.unpaidMinor),meterUnbilled=parse(meter?.unbilledMinor);
  const depositReserved=parse(deposit?.reservedMinor),depositDeducted=parse(deposit?.deductedMinor);
  const meterUnknown=meterPaid===null||meterUnpaid===null||meterUnbilled===null||meterUnbilled!==0n||meter?.reconciliationRequiredCount!==0;
  const depositUnknown=depositReserved===null||depositDeducted===null||deposit?.reconciliationRequired!==false;
  return {meterPaid,meterUnpaid,meterUnbilled,depositReserved,depositDeducted,meterUnknown,depositUnknown,
    expense:meterUnknown||depositUnknown?null:meterPaid+meterUnpaid+depositDeducted};
}
// Rework does not manufacture new value. Validate a one-to-one, fully
// conserved executed lineage, and carry the original cost only to its
// current successor. Missing cost evidence or a fork/cycle blocks margin.
function verifiedReworkLineage(batches,edges,directMaterials){
  const batch=new Map(batches.map(b=>[b.plan_id,b])),incoming=new Map(),outgoing=new Map(),resolved=new Map(),visiting=new Set();
  const count=v=>typeof v==='string'&&/^\d+$/.test(v)?BigInt(v):null;
  let valid=batch.size===batches.length;
  for(const e of edges){
    const from=batch.get(e.source_plan_id),to=batch.get(e.successor_plan_id),q=count(e.quantity);
    if(!from||!to||from===to||incoming.has(e.successor_plan_id)||outgoing.has(e.source_plan_id)||e.verified!==true||q===null||q<=0n||
       count(from.produced_units)!==q||count(to.produced_units)!==q||count(from.sold_units)!==0n||count(from.in_transit_units)!==0n||count(from.on_hand_units)!==0n||from.has_return||from.inventory_state==='released'||from.inventory_state==='disposed')valid=false;
    incoming.set(e.successor_plan_id,e.source_plan_id);outgoing.set(e.source_plan_id,e.successor_plan_id);
  }
  function walk(id){
    if(resolved.has(id))return resolved.get(id);
    if(visiting.has(id)||!batch.has(id)){valid=false;return {material:null,labor:null};}
    visiting.add(id);const b=batch.get(id),prior=incoming.get(id),ownLabor=count(b.labor_minor);
    let material,labor;
    if(prior){const origin=walk(prior);material=origin.material;labor=origin.labor===null||ownLabor===null?null:origin.labor+ownLabor;}
    else{material=count(directMaterials.get(id));labor=ownLabor;}
    const cost={material,labor};visiting.delete(id);resolved.set(id,cost);return cost;
  }
  for(const id of batch.keys())walk(id);
  return {valid,incoming,outgoing,resolved};
}
async function statement(db,{custodyId,actorUserId}){
  // Statement queries must see one committed snapshot while sales, refunds
  // and warehouse receipts continue elsewhere. Invoke as first txn operation.
  await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
  const scope=await one(db,`SELECT b.id AS business_id FROM wms_custodies c
    JOIN hub_ops_sites hs ON hs.custody_id=c.id AND hs.enabled
    JOIN wms_clients l ON l.id=c.client_id AND l.active AND l.owner_kind='merchant'
    JOIN businesses b ON b.id=l.business_id AND b.is_active AND b.deleted_at IS NULL
    JOIN users u ON u.id=b.user_id AND u.id=$2 AND u.is_active AND u.deleted_at IS NULL
      AND upper(trim(u.country))='HT' AND NOT coalesce(u.is_banned,false)
      AND NOT coalesce(u.is_restricted,false) AND NOT coalesce(u.is_suspended,false)
    WHERE c.id=$1 AND c.active FOR SHARE OF c,hs,l,b,u`,[custodyId,actorUserId]);
  check((await one(db,"SELECT hub_ops_lock_site($1,$2,'merchant') AS ok",[custodyId,actorUserId])).ok,'scope',403);
  const {rows:sales}=await db.query(`SELECT o.id,o.state,o.quantity,o.shipment_id,o.return_shipment_id,o.unit_minor::text,o.tax_minor::text,o.total_minor::text,
    f.attempt,f.state financial_state,f.hold_id,f.purchase_id,f.refund_id,f.fee_minor::text,f.fee_state,
    h.status hold_status,h.expires_at,(h.status='active' AND h.expires_at>clock_timestamp()) hold_live,
    p.id IS NOT NULL purchase_verified,p.amount_cents::text gross_minor,
    coalesce(r.refunded,0)::text refunded_minor,o.created_at
    FROM hub_marketplace_orders o
    LEFT JOIN LATERAL(SELECT * FROM hub_financial_orders f WHERE f.order_id=o.id ORDER BY attempt DESC LIMIT 1) f ON true
    LEFT JOIN oxsteed_credit_holds h ON h.id=f.hold_id AND h.customer_id=o.buyer_user_id AND h.currency_code='HTG'
      AND h.amount_cents=o.total_minor AND h.reference_type='hub_marketplace_order' AND h.reference_id=o.id::text
    LEFT JOIN oxsteed_credit_transactions p ON p.id=f.purchase_id AND p.id=h.captured_transaction_id AND h.status='captured'
      AND p.transaction_type='purchase' AND p.status='posted' AND p.currency_code='HTG'
      AND p.amount_cents=o.total_minor AND p.reference_type='hub_marketplace_order' AND p.reference_id=o.id::text
    LEFT JOIN LATERAL(SELECT sum(amount_cents) AS refunded FROM oxsteed_credit_transactions r
      WHERE r.transaction_type='refund' AND r.status='posted' AND r.currency_code='HTG'
      AND r.reference_type='oxsteed_credit_purchase' AND r.reference_id=p.id::text
      AND r.credit_account_id=p.debit_account_id AND r.debit_account_id=p.credit_account_id
      AND r.partner_id IS NOT DISTINCT FROM p.partner_id) r ON true
    WHERE o.custody_id=$1 AND o.seller_business_id=$2 ORDER BY o.created_at,o.id`,[custodyId,scope.business_id]);
  const {rows:rentals}=await db.query(`SELECT f.reservation_id,r.resource_kind,r.status,r.price_minor::text,f.state,
      f.purchase_transaction_id,f.refund_transaction_id,
      (f.amount_minor=0 OR t.id IS NOT NULL) verified,coalesce(t.amount_cents,0)::text gross_minor,
      coalesce(ref.refunded,0)::text refunded_minor
    FROM hub_rental_funding f JOIN wms_capacity_reservations r ON r.id=f.reservation_id AND r.custody_id=f.custody_id
    LEFT JOIN oxsteed_credit_transactions t ON t.id=f.purchase_transaction_id AND t.transaction_type='purchase'
      AND t.status='posted' AND t.currency_code='HTG' AND t.reference_type='hub_rental' AND t.reference_id=r.id::text AND t.amount_cents=f.amount_minor
    LEFT JOIN LATERAL(SELECT sum(amount_cents) AS refunded FROM oxsteed_credit_transactions x
      WHERE x.status='posted' AND x.transaction_type='refund' AND x.currency_code='HTG' AND x.reference_type='oxsteed_credit_purchase'
        AND x.reference_id=t.id::text AND x.debit_account_id=t.credit_account_id AND x.credit_account_id=t.debit_account_id) ref ON true
    WHERE f.custody_id=$1 AND f.payer_user_id=$2 ORDER BY f.created_at,f.reservation_id`,[custodyId,actorUserId]);
  const {rows:batches}=await db.query(`SELECT p.id AS plan_id,p.output_units::text planned_units,
      CASE WHEN a.plan_id IS NOT NULL THEN p.output_units::text ELSE '0' END AS produced_units,
      EXISTS(SELECT FROM wms_assembly_issues ii WHERE ii.plan_id=p.id) AS issued,
      CASE WHEN a.plan_id IS NULL THEN 'not_produced' WHEN q.plan_id IS NOT NULL THEN 'released' WHEN disposal.verified THEN 'disposed' ELSE 'unreleased' END AS inventory_state,
      disposal.quantity::text disposed_units,coalesce(disposal.verified,false) disposition_verified,
      b.job_id,
      CASE WHEN b.job_id IS NULL THEN CASE WHEN EXISTS(SELECT 1 FROM hub_quality_rework_executions x WHERE x.successor_plan_id=p.id AND x.custody_id=p.custody_id) THEN NULL ELSE '0' END WHEN j.count=1 THEN j.cost::text ELSE NULL END AS labor_minor,
      (SELECT count(*)::int FROM wms_assembly_plan_inputs i WHERE i.plan_id=p.id) AS material_lines,
      (SELECT coalesce(sum(o.quantity),0)::text FROM hub_marketplace_orders o JOIN hub_marketplace_listings l ON l.offer_id=o.offer_id
         WHERE l.plan_id=p.id AND o.state='collected') sold_units,
      (SELECT coalesce(sum(o.quantity),0)::text FROM hub_marketplace_orders o JOIN hub_marketplace_listings l ON l.offer_id=o.offer_id
         WHERE l.plan_id=p.id AND o.state IN ('shipped','at_station')) in_transit_units,
      EXISTS(SELECT FROM hub_marketplace_orders o JOIN hub_marketplace_listings l ON l.offer_id=o.offer_id
         WHERE l.plan_id=p.id AND o.state IN ('return_requested','return_received','refunded')) has_return,
      (SELECT coalesce(sum(v.on_hand),0)::text FROM wms_line_balances v JOIN wms_receipt_lines l ON l.id=v.line_id WHERE l.assembly_plan_id=p.id) on_hand_units,
      (SELECT coalesce(sum(v.available),0)::text FROM wms_line_balances v
         JOIN wms_receipt_lines l ON l.id=v.line_id WHERE l.assembly_plan_id=p.id) available_units
    FROM hub_ops_batch_jobs b JOIN wms_assembly_plans p ON p.id=b.plan_id AND p.actor_id=$2
    LEFT JOIN wms_assembly_outputs a ON a.plan_id=p.id LEFT JOIN wms_assembly_quality_releases q ON q.plan_id=p.id
    LEFT JOIN LATERAL(SELECT e.quantity,
        (d.decision='approve' AND r.disposition='disposal_requested' AND d.actor_id<>r.actor_id
          AND e.actor_id<>d.actor_id AND e.actor_id<>r.actor_id AND e.quantity=d.quantity
          AND seal.passed=false AND m.kind='assembly_qa_dispose'
          AND e.quantity=(SELECT coalesce(sum(l.units),0) FROM hub_quality_disposition_lines l WHERE l.request_id=e.request_id AND l.operation_id=e.operation_id)
          AND NOT EXISTS(SELECT 1 FROM hub_quality_disposition_lines l JOIN wms_receipt_lines line ON line.id=l.line_id
             WHERE l.request_id=e.request_id AND line.assembly_plan_id IS DISTINCT FROM p.id)
          AND e.quantity=(SELECT -coalesce(sum(i.book_delta),0) FROM wms_inventory_ledger i WHERE i.id=e.operation_id AND i.custody_id=p.custody_id AND i.kind='assembly_qa_dispose')) AS verified
      FROM hub_quality_disposition_executions e
      JOIN hub_quality_disposition_decisions d ON d.request_id=e.request_id AND d.custody_id=e.custody_id AND d.plan_id=e.plan_id
      JOIN hub_ops_quality_dispositions r ON r.id=e.request_id AND r.custody_id=e.custody_id AND r.plan_id=e.plan_id
      JOIN wms_assembly_quality_seals seal ON seal.plan_id=e.plan_id AND seal.custody_id=e.custody_id
      JOIN wms_movements m ON m.id=e.operation_id AND m.custody_id=e.custody_id AND m.lpn_id=e.lpn_id
      WHERE e.plan_id=p.id AND e.custody_id=p.custody_id AND e.kind='assembly_qa_dispose') disposal ON true
    LEFT JOIN LATERAL(SELECT count(*)::int AS count,sum(t.amount_cents-coalesce(ref.refunded,0)) AS cost
      FROM job_credit_payments j JOIN oxsteed_credit_holds h ON h.id=j.credit_hold_id
      JOIN oxsteed_credit_transactions t ON t.id=h.captured_transaction_id
        AND t.transaction_type='purchase' AND t.status='posted' AND t.currency_code='HTG'
        AND t.reference_type='job_payment' AND t.reference_id=j.job_id::text
      LEFT JOIN LATERAL(SELECT sum(amount_cents) AS refunded FROM oxsteed_credit_transactions x
        WHERE x.status='posted' AND x.transaction_type='refund' AND x.currency_code='HTG' AND x.reference_type='oxsteed_credit_purchase'
          AND x.reference_id=t.id::text AND x.debit_account_id=t.credit_account_id AND x.credit_account_id=t.debit_account_id) ref ON true
      WHERE j.job_id=b.job_id AND j.customer_id=$2 AND j.helper_id=b.helper_id AND j.status='captured'
        AND j.currency='HTG' AND j.settlement_currency='HTG') j ON true
    WHERE b.custody_id=$1 ORDER BY p.planned_at,p.id`,[custodyId,actorUserId]);
  const {rows:partnerBalances}=await db.query("SELECT DISTINCT a.id AS account_id,a.partner_id,a.balance_cents::text AS balance_minor FROM credit_participants p JOIN oxsteed_credit_accounts a ON a.partner_id=p.partner_id AND a.account_type='partner_payable' AND a.currency_code='HTG' WHERE p.participant_type='product_seller' AND p.business_id=$1",[scope.business_id]);
  // Outbound seller-paid parcel costs are real wallet cash-out debits less
  // corresponding refund loads, not the quote or a fabricated logistics fee.
  const {rows:shipping}=await db.query(`SELECT s.id,s.status,s.currency,s.sender_paid_minor::text,
    coalesce(sum(t.amount_cents) FILTER(WHERE t.transaction_type='cash_out' AND d.customer_id=$2 AND
      t.reason IN ('Logistics parcel escrow hold','Logistics reweigh escrow top-up')),0)::text AS gross_minor,
    coalesce(sum(t.amount_cents) FILTER(WHERE t.transaction_type='load' AND a.customer_id=$2 AND
      t.reason IN ('Logistics reweigh escrow refund','Logistics parcel cancellation refund','Logistics escrow resolution refund')),0)::text AS refunded_minor
    FROM hub_marketplace_orders o JOIN logistics_shipments s ON s.id=o.shipment_id AND s.sender_user_id=$2
    LEFT JOIN oxsteed_credit_transactions t ON t.reference_type='logistics_shipment' AND t.reference_id=s.id::text AND t.status='posted' AND t.currency_code='HTG'
    LEFT JOIN oxsteed_credit_accounts d ON d.id=t.debit_account_id LEFT JOIN oxsteed_credit_accounts a ON a.id=t.credit_account_id
    WHERE o.custody_id=$1 AND o.seller_business_id=$3 GROUP BY s.id ORDER BY s.id`,[custodyId,actorUserId,scope.business_id]);
  let gross=0n,refunded=0n,subtotalCaptured=0n,taxCaptured=0n,held=0n,tax=0n,feeAccrued=0n,feePosted=0n,rental=0n,labor=0n,shippingCost=0n;
  let inconsistent=0,partialTax=false,unknownLabor=false,missingMaterials=false;
  for(const s of sales){
    if(s.financial_state==='held'&&s.hold_live)held+=BigInt(s.total_minor);
    if(s.purchase_id&&!s.purchase_verified)inconsistent++;
    if(!s.purchase_verified)continue;
    const g=BigInt(s.gross_minor),r=BigInt(s.refunded_minor);
    gross+=g;refunded+=r;subtotalCaptured+=BigInt(s.unit_minor)*BigInt(s.quantity);taxCaptured+=BigInt(s.tax_minor);if(r>g||g!==BigInt(s.unit_minor)*BigInt(s.quantity)+BigInt(s.tax_minor))inconsistent++;
    if(r===0n)tax+=BigInt(s.tax_minor);else if(r!==g&&BigInt(s.tax_minor)>0n)partialTax=true;
    if(s.fee_state==='accrued'&&r===0n)feeAccrued+=BigInt(s.fee_minor);
    if(s.fee_state==='posted')feePosted+=BigInt(s.fee_minor);
  }
  for(const s of shipping){const gross=BigInt(s.gross_minor),refund=BigInt(s.refunded_minor);if(s.currency!=='HTG'||refund>gross||gross<BigInt(s.sender_paid_minor))inconsistent++;else shippingCost+=gross-refund;}
  for(const r of rentals){if(!r.verified)inconsistent++;else rental+=BigInt(r.gross_minor)-BigInt(r.refunded_minor);}
  const {rows:edges}=await db.query(`SELECT e.source_plan_id,e.successor_plan_id,e.quantity::text,
    (e.quantity=p.quantity AND issue_mov.kind='assembly_issue' AND issue_mov.assembly_plan_id=e.successor_plan_id AND issue_mov.assembly_line_id=p.source_line_id AND issue_mov.assembly_units=e.quantity
      AND output_mov.kind='assembly_output' AND o.plan_id=e.successor_plan_id AND o.operation_id=e.output_operation_id AND o.lpn_id=e.output_lpn_id
      AND e.quantity=(SELECT -coalesce(sum(i.book_delta),0) FROM wms_inventory_ledger i WHERE i.id=e.source_operation_id AND i.custody_id=e.custody_id)
      AND e.quantity=(SELECT coalesce(sum(i.book_delta),0) FROM wms_inventory_ledger i WHERE i.id=e.output_operation_id AND i.custody_id=e.custody_id)) AS verified
    FROM hub_quality_rework_executions e JOIN hub_quality_rework_plans p ON p.successor_plan_id=e.successor_plan_id AND p.custody_id=e.custody_id AND p.source_plan_id=e.source_plan_id
    JOIN wms_movements issue_mov ON issue_mov.id=e.source_operation_id AND issue_mov.custody_id=e.custody_id AND issue_mov.lpn_id=p.source_lpn_id
    JOIN wms_movements output_mov ON output_mov.id=e.output_operation_id AND output_mov.custody_id=e.custody_id AND output_mov.lpn_id=e.output_lpn_id
    JOIN wms_assembly_outputs o ON o.plan_id=e.successor_plan_id AND o.custody_id=e.custody_id
    JOIN wms_assembly_plans source ON source.id=e.source_plan_id AND source.actor_id=$2
    WHERE e.custody_id=$1`,[custodyId,actorUserId]);
  const directMaterials=new Map(),incomingIds=new Set(edges.map(e=>e.successor_plan_id));
  let material=0n,cogs=0n,inventoryCost=0n,dispositionLoss=0n,inventoryUnknown=false;
  const materialBlockers=new Set();
  // Only original material consumption contributes a new cost. A successor
  // uses its predecessor's actual cost basis, never a second supplier charge.
  for(const b of batches){
    if(BigInt(b.produced_units)===0n||incomingIds.has(b.plan_id))continue;
    const costs=await batchMaterialCost(db,{custodyId,planId:b.plan_id,merchantUserId:actorUserId});
    directMaterials.set(b.plan_id,costs.complete?costs.materialMinor:null);b.cost_blockers=costs.blockers;
    if(!costs.complete){missingMaterials=true;costs.blockers.forEach(x=>materialBlockers.add(x));}
    else material+=BigInt(costs.materialMinor);
  }
  const lineage=verifiedReworkLineage(batches,edges,directMaterials);
  if(!lineage.valid)inventoryUnknown=true;
  for(const b of batches){
    const produced=BigInt(b.produced_units),sold=BigInt(b.sold_units),onHand=BigInt(b.on_hand_units),inTransit=BigInt(b.in_transit_units);
    if(!produced){if(b.issued)inventoryUnknown=true;continue;}
    if(b.labor_minor===null)unknownLabor=true;else labor+=BigInt(b.labor_minor);
    const inherited=lineage.resolved.get(b.plan_id),source=lineage.incoming.get(b.plan_id),successor=lineage.outgoing.get(b.plan_id);
    b.material_minor=inherited?.material==null?null:String(inherited.material);b.material_cost_inherited=Boolean(source);
    b.rework_source_plan_id=source||null;b.rework_successor_plan_id=successor||null;
    b.cumulative_labor_minor=inherited?.labor==null?null:String(inherited.labor);
    if(inherited?.material==null)missingMaterials=true;
    if(successor&&lineage.valid){
      // Exactly consumed predecessor: no COGS, remaining stock or disposal
      // expense here. Cost is carried forward and recognized by its successor.
      b.inventory_state='reworked_transfer';b.production_cost_minor=inherited?.material==null||inherited?.labor==null?null:String(inherited.material+inherited.labor);
      b.recognized_cost_minor='0';b.remaining_cost_minor='0';b.disposition_loss_minor='0';continue;
    }
    // A physical return is not restock evidence. A failed/held batch may
    // need impairment. Neither can silently be counted as saleable inventory.
    const completeDisposition=b.inventory_state==='released'&&!b.has_return&&sold>=0n&&sold<=produced&&onHand+inTransit+sold===produced;
    const costArgs={materialMinor:lineage.valid&&inherited?.material!=null?String(inherited.material):null,laborMinor:lineage.valid&&inherited?.labor!=null?String(inherited.labor):null,
      producedUnits:produced,collectedUnits:sold,onHandUnits:onHand,inTransitUnits:inTransit,released:completeDisposition,hasReturn:b.has_return};
    const disposed=allocateVerifiedDispositionLoss({...costArgs,disposedUnits:b.disposed_units,dispositionVerified:b.inventory_state==='disposed'&&b.disposition_verified});
    if(!completeDisposition&&!disposed)inventoryUnknown=true;
    const allocation=disposed||allocateVerifiedCost(costArgs);
    if(allocation){
      cogs+=allocation.recognized;inventoryCost+=allocation.remaining;dispositionLoss+=allocation.loss||0n;
      b.disposition_loss_minor=String(allocation.loss||0n);
      b.production_cost_minor=String(allocation.total);b.recognized_cost_minor=String(allocation.recognized);b.remaining_cost_minor=String(allocation.remaining);
    }else{b.disposition_loss_minor=null;b.production_cost_minor=null;b.recognized_cost_minor=null;b.remaining_cost_minor=null;if(costArgs.materialMinor!==null&&costArgs.laborMinor!==null)inventoryUnknown=true;}
  }
  const rawMaterials=await linkedMaterialInventory(db,{custodyId,merchantUserId:actorUserId});
  const meter=await require('./hubMeterInvoiceService').statementMeterCosts(db,{custodyId,actorUserId});
  const deposit=await require('./hubRentalDepositService').depositFinancialSummary(db,{custodyId,userId:actorUserId});
  const safeguards=verifiedSafeguardExpenses({meter,deposit});
  const asMinor=n=>n===null?null:String(n);
  const blockers=[];
  if(safeguards.meterUnknown)blockers.push('meter_reconciliation_required');
  if(safeguards.depositUnknown)blockers.push('deposit_reconciliation_required');
  if(missingMaterials)blockers.push('material_cost_evidence_missing',...materialBlockers);
  if(rawMaterials.reconciliationRequired)blockers.push('material_raw_stock_reconciliation_required',...rawMaterials.blockers);
  if(inventoryUnknown)blockers.push('inventory_disposition_reconciliation_required');
  if(!lineage.valid)blockers.push('rework_lineage_reconciliation_required');
  if(unknownLabor)blockers.push('labor_settlement_evidence_missing');
  if(partialTax)blockers.push('partial_refund_tax_allocation_required');
  if(inconsistent)blockers.push('canonical_reconciliation_required');
  const exactCost=!missingMaterials&&!unknownLabor&&!inventoryUnknown;
  const earnings=partialTax?null:gross-refunded-feePosted-tax;
  const profit=earnings!==null&&exactCost&&!inconsistent&&!rawMaterials.reconciliationRequired&&safeguards.expense!==null?earnings-cogs-rental-shippingCost-feeAccrued-dispositionLoss-safeguards.expense:null;
  return {currency:'HTG',basis:'lifetime',feePolicy:'zero_only_until_approved',sales,rentals,batches,shipping,partnerBalances,rawMaterials,totals:{grossMinor:String(gross),productSubtotalCapturedMinor:String(subtotalCaptured),taxCapturedMinor:String(taxCaptured),refundedMinor:String(refunded),
    merchantReceiptsMinor:String(gross-refunded-feePosted),netSaleEarningsMinor:earnings===null?null:String(earnings),heldMinor:String(held),taxLiabilityMinor:partialTax?null:String(tax),
    accruedFeeMinor:String(feeAccrued),postedFeeMinor:String(feePosted),rentalMinor:String(rental),
    // A reconciliation failure may mean only a subset was verified; don't label a partial sum as the total.
    meterPaidMinor:meter.reconciliationRequiredCount===0?asMinor(safeguards.meterPaid):null,meterUnpaidMinor:meter.reconciliationRequiredCount===0?asMinor(safeguards.meterUnpaid):null,meterUnbilledMinor:meter.reconciliationRequiredCount===0?asMinor(safeguards.meterUnbilled):null,
    depositReservedMinor:deposit.reconciliationRequired===false?asMinor(safeguards.depositReserved):null,depositDeductedMinor:deposit.reconciliationRequired===false?asMinor(safeguards.depositDeducted):null,
    shippingMinor:String(shippingCost),laborMinor:unknownLabor?null:String(labor),materialsMinor:missingMaterials?null:String(material),
    linkedMaterialsAcquisitionMinor:rawMaterials.acquisitionMinor,linkedMaterialsAwaitingReceiptMinor:rawMaterials.awaitingReceiptMinor,linkedMaterialsIssuedMinor:rawMaterials.issuedMinor,linkedMaterialsRemainingRawMinor:rawMaterials.remainingRawMinor,
    dispositionLossMinor:exactCost?String(dispositionLoss):null,recognizedCostMinor:exactCost?String(cogs):null,remainingInventoryCostMinor:exactCost?String(inventoryCost):null,profitMinor:profit===null?null:String(profit)},
    blockers,reconciliationRequiredCount:inconsistent+(meter.reconciliationRequiredCount||0)+(deposit.reconciliationRequired?1:0)+(rawMaterials.reconciliationRequired?1:0)};
}
async function reconcileRentalRefunds({pool=require('../db'),limit=25,fence=null}={}){
  // Runs after the restricted WMS transaction, even during a pause.
  // Funds are marked refunded only after canonical ledger proof.
  const {withTransaction}=require('../utils/transaction');
  const query=fence?fence.db.query.bind(fence.db):pool.query.bind(pool);
  const {rows}=await query("SELECT f.reservation_id FROM hub_rental_funding f JOIN wms_capacity_reservations r ON r.id=f.reservation_id WHERE f.state='paid' AND f.next_refund_retry_at<=clock_timestamp() AND r.status IN ('cancelled','expired') ORDER BY f.next_refund_retry_at,f.reservation_id LIMIT $1",
    [Math.max(1,Math.min(Number(limit)||25,100))]);
  let refunded=0,pending=0;
  for(const r of rows){
    fence?.assertActive();
    try{const work=db=>cancelRental(db,{reservationId:r.reservation_id});await (fence?fence.fencedTransaction(work):withTransaction(pool,work,'hub_rental_refund_reconcile'));refunded++;}
    catch(e){fence?.assertActive();pending++;
      const defer=db=>db.query("UPDATE hub_rental_funding SET refund_attempts=refund_attempts+1,next_refund_retry_at=clock_timestamp()+least(60,greatest(1,refund_attempts+1))*interval '1 minute' WHERE reservation_id=$1 AND state='paid'",[r.reservation_id]);
      await (fence?fence.fencedTransaction(defer):withTransaction(pool,defer,'hub_rental_refund_backoff'));
      require('../utils/logger').warn('Hub rental refund remains pending',{code:e.code||'unknown'});}

  }
  return {refunded,pending};
}
module.exports={verifiedReworkLineage,verifiedSafeguardExpenses,allocateVerifiedDispositionLoss,allocateVerifiedCost,reconcileRentalRefunds,holdOrder,renewOrder:(db,args)=>holdOrder(db,args,true),collectOrder,cancelOrder,fundRental,cancelRental,statement};
