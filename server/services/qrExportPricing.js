'use strict';
const {randomUUID}=require('node:crypto');
const policies=require('../pricing/operationalPolicies');
const keys=Object.freeze({png:'png',svg:'svg','promo-png':'promoPng','promo-svg':'promoSvg'});
const CURRENCY='usd';
const columns='id,user_id,qr_key,format,stripe_checkout_session_id,stripe_payment_intent_id,status,amount_cents,currency,policy_version,checkout_attempt_id,checkout_attempt_started_at';
const err=(code,message,statusCode=409)=>Object.assign(new Error(message),{code,statusCode});
const isFormat=v=>Object.hasOwn(keys,v);
async function current(db,format){
 const policy=await policies.loadOperationalPolicy(db,'qr_export');
 const amountCents=policy.values[keys[format]];
 if(!Number.isSafeInteger(amountCents)||amountCents<50||amountCents>100000||!Number.isSafeInteger(policy.version)||policy.version<0)throw err('qr_export_pricing_unavailable','QR export price is unavailable',503);
 return {amountCents,currency:CURRENCY,policyVersion:policy.version};
}
function terms(r){
 const amountCents=Number(r.amount_cents),policyVersion=Number(r.policy_version);
 if(!Number.isSafeInteger(amountCents)||amountCents<50||amountCents>100000||r.currency!==CURRENCY||!Number.isSafeInteger(policyVersion)||policyVersion<0||(!policyVersion&&amountCents!==100))throw err('qr_export_pricing_unavailable','Stored QR export price is unavailable',503);
 return {amountCents,currency:r.currency,policyVersion};
}
async function find(db,userId,qrKey){
 return (await db.query(`SELECT ${columns} FROM qr_export_purchases WHERE user_id=$1 AND qr_key=$2`,[userId,qrKey])).rows[0];
}
function publicTerms(row){return {...terms(row),paid:row.status==='paid',alreadyPaid:row.status==='paid'};}
async function quote(db,userId,qrKey,format){
 const row=await find(db,userId,qrKey);
 return row?publicTerms(row):{...await current(db,format),paid:false,alreadyPaid:false};
}
function checkExpected(expected,actual){
 // Rolling legacy clients can only submit the unchanged historical $1 price.
 if(expected===undefined&&actual.policyVersion===0&&actual.amountCents===100)return;
 if(!expected||expected.amountCents!==actual.amountCents||expected.currency!==actual.currency||expected.policyVersion!==actual.policyVersion)
  throw err('qr_export_price_changed','QR export price changed; review the latest quote before paying');
}
async function pin(db,userId,qrKey,format,expected){
 let row=await find(db,userId,qrKey);
 if(row){if(row.status!=='paid')checkExpected(expected,terms(row));return row;}
 const price=await current(db,format);checkExpected(expected,price);
 // Pin before any Stripe call; a lost provider response never changes terms.
 const attempt=randomUUID();
 await db.query(`INSERT INTO qr_export_purchases(user_id,qr_key,format,amount_cents,currency,status,policy_version,checkout_attempt_id,checkout_attempt_started_at)
 VALUES($1,$2,$3,$4,$5,'pending',$6,$7,clock_timestamp()) ON CONFLICT(user_id,qr_key) DO NOTHING`,
 [userId,qrKey,format,price.amountCents,price.currency,price.policyVersion,attempt]);
 row=await find(db,userId,qrKey);
 if(!row)throw err('qr_export_checkout_unavailable','QR export checkout is temporarily unavailable',503);
 if(row.status!=='paid')checkExpected(expected,terms(row));
 return row;
}
function sessionMatches(row,session){
 const m=session?.metadata||{},price=terms(row);
 return (!row.stripe_checkout_session_id||session.id===row.stripe_checkout_session_id)
  &&session.mode==='payment'&&session.currency===price.currency&&session.amount_total===price.amountCents
  &&m.product==='qr_export_watermark_removal'&&String(m.userId)===String(row.user_id)&&m.qrKey===row.qr_key&&m.format===row.format
  &&(!row.checkout_attempt_id||(m.checkoutAttemptId===row.checkout_attempt_id&&m.policyVersion===String(price.policyVersion)));
}
function requireMatch(row,session){
 if(!sessionMatches(row,session))throw err('qr_export_payment_mismatch','QR export payment evidence does not match the pinned purchase',403);
}
async function markPaid(db,row,session){
 requireMatch(row,session);
 const paymentIntent=typeof session.payment_intent==='string'?session.payment_intent:session.payment_intent?.id;
 if(session.payment_status!=='paid'||!paymentIntent)throw err('qr_export_payment_mismatch','QR export payment evidence is not confirmed',403);
 if(row.status==='paid'){
  if(row.stripe_payment_intent_id!==paymentIntent)throw err('qr_export_payment_mismatch','QR export payment evidence does not match the pinned purchase',403);
  return row;
 }
 const {rows}=await db.query(`UPDATE qr_export_purchases SET status='paid',stripe_payment_intent_id=$3,paid_at=clock_timestamp(),updated_at=clock_timestamp()
  WHERE user_id=$1 AND qr_key=$2 AND stripe_checkout_session_id=$4 AND status='pending' RETURNING ${columns}`,[row.user_id,row.qr_key,paymentIntent,session.id]);
 const paid=rows[0]||await find(db,row.user_id,row.qr_key);
 if(!paid||paid.status!=='paid'||paid.stripe_checkout_session_id!==session.id||paid.stripe_payment_intent_id!==paymentIntent)throw err('qr_export_payment_mismatch','QR export payment evidence does not match the pinned purchase',403);
 return paid;
}
async function rotateExpired(db,row){
 const {rows}=await db.query(`UPDATE qr_export_purchases SET stripe_checkout_session_id=NULL,status='pending',checkout_attempt_id=$3,checkout_attempt_started_at=clock_timestamp(),updated_at=clock_timestamp()
 WHERE user_id=$1 AND qr_key=$2 AND stripe_checkout_session_id=$4 AND status IN ('pending','expired','failed') RETURNING ${columns}`,
 [row.user_id,row.qr_key,randomUUID(),row.stripe_checkout_session_id]);
 return rows[0]||await find(db,row.user_id,row.qr_key);
}
async function bindSession(db,row,session){
 requireMatch(row,session);
 if(typeof session.id!=='string'||!session.id.trim())throw err('qr_export_checkout_unavailable','QR export checkout is temporarily unavailable',503);
 const {rows}=await db.query(`UPDATE qr_export_purchases SET stripe_checkout_session_id=$3,updated_at=clock_timestamp()
 WHERE user_id=$1 AND qr_key=$2 AND checkout_attempt_id=$4 AND stripe_checkout_session_id IS NULL AND status='pending' RETURNING ${columns}`,
 [row.user_id,row.qr_key,session.id,row.checkout_attempt_id]);
 const bound=rows[0]||await find(db,row.user_id,row.qr_key);
 if(!bound||bound.stripe_checkout_session_id!==session.id||bound.checkout_attempt_id!==row.checkout_attempt_id)throw err('qr_export_checkout_unavailable','QR export checkout is temporarily unavailable',503);
 return bound;
}
async function assertAttemptLive(db,row){
 // Never create a second Stripe session after an unresolved create may have
 // fallen outside the provider's idempotency retention (24h minimum).
 const {rows:[result]}=await db.query("SELECT checkout_attempt_started_at >= clock_timestamp()-interval '23 hours' AS live FROM qr_export_purchases WHERE id=$1 AND checkout_attempt_id=$2 AND stripe_checkout_session_id IS NULL",[row.id,row.checkout_attempt_id]);
 if(!row.checkout_attempt_id||!result?.live)throw err('qr_export_checkout_unavailable','Existing QR checkout requires reconciliation',503);
}
module.exports={isFormat,find,terms,quote,pin,requireMatch,markPaid,rotateExpired,bindSession,assertAttemptLive,publicTerms};
