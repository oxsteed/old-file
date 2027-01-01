'use strict';
// Only these US zones are actually supported by checkout. Legacy utility
// estimates for other countries never authorize a checkout shipment.
const zones=['continental_us','alaska','hawaii'];
const labels={continental_us:'Continental US',alaska:'Alaska',hawaii:'Hawaii'};
const defaults={};
const fields=[];
for(const zone of zones){
 const remote=zone!=='continental_us';
 for(const [suffix,label,unit,value,min,max] of [
  ['base','Base rate','USD minor units',remote?1500:500,0,10000000],
  ['per_additional_line','Additional line rate','USD minor units',remote?200:50,0,10000000],
  ['max_lines','Maximum charged lines','count',10,1,1000]
 ]){
  const key=zone+'_'+suffix;defaults[key]=value;fields.push({key,label:labels[zone]+' — '+label,unit,min,max});
 }
}
defaults.weight_threshold_oz_per_line=80;defaults.weight_excess_minor_per_oz=5;
fields.push({key:'weight_threshold_oz_per_line',label:'Included weight per line',unit:'oz',min:0,max:100000},
 {key:'weight_excess_minor_per_oz',label:'Excess weight surcharge',unit:'USD minor units / oz',min:0,max:100000});
function validate(values){for(const z of zones){
 if(values[z+'_base']+(values[z+'_max_lines']-1)*values[z+'_per_additional_line']>2147483647)
  throw Object.assign(new Error('Maximum shipping charge exceeds integer range'),{status:400,code:'operational_pricing_invalid'});
}}
const invalid=()=>{throw Object.assign(new Error('Unsupported shipping preview terms'),{code:'operational_pricing_invalid',status:400});};
function amount(values,zone,lineCount,weightOunces){
 if(!zones.includes(zone)||!Number.isSafeInteger(lineCount)||lineCount<1||!Number.isFinite(weightOunces)||weightOunces<0)invalid();
 const base=values[zone+'_base']+(Math.min(lineCount,values[zone+'_max_lines'])-1)*values[zone+'_per_additional_line'];
 const excess=Math.max(0,weightOunces-lineCount*values.weight_threshold_oz_per_line);
 const surcharge=Math.round(excess*values.weight_excess_minor_per_oz),amountCents=base+surcharge;
 if(!Number.isSafeInteger(amountCents)||amountCents<0||amountCents>2147483647)invalid();
 return {amountCents,baseCents:base,weightSurchargeCents:surcharge,currency:'USD'};
}
function preview(values,input){
 if(!input||Object.keys(input).sort().join(',')!=='lineCount,weightOunces,zone'||
  !Number.isSafeInteger(input.weightOunces)||input.weightOunces>10000000||input.lineCount>1000000)invalid();
 return {zone:input.zone,...amount(values,input.zone,input.lineCount,input.weightOunces)};
}
const previewFields=[
 {key:'zone',label:'US zone (continental_us, alaska, hawaii)',type:'text',defaultValue:'continental_us'},
 {key:'lineCount',label:'Cart line count (not total units)',type:'integer',min:1,max:1000000,defaultValue:2},
 {key:'weightOunces',label:'Measured or hypothetical parcel weight (ounces)',type:'integer',min:0,max:10000000,defaultValue:0}
];
module.exports={label:'Retail shipping (US only)',currency:'USD',defaults:Object.freeze(defaults),fields:Object.freeze(fields),validate,amount,preview,previewFields};
