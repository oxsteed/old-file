'use strict';
// A proposal is not a payable. No adapter for canonical Credit or Stripe
// transfers is imported here; those rails are not general retail liabilities.
const {createHash}=require('node:crypto');
const {calculate,validate}=require('../pricing/operationalPolicySpecs/retail_settlement');
const enabled=()=>process.env.MARKETPLACE_RETAIL_SETTLEMENT_PLANNING_ENABLED==='true';
async function policy(db){
 if(!enabled())return null;
 const {rows:[r]}=await db.query(`SELECT revision,terms FROM pricing_operational_policies
  WHERE policy_key='retail_settlement' AND status='reviewed' AND approved_by IS NOT NULL AND approved_by<>created_by
    AND approved_at IS NOT NULL AND effective_from IS NULL AND effective_to IS NULL
  ORDER BY revision DESC LIMIT 1`);
 if(!r)return null;
 try{validate(r.terms);if(r.terms.configured!==1||!Number.isSafeInteger(r.revision)||r.revision<1)return null;}
 catch{return null;}
 return {revision:r.revision,values:r.terms};
}
const base={mode:'review_only',payoutEnabled:false,payableMinor:null,actualFeeMinor:null,actualReserveMinor:null};
function worksheet(evidence,reviews,terms){
 if(!enabled())return {...base,state:'disabled'};
 if(!terms)return {...base,state:'policy_unreviewed'};
 if(!evidence.reviewable||evidence.exactRefundedMerchandiseMinor==null)return {...base,state:'evidence_unreconciled',policyRevision:terms.revision};
 const review=reviews.find(r=>r.state==='evidence_confirmed'&&r.current&&r.evidenceHash===evidence.evidenceHash&&r.observedMerchandiseMinor===evidence.grossMinor);
 if(!review)return {...base,state:'evidence_review_required',policyRevision:terms.revision};
 const receipt=evidence.lastReceivedAt==null?NaN:new Date(evidence.lastReceivedAt).getTime();
 const now=evidence.observedAt==null?NaN:new Date(evidence.observedAt).getTime();
 if(!Number.isFinite(receipt)||!Number.isFinite(now)||receipt>now)return {...base,state:'receipt_time_unverified',policyRevision:terms.revision};
 const end=receipt+terms.values.returnWindowHours*3600000,release=end+terms.values.reserveHoldHours*3600000;
 const calc=calculate(terms.values,{grossMerchandiseMinor:evidence.grossMinor,refundedMerchandiseMinor:evidence.exactRefundedMerchandiseMinor});
 const basis={policyRevision:terms.revision,reviewId:review.id,evidenceHash:evidence.evidenceHash,terms:terms.values,
  receiptAt:new Date(receipt).toISOString(),modeledReturnWindowEndsAt:new Date(end).toISOString(),modeledReserveWindowEndsAt:new Date(release).toISOString()};
 return {...calc,...basis,mode:'review_only',basisDigest:createHash('sha256').update(JSON.stringify([basis,calc])).digest('hex'),
  state:now<end?'modeled_return_window_open':now<release?'modeled_reserve_window_open':'modeled_windows_elapsed'};
}
module.exports={enabled,policy,worksheet};
