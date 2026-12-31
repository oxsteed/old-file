'use strict';
const {withTransaction}=require('../utils/transaction');
const {shape,uuid}=require('./warehouseCustodyInput');
const AppError=require('../utils/appError');
function deny(status=400){throw new AppError('Hub quality disposition refused',status,'hub_quality_disposition_refused');}
const quantity=v=>typeof v==='string'&&/^[1-9][0-9]{0,18}$/.test(v)&&BigInt(v)<=9223372036854775807n?v:deny();
function actor(actor_,site){if(actor_?.country!=='HT')deny(404);return [uuid(site),uuid(actor_.userId)];}
async function query(pool,sql,args){return withTransaction(pool,async db=>{const {rows}=await db.query(sql,args);if(rows.length!==1||!rows[0].data)deny(409);return rows[0].data;},'hub_quality_disposition');}
function list(pool,a,site){return query(pool,'SELECT hub_quality_disposition_list($1,$2) data',actor(a,site));}
function decide(pool,a,site,v){
 shape(v,['requestId','commandId','positionEvent','decision','quantity']);
 if(!['approve','reject'].includes(v.decision))deny();
 return query(pool,'SELECT hub_quality_disposition_decide($1,$2,$3,$4,$5,$6,$7) data',[...actor(a,site),uuid(v.requestId),uuid(v.commandId),uuid(v.positionEvent),v.decision,quantity(v.quantity)]);
}
function execute(pool,a,site,v){
 shape(v,['requestId','commandId','positionEvent','lines','attested']);
 if(v.attested!==true||!Array.isArray(v.lines)||v.lines.length<1||v.lines.length>100)deny();
 const lines=v.lines.map(x=>{shape(x,['lineId','units']);return {lineId:uuid(x.lineId),units:quantity(x.units)};});
 if(new Set(lines.map(x=>x.lineId)).size!==lines.length)deny();
 return query(pool,'SELECT hub_quality_disposition_execute($1,$2,$3,$4,$5,$6::jsonb,$7) data',[...actor(a,site),uuid(v.requestId),uuid(v.commandId),uuid(v.positionEvent),JSON.stringify(lines),true]);
}
function recheck(pool,a,site,v){
 shape(v,['requestId','commandId','positionEvent','checks']);
 if(!Array.isArray(v.checks)||v.checks.length<1||v.checks.length>50)deny();
 const checks=v.checks.map(x=>{shape(x,['checkCode','passed']);if(typeof x.checkCode!=='string'||!/^[a-z][a-z0-9_]{0,47}$/.test(x.checkCode)||typeof x.passed!=='boolean')deny();return x;});
 if(new Set(checks.map(x=>x.checkCode)).size!==checks.length)deny();
 return query(pool,'SELECT hub_quality_disposition_recheck($1,$2,$3,$4,$5,$6::jsonb) data',[...actor(a,site),uuid(v.requestId),uuid(v.commandId),uuid(v.positionEvent),JSON.stringify(checks)]);
}
module.exports={list,decide,execute,recheck};
