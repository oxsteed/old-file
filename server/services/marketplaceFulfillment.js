'use strict';
const crypto=require('node:crypto');
const {encrypt,decrypt}=require('../utils/encryption');
const {withTransaction}=require('../utils/transaction');
const permissions=require('./permissionsService');
const {AppError}=require('../middleware/errorHandler');
const fail=(message,status=409,code='marketplace_fulfillment_conflict')=>new AppError(message,status,code);
function id(value) {
 const text=Number.isSafeInteger(value)?String(value):value;
 if(typeof text!=='string'||!/^[1-9]\d{0,18}$/.test(text)||BigInt(text)>9223372036854775807n)
  throw fail('Invalid order identifier',400,'invalid_id');
 return text;
}
const scope=(column,rowId)=>({purpose:column==='pickup_location_encrypted'?'address':'tokens',table:'marketplace_shipments',column,rowId});
const uuid=value=>{if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value)))throw fail('Shipment not found',404,'shipment_not_found');return String(value);};
function normalizeParcel(input={}) {
 if(!input||typeof input!=='object'||Array.isArray(input))throw fail('Invalid parcel details',400);
 const key=input.clientRequestId||input.idempotencyKey;
 if(typeof key!=='string'||!/^[A-Za-z0-9:._-]{8,120}$/.test(key))throw fail('A request identifier is required',400,'marketplace_fulfillment_key_required');
 if(!Array.isArray(input.lines)||!input.lines.length||input.lines.length>100)throw fail('Specify parcel item quantities',400);
 const seen=new Set(),lines=input.lines.map(line=>{
  const itemId=id(line?.itemId),quantity=line?.quantity;
  if(seen.has(itemId)||!Number.isSafeInteger(quantity)||quantity<1)throw fail('Invalid parcel quantity',400);
  seen.add(itemId);
  return {itemId,quantity};
 }).sort((a,b)=>a.itemId.localeCompare(b.itemId));
 const carrier=String(input.carrier||'').trim(),trackingNumber=String(input.trackingNumber||'').trim();
 if(carrier.length>120||trackingNumber.length>255)throw fail('Invalid carrier or tracking number',400);
 return {key,lines,carrier,trackingNumber};
}
async function lockOrder(client,orderId) {
 const {rows:[order]}=await client.query('SELECT * FROM marketplace_orders WHERE id=$1 FOR UPDATE',[id(orderId)]);
 if(!order)throw fail('Order not found',404,'order_not_found');
 if(order.hub_marketplace_order_id)throw fail('Use Station recipient proof',409,'hub_commerce_order');
 return order;
}
async function authorizeSeller(client,businessId,userId,write) {
 const {rows:[business]}=await client.query('SELECT id,user_id,is_active,deleted_at FROM businesses WHERE id=$1 FOR SHARE',[id(businessId)]);
 if(!business||business.deleted_at||business.is_active===false)throw fail('Business not found',404,'business_not_found');
 let role='owner',membershipId=null;
 if(String(business.user_id)!==String(userId)){
  const {rows:[member]}=await client.query("SELECT id,role FROM business_members WHERE business_id=$1 AND member_id=$2 AND status='active' AND (access_valid_until IS NULL OR access_valid_until>statement_timestamp()) FOR SHARE",[businessId,userId]);
  if(!member)throw fail('Business not found',404,'business_not_found');
  role=member.role;membershipId=member.id;
 }
 const {permissions:allowed}=await permissions.getEffectivePermissions({businessId,userId,role,membershipId},{client,fresh:true});
 // A retail child has no authoritative store assignment. Do not infer
 // business-wide fulfillment authority from a manager's restaurant store.
 const {rows:[locationScope]}=membershipId==null?{rows:[{restricted:false}]}:await client.query(
  "SELECT EXISTS(SELECT 1 FROM restaurant_location_memberships WHERE membership_id=$1 AND status='active') AS restricted",[membershipId]);
 const canManage=['owner','manager'].includes(role)&&allowed.has('products.manage')&&locationScope?.restricted===false;
 if(!allowed.has(write?'products.manage':'products.view')||(write&&!canManage))throw fail('Insufficient business permissions',403,'business_role_required');
 return {canManage};
}
async function lockChild(client,orderId,suborderId,{businessId}={}) {
 const {rows:[child]}=await client.query('SELECT * FROM marketplace_suborders WHERE id=$1 AND order_id=$2 FOR UPDATE',[id(suborderId),id(orderId)]);
 if(!child||(businessId!=null&&String(child.seller_business_id)!==String(businessId)))throw fail('Seller order not found',404,'order_not_found');
 return child;
}
const activeOrder=order=>['paid','processing'].includes(order.status);
const activeChild=child=>['paid','processing'].includes(child.status)&&['accepted','shipping'].includes(child.fulfillment_state);
async function assertNoCancellation(client,orderId) {
 const {rows:[pending]}=await client.query("SELECT id FROM marketplace_transaction_refunds WHERE order_id=$1 AND cancellation_requested=TRUE AND status='pending' LIMIT 1",[orderId]);
 if(pending)throw fail('Cancellation payment reconciliation is pending',409,'marketplace_cancellation_pending');
}
async function assertNoCourierCustody(client,childId){
 const {rows:[catalog]}=await client.query("SELECT to_regclass('public.delivery_source_bindings') AS relation");
 if(!catalog?.relation)return;
 const {rows:[bound]}=await client.query("SELECT j.id FROM delivery_source_bindings b JOIN delivery_jobs j ON j.id=b.delivery_job_id WHERE b.source_type='marketplace_suborder' AND b.source_id=$1 AND b.leg='dispatch' AND j.status NOT IN ('cancelled','returned') LIMIT 1",[childId]);
 if(bound)throw fail('Use the bound delivery workflow; do not create a separate parcel',409,'marketplace_delivery_bound');
}
async function acceptLocked(client,order,child,userId) {
 await assertNoCancellation(client,order.id);
 if(!activeOrder(order)||!['paid','processing'].includes(child.status))throw fail('Seller order is not paid');
 if(child.fulfillment_state==='accepted'||child.fulfillment_state==='shipping')return child;
 if(child.fulfillment_state!=='awaiting_acceptance')throw fail('Seller order is no longer open');
 const {rows:[result]}=await client.query("UPDATE marketplace_suborders SET fulfillment_state='accepted',accepted_at=now(),accepted_by=$2,updated_at=now() WHERE id=$1 RETURNING *",[child.id,userId]);
 await client.query("INSERT INTO order_action_log(order_id,action_type,action_details,performed_by) VALUES($1,'seller_accepted',$2,$3)",[order.id,JSON.stringify({suborderId:String(child.id)}),userId]);
 return result;
}
async function accept(pool,{orderId,suborderId,userId,businessId}) {
 return withTransaction(pool,async client=>{const order=await lockOrder(client,orderId);await authorizeSeller(client,businessId,userId,true);const child=await lockChild(client,orderId,suborderId,{businessId});return acceptLocked(client,order,child,userId);},'marketplace-seller-accept');
}
async function parcelProjection(client,parcel,{buyer=false}={}) {
 const {rows:lines}=await client.query('SELECT order_item_id,quantity FROM marketplace_shipment_lines WHERE shipment_id=$1 ORDER BY order_item_id',[parcel.id]);
 return {id:parcel.id,suborder_id:parcel.suborder_id,method:parcel.method,carrier:parcel.carrier,tracking_number:parcel.tracking_encrypted?decrypt(parcel.tracking_encrypted,scope('tracking_encrypted',parcel.id)):null,
  pickup_location:parcel.pickup_location_encrypted?JSON.parse(decrypt(parcel.pickup_location_encrypted,scope('pickup_location_encrypted',parcel.id))):null,
  pickup_code:buyer&&parcel.method==='pickup'&&!parcel.received_at&&parcel.pickup_code_encrypted?decrypt(parcel.pickup_code_encrypted,scope('pickup_code_encrypted',parcel.id)):null,
  created_at:parcel.created_at,received_at:parcel.received_at,lines};
}
async function createParcelLocked(client,order,child,userId,input,{admin=false}={}) {
 const normalized=normalizeParcel(input),method=order.fulfillment_method==='pickup'?'pickup':'shipping';
 if(method==='pickup'&&(normalized.carrier||normalized.trackingNumber))throw fail('Pickup cannot include shipping tracking',400);
 const hash=crypto.createHash('sha256').update(JSON.stringify({method,lines:normalized.lines,carrier:normalized.carrier,trackingNumber:normalized.trackingNumber})).digest('hex');
 const {rows:[prior]}=await client.query('SELECT * FROM marketplace_shipments WHERE suborder_id=$1 AND client_key=$2',[child.id,normalized.key]);
 if(prior){if(prior.request_hash!==hash)throw fail('Request key reused with different parcel details');return {shipment:await parcelProjection(client,prior),duplicate:true};}
 if(!activeOrder(order))throw fail('Order cannot be fulfilled');
 await assertNoCancellation(client,order.id);
 await assertNoCourierCustody(client,child.id);
 if(admin&&child.fulfillment_state==='legacy_unverified'&&input.reconcileLegacy===true){
  await client.query("UPDATE marketplace_suborders SET fulfillment_state='accepted',accepted_at=now(),accepted_by=$2,updated_at=now() WHERE id=$1",[child.id,userId]);
  child={...child,fulfillment_state:'accepted'};
 }
 if(admin&&child.fulfillment_state==='awaiting_acceptance')child=await acceptLocked(client,order,child,userId);
 if(!activeChild(child))throw fail('Accept the seller order first');
 const {rows:items}=await client.query('SELECT * FROM marketplace_order_items WHERE suborder_id=$1 AND order_id=$2 ORDER BY id FOR UPDATE',[child.id,order.id]);
 const {rows:alloc}=await client.query('SELECT order_item_id,sum(quantity)::int AS shipped FROM marketplace_shipment_lines WHERE suborder_id=$1 GROUP BY order_item_id',[child.id]);
 const totals=new Map(alloc.map(r=>[String(r.order_item_id),Number(r.shipped)]));
 for(const line of normalized.lines){const item=items.find(i=>String(i.id)===line.itemId);if(!item)throw fail('Seller order line not found',404,'order_not_found');if(line.quantity+(totals.get(line.itemId)||0)>Number(item.quantity))throw fail('Parcel exceeds remaining ordered quantity');}
 const shipmentId=crypto.randomUUID(),tracking=normalized.trackingNumber?encrypt(normalized.trackingNumber,scope('tracking_encrypted',shipmentId)):null;
 let location=null,pickupCode=null;
 if(method==='pickup'){
  if(!child.seller_business_id)throw fail('Pickup seller location is not known',409,'marketplace_pickup_location_unknown');
  const {rows:[site]}=await client.query('SELECT business_name,address_street,address_city,address_state,address_zip,address_country FROM businesses WHERE id=$1 AND is_active IS NOT FALSE AND deleted_at IS NULL FOR SHARE',[child.seller_business_id]);
  if(!site||!String(site.business_name||'').trim()||!String(site.address_street||'').trim()||!String(site.address_city||'').trim())throw fail('Pickup seller location is not known',409,'marketplace_pickup_location_unknown');
  location=encrypt(JSON.stringify(site),scope('pickup_location_encrypted',shipmentId));
  pickupCode=encrypt(String(crypto.randomInt(0,1000000)).padStart(6,'0'),scope('pickup_code_encrypted',shipmentId));
 }
 const {rows:[parcel]}=await client.query(`INSERT INTO marketplace_shipments(id,order_id,suborder_id,method,carrier,tracking_encrypted,pickup_code_encrypted,pickup_location_encrypted,client_key,request_hash,created_by)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,[shipmentId,order.id,child.id,method,normalized.carrier||null,tracking,pickupCode,location,normalized.key,hash,userId]);
 for(const line of normalized.lines){
  const shipped=(totals.get(line.itemId)||0)+line.quantity;
  await client.query('INSERT INTO marketplace_shipment_lines(shipment_id,suborder_id,order_item_id,quantity) VALUES($1,$2,$3,$4)',[shipmentId,child.id,line.itemId,line.quantity]);
  // Existing fulfilled_quantity means prepared/shipped; receipt evidence is
  // separately derived from shipment lines, never fabricated from this count.
  await client.query("UPDATE marketplace_order_items SET fulfilled_quantity=GREATEST(fulfilled_quantity,$2),status=CASE WHEN GREATEST(fulfilled_quantity,$2)=quantity THEN 'fulfilled' ELSE 'partial' END WHERE id=$1",[line.itemId,shipped]);
 }
 await client.query("UPDATE marketplace_suborders SET status='processing',fulfillment_state='shipping',updated_at=now() WHERE id=$1",[child.id]);
 await client.query("UPDATE marketplace_orders SET status='processing',updated_at=now() WHERE id=$1 AND status='paid'",[order.id]);
 await client.query("INSERT INTO order_action_log(order_id,action_type,action_details,performed_by) VALUES($1,$2,$3,$4)",[order.id,method==='pickup'?'pickup_ready':'shipped',JSON.stringify({suborderId:String(child.id),shipmentId,reconciledHistorical:admin&&input.reconcileLegacy===true}),userId]);
 return {shipment:await parcelProjection(client,parcel),duplicate:false};
}
async function createParcel(pool,{orderId,suborderId,userId,businessId,input,admin=false}) {
 return withTransaction(pool,async client=>{const order=await lockOrder(client,orderId);if(!admin)await authorizeSeller(client,businessId,userId,true);const child=await lockChild(client,orderId,suborderId,{businessId:admin?null:businessId});return createParcelLocked(client,order,child,userId,input,{admin});},'marketplace-create-parcel');
}
async function aggregate(client,order,userId) {
 const {rows:[counts]}=await client.query(`SELECT count(*)::int AS total,count(*) FILTER(WHERE fulfillment_state IN ('received','cancelled'))::int AS terminal,
 count(*) FILTER(WHERE fulfillment_state='received')::int AS received FROM marketplace_suborders WHERE order_id=$1`,[order.id]);
 if(counts.total>0&&counts.total===counts.terminal&&counts.received>0&&order.status==='processing'){
  const {rows:[updated]}=await client.query("UPDATE marketplace_orders SET status='completed',delivered_at=COALESCE(delivered_at,now()),updated_at=now() WHERE id=$1 RETURNING *",[order.id]);
  await client.query("INSERT INTO order_action_log(order_id,action_type,action_details,performed_by) VALUES($1,'delivery_confirmed',$2,$3)",[order.id,JSON.stringify({confirmedBy:'all_suborder_outcomes'}),userId||null]);
  return updated;
 }
 return order;
}
async function adminShipLocked(client,order,userId,input) {
 const {rows:children}=await client.query('SELECT * FROM marketplace_suborders WHERE order_id=$1 ORDER BY id FOR UPDATE',[order.id]);
 if(!children.length){
  if(input.suborderId!==undefined||input.lines!==undefined)throw fail('Seller order not found',404,'order_not_found');
  return null;
 }
 const child=input.suborderId!==undefined?children.find(s=>String(s.id)===id(input.suborderId)):children.length===1?children[0]:null;
 if(!child)throw fail('Select the seller order to fulfill',409,'marketplace_suborder_required');
 // Only an omitted line list requests the legacy whole-order action.
 if(input.lines!==undefined&&!Array.isArray(input.lines))throw fail('Specify parcel item quantities',400);
 const {rows:items}=await client.query(`SELECT i.id,i.quantity-COALESCE((SELECT sum(l.quantity) FROM marketplace_shipment_lines l WHERE l.order_item_id=i.id),0)::int AS remaining
   FROM marketplace_order_items i WHERE i.suborder_id=$1 AND i.order_id=$2 ORDER BY i.id`,[child.id,order.id]);
 const lines=input.lines||items.filter(i=>Number(i.remaining)>0).map(i=>({itemId:String(i.id),quantity:Number(i.remaining)}));
 // Old admin UI can ship a whole single seller exactly once, explicit
 // parcel inputs are required to create further parcels.
 const normalized={...input,lines,clientRequestId:input.clientRequestId||input.idempotencyKey||`legacy-admin-ship:${child.id}`};
 if(!lines.length){
   const {rows:[prior]}=await client.query('SELECT * FROM marketplace_shipments WHERE suborder_id=$1 AND client_key=$2',[child.id,normalized.clientRequestId]);
   if(prior&&!input.lines){const shipment=await parcelProjection(client,prior);if((shipment.tracking_number||'')!==String(input.trackingNumber||'').trim()||(shipment.carrier||'')!==String(input.carrier||'').trim())throw fail('Request key reused with different parcel details');return {shipment,duplicate:true};}
   throw fail('No unshipped quantity remains');
 }
 return createParcelLocked(client,order,child,userId,normalized,{admin:true});
}
async function resolveChildDelays(client,child,userId,resolution) {
 // Only programs wholly attributable to this child; a shared program
 // spanning multiple sellers closes only on the terminal parent.
 await client.query(`UPDATE affiliate_supplier_order_delays d SET status='resolved',resolved_by=$3,resolved_at=now(),resolution=$4,updated_at=now()
 WHERE d.order_id=$1 AND d.status='open' AND EXISTS(SELECT 1 FROM marketplace_order_items i WHERE i.suborder_id=$2 AND i.affiliate_program_id=d.affiliate_program_id)
 AND NOT EXISTS(SELECT 1 FROM marketplace_order_items i WHERE i.order_id=$1 AND i.suborder_id IS DISTINCT FROM $2 AND i.affiliate_program_id=d.affiliate_program_id)`,[child.order_id,child.id,userId||null,resolution]);
}
// Ordinary parcel and explicit courier merchandise receipts share exactly this locked aggregation.
async function finishReceivedLocked(client,order,child,received,userId) {
  const {rows:[pending]}=await client.query(`SELECT count(*)::int AS count FROM marketplace_order_items i WHERE i.suborder_id=$1 AND i.quantity <>
    COALESCE((SELECT sum(l.quantity) FROM marketplace_shipment_lines l JOIN marketplace_shipments p ON p.id=l.shipment_id WHERE l.order_item_id=i.id AND p.received_at IS NOT NULL),0)`,[child.id]);
  if(!pending.count){
   await client.query("UPDATE marketplace_suborders SET status=CASE WHEN status IN ('cancelled','refunded') THEN status ELSE 'completed' END,fulfillment_state='received',updated_at=now() WHERE id=$1",[child.id]);
   await resolveChildDelays(client,child,userId,'resolved_by_delivery');
  }
  await client.query("INSERT INTO order_action_log(order_id,action_type,action_details,performed_by) VALUES($1,'shipment_received',$2,$3)",[order.id,JSON.stringify({suborderId:String(child.id),shipmentId:received.id,method:received.method}),userId]);
  const updated=await aggregate(client,order,userId);
  if(updated.status==='completed')await require('./affiliateSupplierOrders').resolveOpenOrderDelays(client,{orderId:order.id,programId:null,resolution:'resolved_by_delivery',userId});
  return updated;
}
async function confirmParcel(pool,{orderId,shipmentId,userId,businessId,code,admin=false}) {
 // Invalid pickup tries commit their durable attempt counter, not receipt.
 const outcome=await withTransaction(pool,async client=>{
  const order=await lockOrder(client,orderId);
  const buyer=businessId==null&&!admin;
  if(buyer&&String(order.customer_id)!==String(userId))throw fail('Order not found',404,'order_not_found');
  if(!buyer&&!admin)await authorizeSeller(client,businessId,userId,true);
  const {rows:[parcel]}=await client.query('SELECT * FROM marketplace_shipments WHERE id=$1 AND order_id=$2 FOR UPDATE',[uuid(shipmentId),order.id]);
  if(!parcel)throw fail('Shipment not found',404,'shipment_not_found');
  const child=await lockChild(client,order.id,parcel.suborder_id,{businessId:buyer||admin?null:businessId});
  if(parcel.method==='pickup'&&(buyer||admin))throw fail('Merchant must verify the pickup code',409,'marketplace_pickup_verification_required');
  if(parcel.method==='shipping'&&!buyer)throw fail('Buyer must acknowledge delivery');
  if(parcel.received_at)return {shipment:await parcelProjection(client,parcel,{buyer}),order:buyer?order:{id:order.id,status:order.status},duplicate:true};
  const existingShippingCustody=parcel.method==='shipping'&&child.fulfillment_state==='shipping'&&['refunded','cancelled'].includes(child.status)&&['processing','refunded','cancelled'].includes(order.status);
  if((!activeOrder(order)||!activeChild(child))&&!existingShippingCustody)throw fail('Shipment is no longer open');
  if(parcel.method==='pickup'){
   if(parcel.pickup_locked_until&&Date.parse(parcel.pickup_locked_until)>Date.now())return {error:fail('Pickup verification temporarily locked',429,'marketplace_pickup_locked')};
   const expected=parcel.pickup_code_encrypted?decrypt(parcel.pickup_code_encrypted,scope('pickup_code_encrypted',parcel.id)):'';
   const given=String(code||'');
   if(!/^\d{6}$/.test(given)||expected.length!==6||!crypto.timingSafeEqual(Buffer.from(expected),Buffer.from(given))){
    await client.query("UPDATE marketplace_shipments SET pickup_failed_attempts=CASE WHEN pickup_locked_until<=now() THEN 1 ELSE pickup_failed_attempts+1 END,pickup_locked_until=CASE WHEN (CASE WHEN pickup_locked_until<=now() THEN 1 ELSE pickup_failed_attempts+1 END)>=5 THEN now()+interval '15 minutes' ELSE NULL END WHERE id=$1",[parcel.id]);
    return {error:fail('Pickup code is invalid',400,'marketplace_pickup_invalid')};
   }
  }
  const {rows:[received]}=await client.query('UPDATE marketplace_shipments SET received_at=now(),received_by=$2,pickup_code_encrypted=NULL,pickup_locked_until=NULL WHERE id=$1 RETURNING *',[parcel.id,userId]);
  const updated=await finishReceivedLocked(client,order,child,received,userId);
  return {shipment:await parcelProjection(client,received,{buyer}),order:buyer?updated:{id:updated.id,status:updated.status},duplicate:false};
 },'marketplace-confirm-parcel');
 if(outcome.error)throw outcome.error;
 return outcome;
}
async function cancelSettledSuborder(client,{orderId,suborderId,userId}) {
 // Internal only: caller has already settled the exact child amount and
 // recorded the verified financial evidence. Never infer it from tracking.
 const order=await lockOrder(client,orderId),child=await lockChild(client,orderId,suborderId);
 if(child.fulfillment_state==='cancelled')return aggregate(client,order,userId);
 if(!['awaiting_acceptance','accepted'].includes(child.fulfillment_state)||!['cancelled','refunded'].includes(child.status))throw fail('Suborder cancellation requires settled finance and no parcel custody');
 const {rows:[parcel]}=await client.query('SELECT id FROM marketplace_shipments WHERE suborder_id=$1 LIMIT 1',[child.id]);
 if(parcel)throw fail('A parcel in custody requires a return');
 await client.query("UPDATE marketplace_suborders SET fulfillment_state='cancelled',updated_at=now() WHERE id=$1",[child.id]);
 await resolveChildDelays(client,child,userId,'resolved_by_cancellation');
 return aggregate(client,order,userId);
}
async function readFulfillment(client,orderId,{businessId,buyer=false}={}) {
 const params=[id(orderId)];
 const filter=businessId==null?'': ' AND s.seller_business_id=$'+params.push(id(businessId));
 const {rows:children}=await client.query(`SELECT s.id,s.order_id,s.seller_business_id,s.status,s.fulfillment_state,s.accepted_at,s.currency_code,s.total_cents,CASE WHEN b.deleted_at IS NULL THEN b.business_name ELSE NULL END AS seller_name FROM marketplace_suborders s LEFT JOIN businesses b ON b.id=s.seller_business_id WHERE s.order_id=$1${filter} ORDER BY s.id`,params);
 const result=[];
 for(const child of children){
  const {rows:items}=await client.query(`SELECT i.id,i.product_id,i.quantity,p.name AS product_name,to_jsonb(i)->>'variant_label_snapshot' AS variant_label_snapshot,to_jsonb(i)->>'variant_sku_snapshot' AS variant_sku_snapshot,
   COALESCE((SELECT sum(l.quantity) FROM marketplace_shipment_lines l WHERE l.order_item_id=i.id),0)::int AS shipped_quantity,
   COALESCE((SELECT sum(l.quantity) FROM marketplace_shipment_lines l JOIN marketplace_shipments s ON s.id=l.shipment_id WHERE l.order_item_id=i.id AND s.received_at IS NOT NULL),0)::int AS received_quantity
   FROM marketplace_order_items i JOIN marketplace_products p ON p.id=i.product_id WHERE i.suborder_id=$1 AND i.order_id=$2 ORDER BY i.id`,[child.id,orderId]);
  const {rows:parcels}=await client.query('SELECT * FROM marketplace_shipments WHERE suborder_id=$1 AND order_id=$2 ORDER BY created_at,id',[child.id,orderId]);
  result.push({...child,items,shipments:await Promise.all(parcels.map(p=>parcelProjection(client,p,{buyer})))});
 }
 return result;
}
async function listSellerOrders(pool,{businessId,userId,limit=30,offset=0,marketplaceOrder=null,includeAuthorization=false}) {
 return withTransaction(pool,async client=>{
  const {canManage}=await authorizeSeller(client,businessId,userId,false);
  const {rows}=await client.query(`SELECT s.order_id,o.fulfillment_method,o.created_at,o.status AS order_status,o.payment_method,
  o.pickup_window_start,o.pickup_window_end,CASE WHEN $5::boolean AND o.fulfillment_method='shipping' AND s.status IN ('paid','processing') THEN o.shipping_address ELSE NULL END AS shipping_address FROM marketplace_suborders s JOIN marketplace_orders o ON o.id=s.order_id
  WHERE s.seller_business_id=$1 AND s.status<>'pending' AND o.hub_marketplace_order_id IS NULL AND ($4::bigint IS NULL OR s.order_id=$4) ORDER BY o.created_at DESC,s.id DESC LIMIT $2 OFFSET $3`,[businessId,Math.min(50,Math.max(1,Number(limit)||30)),Math.max(0,Number(offset)||0),marketplaceOrder,canManage]);
  const out=[];
  for(const order of rows)out.push({...order,suborders:await readFulfillment(client,order.order_id,{businessId})});
  return includeAuthorization?{orders:out,canManage}:out;
 },'marketplace-seller-orders');
}
module.exports={authorizeSeller,acceptLocked,assertNoCancellation,parcelProjection,accept,createParcel,confirmParcel,readFulfillment,listSellerOrders,lockOrder,lockChild,createParcelLocked,adminShipLocked,cancelSettledSuborder,aggregate,finishReceivedLocked};
