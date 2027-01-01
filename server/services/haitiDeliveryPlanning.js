'use strict';
const AppError=require('../utils/appError');
const {loadOperationalPolicy}=require('../pricing/operationalPolicies');
const geo=require('../controllers/geoController');
const routing=require('./geoRouteProviderService');
const fail=(code,status=409)=>{throw new AppError('Haiti courier planning estimate unavailable',status,code);};
const enabled=()=>process.env.OXSTEED_HAITI_DELIVERY_PLANNING_ENABLED==='true';
const ready=policy=>policy?.source==='reviewed'&&Number.isSafeInteger(policy.version)&&policy.version>0&&policy.values.enabled===1;
const settlementReadiness=()=>({paidBooking:false,dispatch:false,paymentCurrency:'HTG',reason:'htg_courier_payment_and_driver_payout_not_enabled'});
async function status(db){
 const settlement=settlementReadiness();
 if(!enabled())return {country:'HT',currency:'HTG',planningAvailable:false,bookable:false,settlement};
 const p=await loadOperationalPolicy(db,'local_delivery_haiti');
 return {country:'HT',currency:'HTG',planningAvailable:ready(p),bookable:false,settlement};
}
function input(body){
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).sort().join(',')!=='destinationAddress,originAddress,weightGrams')fail('haiti_delivery_planning_invalid',400);
 const address=v=>{if(typeof v!=='string'||v.trim().length<4||v.trim().length>250||/[\x00-\x1f\x7f]/.test(v))fail('haiti_delivery_address_invalid',400);return v.trim();};
 if(!Number.isSafeInteger(body.weightGrams)||body.weightGrams<=0)fail('haiti_delivery_weight_invalid',400);
 return {originAddress:address(body.originAddress),destinationAddress:address(body.destinationAddress),weightGrams:body.weightGrams};
}
function point(lat,lng){
 if(typeof lat!=='number'||typeof lng!=='number'||!Number.isFinite(lat)||!Number.isFinite(lng)||Math.abs(lat)>90||Math.abs(lng)>180)fail('haiti_delivery_route_unverified');
 return {lat,lng};
}
function meters(a,b){
 const rad=Math.PI/180,dLat=(a.lat-b.lat)*rad,dLng=(a.lng-b.lng)*rad;
 const h=Math.sin(dLat/2)**2+Math.cos(a.lat*rad)*Math.cos(b.lat*rad)*Math.sin(dLng/2)**2;
 return 6371000*2*Math.asin(Math.sqrt(Math.min(1,Math.max(0,h))));
}
function inZone(p,v){
 if(meters(p,{lat:v.zoneLatitudeE6/1e6,lng:-v.zoneLongitudeWestE6/1e6})>v.zoneRadiusMeters)fail('haiti_delivery_outside_reviewed_zone');
}
async function verifiedAddress(address,v){
 // Never trust client coordinates/country or geocoder fallback city centre.
 // These are provider-resolved street estimates, NOT identity or delivery
 // verification. An incomplete street result is explicitly unavailable.
 const located=await geo.geocodeAddress(address+', Haiti');
 if(!located||!['HT','HTI','HAITI','HAÏTI'].includes(String(located.country||'').trim().toUpperCase())
  ||typeof located.addressLine1!=='string'||!located.addressLine1.trim()
  ||typeof located.city!=='string'||!located.city.trim())fail('haiti_delivery_address_unverified');
 const p=point(located.lat,located.lng);inZone(p,v);return p;
}
const ceilRatio=(n,d)=>(n+d-1n)/d;
async function estimate(db,body){
 if(!enabled())fail('haiti_delivery_planning_unavailable',503);
 const policy=await loadOperationalPolicy(db,'local_delivery_haiti');
 if(!ready(policy))fail('haiti_delivery_planning_unavailable',503);
 const v=policy.values,x=input(body);
 if(x.weightGrams>v.maximumWeightGrams)fail('haiti_delivery_weight_invalid',400);
 const [origin,destination]=await Promise.all([verifiedAddress(x.originAddress,v),verifiedAddress(x.destinationAddress,v)]);
 const route=await routing.calculateRoute({origin:[origin.lng,origin.lat],destination:[destination.lng,destination.lat],travelMode:'Car'});
 // Explicit road-provider evidence only; no Haversine/fake map pricing.
 if(!route||route.provider!=='aws'||route.fallback===true||!Number.isFinite(route.distanceMeters)||route.distanceMeters<=0
  ||!Number.isFinite(route.durationSeconds)||route.durationSeconds<=0||!Array.isArray(route.geometry)||route.geometry.length<2
  ||route.geometry.length>10000||Array.isArray(route.notices)&&route.notices.length>0)fail('haiti_delivery_route_unverified');
 const d=Math.ceil(route.distanceMeters);
 if(!Number.isSafeInteger(d)||d>v.maximumRouteMeters||d+100<meters(origin,destination))fail('haiti_delivery_outside_reviewed_zone');
 const geometry=route.geometry.map(pair=>{if(!Array.isArray(pair)||pair.length!==2)fail('haiti_delivery_route_unverified');const p=point(pair[1],pair[0]);inZone(p,v);return p;});
 if(meters(origin,geometry[0])>100||meters(destination,geometry.at(-1))>100)fail('haiti_delivery_route_unverified');
 // A concurrent policy disable/revision switch must not return stale terms.
 const current=await loadOperationalPolicy(db,'local_delivery_haiti');
 if(!enabled()||!ready(current)||current.version!==policy.version)fail('haiti_delivery_planning_unavailable',503);
 const distanceMinor=ceilRatio(BigInt(d)*BigInt(v.perKmMinorHtg),1000n);
 const weightMinor=ceilRatio(BigInt(x.weightGrams)*BigInt(v.perKgMinorHtg),1000n);
 const total=BigInt(v.baseMinorHtg)+distanceMinor+weightMinor;
 if(total>BigInt(Number.MAX_SAFE_INTEGER))fail('haiti_delivery_planning_unavailable',503);
 return {country:'HT',currency:'HTG',mode:'planning_only',bookable:false,settlement:settlementReadiness(),
  policyVersion:policy.version,expiresAt:new Date(Date.now()+60_000*v.quoteTtlMinutes).toISOString(),
  roadDistanceMeters:d,routeDurationSeconds:Math.ceil(route.durationSeconds),weightGrams:x.weightGrams,
  planningFareMinor:Number(total),breakdown:{baseMinor:v.baseMinorHtg,distanceMinor:Number(distanceMinor),weightMinor:Number(weightMinor)},
  finalAmountMinor:null,otherFeesAndTaxesIncluded:false};
}
module.exports={status,estimate,settlementReadiness};
