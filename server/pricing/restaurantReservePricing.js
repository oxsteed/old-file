'use strict';
const {AppError}=require('../middleware/errorHandler');
const policies=require('./operationalPolicies');
const spec=require('./operationalPolicySpecs/restaurant_reserve');
function need(ok,code='credit_reserve_terms_changed',status=409){if(!ok)throw new AppError('Reserve funding terms unavailable or changed; review the exact amount again',status,code);}
async function terms(db,currency){
 const p=currency==='USD'?await policies.loadOperationalPolicy(db,'restaurant_reserve'):{version:0,source:'legacy',values:spec.defaults};
 return {version:p.version,source:p.source,currencyCode:currency,...p.values};
}
function compute(amount,rate){
 need(Number.isSafeInteger(amount)&&amount>0&&Number.isSafeInteger(rate)&&rate>=0&&rate<=1000,'credit_reserve_amount_invalid',400);
 const feeCents=Number((BigInt(amount)*BigInt(rate)+5000n)/10000n);
 const issuableCents=amount-feeCents;need(issuableCents>0,'credit_reserve_amount_invalid',400);return {feeCents,issuableCents};
}
function quote(amount,p,manual=false){
 need(Number.isSafeInteger(amount)&&amount>0,'credit_reserve_amount_invalid',400);
 if(!manual||p.source==='reviewed')need(amount>=p.minPurchaseMinor&&amount<=p.maxPurchaseMinor,'credit_reserve_amount_invalid',400);
 return {amountCents:amount,currencyCode:p.currencyCode,pricingPolicyVersion:p.version,...compute(amount,p.feeBps)};
}
function verifyExpected(q,expected,required=false){
 if(expected==null&&!required)return;
 need(expected&&typeof expected==='object'&&Object.keys(expected).sort().join(',')==='feeCents,issuableCents,pricingPolicyVersion'&&
  expected.pricingPolicyVersion===q.pricingPolicyVersion&&expected.feeCents===q.feeCents&&expected.issuableCents===q.issuableCents);
}
function stored(row){
 const amount=Number(row.amount_cents);
 if(row.pricing_policy_version==null&&row.fee_cents==null&&row.issuable_cents==null)
  return {amountCents:amount,currencyCode:String(row.currency_code).trim(),pricingPolicyVersion:0,...compute(amount,250)};
 const q={amountCents:amount,currencyCode:String(row.currency_code).trim(),pricingPolicyVersion:Number(row.pricing_policy_version||0),feeCents:Number(row.fee_cents),issuableCents:Number(row.issuable_cents)};
 need(Number.isSafeInteger(q.feeCents)&&q.feeCents>=0&&Number.isSafeInteger(q.issuableCents)&&q.issuableCents>0&&q.feeCents+q.issuableCents===amount,'credit_reserve_snapshot_invalid');
 return q;
}
module.exports={terms,compute,quote,verifyExpected,stored};
