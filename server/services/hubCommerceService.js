'use strict';
const pool=require('../db'),runtime=require('./hubCommerceRuntime'),{withTransaction}=require('../utils/transaction'),{AppError}=require('../middleware/errorHandler');
const {randomUUID,createHash}=require('node:crypto'),{quoteCheckoutTax}=require('./checkoutTaxEngine');
const bind=require('../staging/wms/commerceBindingRepository').bindCommerceProduct;
const offer=require('../staging/wms/commerceOfferRepository').draftCommerceOffer;
const hold=require('../staging/wms/commerceOrderHoldRepository').prepareCommerceOrderHold;
const outbound=require('./warehouseOutbound');
const {assertHubOperationsEnabled}=require('./hubOperationsGate');
const finance=()=>require('./hubFinanceService');
const {assertDispatched,assertReturnArrival,assertReturnReceipt}=require('./hubStationCustody');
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
async function station(db,siteId,stationId,lock=false){
 const st=await one(db,`SELECT s.* FROM hub_commerce_destinations d JOIN credit_stations s ON s.id=d.station_id JOIN users u ON u.id=s.owner_user_id AND u.is_active AND u.deleted_at IS NULL AND NOT coalesce(u.is_banned,false) WHERE d.custody_id=$1 AND d.station_id=$2 AND d.enabled${lock?' FOR SHARE OF d,s,u':''}`,[siteId,uuid(stationId)],'station');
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
// Legacy and WMS are intentionally mutually exclusive for the same
// business product ID. This reviewed bridge matches a separately-stocked
// alternative exact variant of the same merchant; never infer equivalence
// from a name, price or SKU alone.
async function bridgeTerms(db,{retailProductId,retailVariantId,hubProductId,hubVariantId}){
 const {rows}=await db.query(`SELECT r.id retail_product_id,r.name retail_name,rv.id retail_variant_id,rv.variant_name retail_variant_name,
   c.marketplace_product_id hub_product_id,h.name hub_name,c.variant_id hub_variant_id,hv.variant_name hub_variant_name,
   c.seller_business_id,c.merchant_user_id,c.custody_id,c.available
 FROM marketplace_products r JOIN business_products rp ON rp.id=r.business_product_id AND rp.business_id=r.source_business_id AND rp.is_active AND rp.deleted_at IS NULL
 JOIN business_product_variants rv ON rv.product_id=rp.id AND rv.id=$2
 JOIN hub_marketplace_catalog c ON c.seller_business_id=rp.business_id AND c.business_product_id<>rp.id AND c.marketplace_product_id=$3 AND c.variant_id=$4
 JOIN marketplace_products h ON h.id=c.marketplace_product_id AND h.source='hub_wms' AND h.is_active
 JOIN business_product_variants hv ON hv.id=c.variant_id
 WHERE r.id=$1 AND r.is_active AND r.source='business' LIMIT 2`,[uuid(retailProductId),uuid(retailVariantId),uuid(hubProductId),uuid(hubVariantId)]);
 need(rows.length===1,'retail_station_unavailable',409);return rows[0];
}
async function proposeRetailBridge({userId,retailProductId,retailVariantId,hubProductId,hubVariantId,requestId,confirmed}){
 gate();need(confirmed===true,'terms',400);
 return withTransaction(pool,async db=>{
  await actor(db,userId);const terms=await bridgeTerms(db,{retailProductId,retailVariantId,hubProductId,hubVariantId});
  need(terms.merchant_user_id===userId,'scope',403);const bridgeId=uuid(requestId);
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`hub-retail-bridge-request:${bridgeId}`]);
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`hub-retail-bridge:${retailProductId}:${retailVariantId}`]);
  const prior=(await db.query('SELECT * FROM marketplace_hub_variant_bridges WHERE id=$1',[bridgeId])).rows[0];
  if(prior){need(prior.merchant_approved_by===userId&&prior.retail_product_id===terms.retail_product_id&&prior.retail_variant_id===terms.retail_variant_id&&prior.hub_product_id===terms.hub_product_id&&prior.hub_variant_id===terms.hub_variant_id,'conflict');return {id:prior.id,status:prior.status,replayed:true};}
  const active=(await db.query("SELECT id FROM marketplace_hub_variant_bridges WHERE retail_product_id=$1 AND retail_variant_id=$2 AND status IN('proposed','approved')",[retailProductId,retailVariantId])).rows[0];need(!active,'retail_bridge_exists');
  await db.query('INSERT INTO marketplace_hub_variant_bridges(id,seller_business_id,retail_product_id,retail_variant_id,hub_product_id,hub_variant_id,merchant_approved_by) VALUES($1,$2,$3,$4,$5,$6,$7)',[bridgeId,terms.seller_business_id,terms.retail_product_id,terms.retail_variant_id,terms.hub_product_id,terms.hub_variant_id,userId]);
  return {id:bridgeId,status:'proposed'};
 },'hub_retail_bridge_propose');
}
async function listRetailBridges({userId,admin=false}){
 gate();if(admin)await one(pool,"SELECT id FROM users WHERE id=$1 AND role='super_admin' AND is_active AND deleted_at IS NULL AND NOT coalesce(is_banned,false)",[userId],'scope',403);else await actor(pool,userId);
 const {rows}=await pool.query(`SELECT l.id,l.status,l.retail_product_id,l.retail_variant_id,l.hub_product_id,l.hub_variant_id,
   r.name retail_name,rv.variant_name retail_variant_name,h.name hub_name,hv.variant_name hub_variant_name,b.business_name,
   l.merchant_approved_at,l.ops_approved_at,l.revoked_at FROM marketplace_hub_variant_bridges l
   JOIN businesses b ON b.id=l.seller_business_id JOIN marketplace_products r ON r.id=l.retail_product_id JOIN business_product_variants rv ON rv.id=l.retail_variant_id
   JOIN marketplace_products h ON h.id=l.hub_product_id JOIN business_product_variants hv ON hv.id=l.hub_variant_id
   WHERE $2::boolean OR b.user_id=$1 ORDER BY l.merchant_approved_at DESC,l.id DESC LIMIT 100`,[userId,admin]);
 return rows;
}
async function decideRetailBridge({userId,bridgeId,decision,confirmed,admin=false}){
 gate();need(confirmed===true&&['approved','revoked'].includes(decision),'terms',400);
 return withTransaction(pool,async db=>{
  if(admin)await one(db,"SELECT id FROM users WHERE id=$1 AND role='super_admin' AND is_active AND deleted_at IS NULL AND NOT coalesce(is_banned,false) FOR SHARE",[userId],'scope',403);else await actor(db,userId);
  const l=await one(db,'SELECT l.*,b.user_id merchant_user_id FROM marketplace_hub_variant_bridges l JOIN businesses b ON b.id=l.seller_business_id WHERE l.id=$1 FOR UPDATE OF l',[uuid(bridgeId)]);
  need(admin||l.merchant_user_id===userId,'scope',403);
  if(l.status===decision)return {id:l.id,status:l.status,replayed:true};
  if(decision==='approved'){
   need(admin&&l.status==='proposed'&&l.merchant_approved_by!==userId&&l.merchant_approved_by===l.merchant_user_id,'scope',403);
   const terms=await bridgeTerms(db,{retailProductId:l.retail_product_id,retailVariantId:l.retail_variant_id,hubProductId:l.hub_product_id,hubVariantId:l.hub_variant_id});
   need(terms.seller_business_id===l.seller_business_id&&terms.merchant_user_id===l.merchant_approved_by,'retail_station_unavailable');
   await db.query("UPDATE marketplace_hub_variant_bridges SET status='approved',ops_approved_by=$2,ops_approved_at=now() WHERE id=$1",[l.id,userId]);
  }else{
   need(l.status!=='revoked','state');await db.query("UPDATE marketplace_hub_variant_bridges SET status='revoked',revoked_by=$2,revoked_at=now() WHERE id=$1",[l.id,userId]);
  }
  return {id:l.id,status:decision};
 },'hub_retail_bridge_decide');
}
async function resolveRetailStationProduct(db,{userId,retailSourceProductId,retailVariantId,quantity,lock=false}){
 await actor(db,userId);integer(quantity,10000);
 const {rows}=await db.query(`SELECT c.marketplace_product_id,c.custody_id,c.variant_id,m.name AS product_name,c.seller_business_id,c.available,l.id AS bridge_id
 FROM marketplace_hub_variant_bridges l
 JOIN marketplace_products r ON r.id=l.retail_product_id AND r.source='business' AND r.is_active AND r.source_business_id=l.seller_business_id
 JOIN business_products rp ON rp.id=r.business_product_id AND rp.business_id=l.seller_business_id AND rp.is_active AND rp.deleted_at IS NULL
 JOIN business_product_variants rv ON rv.id=l.retail_variant_id AND rv.product_id=rp.id
 JOIN hub_marketplace_catalog c ON c.marketplace_product_id=l.hub_product_id AND c.seller_business_id=l.seller_business_id AND c.variant_id=l.hub_variant_id AND c.business_product_id<>rp.id AND c.merchant_user_id=l.merchant_approved_by
 JOIN marketplace_products m ON m.id=c.marketplace_product_id AND m.source='hub_wms' AND m.is_active
 WHERE l.retail_product_id=$1 AND l.retail_variant_id=$2 AND l.status='approved' AND c.merchant_user_id<>$3 AND c.available>=$4 LIMIT 2${lock?' FOR SHARE OF l':''}`,
 [uuid(retailSourceProductId),uuid(retailVariantId),userId,quantity]);
 need(rows.length===1,'retail_station_unavailable',409);
 return rows[0];
}
async function retailStationOptions({userId,productId,variantId,quantity}){
 gate();const p=await resolveRetailStationProduct(pool,{userId,retailSourceProductId:productId,retailVariantId:variantId,quantity});
 const stations=await getStations({userId,productId:p.marketplace_product_id});
 need(stations.length>0,'retail_station_unavailable');
 const box=await require('./oxsteedMailService').ownCheckoutBox(pool,userId);
 const ownBox=box&&stations.find(st=>st.id===box.station_id);
 return {productId:p.marketplace_product_id,productName:p.product_name,retailSourceProductId:productId,retailVariantId:variantId,retailBridgeId:p.bridge_id,
   quantity,currency:'HTG',stations,mailBoxStation:ownBox?{stationId:ownBox.id,name:ownBox.name,revision:box.revision}:null};
}
async function quoteTerms(db,{productId,stationId,quantity,userId,retailSourceProductId,retailVariantId,retailBridgeId,mailBoxPickup=false,mailBoxRevision}){
 await actor(db,userId);integer(quantity,10000);
 need((retailSourceProductId==null)===(retailVariantId==null)&&(retailSourceProductId==null)===(retailBridgeId==null),'retail_source',400);
 if(retailSourceProductId!=null){const retail=await resolveRetailStationProduct(db,{userId,retailSourceProductId,retailVariantId,quantity,lock:true});need(retail.marketplace_product_id===uuid(productId)&&retail.bridge_id===uuid(retailBridgeId),'retail_station_unavailable');}
 need(mailBoxPickup===true||mailBoxPickup===false,'input',400);
 let box=null;
 if(mailBoxPickup){
   need(Number.isInteger(mailBoxRevision)&&mailBoxRevision>0,'mail_box_changed');
   box=await require('./oxsteedMailService').ownCheckoutBox(db,userId,{lock:true});
   need(box&&box.revision===mailBoxRevision&&box.station_id===uuid(stationId),'mail_box_changed');
 }else need(mailBoxRevision==null,'input',400);
 const p=await one(db,`SELECT c.*,m.name,b.business_name AS seller_name FROM hub_marketplace_catalog c JOIN marketplace_products m ON m.id=c.marketplace_product_id AND m.is_active AND m.source='hub_wms' JOIN businesses b ON b.id=c.seller_business_id WHERE c.marketplace_product_id=$1`,[uuid(productId)],'product');
 need(p.merchant_user_id!==userId&&BigInt(p.available)>=BigInt(quantity),'stock');
 const dest=await station(db,p.custody_id,stationId);
 const subtotal=Number(p.unit_minor)*quantity;integer(subtotal);
 const tax=quoteCheckoutTax({lines:[{amountCents:subtotal,sellerCountry:'HT',sellerTcaRegistered:p.tca_registered,isDigital:false}],destination:{country:'HT'}});
 need(tax.collectible&&!tax.isEstimate,'tax');
 const taxKeys=['version','kind','destinationCountry','destinationState','sellerCountries','rateBp','grossSubtotalCents','netSubtotalCents','promoDiscountCents','promoFundedBy','collectGross','reimbursedGrossCents','taxableBaseCents','taxCents','isEstimate','collectible','dutiesExcluded','mixedFranchise','hasDigital','bonusPaidMinor','bonusFundingSource','creditPaidMinor','creditFundingSource','tenderReducesTaxBase','lineBasesCents'];
 need(Object.keys(tax).length===taxKeys.length&&taxKeys.every(k=>Object.hasOwn(tax,k))&&tax.kind==='haiti_tca_domestic'&&tax.destinationCountry==='HT'&&tax.destinationState===null&&tax.sellerCountries.length===1&&tax.sellerCountries[0]==='HT'&&tax.lineBasesCents.length===1&&tax.lineBasesCents[0]===subtotal,'tax');
 const total=integer(subtotal+tax.taxCents);
 return {productId:p.marketplace_product_id,offerId:p.offer_id,custodyId:p.custody_id,sellerBusinessId:p.seller_business_id,sellerName:p.seller_name,skuId:p.sku_id,planId:p.plan_id,lot:p.lot,stationId:dest.id,stationName:dest.name,productName:p.name,quantity,unitMinor:Number(p.unit_minor),subtotalMinor:subtotal,taxMinor:tax.taxCents,taxSnapshot:tax,totalMinor:total,currency:'HTG',shippingMinor:0,...(retailSourceProductId?{retailSourceProductId:uuid(retailSourceProductId),retailVariantId:uuid(retailVariantId),retailBridgeId:uuid(retailBridgeId)}:{}),...(box?{mailBoxPickup:true,mailBoxRevision:box.revision,mailBoxId:box.id}:{})};
}
const publicQuote=q=>{const {skuId,planId,mailBoxId,...visible}=q;return visible;};
async function getQuote(args){gate();return publicQuote(await quoteTerms(pool,args));}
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
async function createRequestedOrder(db,id,q){
  await db.query(`INSERT INTO hub_marketplace_orders(id,custody_id,buyer_user_id,seller_business_id,marketplace_product_id,offer_id,station_id,quantity,unit_minor,tax_minor,tax_snapshot,total_minor,expires_at,state,retail_source_product_id,retail_source_variant_id,mail_box_id_snapshot,mail_box_revision_snapshot,retail_bridge_id_snapshot) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,NOW()+interval '24 hours','requested',$13,$14,$15,$16,$17)`,[id,q.custodyId,q.buyerUserId,q.sellerBusinessId,q.productId,q.offerId,q.stationId,q.quantity,q.unitMinor,q.taxMinor,JSON.stringify(q.taxSnapshot),q.totalMinor,q.retailSourceProductId||null,q.retailVariantId||null,q.mailBoxId||null,q.mailBoxRevision||null,q.retailBridgeId||null]);
  const m=await one(db,`INSERT INTO marketplace_orders(customer_id,total_cents,subtotal_cents,tax_cents,shipping_cents,currency_code,status,payment_method,fulfillment_method,tax_snapshot,hub_marketplace_order_id) VALUES($1,$2,$3,$4,0,'HTG','pending','hub_credit_hold','pickup',$5,$6) RETURNING id`,[q.buyerUserId,q.totalMinor,q.subtotalMinor,q.taxMinor,JSON.stringify(q.taxSnapshot),id]);
  await db.query('INSERT INTO marketplace_order_items(order_id,product_id,quantity,unit_price_cents,total_price_cents) VALUES($1,$2,$3,$4,$5)',[m.id,q.productId,q.quantity,q.unitMinor,q.subtotalMinor]);
  await db.query('UPDATE hub_marketplace_orders SET canonical_marketplace_order_id=$2 WHERE id=$1',[id,m.id]);
  await queueHubOrderNotice(db,id,'requested');
  return {id,state:'requested'};
}
async function requestOrder({userId,requestId,productId,stationId,quantity,offerId,totalMinor,confirmed,retailSourceProductId,retailVariantId,retailBridgeId,mailBoxPickup=false,mailBoxRevision}){
 gate();const id=uuid(requestId);need(confirmed===true,'terms',400);
 return withTransaction(pool,async db=>{
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`hub-order:${id}`]);
  const prior=(await db.query('SELECT * FROM hub_marketplace_orders WHERE id=$1',[id])).rows[0];
  if(prior){need(prior.buyer_user_id===userId&&prior.marketplace_product_id===productId&&prior.station_id===stationId&&prior.offer_id===offerId&&prior.quantity===quantity&&Number(prior.total_minor)===totalMinor&&(prior.retail_source_product_id||null)===(retailSourceProductId||null)&&(prior.retail_source_variant_id||null)===(retailVariantId||null)&&(prior.retail_bridge_id_snapshot||null)===(retailBridgeId||null)&&Boolean(prior.mail_box_id_snapshot)===mailBoxPickup&&(prior.mail_box_revision_snapshot||null)===(mailBoxRevision||null),'conflict');return {id,state:prior.state,replayed:true};}
  const q=await quoteTerms(db,{productId,stationId,quantity,userId,retailSourceProductId,retailVariantId,retailBridgeId,mailBoxPickup,mailBoxRevision});
  need(q.offerId===offerId&&q.totalMinor===totalMinor,'quote');
  return createRequestedOrder(db,id,{...q,buyerUserId:userId});
 },'hub_marketplace_order_request');
}
const GROUP_LIMIT=12;
function normalizeGroupItems(items){
 need(Array.isArray(items)&&items.length>=2&&items.length<=GROUP_LIMIT,'group_items',400);
 const seen=new Set();
 return items.map(item=>{
  need(item&&typeof item==='object'&&!Array.isArray(item)&&Object.keys(item).length===3&&['productId','stationId','quantity'].every(k=>Object.hasOwn(item,k)),'group_items',400);
  const productId=uuid(item.productId),stationId=uuid(item.stationId),quantity=integer(item.quantity,10000);
  need(!seen.has(productId),'group_duplicate',400);seen.add(productId);
  return {productId,stationId,quantity};
 });
}
const groupFingerprint=quotes=>createHash('sha256').update(JSON.stringify(quotes.map(q=>[
 q.productId,q.offerId,q.custodyId,q.sellerBusinessId,q.sellerName,q.skuId,q.planId,q.lot,q.stationId,q.stationName,q.productName,
 q.quantity,q.unitMinor,q.subtotalMinor,q.taxMinor,q.taxSnapshot,q.totalMinor,q.currency,q.shippingMinor
 ]))).digest('hex');
