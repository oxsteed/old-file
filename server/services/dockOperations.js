'use strict';
const {withTransaction}=require('../utils/transaction');
const {shape,uuid,choice,code,fail}=require('./warehouseCustodyInput');
const stages=['door_assigned','at_door','in_progress','completed','departed'];
const WRITE_ROUTINE='public.dock_record_operation(uuid,text,text,uuid,uuid,uuid,uuid,uuid,text,text)';
const READ_ROUTINE='public.dock_operation_summary(uuid,text,text,uuid,uuid)';
const {createDockRestrictedPools}=require('./dockRestrictedPools');
const {verifyPools:verifyOperationPools,verifiedPools:verifiedOperationPools,
  verifiedDatabase:verifiedOperationDatabase,requireCurrentRole}=
  createDockRestrictedPools(WRITE_ROUTINE,READ_ROUTINE,'dock_operation_role_probe');

function scope(actor,id) {
  if (actor.mode!=='operator') fail('permission',403);
  if (typeof actor.country!=='string'||!/^[A-Z]{2}$/.test(actor.country)) fail('dock_input');
  return [uuid(actor.userId),actor.country,actor.mode,uuid(id)];
}
function recordOperation(pool,actor,id,v,expectedDatabase) {
  shape(v,['requestId','appointmentId','arrivalId','expected','stage','door']);
  const params=[...scope(actor,id),uuid(v.requestId),uuid(v.appointmentId),uuid(v.arrivalId),uuid(v.expected),
    choice(v.stage,stages),code(v.door)];
  return withTransaction(pool,async db=>{
    await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
    await db.query('SET LOCAL search_path TO pg_catalog,public,pg_temp');
    await requireCurrentRole(db,pool,'write',expectedDatabase);
    const {rows}=await db.query('SELECT * FROM public.dock_record_operation($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',params);
    const row=rows[0];
    if (rows.length!==1 || typeof row.replay!=='boolean' || row.recorded_at==null ||
      !Number.isFinite(new Date(row.recorded_at).getTime()) || row.booking_id!==params[5] ||
      row.arrival_event!==params[6] || row.stage!==params[8] || row.door!==params[9])
      fail('dock_unavailable',503);
    return {eventId:uuid(row.event_id),appointmentId:uuid(row.booking_id),arrivalId:uuid(row.arrival_event),
      placementId:uuid(row.booked_placement),stage:row.stage,door:row.door,
      recordedAt:new Date(row.recorded_at).toISOString(),evidence:'staff_attested',replay:row.replay};
  },'dock_operation');
}
function summary(pool,actor,id,v,expectedDatabase) {
  shape(v,['appointmentId']);
  const params=[...scope(actor,id),uuid(v.appointmentId)];
  return withTransaction(pool,async db=>{
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await db.query('SET LOCAL search_path TO pg_catalog,public,pg_temp');
    await requireCurrentRole(db,pool,'read',expectedDatabase);
    const {rows}=await db.query('SELECT public.dock_operation_summary($1,$2,$3,$4,$5) AS data',params);
    const data=rows[0]?.data;
    if (rows.length!==1 || data?.id!==params[3] || data.appointmentId!==params[4] ||
      !['scheduled','arrived',...stages].includes(data.state) || data.onTime!==null ||
      (data.state==='scheduled'?data.evidence!==null:data.evidence!=='staff_attested')) fail('dock_unavailable',503);
    return data;
  },'dock_operation_summary');
}
module.exports={recordOperation,summary,verifyOperationPools,verifiedOperationPools,verifiedOperationDatabase};
