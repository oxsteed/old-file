'use strict';
const {fail,uuid,shape,code,units,temperature,choice}=require('./warehouseCustodyInput');

const header='order,barcode,units,lot,serial';
const limits={lines:50,orders:12,tasks:150};
const commands=new Map([
  ['out_import','can_plan'],['out_wave','can_plan'],['out_cancel','can_plan'],
  ['out_pick','can_pick'],['out_pack','can_pick'],['out_stage','can_pick'],['out_ship','can_ship'],
]);

// Restricted CSV dialect: operational codes only. No free text, formula
// cells, implicit trimming, optional columns or guessed delimiters.
function csvRows(text){
  if(typeof text!=='string'||text.length>24000)fail('manifest');
  const lines=text.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n').split('\n');
  if(lines.at(-1)==='')lines.pop();
  if(lines.shift()!==header)fail('manifest');
  return lines.map(row=>{
    const cells=row.split(',');
    if(cells.length!==5)fail('manifest');
    const [order,barcode,units,lot,serial]=cells;
    return {order,barcode,units,lot:lot||null,serial:serial||null};
  });
}
function positive(value){
  if(units(value)==='0')fail('quantity');
  return value;
}
const optional=value=>value===null?null:code(value);

function manifest(values){
  if(!Array.isArray(values)||!values.length||values.length>limits.lines)fail('manifest');
  const lines=values.map(row=>{
    shape(row,['order','barcode','units','lot','serial']);
    if(row.serial!==null&&row.units!=='1')fail('tracking');
    return {order:code(row.order),barcode:code(row.barcode,80),units:positive(row.units),
      lot:optional(row.lot),serial:optional(row.serial)};
  });
  if(new Set(lines.map(l=>l.order)).size>limits.orders)fail('manifest');
  const key=l=>[l.order,l.barcode,l.lot,l.serial].join('|');
  const serials=lines.filter(l=>l.serial).map(l=>l.serial);
  if(new Set(lines.map(key)).size!==lines.length||new Set(serials).size!==serials.length)fail('duplicate_line');
  return lines.sort((a,b)=>key(a)<key(b)?-1:1);
}
function path(value){
  if(typeof value!=='string'||value.length>204)fail('scan');
  const parts=value.split('|');
  if(parts.length!==5)fail('scan');
  return parts.map(v=>code(v)).join('|');
}
function normalize(input){
  const kind=input.kind;
  const requestId=uuid(input.requestId);
  const fields=(...keys)=>shape(input,['kind','requestId',...keys]);
  const hasTemp=Object.hasOwn(input,'temperatureC');
  const measurement=hasTemp?{temperatureC:temperature(input.temperatureC)}:{};
  const extra=hasTemp?['temperatureC']:[];
  switch(kind){
    case 'out_import': {
      const csv=Object.hasOwn(input,'csv');
      fields(csv?'csv':'lines');
      return {kind,requestId,lines:manifest(csv?csvRows(input.csv):input.lines)};
    }
    case 'out_wave': {
      fields('wave','orders');
      if(!Array.isArray(input.orders)||!input.orders.length||input.orders.length>limits.orders)fail('manifest');
      const orders=input.orders.map(v=>code(v)).sort();
      if(new Set(orders).size!==orders.length)fail('duplicate_line');
      return {kind,requestId,wave:code(input.wave),orders};
    }
    case 'out_cancel':
      fields('order','orderId','reason');
      return {kind,requestId,order:code(input.order),orderId:uuid(input.orderId),reason:choice(input.reason,['withdrawn','duplicate','shortage'])};
    case 'out_pick':
      fields('order','wave','taskId','bin','lpn','barcode','units','lot','serial',...extra);
      return {kind,requestId,order:code(input.order),wave:code(input.wave),taskId:uuid(input.taskId),
        bin:path(input.bin),lpn:code(input.lpn),barcode:code(input.barcode,80),units:positive(input.units),
        lot:optional(input.lot),serial:optional(input.serial),...measurement};
    case 'out_pack':
    case 'out_stage':
    case 'out_ship':
      fields('order','orderId','packageCode',...(kind==='out_pack'?[]:['lane']),...extra);
      return {kind,requestId,order:code(input.order),orderId:uuid(input.orderId),packageCode:code(input.packageCode),
        ...(kind==='out_pack'?{}:{lane:path(input.lane)}),...measurement};
    default: fail();
  }
}

function search(input){
  shape(input,['order','after']);
  if(input.order!==null&&input.after!==null)fail();
  return {order:optional(input.order),after:optional(input.after)};
}
module.exports={normalize,search,commands,limits};
