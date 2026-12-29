'use strict';
// Unmounted synthetic-only adapter. No provider or checkout creation. The
// authoritative writer and tender proof are external fixture prerequisites.
const {shape,uuid,fail}=require('../../services/warehouseCustodyInput');
async function bindRehearsalCheckout(pool,actor,raw){
  if(process.env.NODE_ENV!=='test')fail('checkout_rehearsal',403);
  shape(raw,['intentId','checkoutRequestId','marketplaceOrderItemId','holdOrderId']);
  const intentId=uuid(raw.intentId),requestId=uuid(raw.checkoutRequestId),buyer=uuid(actor?.userId),hold=uuid(raw.holdOrderId);
  const item=raw.marketplaceOrderItemId;
  if(typeof item!=='string'||!/^[1-9]\d{0,18}$/.test(item)||BigInt(item)>9223372036854775807n)fail('request');
  const db=await pool.connect();
  try{
    await db.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    const r=await db.query('SELECT * FROM wms_rehearse_checkout_bind($1,$2,$3,$4,$5)',[intentId,requestId,buyer,item,hold]);
    if(r.rowCount!==1||r.rows[0].recorded_intent!==intentId||typeof r.rows[0].replayed!=='boolean')fail('checkout_binding',409);
    await db.query('COMMIT');
    return Object.freeze({recordedIntent:intentId,replayed:r.rows[0].replayed,syntheticRehearsal:true,
      verifiedFunding:false,dispatchAuthorized:false,pickupAuthorized:false,settlementAuthorized:false});
  }catch(e){await db.query('ROLLBACK').catch(()=>{});if(['23514','23503','23505','P0002'].includes(e.code))fail('checkout_binding',409);throw e;}
  finally{db.release();}
}
module.exports={bindRehearsalCheckout};
