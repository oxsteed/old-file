'use strict';
const AppError=require('../../utils/appError');
const {FEE_CAP_MINOR_BY_CURRENCY,feeCapMinorForCurrency,EFFECTIVE_AT}=require('../../services/cancellationFeeSchedule');
const {isValidCurrencyCode,minorUnitDecimals}=require('../../utils/currencyPrecision');
// Current historical schedule is authoritative for existing/legacy hires.
// Proposed values are independently reviewable but cannot be activated
// before an actual provider-cost and currency-aware settlement contract.
const definitions=[
 ['capRateBps','Bid amount cap','bps',0,10000,1000],
 ['earlyHours','Early cancellation boundary','hours',1,720,72],
 ['lateHours','Late cancellation boundary','hours',0,719,24],
 ['earlyRateBps','Early cancellation share of cap','bps',0,10000,0],
 ['middleRateBps','Middle cancellation share of cap','bps',0,10000,5000],
 ['lateRateBps','Late cancellation share of cap','bps',0,10000,10000],
 ...Object.entries(FEE_CAP_MINOR_BY_CURRENCY).map(([currency,cap])=>['cap_'+currency,'Cancellation cap '+currency,currency+' minor units',0,2147483647,cap])
];
const defaults=Object.freeze(Object.fromEntries(definitions.map(([key,,,,,value])=>[key,value])));
const fields=Object.freeze(definitions.map(([key,label,unit,min,max])=>Object.freeze({key,label,unit,min,max})));
function invalid(){throw new AppError('Job cancellation pricing terms are invalid',400,'operational_pricing_invalid');}
function validate(v){
 if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length!==fields.length||fields.some(f=>!Number.isSafeInteger(v[f.key])||v[f.key]<f.min||v[f.key]>f.max))invalid();
 if(v.lateHours>=v.earlyHours||v.earlyRateBps>v.middleRateBps||v.middleRateBps>v.lateRateBps)invalid();
 return v;
}
function roundBps(n,bps){return Number((BigInt(n)*BigInt(bps)+5000n)/10000n);}
function amount(v){
 if(typeof v==='string'&&/^(?:0|[1-9][0-9]{0,9})$/.test(v))v=Number(v);
 if(!Number.isSafeInteger(v)||v<1||v>2147483647)invalid();
 return v;
}
// Pure planning snapshot of reviewed hypothetical terms; it has no writes
// and is deliberately not an accepted bid cancellation policy. No current
// policy or currency rate may change an existing accepted bid.
function preview(values,input,version=null){
 validate(values);
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).sort().join(',')!=='amountMinor,currency,hoursBeforeStart')invalid();
 const {currency,hoursBeforeStart:h}=input;
 if(typeof currency!=='string'||!isValidCurrencyCode(currency)||currency!==currency.toUpperCase()
  ||(h!==null&&(typeof h!=='number'||!Number.isFinite(h)||Math.abs(h)>876000)))invalid();
 if(version!==null&&typeof version==='object')version=version.version;
 if(version!==null&&(!Number.isSafeInteger(version)||version<0))invalid();
 const bidMinor=amount(input.amountMinor),currencyCap=Object.hasOwn(values,'cap_'+currency)?values['cap_'+currency]:feeCapMinorForCurrency(currency);
 const feeCap=Math.min(roundBps(bidMinor,values.capRateBps),currencyCap);
 const tier=h===null?'no_schedule':h>=values.earlyHours?'early':h>=values.lateHours?'middle':'late';
 const rateBps=tier==='no_schedule'?0:values[tier+'RateBps'];
 const hypotheticalFeeMinor=roundBps(feeCap,rateBps);
 // The historic cancellation path uses the current registry job percentage.
 // Show a modeled platform share only on its existing USD rail; actual
 // processing fees and helper net are unknown. No invented 2.2% deduction.
 const rule=currency==='USD'?require('../pricingRegistry').currentRule('job',{currency:'USD'}):null;
 const platformBps=Number.isSafeInteger(rule?.rateBps)&&rule.rateBps>=0&&rule.rateBps<=10000?rule.rateBps:null;
 return {
  mode:'planning_only',activationAllowed:false,collectionAvailable:false,policyVersion:version,
  currency,minorUnitDecimals:minorUnitDecimals(currency),bidAmountMinor:bidMinor,
  capRateBps:values.capRateBps,currencyCapMinor:currencyCap,feeCapMinor:feeCap,
  hoursBeforeStart:h,tier,tierRateBps:rateBps,hypotheticalFeeMinor,
  platformRateBps:platformBps,platformRuleVersion:rule?.version??null,
  hypotheticalPlatformShareMinor:platformBps===null?null:roundBps(hypotheticalFeeMinor,platformBps),
  actualProviderCostMinor:null,actualHelperNetMinor:null,actualFeeMinor:null,
  timing:Object.freeze({earlyHours:values.earlyHours,lateHours:values.lateHours,earlyRateBps:values.earlyRateBps,middleRateBps:values.middleRateBps,lateRateBps:values.lateRateBps}),
  legacyEffectiveAt:EFFECTIVE_AT,
  blockers:['currency_and_payment_rail_safe_collection_required','verified_provider_fee_and_idempotent_split_required','fresh_bid_snapshot_and_customer_consent_required']
 };
}
const previewFields=Object.freeze([
 {key:'currency',label:'Bid currency (ISO code)',type:'text',defaultValue:'USD'},
 {key:'amountMinor',label:'Accepted bid amount (minor units)',type:'integer',min:1,max:2147483647,defaultValue:40000},
 {key:'hoursBeforeStart',label:'Hours before start (negative after start)',type:'integer',min:-876000,max:876000,defaultValue:24}
].map(Object.freeze));
module.exports={label:'Job cancellation caps and timing',currency:'multiple',defaults,fields,validate,previewFields,preview,planningOnly:true,
 planningReason:'Cancellation fee changes are planning-only until currency-safe collection, actual provider-cost reconciliation, and fresh bid consent are implemented. Existing accepted bids and historical default terms are unchanged.'};
