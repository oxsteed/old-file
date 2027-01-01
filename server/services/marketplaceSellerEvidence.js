'use strict';
const pool=require('../db');

// Immutable child ownership and checkout component evidence. Gross merchandise
// is not a fiat payable. Physical return allocation is counted only once the
// canonical refund settles and its buyer amount reconciles.
const evidenceSql=`WITH refund_rows AS (
 SELECT r.id,r.order_id,r.amount_cents,
   COALESCE(r.status='succeeded' AND r.settled_at IS NOT NULL,FALSE) AS settled,
   l.suborder_id,l.amount_minor AS linked_total,l.cash_minor,
   COALESCE(SUM(a.buyer_portion_minor),0)::bigint AS allocated_buyer,
   COALESCE(SUM(a.gross_merchandise_minor),0)::bigint AS allocated_gross,
   COUNT(a.order_item_id)::int AS allocation_count
 FROM marketplace_transaction_refunds r
 LEFT JOIN marketplace_return_refund_links l ON l.refund_id=r.id AND l.order_id=r.order_id
 LEFT JOIN marketplace_refund_item_allocations a ON a.refund_id=r.id
 WHERE r.status IN ('succeeded','pending')
 GROUP BY r.id,l.suborder_id,l.amount_minor,l.cash_minor
), order_refunds AS (
 SELECT order_id,
   COALESCE(SUM(amount_cents) FILTER (WHERE settled),0)::bigint AS settled_cash,
   BOOL_OR(NOT settled) AS pending_refund,
   BOOL_OR(NOT settled OR suborder_id IS NULL OR linked_total IS NULL OR allocation_count=0 OR allocated_buyer<>linked_total OR cash_minor<>amount_cents) AS refund_unallocated
 FROM refund_rows GROUP BY order_id
), child_refunds AS (
 SELECT suborder_id,COALESCE(SUM(allocated_gross),0)::bigint AS gross_reversed,
        COALESCE(SUM(allocated_buyer),0)::bigint AS buyer_reversed
 FROM refund_rows WHERE settled AND suborder_id IS NOT NULL AND linked_total=allocated_buyer AND cash_minor=amount_cents
 GROUP BY suborder_id
), child_totals AS (
 SELECT order_id,SUM(subtotal_cents)::bigint AS subtotal,SUM(tax_cents)::bigint AS tax,
   SUM(shipping_cents)::bigint AS shipping,SUM(discount_cents)::bigint AS discount,
   SUM(total_cents)::bigint AS total,SUM(credit_paid_minor)::bigint AS credit,
   SUM(bonus_paid_minor)::bigint AS bonus,SUM(manual_paid_minor)::bigint AS manual
 FROM marketplace_suborders GROUP BY order_id
), tx AS (
 SELECT order_id,COUNT(*)::int AS transactions,
   SUM(amount_cents)::bigint AS amount,SUM(COALESCE(refunded_amount_cents,0))::bigint AS refunded,
   BOOL_AND(UPPER(currency)='USD') AS usd
 FROM marketplace_transactions WHERE status IN ('succeeded','refunded') GROUP BY order_id
), child AS (
 SELECT s.*,b.business_name,o.status AS parent_status,o.platform_fee_cents,
   COALESCE(cr.gross_reversed,0)::bigint AS gross_reversed,COALESCE(cr.buyer_reversed,0)::bigint AS buyer_reversed,
   COALESCE(r.refund_unallocated,FALSE) AS refund_unallocated,
   COALESCE(tx.refunded,0)=COALESCE(r.settled_cash,0) AS cash_refunds_reconcile,
   (o.status='refunded' AND o.total_cents>0 AND ct.bonus=0 AND ct.credit=0 AND ct.manual=0
     AND tx.transactions=1 AND tx.usd AND tx.amount=o.total_cents AND tx.refunded=o.total_cents
     AND tx.refunded=COALESCE(r.settled_cash,0) AND NOT COALESCE(r.pending_refund,FALSE)) AS pure_card_full_reversed,
   (ct.subtotal=o.subtotal_cents AND ct.tax=COALESCE(o.tax_cents,0) AND ct.shipping=COALESCE(o.shipping_cents,0)
     AND ct.discount=COALESCE(o.discount_cents,0) AND ct.total=o.total_cents AND ct.bonus=COALESCE(o.bonus_paid_minor,0)
     AND ct.credit=COALESCE(o.credit_paid_minor,0)
     AND tx.transactions=1 AND tx.usd AND tx.amount=ct.total-ct.bonus-ct.credit) AS payment_matches,
   (s.subtotal_cents=COALESCE((SELECT SUM(i.total_price_cents) FROM marketplace_order_items i WHERE i.order_id=s.order_id AND i.suborder_id=s.id),0)) AS lines_match,
   (s.discount_cents=0 OR EXISTS(SELECT 1 FROM promo_redemptions pr WHERE pr.surface='marketplace' AND pr.reference_id=o.id::text
     AND pr.funded_by='platform' AND pr.currency_code=s.currency_code AND pr.discount_cents=o.discount_cents
     AND pr.redeemed_at IS NOT NULL)) AS promo_known,
   CASE WHEN s.credit_paid_minor=0 THEN 0 WHEN EXISTS(
     SELECT 1 FROM marketplace_credit_allocations a JOIN oxsteed_credit_transactions t ON t.id=a.purchase_transaction_id
     JOIN oxsteed_credit_partners p ON p.id=t.partner_id AND p.business_id=s.seller_business_id
     WHERE a.order_id=s.order_id AND a.suborder_id=s.id AND a.seller_business_id=s.seller_business_id
       AND a.amount_minor=s.credit_paid_minor AND a.status IN ('captured','partially_refunded','refunded')
       AND t.transaction_type='purchase' AND t.status='posted' AND t.currency_code=s.currency_code
       AND t.reference_type='marketplace_order' AND t.reference_id=s.order_id::text AND t.amount_cents=a.amount_minor
     ) THEN (SELECT a.amount_minor-a.refunded_minor FROM marketplace_credit_allocations a WHERE a.suborder_id=s.id)
     ELSE NULL END AS credit_ledger_minor,
   (s.manual_paid_minor=0 OR EXISTS(SELECT 1 FROM marketplace_manual_payments m WHERE m.order_id=s.order_id
     AND m.status='confirmed' AND m.confirmed_at IS NOT NULL AND m.currency_code=s.currency_code
     AND m.amount_minor=ct.manual AND m.payee_id=s.seller_owner_id)) AS manual_evidence,
   EXISTS(SELECT 1 FROM marketplace_transactions m JOIN stripe_chargebacks cb ON cb.stripe_payment_intent_id=m.payment_intent_id
    WHERE m.order_id=o.id AND cb.stripe_status IN ('needs_response','warning_needs_response','under_review','warning_under_review','lost','charge_refunded')) AS disputed
 FROM marketplace_suborders s JOIN marketplace_orders o ON o.id=s.order_id
 JOIN child_totals ct ON ct.order_id=s.order_id LEFT JOIN businesses b ON b.id=s.seller_business_id
 LEFT JOIN tx ON tx.order_id=s.order_id LEFT JOIN order_refunds r ON r.order_id=s.order_id LEFT JOIN child_refunds cr ON cr.suborder_id=s.id
 WHERE s.seller_business_id IS NOT NULL AND (o.status IN ('paid','processing','completed','refunded') OR (o.status='cancelled' AND tx.transactions>0))
), scoped AS (
 SELECT *,COALESCE(((refund_unallocated IS FALSE AND cash_refunds_reconcile AND gross_reversed<=subtotal_cents) OR pure_card_full_reversed),FALSE) AS reversal_known,
  CASE WHEN pure_card_full_reversed THEN subtotal_cents ELSE gross_reversed END AS exact_gross_reversed
 FROM child
)
SELECT seller_business_id AS business_id,business_name,currency_code,COUNT(*)::int AS orders,
 SUM(subtotal_cents)::bigint AS gross_minor,SUM(tax_cents)::bigint AS tax_minor,SUM(shipping_cents)::bigint AS shipping_minor,
 SUM(discount_cents)::bigint AS discount_minor,BOOL_AND(promo_known) AS discount_funding_known,
 SUM(credit_paid_minor)::bigint AS credit_tender_minor,SUM(bonus_paid_minor)::bigint AS bonus_minor,
 SUM(manual_paid_minor)::bigint AS manual_minor,BOOL_AND(manual_evidence) AS manual_evidence_known,
 CASE WHEN BOOL_AND(credit_ledger_minor IS NOT NULL) THEN SUM(credit_ledger_minor)::bigint ELSE NULL END AS credit_ledger_minor,
 BOOL_AND(platform_fee_cents=0 AND platform_fee_cents IS NOT NULL) AS platform_fee_known,
 CASE WHEN BOOL_AND(reversal_known) THEN SUM(exact_gross_reversed)::bigint ELSE NULL END AS gross_reversed_minor,
 CASE WHEN BOOL_AND(COALESCE(reversal_known AND lines_match AND payment_matches AND promo_known
    AND platform_fee_cents=0 AND NOT disputed AND manual_evidence AND credit_ledger_minor IS NOT NULL,FALSE))
 THEN SUM(subtotal_cents-exact_gross_reversed)::bigint ELSE NULL END AS retained_gross_minor,
 COUNT(*) FILTER (WHERE NOT COALESCE(reversal_known AND lines_match AND payment_matches AND promo_known
    AND platform_fee_cents=0 AND NOT disputed AND manual_evidence AND credit_ledger_minor IS NOT NULL,FALSE))::int AS review_orders
 FROM scoped GROUP BY seller_business_id,business_name,currency_code ORDER BY gross_minor DESC LIMIT $1`;

