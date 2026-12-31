'use strict';
// Printed sale receipts are presentation records; posted canonical journal
// movements are the only monetary evidence. Never mutate ledger history.
const purchaseJoin=`JOIN credit_print_editions e ON e.id=s.edition_id
  JOIN oxsteed_credit_cards card ON card.id=e.card_id
  JOIN credit_participants participant ON participant.id=s.participant_id
  JOIN oxsteed_credit_transactions p ON p.id::text=s.purchase_id
  AND p.transaction_type='purchase' AND p.status='posted'
  AND p.reference_type='credit_print_sale' AND p.reference_id=s.id::text
  AND p.amount_cents=s.amount_minor AND p.currency_code=s.currency_code
  AND p.debit_account_id=card.account_id AND p.partner_id=participant.partner_id
  JOIN oxsteed_credit_accounts payable ON payable.id=p.credit_account_id AND payable.account_type='partner_payable' AND payable.partner_id=p.partner_id AND payable.currency_code=p.currency_code
  JOIN oxsteed_credit_accounts wallet ON wallet.id=p.debit_account_id AND wallet.account_type='customer_wallet' AND wallet.customer_id=card.customer_id AND wallet.currency_code=p.currency_code`;
const refundJoin=`JOIN oxsteed_credit_transactions r ON r.reference_type='oxsteed_credit_purchase'
  AND r.reference_id=p.purchase_id::text AND r.transaction_type='refund' AND r.status='posted'
  AND r.currency_code=p.currency_code AND r.partner_id IS NOT DISTINCT FROM p.partner_id
  AND r.debit_account_id=p.credit_account_id AND r.credit_account_id=p.debit_account_id`;
const disputeJoin=`JOIN oxsteed_credit_disputes d ON d.transaction_id=p.purchase_id AND d.customer_id=p.customer_id
  JOIN oxsteed_credit_transactions a ON a.reference_type='oxsteed_credit_dispute'
   AND a.reference_id=d.id::text AND a.transaction_type='adjustment' AND a.status='posted'
   AND a.currency_code=p.currency_code
   AND (a.debit_account_id=p.debit_account_id OR a.credit_account_id=p.debit_account_id)
  JOIN oxsteed_credit_accounts treasury ON treasury.id=CASE WHEN a.credit_account_id=p.debit_account_id
   THEN a.debit_account_id ELSE a.credit_account_id END AND treasury.account_type='platform_treasury'`;
