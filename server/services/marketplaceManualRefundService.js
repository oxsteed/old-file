'use strict';
const crypto=require('crypto');
const pool=require('../db');
const AppError=require('../utils/appError');
const {withTransaction}=require('../utils/transaction');
const same=(a,b)=>a!=null&&b!=null&&String(a)===String(b);
const fail=(code='manual_refund_confirmation_required',status=409)=>{throw new AppError('Outside payment refund requires exact receipt confirmation',status,code);};
function fingerprint(ref) {
  // A secret bank/account identifier is not accepted. This is a short
  // non-secret receipt token, immediately hashed, never stored in plaintext.
  if(typeof ref!=='string'||! /^[A-Za-z][A-Za-z0-9._-]{7,79}$/.test(ref)) fail('manual_refund_reference_invalid',400);
  return crypto.createHash('sha256').update('marketplace-manual-refund-v1:'+ref.toUpperCase()).digest('hex');
}
function evidenceDto(row,actor=null) {
  if(!row)return null;
  return {refundId:String(row.refund_id),amountMinor:Number(row.amount_minor),currencyCode:row.currency_code,
    status:row.status==='succeeded'&&row.payer_confirmed_at?'receipt_confirmed':row.status!=='pending'?row.status:row.merchant_attested_at?'awaiting_payer_confirmation':'awaiting_merchant_evidence',
    paymentGuaranteed:false,providerVerified:false,merchantAttestedAt:row.merchant_attested_at||null,payerConfirmedAt:row.payer_confirmed_at||null,
    canAttest:actor!=null&&same(actor,row.payee_id)&&row.status==='pending'&&!row.merchant_attested_at,
    canConfirm:actor!=null&&same(actor,row.payer_id)&&row.status==='pending'&&!!row.merchant_attested_at&&!row.payer_confirmed_at};
}
async function reserveEvidence(client,{order,transaction,refund}) {
  if(! /^manual:[1-9]\d*$/.test(String(transaction.payment_intent_id))||refund.provider_refund_id||refund.status!=='pending')fail();
  const {rows:[manual]}=await client.query(`SELECT * FROM marketplace_manual_payments WHERE order_id=$1 FOR UPDATE`,[order.id]);
  if(!manual||manual.status!=='confirmed'||!manual.confirmed_at||!manual.payee_id||!manual.payer_id
    ||same(manual.payee_id,manual.payer_id)||!same(manual.payer_id,order.customer_id)
    ||!same(manual.confirmed_by_user_id,manual.payee_id)||manual.currency_code!=='USD'
    ||String(transaction.currency).toUpperCase()!=='USD'||Number(manual.amount_minor)!==Number(transaction.amount_cents)
    ||transaction.payment_intent_id!==`manual:${manual.payment_request_id}`) fail('refund_reconciliation_required');
  // Exactly original payer/payee from the recorded outside transaction;
  // neither order actor nor caller-supplied IDs can choose the recipient.
  await client.query(`INSERT INTO marketplace_manual_refund_evidence(refund_id,manual_payment_id,payer_id,payee_id,amount_minor,currency_code)
    VALUES($1,$2,$3,$4,$5,'USD') ON CONFLICT(refund_id) DO NOTHING`,
  [refund.id,manual.id,manual.payer_id,manual.payee_id,refund.amount_cents]);
  const {rows:[e]}=await client.query('SELECT * FROM marketplace_manual_refund_evidence WHERE refund_id=$1',[refund.id]);
  if(!e||!same(e.manual_payment_id,manual.id)||!same(e.payer_id,manual.payer_id)||!same(e.payee_id,manual.payee_id)
    ||Number(e.amount_minor)!==Number(refund.amount_cents))fail('refund_reconciliation_required');
  return e;
}
async function readEvidence(db,{refundId,orderId,actor=null}) {
  const {rows:[e]}=await db.query(`SELECT e.*,r.status FROM marketplace_manual_refund_evidence e
    JOIN marketplace_transaction_refunds r ON r.id=e.refund_id
    WHERE r.id=$1 AND r.order_id=$2 AND ($3::uuid IS NULL OR $3=e.payer_id OR $3=e.payee_id)`,
  [refundId,orderId,actor]);
  return evidenceDto(e,actor);
}
async function listEvidence({orderId,actor}) {
  if(!actor)fail('unauthorized',401);
  const {rows}=await pool.query(`SELECT e.*,r.status FROM marketplace_manual_refund_evidence e
    JOIN marketplace_transaction_refunds r ON r.id=e.refund_id
    WHERE r.order_id=$1 AND ($2=e.payer_id OR $2=e.payee_id)
    ORDER BY e.created_at DESC,e.refund_id DESC LIMIT 100`,[orderId,actor]);
  return rows.map(e=>evidenceDto(e,actor));
}
// Called only from the existing permission-checked admin order detail.
async function listAdminEvidence(orderId) {
  const {rows}=await pool.query(`SELECT e.*,r.status FROM marketplace_manual_refund_evidence e
    JOIN marketplace_transaction_refunds r ON r.id=e.refund_id
    WHERE r.order_id=$1 ORDER BY e.created_at DESC,e.refund_id DESC LIMIT 100`,[orderId]);
  return rows.map(e=>evidenceDto(e));
}
async function changeEvidence({orderId,refundId,actor,amountMinor,currencyCode,receiptReference,confirm=false}) {
  if(!actor||!Number.isSafeInteger(amountMinor)||amountMinor<=0||currencyCode!=='USD')fail('manual_refund_amount_invalid',400);
  return withTransaction(pool,async client=>{
    const {rows:[order]}=await client.query('SELECT * FROM marketplace_orders WHERE id=$1 FOR UPDATE',[orderId]);
    const {rows:[refund]}=await client.query('SELECT * FROM marketplace_transaction_refunds WHERE id=$1 AND order_id=$2 FOR UPDATE',[refundId,orderId]);
    const {rows:[e]}=await client.query('SELECT * FROM marketplace_manual_refund_evidence WHERE refund_id=$1 FOR UPDATE',[refundId]);
    if(!order||!refund||!e||!same(confirm?e.payer_id:e.payee_id,actor))fail('manual_refund_not_found',404);
    if(Number(e.amount_minor)!==amountMinor||e.currency_code!==currencyCode||Number(refund.amount_cents)!==amountMinor)fail('manual_refund_amount_mismatch');
    if(refund.status==='succeeded'&&confirm&&e.payer_confirmed_at)return evidenceDto({...e,status:refund.status},actor);
    if(refund.status!=='pending')fail();
    const {rows:[transaction]}=await client.query('SELECT * FROM marketplace_transactions WHERE id=$1 FOR UPDATE',[refund.transaction_id]);
    if(!transaction||Number(transaction.amount_cents)-Number(transaction.refunded_amount_cents||0)<amountMinor)fail('refund_reconciliation_required');
    // Re-read the exact durable original confirmation under the same lock.
    await reserveEvidence(client,{order,transaction,refund});
    if(!confirm) {
      const digest=fingerprint(receiptReference);
      if(e.merchant_attested_at) {
        if(e.evidence_fingerprint!==digest)fail('manual_refund_reference_conflict');
        return evidenceDto({...e,status:refund.status},actor);
      }
      let updated;
      try {
        ({rows:[updated]}=await client.query(`UPDATE marketplace_manual_refund_evidence SET evidence_fingerprint=$2,merchant_attested_at=NOW()
          WHERE refund_id=$1 AND merchant_attested_at IS NULL RETURNING *`,[refundId,digest]));
      }catch(error){if(error.code==='23505')fail('manual_refund_reference_conflict');throw error;}
      return evidenceDto({...updated,status:refund.status},actor);
    }
    if(!e.merchant_attested_at||!e.evidence_fingerprint)fail();
    const {rows:[confirmed]}=await client.query(`UPDATE marketplace_manual_refund_evidence SET payer_confirmed_at=NOW()
      WHERE refund_id=$1 AND payer_confirmed_at IS NULL RETURNING *`,[refundId]);
    if(!confirmed)fail();
    // Only upon independent recipient acknowledgement; no provider ID, no
    // external transfer call. State means recorded external receipt, not
    // verified bank settlement. Same transaction as financial records.
    const result=await require('./marketplaceRefundService').settleRefundOnClient(client,{order,transaction,refund},null,{manualEvidence:confirmed});
    return evidenceDto({...confirmed,status:result.refund.status},actor);
  },'marketplace_manual_refund_receipt');
}
module.exports={reserveEvidence,readEvidence,listEvidence,listAdminEvidence,changeEvidence};
