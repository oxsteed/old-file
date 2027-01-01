'use strict';

// A readiness check is NOT a payment rail. Delivery's current capture,
// refund, receipt and payout authorization is Stripe-specific. The named
// delivery_merchant grant alone cannot turn a Credit purchase into that proof.
const AppError=require('../utils/appError');
const {withTransaction}=require('../utils/transaction');
const {assertParticipantActive,assertSurfaceAllowed}=require('./creditParticipantService');
const {assertCustomerDiditForCreditSpend}=require('./creditCustomerDiditGate');
const credit=require('./oxsteedCreditService');
const {assertLinkedDeliverySource}=require('./localDeliveryFunding');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const same=(a,b)=>a!=null&&b!=null&&String(a)===String(b);
const validId=v=>/^[1-9]\d{0,18}$/.test(String(v))&&BigInt(String(v))<=9223372036854775807n;
const isEnabled=()=>process.env.DELIVERY_CREDIT_READINESS_ENABLED==='true';
const unavailable=(reasonCode,amountCents=null)=>({mode:'readiness_only',paymentMethod:'credit',available:false,authorizationAllowed:false,charged:false,
  reasonCode,amountCents,currency:amountCents==null?null:'USD'});
const positiveMinor=value=>(typeof value==='number'||typeof value==='string')&&/^\d+$/.test(String(value))&&Number.isSafeInteger(Number(value))&&Number(value)>0&&Number(value)<=99999999;
const safeNonnegative=value=>(typeof value==='number'||typeof value==='string')&&/^\d+$/.test(String(value))&&Number.isSafeInteger(Number(value));
const refusalCodes=new Set([
 'credit_rail_suspended','credit_rail_frozen','credit_participant_not_found','credit_participant_not_active',
 'credit_partner_not_active','credit_participant_didit_required','credit_surface_not_allowed',
 'credit_partner_currency_mismatch','credit_partner_not_eligible','credit_order_type_not_eligible',
 'credit_category_not_eligible','credit_menu_item_not_eligible','credit_location_not_eligible',
 'credit_agreement_transaction_limit','credit_daily_limit_reached','credit_lifetime_limit_reached',
 'credit_customer_didit_required','credit_daily_spend_limit','credit_account_inactive','credit_insufficient_funds',
 'delivery_source_ineligible','delivery_source_not_found',
]);

async function participantCaps(client,{participant,actorId,amountCents}) {
 const values=[participant.max_ticket_cents,participant.daily_cap_cents,participant.lifetime_cap_cents];
 if(values.some(v=>v!=null&&!safeNonnegative(v)))return false;
 if(values[0]!=null&&amountCents>Number(values[0]))return false;
 if(values[1]==null&&values[2]==null)return true;
 // Conservative partner-wide usage. A shared participant surface or historic
 // agreement cannot make a previously committed purchase/hold disappear.
 const {rows:[usage]}=await client.query(`WITH purchases AS (
   SELECT COALESCE(SUM(t.amount_cents) FILTER(WHERE t.created_at>=date_trunc('day',NOW())),0) AS today,
          COALESCE(SUM(t.amount_cents),0) AS lifetime
   FROM oxsteed_credit_transactions t JOIN oxsteed_credit_accounts a ON a.id=t.debit_account_id
   WHERE t.partner_id=$1 AND t.currency_code='USD' AND t.status='posted' AND t.transaction_type='purchase'
     AND a.account_type='customer_wallet' AND a.customer_id=$2
 ), holds AS (
   SELECT COALESCE(SUM(amount_cents),0) AS held FROM oxsteed_credit_holds
   WHERE partner_id=$1 AND customer_id=$2 AND currency_code='USD' AND status='active'
 ), deposits AS (
   SELECT COALESCE(SUM(r.amount_cents),0) AS reserved FROM oxsteed_credit_reservations r
   JOIN oxsteed_credit_accounts a ON a.id=r.account_id
   WHERE r.reference_type='hub_rental_deposit' AND r.reservation_type='hub_rental_deposit' AND r.status='active'
     AND a.account_type='customer_wallet' AND a.customer_id=$2 AND a.currency_code='USD'
     AND split_part(r.reference_id,':',2)=$1::text
 )
 SELECT (purchases.today+holds.held+deposits.reserved)::text AS today,
        (purchases.lifetime+holds.held+deposits.reserved)::text AS lifetime FROM purchases,holds,deposits`,[participant.partner_id,actorId]);
 return safeNonnegative(usage?.today)&&safeNonnegative(usage?.lifetime)&&
   (values[1]==null||BigInt(usage.today)+BigInt(amountCents)<=BigInt(values[1]))&&
   (values[2]==null||BigInt(usage.lifetime)+BigInt(amountCents)<=BigInt(values[2]));
}

