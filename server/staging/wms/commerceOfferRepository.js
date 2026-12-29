'use strict';
// Source-only readiness contract. No listing publication, order or charge.
const AppError=require('../../utils/appError');
const UUID=/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const fail=(c,s=400)=>{throw new AppError('WMS offer refused',s,'wms_'+c);};
function id(v){if(typeof v!=='string'||!UUID.test(v))fail('request');return v.toLowerCase();}
function positive(v){return typeof v==='string'&&/^[1-9][0-9]{0,18}$/.test(v)&&BigInt(v)<=9223372036854775807n;}
async function draftCommerceOffer(pool,actor,raw){
 const keys=['productId','requestId','expectedRevision','currency','unitMinor'];
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).length!==keys.length||
    !keys.every(k=>Object.hasOwn(raw,k))||typeof actor?.country!=='string'||!/^[A-Z]{2}$/.test(actor.country)||
    !Number.isSafeInteger(actor.businessId)||actor.businessId<1||
    !Number.isSafeInteger(raw.expectedRevision)||raw.expectedRevision<0||raw.expectedRevision>=2147483647||
    typeof raw.currency!=='string'||! /^[A-Z]{3}$/.test(raw.currency)||!positive(raw.unitMinor))fail('request');
 const userId=id(actor.userId),productId=id(raw.productId),requestId=id(raw.requestId);
 const db=await pool.connect();
 try{
  await db.query('BEGIN');
  const scope=await db.query(`SELECT b.custody_id FROM wms_commerce_bindings b JOIN business_products p ON p.id=b.business_product_id
    WHERE b.business_product_id=$1 AND p.business_id=$2 AND p.is_active AND p.deleted_at IS NULL AND b.country=$3`,[productId,actor.businessId,actor.country]);
  if(scope.rowCount!==1)fail('commerce_scope',404);
  const custodyId=scope.rows[0].custody_id;
  const auth=await db.query('SELECT wms_lock_commerce_merchant($1,$2,$3,$4,$5) AS allowed',[custodyId,userId,actor.country,actor.businessId,productId]);
  if(auth.rows[0]?.allowed!==true)fail('commerce_scope',404);
  const denom=await db.query('SELECT * FROM wms_lock_commerce_denom($1,$2,$3,$4,$5)',[custodyId,userId,actor.country,actor.businessId,productId]);
  if(denom.rowCount!==1||denom.rows[0].currency_code!==raw.currency)fail('offer_denomination',409);
  const decimals=denom.rows[0].exponent;
  const old=await db.query('SELECT id,revision,actor_id,currency,decimals,unit_minor::text FROM wms_commerce_offers WHERE business_product_id=$1 AND request_id=$2',[productId,requestId]);
  const dto=(r,replayed)=>({offerId:r.id,productId,revision:r.revision,currency:r.currency,decimals:r.decimals,unitMinor:r.unit_minor,replayed,checkoutEnabled:false});
  if(old.rowCount){
   const x=old.rows[0];if(x.revision!==raw.expectedRevision+1||x.actor_id!==userId||x.currency!==raw.currency||x.decimals!==decimals||x.unit_minor!==raw.unitMinor)fail('offer_conflict',409);
   await db.query('COMMIT');return dto(x,true);
  }
  const latest=await db.query('SELECT coalesce(max(revision),0) AS revision FROM wms_commerce_offers WHERE business_product_id=$1',[productId]);
  if(latest.rows[0].revision!==raw.expectedRevision)fail('offer_conflict',409);
  const inserted=await db.query(`INSERT INTO wms_commerce_offers(business_product_id,revision,request_id,actor_id,currency,decimals,unit_minor)
    VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id,revision,currency,decimals,unit_minor::text`,
    [productId,raw.expectedRevision+1,requestId,userId,raw.currency,decimals,raw.unitMinor]);
  await db.query('COMMIT');return dto(inserted.rows[0],false);
 }catch(e){await db.query('ROLLBACK').catch(()=>{});if(e.constraint==='wms_client_denied')fail('commerce_scope',404);if(['23514','23503','23505','P0002'].includes(e.code))fail('offer_unavailable',409);throw e;}finally{db.release();}
}
module.exports={draftCommerceOffer};
