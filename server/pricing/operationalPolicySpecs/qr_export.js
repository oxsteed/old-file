'use strict';
const defaults=Object.freeze({png:100,svg:100,promoPng:100,promoSvg:100});
const fields=Object.freeze([
 {key:'png',label:'PNG watermark-free export',unit:'USD minor units',min:50,max:100000},
 {key:'svg',label:'SVG watermark-free export',unit:'USD minor units',min:50,max:100000},
 {key:'promoPng',label:'Promotional PNG watermark-free export',unit:'USD minor units',min:50,max:100000},
 {key:'promoSvg',label:'Promotional SVG watermark-free export',unit:'USD minor units',min:50,max:100000},
]);
function validate(values){
 if(!values||Object.keys(values).sort().join(',')!==Object.keys(defaults).sort().join(',')||fields.some(f=>!Number.isSafeInteger(values[f.key])||values[f.key]<f.min||values[f.key]>f.max)){
  throw Object.assign(new Error('QR export prices require exact USD minor units within permitted checkout bounds'),{code:'operational_pricing_invalid',status:400});
 }
}
const formatKeys={png:'png',svg:'svg','promo-png':'promoPng','promo-svg':'promoSvg'};
function preview(values,input){validate(values);if(!input||typeof input.format!=='string'||!Object.hasOwn(formatKeys,input.format)||Object.keys(input).length!==1)throw Object.assign(new Error('Unsupported QR export format'),{code:'operational_pricing_invalid',status:400});return {format:input.format,amountCents:values[formatKeys[input.format]],currency:'USD'};}
const previewFields=[{key:'format',label:'Export format (png, svg, promo-png, promo-svg)',type:'text',defaultValue:'png'}];
module.exports={label:'QR generator watermark-free exports',currency:'USD',defaults,fields,validate,previewFields,preview};