async function assess(client,{jobId,actorId}) {
 if(!validId(jobId)||!UUID.test(String(actorId)))throw new AppError('Delivery not found',404,'delivery_not_found');
 // Same exact job lock as existing card checkout; no source/payee/amount
 // supplied by the requester. No write or provider access is performed.
 const {rows:[job]}=await client.query('SELECT * FROM delivery_jobs WHERE id=$1 AND customer_user_id=$2 FOR UPDATE',[jobId,actorId]);
 if(!job||!same(job.customer_user_id,actorId))throw new AppError('Delivery not found',404,'delivery_not_found');
 if(!isEnabled())return unavailable('delivery_credit_readiness_disabled');
 if(!/^(true|1)$/i.test(process.env.FEATURE_PAYMENTS_ENABLED||''))return unavailable('delivery_payments_disabled');
 if(!['posted','assigned'].includes(job.status)||job.picked_up_at||!positiveMinor(job.customer_total_cents))return unavailable('delivery_not_payable');
 const {rows:[quote]}=await client.query('SELECT * FROM delivery_quotes WHERE id=$1',[job.quote_id]);
 if(!quote||!same(quote.delivery_job_id,job.id)||!same(quote.customer_user_id,actorId)||!same(quote.accepted_by_user_id,actorId)||!quote.accepted_at||
    quote.currency!=='USD'||!positiveMinor(quote.customer_total_cents)||Number(quote.customer_total_cents)!==Number(job.customer_total_cents)||
    quote.price_snapshot?.currency!=='USD'||job.price_snapshot?.currency!=='USD'||
    Number(quote.price_snapshot?.cents?.customerTotal)!==Number(quote.customer_total_cents)||
    Number(job.price_snapshot?.cents?.customerTotal)!==Number(quote.customer_total_cents))return unavailable('delivery_payment_quote_required');
 const amountCents=Number(quote.customer_total_cents);
 const {rows:payments}=await client.query('SELECT id FROM delivery_payments WHERE delivery_job_id=$1 AND delivery_extra_id IS NULL LIMIT 1',[job.id]);
 // Never offer Credit alongside an existing card attempt, even failed or
 // expired: its actual provider outcome needs the canonical recovery path.
 if(payments.length)return unavailable('delivery_existing_payment',amountCents);
 try {
   await assertLinkedDeliverySource(client,job);
   await credit.assertCreditRailEnabled(client);
   const participantId=process.env.DELIVERY_CREDIT_MERCHANT_PARTICIPANT_ID;
   if(!UUID.test(String(participantId||'')))return unavailable('delivery_credit_merchant_unconfigured',amountCents);
   const {rows:[participant]}=await client.query(`SELECT cp.*,p.status AS partner_status,p.settlement_currency_code,p.restaurant_id AS partner_restaurant_id
       FROM credit_participants cp JOIN oxsteed_credit_partners p ON p.id=cp.partner_id
       JOIN businesses b ON b.id=cp.business_id AND b.is_active AND b.deleted_at IS NULL
       WHERE cp.id=$1 AND cp.participant_type='delivery_merchant' AND cp.restaurant_id IS NULL AND cp.user_id IS NULL`,[participantId]);
   if(!participant||!same(participant.id,participantId)||participant.partner_restaurant_id!=null||
      !participant.business_id||!participant.partner_id)return unavailable('delivery_credit_merchant_unconfigured',amountCents);
   assertParticipantActive({participant,partner:{id:participant.partner_id,status:participant.partner_status}});
   assertSurfaceAllowed(participant,'delivery');
   if(participant.settlement_currency_code!=='USD')return unavailable('credit_partner_currency_mismatch',amountCents);
   // Require both ends of the authoritative US route. No postal-code evidence
   // is recorded by the generic courier job, so a ZIP-limited agreement must
   // fail closed rather than borrowing a merchant/food/order address.
   if(!job.origin_city||!job.origin_state||!job.destination_city||!job.destination_state||
      job.origin_country!=='US'||job.destination_country!=='US')return unavailable('credit_location_not_eligible',amountCents);
   const common={customerId:actorId,partnerId:participant.partner_id,participantId:participant.id,
     surface:'delivery',orderType:'delivery',category:'local_courier',amountCents,country:'US'};
   const agreement=await credit.findSpendAgreement(client,{...common,city:job.origin_city,state:job.origin_state});
   if(!agreement?.id||agreement.settlement_currency_code!=='USD'||!agreement.allowed_surfaces?.includes('delivery'))
     return unavailable('credit_surface_not_allowed',amountCents);
   const reverse=await credit.findSpendAgreement(client,{...common,agreementId:agreement.id,city:job.destination_city,state:job.destination_state});
   if(!same(reverse?.id,agreement.id))return unavailable('credit_location_not_eligible',amountCents);
   if(!await participantCaps(client,{participant,actorId,amountCents}))return unavailable('delivery_credit_participant_cap',amountCents);
   await assertCustomerDiditForCreditSpend(client,{customerId:actorId,amountCents});
   await credit.assertCustomerSpendCapacity(client,{customerId:actorId,amountCents,currencyCode:'USD'});
   const account=await credit.findCustomerAccount(client,actorId,'USD',false);
   if(!account||account.status!=='active'||!same(account.customer_id,actorId)||account.currency_code!=='USD'||
      account.account_type!=='customer_wallet'||account.partner_id!=null)return unavailable('credit_account_inactive',amountCents);
   if(!safeNonnegative(account.balance_cents)||!safeNonnegative(account.reserved_cents)||
      BigInt(account.balance_cents)-BigInt(account.reserved_cents)<BigInt(amountCents))return unavailable('credit_insufficient_funds',amountCents);
   // Even when all checked readiness conditions pass, no implementation has
   // approved the separate Credit→courier payable→driver settlement and
   // exact reversal contract. Never emit available:true or a debit command.
   return unavailable('delivery_credit_settlement_contract_required',amountCents);
 } catch(error) {
   if(refusalCodes.has(error?.code))return unavailable(error.code,amountCents);
   return unavailable('delivery_credit_readiness_unverified',amountCents);
 }
}

async function handle(req,res,next) {
 try{
   const readiness=await withTransaction(require('../db'),client=>assess(client,{jobId:req.params.id,actorId:req.user.id}),'delivery_credit_readiness');
   res.set('Cache-Control','no-store');
   return res.json({success:true,readiness});
 }catch(error){return next(error);}
}

module.exports={assess,handle};
