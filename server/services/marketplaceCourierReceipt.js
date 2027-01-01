'use strict';
const crypto=require('node:crypto');
const AppError=require('../utils/appError');
const {withTransaction}=require('../utils/transaction');
const enabled=()=>process.env.MARKETPLACE_COURIER_RECEIPT_BRIDGE_ENABLED==='true';
const unavailable=()=>new AppError('Courier merchandise receipt requires review',409,'marketplace_courier_receipt_review');
const absent=()=>new AppError('Order not found',404,'order_not_found');
const same=(a,b)=>a!=null&&b!=null&&String(a)===String(b);
const identifier=x=>{const s=String(x??'');if(!/^[1-9]\d{0,18}$/.test(s)||BigInt(s)>9223372036854775807n)throw absent();return s;};
const digest=(orderId,suborderId,lines)=>crypto.createHash('sha256').update(JSON.stringify([1,String(orderId),String(suborderId),lines])).digest('hex');
const orderLine=r=>({itemId:String(r.id),productId:String(r.product_id),variantId:r.business_variant_id==null?null:String(r.business_variant_id),quantity:Number(r.quantity)});
const equalLines=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((l,i)=>l.itemId===b[i].itemId&&l.productId===b[i].productId&&l.variantId===b[i].variantId&&l.quantity===b[i].quantity);
async function buildManifest(db,{order,suborder,lock=false}){
 if(!same(suborder.order_id,order.id)||!['awaiting_acceptance','accepted'].includes(suborder.fulfillment_state))throw unavailable();
 const {rows}=await db.query(`SELECT i.id,i.product_id,i.business_variant_id,i.quantity,i.fulfilled_quantity FROM marketplace_order_items i WHERE i.order_id=$1 AND i.suborder_id=$2 ORDER BY i.id${lock?' FOR UPDATE OF i':''}`,[order.id,suborder.id]);
 if(!rows.length||rows.length>100||rows.some(r=>!Number.isSafeInteger(Number(r.quantity))||Number(r.quantity)<1||Number(r.fulfilled_quantity)!==0))throw unavailable();
 const {rows:[prior]}=await db.query('SELECT EXISTS(SELECT 1 FROM marketplace_shipments WHERE suborder_id=$1) AS found',[suborder.id]);if(prior?.found!==false)throw unavailable();
 const lines=rows.map(orderLine);
 return {orderId:String(order.id),suborderId:String(suborder.id),lines,hash:digest(order.id,suborder.id,lines)};
}
async function persistManifest(db,{jobId,quoteId,manifest}){
 if(!enabled()||!manifest)throw unavailable();
 await db.query('INSERT INTO marketplace_courier_manifests(delivery_job_id,order_id,suborder_id,quote_id,manifest_hash,lines) VALUES($1,$2,$3,$4,$5,$6)',[jobId,manifest.orderId,manifest.suborderId,quoteId,manifest.hash,JSON.stringify(manifest.lines)]);
}
async function verifyManifest(db,{job,quote,manifest}){
 const {rows:[sealed]}=await db.query('SELECT * FROM marketplace_courier_manifests WHERE delivery_job_id=$1',[job.id]);
 if(!sealed||!same(sealed.quote_id,quote.id)||sealed.manifest_hash!==manifest?.hash||sealed.manifest_hash!==quote.input_snapshot?.marketplaceReceiptManifestHash||!equalLines(sealed.lines,manifest.lines))throw unavailable();
}
async function scoped(db,{orderId,suborderId,userId,lock=false}){
 const {rows:[locator]}=await db.query('SELECT m.delivery_job_id FROM marketplace_courier_manifests m JOIN marketplace_orders o ON o.id=m.order_id WHERE m.order_id=$1 AND m.suborder_id=$2 AND o.customer_id=$3',[orderId,suborderId,userId]);
 if(!locator)return null;
 // Match pickup's job -> source-order lock order. Never acquire the existing
 // courier lock while holding a marketplace parent lock.
 const {rows:[job]}=await db.query(`SELECT * FROM delivery_jobs WHERE id=$1${lock?' FOR UPDATE':''}`,[locator.delivery_job_id]);
 const {rows:[order]}=await db.query(`SELECT * FROM marketplace_orders WHERE id=$1 AND customer_id=$2${lock?' FOR UPDATE':''}`,[orderId,userId]);
 const {rows:[suborder]}=await db.query(`SELECT * FROM marketplace_suborders WHERE id=$1 AND order_id=$2${lock?' FOR UPDATE':''}`,[suborderId,orderId]);
 const {rows:[sealed]}=await db.query('SELECT m.*,b.source_type,b.source_id,b.leg FROM marketplace_courier_manifests m JOIN delivery_source_bindings b ON b.delivery_job_id=m.delivery_job_id WHERE m.delivery_job_id=$1 AND m.order_id=$2 AND m.suborder_id=$3',[locator.delivery_job_id,orderId,suborderId]);
 if(!job||!order||!suborder||!sealed||sealed.source_type!=='marketplace_suborder'||sealed.leg!=='dispatch'||!same(sealed.source_id,suborderId)||!same(job.customer_user_id,suborder.seller_owner_id))throw unavailable();
 return {job,order,suborder,sealed};
}
async function evidence(db,{job,order,suborder,sealed}){
 if(job.status!=='delivered'||job.dispatch_state!=='completed'||!job.picked_up_at||!job.delivered_at||!job.proof_verified_at||job.pickup_pieces_mismatch!==false||job.source_binding_required!==true||order.status!=='paid'||suborder.status!=='paid')throw unavailable();
 const {rows:[quote]}=await db.query('SELECT * FROM delivery_quotes WHERE id=$1 AND delivery_job_id=$2 AND customer_user_id=$3',[sealed.quote_id,job.id,job.customer_user_id]);
 if(!quote?.accepted_at||!same(quote.accepted_by_user_id,job.customer_user_id)||quote.input_snapshot?.marketplaceReceiptManifestHash!==sealed.manifest_hash)throw unavailable();
 const {rows:proofs}=await db.query("SELECT p.id,p.verified_at FROM delivery_proofs p JOIN delivery_jobs j ON j.id=p.delivery_job_id WHERE p.delivery_job_id=$1 AND p.verification_status='verified' AND p.verified_at=j.proof_verified_at AND p.verified_by_user_id=j.proof_verified_by_user_id FOR SHARE OF p",[job.id]);
 if(proofs.length!==1)throw unavailable();
 const {rows:[checks]}=await db.query(`SELECT
 EXISTS(SELECT 1 FROM delivery_activity WHERE delivery_job_id=$1 AND event_type='delivery_pickup_funding_verified' AND customer_visible=false) AS funded_pickup,
 (SELECT count(*) FROM delivery_job_stops WHERE delivery_job_id=$1)=2 AND (SELECT count(*) FROM delivery_job_stops WHERE delivery_job_id=$1 AND is_core=true AND status='completed' AND completed_at IS NOT NULL)=2 AND
 EXISTS(SELECT 1 FROM delivery_job_stops WHERE delivery_job_id=$1 AND is_core=true AND stop_type='pickup') AND EXISTS(SELECT 1 FROM delivery_job_stops WHERE delivery_job_id=$1 AND is_core=true AND stop_type='dropoff') AS stops,
 NOT EXISTS(SELECT 1 FROM delivery_issues WHERE delivery_job_id=$1 AND status='open') AS no_issue,
 NOT EXISTS(SELECT 1 FROM order_return_requests WHERE order_id=$2 AND status NOT IN ('declined','cancelled')) AS no_return`,[job.id,order.id]);
 if(!checks||Object.values(checks).some(v=>v!==true))throw unavailable();
 await require('./deliveryMarketplaceFunding').assertMarketplaceFunding(db,{order,suborder,sourceId:suborder.id,lock:true});
 const current=await buildManifest(db,{order,suborder,lock:true});
 if(current.hash!==sealed.manifest_hash||!equalLines(current.lines,sealed.lines))throw unavailable();
 return proofs[0];
}
async function readReceipt(pool,input){
 const orderId=identifier(input.orderId),suborderId=identifier(input.suborderId),userId=input.userId;
 const owned=await pool.query('SELECT 1 FROM marketplace_orders o JOIN marketplace_suborders s ON s.order_id=o.id WHERE o.id=$1 AND s.id=$2 AND o.customer_id=$3',[orderId,suborderId,userId]);
 if(!owned.rowCount)throw absent();
 const {rows:[schema]}=await pool.query("SELECT to_regclass('public.marketplace_courier_manifests') IS NOT NULL AS present");
 if(!schema?.present)return {available:false};
 const ctx=await scoped(pool,{orderId,suborderId,userId});if(!ctx)return {available:false};
 return withTransaction(pool,async db=>{
  const current=await scoped(db,{orderId,suborderId,userId,lock:true});
  if(!current)return {available:false};
  const {rows:[prior]}=await db.query('SELECT shipment_id,confirmed_at FROM marketplace_courier_receipts WHERE delivery_job_id=$1',[current.job.id]);
  if(prior)return {available:true,confirmed:true,confirmedAt:prior.confirmed_at};
  if(current.job.status!=='delivered')return {available:true,pending:true,eligible:false};
  let eligible=false;try{await evidence(db,current);eligible=true;}catch(error){if(error.statusCode!==409&&error.status!==409)throw error;}
  return {available:true,eligible,confirmed:false,manifestHash:current.sealed.manifest_hash,lines:current.sealed.lines.map(l=>({itemId:l.itemId,quantity:l.quantity}))};
 },'marketplace-courier-read-receipt');
}
function assertConfirmation(input,sealed){
 if(!input||Object.keys(input).some(k=>!['confirmed','manifestHash','lines'].includes(k))||input.confirmed!==true||input.manifestHash!==sealed.manifest_hash||!Array.isArray(input.lines)||input.lines.length!==sealed.lines.length||input.lines.length>100)throw unavailable();
 const byId=new Map();for(const l of input.lines){if(!l||Object.keys(l).some(k=>!['itemId','quantity'].includes(k))||typeof l.itemId!=='string'||!Number.isSafeInteger(l.quantity)||l.quantity<1||byId.has(l.itemId))throw unavailable();byId.set(l.itemId,l.quantity);}
 if(sealed.lines.some(l=>byId.get(l.itemId)!==l.quantity))throw unavailable();
}
async function confirmReceipt(pool,input){
 const orderId=identifier(input.orderId),suborderId=identifier(input.suborderId),userId=input.userId;
 return withTransaction(pool,async db=>{
  const {rows:[schema]}=await db.query("SELECT to_regclass('public.marketplace_courier_manifests') IS NOT NULL AS present");if(!schema?.present)throw absent();
  const ctx=await scoped(db,{orderId,suborderId,userId,lock:true});if(!ctx)throw absent();
  assertConfirmation(input.body,ctx.sealed);
  const {rows:[prior]}=await db.query('SELECT shipment_id,confirmed_at FROM marketplace_courier_receipts WHERE delivery_job_id=$1',[ctx.job.id]);
  if(prior)return {confirmed:true,duplicate:true,shipmentId:prior.shipment_id,orderStatus:ctx.order.status};
  const proof=await evidence(db,ctx);
  const shipmentId=crypto.randomUUID();
  const {rows:[shipment]}=await db.query(`INSERT INTO marketplace_shipments(id,order_id,suborder_id,method,carrier,client_key,request_hash,created_by,received_at,received_by)
    VALUES($1,$2,$3,'shipping','OxSteed Delivery',$4,$5,$6,now(),$6) RETURNING *`,[shipmentId,orderId,suborderId,'courier-receipt:'+ctx.job.id,ctx.sealed.manifest_hash,userId]);
  for(const line of ctx.sealed.lines){
   await db.query('INSERT INTO marketplace_shipment_lines(shipment_id,suborder_id,order_item_id,quantity) VALUES($1,$2,$3,$4)',[shipment.id,suborderId,line.itemId,line.quantity]);
   const {rowCount}=await db.query("UPDATE marketplace_order_items SET fulfilled_quantity=$2,status='fulfilled' WHERE id=$1 AND order_id=$3 AND suborder_id=$4 AND quantity=$2 AND fulfilled_quantity=0",[line.itemId,line.quantity,orderId,suborderId]);if(rowCount!==1)throw unavailable();
  }
  const {rowCount:receiptCount}=await db.query('INSERT INTO marketplace_courier_receipts(delivery_job_id,suborder_id,shipment_id,proof_id,proof_verified_at) SELECT $1,$2,$3,p.id,p.verified_at FROM delivery_proofs p WHERE p.id=$4 AND p.delivery_job_id=$1',[ctx.job.id,suborderId,shipment.id,proof.id]);if(receiptCount!==1)throw unavailable();
  await db.query("UPDATE marketplace_suborders SET status='processing',fulfillment_state='shipping',updated_at=now() WHERE id=$1",[suborderId]);
  const {rows:[processing]}=await db.query("UPDATE marketplace_orders SET status='processing',updated_at=now() WHERE id=$1 AND status='paid' RETURNING *",[orderId]);if(!processing)throw unavailable();
  const updated=await require('./marketplaceFulfillment').finishReceivedLocked(db,processing,ctx.suborder,shipment,userId);
  return {confirmed:true,duplicate:false,shipmentId:shipment.id,orderStatus:updated.status};
 },'marketplace-courier-confirm-receipt');
}
module.exports={enabled,buildManifest,persistManifest,verifyManifest,readReceipt,confirmReceipt};