const minor=v=>v==null?null:(Number.isSafeInteger(Number(v))&&Number(v)>=0?Number(v):null);
function sellerEvidence(row){
 return {businessId:row.business_id,businessName:row.business_name||null,currencyCode:row.currency_code,orders:Number(row.orders),
  grossMinor:minor(row.gross_minor),taxMinor:minor(row.tax_minor),shippingMinor:minor(row.shipping_minor),
  discountMinor:minor(row.discount_minor),discountFundingKnown:row.discount_funding_known===true,
  creditTenderMinor:minor(row.credit_tender_minor),bonusMinor:minor(row.bonus_minor),manualMinor:minor(row.manual_minor),
  manualEvidenceKnown:row.manual_evidence_known===true,creditLedgerMinor:minor(row.credit_ledger_minor),
  platformFeeKnown:row.platform_fee_known===true,refundShareMinor:minor(row.gross_reversed_minor),
  retainedGrossMinor:minor(row.retained_gross_minor),reviewOrders:Number(row.review_orders),
  // No general retail fiat rail. A known gross is not an approved seller payout.
  payableMinor:null,payoutState:'rail_not_available'};
}
async function adminRetailSellerEvidence({limit=100,db=pool}={}){
 const {rows}=await db.query(evidenceSql,[Math.min(Math.max(Number(limit)||100,1),500)]);
 const {rows:[legacy]}=await db.query(`SELECT COUNT(*)::int AS count FROM marketplace_orders o
 WHERE (o.status IN ('paid','processing','completed','refunded') OR (o.status='cancelled' AND EXISTS(SELECT 1 FROM marketplace_transactions t WHERE t.order_id=o.id AND t.status IN ('succeeded','refunded'))))
 AND EXISTS (SELECT 1 FROM marketplace_order_items i WHERE i.order_id=o.id AND NOT EXISTS
   (SELECT 1 FROM marketplace_suborders s WHERE s.id=i.suborder_id AND s.order_id=o.id AND s.seller_business_id IS NOT NULL))`);
 return {sellers:rows.map(sellerEvidence),unattributedOrders:Number(legacy?.count||0)};
}
module.exports={adminRetailSellerEvidence,sellerEvidence,evidenceSql};
