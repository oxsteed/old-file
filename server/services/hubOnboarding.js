'use strict';
const {withTransaction}=require('../utils/transaction');
const {uuid,shape}=require('./warehouseCustodyInput');
const AppError=require('../utils/appError');
const deny=(status=409)=>{throw new AppError('Hub onboarding unavailable',status,'hub_onboarding_refused')};
function integer(n){if(!Number.isSafeInteger(n)||n<1||n>2147483647)deny(400);return n;}
async function merchant(pool,actor){
 if(actor.country!=='HT')deny(404);
 return withTransaction(pool,async db=>{
  const {rows:businesses}=await db.query("SELECT id,business_name FROM businesses WHERE user_id=$1 AND is_active AND deleted_at IS NULL AND address_country='HT' ORDER BY id",[actor.userId]);
  const {rows:warehouses}=await db.query("SELECT DISTINCT w.id,w.name,w.code FROM warehouses w JOIN wms_capacity_resources r ON r.warehouse_id=w.id AND r.active JOIN wms_tenants t ON t.id=r.tenant_id AND t.active WHERE w.country='HT' AND w.is_active ORDER BY w.id");
  const {rows:requests}=await db.query("SELECT o.id,o.status,o.custody_id,o.warehouse_id,o.merchant_business_id,o.requested_at FROM hub_ops_onboarding o JOIN businesses b ON b.id=o.merchant_business_id WHERE b.user_id=$1 AND b.is_active AND b.deleted_at IS NULL ORDER BY o.requested_at DESC LIMIT 100",[actor.userId]);
  return {businesses,warehouses,requests};
 },'hub_onboarding_read');
}
async function request(pool,actor,body){
 if(actor.country!=='HT')deny(404);shape(body,['businessId','warehouseId','requestId']);
 const [b,w,key]=[integer(body.businessId),integer(body.warehouseId),uuid(body.requestId)];
 return withTransaction(pool,async db=>{
  const {rows:[business]}=await db.query("SELECT b.id FROM businesses b JOIN users u ON u.id=b.user_id WHERE b.id=$1 AND b.user_id=$2 AND b.is_active AND b.deleted_at IS NULL AND b.address_country='HT' AND u.is_active AND u.deleted_at IS NULL AND upper(trim(u.country))='HT' AND NOT coalesce(u.is_banned,false) AND NOT coalesce(u.is_restricted,false) AND NOT coalesce(u.is_suspended,false) FOR SHARE OF b,u",[b,actor.userId]);if(!business)deny(404);
  const {rows:[prior]}=await db.query("SELECT id,merchant_business_id,warehouse_id,requested_by,status FROM hub_ops_onboarding WHERE request_id=$1",[key]);
  if(prior){if(prior.requested_by!==actor.userId||prior.merchant_business_id!==b||prior.warehouse_id!==w)deny();return {id:prior.id,state:prior.status,replayed:true};}
  const {rows:[facility]}=await db.query("SELECT w.id FROM warehouses w WHERE w.id=$1 AND w.country='HT' AND w.is_active AND EXISTS(SELECT 1 FROM wms_capacity_resources r JOIN wms_tenants t ON t.id=r.tenant_id AND t.active WHERE r.warehouse_id=w.id AND r.active) FOR SHARE OF w",[w]);if(!facility)deny(404);
  const {rows:[row]}=await db.query("INSERT INTO hub_ops_onboarding(merchant_business_id,warehouse_id,requested_by,request_id) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id,status",[b,w,actor.userId,key]);if(!row)deny();return {id:row.id,state:row.status,replayed:false};
 },'hub_onboarding_request');
}
async function pending(pool){
 // List only candidates already physically provisioned for exact merchant,
 // warehouse and tenant. No fake resource creation or automatic grants.
 const {rows}=await pool.query(`SELECT o.id,b.business_name,w.name AS warehouse_name,o.requested_at,
  coalesce((SELECT jsonb_agg(c.id ORDER BY c.id) FROM wms_custodies c JOIN wms_clients cl ON cl.id=c.client_id AND cl.tenant_id=c.tenant_id JOIN wms_merchant_scopes m ON m.id=c.id WHERE cl.business_id=o.merchant_business_id AND c.warehouse_id=o.warehouse_id AND m.owner_id=o.requested_by AND m.country='HT' AND NOT EXISTS(SELECT 1 FROM hub_ops_sites h WHERE h.custody_id=c.id)),'[]') candidates
 FROM hub_ops_onboarding o JOIN businesses b ON b.id=o.merchant_business_id JOIN warehouses w ON w.id=o.warehouse_id WHERE o.status='pending' ORDER BY o.requested_at LIMIT 100`);
 return {requests:rows};
}
async function decide(pool,actor,id,body){
 uuid(id);shape(body,['decision','custodyId']);if(!['attach','reject'].includes(body.decision)||body.decision==='reject'&&body.custodyId!==null)deny(400);
 return withTransaction(pool,async db=>{
  const {rows:[r]}=await db.query("SELECT * FROM hub_ops_onboarding WHERE id=$1 FOR UPDATE",[id]);
  if(!r||r.status!=='pending'||r.requested_by===actor.userId)deny();
  let custody=null;
  if(body.decision==='attach'){
   custody=uuid(body.custodyId);
   const {rows:[site]}=await db.query(`SELECT c.id FROM wms_custodies c JOIN wms_clients cl ON cl.id=c.client_id AND cl.tenant_id=c.tenant_id
   JOIN wms_merchant_scopes m ON m.id=c.id JOIN businesses b ON b.id=cl.business_id
   WHERE c.id=$1 AND c.warehouse_id=$2 AND cl.business_id=$3 AND m.owner_id=$4 AND m.country='HT' AND b.address_country='HT'
     AND EXISTS(SELECT 1 FROM wms_portal_scopes p WHERE p.id=c.id AND p.owner_id=$4 AND p.can_request)
   FOR UPDATE OF c`,[custody,r.warehouse_id,r.merchant_business_id,r.requested_by]);if(!site)deny(404);
   // Provisioned linkage is deliberately PAUSED. Separate deployment/
   // operational readiness approval must verify role credentials, real site
   // grants/capacity/prices, independent quality and physical operations.
   await db.query('INSERT INTO hub_ops_sites(custody_id,enabled,approved_by,approved_at) VALUES($1,false,$2,clock_timestamp())',[custody,actor.userId]);
  }
  const state=body.decision==='attach'?'provisioned':'rejected';
  await db.query('UPDATE hub_ops_onboarding SET status=$2,approved_by=$3,decided_at=clock_timestamp(),custody_id=$4 WHERE id=$1',[id,state,actor.userId,custody]);
  return {id,state,custodyId:custody,enabled:false};
 },'hub_onboarding_review');
}
module.exports={merchant,request,pending,decide};
