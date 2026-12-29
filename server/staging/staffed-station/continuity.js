'use strict';

// Private dispatcher used only inside desk.js's locked, disposable transaction.
const {availability}=require('./availability');
const {validateSubmission}=require('./submission');
const uuid=value=>typeof value==='string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value);
const number=value=>typeof value==='string' && /^[1-9][0-9]{0,18}$/.test(value) && BigInt(value)<=9223372036854775807n;
const route={requestId:uuid,deskId:uuid,assignedId:uuid};
const shapes={
  availability:{},queue:{},
  parcel:{...route,parcelId:uuid,arrivalId:uuid},
  support:{...route,caseId:number,orderId:number},
  reassign:{...route,taskId:uuid,previousId:uuid},
};

function validate(c) {
  if (c.action==='scan' || c.action==='draft') return validateSubmission(c);
  if (typeof c.action!=='string' || !Object.hasOwn(shapes,c.action)
      || Object.keys(c).length!==Object.keys(shapes[c.action]).length+1
      || !Object.entries(shapes[c.action]).every(([key,test])=>Object.hasOwn(c,key) && test(c[key])))
    throw Object.assign(new Error('Invalid review request'),{code:'input'});
}

// An observation connects this site to a historical parcel. The shipment
// and its destination arrival must independently agree at review time.
async function parcel(db,link,station,desk,id) {
  // Guest resets and reprint requests advance the desk revision but carry no
  // snapshot. Only use the most recent open/accept for this exact shift.
  const seen=await db.query(`
    SELECT 1 FROM staffed_station.observations o
     WHERE o.request_id=(
       SELECT anchor.request_id FROM staffed_station.events current_event
       JOIN staffed_station.events anchor ON anchor.link_id=current_event.link_id
         AND anchor.lead_id=current_event.lead_id AND anchor.seq<=current_event.seq
       WHERE current_event.link_id=$1 AND current_event.request_id=$2
         AND anchor.action IN ('open','accept') ORDER BY anchor.seq DESC LIMIT 1)
       AND o.source_id=$3 AND o.kind='parcel'
       AND o.source_status='at_dest_station' AND o.pending_handoff IS NULL`,[link,desk,id]);
  if (!seen.rowCount) return {issue:'unmatched'};
  const {rows:[shipment]}=await db.query(`
    SELECT status,pending_handoff FROM logistics_shipments
    WHERE id=$1 AND dest_station_id=$2 FOR SHARE`,[id,station]);
  if (!shipment || shipment.status!=='at_dest_station' || shipment.pending_handoff!==null)
    return {issue:'source_changed'};
  const arrivals=await db.query(`
    SELECT id FROM logistics_custody_events
    WHERE shipment_id=$1 AND station_id=$2 AND event_type='arrived_dest' FOR SHARE`,[id,station]);
  if (arrivals.rowCount!==1) return {issue:'missing_evidence'};
  return {arrivalId:arrivals.rows[0].id};
}

async function inspect(db,actor,staff,task) {
  if (task.parcel_id) {
    const source=await parcel(db,actor.linkId,staff.station_id,task.desk_id,task.parcel_id);
    if (source.arrivalId!==task.arrival_id) return null;
    return {parcelId:task.parcel_id,arrivalId:task.arrival_id};
  }
  if (!staff.supportView) return null;
  const {rows:[source]}=await db.query(`
    SELECT c.status,c.due_at FROM restaurant_support_cases c
    JOIN food_orders o ON o.id=c.order_id AND o.restaurant_id=c.restaurant_id
    WHERE c.id=$1 AND o.id=$2 AND c.restaurant_id=$3 AND o.location_id=$4 AND c.archived_at IS NULL
      AND c.status IN ('new','awaiting_restaurant','investigating','reopened','escalated')
    FOR SHARE OF c,o`,[task.case_id,task.order_id,staff.restaurant_id,staff.location_id]);
  if (!source) return null;
  return {caseId:task.case_id,orderId:task.order_id,dueAt:source.due_at,status:source.status};
}

