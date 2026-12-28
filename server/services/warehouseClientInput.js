'use strict';
const {shape,uuid,choice,units,fail}=require('./warehouseCustodyInput');
const {minorUnitDecimals,isValidCurrencyCode}=require('../utils/currencyPrecision');
const meters=Object.freeze(['receive_lpn','putaway_lpn','pick_unit','pack_order','ship_order','on_hand_lpn_day']);

function day(value){
  if(typeof value!=='string'||!/^[1-9]\d{3}-\d\d-\d\d$/.test(value)||!Number.isFinite(Date.parse(value))||
    new Date(value).toISOString().slice(0,10)!==value)fail('date');
  return value;
}
function minute(value){
  if(typeof value!=='string'||!/^[1-9]\d{3}-\d\d-\d\dT\d\d:\d\d:00\.000Z$/.test(value)||
    !Number.isFinite(Date.parse(value))||new Date(value).toISOString()!==value)fail('date');
  return value;
}
function windowRequest(body){
  shape(body,['requestId','asnId','startsAt','endsAt']);
  const startsAt=minute(body.startsAt),endsAt=minute(body.endsAt);
  if(startsAt>=endsAt)fail('date');
  return {requestId:uuid(body.requestId),asnId:uuid(body.asnId),startsAt,endsAt};
}
function page(body){
  shape(body,['section','after']);
  const section=choice(body.section,['inventory','orders','inbound','charges']);
  const after=body.after===null?null:uuid(body.after);
  return {section,after};
}
function denomination(currency){
  if(typeof currency!=='string'||!/^[A-Z]{3}$/.test(currency)||typeof Intl.supportedValuesOf!=='function'||
    !isValidCurrencyCode(currency)||!Intl.supportedValuesOf('currency').includes(currency))fail('currency');
  return minorUnitDecimals(currency);
}
function draft(body){
  shape(body,['requestId','country','currency','validFrom','validUntil','rates']);
  const {country,currency,validFrom,validUntil,rates}=body;
  if(typeof country!=='string'||!/^[A-Z]{2}$/.test(country))fail('country');
  if(day(validFrom)>=day(validUntil))fail('date');
  shape(rates,meters);
  return {requestId:uuid(body.requestId),country,currency,decimals:denomination(currency),validFrom,validUntil,
    rates:Object.fromEntries(meters.map(name=>[name,units(rates[name])]))};
}
module.exports={day,page,windowRequest,draft,meters,denomination};
