'use strict';
const {createHash}=require('node:crypto');
const {currentFundingSql}=require('./localDeliveryFunding');
const AppError = require('../utils/appError');
const restaurantSource = require('./restaurantDeliverySource');
const procurementSource = require('./procurementDeliverySource');
const unavailable = () => new AppError('Source is unavailable for a separate local courier booking',409,'delivery_source_ineligible');
const absent = () => new AppError('Source not found',404,'delivery_source_not_found');
const enabled = () => process.env.DELIVERY_SOURCE_BINDINGS_ENABLED === 'true';
const same = (a,b) => a != null && b != null && String(a)===String(b);
function normalizeSource(input) {
  if (input===undefined || input===null) return null;
  if (!input || typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['type','id','leg'].includes(k))) throw unavailable();
  if(typeof input.id!=='string'&&!(typeof input.id==='number'&&Number.isSafeInteger(input.id)))throw unavailable();
  const id=String(input.id??'');
  if (!/^[1-9]\d{0,18}$/.test(id)||BigInt(id)>9223372036854775807n||
      !((input.type==='marketplace_suborder'&&input.leg==='dispatch')||
        (input.type==='tool_booking'&&['outbound','return'].includes(input.leg))||(input.type==='restaurant_order'&&input.leg==='dispatch')||(input.type==='procurement_delivery_order'&&input.leg==='dispatch'))) throw unavailable();
  return {type:input.type,id,leg:input.leg};
}
const clean=v=>String(v??'').trim().replace(/\s+/g,' ').toLowerCase();
const addr=(street,unit)=>[street,unit].filter(Boolean).join(', ');
function samePlace(a,b) {
  return a&&b&&clean(a.address)===clean(b.address)&&clean(a.city)===clean(b.city)&&clean(a.state)===clean(b.state)&&['us','usa'].includes(clean(a.country))&&['us','usa'].includes(clean(b.country));
}
function sameCoordinates(a,b) {
  return a&&b&&a.lat!=null&&a.lng!=null&&b.lat!=null&&b.lng!=null&&Number.isFinite(Number(a.lat))&&Number.isFinite(Number(a.lng))&&Math.abs(Number(a.lat)-Number(b.lat))<0.0001&&Math.abs(Number(a.lng)-Number(b.lng))<0.0001;
}
async function loadSource(db,source,actor,{lock=false,read=false,manifestMode=require('./marketplaceCourierReceipt').enabled()}={}) {
  let row;
  if (source.type==='restaurant_order') return restaurantSource.loadSource(db,source,actor,{lock,read});
  if (source.type==='procurement_delivery_order') return procurementSource.loadSource(db,source,actor,{lock,read});
  if(source.type==='marketplace_suborder'){
    // Parent first: refund/cancellation writers and the suborder status trigger
    // serialize under this same order lock. No caller-provided seller or amount.
    const p=await db.query(`SELECT o.* FROM marketplace_orders o JOIN marketplace_suborders s ON s.order_id=o.id WHERE s.id=$1${lock?' FOR UPDATE OF o':''}`,[source.id]);
    const order=p.rows[0];if(!order)throw absent();
    const s=await db.query(`SELECT s.*, b.user_id AS current_owner,b.deleted_at AS business_deleted,b.address_street,b.address_city,b.address_state,b.address_country,b.address_zip
       FROM marketplace_suborders s JOIN businesses b ON b.id=s.seller_business_id WHERE s.id=$1 AND s.order_id=$2${lock?' FOR UPDATE OF s,b':''}`,[source.id,order.id]);
    row=s.rows[0];
    if(!row || !(same(row.current_owner,actor)&&same(row.seller_owner_id,actor) || read&&same(order.customer_id,actor)))throw absent();
    if(read)return {participant:true,canShip:same(row.current_owner,actor)&&same(row.seller_owner_id,actor)};
    // Single physical USD seller only. Confirm actual source tender against
    // canonical card/Credit journals. The courier fee is still independent.
    if(!enabled()||row.business_deleted||order.status!=='paid'||row.status!=='paid'||order.shipped_at||order.tracking_number||
       order.fulfillment_method!=='shipping'||order.currency_code!=='USD'||row.currency_code!=='USD')throw unavailable();
    await require('./deliveryMarketplaceFunding').assertMarketplaceFunding(db,{order,suborder:row,sourceId:source.id,lock});
    const shipping=order.shipping_address;
    const origin={address:row.address_street,city:row.address_city,state:row.address_state,country:row.address_country,postalCode:row.address_zip};
    const destination=shipping&&{address:addr(shipping.street,shipping.unit),city:shipping.city,state:shipping.state,country:shipping.country,postalCode:shipping.zip};
    if(!origin.address||!origin.city||!origin.state||!origin.postalCode||!destination?.address||!destination.city||!destination.state||!destination.postalCode||!samePlace(origin,origin)||!samePlace(destination,destination))throw unavailable();
    const receiptManifest=manifestMode?await require('./marketplaceCourierReceipt').buildManifest(db,{order,suborder:row,lock}):null;
    return {origin,destination,...(receiptManifest?{receiptManifest}:{})};
  }
  const b=await db.query(`SELECT b.*, t.user_id AS current_owner, t.location_lat, t.location_lng,t.delivery_available,t.pickup_only
      FROM tool_rentals_bookings b JOIN tool_rentals t ON t.id=b.tool_id WHERE b.id=$1${lock?' FOR UPDATE OF b,t':''}`,[source.id]);
  row=b.rows[0];if(!row||!(same(row.customer_id,actor)||read&&same(row.owner_id,actor)&&same(row.current_owner,actor)))throw absent();
  if(read)return {participant:true,canShip:same(row.customer_id,actor)};
  // Tool payment is a documented two-party external confirmation, not a
  // captured platform charge. The renter must separately fund courier service.
  if(!enabled()||row.status!=='payment_confirmed'||row.owner_approval!=='approved'||!same(row.owner_id,row.current_owner)||
     row.agreement_snapshot?.rental?.fulfillment!=='delivery'||row.delivery_available!==true||row.pickup_only===true||
     !row.payment_confirmed_at||row.location_lat==null||row.location_lng==null)throw unavailable();
  const {rows:[invoice]}=await db.query(`SELECT 1 FROM tool_rental_invoices WHERE booking_id=$1 AND customer_id=$2 AND owner_id=$3 AND tool_id=$4 AND status='payment_confirmed' AND payment_confirmed_at IS NOT NULL AND payment_proof_submitted_at IS NOT NULL`,[source.id,row.customer_id,row.owner_id,row.tool_id]);
  if(!invoice)throw unavailable();
  if(source.leg==='outbound'){
    if(row.checkout_acknowledged_at)throw unavailable();
    return {toolOrigin:{lat:row.location_lat,lng:row.location_lng}};
  }
  // Reverse only a previously verified inbound handoff to this exact renter.
  // No new destination and no assumption that courier proof marks tool returned.
  if(!row.checkout_acknowledged_at)throw unavailable();
  const {rows:[outbound]}=await db.query(`SELECT j.* FROM delivery_source_bindings x JOIN delivery_jobs j ON j.id=x.delivery_job_id WHERE x.source_type='tool_booking' AND x.source_id=$1 AND x.leg='outbound' AND j.customer_user_id=$2 AND j.status='delivered' AND j.proof_verified_at IS NOT NULL AND j.delivered_at IS NOT NULL AND j.picked_up_at IS NOT NULL AND EXISTS(SELECT 1 FROM delivery_proofs p WHERE p.delivery_job_id=j.id AND p.verification_status='verified' AND p.verified_at IS NOT NULL)`,[source.id,actor]);
  if(!outbound)throw unavailable();
  return {origin:{address:outbound.destination_address,city:outbound.destination_city,state:outbound.destination_state,country:outbound.destination_country,lat:outbound.destination_lat,lng:outbound.destination_lng},
    destination:{address:outbound.origin_address,city:outbound.origin_city,state:outbound.origin_state,country:outbound.origin_country,lat:outbound.origin_lat,lng:outbound.origin_lng}};
}
function sourceRevision(source,context,inputHash){
  return createHash('sha256').update(JSON.stringify([source,context.origin?.postalCode??null,context.destination?.postalCode??null,inputHash,...(source.type==='procurement_delivery_order'?[context.procurementRevision]:[]),...(context.receiptManifest?['marketplace-receipt-v1',context.receiptManifest.hash]:[])])).digest('hex');
}
async function authorizeSource(db,source,actor,{lock=false,origin,destination,operational,manifestMode}={}) {
  const context=await loadSource(db,source,actor,{lock,manifestMode});
  if(source.type==='restaurant_order')restaurantSource.assertOperational(context,operational);
  if(source.type==='procurement_delivery_order')procurementSource.assertOperational(context,operational);
  if(context.toolOrigin?!sameCoordinates(origin,context.toolOrigin):
      !samePlace(origin,context.origin)||!samePlace(destination,context.destination)||
      context.origin.lat!=null&&(!sameCoordinates(origin,context.origin)||!sameCoordinates(destination,context.destination)))throw unavailable();
  return context;
}
async function bindSource(client,source,actor,jobId,{context,quoteId}={}) {
  const {rows}=await client.query(`INSERT INTO delivery_source_bindings(delivery_job_id,source_type,source_id,leg) SELECT id,$2,$3,$4 FROM delivery_jobs WHERE id=$1 AND customer_user_id=$5 ON CONFLICT DO NOTHING RETURNING delivery_job_id`,[jobId,source.type,source.id,source.leg,actor]);
  if(!rows.length)throw new AppError('A courier job is already linked to this source leg',409,'delivery_source_already_bound');
  await client.query('UPDATE delivery_jobs SET source_binding_required=TRUE WHERE id=$1',[jobId]);
  if(source.type==='marketplace_suborder'&&require('./marketplaceCourierReceipt').enabled())await require('./marketplaceCourierReceipt').persistManifest(client,{jobId,quoteId,manifest:context?.receiptManifest});
}
async function assertDispatchSource(db,job) {
  if(job.source_binding_required!==true)return;
  const {rows:[binding]}=await db.query('SELECT source_type AS type,source_id AS id,leg FROM delivery_source_bindings WHERE delivery_job_id=$1',[job.id]);
  if(!binding)throw unavailable();
  const source=normalizeSource(binding);
  const {rows:[quote]}=await db.query('SELECT id,request_hash,input_snapshot FROM delivery_quotes WHERE id=$1 AND delivery_job_id=$2 AND customer_user_id=$3',[job.quote_id,job.id,job.customer_user_id]);
  if(!quote)throw unavailable();
  const manifestMode=source.type==='marketplace_suborder'&&!!quote.input_snapshot?.marketplaceReceiptManifestHash;
  const context=await authorizeSource(db,source,job.customer_user_id,{lock:true,operational:job,manifestMode,
    origin:{address:job.origin_address,city:job.origin_city,state:job.origin_state,country:job.origin_country,lat:job.origin_lat,lng:job.origin_lng},
    destination:{address:job.destination_address,city:job.destination_city,state:job.destination_state,country:job.destination_country,lat:job.destination_lat,lng:job.destination_lng}});
  if(quote.input_snapshot?.sourceRevision!==sourceRevision(source,context,quote.request_hash))throw unavailable();
  if(manifestMode)await require('./marketplaceCourierReceipt').verifyManifest(db,{job,quote,manifest:context.receiptManifest});
}
// Only the courier payer can see the state of their independent base fee.
 // Paid-looking rows or a goods payment are never sufficient evidence.