const latest=`
  SELECT t.*,a.request_id,a.assigned_id
    FROM staffed_station.reviews t
    JOIN LATERAL (
      SELECT request_id,assigned_id FROM staffed_station.routing
       WHERE link_id=t.link_id AND task_id=t.task_id ORDER BY seq DESC LIMIT 1
    ) a ON true WHERE t.link_id=$1`;

async function assignee(ctx,id,support) {
  const {db,actor,lead,resolve,check}=ctx;
  const target=await resolve(db,actor,id);
  check(target.renewable && target.lead_punch_id===lead.punch_id && (!support || target.supportView));
}

async function queue(ctx) {
  const {db,actor,staff}=ctx;
  const tasks=await db.query(latest+`
    AND ($2 OR a.assigned_id=$3) AND ($4 OR t.case_id IS NULL)
    ORDER BY t.task_id`,[actor.linkId,staff.can_lead,actor.dutyId,staff.supportView]);
  const reviews=[];
  for (const task of tasks.rows) {
    const refs=await inspect(db,actor,staff,task);
    let eligible=true;
    try {await assignee(ctx,task.assigned_id,!!task.case_id);}
    catch (err) {if (err.code!=='scope') throw err;eligible=false;}
    if (!eligible && !staff.can_lead) continue;
    // Even a lead is not necessarily a Logistics party. Neither parcel IDs
    // nor custody event IDs leave the evidence store through this projection.
    const mayRoute=staff.can_lead && (!task.case_id || staff.supportManage);
    reviews.push({taskId:task.task_id,revision:task.request_id,assignedId:task.assigned_id,
      kind:task.case_id?'support':'parcel',references:task.case_id?refs:null,
      state:!refs?'source_changed':!eligible?'reassign':'needs_review',
      next:!refs?'escalate':mayRoute?'review_assignment':'refer_to_supervisor'});
  }
  const {rows:submissions}=await db.query(`
    SELECT request_id AS "requestId",kind,reason,outcome FROM staffed_station.submissions
    WHERE link_id=$1 AND ($2 OR duty_id=$3) ORDER BY received_at,request_id`,
    [actor.linkId,staff.can_lead,actor.dutyId]);
  return {reviews,submissions};
}

