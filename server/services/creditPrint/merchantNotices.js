'use strict';
const crypto=require('node:crypto');
const pool=require('../../db');
const {withTransaction}=require('../../utils/transaction');
const {requireThat,terminals,enabled}=require('./rules');
const {envFlagEnabled}=require('../../middleware/featureFlags');

const PAID=`p.id::text=s.purchase_id AND p.transaction_type='purchase' AND p.status='posted'
  AND p.reference_type='credit_print_sale' AND p.reference_id=s.id::text AND p.amount_cents=s.amount_minor
  AND p.currency_code=s.currency_code`;
const REFUND=`r.id::text=s.refund_id AND r.transaction_type='refund' AND r.status='posted'
  AND r.reference_type='oxsteed_credit_purchase' AND r.reference_id=p.id::text
  AND r.currency_code=p.currency_code AND r.partner_id IS NOT DISTINCT FROM p.partner_id
  AND r.debit_account_id=p.credit_account_id AND r.credit_account_id=p.debit_account_id`;
const SALE_SCOPE=`JOIN credit_print_editions e ON e.id=s.edition_id JOIN oxsteed_credit_cards c ON c.id=e.card_id
 JOIN credit_participants cp ON cp.id=s.participant_id
 JOIN oxsteed_credit_transactions p ON ${PAID} AND p.debit_account_id=c.account_id AND p.partner_id=cp.partner_id`;

