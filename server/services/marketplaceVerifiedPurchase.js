'use strict';

// The same evidence drives writes and reads. The current buyer-owned order
// must have a paid matching line and settled reconciled accounting. An
// unresolved/succeeded partial refund lacks exact line allocation in legacy
// records, so conservatively withhold the badge until that evidence is clear.
// A return for another line without a refund does not invalidate this item;
// a return for this item or a whole-order return does. No outside-payment
// proof is represented as verified platform payment.
function verifiedPurchaseSql(product,payer,{order=null,line=null}={}){
 if(!['$1','pr.product_id'].includes(product)||!['$2','pr.helper_id'].includes(payer))throw new Error('Invalid verified purchase scope');
 if((order!==null||line!==null)&&(order!=='$3'||line!=='$4'||product!=='$1'||payer!=='$2'))throw new Error('Invalid exact purchase scope');
 return `EXISTS(SELECT 1 FROM marketplace_order_items vi JOIN marketplace_orders vo ON vo.id=vi.order_id
  WHERE vi.product_id=${product} AND vo.customer_id=${payer} AND vi.quantity>0
   ${order?'AND vo.id=$3 AND vi.id=$4':''}
   AND vo.status IN ('paid','processing','completed') AND vo.completed_at IS NOT NULL
   AND EXISTS(SELECT 1 FROM marketplace_transactions vt WHERE vt.order_id=vo.id AND vt.status='succeeded'
      AND UPPER(vt.currency)=UPPER(COALESCE(vo.currency_code,'USD')) AND vt.payment_intent_id NOT LIKE 'manual:%'
      AND vt.amount_cents=vo.total_cents-COALESCE(vo.credit_paid_minor,0)-COALESCE(vo.bonus_paid_minor,0)
      AND COALESCE(vt.refunded_amount_cents,0)=0)
   AND NOT EXISTS(SELECT 1 FROM marketplace_transactions vr WHERE vr.order_id=vo.id AND COALESCE(vr.refunded_amount_cents,0)>0)
   AND NOT EXISTS(SELECT 1 FROM order_return_requests rr WHERE rr.order_id=vo.id AND rr.user_id=vo.customer_id
      AND rr.status NOT IN ('declined','cancelled')
      AND (NOT EXISTS(SELECT 1 FROM order_return_request_lines rl WHERE rl.return_request_id=rr.id)
        OR EXISTS(SELECT 1 FROM order_return_request_lines rl WHERE rl.return_request_id=rr.id AND rl.order_item_id=vi.id))))`;
}
module.exports={verifiedPurchaseSql};
