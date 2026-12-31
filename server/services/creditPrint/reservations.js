'use strict';
const credit = require('../oxsteedCreditService');
const verify = require('../verifyCrypto');
const { requireThat, receipt } = require('./rules');
const { event } = require('./editions');

// A pad may store only a signed authorization for money already reserved.
// The sale and the hold share a deadline. An offline result is never "paid".
function ticket(s) {
  return {iss:'oxsteed-credit',purpose:'reserved-checkout-v1', sale:s.id,
    ref:s.edition_id, hold:s.hold_id, terminal:s.terminal_id, merchant:s.merchant_name,
    amount:Number(s.amount_minor), currency:s.currency_code, exp:new Date(s.expires_at).toISOString()};
}
function signed(s) {
  return {...receipt(s),ticket:verify.signCredential(ticket(s))};
}
function verifyTicket(s,token) {
  requireThat(s.hold_id && typeof token==='string' && token.length<2048,'reservation');
  const result=verify.verifyCredentialToken(token);
  const facts=ticket(s);
  requireThat(result.valid && Object.keys(facts).every(k=>result.payload?.[k]===facts[k]),'reservation');
}
async function reserve(db,s,t,m,card) {
  const cap=t.reserve?.[s.currency_code];
  const amount=Number(s.amount_minor);
  requireThat(Number.isSafeInteger(cap?.ticket) && Number.isSafeInteger(cap?.day)
    && amount<=cap.ticket,'reserve_limit');
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['print-pad:'+t.id]);
  const {rows:[totals]}=await db.query(`SELECT coalesce(sum(amount_minor),0) AS used
    FROM credit_print_sales WHERE terminal_id=$1 AND currency_code=$2
    AND reserved_at>=now()-interval '24 hours'`,[t.id,s.currency_code]);
  requireThat(BigInt(totals.used)+BigInt(amount)<=BigInt(cap.day),'reserve_limit');
  const {hold,replayed}=await credit.createCreditHoldInTransaction(db,{
    customerId:card.customer_id,actorUserId:card.customer_id,participantId:t.participantId,
    partnerId:m.partner,surface:'qr',orderType:'qr',amountCents:amount,currencyCode:s.currency_code,
    referenceType:'credit_print_sale',referenceId:s.id,purpose:'credit_print_sale',
    idempotencyKey:'print-reserve:'+s.id,expiresAt:new Date(Date.now()+15*60000),
    metadata:{creditSpendSurface:'qr',participantId:t.participantId,cardId:card.id,terminalId:t.id}
  });
  requireThat(!replayed && hold?.status==='active' && hold.currencyCode===s.currency_code
    && hold.amountCents===amount && hold.partnerId===m.partner && hold.customerId===card.customer_id
    && hold.referenceType==='credit_print_sale' && hold.referenceId===s.id && hold.purpose==='credit_print_sale','reservation');
  const {rows:[row]}=await db.query(`UPDATE credit_print_sales SET hold_id=$2,
    reserved_at=clock_timestamp(),expires_at=$3 WHERE id=$1 AND expires_at>clock_timestamp()
    AND state='confirm' AND hold_id IS NULL RETURNING *`,[s.id,hold.id,hold.expiresAt]);
  requireThat(row,'expired');
  await db.query('UPDATE credit_print_editions SET pin_failures=0,locked_until=NULL WHERE id=$1',[s.edition_id]);
  await event(db,s.edition_id,'reserved',null,s.id,t.id);
  return signed({...row,last4:s.last4,hold_status:hold.status,hold_expires_at:hold.expiresAt});
}
async function capture(db,s,details) {
  const purchase=await credit.captureCreditHoldInTransaction(db,{
    ...details,holdId:s.hold_id,actorType:'system',actorUserId:null,currencyCode:s.currency_code,
    idempotencyKey:'print-collect:'+s.id,reason:'Printed Credit reservation'
  });
  requireThat(!purchase.expired && purchase.hold?.id===s.hold_id,'reservation');
  return {purchase};
}
module.exports={reserve,capture,verifyTicket,signed};
