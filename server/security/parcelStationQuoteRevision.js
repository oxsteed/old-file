'use strict';
// Stale quote detection only, not an authorization token, price authority,
// payment intent or site-capacity policy. Binding facts come from the server's
// currently selected rows and validated config, never a client quote object.
const crypto=require('node:crypto');
const AppError=require('../utils/appError');
const UUID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const HEX=/^[a-f0-9]{64}$/;
function fail(code='parcel_quote_required'){throw new AppError('Review a current Station parcel quote',409,code);}
function scope(input){return input.mailBoxCode==null&&input.hubOrderId==null&&input.businessMailItemId==null&&input.mailForwardManifestId==null;}
const sortedKeys=keys=>[...new Set(keys)].sort();
function station(row){
 if(!row||!UUID.test(row.id||'')||!UUID.test(row.owner_user_id||'')||row.status!=='active'||
    !/^[A-Z]{2}$/.test(row.country_code||'')||!Number.isFinite(row.latitude)||!Number.isFinite(row.longitude))fail();
 return [row.id,row.owner_user_id,row.name,row.country_code,row.latitude,row.longitude,row.status];
}
function revision({senderUserId,input,origin,dest,config,configKeys,quote}){
 if(!UUID.test(senderUserId||'')||!scope(input)||!quote?.distanceKnown)fail();
 const fees=input.recipientFeeKeys??[];
 if(!Array.isArray(fees)||fees.some(x=>typeof x!=='string'))fail();
 const terms={serviceType:input.serviceType||'station_station',currency:String(input.currency||'USD').toUpperCase(),
  weightGrams:input.weightGrams,declaredValueMinor:input.declaredValueMinor||0,urgency:input.urgency||'standard',
  insurance:input.insurance!==false,paymentMode:input.paymentMode||'credit_escrow',
  recipientFeeKeys:sortedKeys(fees),fragile:Boolean(input.fragile),coldChain:Boolean(input.coldChain),
  contentsCategory:input.contentsCategory==null?'':String(input.contentsCategory).trim().toLowerCase()};
 const policy=Object.fromEntries([...configKeys,'prohibited_categories'].sort().map(k=>[k,config[k]]));
 return crypto.createHash('sha256').update(JSON.stringify({version:1,senderUserId,origin:station(origin),dest:station(dest),terms,policy,quote})).digest('hex');
}
function verify(presented,facts){
 if(typeof presented!=='string'||!HEX.test(presented))fail();
 const expected=revision(facts);
 if(!crypto.timingSafeEqual(Buffer.from(presented,'hex'),Buffer.from(expected,'hex')))fail('parcel_quote_changed');
}
module.exports=Object.freeze({scope,revision,verify});
