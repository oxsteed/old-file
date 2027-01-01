'use strict';

// Called under the already-locked parent order after the canonical
// refund and exact allocation have settled. Paid or processing transfers
// never change. The retained amount is read only from pinned original item
// evidence; unknown rows remain frozen at transfer preflight.
async function reconcilePartialAffiliateRefundInTransaction(client,orderId){
 await client.query(`SELECT ap.id FROM affiliate_payouts ap WHERE ap.status='pending' AND EXISTS(
   SELECT 1 FROM affiliate_commissions ac WHERE ac.payout_id=ap.id AND ac.order_id=$1 AND ac.status='confirmed')
   ORDER BY ap.id FOR UPDATE`,[orderId]);
 const {rows}=await client.query(`SELECT ac.id,ac.payout_id,ap.affiliate_program_id,
   ac.claimed_kept_cents::bigint AS prior,
   marketplace_affiliate_kept_minor(ac.id) AS retained
   FROM affiliate_commissions ac JOIN affiliate_payouts ap ON ap.id=ac.payout_id
   WHERE ac.order_id=$1 AND ac.status='confirmed' AND ap.status='pending' ORDER BY ac.id FOR UPDATE OF ac`,[orderId]);
 let adjusted=0,held=0;
 for(const r of rows){
   if(r.retained==null||r.prior==null){held++;continue;}
   const prior=BigInt(r.prior),retained=BigInt(r.retained);
   if(retained>=prior)continue;
   const delta=(prior-retained).toString();
   const zero=retained===0n;
   // Preserve original commission_cents and line evidence; only the still
   // pending payout claim's counted kept share is adjusted.
   await client.query(`UPDATE affiliate_commissions SET claimed_kept_cents=$2,
       status=CASE WHEN $2::bigint=0 THEN 'void' ELSE status END WHERE id=$1 AND status='confirmed'`,[r.id,retained.toString()]);
   const {rows:[payout]}=await client.query(`UPDATE affiliate_payouts SET
      total_commission_cents=GREATEST(total_commission_cents-$2,0),
      commission_count=GREATEST(commission_count-$3,0),
      status=CASE WHEN total_commission_cents-$2<=0 THEN 'failed' ELSE status END,
      failed_reason=CASE WHEN total_commission_cents-$2<=0 THEN 'all_commissions_voided_by_refund' ELSE failed_reason END,
      updated_at=NOW() WHERE id=$1 AND status='pending' RETURNING status`,[r.payout_id,delta,zero?1:0]);
   await client.query(`UPDATE affiliate_programs SET pending_cents=GREATEST(pending_cents-$2,0),
     total_commission_cents=GREATEST(total_commission_cents-$2,0) WHERE id=$1`,[r.affiliate_program_id,delta]);
   if(zero){
     await client.query(`UPDATE affiliate_referral_attributions ar SET first_commission_id=(
       SELECT ac.id FROM affiliate_commissions ac JOIN affiliate_programs ap ON ap.id=ac.affiliate_program_id
       WHERE ap.helper_id=ar.referred_user_id AND ac.status<>'void' ORDER BY ac.created_at,ac.id LIMIT 1
       ) WHERE ar.first_commission_id=$1 AND ar.status='confirmed'`,[r.id]);
     await client.query(`UPDATE affiliate_referral_attributions SET status='pending',converted_at=NULL
       WHERE first_commission_id IS NULL AND status='confirmed' AND referred_user_id=(SELECT helper_id FROM affiliate_programs WHERE id=$1)`,[r.affiliate_program_id]);
   }
   if(payout?.status==='failed')await client.query(`UPDATE affiliate_commissions SET status='pending',payout_id=NULL,claimed_kept_cents=NULL
     WHERE payout_id=$1 AND status='confirmed'`,[r.payout_id]);
   adjusted++;
 }
 return {adjusted,held};
}
module.exports={reconcilePartialAffiliateRefundInTransaction};
