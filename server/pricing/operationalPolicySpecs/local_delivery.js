'use strict';
const AppError=require('../../utils/appError');
// USD cents, whole miles/pounds/minutes, or integer basis points. The
// platform fee remains the existing delivery pricing registry channel.
const definitions=[
 ['minimumFareCents','Minimum delivery fare','USD minor units',1,1000000,1500],
 ['baseFareCents','Base delivery fare','USD minor units',0,1000000,900],
 ['includedMiles','Included miles','miles',0,300,5],
 ['extraMileCents','Extra mile','USD minor units',0,100000,175],
 ['driverShareBps','Driver share','bps',0,10000,8000],
 ['driverMinimumCents','Driver minimum','USD minor units',1,1000000,1200],
 ['demandBps','Default demand multiplier','bps',10000,15000,10000],
 ['quoteTtlMinutes','Quote validity','minutes',1,60,15],
 ['smallMaxWeightLbs','Small package weight cap','lb',5,25,25],
 ['mediumMaxWeightLbs','Medium package weight cap','lb',25,75,75],
 ['largeMaxWeightLbs','Large package weight cap','lb',75,150,150],
 ['oversizedMaxWeightLbs','Oversized package weight cap','lb',150,300,300],
 ['smallSurchargeCents','Small package surcharge','USD minor units',0,1000000,0],
 ['mediumSurchargeCents','Medium package surcharge','USD minor units',0,1000000,500],
 ['largeSurchargeCents','Large package surcharge','USD minor units',0,1000000,1200],
 ['oversizedSurchargeCents','Oversized package surcharge','USD minor units',0,1000000,2500],
 ['standardMultiplierBps','Standard service multiplier','bps',10000,10000,10000],
 ['sameDayMultiplierBps','Same-day service multiplier','bps',10000,15000,11500],
 ['rushMultiplierBps','Rush service multiplier','bps',10000,20000,13500],
];
const defaults=Object.freeze(Object.fromEntries(definitions.map(([key,,,,,value])=>[key,value])));
const fields=Object.freeze(definitions.map(([key,label,unit,min,max])=>Object.freeze({key,label,unit,min,max})));
function validate(v){
 if(v.driverMinimumCents>v.minimumFareCents||v.sameDayMultiplierBps>v.rushMultiplierBps||v.smallSurchargeCents>v.mediumSurchargeCents||v.mediumSurchargeCents>v.largeSurchargeCents||v.largeSurchargeCents>v.oversizedSurchargeCents)
   throw new AppError('Local delivery pricing terms conflict',400,'operational_pricing_invalid');
 return v;
}
const previewFields=[
 {key:'distanceMiles',label:'Illustrative route miles (whole miles)',type:'number',defaultValue:12},
 {key:'packageType',label:'Package (small, medium, large, oversized)',type:'text',defaultValue:'medium'},
 {key:'weightLbs',label:'Weight (whole pounds)',type:'number',defaultValue:25},
 {key:'serviceLevel',label:'Service (standard, same_day, rush)',type:'text',defaultValue:'standard'},
];
function preview(values,input){
 if(!input||Object.keys(input).sort().join(',')!=='distanceMiles,packageType,serviceLevel,weightLbs'||!Number.isSafeInteger(input.distanceMiles)||input.distanceMiles<0||input.distanceMiles>300||!Number.isSafeInteger(input.weightLbs)||input.weightLbs<1||!['small','medium','large','oversized'].includes(input.packageType)||!['standard','same_day','rush'].includes(input.serviceLevel))
  throw new AppError('Invalid local delivery illustration',400,'operational_pricing_invalid');
 return require('../../services/localDeliveryPricing').calculateLocalDeliveryPrice({...input,operationalPolicy:{source:'reviewed',version:0,values},previewFareOnly:true});
}
module.exports={label:'Local delivery fares and driver payout',currency:'USD',defaults,fields,validate,previewFields,preview};
