'use strict';

// Source-only operator preparation, not checkout. Existing WMS stock ledger
// holds exact demand in one transaction; no buyer, payment or sale is created.
const { createHash,randomUUID }=require('node:crypto');
const { shape,uuid,code,fail }=require('../../services/warehouseCustodyInput');
const { allocateCommerceHold }=require('./commerceHoldAllocator');

function normalize(actor,raw){
 shape(raw,['custodyId','productId','variantId','offerId','requestId','units','lot','serial']);
 if(typeof actor?.country!=='string'||!/^[A-Z]{2}$/.test(actor.country)||
    typeof raw.units!=='string'||!/^[1-9][0-9]{0,9}$/.test(raw.units)||BigInt(raw.units)>2147483647n)fail('request');
 const input={custodyId:uuid(raw.custodyId),productId:uuid(raw.productId),variantId:uuid(raw.variantId),offerId:uuid(raw.offerId),
    requestId:uuid(raw.requestId),units:raw.units,lot:raw.lot===null?null:code(raw.lot),serial:raw.serial===null?null:code(raw.serial)};
 if(input.serial!==null&&input.units!=='1')fail('request');
 return input;
}
async function prepareCommerceOrderHold(pool,actor,raw){
 const op=normalize(actor,raw),userId=uuid(actor.userId),fingerprint=createHash('sha256').update(JSON.stringify(op)).digest();
 const db=await pool.connect();
 try{
   await db.query('BEGIN ISOLATION LEVEL READ COMMITTED');
   const allowed=await db.query('SELECT wms_lock_commerce_hold($1,$2,$3) allowed',[op.custodyId,userId,actor.country]);
   if(allowed.rows[0]?.allowed!==true)fail('commerce_scope',404);
   const dto=(r,replayed)=>({orderId:r.order_id,orderCode:r.code,productId:r.business_product_id,variantId:r.variant_id,
     offerId:r.offer_id,units:r.units,currency:r.currency,decimals:r.decimals,unitMinor:r.unit_minor,
     state:r.state,replayed,checkoutEnabled:false,dispatchAuthorized:false});
   const stored=()=>db.query(`SELECT h.*,s.code,s.state,o.currency,o.decimals,o.unit_minor::text
     FROM wms_commerce_order_holds h JOIN wms_out_status s ON s.id=h.order_id AND s.custody_id=h.custody_id
     JOIN wms_commerce_offers o ON o.id=h.offer_id WHERE h.custody_id=$1 AND h.request_id=$2`,[op.custodyId,op.requestId]);
   const prior=await stored();
   if(prior.rowCount){
     const x=prior.rows[0];if(x.actor_id!==userId||!x.fingerprint.equals(fingerprint))fail('commerce_conflict',409);
     await db.query('COMMIT');return dto(x,true);
   }
   const source=await db.query(`SELECT b.sku_id,cl.business_id,c.id,c.warehouse_id,
      (SELECT max(version) FROM wms_policies WHERE custody_id=c.id) AS policy_version
      FROM wms_commerce_bindings b JOIN wms_commerce_offers o ON o.business_product_id=b.business_product_id
      JOIN wms_custodies c ON c.id=b.custody_id JOIN wms_clients cl ON cl.id=c.client_id
      WHERE b.custody_id=$1 AND b.business_product_id=$2 AND b.variant_id=$3 AND o.id=$4 AND b.country=$5`,
     [op.custodyId,op.productId,op.variantId,op.offerId,actor.country]);
   if(source.rowCount!==1)fail('commerce_scope',404);
   const scope={...source.rows[0],user_id:userId};if(!scope.policy_version)fail('commerce_changed',409);
   const order=randomUUID(),orderCode='H-'+order.toUpperCase(),command=randomUUID(),wave=randomUUID();
   await db.query(`INSERT INTO wms_operations(id,custody_id,actor_id,request_id,fingerprint,kind)
      VALUES($1,$2,$3,$4,$5,'out_import')`,[command,scope.id,userId,op.requestId,fingerprint]);
   await db.query(`INSERT INTO wms_out_orders(id,custody_id,import_id,code,policy_version,line_count)
      VALUES($1,$2,$3,$4,$5,1)`,[order,scope.id,command,orderCode,scope.policy_version]);
   await db.query(`INSERT INTO wms_commerce_order_holds(order_id,custody_id,business_product_id,variant_id,sku_id,offer_id,actor_id,request_id,units,lot,serial,fingerprint)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,[order,scope.id,op.productId,op.variantId,scope.sku_id,op.offerId,userId,op.requestId,op.units,op.lot,op.serial,fingerprint]);
   await db.query(`INSERT INTO wms_out_lines(custody_id,order_id,sku_id,units,lot,serial)
      VALUES($1,$2,$3,$4,$5,$6)`,[scope.id,order,scope.sku_id,op.units,op.lot,op.serial]);
   await db.query(`INSERT INTO wms_operations(id,custody_id,actor_id,request_id,fingerprint,kind)
      VALUES($1,$2,$3,gen_random_uuid(),$4,'out_wave')`,[wave,scope.id,userId,fingerprint]);
   await allocateCommerceHold(db,scope,{orders:[orderCode],wave:'H-'+wave.toUpperCase()},wave,async(db,s,variantId)=>{
     if(variantId!==op.variantId||(await db.query('SELECT wms_lock_variant($1,$2) allowed',[s.business_id,variantId])).rows[0]?.allowed!==true)fail('commerce_changed',409);
   });
   const result=await stored();
   if(result.rowCount!==1||result.rows[0].state!=='allocated')fail('commerce_changed',409);
   await db.query('COMMIT');return dto(result.rows[0],false);
 }catch(e){await db.query('ROLLBACK').catch(()=>{});
   if(e.constraint==='wms_available')fail('unavailable',409);
   if(['23514','23503','23505','P0002'].includes(e.code))fail('commerce_changed',409);
   throw e;
 }finally{db.release();}
}
module.exports={prepareCommerceOrderHold};
