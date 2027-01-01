'use strict';
const defaults={feeBps:250,minPurchaseMinor:1000,maxPurchaseMinor:1000000};
const fields=[{key:'feeBps',label:'Reserve purchase fee (basis points)',unit:'bps',min:0,max:1000},
 {key:'minPurchaseMinor',label:'Reserve minimum (USD cents)',unit:'USD_minor',min:100,max:1000000},
 {key:'maxPurchaseMinor',label:'Reserve maximum (USD cents)',unit:'USD_minor',min:100,max:1000000}];
function validate(values){if(values.maxPurchaseMinor<values.minPurchaseMinor)throw Object.assign(new Error('Reserve purchase bounds are reversed'),{status:400,code:'operational_pricing_invalid'});}
function preview(values,input){
 if(!input||Object.keys(input).join(',')!=='amountMinor'||!Number.isSafeInteger(input.amountMinor)||input.amountMinor<values.minPurchaseMinor||input.amountMinor>values.maxPurchaseMinor)
 throw Object.assign(new Error('Reserve amount outside policy bounds'),{status:400,code:'operational_pricing_invalid'});
 const fee=Number((BigInt(input.amountMinor)*BigInt(values.feeBps)+5000n)/10000n);
 return {currencyCode:'USD',amountMinor:input.amountMinor,feeMinor:fee,issuableMinor:input.amountMinor-fee};
}
const previewFields=[{key:'amountMinor',label:'Reserve purchase amount (USD cents)',type:'integer',min:100,max:1000000,defaultValue:10000}];
module.exports={label:'Restaurant reserve purchase (USD)',currency:'USD',defaults,fields,validate,preview,previewFields};