async function quoteGroupTerms(db,userId,items){
 const quotes=[],stock=new Set();
 for(const item of items){
  const q=await quoteTerms(db,{...item,userId});
  const stockKey=JSON.stringify([q.custodyId,q.skuId,q.lot]);
  need(!stock.has(stockKey),'group_duplicate',400);stock.add(stockKey);quotes.push(q);
 }
 const subtotalMinor=quotes.reduce((n,q)=>n+q.subtotalMinor,0),taxMinor=quotes.reduce((n,q)=>n+q.taxMinor,0),totalMinor=subtotalMinor+taxMinor;
 need(Number.isSafeInteger(totalMinor)&&totalMinor>0&&totalMinor<=GROUP_LIMIT*2147483647,'group_amount',400);
 return {splitMode:'per_listing',currency:'HTG',items:quotes,subtotalMinor,taxMinor,totalMinor,quoteFingerprint:groupFingerprint(quotes)};
}
async function getGroupQuote({userId,items}){gate();const q=await quoteGroupTerms(pool,userId,normalizeGroupItems(items));return {...q,items:q.items.map(publicQuote)};}
async function groupDetail(db,userId,groupId){
 const g=await one(db,'SELECT id,buyer_user_id,split_mode,currency_code,item_count,subtotal_minor,tax_minor,total_minor,created_at FROM hub_marketplace_checkout_groups WHERE id=$1 AND buyer_user_id=$2',[groupId,userId],'group');
 const {rows}=await db.query(`SELECT i.position,o.id,o.state,o.marketplace_product_id AS "productId",o.offer_id AS "offerId",o.station_id AS "stationId",
 o.seller_business_id AS "sellerBusinessId",b.business_name AS "sellerName",m.name AS "productName",s.name AS "stationName",l.lot,
 o.quantity,o.unit_minor AS "unitMinor",o.tax_minor AS "taxMinor",o.total_minor AS "totalMinor",o.expires_at AS "expiresAt",
 o.shipment_id AS "shipmentId",o.return_shipment_id AS "returnShipmentId",d.state AS "disputeState",
 CASE WHEN f.order_id IS NULL THEN CASE WHEN o.state IN('requested','allocated','cancelled') THEN 'not_authorized' ELSE 'review_required' END
 WHEN NOT coalesce(f.custody_id=o.custody_id AND f.buyer_user_id=o.buyer_user_id AND f.seller_business_id=o.seller_business_id AND f.amount_minor=o.total_minor AND f.currency_code='HTG'
 AND h.customer_id=o.buyer_user_id AND h.amount_cents=o.total_minor AND h.currency_code='HTG' AND h.reference_type='hub_marketplace_order' AND h.reference_id=o.id::text
 AND cp.partner_id=h.partner_id AND cp.business_id=o.seller_business_id AND cp.participant_type='product_seller',false) THEN 'review_required'
 WHEN f.state='held' AND o.state IN('funds_held','picking','picked','packed','staged','shipped','at_station') THEN
  CASE WHEN h.status='active' AND h.expires_at>clock_timestamp() THEN 'held'
       WHEN h.status IN('active','expired','released') THEN 'authorization_expired' ELSE 'review_required' END
 WHEN f.state IN('released','expired') AND h.status IN('released','expired') THEN CASE WHEN o.state='cancelled' THEN 'released' ELSE 'authorization_expired' END
 WHEN f.state IN('captured','refunded') AND h.status='captured' AND h.captured_transaction_id=f.purchase_id
 AND tx.id=f.purchase_id AND tx.status='posted' AND tx.transaction_type='purchase' AND tx.currency_code='HTG' AND tx.amount_cents=o.total_minor
 AND tx.reference_type='hub_marketplace_order' AND tx.reference_id=o.id::text AND tx.debit_account_id=h.account_id AND tx.partner_id=h.partner_id AND tx.agreement_id=h.agreement_id
 AND refunds.valid AND refunds.total<=o.total_minor THEN
  CASE WHEN refunds.total=o.total_minor AND (f.state='captured' OR refunds.linked) THEN 'refunded'
       WHEN f.state='refunded' THEN 'review_required' WHEN refunds.total>0 THEN 'partial_refund' ELSE 'paid' END
 ELSE 'review_required' END AS "paymentState", refunds.total AS "refundProofMinor"
 FROM hub_marketplace_checkout_group_items i JOIN hub_marketplace_orders o ON o.id=i.order_id
 JOIN marketplace_products m ON m.id=o.marketplace_product_id JOIN hub_marketplace_listings l ON l.marketplace_product_id=o.marketplace_product_id AND l.offer_id=o.offer_id JOIN businesses b ON b.id=o.seller_business_id JOIN credit_stations s ON s.id=o.station_id LEFT JOIN hub_marketplace_disputes d ON d.order_id=o.id
 LEFT JOIN LATERAL (SELECT * FROM hub_financial_orders f WHERE f.order_id=o.id ORDER BY f.attempt DESC LIMIT 1) f ON true
 LEFT JOIN oxsteed_credit_holds h ON h.id=f.hold_id LEFT JOIN credit_participants cp ON cp.id::text=h.metadata->>'participantId'
 LEFT JOIN oxsteed_credit_transactions tx ON tx.id=f.purchase_id
 LEFT JOIN LATERAL (SELECT coalesce(sum(r.amount_cents),0) total,coalesce(bool_and(r.currency_code=tx.currency_code AND r.debit_account_id=tx.credit_account_id AND r.credit_account_id=tx.debit_account_id AND r.partner_id IS NOT DISTINCT FROM tx.partner_id),true) valid,
 coalesce(bool_or(r.id=f.refund_id),false) linked FROM oxsteed_credit_transactions r WHERE r.transaction_type='refund' AND r.status='posted' AND r.reference_type='oxsteed_credit_purchase' AND r.reference_id=tx.id::text) refunds ON true
 WHERE i.group_id=$1 AND o.buyer_user_id=$2 ORDER BY i.position`,[g.id,userId]);need(rows.length===g.item_count,'group');
 return {id:g.id,splitMode:g.split_mode,currency:g.currency_code,itemCount:g.item_count,subtotalMinor:Number(g.subtotal_minor),taxMinor:Number(g.tax_minor),
 totalMinor:Number(g.total_minor),createdAt:g.created_at,orders:rows.map(r=>{
  const {refundProofMinor,...o}=r,totalMinor=Number(o.totalMinor),unknown=o.paymentState==='review_required';
  const posted=['paid','partial_refund','refunded'].includes(o.paymentState);
  return {...o,unitMinor:Number(o.unitMinor),taxMinor:Number(o.taxMinor),totalMinor,heldMinor:unknown?null:o.paymentState==='held'?totalMinor:0,
   paidMinor:unknown?null:posted?totalMinor:0,refundedMinor:unknown?null:posted?Number(refundProofMinor):0};
 })};
}
async function getGroup({userId,groupId}){gate();await actor(pool,userId);return groupDetail(pool,userId,uuid(groupId));}
async function listGroups({userId,beforeGroupId}){
 gate();await actor(pool,userId);
 // Cursor timestamps never round-trip through JS Date (microsecond precision).
 // Resolve the immutable cursor in the buyer's own scope before paging.
 const before=beforeGroupId===undefined?null:uuid(beforeGroupId);
 if(before)await one(pool,'SELECT id FROM hub_marketplace_checkout_groups WHERE buyer_user_id=$1 AND id=$2',[userId,before],'group');
 const {rows}=await pool.query(`SELECT g.id FROM hub_marketplace_checkout_groups g WHERE g.buyer_user_id=$1
 AND ($2::uuid IS NULL OR (g.created_at,g.id)<(SELECT c.created_at,c.id FROM hub_marketplace_checkout_groups c WHERE c.buyer_user_id=$1 AND c.id=$2))
 ORDER BY g.created_at DESC,g.id DESC LIMIT 20`,[userId,before]);
 const groups=[];for(const r of rows)groups.push(await groupDetail(pool,userId,r.id));return groups;
}
async function requestGroup({userId,requestId,items,quoteFingerprint,totalMinor,currency,splitMode,confirmed}){
 gate();const gid=uuid(requestId),normalized=normalizeGroupItems(items);
 need(confirmed===true&&currency==='HTG'&&splitMode==='per_listing'&&typeof quoteFingerprint==='string'&&/^[a-f0-9]{64}$/.test(quoteFingerprint)
 &&Number.isSafeInteger(totalMinor)&&totalMinor>0,'group_terms',400);
 return withTransaction(pool,async db=>{
  await actor(db,userId);
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`hub-group:${gid}`]);
  const prior=(await db.query('SELECT * FROM hub_marketplace_checkout_groups WHERE id=$1',[gid])).rows[0];
  if(prior){
   need(prior.buyer_user_id===userId,'group',404);
   need(prior.split_mode===splitMode&&prior.currency_code===currency&&Number(prior.total_minor)===totalMinor&&Buffer.from(prior.quote_fingerprint).equals(Buffer.from(quoteFingerprint,'hex')),'group_conflict');
   const detail=await groupDetail(db,userId,gid);
   need(detail.orders.length===normalized.length&&detail.orders.every((o,i)=>o.productId===normalized[i].productId&&o.stationId===normalized[i].stationId&&o.quantity===normalized[i].quantity),'group_conflict');
   return {...detail,replayed:true};
  }
  // Revalidate every distinct current listing/lot/Station/tax quote BEFORE
  // any order request. This transaction is an all-or-nothing intent only.
  // WMS allocation and Credit authorization occur per child later.
  const q=await quoteGroupTerms(db,userId,normalized);
  need(q.totalMinor===totalMinor&&q.quoteFingerprint===quoteFingerprint,'group_quote');
  await db.query('INSERT INTO hub_marketplace_checkout_groups(id,buyer_user_id,item_count,subtotal_minor,tax_minor,total_minor,quote_fingerprint) VALUES($1,$2,$3,$4,$5,$6,$7)',[gid,userId,q.items.length,q.subtotalMinor,q.taxMinor,q.totalMinor,Buffer.from(q.quoteFingerprint,'hex')]);
  for(const [i,item] of q.items.entries()){
   const orderId=randomUUID();
   await createRequestedOrder(db,orderId,{...item,buyerUserId:userId});
   await db.query('INSERT INTO hub_marketplace_checkout_group_items(group_id,order_id,marketplace_product_id,position) VALUES($1,$2,$3,$4)',[gid,orderId,item.productId,i+1]);
  }
  return {...await groupDetail(db,userId,gid),replayed:false};
 },'hub_marketplace_group_request');
}
async function recheckUnfundedChoice(db,o){
 if(o.retail_bridge_id_snapshot){
  const link=await one(db,"SELECT * FROM marketplace_hub_variant_bridges WHERE id=$1 AND status='approved' FOR SHARE",[o.retail_bridge_id_snapshot],'retail_station_unavailable',409);
  need(link.retail_product_id===o.retail_source_product_id&&link.retail_variant_id===o.retail_source_variant_id&&link.hub_product_id===o.marketplace_product_id&&link.seller_business_id===o.seller_business_id,'retail_station_unavailable');
  const terms=await bridgeTerms(db,{retailProductId:link.retail_product_id,retailVariantId:link.retail_variant_id,hubProductId:link.hub_product_id,hubVariantId:link.hub_variant_id});
  need(terms.merchant_user_id===link.merchant_approved_by&&terms.custody_id===o.custody_id,'retail_station_unavailable');
  await one(db,'SELECT * FROM hub_marketplace_catalog WHERE marketplace_product_id=$1 AND offer_id=$2',[o.marketplace_product_id,o.offer_id],'quote');
 }
 if(o.mail_box_id_snapshot){
  const box=await require('./oxsteedMailService').ownCheckoutBox(db,o.buyer_user_id,{lock:true});
  need(box&&box.id===o.mail_box_id_snapshot&&box.revision===o.mail_box_revision_snapshot&&box.station_id===o.station_id,'mail_box_changed');
 }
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
  if(!recovered){await recheckUnfundedChoice(db,o);need(BigInt(c.available)>=BigInt(o.quantity),'stock');}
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
 if(!renew&&o.state==='allocated')await recheckUnfundedChoice(db,o);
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
async function listingOrders({userId,orderId}){
 gate();await actor(pool,userId);
 const {rows}=await pool.query(`SELECT o.id,o.state,o.quantity,o.unit_minor,o.tax_minor,o.total_minor,o.expires_at,o.station_id,o.marketplace_product_id,p.name product_name,s.name station_name,o.buyer_user_id=$1 AS mine,b.user_id=$1 AS merchant,EXISTS(SELECT 1 FROM wms_assignments a WHERE a.custody_id=o.custody_id AND a.user_id=$1) AS operator_role,st.owner_user_id=$1 AS station_clerk,
 (o.buyer_user_id=$1 AND o.state='requested' AND o.allocation_actor_id IS NULL AND o.wms_order_id IS NULL AND o.shipment_id IS NULL
 AND NOT EXISTS(SELECT 1 FROM wms_commerce_order_holds h WHERE h.custody_id=o.custody_id AND h.request_id=o.id)
 AND NOT EXISTS(SELECT 1 FROM hub_financial_orders f WHERE f.order_id=o.id)
 AND NOT EXISTS(SELECT 1 FROM hub_marketplace_dispatch_permits p WHERE p.order_id=o.id)) AS can_cancel_request,
 CASE WHEN o.buyer_user_id=$1 THEN gi.group_id END AS checkout_group_id,
 o.shipment_id,o.return_shipment_id,d.state dispute_state,o.canonical_marketplace_order_id,(o.mail_box_id_snapshot IS NOT NULL) AS mail_box_pickup,(o.retail_source_product_id IS NOT NULL) AS retail_source,CASE WHEN b.user_id=$1 OR st.owner_user_id=$1 OR a.user_id IS NOT NULL THEN o.package_code END AS package_code,
 CASE WHEN a.user_id IS NOT NULL THEN w.task_id END AS task_id,CASE WHEN a.user_id IS NOT NULL THEN w.path END AS path,CASE WHEN a.user_id IS NOT NULL THEN w.lot END AS lot,CASE WHEN a.user_id IS NOT NULL THEN w.pick_units END AS pick_units
 FROM hub_marketplace_orders o JOIN businesses b ON b.id=o.seller_business_id JOIN marketplace_products p ON p.id=o.marketplace_product_id JOIN credit_stations s ON s.id=o.station_id JOIN credit_stations st ON st.id=o.station_id
 LEFT JOIN hub_marketplace_disputes d ON d.order_id=o.id
 LEFT JOIN hub_marketplace_checkout_group_items gi ON gi.order_id=o.id
 LEFT JOIN wms_assignments a ON a.custody_id=o.custody_id AND a.user_id=$1
 LEFT JOIN LATERAL (SELECT id task_id,path,lot,units::text pick_units FROM wms_next_pick WHERE order_id=o.wms_order_id LIMIT 1) w ON true
 WHERE (($2::uuid IS NULL AND (o.buyer_user_id=$1 OR b.user_id=$1 OR st.owner_user_id=$1 OR EXISTS(SELECT 1 FROM wms_assignments a WHERE a.custody_id=o.custody_id AND a.user_id=$1))) OR ($2::uuid IS NOT NULL AND o.id=$2 AND o.buyer_user_id=$1))
 ORDER BY o.created_at DESC LIMIT 100`,[userId,orderId==null?null:uuid(orderId)]);
 return rows;
}
async function parcelDraft({userId,orderId,weightGrams,reverse=false,allowReplay=false}){
 gate();integer(weightGrams,500000);
 const o=await scoped(pool,orderId,userId,reverse?'buyer':'merchant');
 const s=await site(pool,o.custody_id);await station(pool,o.custody_id,o.station_id);
 need((allowReplay&&(reverse?o.return_shipment_id:o.shipment_id))||(reverse?o.state==='return_requested':o.state==='packed'||o.state==='staged'),'state');
 const draft={hubOrderId:o.id,hubReturn:reverse,senderUserId:userId,recipientUserId:reverse?o.merchant_user_id:o.buyer_user_id,recipientName:'Hub order recipient',
 originStationId:reverse?o.station_id:s.origin_station_id,destStationId:reverse?s.origin_station_id:o.station_id,
 weightGrams,declaredValueMinor:Number(o.total_minor),currency:'HTG',serviceType:'station_station',contentsCategory:'merchant_stock',paymentMode:'credit_escrow',insurance:true};
 if(!reverse&&o.mail_box_id_snapshot){
  const mail=require('./oxsteedMailService');
  if(!(allowReplay&&o.shipment_id)){
   const box=await mail.ownCheckoutBox(pool,o.buyer_user_id);
   need(box&&box.id===o.mail_box_id_snapshot&&box.revision===o.mail_box_revision_snapshot&&box.station_id===o.station_id,'mail_box_changed');
  }
  Object.assign(draft,{mailBoxCode:mail.codeFor(o.mail_box_id_snapshot),mailBoxRevision:o.mail_box_revision_snapshot,mailDeliveryMode:'station'});
 }
 return draft;
}
async function quoteParcel(args){const d=await parcelDraft(args);const q=await logistics().quote(d,args.userId);need(q.distanceKnown&&q.currency==='HTG','quote');return {totalMinor:q.totalMinor,currency:q.currency,...(q.mailBox?{mailQuoteHash:q.mailBox.quoteHash,mailBoxRevision:q.mailBox.revision}: {})};}
async function createParcel({userId,orderId,weightGrams,reverse=false,expectedMinor,confirmed,mailQuoteHash,mailBoxRevision}){
 gate();integer(expectedMinor);need(confirmed===true,'terms',400);
 const d=await parcelDraft({userId,orderId,weightGrams,reverse,allowReplay:true});
 if(d.mailBoxCode){need(typeof mailQuoteHash==='string'&&/^[a-f0-9]{64}$/.test(mailQuoteHash)&&mailBoxRevision===d.mailBoxRevision,'quote');d.mailQuoteHash=mailQuoteHash;}
 else need(mailQuoteHash==null&&mailBoxRevision==null,'quote');
 return logistics().createShipment({...d,hubExpectedMinor:expectedMinor,hubConfirmed:true,idempotencyKey:`hub-${reverse?'return':'ship'}:${orderId}`,prohibitedAttested:true});
}
// Called only inside the canonical parcel-create transaction. HTTP callers
// cannot forge linkage, parties, route, amount, idempotency or state.
async function assertParcelInTransaction(db,{senderUserId,input,quote,existing}){
 gate();const reverse=input.hubReturn===true;
 const o=await scoped(db,input.hubOrderId,senderUserId,reverse?'buyer':'merchant',true);
 const s=await site(db,o.custody_id);await station(db,o.custody_id,o.station_id);
 const addressed=!reverse&&Boolean(o.mail_box_id_snapshot);
 const recipientId=reverse?o.merchant_user_id:o.buyer_user_id,destId=reverse?s.origin_station_id:o.station_id;
 need(input.idempotencyKey===`hub-${reverse?'return':'ship'}:${o.id}`&&input.currency==='HTG'&&input.serviceType==='station_station'&&input.paymentMode==='credit_escrow'&&input.originStationId===(reverse?o.station_id:s.origin_station_id)&&input.hubConfirmed===true&&input.prohibitedAttested===true&&input.declaredValueMinor===Number(o.total_minor),'shipment',403);
 if(addressed){
  const mail=require('./oxsteedMailService');
  need(input.mailBoxCode&&mail.idFor(input.mailBoxCode)===o.mail_box_id_snapshot&&input.mailBoxRevision===o.mail_box_revision_snapshot&&(input.mailDeliveryMode||'station')==='station','shipment',403);
  if(existing)need(existing.mail_box_id===o.mail_box_id_snapshot&&existing.dest_station_id===destId&&existing.recipient_user_id===recipientId,'shipment');
  else {
   const box=await mail.ownCheckoutBox(db,o.buyer_user_id,{lock:true});
   need(box&&box.id===o.mail_box_id_snapshot&&box.revision===o.mail_box_revision_snapshot&&box.station_id===destId&&input.recipientUserId===recipientId,'mail_box_changed');
  }
 }else need(input.mailBoxCode==null&&input.recipientUserId===recipientId&&input.destStationId===destId,'shipment',403);
 if(existing){need((reverse?o.return_shipment_id:o.shipment_id)===existing.id,'shipment');return;}
 need(reverse?o.state==='return_requested'&&!o.return_shipment_id:['packed','staged'].includes(o.state)&&!o.shipment_id,'state');
 need(Number.isSafeInteger(input.hubExpectedMinor)&&input.hubExpectedMinor===quote.totalMinor,'quote');
}
async function linkParcelInTransaction(db,{orderId,shipmentId,reverse}){await db.query(`UPDATE hub_marketplace_orders SET ${reverse?'return_shipment_id':'shipment_id'}=$2,updated_at=NOW() WHERE id=$1`,[orderId,shipmentId]);}
async function shelve({userId,orderId,shelfCode,packageCode}){
 gate();need(typeof shelfCode==='string'&&/^[A-Za-z0-9_|.-]{1,80}$/.test(shelfCode),'input',400);
 return withTransaction(pool,async db=>{
 await actor(db,userId);
 // Same lock order as parcel intake/delivery. Recheck the binding on both
 // locked rows, even on retry after a lost response.
 const parcel=await one(db,`SELECT s.* FROM logistics_shipments s
   JOIN hub_marketplace_orders o ON o.id=s.hub_marketplace_order_id AND o.shipment_id=s.id
   WHERE o.id=$1 FOR UPDATE OF s`,[uuid(orderId)],'shipment');
 const o=await one(db,'SELECT * FROM hub_marketplace_orders WHERE id=$1 FOR UPDATE',[orderId]);
 const dest=await station(db,o.custody_id,o.station_id,true);need(dest.owner_user_id===userId,'scope',403);
 need(['shipped','at_station'].includes(o.state)&&o.package_code===packageCode,'package');
 await assertDispatched(db,o,parcel,{arrival:true});
 if(o.state==='at_station'){
  await one(db,`SELECT order_id FROM hub_marketplace_shelves
    WHERE order_id=$1 AND custody_id=$2 AND station_id=$3 AND shelf_code=$4
      AND clerk_user_id=$5 AND released_at IS NULL FOR UPDATE`,
    [o.id,o.custody_id,o.station_id,shelfCode,userId],'shelf_conflict',409);
  return {id:o.id,state:'at_station',shipmentId:parcel.id,replayed:true};
 }
 await db.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`hub-shelf:${o.station_id}`]);
 const cap=await one(db,`SELECT shelf_capacity,(SELECT count(*) FROM hub_marketplace_shelves WHERE station_id=$2 AND released_at IS NULL) n FROM hub_commerce_destinations WHERE custody_id=$1 AND station_id=$2 AND enabled`,[o.custody_id,o.station_id]);
 need(Number(cap.n)<cap.shelf_capacity,'capacity');
 need(!(await db.query('SELECT 1 FROM hub_marketplace_shelves WHERE station_id=$1 AND shelf_code=$2 AND released_at IS NULL',[o.station_id,shelfCode])).rows.length,'shelf_conflict');
 await db.query('INSERT INTO hub_marketplace_shelves(order_id,custody_id,station_id,shelf_code,clerk_user_id) VALUES($1,$2,$3,$4,$5)',[o.id,o.custody_id,o.station_id,shelfCode,userId]);
 await db.query("UPDATE hub_marketplace_orders SET state='at_station',updated_at=NOW() WHERE id=$1",[o.id]);await queueHubOrderNotice(db,o.id,'at_station');return {id:o.id,state:'at_station',shipmentId:parcel.id};
 },'hub_station_shelve');
}
// Only canonical parcel delivery after its PIN verification may capture the
// buyer's exact live authorized hold. Rollback covers both parcel and Credit.
async function assertHubIntakeInTransaction(db,shipment){
 const o=await one(db,'SELECT * FROM hub_marketplace_orders WHERE id=$1 FOR SHARE',[shipment.hub_marketplace_order_id]);need(o.state==='shipped'&&o.shipment_id===shipment.id,'dispatch');
 await assertDispatched(db,o,shipment);
}
async function confirmHubCollectionInTransaction(db,shipment,userId){
 if(!shipment.hub_marketplace_order_id)return;
 const o=await one(db,'SELECT * FROM hub_marketplace_orders WHERE id=$1 FOR UPDATE',[shipment.hub_marketplace_order_id]);
 need(o.shipment_id===shipment.id&&o.buyer_user_id===shipment.recipient_user_id&&o.station_id===shipment.dest_station_id&&o.state==='at_station'&&shipment.status==='at_dest_station'&&shipment.dest_owner_id===userId&&userId!==o.buyer_user_id,'pickup',403);
 await actor(db,userId);
 const dest=await station(db,o.custody_id,o.station_id,true);
 need(dest.owner_user_id===userId,'scope',403);
 await assertDispatched(db,o,shipment,{arrival:true});
 await one(db,`SELECT order_id FROM hub_marketplace_shelves WHERE order_id=$1 AND custody_id=$2
    AND station_id=$3 AND released_at IS NULL FOR UPDATE`,[o.id,o.custody_id,o.station_id],'shelf',409);
 const result=await finance().collectOrder(db,{orderId:o.id,custodyId:o.custody_id,shipmentId:shipment.id});
 await db.query("UPDATE hub_marketplace_orders SET state='collected',updated_at=NOW() WHERE id=$1",[o.id]);await queueHubOrderNotice(db,o.id,'collected');
 await one(db,'UPDATE hub_marketplace_shelves SET released_at=NOW() WHERE order_id=$1 AND released_at IS NULL RETURNING order_id',[o.id],'shelf');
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
// Canonical reverse-parcel delivery already holds the shipment row. Lock
// the order second and require the exact independent active origin clerk
// before either freight escrow or the delivered transition can commit.
async function confirmHubReturnDeliveryInTransaction(db,shipment,userId){
 const o=await one(db,`SELECT o.*,b.user_id merchant_user_id FROM hub_marketplace_orders o
   JOIN businesses b ON b.id=o.seller_business_id WHERE o.id=$1 FOR UPDATE OF o`,
   [shipment.hub_marketplace_return_order_id],'return');
 need(o.state==='return_requested'&&shipment.dest_owner_id===userId&&
   userId!==o.buyer_user_id&&userId!==o.merchant_user_id&&userId!==shipment.driver_user_id,'return',403);
 await actor(db,userId);
 const s=await site(db,o.custody_id);
 const origin=await one(db,`SELECT st.* FROM credit_stations st JOIN users u ON u.id=st.owner_user_id
   AND u.is_active AND u.deleted_at IS NULL AND NOT coalesce(u.is_banned,false)
   WHERE st.id=$1 FOR SHARE OF st,u`,[s.origin_station_id],'station');
 need(gateStation(origin)&&origin.owner_user_id===userId,'scope',403);
 await assertReturnArrival(db,o,shipment,s.origin_station_id);
}
async function acceptReturn({userId,orderId,packageCode}){
 gate();
 return withTransaction(pool,async db=>{
 const o=await scoped(db,orderId,userId,'operator',true);need(o.state==='return_requested'&&o.return_shipment_id&&o.package_code===packageCode&&o.buyer_user_id!==userId&&o.merchant_user_id!==userId,'return');
 const s=await site(db,o.custody_id);
 await assertReturnReceipt(db,o,s.origin_station_id);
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
 await assertReturnReceipt(db,o,(await site(db,o.custody_id)).origin_station_id);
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
module.exports={proposeRetailBridge,listRetailBridges,decideRetailBridge,retailStationOptions,getGroupQuote,requestGroup,getGroup,listGroups,reconcileExpiredReservations,cancelRequested,publish,getQuote,getStations,requestOrder,allocate,authorize,dispatch,listingOrders,quoteParcel,createParcel,assertParcelInTransaction,linkParcelInTransaction,assertHubIntakeInTransaction,shelve,confirmHubCollectionInTransaction,confirmHubReturnDeliveryInTransaction,requestReturn,acceptReturn,reviewDispute,refundReturn,listDisputes,configureSite,grantCommerce};
