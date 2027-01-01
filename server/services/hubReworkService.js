'use strict';
const {withTransaction}=require('../utils/transaction');
const {shape,uuid}=require('./warehouseCustodyInput');
const AppError=require('../utils/appError');
const deny=(status=400)=>{throw new AppError('Hub successor rework refused',status,'hub_rework_refused');};
function actor(a,site){if(a?.country!=='HT')deny(404);return [uuid(site),uuid(a.userId)];}
function qty(v){if(typeof v!=='string'||!/^[1-9][0-9]{0,18}$/.test(v)||BigInt(v)>9223372036854775807n)deny();return v;}
async function query(pool,sql,args){return withTransaction(pool,async db=>{const {rows}=await db.query(sql,args);if(rows.length!==1||!rows[0].data)deny(409);return rows[0].data;},'hub_rework_successor');}
function list(pool,a,site,mode){if(!['merchant','operator'].includes(mode))deny();return query(pool,'SELECT hub_rework_list($1,$2,$3) data',[...actor(a,site),mode]);}
function plan(pool,a,site,v){
 shape(v,Object.hasOwn(v||{},'jobId')?['sourceRequestId','commandId','workstationReservationId','jobId']:['sourceRequestId','commandId','workstationReservationId']);
 const scope=actor(a,site),source=uuid(v.sourceRequestId),command=uuid(v.commandId),workstation=uuid(v.workstationReservationId);
 return withTransaction(pool,async db=>{
  const {rows}=await db.query('SELECT hub_rework_plan($1,$2,$3,$4,$5,$6) data',[...scope,source,command,workstation,v.jobId==null?null:uuid(v.jobId)]);
  if(rows.length!==1||!rows[0].data)deny(409);
  const result=rows[0].data;
  if(result.replayed!==true)return result;
  // The immutable proposal acknowledgement is not current physical state.
  // Re-read the same authorized source under the same transaction/custody
  // lock. The bounded list excludes cancelled proposals; a different active
  // successor is proof that this exact old proposal was cancelled.
  const {rows:currentRows}=await db.query('SELECT hub_rework_list($1,$2,$3) data',[...scope,'merchant']);
  const sources=currentRows.length===1&&currentRows[0].data?.sources;
  const current=Array.isArray(sources)&&sources.find(x=>x.requestId===source);
  if(!current)return {...result,state:'review_required'};
  if(current.successorPlanId!==result.id)return {...result,state:'cancelled'};
  const currentStates=['planned','changed','quarantined','passed','failed','released'];
  return {...result,state:currentStates.includes(current.state)?current.state:'review_required'};
 },'hub_rework_successor_plan');
}
function cancel(pool,a,site,v){shape(v,['successorPlanId','commandId']);return query(pool,'SELECT hub_rework_cancel($1,$2,$3,$4) data',[...actor(a,site),uuid(v.successorPlanId),uuid(v.commandId)]);}
function execute(pool,a,site,v){shape(v,['successorPlanId','commandId','quantity','quarantineBinId','attested']);if(v.attested!==true)deny();return query(pool,'SELECT hub_rework_execute($1,$2,$3,$4,$5,$6,$7) data',[...actor(a,site),uuid(v.successorPlanId),uuid(v.commandId),qty(v.quantity),uuid(v.quarantineBinId),true]);}
module.exports={list,plan,cancel,execute};