function number(value){
  const n=Number(value||0);
  if(!Number.isSafeInteger(n))throw new Error('credit_print_reconciliation_amount');
  return n;
}
async function enrichReceipt(db,saleRow,baseReceipt){
  if(!saleRow.purchase_id)return baseReceipt;
  const {rows:[r]}=await db.query(`WITH sale AS (
      SELECT s.id,s.refund_id,p.id AS purchase_id,p.amount_cents,p.debit_account_id,p.credit_account_id,p.currency_code,p.partner_id,wallet.customer_id
      FROM credit_print_sales s ${purchaseJoin} WHERE s.id=$1
    ), refunds AS (
      SELECT COALESCE(sum(r.amount_cents),0) AS total,
        COALESCE(sum(r.amount_cents) FILTER(WHERE r.id::text IS DISTINCT FROM p.refund_id),0) AS external,
        count(*) AS n, count(*) FILTER(WHERE r.id::text=p.refund_id) AS recorded
      FROM sale p ${refundJoin}
    ), dispute_adjustments AS (
      SELECT COALESCE(sum(CASE WHEN a.credit_account_id=p.debit_account_id THEN a.amount_cents ELSE -a.amount_cents END),0) AS total,count(*) AS n
      FROM sale p ${disputeJoin}
    )
    SELECT EXISTS(SELECT 1 FROM sale) AS found, refunds.total AS refund_total, refunds.external AS external_refunds, refunds.recorded AS recorded_refund,
      dispute_adjustments.total AS dispute_credit, (refunds.n+dispute_adjustments.n) AS adjustment_count,
      (SELECT d.status FROM sale p JOIN oxsteed_credit_disputes d ON d.transaction_id=p.purchase_id AND d.customer_id=p.customer_id ORDER BY d.updated_at DESC,d.id DESC LIMIT 1) AS dispute_status
    FROM refunds CROSS JOIN dispute_adjustments`,[saleRow.id]);
  if(!r?.found)return {...baseReceipt,state:'reconciliation_required',reconciliationRequired:true};
  const totalRefundMinor=number(r.refund_total), gross=number(saleRow.amount_minor);
  const invalid=totalRefundMinor<0||totalRefundMinor>gross||(Boolean(saleRow.refund_id)&&number(r.recorded_refund)!==1)||(saleRow.state==='refunded'&&totalRefundMinor!==gross);
  const state=invalid?'reconciliation_required':totalRefundMinor===gross?'refunded':totalRefundMinor>0?'partially_refunded':baseReceipt.state;
  return {...baseReceipt,state,
    totalRefundMinor,externalRefundMinor:number(r.external_refunds),
    disputeCreditMinor:number(r.dispute_credit),disputeStatus:r.dispute_status||null,
    adjustmentCount:number(r.adjustment_count),merchantNetMinor:gross-totalRefundMinor,reconciliationRequired:invalid};
}
async function closeoutAdjustments(db,{terminalId,cashierId,participantId,from,to}){
  const {rows}=await db.query(`WITH scoped AS (
      SELECT s.id,s.state,s.refund_id,p.id AS purchase_id,p.amount_cents,p.debit_account_id,p.credit_account_id,p.currency_code,p.partner_id,p.created_at,wallet.customer_id
      FROM credit_print_sales s ${purchaseJoin}
      WHERE s.terminal_id=$1 AND s.cashier_id=$2 AND s.participant_id=$3
    ), movements AS (
      SELECT p.currency_code,p.amount_cents AS gross,0::bigint AS refunds,0::bigint AS external_refunds,0::bigint AS dispute_credit,1 AS entries,0 AS adjustments FROM scoped p
      WHERE p.created_at >= $4 AND p.created_at < $5
      UNION ALL
      SELECT p.currency_code,0,r.amount_cents,CASE WHEN r.id::text IS DISTINCT FROM p.refund_id THEN r.amount_cents ELSE 0 END,0,1,0 FROM scoped p ${refundJoin}
      WHERE r.created_at >= $4 AND r.created_at < $5
      UNION ALL
      SELECT p.currency_code,0,0,0,CASE WHEN a.credit_account_id=p.debit_account_id THEN a.amount_cents ELSE -a.amount_cents END,0,1 FROM scoped p ${disputeJoin}
      WHERE a.created_at >= $4 AND a.created_at < $5
    ), refund_totals AS (
      SELECT p.id,sum(r.amount_cents) AS total,
        count(*) FILTER(WHERE r.id::text=p.refund_id) AS recorded
      FROM scoped p ${refundJoin} GROUP BY p.id
    ), invalid AS (
      SELECT count(*) AS n FROM credit_print_sales s
      WHERE s.terminal_id=$1 AND s.cashier_id=$2 AND s.participant_id=$3
        AND s.purchase_id IS NOT NULL AND ((s.paid_at >= $4 AND s.paid_at < $5) OR (s.refunded_at >= $4 AND s.refunded_at < $5)
          OR EXISTS(SELECT 1 FROM oxsteed_credit_transactions r WHERE r.reference_type='oxsteed_credit_purchase' AND r.reference_id=s.purchase_id AND r.status='posted' AND r.created_at >= $4 AND r.created_at < $5))
        AND (NOT EXISTS(SELECT 1 FROM scoped p WHERE p.id=s.id)
          OR EXISTS(SELECT 1 FROM scoped p LEFT JOIN refund_totals rt ON rt.id=p.id
            WHERE p.id=s.id AND (COALESCE(rt.total,0)>p.amount_cents
              OR (p.refund_id IS NOT NULL AND COALESCE(rt.recorded,0)<>1)
              OR (p.state='refunded' AND COALESCE(rt.total,0)<>p.amount_cents))))
    )
    SELECT currency_code AS currency,sum(entries) AS entries,sum(gross) AS gross,sum(refunds) AS refunds,
      sum(external_refunds) AS "externalRefunds",sum(dispute_credit) AS "disputeCredits",
      sum(adjustments) AS "adjustmentCount",sum(gross-refunds) AS net,(SELECT n FROM invalid) AS invalid_count
    FROM movements GROUP BY currency_code
    UNION ALL
    SELECT NULL,0,0,0,0,0,0,0,n FROM invalid WHERE NOT EXISTS(SELECT 1 FROM movements)`,
    [terminalId,cashierId,participantId,from,to]);
  return {totals:rows.filter(r=>r.currency!=null).map(({invalid_count,...r})=>r),reconciliationRequiredCount:number(rows[0]?.invalid_count)};
}
module.exports={enrichReceipt,closeoutAdjustments};
