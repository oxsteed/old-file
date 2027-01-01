'use strict';
const AppError=require('../utils/appError');
const crypto=require('node:crypto');
const fail=(code='checkout_attempt_reconcile_required')=>new AppError('A previous payment attempt needs reconciliation before checkout can continue.',409,code);
const same=(a,b)=>a!=null&&b!=null&&String(a)===String(b);
const validIntent=id=>typeof id==='string'&&/^pi_[a-zA-Z0-9_]+$/.test(id)&&id.length<=255;
function tenderRequestHash(body){
 const bonus=require('./bonusTenderService').parseBonusRequest(body),credit=require('./marketplaceCreditTender').parseCreditRequest(body);
 return crypto.createHash('sha256').update(JSON.stringify({bonus,credit})).digest('hex');
}
async function report(attempt,reason){
 if(!attempt?.id)return;
 await require('./reconciliationExceptions').recordException({domain:'payment_capture',referenceId:'marketplace_attempt:'+attempt.id,severity:'critical',
   summary:'Marketplace checkout has a provider attempt requiring reconciliation',details:{surface:'marketplace',reason}});
}
async function reserve(db,{cartId,customerId,termsHash}){
 const {rows:[created]}=await db.query(`INSERT INTO marketplace_checkout_attempts(cart_id,customer_id,terms_hash)
  SELECT id,helper_id,$3 FROM shopping_carts WHERE id=$1 AND helper_id=$2
  ON CONFLICT (cart_id) WHERE status IN ('reserved','intent_created','reconcile_required') DO NOTHING RETURNING *`,[cartId,customerId,termsHash]);
 if(created)return created;
 const {rows:[current]}=await db.query(`SELECT * FROM marketplace_checkout_attempts WHERE cart_id=$1 AND customer_id=$2
  AND status IN ('reserved','intent_created','reconcile_required')`,[cartId,customerId]);
 if(!current)throw fail();
 if(current.status==='reconcile_required'||current.terms_hash!==termsHash||
    (current.status==='reserved'&&Date.now()-new Date(current.created_at).getTime()>=23*60*60*1000)){
   await report(current,'unresolved_attempt');throw fail();
 }
 return current;
}
function verifyIntentIdentity(intent,attempt){
 return validIntent(intent?.id)&&(!attempt.provider_payment_intent_id||same(intent.id,attempt.provider_payment_intent_id))&&same(intent.metadata?.marketplaceAttemptId,attempt.id);
}
async function recordIntent(db,attempt,intent){
 if(!verifyIntentIdentity(intent,attempt)){await report(attempt,'intent_identity_mismatch');throw fail();}
 const {rows:[result]}=await db.query(`UPDATE marketplace_checkout_attempts SET provider_payment_intent_id=$2,status='intent_created',updated_at=NOW()
   WHERE id=$1 AND customer_id=$3 AND status IN ('reserved','intent_created') AND (provider_payment_intent_id IS NULL OR provider_payment_intent_id=$2) RETURNING *`,[attempt.id,intent.id,attempt.customer_id]);
 if(!result){await report(attempt,'attempt_changed');throw fail();}
 return result;
}
async function bind(client,attempt,{orderId,customerId,intentId}){
 const {rows}=await client.query(`UPDATE marketplace_checkout_attempts SET status='bound',order_id=$2,updated_at=NOW()
  WHERE id=$1 AND status='intent_created' AND customer_id=$3 AND provider_payment_intent_id=$4 AND order_id IS NULL RETURNING id`,
  [attempt.id,orderId,customerId,intentId]);
 if(!rows.length)throw fail();
}
// Only callers holding actual provider cancellation evidence may close an
// unbound attempt. Bound attempts stay historical; ordering creates new IDs.
async function markCancelled(db,attempt,intentId){
 if(!attempt?.id||!validIntent(intentId))return false;
 const {rows}=await db.query(`UPDATE marketplace_checkout_attempts SET status='cancelled',provider_payment_intent_id=$2,updated_at=NOW()
  WHERE id=$1 AND status IN ('reserved','intent_created') AND (provider_payment_intent_id IS NULL OR provider_payment_intent_id=$2) RETURNING id`,[attempt.id,intentId]);
 return rows.length===1;
}
async function findUnboundSuccess(db,intent){
 // Metadata plus exact persisted association. A missing local binding on
 // a signed successful event is never construed as a paid goods order.
 const attemptId=intent?.metadata?.marketplaceAttemptId;
 if(typeof attemptId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(attemptId))return false;
 const {rows:[a]}=await db.query('SELECT * FROM marketplace_checkout_attempts WHERE id=$1',[attemptId]);
 if(!a){await report({id:attemptId},'missing_local_attempt');throw fail();}
 if(!verifyIntentIdentity(intent,a)){await report(a,'intent_identity_mismatch');throw fail();}
 if(a.status==='bound'){await report(a,'bound_attempt_missing_transaction');throw fail();}
 await report(a,'unbound_provider_success');
 // A late contradictory success on a previously cancelled attempt cannot
 // coexist with an active newer attempt: block the newer one if present.
 if(a.status==='cancelled'){
   const blocked=await db.query(`UPDATE marketplace_checkout_attempts SET status='reconcile_required',updated_at=NOW()
       WHERE cart_id=$1 AND status IN ('reserved','intent_created','reconcile_required') RETURNING id`,[a.cart_id]);
   if(blocked.rows.length)throw fail();
 }
 await db.query(`UPDATE marketplace_checkout_attempts SET status='reconcile_required',provider_payment_intent_id=$2,updated_at=NOW()
   WHERE id=$1 AND status IN ('reserved','intent_created','cancelled','reconcile_required') AND (provider_payment_intent_id IS NULL OR provider_payment_intent_id=$2)`,[a.id,intent.id]);
 throw fail();
}
module.exports={tenderRequestHash,reserve,verifyIntentIdentity,recordIntent,bind,markCancelled,findUnboundSuccess,report};
