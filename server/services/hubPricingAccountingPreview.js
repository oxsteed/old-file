'use strict';
// Pure, hypothetical accounting. No database, journal writer, approval,
// payment, tax engine or settlement writer dependencies are permitted here.
const {AppError}=require('../middleware/errorHandler');

const MAX=2147483647n;
const META=Object.freeze({
 mode:'simulation_only',activationAllowed:false,actualFeeMinor:'0',
 feeTaxAllocation:null
});
function need(ok){if(!ok)throw new AppError('Invalid pricing simulation input',400,'hub_pricing_preview_input');}
function shape(v,keys){
 need(v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===keys.slice().sort().join(','));
}
function amount(v){
 need((typeof v==='number'&&Number.isSafeInteger(v)&&v>=0)||
  (typeof v==='string'&&/^(0|[1-9][0-9]{0,9})$/.test(v)));
 const n=BigInt(v);need(n<=MAX);return n;
}
function rate(v,max){need(Number.isSafeInteger(v)&&v>=0&&v<=max);return BigInt(v);}
function period(v){need(typeof v==='string'&&/^[2-9][0-9]{3}-(0[1-9]|1[0-2])$/.test(v));return v;}
function ref(v){need(typeof v==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(v));return v;}
const PARTS=['merchandiseMinor','buyerTaxMinor','shippingMinor','depositMinor'];
function parts(v){return PARTS.map(k=>amount(v[k]));}
function sum(a){return a.reduce((s,n)=>s+n,0n);}
function serialise(obj){return Object.fromEntries(Object.entries(obj).map(([k,v])=>[k,typeof v==='bigint'?String(v):v]));}
function components(a){return Object.fromEntries(PARTS.map((k,i)=>[k,String(a[i])]));}
function makePeriod(period){return {period,merchandiseGrossMinor:0n,merchandiseRefundMinor:0n,buyerTaxGrossMinor:0n,buyerTaxRefundMinor:0n,
 shippingGrossMinor:0n,shippingRefundMinor:0n,depositReceivedMinor:0n,depositReturnedMinor:0n,feeDebitMinor:0n,feeCreditMinor:0n};}

// Original merchandise-only fee is floored once. Cumulative reversal uses
// the pinned original fee/base ratio, then takes only the new delta. Thus
// arbitrarily split eligible refunds cannot exceed the original charge or
// leave a rounding remainder after the full merchandise amount is returned.
function marketplacePreview(input){
 shape(input,[...PARTS,'rateBps','salePeriod','refunds']);
 const original=parts(input),bps=rate(input.rateBps,9999),salePeriod=period(input.salePeriod);
 need(original[0]>0n&&sum(original)<=MAX&&Array.isArray(input.refunds)&&input.refunds.length<=100);
 const originalFee=original[0]*bps/10000n;
 const consumed=PARTS.map(()=>0n),seen=new Set(),periods=new Map([[salePeriod,makePeriod(salePeriod)]]);
 const sale=periods.get(salePeriod);
 [sale.merchandiseGrossMinor,sale.buyerTaxGrossMinor,sale.shippingGrossMinor,sale.depositReceivedMinor]=original;
 sale.feeDebitMinor=originalFee;
 let priorPeriod=salePeriod,priorCredit=0n;
 const refunds=[];
 for(const row of input.refunds){
  shape(row,[...PARTS,'referenceId','period']);
  const id=ref(row.referenceId),p=period(row.period),a=parts(row);
  // A reference denotes one modeled refund event, not verified journal
  // evidence. Duplicate/conflicting reference is rejected, never silently
  // summed or deduplicated.
  need(!seen.has(id)&&p>=priorPeriod&&sum(a)>0n);seen.add(id);priorPeriod=p;
  a.forEach((n,i)=>{consumed[i]+=n;need(consumed[i]<=original[i]);});
  const cumulative=originalFee*consumed[0]/original[0],delta=cumulative-priorCredit;
  priorCredit=cumulative;
  const v=periods.get(p)||makePeriod(p);periods.set(p,v);
  v.merchandiseRefundMinor+=a[0];v.buyerTaxRefundMinor+=a[1];v.shippingRefundMinor+=a[2];v.depositReturnedMinor+=a[3];
  v.feeCreditMinor+=delta;
  refunds.push({referenceId:id,period:p,...components(a),feeReversalMinor:String(delta),cumulativeFeeReversalMinor:String(cumulative)});
 }
 return {...META,currency:'HTG',proposedFeeMinor:String(originalFee),proposedFeeReversalMinor:String(priorCredit),
  proposedNetFeeMinor:String(originalFee-priorCredit),remainingMerchandiseMinor:String(original[0]-consumed[0]),refunds,
  periods:[...periods.values()].map(p=>serialise({...p,signedFeeMinor:p.feeDebitMinor-p.feeCreditMinor,
   // Excludes deposit (liability), collected buyer tax and shipping. This
   // is not a payout, realized profit or settlement amount.
   merchandiseNetAfterFeeMinor:p.merchandiseGrossMinor-p.merchandiseRefundMinor-p.feeDebitMinor+p.feeCreditMinor})),
  blockers:['canonical_fee_reversal_and_agreement_binding_missing','signed_cross_period_settlement_missing','fee_tax_and_refund_allocation_policy_unapproved','fresh_merchant_consent_required']};
}

// Supplier invoice preview includes the original supplier denomination and
// exact modeled HTG conversion principal/fee. It never derives a rate or
// treats an input number as posted evidence. The proposed service fee is
// calculated on supplier principal ONLY, excluding FX fee; no double count
// of the converted target amount, no tax assumption or automatic debit.
function procurementPreview(input){
 shape(input,['supplierMinor','supplierCurrency','fxSourcePrincipalMinor','fxFeeMinor','verifiedTargetMinor','serviceRateBps']);
 const supplier=amount(input.supplierMinor),principal=amount(input.fxSourcePrincipalMinor),fxFee=amount(input.fxFeeMinor),
  target=amount(input.verifiedTargetMinor),bps=rate(input.serviceRateBps,200);
 need(['HTG','USD'].includes(input.supplierCurrency)&&supplier>0n&&principal>0n&&target===supplier);
 if(input.supplierCurrency==='HTG')need(principal===supplier&&fxFee===0n);
 const source=principal+fxFee,service=principal*bps/10000n;
 need(source+service<=MAX);
 return {...META,currency:'HTG',supplierCurrency:input.supplierCurrency,supplierMinor:String(supplier),
  sourcePrincipalMinor:String(principal),fxFeeMinor:String(fxFee),sourceCostMinor:String(source),
  proposedServiceFeeMinor:String(service),hypotheticalTotalHtgMinor:String(source+service),
  sourceEvidenceVerified:false,
  blockers:['supplier_and_fx_posting_evidence_required','procurement_service_fee_tax_and_ledger_policy_unapproved','fresh_payer_consent_required']};
}
module.exports={marketplacePreview,procurementPreview};
