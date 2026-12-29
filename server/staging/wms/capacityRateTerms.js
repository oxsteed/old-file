'use strict';

// Candidate-only price snapshot. The caller must hold the same merchant
// custody lock and verified entitlement used by reserveCapacity. No payment.
const AppError=require('../../utils/appError');
const { PLATFORM_CURRENCY_MINOR_UNITS }=require('../../utils/platformCurrencies');
const UUID=/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const MAX=9223372036854775807n;
function fail(code,status=409){throw new AppError('Capacity rate unavailable',status,'wms_'+code);}
function instant(s){
  if(typeof s!=='string'||!Number.isFinite(Date.parse(s))||new Date(s).toISOString()!==s)fail('date',400);
  return Date.parse(s);
}
async function readApprovedCapacityTerms(db,input){
  const {custodyId,resourceId,country,currency,startsAt,endsAt,units}=input||{};
  if(!UUID.test(custodyId||'')||!UUID.test(resourceId||'')||!/^[A-Z]{2}$/.test(country||'')
    ||!Object.hasOwn(PLATFORM_CURRENCY_MINOR_UNITS,currency)
    ||typeof units!=='string'||!/^[1-9]\d{0,9}$/.test(units)||BigInt(units)>2147483647n)fail('request',400);
  const duration=instant(endsAt)-instant(startsAt);
  if(duration<=0)fail('date',400);
  const {rows}=await db.query(`SELECT draft_id,version,unit_minor,period_seconds,currency,decimals,
        pricing_rule_id,pricing_rule_version
      FROM wms_approved_capacity_rates
      WHERE custody_id=$1 AND resource_id=$2 AND country=$3 AND currency=$4
        AND valid_from::timestamp AT TIME ZONE 'UTC' <= $5::timestamptz
        AND valid_until::timestamp AT TIME ZONE 'UTC' >= $6::timestamptz`,
    [custodyId,resourceId,country,currency,startsAt,endsAt]);
  if(rows.length!==1)fail('capacity_pricing_unavailable');
  const r=rows[0];
  if(Number(r.decimals)!==PLATFORM_CURRENCY_MINOR_UNITS[currency])fail('currency');
  const period=Number(r.period_seconds)*1000;
  if(!Number.isSafeInteger(period)||period<60000||duration%period!==0)fail('capacity_period');
  const count=BigInt(duration/period),minor=BigInt(r.unit_minor),total=count*BigInt(units)*minor;
  if(minor<0n||total>MAX)fail('capacity_amount');
  return Object.freeze({rateDraftId:r.draft_id,pricingVersion:Number(r.version),
    currency,unitMinor:minor.toString(),periodSeconds:Number(r.period_seconds),periodCount:count.toString(),
    units,priceMinor:total.toString(),pricingRuleId:String(r.pricing_rule_id),pricingRuleVersion:Number(r.pricing_rule_version)});
}
module.exports={readApprovedCapacityTerms};
