'use strict';
// Staged/unmounted. No environment or request override.
const ENABLED=false;
const {withTransaction}=require('../../utils/transaction');
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id=x=>typeof x==='string'&&uuid.test(x);
const units=x=>typeof x==='string'&&/^[1-9][0-9]{0,18}$/.test(x)&&BigInt(x)<=9223372036854775807n;
const stamp=x=>typeof x==='string'&&/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$/.test(x)&&!Number.isNaN(Date.parse(x))&&new Date(x).toISOString()===x;
function deny(status=409){throw Object.assign(new Error('Branch transfer refused'),{code:'hub_branch_transfer',status});}
const keys={plan:['id','sourceSite','destinationSite','sourceLine','destinationSku','units','startsAt','endsAt'],cancel:['id'],depart:['id','commandId','positionEvent','attested'],receive:['id','commandId','units','binId','lpnCode','attested'],shortage:['id','commandId','units','attested']};
async function execute(pool,actor,action,v){
 if(!ENABLED)deny(503);
 if(!id(actor?.userId)||actor.country!=='HT'||actor.impersonated||actor.internalAccess||actor.practice)deny(403);
 const k=keys[action];if(!k||!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length!==k.length||!k.every(x=>Object.hasOwn(v,x)))deny(400);
 for(const x of k){if(x==='units'?!units(v[x]):x==='startsAt'||x==='endsAt'?!stamp(v[x]):x==='lpnCode'?typeof v[x]!=='string'||!/^[A-Z0-9][A-Z0-9._/-]{0,39}$/.test(v[x]):x==='attested'?v[x]!==true:!id(v[x]))deny(400);}
 const a=actor.userId;
 const [sql,params]=({
  plan:['SELECT hub_branch_plan($1,$2,$3,$4,$5,$6,$7,$8,$9) result',[v.id,v.sourceSite,v.destinationSite,a,v.sourceLine,v.destinationSku,v.units,v.startsAt,v.endsAt]],
  cancel:['SELECT hub_branch_cancel($1,$2) result',[v.id,a]],
  depart:['SELECT hub_branch_depart($1,$2,$3,$4,$5) result',[v.id,a,v.commandId,v.positionEvent,true]],
  receive:['SELECT hub_branch_receive($1,$2,$3,$4,$5,$6,$7) result',[v.id,a,v.commandId,v.units,v.binId,v.lpnCode,true]],
  shortage:['SELECT hub_branch_shortage($1,$2,$3,$4,$5) result',[v.id,a,v.commandId,v.units,true]]
 })[action];
 try{return await withTransaction(pool,async db=>{await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');return (await db.query(sql,params)).rows[0].result;},'branch_transfer');}
 catch(e){if(e.code==='42501')deny(403);if(['23514','23505','23503','22P02'].includes(e.code))deny();throw e;}
}
module.exports={execute};