async function readCourierPayment(db,jobId,actor) {
  const {rows:[payment]}=await db.query(`SELECT ${currentFundingSql('j')} AS funded,
    (SELECT COUNT(*)::integer FROM delivery_payments p WHERE p.delivery_job_id=j.id AND p.delivery_extra_id IS NULL) AS attempts,
    EXISTS(SELECT 1 FROM delivery_payments p WHERE p.delivery_job_id=j.id AND p.delivery_extra_id IS NULL
      AND p.customer_user_id=j.customer_user_id AND p.amount_cents=j.customer_total_cents AND upper(p.currency)='USD'
      AND p.status='pending' AND p.captured_at IS NULL) AS pending
    FROM delivery_jobs j WHERE j.id=$1 AND j.customer_user_id=$2`,[jobId,actor]);
  if(!payment)return null;
  if(payment.funded===true)return 'confirmed';
  if(payment.attempts===0)return 'required';
  if(payment.attempts===1&&payment.pending===true)return 'pending';
  return 'review';
}
async function readSource(db,source,actor) {
  const access=await loadSource(db,source,actor,{read:true});
  const {rows:[job]}=await db.query(`SELECT j.id,j.customer_user_id,j.status,j.proof_verified_at,j.delivered_at,j.picked_up_at,EXISTS(SELECT 1 FROM delivery_proofs p WHERE p.delivery_job_id=j.id AND p.verification_status='verified' AND p.verified_at IS NOT NULL) AS has_verified_proof FROM delivery_source_bindings x JOIN delivery_jobs j ON j.id=x.delivery_job_id WHERE x.source_type=$1 AND x.source_id=$2 AND x.leg=$3`,[source.type,source.id,source.leg]);
  let route=null;
  if(!job&&enabled()&&access.canShip){try{const {receiptManifest,...visible}=await loadSource(db,source,actor);route=visible;}catch(error){if(![404,409].includes(error.statusCode||error.status))throw error;}}
  return {linked:!!job,status:job?.status??null,verifiedDelivery:job?.status==='delivered'&&!!job.proof_verified_at&&!!job.delivered_at&&!!job.picked_up_at&&job.has_verified_proof===true,
    jobId:job&&same(job.customer_user_id,actor)?String(job.id):null,canRequest:!!route,route,
    ...(job&&same(job.customer_user_id,actor)?{courierPayment:await readCourierPayment(db,job.id,actor)}:{})};
}
async function listMarketplaceSources(db,businessId,actor) {
  if(!enabled())return [];
  if(!/^[1-9]\d{0,9}$/.test(String(businessId))||Number(businessId)>2147483647)throw absent();
  const {rows}=await db.query(`SELECT s.id FROM marketplace_suborders s JOIN businesses b ON b.id=s.seller_business_id JOIN marketplace_orders o ON o.id=s.order_id
    WHERE s.seller_business_id=$1 AND b.user_id=$2 AND s.seller_owner_id=$2 AND b.deleted_at IS NULL AND o.fulfillment_method='shipping' AND (o.status IN ('paid','processing') OR EXISTS(SELECT 1 FROM delivery_source_bindings x WHERE x.source_type='marketplace_suborder' AND x.source_id=s.id AND x.leg='dispatch')) ORDER BY s.id DESC LIMIT 30`,[businessId,actor]);
  return rows.map(row=>({id:String(row.id)}));
}
module.exports={sourceRevision,listMarketplaceSources,normalizeSource,authorizeSource,bindSource,assertDispatchSource,readSource,loadSource,enabled};
