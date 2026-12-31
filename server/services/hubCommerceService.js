'use strict';
const pool=require('../db'),runtime=require('./hubCommerceRuntime'),{withTransaction}=require('../utils/transaction'),{AppError}=require('../middleware/errorHandler');
const {randomUUID,createHash}=require('node:crypto'),{quoteCheckoutTax}=require('./checkoutTaxEngine');
const bind=require('../staging/wms/commerceBindingRepository').bindCommerceProduct;
const offer=require('../staging/wms/commerceOfferRepository').draftCommerceOffer;
const hold=require('../staging/wms/commerceOrderHoldRepository').prepareCommerceOrderHold;
const outbound=require('./warehouseOutbound');
const {assertHubOperationsEnabled}=require('./hubOperationsGate');
const finance=()=>require('./hubFinanceService');
const {queueHubOrderNotice}=require('./hubCommerceNotifications');
const logistics=()=>require('./oxsteedLogisticsService');
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const fail=(code,status=409)=>{throw new AppError('Hub Commerce request unavailable',status,'hub_commerce_'+code);};
const need=(ok,code,status)=>{if(!ok)fail(code,status);};
const uuid=x=>{need(typeof x==='string'&&UUID.test(x),'input',400);return x.toLowerCase();};
const integer=(x,max=2147483647)=>{need(Number.isSafeInteger(x)&&x>0&&x<=max,'input',400);return x;};
const one=async(db,sql,args,code='scope',status=404)=>{const {rows}=await db.query(sql,args);need(rows.length===1,code,status);return rows[0];};
const gate=()=>{assertHubOperationsEnabled();need(process.env.OXSTEED_HUB_COMMERCE_ENABLED==='true','pending',503);};
const gateStation=st=>st.status==='active'&&st.country_code==='HT'&&st.training_completed_at&&st.identity_verified_at&&st.latitude!=null&&st.longitude!=null;
async function actor(db,id){return one(db,"SELECT id FROM users WHERE id=$1 AND country='HT' AND is_active AND deleted_at IS NULL AND NOT coalesce(is_banned,false)",[uuid(id)]);}
async function site(db,id){return one(db,`SELECT s.*,cl.business_id,b.user_id merchant_user_id FROM hub_commerce_sites s JOIN hub_ops_sites ops ON ops.custody_id=s.custody_id AND ops.enabled AND ops.approved_at IS NOT NULL JOIN wms_custodies c ON c.id=s.custody_id AND c.active JOIN wms_clients cl ON cl.id=c.client_id AND cl.active JOIN wms_tenants t ON t.id=c.tenant_id AND t.active JOIN businesses b ON b.id=cl.business_id AND b.is_active AND b.deleted_at IS NULL JOIN warehouses w ON w.id=c.warehouse_id AND w.country='HT' AND w.is_active WHERE s.custody_id=$1 AND s.enabled AND s.approved_at IS NOT NULL`,[uuid(id)]);}
async function station(db,siteId,stationId){
 const st=await one(db,`SELECT s.* FROM hub_commerce_destinations d JOIN credit_stations s ON s.id=d.station_id JOIN users u ON u.id=s.owner_user_id AND u.is_active AND u.deleted_at IS NULL AND NOT coalesce(u.is_banned,false) WHERE d.custody_id=$1 AND d.station_id=$2 AND d.enabled`,[siteId,uuid(stationId)],'station');
 need(gateStation(st),'station');return st;
}
async function operator(db,siteId,userId){await actor(db,userId);return one(db,`SELECT a.user_id FROM wms_assignments a JOIN wms_custodies c ON c.id=a.custody_id AND c.active WHERE a.custody_id=$1 AND a.user_id=$2`,[siteId,userId]);}
async function scoped(db,id,userId,mode='buyer',lock=false){
 const o=await one(db,`SELECT o.*,b.user_id merchant_user_id FROM hub_marketplace_orders o JOIN businesses b ON b.id=o.seller_business_id WHERE o.id=$1${lock?' FOR UPDATE OF o':''}`,[uuid(id)]);
 await actor(db,userId);
 if(mode==='operator')await operator(db,o.custody_id,userId);
 else need((mode==='buyer'?o.buyer_user_id:o.merchant_user_id)===userId,'scope',404);
 return o;
}
async function quoteTerms(db,{productId,stationId,quantity,userId}){
 await actor(db,userId);integer(quantity,10000);
 const p=await one(db,`SELECT c.*,m.name FROM hub_marketplace_catalog c JOIN marketplace_products m ON m.id=c.marketplace_product_id AND m.is_active AND m.source='hub_wms' WHERE c.marketplace_product_id=$1`,[uuid(productId)],'product');
 need(p.merchant_user_id!==userId&&BigInt(p.available)>=BigInt(quantity),'stock');
 const dest=await station(db,p.custody_id,stationId);
 const subtotal=Number(p.unit_minor)*quantity;integer(subtotal);
 const tax=quoteCheckoutTax({lines:[{amountCents:subtotal,sellerCountry:'HT',sellerTcaRegistered:p.tca_registered,isDigital:false}],destination:{country:'HT'}});
 need(tax.collectible&&!tax.isEstimate,'tax');
 const taxKeys=['version','kind','destinationCountry','destinationState','sellerCountries','rateBp','grossSubtotalCents','netSubtotalCents','promoDiscountCents','promoFundedBy','collectGross','reimbursedGrossCents','taxableBaseCents','taxCents','isEstimate','collectible','dutiesExcluded','mixedFranchise','hasDigital','bonusPaidMinor','bonusFundingSource','creditPaidMinor','creditFundingSource','tenderReducesTaxBase','lineBasesCents'];
 need(Object.keys(tax).length===taxKeys.length&&taxKeys.every(k=>Object.hasOwn(tax,k))&&tax.kind==='haiti_tca_domestic'&&tax.destinationCountry==='HT'&&tax.destinationState===null&&tax.sellerCountries.length===1&&tax.sellerCountries[0]==='HT'&&tax.lineBasesCents.length===1&&tax.lineBasesCents[0]===subtotal,'tax');
 const total=integer(subtotal+tax.taxCents);
 return {productId:p.marketplace_product_id,offerId:p.offer_id,custodyId:p.custody_id,sellerBusinessId:p.seller_business_id,stationId:dest.id,stationName:dest.name,productName:p.name,quantity,unitMinor:Number(p.unit_minor),subtotalMinor:subtotal,taxMinor:tax.taxCents,taxSnapshot:tax,totalMinor:total,currency:'HTG',shippingMinor:0};
}
async function getQuote(args){gate();return quoteTerms(pool,args);}
async function getStations({userId,productId}){
 gate();await actor(pool,userId);
 const p=await one(pool,'SELECT custody_id FROM hub_marketplace_catalog WHERE marketplace_product_id=$1',[uuid(productId)],'product');
 const {rows}=await pool.query(`SELECT s.id,s.name,s.territory FROM hub_commerce_destinations d JOIN credit_stations s ON s.id=d.station_id JOIN users u ON u.id=s.owner_user_id WHERE d.custody_id=$1 AND d.enabled AND s.country_code='HT' AND s.status='active' AND s.training_completed_at IS NOT NULL AND s.identity_verified_at IS NOT NULL AND s.latitude IS NOT NULL AND s.longitude IS NOT NULL AND u.is_active AND u.deleted_at IS NULL AND NOT coalesce(u.is_banned,false) ORDER BY s.name,s.id LIMIT 200`,[p.custody_id]);return rows;
}
async function publish({userId,custodyId,productId,variantId,planId,unitMinor,expectedRevision,requestId}){
 gate();await actor(pool,userId);const s=await site(pool,custodyId);need(s.merchant_user_id===userId,'scope',404);
 integer(unitMinor);need(Number.isInteger(expectedRevision)&&expectedRevision>=0,'input',400);uuid(requestId);uuid(productId);uuid(variantId);
 const item=await one(pool,`SELECT p.id,p.name,p.description,p.category,p.thumbnail_url,i.id sku_id,r.lot FROM wms_assembly_quality_releases q JOIN wms_assembly_outputs a ON a.plan_id=q.plan_id JOIN wms_receipt_lines r ON r.lpn_id=a.lpn_id JOIN wms_custody_items i ON i.id=r.sku_id AND i.custody_id=r.custody_id JOIN business_product_variants v ON v.id=i.variant_id JOIN business_products p ON p.id=v.product_id WHERE q.plan_id=$1 AND r.custody_id=$2 AND p.id=$3 AND p.business_id=$4 AND v.id=$5 AND p.is_active AND p.deleted_at IS NULL AND NOT i.track_serial AND r.lot IS NOT NULL AND NOT EXISTS(SELECT 1 FROM wms_receipt_lines x WHERE x.custody_id=r.custody_id AND x.sku_id=r.sku_id AND x.lot=r.lot AND x.lpn_id<>r.lpn_id)`,[uuid(planId),custodyId,productId,s.business_id,variantId],'qa');
 const wActor={userId,country:'HT',businessId:s.business_id};
 await bind(runtime,wActor,{custodyId,productId,variantId});
 const out=await offer(runtime,wActor,{productId,requestId,expectedRevision,currency:'HTG',unitMinor:String(unitMinor)});
 return withTransaction(pool,async db=>{
  await actor(db,userId);
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`hub-publish:${productId}`]);
  const fresh=await site(db,custodyId);need(fresh.merchant_user_id===userId,'scope',404);
  const current=await one(db,`SELECT id,available FROM wms_commerce_offer_readiness WHERE id=$1 AND currency='HTG' AND unit_minor=$2`,[out.offerId,unitMinor],'quote');
  const prior=(await db.query('SELECT marketplace_product_id FROM hub_marketplace_listings WHERE offer_id=$1',[out.offerId])).rows[0];
  if(prior)return {productId:prior.marketplace_product_id,offerId:out.offerId,replayed:true};
  // WMS products intentionally have no legacy business_product_id mirror;
  // dedicated mapping is authoritative and ordinary carts reject it.
  await db.query(`UPDATE hub_marketplace_listings SET active=false WHERE business_product_id=$1 AND active`,[productId]);
  const m=await one(db,`INSERT INTO marketplace_products(source,source_business_id,name,description,category,product_image_url,price_cents,currency,quantity_available,reserved_quantity,is_active,is_available) VALUES('hub_wms',$1,$2,$3,$4,$5,$6,'HTG',$7,0,true,true) RETURNING id`,[s.business_id,item.name,item.description,item.category,item.thumbnail_url,unitMinor,Math.min(Number(current.available),2147483647)]);
  await db.query('INSERT INTO hub_marketplace_listings(marketplace_product_id,custody_id,business_product_id,offer_id,plan_id,lot) VALUES($1,$2,$3,$4,$5,$6)',[m.id,custodyId,productId,out.offerId,planId,item.lot]);
  return {productId:m.id,offerId:out.offerId};
 },'hub_marketplace_publish');
}
async function requestOrder({userId,requestId,productId,stationId,quantity,offerId,totalMinor,confirmed}){
 gate();const id=uuid(requestId);need(confirmed===true,'terms',400);
 return withTransaction(pool,async db=>{
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`hub-order:${id}`]);
  const prior=(await db.query('SELECT * FROM hub_marketplace_orders WHERE id=$1',[id])).rows[0];
  if(prior){need(prior.buyer_user_id===userId&&prior.marketplace_product_id===productId&&prior.station_id===stationId&&prior.offer_id===offerId&&prior.quantity===quantity&&Number(prior.total_minor)===totalMinor,'conflict');return {id,state:prior.state,replayed:true};}
  const q=await quoteTerms(db,{productId,stationId,quantity,userId});
  need(q.offerId===offerId&&q.totalMinor===totalMinor,'quote');
  await db.query(`INSERT INTO hub_marketplace_orders(id,custody_id,buyer_user_id,seller_business_id,marketplace_product_id,offer_id,station_id,quantity,unit_minor,tax_minor,tax_snapshot,total_minor,expires_at,state) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,NOW()+interval '24 hours','requested')`,[id,q.custodyId,userId,q.sellerBusinessId,productId,offerId,stationId,quantity,q.unitMinor,q.taxMinor,JSON.stringify(q.taxSnapshot),q.totalMinor]);
  const m=await one(db,`INSERT INTO marketplace_orders(customer_id,total_cents,subtotal_cents,tax_cents,shipping_cents,currency_code,status,payment_method,fulfillment_method,tax_snapshot,hub_marketplace_order_id) VALUES($1,$2,$3,$4,0,'HTG','pending','hub_credit_hold','pickup',$5,$6) RETURNING id`,[userId,q.totalMinor,q.subtotalMinor,q.taxMinor,JSON.stringify(q.taxSnapshot),id]);
  await db.query('INSERT INTO marketplace_order_items(order_id,product_id,quantity,unit_price_cents,total_price_cents) VALUES($1,$2,$3,$4,$5)',[m.id,productId,quantity,q.unitMinor,q.subtotalMinor]);
  await db.query('UPDATE hub_marketplace_orders SET canonical_marketplace_order_id=$2 WHERE id=$1',[id,m.id]);
  await queueHubOrderNotice(db,id,'requested');
  return {id,state:'requested'};
 },'hub_marketplace_order_request');
}
async function allocate({userId,orderId}){
 gate();
 const selected=await withTransaction(pool,async db=>{
  const o=await scoped(db,orderId,userId,'operator',true);
  if(o.wms_order_id)return {o,replayed:true};
  need(o.state==='requested'&&new Date(o.expires_at)>new Date(),'expired');
  need(!o.allocation_actor_id||o.allocation_actor_id===userId,'conflict');
  const recovered=(await db.query('SELECT order_id FROM wms_commerce_order_holds WHERE custody_id=$1 AND request_id=$2 AND actor_id=$3',[o.custody_id,o.id,userId])).rows[0];
  const c=recovered?await one(db,'SELECT l.plan_id,l.lot,l.business_product_id,b.variant_id FROM hub_marketplace_listings l JOIN wms_commerce_bindings b USING(business_product_id) WHERE l.marketplace_product_id=$1 AND l.offer_id=$2',[o.marketplace_product_id,o.offer_id],'offer'):await one(db,'SELECT * FROM hub_marketplace_catalog WHERE marketplace_product_id=$1 AND offer_id=$2',[o.marketplace_product_id,o.offer_id],'offer');
  if(!recovered)need(BigInt(c.available)>=BigInt(o.quantity),'stock');
  await db.query('UPDATE hub_marketplace_orders SET allocation_actor_id=$2 WHERE id=$1',[o.id,userId]);return {o,c};
 },'hub_allocation_intent');
 if(selected.replayed)return {id:orderId,state:selected.o.state,replayed:true};
 const {o,c}=selected;
 const reserved=await hold(runtime,{userId,country:'HT'},{custodyId:o.custody_id,productId:c.business_product_id,variantId:c.variant_id,offerId:o.offer_id,requestId:o.id,units:String(o.quantity),lot:c.lot,serial:null});
 need(reserved.state==='allocated'&&reserved.currency==='HTG'&&reserved.unitMinor===String(o.unit_minor),'allocation');
 return withTransaction(pool,async db=>{
  const current=await scoped(db,orderId,userId,'operator',true);
  need(current.state==='requested'||current.wms_order_id===reserved.orderId,'changed');
  const proof=await one(db,`SELECT t.order_id FROM wms_pick_tasks t JOIN wms_movements m ON m.id=t.id JOIN wms_receipt_lines r ON r.id=t.receipt_line WHERE t.order_id=$1 AND t.custody_id=$2 GROUP BY t.order_id HAVING bool_and(r.assembly_plan_id=$3 AND r.lot=$4) AND sum(m.reserve_delta)=$5`,[reserved.orderId,o.custody_id,c.plan_id,c.lot,o.quantity],'allocation');
  if(!current.wms_order_id){await db.query("UPDATE hub_marketplace_orders SET wms_order_id=$2,state='allocated',expires_at=NOW()+interval '30 minutes',updated_at=NOW() WHERE id=$1",[o.id,proof.order_id]);await queueHubOrderNotice(db,o.id,'allocated');}
  return {id:o.id,state:'allocated',replayed:reserved.replayed};
 },'hub_allocation_result');
}
async function authorize({userId,orderId,totalMinor,confirmed,renew=false}){
 gate();need(confirmed===true,'terms',400);
 return withTransaction(pool,async db=>{
 const o=await scoped(db,orderId,userId,'buyer',true);
 need(Number(o.total_minor)===totalMinor&&o.wms_order_id,'quote');
 if(!renew)need(['allocated','funds_held'].includes(o.state)&&new Date(o.expires_at)>new Date(),'expired');
 else need(['funds_held','picking','picked','packed','staged','shipped','at_station'].includes(o.state),'state');
 const input={orderId:o.id,custodyId:o.custody_id,buyerUserId:userId,expiresAt:new Date(Date.now()+23*3600000)};
 const result=renew?await finance().renewOrder(db,input):await finance().holdOrder(db,input);
 if(!renew&&o.state==='allocated')await db.query("UPDATE hub_marketplace_orders SET state='funds_held',expires_at=$2,updated_at=NOW() WHERE id=$1",[o.id,result.expiresAt]);
 else await db.query('UPDATE hub_marketplace_orders SET expires_at=$2,updated_at=NOW() WHERE id=$1',[o.id,result.expiresAt]);
 return {id:o.id,state:renew?o.state:'funds_held',expiresAt:result.expiresAt};
 },'hub_funds_authorize');
}
const allowed={pick:['funds_held','picking'],pack:['picked'],stage:['packed'],ship:['staged'],cancel:['allocated','funds_held']};
async function dispatch({userId,orderId,action,requestId,input}){
 gate();need(Object.hasOwn(allowed,action),'input',400);const cmd=uuid(requestId);
 const prepared=await withTransaction(pool,async db=>{
  const o=await scoped(db,orderId,userId,'operator',true);
  const w=await one(db,'SELECT id,code,wave_code,state,package_code FROM wms_out_status WHERE id=$1 AND custody_id=$2',[o.wms_order_id,o.custody_id],'allocation');
  const base={kind:'out_'+action,requestId:cmd,order:w.code};
  const raw=action==='pick'?{...base,wave:w.wave_code,taskId:input.taskId,bin:input.bin,lpn:input.lpn,barcode:input.barcode,units:input.units,lot:input.lot,serial:input.serial??null}:action==='cancel'?{...base,orderId:w.id,reason:'withdrawn'}:{...base,orderId:w.id,packageCode:input.packageCode,...(action==='pack'?{}:{lane:input.lane})};
  const op=outbound.normalize(raw),fingerprint=createHash('sha256').update(JSON.stringify(op)).digest();
  const prior=(await db.query('SELECT * FROM hub_marketplace_dispatch_permits WHERE id=$1',[cmd])).rows[0];
  if(prior){need(prior.order_id===o.id&&prior.actor_id===userId&&prior.action===action&&Buffer.from(prior.fingerprint).equals(fingerprint),'conflict');}
  else{
   need(allowed[action].includes(o.state),'state');
   if(action==='ship')need(o.shipment_id,'shipment');
   await db.query('INSERT INTO hub_marketplace_dispatch_permits(id,order_id,custody_id,actor_id,action,fingerprint) VALUES($1,$2,$3,$4,$5,$6)',[cmd,o.id,o.custody_id,userId,action,fingerprint]);
  }return {o,w,op,fingerprint};
 },'hub_dispatch_permit');
 const {o,w,op,fingerprint}=prepared;
 // Restricted transaction; immutable permit is verified by DB movement
 // and step triggers against exact order + live held money.
 const db=await runtime.connect();let result;
 try{
 await db.query('BEGIN');
 need((await db.query('SELECT wms_lock_scope($1,$2,$3) allowed',[userId,'HT',o.custody_id])).rows[0]?.allowed,'scope',403);
 const scope={id:o.custody_id,user_id:userId,business_id:o.seller_business_id};
 await outbound.access(db,scope,op.kind);
 const old=(await db.query('SELECT id,custody_id,actor_id,fingerprint FROM wms_operations WHERE id=$1',[cmd])).rows[0];
 if(old)need(old.custody_id===o.custody_id&&old.actor_id===userId&&Buffer.from(old.fingerprint).equals(fingerprint),'conflict');
 else{
 await db.query('INSERT INTO wms_operations(id,custody_id,actor_id,request_id,fingerprint,kind) VALUES($1,$2,$3,$1,$4,$5)',[cmd,o.custody_id,userId,fingerprint,op.kind]);
 await outbound.apply(db,scope,op,cmd,async(c,s,v)=>need((await c.query('SELECT wms_lock_variant($1,$2) allowed',[s.business_id,v])).rows[0]?.allowed,'variant'));
 }
 result=await one(db,'SELECT state,package_code FROM wms_out_status WHERE id=$1',[w.id]);await db.query('COMMIT');
 }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e;}finally{db.release();}
 return withTransaction(pool,async db=>{
  const current=await scoped(db,o.id,userId,'operator',true);
  if(action==='cancel'){
   if(current.state!=='cancelled'){await db.query("UPDATE hub_marketplace_orders SET state='cancelled',updated_at=NOW() WHERE id=$1",[o.id]);await finance().cancelOrder(db,{orderId:o.id,custodyId:o.custody_id});await db.query("UPDATE marketplace_orders SET status='cancelled' WHERE id=$1",[o.canonical_marketplace_order_id]);await queueHubOrderNotice(db,o.id,'cancelled');}
  }else{
   need(['picking','picked','packed','staged','shipped'].includes(result.state),'state');
   if(allowed[action].includes(current.state))await db.query('UPDATE hub_marketplace_orders SET state=$2,package_code=$3,updated_at=NOW() WHERE id=$1',[o.id,result.state,result.package_code]);
  }
  return {id:o.id,state:result.state};
 },'hub_dispatch_reconcile');
}
// Existing reservations are obligations even when new Hub purchases are
// paused. Only an exact, never-dispatched allocation can be compensated.
// All canonical stock and money changes commit together; a crash or lost
// job lease cannot leave a released reservation with a paid/active order.
async function cancelUntouchedRequestedInTransaction(db,o){
 // Allocation intent commits before restricted WMS work; an intent is
 // evidence of possibly in-flight/lost-ACK allocation, not a free cancel.
 if(o.state!=='requested'||o.allocation_actor_id||o.wms_order_id||o.shipment_id)return false;
 if((await db.query(`SELECT 1 WHERE EXISTS(SELECT 1 FROM wms_commerce_order_holds WHERE custody_id=$1 AND request_id=$2)
  OR EXISTS(SELECT 1 FROM hub_financial_orders WHERE order_id=$2)
  OR EXISTS(SELECT 1 FROM hub_marketplace_dispatch_permits WHERE order_id=$2)`,[o.custody_id,o.id])).rowCount)return false;
 await db.query("UPDATE hub_marketplace_orders SET state='cancelled',updated_at=NOW() WHERE id=$1",[o.id]);
 await db.query("UPDATE marketplace_orders SET status='cancelled' WHERE id=$1",[o.canonical_marketplace_order_id]);
 await queueHubOrderNotice(db,o.id,'cancelled');
 return true;
}
async function cancelRequested({userId,orderId,confirmed}){
 gate();need(confirmed===true,'terms',400);
 return withTransaction(pool,async db=>{
  const o=await scoped(db,orderId,userId,'buyer',true);
  if(o.state==='cancelled')return {id:o.id,state:'cancelled',replayed:true};
  need(await cancelUntouchedRequestedInTransaction(db,o),'state');
  return {id:o.id,state:'cancelled'};
 },'hub_requested_cancel');
}
async function expireReservation(db,id){
 const candidate=(await db.query('SELECT custody_id FROM hub_marketplace_orders WHERE id=$1',[id])).rows[0];
 if(!candidate)return false;
 // Match WMS lock order (custody before commercial order). Never wait on
 // a possible physical movement while holding the order in reverse order.
 const custody=(await db.query('SELECT id,active FROM wms_custodies WHERE id=$1 FOR UPDATE SKIP LOCKED',[candidate.custody_id])).rows[0];
 if(!custody)return false;
 const o=(await db.query(`SELECT * FROM hub_marketplace_orders WHERE id=$1 AND state IN ('requested','allocated','funds_held')
 AND expires_at<=clock_timestamp() AND shipment_id IS NULL FOR UPDATE SKIP LOCKED`,[id])).rows[0];
 if(!o)return false;
 if(o.state==='requested')return cancelUntouchedRequestedInTransaction(db,o);
 if(!custody.active||!o.wms_order_id)return false;
 // A permit may have been issued and the physical step may be in-flight or
 // have committed without reconciliation. Never interpret uncertainty as
 // cancellation, even if the manifest still looks allocated.
 if((await db.query('SELECT 1 FROM hub_marketplace_dispatch_permits WHERE order_id=$1 LIMIT 1',[id])).rowCount)return false;
 const w=(await db.query("SELECT id,code FROM wms_out_status WHERE id=$1 AND custody_id=$2 AND state='allocated'",[o.wms_order_id,o.custody_id])).rows[0];
 if(!w)return false;
 const grant=(await db.query(`SELECT h.actor_id FROM wms_commerce_order_holds h
 JOIN wms_dispatch_grants g ON g.custody_id=h.custody_id AND g.user_id=h.actor_id AND g.can_plan
 JOIN wms_assignments a ON a.custody_id=h.custody_id AND a.user_id=h.actor_id
 JOIN users u ON u.id=h.actor_id AND u.is_active AND u.deleted_at IS NULL AND NOT coalesce(u.is_banned,false)
 WHERE h.order_id=$1 AND h.custody_id=$2 AND h.request_id=$3 AND h.actor_id=$4 FOR SHARE OF g,a,u`,[w.id,o.custody_id,o.id,o.allocation_actor_id])).rows[0];
 if(!grant)return false; // revoked custody/actor must be reviewed, not bypassed
 const live=(await db.query(`SELECT 1 FROM hub_financial_orders f JOIN oxsteed_credit_holds h ON h.id=f.hold_id
 WHERE f.order_id=$1 AND f.state='held' AND h.status='active' AND h.expires_at>clock_timestamp()`,[o.id])).rowCount;
 if(live)return false;
 const cmd=randomUUID(), op={kind:'out_cancel',requestId:cmd,order:w.code,orderId:w.id,reason:'hub_expired'};
 const fingerprint=createHash('sha256').update(JSON.stringify(op)).digest();
 // WMS actor_id is the original allocation author (provenance/grant);
 // hub_expired is the explicit system reason, never an authored withdrawal.
 await db.query("INSERT INTO hub_marketplace_dispatch_permits(id,order_id,custody_id,actor_id,action,fingerprint) VALUES($1,$2,$3,$4,'cancel',$5)",[cmd,o.id,o.custody_id,grant.actor_id,fingerprint]);
 await db.query("INSERT INTO wms_operations(id,custody_id,actor_id,request_id,fingerprint,kind) VALUES($1,$2,$3,$1,$4,'out_cancel')",[cmd,o.custody_id,grant.actor_id,fingerprint]);
 await outbound.apply(db,{id:o.custody_id,user_id:grant.actor_id,business_id:o.seller_business_id},op,cmd,async()=>{throw Error('Unexpected expiry variant lock');});
 await db.query("UPDATE hub_marketplace_orders SET state='cancelled',updated_at=NOW() WHERE id=$1",[id]);
 await finance().cancelOrder(db,{orderId:o.id,custodyId:o.custody_id});
 await db.query("UPDATE marketplace_orders SET status='cancelled' WHERE id=$1",[o.canonical_marketplace_order_id]);await queueHubOrderNotice(db,o.id,'cancelled');
 return true;
}
async function reconcileExpiredReservations({fence,limit=25}={}){
 const query=fence?fence.db.query.bind(fence.db):pool.query.bind(pool);
 const {rows}=await query(`SELECT o.id FROM hub_marketplace_orders o
 WHERE o.expires_at<=clock_timestamp() AND o.shipment_id IS NULL
 AND NOT EXISTS(SELECT 1 FROM hub_marketplace_dispatch_permits p WHERE p.order_id=o.id)
 AND ((o.state='requested' AND o.allocation_actor_id IS NULL AND o.wms_order_id IS NULL
 AND NOT EXISTS(SELECT 1 FROM wms_commerce_order_holds h WHERE h.custody_id=o.custody_id AND h.request_id=o.id)
 AND NOT EXISTS(SELECT 1 FROM hub_financial_orders f WHERE f.order_id=o.id))
 OR (o.state IN ('allocated','funds_held') AND EXISTS(SELECT 1 FROM wms_out_status w WHERE w.id=o.wms_order_id AND w.state='allocated')
 AND EXISTS(SELECT 1 FROM wms_custodies c WHERE c.id=o.custody_id AND c.active)
 AND EXISTS(SELECT 1 FROM wms_dispatch_grants g JOIN wms_assignments a USING(custody_id,user_id) JOIN users u ON u.id=g.user_id
 WHERE g.custody_id=o.custody_id AND g.user_id=o.allocation_actor_id AND g.can_plan AND u.is_active AND u.deleted_at IS NULL AND NOT coalesce(u.is_banned,false))
 AND NOT EXISTS(SELECT 1 FROM hub_financial_orders f JOIN oxsteed_credit_holds h ON h.id=f.hold_id
 WHERE f.order_id=o.id AND f.state='held' AND h.status='active' AND h.expires_at>clock_timestamp())))
 ORDER BY o.expires_at,o.id LIMIT $1`,[Math.max(1,Math.min(Number(limit)||25,100))]);
 let cancelled=0,pending=0;
 for(const {id} of rows){
  fence?.assertActive();
  try{
   const work=db=>expireReservation(db,id);
   if(await(fence?fence.fencedTransaction(work):withTransaction(pool,work,'hub_reservation_expiry')))cancelled++;else pending++;
  }catch(e){fence?.assertActive();pending++;require('../utils/logger').warn('Hub reservation expiry pending',{code:e.code||'unknown'});}
 }
 return {cancelled,pending};
}
async function listingOrders({userId}){
 gate();await actor(pool,userId);
 const {rows}=await pool.query(`SELECT o.id,o.state,o.quantity,o.unit_minor,o.tax_minor,o.total_minor,o.expires_at,o.station_id,o.marketplace_product_id,p.name product_name,s.name station_name,o.buyer_user_id=$1 AS mine,b.user_id=$1 AS merchant,EXISTS(SELECT 1 FROM wms_assignments a WHERE a.custody_id=o.custody_id AND a.user_id=$1) AS operator_role,st.owner_user_id=$1 AS station_clerk,
 (o.buyer_user_id=$1 AND o.state='requested' AND o.allocation_actor_id IS NULL AND o.wms_order_id IS NULL AND o.shipment_id IS NULL
 AND NOT EXISTS(SELECT 1 FROM wms_commerce_order_holds h WHERE h.custody_id=o.custody_id AND h.request_id=o.id)
 AND NOT EXISTS(SELECT 1 FROM hub_financial_orders f WHERE f.order_id=o.id)
 AND NOT EXISTS(SELECT 1 FROM hub_marketplace_dispatch_permits p WHERE p.order_id=o.id)) AS can_cancel_request,
 o.shipment_id,o.return_shipment_id,d.state dispute_state,CASE WHEN b.user_id=$1 OR st.owner_user_id=$1 OR a.user_id IS NOT NULL THEN o.package_code END AS package_code,
 CASE WHEN a.user_id IS NOT NULL THEN w.task_id END AS task_id,CASE WHEN a.user_id IS NOT NULL THEN w.path END AS path,CASE WHEN a.user_id IS NOT NULL THEN w.lot END AS lot,CASE WHEN a.user_id IS NOT NULL THEN w.pick_units END AS pick_units
 FROM hub_marketplace_orders o JOIN businesses b ON b.id=o.seller_business_id JOIN marketplace_products p ON p.id=o.marketplace_product_id JOIN credit_stations s ON s.id=o.station_id JOIN credit_stations st ON st.id=o.station_id
 LEFT JOIN hub_marketplace_disputes d ON d.order_id=o.id
 LEFT JOIN wms_assignments a ON a.custody_id=o.custody_id AND a.user_id=$1
 LEFT JOIN LATERAL (SELECT id task_id,path,lot,units::text pick_units FROM wms_next_pick WHERE order_id=o.wms_order_id LIMIT 1) w ON true
 WHERE o.buyer_user_id=$1 OR b.user_id=$1 OR st.owner_user_id=$1 OR EXISTS(SELECT 1 FROM wms_assignments a WHERE a.custody_id=o.custody_id AND a.user_id=$1)
 ORDER BY o.created_at DESC LIMIT 100`,[userId]);
 return rows;
}
async function parcelDraft({userId,orderId,weightGrams,reverse=false,allowReplay=false}){
 gate();integer(weightGrams,500000);
 const o=await scoped(pool,orderId,userId,reverse?'buyer':'merchant');
 const s=await site(pool,o.custody_id);await station(pool,o.custody_id,o.station_id);
 need((allowReplay&&(reverse?o.return_shipment_id:o.shipment_id))||(reverse?o.state==='return_requested':o.state==='packed'||o.state==='staged'),'state');
 return {hubOrderId:o.id,hubReturn:reverse,senderUserId:userId,recipientUserId:reverse?o.merchant_user_id:o.buyer_user_id,recipientName:'Hub order recipient',
 originStationId:reverse?o.station_id:s.origin_station_id,destStationId:reverse?s.origin_station_id:o.station_id,
 weightGrams,declaredValueMinor:Number(o.total_minor),currency:'HTG',serviceType:'station_station',contentsCategory:'merchant_stock',paymentMode:'credit_escrow',insurance:true};
}
async function quoteParcel(args){const d=await parcelDraft(args);const q=await logistics().quote(d,args.userId);need(q.distanceKnown&&q.currency==='HTG','quote');return {totalMinor:q.totalMinor,currency:q.currency};}
async function createParcel({userId,orderId,weightGrams,reverse=false,expectedMinor,confirmed}){
 gate();integer(expectedMinor);need(confirmed===true,'terms',400);
 const d=await parcelDraft({userId,orderId,weightGrams,reverse,allowReplay:true});return logistics().createShipment({...d,hubExpectedMinor:expectedMinor,hubConfirmed:true,idempotencyKey:`hub-${reverse?'return':'ship'}:${orderId}`,prohibitedAttested:true});
}
// Called only inside the canonical parcel-create transaction. HTTP callers
// cannot forge linkage, parties, route, amount, idempotency or state.
async function assertParcelInTransaction(db,{senderUserId,input,quote,existing}){
 gate();const reverse=input.hubReturn===true;
 const o=await scoped(db,input.hubOrderId,senderUserId,reverse?'buyer':'merchant',true);
 const s=await site(db,o.custody_id);await station(db,o.custody_id,o.station_id);
 need(input.idempotencyKey===`hub-${reverse?'return':'ship'}:${o.id}`&&input.currency==='HTG'&&input.serviceType==='station_station'&&input.paymentMode==='credit_escrow'&&input.recipientUserId===(reverse?o.merchant_user_id:o.buyer_user_id)&&input.originStationId===(reverse?o.station_id:s.origin_station_id)&&input.destStationId===(reverse?s.origin_station_id:o.station_id)&&input.hubConfirmed===true&&input.prohibitedAttested===true&&input.declaredValueMinor===Number(o.total_minor),'shipment',403);
 if(existing){need((reverse?o.return_shipment_id:o.shipment_id)===existing.id,'shipment');return;}
 need(reverse?o.state==='return_requested'&&!o.return_shipment_id:['packed','staged'].includes(o.state)&&!o.shipment_id,'state');
 need(Number.isSafeInteger(input.hubExpectedMinor)&&input.hubExpectedMinor===quote.totalMinor,'quote');
}
async function linkParcelInTransaction(db,{orderId,shipmentId,reverse}){await db.query(`UPDATE hub_marketplace_orders SET ${reverse?'return_shipment_id':'shipment_id'}=$2,updated_at=NOW() WHERE id=$1`,[orderId,shipmentId]);}
async function shelve({userId,orderId,shelfCode,packageCode}){
 gate();need(typeof shelfCode==='string'&&/^[A-Za-z0-9_|.-]{1,80}$/.test(shelfCode),'input',400);
 return withTransaction(pool,async db=>{
 const o=await one(db,'SELECT * FROM hub_marketplace_orders WHERE id=$1 FOR UPDATE',[uuid(orderId)]);await actor(db,userId);
 const dest=await station(db,o.custody_id,o.station_id);need(dest.owner_user_id===userId,'scope',403);
 need(o.state==='shipped'&&o.package_code===packageCode,'package');
 const parcel=await one(db,`SELECT id FROM logistics_shipments WHERE id=$1 AND hub_marketplace_order_id=$2 AND dest_station_id=$3 AND status='at_dest_station' AND pending_handoff IS NULL`,[o.shipment_id,o.id,o.station_id],'shipment');
 await db.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`hub-shelf:${o.station_id}`]);
 const cap=await one(db,`SELECT shelf_capacity,(SELECT count(*) FROM hub_marketplace_shelves WHERE station_id=$2 AND released_at IS NULL) n FROM hub_commerce_destinations WHERE custody_id=$1 AND station_id=$2 AND enabled`,[o.custody_id,o.station_id]);
 need(Number(cap.n)<cap.shelf_capacity,'capacity');
 await db.query('INSERT INTO hub_marketplace_shelves(order_id,custody_id,station_id,shelf_code,clerk_user_id) VALUES($1,$2,$3,$4,$5)',[o.id,o.custody_id,o.station_id,shelfCode,userId]);
 await db.query("UPDATE hub_marketplace_orders SET state='at_station',updated_at=NOW() WHERE id=$1",[o.id]);await queueHubOrderNotice(db,o.id,'at_station');return {id:o.id,state:'at_station',shipmentId:parcel.id};
 },'hub_station_shelve');
}
// Only canonical parcel delivery after its PIN verification may capture the
// buyer's exact live authorized hold. Rollback covers both parcel and Credit.
async function assertHubIntakeInTransaction(db,shipment){
 const o=await one(db,'SELECT * FROM hub_marketplace_orders WHERE id=$1 FOR SHARE',[shipment.hub_marketplace_order_id]);need(o.state==='shipped'&&o.shipment_id===shipment.id,'dispatch');
}
async function confirmHubCollectionInTransaction(db,shipment,userId){
 if(!shipment.hub_marketplace_order_id)return;
 const o=await one(db,'SELECT * FROM hub_marketplace_orders WHERE id=$1 FOR UPDATE',[shipment.hub_marketplace_order_id]);
 need(o.shipment_id===shipment.id&&o.buyer_user_id===shipment.recipient_user_id&&o.station_id===shipment.dest_station_id&&o.state==='at_station'&&shipment.status==='at_dest_station'&&shipment.dest_owner_id===userId&&userId!==o.buyer_user_id,'pickup',403);
 await one(db,'SELECT order_id FROM hub_marketplace_shelves WHERE order_id=$1 AND released_at IS NULL',[o.id],'shelf');
 const result=await finance().collectOrder(db,{orderId:o.id,custodyId:o.custody_id,shipmentId:shipment.id});
 await db.query("UPDATE hub_marketplace_orders SET state='collected',updated_at=NOW() WHERE id=$1",[o.id]);await queueHubOrderNotice(db,o.id,'collected');
 await db.query('UPDATE hub_marketplace_shelves SET released_at=NOW() WHERE order_id=$1',[o.id]);
 await db.query("UPDATE marketplace_orders SET status='paid' WHERE id=$1",[o.canonical_marketplace_order_id]);
 await db.query("UPDATE marketplace_orders SET status='processing' WHERE id=$1",[o.canonical_marketplace_order_id]);
 await db.query("UPDATE marketplace_orders SET status='completed',completed_at=NOW(),delivered_at=NOW() WHERE id=$1",[o.canonical_marketplace_order_id]);
 return result;
}
async function requestReturn({userId,orderId,reasonCode='other'}){
 gate();need(['damaged','not_as_described','wrong_item','other'].includes(reasonCode),'input',400);
 return withTransaction(pool,async db=>{
 const o=await scoped(db,orderId,userId,'buyer',true);need(o.state==='collected','state');
 const prior=(await db.query('SELECT * FROM hub_marketplace_disputes WHERE order_id=$1',[o.id])).rows[0];
 if(prior){need(prior.buyer_user_id===userId&&prior.reason_code===reasonCode,'conflict');return {id:o.id,state:prior.state,replayed:true};}
 await db.query("INSERT INTO hub_marketplace_disputes(order_id,buyer_user_id,reason_code) VALUES($1,$2,$3)",[o.id,userId,reasonCode]);
 return {id:o.id,state:'open'};
 },'hub_return_dispute');
}
async function independentAdmin(db,userId,o){
 await one(db,"SELECT id FROM users WHERE id=$1 AND role='super_admin' AND is_active AND deleted_at IS NULL AND NOT coalesce(is_banned,false) FOR SHARE",[userId],'scope',403);
 need(userId!==o.buyer_user_id&&userId!==o.merchant_user_id,'scope',403);
}
async function reviewDispute({userId,orderId,decision}){
 gate();need(['authorize_return','dismiss'].includes(decision),'input',400);
 return withTransaction(pool,async db=>{
 const o=await one(db,'SELECT o.*,b.user_id merchant_user_id FROM hub_marketplace_orders o JOIN businesses b ON b.id=o.seller_business_id WHERE o.id=$1 FOR UPDATE OF o',[uuid(orderId)]);
 await independentAdmin(db,userId,o);need(o.state==='collected','state');
 const d=await one(db,"SELECT * FROM hub_marketplace_disputes WHERE order_id=$1 AND state='open' FOR UPDATE",[o.id],'dispute');
 const state=decision==='authorize_return'?'return_authorized':'dismissed';
 await db.query('UPDATE hub_marketplace_disputes SET state=$2,reviewed_by=$3,reviewed_at=NOW() WHERE order_id=$1',[o.id,state,userId]);
 if(state==='return_authorized')await db.query("UPDATE hub_marketplace_orders SET state='return_requested',updated_at=NOW() WHERE id=$1",[o.id]);
 return {id:o.id,state};
 },'hub_dispute_review');
}
async function listDisputes({userId}){
 gate();await one(pool,"SELECT id FROM users WHERE id=$1 AND role='super_admin' AND is_active AND deleted_at IS NULL AND NOT coalesce(is_banned,false)",[userId],'scope',403);
 return (await pool.query("SELECT d.order_id,d.reason_code,d.state,o.state order_state,o.total_minor,o.currency_code FROM hub_marketplace_disputes d JOIN hub_marketplace_orders o ON o.id=d.order_id ORDER BY d.created_at DESC LIMIT 100")).rows;
}
async function acceptReturn({userId,orderId,packageCode}){
 gate();
 return withTransaction(pool,async db=>{
 const o=await scoped(db,orderId,userId,'operator',true);need(o.state==='return_requested'&&o.return_shipment_id&&o.package_code===packageCode&&o.buyer_user_id!==userId&&o.merchant_user_id!==userId,'return');
 const s=await site(db,o.custody_id);
 await one(db,`SELECT id FROM logistics_shipments WHERE id=$1 AND hub_marketplace_return_order_id=$2 AND status='delivered' AND sender_user_id=$3 AND recipient_user_id=$4 AND dest_station_id=$5`,[o.return_shipment_id,o.id,o.buyer_user_id,o.merchant_user_id,s.origin_station_id],'return');
 // Returned packages stay out of sellable WMS stock until separate QA intake.
 await db.query("UPDATE hub_marketplace_orders SET state='return_received',updated_at=NOW() WHERE id=$1",[o.id]);
 return {id:o.id,state:'return_received'};
 },'hub_return_received');
}
async function refundReturn({userId,orderId,confirmed}){
 gate();need(confirmed===true,'terms',400);
 return withTransaction(pool,async db=>{
 const o=await one(db,'SELECT o.*,b.user_id merchant_user_id FROM hub_marketplace_orders o JOIN businesses b ON b.id=o.seller_business_id WHERE o.id=$1 FOR UPDATE OF o',[uuid(orderId)]);
 await independentAdmin(db,userId,o);need(o.state==='return_received'||o.state==='refunded','state');
 const d=await one(db,'SELECT * FROM hub_marketplace_disputes WHERE order_id=$1 FOR UPDATE',[o.id],'dispute');
 need(d.reviewed_by&&d.reviewed_by!==userId&&['return_authorized','refunded'].includes(d.state),'scope',403);
 if(o.state==='refunded')return {id:o.id,state:'refunded',replayed:true};
 await finance().cancelOrder(db,{orderId:o.id,custodyId:o.custody_id});
 await db.query("UPDATE hub_marketplace_orders SET state='refunded',updated_at=NOW() WHERE id=$1",[o.id]);await queueHubOrderNotice(db,o.id,'refunded');
 await db.query("UPDATE hub_marketplace_disputes SET state='refunded',refund_approved_by=$2 WHERE order_id=$1",[o.id,userId]);
 await db.query("UPDATE marketplace_orders SET status='refunded',refunded_at=NOW() WHERE id=$1",[o.canonical_marketplace_order_id]);
 return {id:o.id,state:'refunded'};
 },'hub_return_refund');
}

