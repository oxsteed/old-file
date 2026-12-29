'use strict';
// Source-only merchant command, never publishes or enables checkout.
const AppError=require('../../utils/appError');
const UUID=/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const fail=(c,s=400)=>{throw new AppError('WMS commerce binding refused',s,'wms_'+c);};
function id(v){if(typeof v!=='string'||!UUID.test(v))fail('request');return v.toLowerCase();}
async function bindCommerceProduct(pool,actor,raw){
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).length!==3
   ||!['custodyId','productId','variantId'].every(k=>Object.hasOwn(raw,k))
   ||typeof actor?.country!=='string'||!/^[A-Z]{2}$/.test(actor.country)||!Number.isSafeInteger(actor.businessId)||actor.businessId<1)fail('request');
 const userId=id(actor.userId),custodyId=id(raw.custodyId),productId=id(raw.productId),variantId=id(raw.variantId);
 const db=await pool.connect();
 try{
   await db.query('BEGIN');
   const auth=await db.query('SELECT wms_lock_commerce_merchant($1,$2,$3,$4,$5) AS allowed',[custodyId,userId,actor.country,actor.businessId,productId]);
   if(auth.rows[0]?.allowed!==true)fail('commerce_scope',404);
   const rows=await db.query(`SELECT i.id FROM wms_custodies c JOIN wms_clients cl ON cl.id=c.client_id AND cl.active AND cl.business_id=$2
       JOIN business_products p ON p.business_id=cl.business_id AND p.id=$3 AND p.is_active AND p.deleted_at IS NULL
       JOIN business_product_variants v ON v.product_id=p.id AND v.id=$4 JOIN wms_custody_items i ON i.custody_id=c.id AND i.variant_id=v.id
       WHERE c.id=$1 AND c.active`,[custodyId,actor.businessId,productId,variantId]);
   if(rows.rowCount!==1)fail('commerce_scope',404);
   const skuId=rows.rows[0].id;
   // Product lock shared with legacy writers and binding trigger; an exact
   // retry is idempotent, never swaps fulfillment site or variant.
   const prior=await db.query('SELECT custody_id,variant_id,sku_id,actor_id FROM wms_commerce_bindings WHERE business_product_id=$1',[productId]);
   if(prior.rowCount){
     const x=prior.rows[0];if(x.custody_id!==custodyId||x.variant_id!==variantId||x.sku_id!==skuId||x.actor_id!==userId)fail('binding_conflict',409);
     await db.query('COMMIT');return {productId,variantId,custodyId,replayed:true,stockSource:'WMS',checkoutEnabled:false};
   }
   await db.query('INSERT INTO wms_commerce_bindings(business_product_id,custody_id,variant_id,sku_id,country,actor_id) VALUES($1,$2,$3,$4,$5,$6)',[productId,custodyId,variantId,skuId,actor.country,userId]);
   await db.query('COMMIT');return {productId,variantId,custodyId,replayed:false,stockSource:'WMS',checkoutEnabled:false};
 }catch(e){await db.query('ROLLBACK').catch(()=>{});if(e.constraint==='wms_client_denied')fail('commerce_scope',404);if(['23514','23503','23505','P0002'].includes(e.code))fail('binding_unavailable',409);throw e;}finally{db.release();}
}
module.exports={bindCommerceProduct};
