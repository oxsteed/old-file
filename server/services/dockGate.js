'use strict';
const {withTransaction}=require('../utils/transaction');
const {shape,uuid,fail}=require('./warehouseCustodyInput');

// An arrival is an operator's staff-attested gate observation. No personal
// driver data, identity claim, client timestamp, vehicle data or WMS action.
function recordArrival(pool,actor,id,v) {
  shape(v,['requestId','appointmentId','expected']);
  if (actor.mode!=='operator') fail('permission',403);
  if (typeof actor.country!=='string'||!/^[A-Z]{2}$/.test(actor.country)) fail('dock_input');
  const params=[uuid(actor.userId),actor.country,actor.mode,uuid(id),uuid(v.requestId),uuid(v.appointmentId),uuid(v.expected)];
  return withTransaction(pool,async db=>{
    await db.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
    const {rows}=await db.query('SELECT * FROM dock_record_arrival($1,$2,$3,$4,$5,$6,$7)',params);
    const row=rows[0];
    if (rows.length!==1 || typeof row.replay!=='boolean' || row.recorded_at==null ||
      !Number.isFinite(new Date(row.recorded_at).getTime()) || row.booking_id!==params[5] || row.booked_placement!==params[6])
      fail('dock_unavailable',503);
    return {eventId:uuid(row.event_id),appointmentId:uuid(row.booking_id),placementId:uuid(row.booked_placement),
      recordedAt:new Date(row.recorded_at).toISOString(),evidence:'staff_attested',replay:row.replay};
  },'dock_gate_arrival');
}

module.exports={recordArrival};