async function enqueueMerchantNotice(db,saleId,eventType){
  requireThat(['paid','refunded'].includes(eventType),'notice');
  const refund=eventType==='refunded';
  // Exact source proof inside the sale/journal transaction. Neither request
  // data nor a notification caller selects the recipient.
  const {rows:[result]}=await db.query(`WITH source AS (
    SELECT s.id,s.cashier_id,${refund?'r.id':'p.id'} AS transaction_id
      FROM credit_print_sales s ${SALE_SCOPE}
      ${refund?`JOIN oxsteed_credit_transactions r ON ${REFUND}`:''}
      WHERE s.id=$1 AND s.state IN ('paid','refunded') AND s.cashier_id<>c.customer_id
  ), inserted AS (
    INSERT INTO credit_print_merchant_notices(sale_id,transaction_id,recipient_user_id,event_type)
    SELECT id,transaction_id,cashier_id,$2 FROM source ON CONFLICT(transaction_id,recipient_user_id,event_type) DO NOTHING RETURNING id
  ) SELECT EXISTS(SELECT 1 FROM source) AS authorized`,[saleId,eventType]);
  requireThat(result?.authorized===true,'notice');
}
const messages={
  en:['Printed Credit payment posted. Review your terminal receipts.','Printed Credit refund posted. Review your terminal receipts.'],
  fr:['Paiement Credit imprimé comptabilisé. Consultez les reçus de votre terminal.','Remboursement Credit imprimé comptabilisé. Consultez les reçus de votre terminal.'],
  ht:['Peman Credit enprime a anrejistre. Tcheke resi tèminal ou yo.','Ranbousman Credit enprime a anrejistre. Tcheke resi tèminal ou yo.'],
  es:['Pago de Credit impreso contabilizado. Consulta los recibos de tu terminal.','Reembolso de Credit impreso contabilizado. Consulta los recibos de tu terminal.'],
  ar:['تم تسجيل دفعة Credit المطبوعة. راجع إيصالات جهازك.','تم تسجيل استرداد Credit المطبوع. راجع إيصالات جهازك.'],
};
function activeFeature(){return enabled()&&envFlagEnabled('QR_CREDIT_ENABLED',false)&&require('../access/featureRegistry').isLevelOn('qrCredit');}
async function authorized(db,row){
  if(!activeFeature())throw Error('merchant_notice_feature_paused');
  // Verify the original sale/transaction again and the *current*
  // terminal and merchant relationship. Former cashiers never receive a
  // notification. No customer name or financial payload is selected.
  const refund=row.event_type==='refunded';
  const access=require('../access/featureRegistry');
  for(const flag of ['creditWallet','qrCredit'])if(!(await access.resolveAccess(flag,{id:row.recipient_user_id})).allowed)return null;
  // Resolve potentially slow feature policy first; the database role and
  // assignment check is then fresh immediately before the in-app call.
  return withTransaction(db,async client=>{
  const devices=await terminals(client);
  const {rows:[s]}=await client.query(`SELECT s.terminal_id,s.participant_id,s.cashier_id,s.merchant_name,u.preferred_language
    FROM credit_print_sales s ${SALE_SCOPE}
    ${refund?`JOIN oxsteed_credit_transactions r ON ${REFUND}`:''}
    JOIN users u ON u.id=s.cashier_id
    LEFT JOIN businesses b ON b.id=cp.business_id
    WHERE s.id=$1 AND s.cashier_id=$2 AND ${refund?'r.id':'p.id'}=$3
      AND s.state IN ('paid','refunded') AND cp.participant_type='qr_merchant' AND cp.status='active'
      AND u.is_active AND u.deleted_at IS NULL AND NOT coalesce(u.is_banned,false) AND NOT coalesce(u.is_restricted,false)
      AND NOT coalesce(u.is_suspended,false)
      AND (cp.user_id=u.id OR b.user_id=u.id OR EXISTS(SELECT 1 FROM business_members m
        WHERE m.business_id=b.id AND m.member_id=u.id AND m.status='active' AND (m.access_valid_until IS NULL OR m.access_valid_until>NOW())))
      AND (cp.business_id IS NULL OR (b.is_active IS TRUE AND b.deleted_at IS NULL AND EXISTS(SELECT 1 FROM users owner
        WHERE owner.id=b.user_id AND owner.is_active AND owner.deleted_at IS NULL AND NOT coalesce(owner.is_banned,false)
          AND NOT coalesce(owner.is_restricted,false) AND NOT coalesce(owner.is_suspended,false))))
      AND NOT EXISTS(SELECT 1 FROM user_restrictions r WHERE r.user_id=u.id AND r.is_active
        AND r.restriction_type IN ('checkout','all') AND (r.expires_at IS NULL OR r.expires_at>NOW()))`,
    [row.sale_id,row.recipient_user_id,row.transaction_id]);
  if(!s)return null;
  const terminal=devices.find(t=>t.id===s.terminal_id&&t.cashierId===s.cashier_id&&t.participantId===s.participant_id&&t.name===s.merchant_name);
  if(!terminal)return null;
  return s;
  },'credit_print_notice_authorize');
}
async function claim(db,limit){
  const token=crypto.randomUUID();
  return withTransaction(db,async client=>{
    const {rows}=await client.query(`WITH due AS (SELECT id FROM credit_print_merchant_notices
      WHERE state='pending' AND next_attempt_at<=clock_timestamp() AND (lease_until IS NULL OR lease_until<=clock_timestamp())
      ORDER BY next_attempt_at,id LIMIT $1 FOR UPDATE SKIP LOCKED)
      UPDATE credit_print_merchant_notices n SET lease_token=$2,lease_until=clock_timestamp()+interval '2 minutes',attempts=attempts+1
      FROM due WHERE n.id=due.id RETURNING n.*`,[limit,token]);
    return rows;
  },'credit_print_notice_claim');
}
async function finish(db,row,state){
  if(state==='pending')await db.query(`UPDATE credit_print_merchant_notices SET lease_token=NULL,lease_until=NULL,
    next_attempt_at=clock_timestamp()+least(60,greatest(1,attempts))*interval '1 minute'
    WHERE id=$1 AND lease_token=$2 AND state='pending'`,[row.id,row.lease_token]);
  else await db.query(`UPDATE credit_print_merchant_notices SET state=$3,completed_at=clock_timestamp(),lease_token=NULL,lease_until=NULL
    WHERE id=$1 AND lease_token=$2 AND state='pending'`,[row.id,row.lease_token,state]);
}
async function drainMerchantNotices({db=pool,limit=20}={}){
  if(!activeFeature())return {claimed:0,completed:0,cancelled:0,retry:0,paused:true};
  const rows=await claim(db,Math.min(50,Math.max(1,Number.isInteger(limit)?limit:20)));
  const result={claimed:rows.length,completed:0,cancelled:0,retry:0};
  for(const row of rows){
    try{
      const s=await authorized(db,row);
      if(!s){await finish(db,row,'cancelled');result.cancelled++;continue;}
      if(!activeFeature())throw Error('merchant_notice_feature_paused');
      // Existing opt-out-controlled in-app Credit activity type. No email
      // or external push, no amount, customer data, PIN or document link.
      const language=String(s.preferred_language||'en').split('-')[0];
      const response=await require('../notificationService').sendNotification({
        userId:row.recipient_user_id,type:'oxsteed_credit_transaction',
        title:'',body:(messages[language]||messages.en)[row.event_type==='paid'?0:1],
        data:{eventType:'printed_merchant_'+row.event_type},action_url:'/qr-payments',
        emailChannel:false,pushChannel:false,
        idempotencyKey:`credit-print-merchant:${row.transaction_id}:${row.recipient_user_id}:${row.event_type}`,
      });
      // Accepted includes a preference opt-out; "completed" is not a
      // claimed read/delivery receipt. Failure retains a retryable row.
      if(response?.success!==true)throw Error('merchant_notice_unavailable');
      await finish(db,row,'completed');result.completed++;
    }catch{await finish(db,row,'pending');result.retry++;}
  }
  return result;
}
module.exports={enqueueMerchantNotice,drainMerchantNotices,authorized};
