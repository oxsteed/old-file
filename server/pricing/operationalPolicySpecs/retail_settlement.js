'use strict';
const AppError=require('../../utils/appError');
const defaults=Object.freeze({configured:0,feeBps:0,reserveBps:0,returnWindowHours:0,reserveHoldHours:0});
const fields=Object.freeze([
 {key:'configured',label:'Explicitly specify every proposed term (0/1)',unit:'flag',min:0,max:1},
 {key:'feeBps',label:'Proposed merchandise-only fee',unit:'bps',min:0,max:10000},
 {key:'reserveBps',label:'Proposed reserve on merchandise after modeled fee',unit:'bps',min:0,max:10000},
 {key:'returnWindowHours',label:'Proposed return waiting window after complete receipt',unit:'hours',min:0,max:8760},
 {key:'reserveHoldHours',label:'Proposed additional reserve holding window',unit:'hours',min:0,max:8760},
].map(Object.freeze));
const invalid=()=>{throw new AppError('Retail settlement planning terms are invalid',400,'operational_pricing_invalid');};
function validate(v){
 if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length!==fields.length||fields.some(f=>!Number.isSafeInteger(v[f.key])||v[f.key]<f.min||v[f.key]>f.max))invalid();
 if(v.configured===0&&fields.some(f=>v[f.key]!==0))invalid();
 return true;
}
function minor(value){
 if(typeof value==='number'&&!Number.isSafeInteger(value))invalid();
 if(!/^(0|[1-9]\d{0,18})$/.test(String(value??'')))invalid();
 const n=BigInt(value);if(n>9223372036854775807n)invalid();return n;
}
const bps=(n,r)=>(n*BigInt(r)+5000n)/10000n;
function calculate(values,input){
 validate(values);
 if(values.configured!==1||!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).sort().join(',')!=='grossMerchandiseMinor,refundedMerchandiseMinor')invalid();
 const gross=minor(input.grossMerchandiseMinor),refund=minor(input.refundedMerchandiseMinor);if(gross<=0n||refund>gross)invalid();
 const kept=gross-refund,originalFee=bps(gross,values.feeBps),fee=bps(kept,values.feeBps),net=kept-fee,reserve=bps(net,values.reserveBps);
 return {mode:'nonbinding_preview',activationAllowed:false,payoutEnabled:false,payableMinor:null,currencyCode:'USD',
  grossMerchandiseMinor:String(gross),refundedMerchandiseMinor:String(refund),retainedMerchandiseMinor:String(kept),
  modeledOriginalFeeMinor:String(originalFee),modeledFeeReversalMinor:String(originalFee-fee),modeledRetainedFeeMinor:String(fee),
  modeledNetBeforeReserveMinor:String(net),modeledReserveMinor:String(reserve),modeledNetAfterReserveMinor:String(net-reserve),
  actualFeeMinor:null,actualReserveMinor:null,actualProviderCostMinor:null,
  blockers:['seller_agreement_and_accepted_terms_required','verified_merchant_payout_rail_required','canonical_fee_reserve_ledger_and_reversal_required','tax_and_provider_cost_policy_required']};
}
const previewFields=Object.freeze([
 {key:'grossMerchandiseMinor',label:'Original merchandise (USD cents, excluding tax/freight)',type:'integer',min:1,max:2147483647,defaultValue:10000},
 {key:'refundedMerchandiseMinor',label:'Cumulative refunded merchandise (USD cents)',type:'integer',min:0,max:2147483647,defaultValue:0},
].map(Object.freeze));
module.exports={label:'Retail seller settlement (planning only)',currency:'USD',defaults,fields,validate,previewFields,
 preview:calculate,calculate,planningOnly:true,canApprove:v=>v.configured===1,
 planningReason:'Explicit independently reviewed proposal only. No payable, fee, reserve or payout is posted. Merchant agreement, legal/tax and provider cost terms, signed ledger and verified payout rail remain mandatory.'};
