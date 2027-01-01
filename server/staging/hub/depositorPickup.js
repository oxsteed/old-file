'use strict';
// Staged unmounted controller. No request/env/test bypass in actual source.
const ENABLED=false;
const {withTransaction}=require('../../utils/transaction');
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function refuse(status=409){throw Object.assign(new Error('Depositor pickup refused'),{status,code:'hub_depositor_pickup'});}
function shape(x,keys){return x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));}
const id=x=>typeof x==='string'&&uuid.test(x);
function manifest(rows){
 if(!Array.isArray(rows)||!rows.length||rows.length>50)refuse(400);
 const seen=new Set();
 return rows.map(x=>{
  if(!shape(x,['lineId','units'])||!id(x.lineId)||typeof x.units!=='string'||!/^[1-9][0-9]{0,18}$/.test(x.units)||BigInt(x.units)>9223372036854775807n||seen.has(x.lineId.toLowerCase()))refuse(400);
  seen.add(x.lineId.toLowerCase());return {lineId:x.lineId.toLowerCase(),units:x.units};
 }).sort((a,b)=>a.lineId<b.lineId?-1:a.lineId>b.lineId?1:0);
}
async function execute(pool,actor,site,kind,input){
 if(!ENABLED)refuse(503);
 if(!id(site)||!id(actor?.userId)||actor.country!=='HT'||actor.impersonated||actor.internalAccess||actor.practice)refuse(403);
 const keys={request:['requestId','palletId','lpnId','positionEvent','manifest','storageOnly'],cancel:['requestId'],execute:['requestId','commandId','positionEvent','manifest','attested']}[kind];
 if(!keys||!shape(input,keys)||keys.filter(k=>!['manifest','attested','storageOnly'].includes(k)).some(k=>!id(input[k]))||(kind==='request'&&input.storageOnly!==true)||(kind==='execute'&&input.attested!==true))refuse(400);
 const args=[site,actor.userId];
 const query=kind==='request'?'SELECT hub_depositor_pickup_request($1,$2,$3,$4,$5,$6,$7::jsonb,$8) result':kind==='cancel'?'SELECT hub_depositor_pickup_cancel($1,$2,$3) result':'SELECT hub_depositor_pickup_execute($1,$2,$3,$4,$5,$6::jsonb,$7) result';
 if(kind==='request')args.push(input.palletId,input.lpnId,input.positionEvent,input.requestId,JSON.stringify(manifest(input.manifest)),true);
 else if(kind==='cancel')args.push(input.requestId);
 else args.push(input.requestId,input.commandId,input.positionEvent,JSON.stringify(manifest(input.manifest)),true);
 try{return await withTransaction(pool,async db=>(await db.query(query,args)).rows[0].result,'depositor_pickup');}
 catch(e){if(e.code==='42501')refuse(403);if(['23514','23505','23503','22P02'].includes(e.code))refuse();throw e;}
}
module.exports={execute};