async function assign(ctx,c) {
  const {db,actor,staff,last,check}=ctx;
  check(staff.can_lead);
  const taskId=c.taskId??c.requestId;
  const {rows:[prior]}=await db.query(`
    SELECT r.*,t.parcel_id,t.arrival_id,t.case_id,t.order_id FROM staffed_station.routing r
    JOIN staffed_station.reviews t USING(link_id,task_id)
    WHERE r.link_id=$1 AND r.request_id=$2`,[actor.linkId,c.requestId]);
  if (prior) {
    check(prior.task_id===taskId && prior.previous_id===(c.previousId??null) &&
      prior.supervisor_id===actor.dutyId && prior.assigned_id===c.assignedId &&
      prior.desk_id===c.deskId && (c.action==='reassign' ||
        (prior.parcel_id===(c.parcelId??null) && prior.arrival_id===(c.arrivalId??null) &&
         prior.case_id===(c.caseId??null) && prior.order_id===(c.orderId??null))),'conflict');
    check(!prior.case_id || (staff.supportView && staff.supportManage));
    return {recorded:c.requestId,replay:true};
  }
  check(c.deskId===last.request_id,'stale');
  let task;
  if (c.action==='reassign') {
    const {rows}=await db.query(latest+' AND t.task_id=$2',[actor.linkId,taskId]);
    task=rows[0];
    check(task && task.request_id===c.previousId && task.assigned_id!==c.assignedId,'stale');
  } else {
    task={desk_id:c.deskId,parcel_id:c.parcelId??null,arrival_id:c.arrivalId??null,
      case_id:c.caseId??null,order_id:c.orderId??null};
  }
  check(!task.case_id || (staff.supportView && staff.supportManage));
  check(await inspect(db,actor,staff,task),'source');
  await assignee(ctx,c.assignedId,!!task.case_id);
  if (c.action!=='reassign') {
    const created=await db.query(`
      INSERT INTO staffed_station.reviews(link_id,task_id,desk_id,parcel_id,arrival_id,case_id,order_id)
      VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
      [actor.linkId,taskId,c.deskId,task.parcel_id,task.arrival_id,task.case_id,task.order_id]);
    check(created.rowCount===1,'duplicate');
  }
  await db.query(`
    INSERT INTO staffed_station.routing(link_id,task_id,request_id,previous_id,desk_id,supervisor_id,assigned_id)
    VALUES($1,$2,$3,$4,$5,$6,$7)`,[actor.linkId,taskId,c.requestId,c.previousId??null,
    c.deskId,actor.dutyId,c.assignedId]);
  // Recheck after any contention. A denial rolls back the root and its routing.
  await assignee(ctx,c.assignedId,!!task.case_id);
  if (task.case_id) {
    const current=await ctx.resolve(db,actor,actor.dutyId);
    check(current.supportView && current.supportManage);
  }
  return {recorded:c.requestId,replay:false};
}

async function ingest(ctx,c) {
  const {db,actor,staff,last,check}=ctx;
  const {rows:[old]}=await db.query(`
    SELECT * FROM staffed_station.submissions WHERE link_id=$1 AND request_id=$2`,
    [actor.linkId,c.requestId]);
  if (old) {
    check(old.duty_id===actor.dutyId && old.desk_id===c.deskId && old.kind===c.action &&
      old.parcel_id===(c.parcelId??null) && old.reason===(c.reason??null),'conflict');
    return {recorded:c.requestId,outcome:old.outcome,replay:true};
  }
  const {rowCount}=await db.query(`
    SELECT 1 FROM staffed_station.events WHERE link_id=$1 AND request_id=$2 AND phase='ready'
      AND lead_id=$3`,[actor.linkId,c.deskId,last.lead_id]);
  check(rowCount===1);
  const source=c.action==='scan'
    ? await parcel(db,actor.linkId,staff.station_id,c.deskId,c.parcelId) : {};
  // An unknown or foreign parcel never becomes a local reference. Retain a
  // device-side conflict for escalation without exposing any upstream state.
  check(source.issue!=='unmatched','conflict');
  const outcome=c.deskId!==last.request_id?'stale_desk':source.issue??'needs_review';
  const inserted=await db.query(`
    INSERT INTO staffed_station.submissions
      (link_id,request_id,duty_id,desk_id,received_desk_id,kind,parcel_id,reason,outcome,arrival_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING`,
    [actor.linkId,c.requestId,actor.dutyId,c.deskId,last.request_id,c.action,c.parcelId??null,
      c.reason??null,outcome,outcome==='needs_review'?source.arrivalId??null:null]);
  check(inserted.rowCount===1,'conflict');
  return {recorded:c.requestId,outcome,replay:false};
}

async function run(db,actor,c,{staff,last},{resolve,check}) {
  if (process.env.NODE_ENV!=='test') throw Error('Disposable harness only');
  check(last?.phase==='ready' && staff.renewable);
  const lead=staff.can_lead?staff:await resolve(db,actor,last.lead_id);
  check(lead.can_lead && lead.renewable && lead.punch_id===staff.lead_punch_id &&
    (!staff.can_lead || actor.dutyId===last.lead_id));
  const ctx={db,actor,staff,last,lead,resolve,check};
  let result;
  if (c.action==='availability') {
    check(staff.can_lead);
    result=await availability(db,actor,staff,last,resolve);
  } else if (c.action==='queue') result=await queue(ctx);
  else if (c.action==='draft' || c.action==='scan') result=await ingest(ctx,c);
  else result=await assign(ctx,c);
  const current=await resolve(db,actor,actor.dutyId);
  check(current.renewable && (!staff.supportView || current.supportView)
    && (!staff.supportManage || current.supportManage));
  if (!staff.can_lead) check((await resolve(db,actor,last.lead_id)).renewable);
  return result;
}
module.exports={validate,run};
