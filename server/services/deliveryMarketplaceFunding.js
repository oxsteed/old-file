'use strict';

const AppError = require('../utils/appError');
const unavailable=()=>new AppError('Source is unavailable for a separate local courier booking',409,'delivery_source_ineligible');
const same=(a,b)=>a!=null&&b!=null&&String(a)===String(b);
function minor(value) {
  if (value==null) return 0;
  if ((typeof value!=='number'&&typeof value!=='string') || !/^\d+$/.test(String(value))) throw unavailable();
  const result=Number(value);
  if (!Number.isSafeInteger(result)||result<0) throw unavailable();
  return result;
}

// This verifies ONLY the goods order. Nothing here spends, reserves, or
// refunds Credit, assigns drivers, or satisfies the separate courier fee.
// Caller has already checked the source actor and route and, for mutations,
// locked the marketplace parent/child. Keep that lock throughout authorization.
async function assertMarketplaceFunding(db,{order,suborder,sourceId,lock=false}) {
  if (!order||!suborder||!same(suborder.id,sourceId)||!same(suborder.order_id,order.id)
    || !order.customer_id||!suborder.seller_business_id||order.status!=='paid'||suborder.status!=='paid'
    || order.currency_code!=='USD'||suborder.currency_code!=='USD'||order.hub_marketplace_order_id!=null
    || minor(order.bonus_paid_minor)!==0||minor(suborder.bonus_paid_minor)!==0||minor(suborder.manual_paid_minor)!==0) throw unavailable();
  const total=minor(order.total_cents), credit=minor(order.credit_paid_minor);
  if (!total||credit>total||minor(suborder.credit_paid_minor)!==credit) throw unavailable();
  for(const field of ['subtotal_cents','tax_cents','shipping_cents','discount_cents','total_cents']) {
    if(minor(order[field])!==minor(suborder[field])) throw unavailable();
  }
  const residual=total-credit;
  const id=String(order.id);
  // Lock existing card row before evaluating current Stripe refund evidence;
  // order/refund writers use the exact marketplace parent lock as well.
  const {rows:transactions}=await db.query(`SELECT id,payment_intent_id,amount_cents,currency,status,refunded_amount_cents
    FROM marketplace_transactions WHERE order_id=$1 ORDER BY id${lock?' FOR UPDATE':''}`,[id]);
  const succeeded=transactions.filter(t=>t.status==='succeeded');
  if(succeeded.length!==1||transactions.some(t=>!['succeeded','canceled','cancelled','failed'].includes(t.status)||minor(t.refunded_amount_cents)!==0)) throw unavailable();
  const card=succeeded[0];
  if(String(card.currency).toUpperCase()!=='USD'||minor(card.amount_cents)!==residual
    || (residual>0?!/^pi_[A-Za-z0-9_]+$/.test(String(card.payment_intent_id)):credit<=0||card.payment_intent_id!==`credit:${id}`)) throw unavailable();
  const {rows:[source]}=await db.query(`SELECT
     (SELECT count(*) FROM marketplace_suborders WHERE order_id=$1)=1 AS single_child,
     EXISTS(SELECT 1 FROM marketplace_order_items WHERE order_id=$1 AND suborder_id=$2) AS has_items,
     NOT EXISTS(SELECT 1 FROM marketplace_order_items i LEFT JOIN marketplace_products p ON p.id=i.product_id
       WHERE i.order_id=$1 AND (i.suborder_id IS DISTINCT FROM $2::bigint OR p.id IS NULL OR p.is_digital IS TRUE
         OR i.fulfilled_quantity<>0 OR p.source IS DISTINCT FROM 'business' OR p.source_business_id IS DISTINCT FROM $3::integer)) AS physical,
     NOT EXISTS(SELECT 1 FROM marketplace_transaction_refunds r WHERE r.order_id=$1 AND r.status IN ('pending','succeeded')) AS no_refund,
     NOT EXISTS(SELECT 1 FROM stripe_chargebacks c WHERE c.stripe_payment_intent_id=$4) AS no_chargeback`,
    [id,sourceId,suborder.seller_business_id,card.payment_intent_id]);
  if(!source||!source.single_child||!source.has_items||!source.physical||!source.no_refund||!source.no_chargeback) throw unavailable();

  // Do not accept legacy, orphan or ambiguous allocation rows. A held
  // wallet balance is NOT a paid goods purchase.
  const {rows:allocations}=await db.query(`SELECT * FROM marketplace_credit_allocations WHERE order_id=$1 ORDER BY id${lock?' FOR UPDATE':''}`,[id]);
  if(!credit) {
    if(allocations.length) throw unavailable();
    // Card-only source, exact existing transaction and zero Credit tender.
    const {rows:[unexpected]}=await db.query(`SELECT EXISTS(SELECT 1 FROM oxsteed_credit_holds WHERE reference_type='marketplace_order' AND reference_id=$1)
       OR EXISTS(SELECT 1 FROM oxsteed_credit_transactions WHERE reference_type='marketplace_order' AND reference_id=$1 AND transaction_type='purchase') AS found`,[id]);
    if(unexpected?.found!==false) throw unavailable();
    return;
  }
  if(allocations.length!==1) throw unavailable();
  const allocation=allocations[0];
  if(!same(allocation.suborder_id,sourceId)||!same(allocation.seller_business_id,suborder.seller_business_id)
    ||minor(allocation.amount_minor)!==credit||minor(allocation.refunded_minor)!==0||allocation.status!=='captured'
    ||!allocation.hold_id||!allocation.purchase_transaction_id) throw unavailable();

  // Lock in the same order as canonical capture/restore: allocation ->
  // hold -> purchase. The Credit refund service locks the purchase row,
  // dispute opening takes a SHARE lock on it. Inspect refunds/disputes in
  // a subsequent READ COMMITTED statement after any lock wait.
  const {rows:holds}=await db.query(`SELECT * FROM oxsteed_credit_holds WHERE reference_type='marketplace_order' AND reference_id=$1 ORDER BY id${lock?' FOR UPDATE':''}`,[id]);
  if(holds.length!==1) throw unavailable();
  const hold=holds[0];
  if(!same(hold.id,allocation.hold_id)||hold.status!=='captured'||!hold.captured_at
    ||!same(hold.customer_id,order.customer_id)||hold.currency_code!=='USD'||minor(hold.amount_cents)!==credit
    ||!same(hold.captured_transaction_id,allocation.purchase_transaction_id)) throw unavailable();
  const {rows:purchases}=await db.query(`SELECT t.* FROM oxsteed_credit_transactions t
    WHERE t.reference_type='marketplace_order' AND t.reference_id=$1 AND t.transaction_type='purchase'
    ORDER BY t.id${lock?' FOR UPDATE OF t':''}`,[id]);
  if(purchases.length!==1) throw unavailable();
  const purchase=purchases[0];
  if(!same(purchase.id,allocation.purchase_transaction_id)||purchase.status!=='posted'||!purchase.posted_at||purchase.reversed_at
    ||purchase.currency_code!=='USD'||minor(purchase.amount_cents)!==credit||!same(purchase.debit_account_id,hold.account_id)
    ||!same(purchase.partner_id,hold.partner_id)||!same(purchase.agreement_id,hold.agreement_id)) throw unavailable();

  // Original buyer wallet -> exact enrolled seller payable, matching
  // agreement and exact journal pair. No currently estimated balance,
  // no generic wallet credit, no client assertions, no fabricated receipt.
  const {rows:[proof]}=await db.query(`SELECT
     EXISTS(SELECT 1 FROM oxsteed_credit_accounts a WHERE a.id=$2 AND a.account_type='customer_wallet'
       AND a.customer_id=$4 AND a.partner_id IS NULL AND a.currency_code='USD') AS buyer,
     EXISTS(SELECT 1 FROM oxsteed_credit_accounts a JOIN credit_participants p ON p.partner_id=a.partner_id
       JOIN oxsteed_credit_partner_agreements g ON g.partner_id=a.partner_id AND g.id=$6
       WHERE a.id=$3 AND a.account_type='partner_payable' AND a.customer_id IS NULL AND a.currency_code='USD'
         AND a.partner_id=$5 AND p.participant_type='product_seller' AND p.business_id=$7
         AND p.status='active' AND p.didit_verified IS TRUE AND 'products'=ANY(p.allowed_surfaces)) AS seller,
     (SELECT count(*) FROM oxsteed_credit_transaction_entries e WHERE e.transaction_id=$1)=2 AS exact_entries,
     EXISTS(SELECT 1 FROM oxsteed_credit_transaction_entries e WHERE e.transaction_id=$1 AND e.account_id=$2
       AND e.entry_side='debit' AND e.amount_cents=$8) AS exact_debit,
     EXISTS(SELECT 1 FROM oxsteed_credit_transaction_entries e WHERE e.transaction_id=$1 AND e.account_id=$3
       AND e.entry_side='credit' AND e.amount_cents=$8) AS exact_credit,
     NOT EXISTS(SELECT 1 FROM oxsteed_credit_transactions r WHERE r.reference_type='oxsteed_credit_purchase'
       AND r.reference_id=$1::uuid::text AND r.transaction_type='refund' AND r.status IN ('pending','posted')) AS no_credit_refund,
     NOT EXISTS(SELECT 1 FROM oxsteed_credit_disputes d WHERE d.transaction_id=$1) AS no_credit_dispute`,
    [purchase.id,purchase.debit_account_id,purchase.credit_account_id,order.customer_id,purchase.partner_id,
      purchase.agreement_id,suborder.seller_business_id,credit]);
  if(!proof||Object.values(proof).some(value=>value!==true)) throw unavailable();
}

module.exports={assertMarketplaceFunding};
