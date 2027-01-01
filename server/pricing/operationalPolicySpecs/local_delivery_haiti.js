'use strict';
// No USD conversion and no assumed Haiti carriage price. A reviewed policy
// controls an informational quote only, not an active payment or payout rail.
const definitions=[
 ['enabled','Enable Haiti courier planning estimates (0/1)','flag',0,1],
 ['zoneLatitudeE6','Approved pilot centre latitude × 1,000,000 North','microdegrees',0,21000000],
 ['zoneLongitudeWestE6','Approved pilot centre longitude × 1,000,000 West','microdegrees',0,76000000],
 ['zoneRadiusMeters','Approved pilot zone radius','meters',0,25000],
 ['maximumRouteMeters','Maximum reviewed road route','meters',0,50000],
 ['maximumWeightGrams','Maximum reviewed shipment weight','grams',0,25000],
 ['baseMinorHtg','Base courier planning fare','HTG minor units',0,100000000],
 ['perKmMinorHtg','Distance per kilometre','HTG minor units',0,10000000],
 ['perKgMinorHtg','Weight per kilogram','HTG minor units',0,10000000],
 ['quoteTtlMinutes','Estimate validity','minutes',0,60],
];
const defaults=Object.freeze(Object.fromEntries(definitions.map(([key])=>[key,0])));
const fields=Object.freeze(definitions.map(([key,label,unit,min,max])=>Object.freeze({key,label,unit,min,max})));
function validate(v){
 if(v.enabled===0)return true;
 // Coordinates are a reviewed pilot area, not automatic country coverage.
 return v.zoneLatitudeE6>=17000000&&v.zoneLongitudeWestE6>=71000000&&v.zoneRadiusMeters>=100
   &&v.maximumRouteMeters>=100&&v.maximumRouteMeters<=4*v.zoneRadiusMeters&&v.maximumWeightGrams>=1
   &&v.baseMinorHtg>=1&&v.perKmMinorHtg>=1&&v.quoteTtlMinutes>=1;
}
module.exports={label:'Haiti local courier planning only (not bookable or payable)',currency:'HTG',defaults,fields,validate};