async function configureSite({userId,custodyId,originStationId,destinations,confirmed}){
 gate();need(confirmed===true&&Array.isArray(destinations)&&destinations.length>0&&destinations.length<=50,'input',400);
 return withTransaction(pool,async db=>{
  await one(db,"SELECT id FROM users WHERE id=$1 AND role='super_admin' AND is_active AND deleted_at IS NULL AND NOT coalesce(is_banned,false) FOR SHARE",[userId],'scope',403);
  const s=await one(db,"SELECT custody_id FROM hub_ops_sites WHERE custody_id=$1 AND enabled AND approved_at IS NOT NULL FOR SHARE",[uuid(custodyId)],'scope');
  const all=[uuid(originStationId),...destinations.map(d=>uuid(d.stationId))];
  need(new Set(all).size===all.length,'stations',400);
  for(const id of all){const st=await one(db,"SELECT s.* FROM credit_stations s JOIN users u ON u.id=s.owner_user_id AND u.is_active AND u.deleted_at IS NULL AND NOT coalesce(u.is_banned,false) WHERE s.id=$1 FOR SHARE OF s,u",[id],'station');need(gateStation(st),'station');}
  for(const d of destinations)integer(d.capacity,10000);
  // Changing a configured origin after accepted orders would reroute a
  // shipment. Fail closed rather than changing a previously agreed route.
  const prior=(await db.query('SELECT * FROM hub_commerce_sites WHERE custody_id=$1 FOR UPDATE',[s.custody_id])).rows[0];
  if(prior)need(prior.origin_station_id===originStationId,'origin_pinned');
  else await db.query('INSERT INTO hub_commerce_sites(custody_id,origin_station_id,enabled,approved_by,approved_at) VALUES($1,$2,true,$3,NOW())',[custodyId,originStationId,userId]);
  await db.query('UPDATE hub_commerce_sites SET enabled=true,approved_by=$2,approved_at=NOW() WHERE custody_id=$1',[custodyId,userId]);
  for(const d of destinations)await db.query('INSERT INTO hub_commerce_destinations(custody_id,station_id,shelf_capacity,enabled) VALUES($1,$2,$3,true) ON CONFLICT(custody_id,station_id) DO UPDATE SET shelf_capacity=excluded.shelf_capacity,enabled=true',[custodyId,d.stationId,d.capacity]);
  return {custodyId,enabled:true};
 },'hub_commerce_configuration');
}
async function grantCommerce({userId,custodyId,actorId,kind,enabled,confirmed}){
 gate();need(confirmed===true&&typeof enabled==='boolean'&&['merchant','operator'].includes(kind),'input',400);
 return withTransaction(pool,async db=>{
  await one(db,"SELECT id FROM users WHERE id=$1 AND role='super_admin' AND is_active AND deleted_at IS NULL AND NOT coalesce(is_banned,false) FOR SHARE",[userId],'scope',403);
  const s=await site(db,custodyId);await actor(db,actorId);
  if(kind==='merchant'){
   need(s.merchant_user_id===actorId,'scope',403);
   await one(db,'SELECT custody_id FROM wms_portal_grants WHERE custody_id=$1 AND user_id=$2 AND can_request',[custodyId,actorId],'grant');
   await db.query('INSERT INTO wms_commerce_grants(custody_id,user_id,can_bind) VALUES($1,$2,$3) ON CONFLICT(custody_id,user_id) DO UPDATE SET can_bind=excluded.can_bind',[custodyId,actorId,enabled]);
  }else{
   await one(db,'SELECT custody_id FROM wms_dispatch_grants WHERE custody_id=$1 AND user_id=$2 AND can_plan',[custodyId,actorId],'grant');
   await db.query('INSERT INTO wms_commerce_hold_grants(custody_id,user_id,can_prepare) VALUES($1,$2,$3) ON CONFLICT(custody_id,user_id) DO UPDATE SET can_prepare=excluded.can_prepare',[custodyId,actorId,enabled]);
  }
  return {custodyId,actorId,kind,enabled};
 },'hub_commerce_grant');
}
module.exports={reconcileExpiredReservations,cancelRequested,publish,getQuote,getStations,requestOrder,allocate,authorize,dispatch,listingOrders,quoteParcel,createParcel,assertParcelInTransaction,linkParcelInTransaction,assertHubIntakeInTransaction,shelve,confirmHubCollectionInTransaction,requestReturn,acceptReturn,reviewDispute,refundReturn,listDisputes,configureSite,grantCommerce};
