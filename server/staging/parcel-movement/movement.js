'use strict';

// Unmounted test entry. No dispatch, messaging, settlement or custody writer.
const {isDeepStrictEqual:equal}=require('node:util');
const {notice}=require('./notices');
const uuid=x=>typeof x==='string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(x);
const roles=['fx_origin','fx_dest','fx_driver','fx_spare','fx_recipient','fx_sender','fx_notice','fx_assist','fx_foreign'];
const feeds=['project','failed','assist','safety_queue'];
const fields={project:[],failed:['party'],assist:[],safety_queue:[],accept:['offerId','manifestId'],withdraw:[],
  departure:[],arrival:[],recipient_review:['receiptId'],safe_stop:['reason'],
  abort:['stationId','custodianId'],station_review:['manifestId']};
function check(ok,code='scope'){
  if(!ok) throw Object.assign(new Error('Movement evidence unavailable'),{code});
}
function validate(c){
  check(typeof c.action==='string' && Object.hasOwn(fields,c.action),'input');
  const keys=['action','shipmentId',...fields[c.action]];
  if(c.action!=='safety_queue') keys.push('eventId');
  if(!feeds.includes(c.action)) keys.push('requestId','previousId');
  check(Object.keys(c).length===keys.length && keys.every(k=>Object.hasOwn(c,k) &&
    (!k.endsWith('Id') || uuid(c[k]) || (k==='previousId' && c[k]===null))),'input');
  if('reason' in c) check(['unsafe_route','wrong_landmark','unreachable','breakdown'].includes(c.reason),'input');
  if('party' in c) check(['sender','recipient'].includes(c.party),'input');
}
async function one(db,q,args,code='source'){
  const r=await db.query(q,args);
  check(r.rowCount===1,code);
  return r.rows[0];
}

async function event(db,s,key,type,site,actor){
  return one(db,`SELECT created_at,id FROM logistics_custody_events
    WHERE shipment_id=$1 AND id=$2 AND event_type=$3 AND station_id IS NOT DISTINCT FROM $4
      AND actor_user_id=$5 AND created_at<=clock_timestamp()`,[s.id,key,type,site,actor]);
}

async function manifest(db,s){
  const {rows}=await db.query(`SELECT piece_id,label,seal FROM fixture_pieces
    WHERE shipment_id=$1 ORDER BY piece_id`,[s.id]);
  check(s.pieces>0 && rows.length===s.pieces && rows.every(p=>p.label && p.seal),'manifest');
  return rows;
}
async function scans(db,s,who,last,pieces,kind){
  const result=[];
  for(const p of pieces){
    const {id}=await one(db,`SELECT a.id FROM fixture_checks a
      JOIN movement_proof.steps t ON t.shipment_id=a.shipment_id AND t.request_id=a.previous_id
      WHERE a.shipment_id=$1 AND a.previous_id=$2 AND a.manifest_id=$3
        AND a.piece_id=$4 AND a.label=$5 AND a.seal=$6 AND a.site=$7 AND a.person=$8
        AND a.device=$9 AND a.driver_id=$10 AND a.kind=$11
        AND a.observed_at BETWEEN t.created_at AND clock_timestamp()`,
      [s.id,last.request_id,s.manifest_id,p.piece_id,p.label,p.seal,who.site,who.person,
        who.device,last.driver_id,kind],'scan');
    result.push(id);
  }
  return result;
}
async function binding(db,s,offer){
  // Only opaque identifiers. No coordinates, street, number, contact or landmark text.
  check(s.has_landmark && s.recipient_user_id,'relay');
  return one(db,`SELECT r.id AS relay,j.id AS job,t.id AS stop FROM fixture_last_mile m
    JOIN delivery_jobs j ON j.id=m.job_id AND j.internal_driver_user_id=$2 AND j.vehicle_id=$3
    JOIN delivery_job_stops t ON t.id=m.stop_id AND t.delivery_job_id=j.id AND t.stop_type='dropoff'
    JOIN delivery_phone_relays r ON r.id=m.relay_id AND r.delivery_job_id=j.id AND r.stop_id=t.id
      AND r.stop_key=t.stop_type AND r.driver_user_id=$2 AND r.status='active'
    WHERE m.shipment_id=$1 AND m.valid_until>clock_timestamp() AND isfinite(m.valid_until) AND j.status IN ('assigned','in_transit')`,
    [s.id,offer.driver_id,offer.vehicle_id],'relay');
}
async function capacity(db,s,o,accept){
  const dispatch=require('../../services/localDeliveryDispatchService');
  const logistics=require('../../services/oxsteedLogisticsService');
  check(o.active && o.eligible && o.status==='active' && ['moto','truck'].includes(o.vehicle_type) &&
    o.vehicle_capacity?.vehicle_type===o.vehicle_type && o.vehicle_capacity.owner_user_id===o.driver_id &&
    ![s.sender_user_id,s.recipient_user_id].includes(o.driver_id) &&
    !logistics.isStationOwnerDriver(s,o.driver_id),'driver');
  check(s.origin_staffed && s.destination_staffed && s.origin_status==='active' &&
    s.dest_status==='active' && s.country_ok && s.origin_station_id!==s.dest_station_id,'site');
  check([s.weight_grams,s.length_in,s.width_in,s.height_in].every(n=>Number.isSafeInteger(n)&&n>0)
    && s.origin_city && s.destination_city && s.cold_chain===false,'capacity');
  const job={pieces:s.pieces,weight_lbs:Math.ceil(s.weight_grams/453.59237),
    origin_city:s.origin_city,destination_city:s.destination_city,
    package_length_in:s.length_in,package_width_in:s.width_in,package_height_in:s.height_in};
  const window={start:s.starts_at.toISOString(),end:s.ends_at.toISOString()};
  for(const [cap,driver] of [[o.driver_capacity,true],[o.vehicle_capacity,false]]){
    check(cap && dispatch.hasServiceArea(cap.service_area) && Array.isArray(cap.availability)
      && cap.insurance_expires_at && !dispatch.capabilityFailures(cap,job,{driver,window}).length,'capacity');
  }
  // Use Logistics' conservative full exposure when the FX snapshot is absent.
  const amounts=[s.declared_value_minor,o.available_bond,o.bond_minor];
  check(amounts.every(n=>n!==null && Number.isSafeInteger(Number(n)) && Number(n)>=0) &&
    s.currency==='HTG' && Number(o.available_bond)<=Number(o.bond_minor) &&
    logistics.driverBondOk(logistics.DEFAULTS,o,Number(s.declared_value_minor),
      s.currency,null,Number(o.available_bond)),'bond');
  await dispatch.lockResources(db,{driverId:o.driver_id,vehicleId:o.vehicle_id});
  const {busy}=await one(db,`SELECT fixture_busy($1,$2,tstzrange($3,$4,'[)'),$5) AS busy`,
    [o.driver_id,o.vehicle_id,s.starts_at,s.ends_at,s.id]);
  check(!busy,'busy');
  await one(db,`SELECT 1 FROM fixture_offers o JOIN fixture_routes r USING(shipment_id)
    WHERE o.id=$1 AND r.ends_at>clock_timestamp() AND r.ends_at>r.starts_at
      AND isfinite(r.starts_at) AND isfinite(r.ends_at)
      AND (CASE WHEN $2 THEN o.expires_at>clock_timestamp() AND isfinite(o.expires_at)
                ELSE r.starts_at<=clock_timestamp() END)`,[o.id,accept],'expired');
}

async function movement(db,who,c){
  const s=await one(db,`SELECT r.*,s.id,s.sender_user_id,s.recipient_user_id,s.driver_user_id,
      s.origin_station_id,s.dest_station_id,s.status,s.pending_handoff,s.exception_from_status,
      s.service_type,s.weight_grams,s.declared_value_minor,s.currency,s.cold_chain,
      s.has_landmark,
      a.owner_user_id AS origin_owner_id,b.owner_user_id AS dest_owner_id,
      a.status AS origin_status,b.status AS dest_status,a.country_code=b.country_code AS country_ok,
      m.pieces,m.anchor_id AS pending_event,m.prior_event_id,m.driver_id AS manifest_driver
    FROM logistics_shipments s JOIN fixture_routes r ON r.shipment_id=s.id
    JOIN credit_stations a ON a.id=s.origin_station_id JOIN credit_stations b ON b.id=s.dest_station_id
    JOIN fixture_manifests m ON m.shipment_id=s.id WHERE s.id=$1`,[c.shipmentId],'scope');
  const origin=s.origin_station_id,dest=s.dest_station_id;
  const local=s.leg==='last_mile';
  check(local?s.service_type==='last_mile':s.leg==='linehaul' && s.service_type==='station_station','source');
  const at=site=>{
    check(who.site===site && ((site===origin && who.person===s.origin_owner_id) ||
      (site===dest && who.person===s.dest_owner_id)));
  };
  if(who.principal==='fx_origin') at(origin);
  else if(who.principal==='fx_dest') at(dest);
  else if(who.principal==='fx_recipient') check(who.person===s.recipient_user_id);
  else check(['fx_driver','fx_spare'].includes(who.principal));
  const prior=await db.query('SELECT * FROM movement_proof.steps WHERE shipment_id=$1 AND request_id=$2',
    [s.id,c.requestId]);
  if(prior.rowCount){
    const old=prior.rows[0];
    check(old.actor_id===who.person && old.device_id===who.device && equal(old.command,c),'conflict');
    return {recorded:c.requestId,replay:true};
  }
  const {rows:[last]}=await db.query(`SELECT x.* FROM movement_proof.steps x WHERE x.shipment_id=$1
    AND NOT EXISTS(SELECT 1 FROM movement_proof.steps n
      WHERE n.shipment_id=x.shipment_id AND n.previous_id=x.request_id)`,[s.id]);
  check((last?.request_id??null)===c.previousId,'stale');
  const first=c.action==='accept';
  check(first?(!last || last.action==='withdraw'):!!last,'sequence');
  const o=await one(db,`SELECT o.*,p.status,p.bond_currency,p.bond_minor,p.vehicle_type
    FROM fixture_offers o JOIN logistics_driver_profiles p ON p.user_id=o.driver_id
    WHERE o.shipment_id=$1 AND o.id=$2`,[s.id,first?c.offerId:last.offer_id]);
  const driver=()=>check(who.person===o.driver_id && !who.site);
  const currentDriver=()=>check(s.driver_user_id===o.driver_id);
  const previous=kind=>check(last.action===kind,'sequence');
  const route={origin,dest,starts:s.starts_at,ends:s.ends_at,weight:s.weight_grams,
    length:s.length_in,width:s.width_in,height:s.height_in};
  const refs=first?{pieces:await manifest(db,s),base:s.anchor_id,leg:s.leg,
    route:JSON.parse(JSON.stringify(route))}:last.refs;
  if(!first) check(last.manifest_id===s.manifest_id && last.driver_id===o.driver_id &&
    last.vehicle_id===o.vehicle_id && refs.leg===s.leg && refs.base===s.anchor_id,'source');
  if(!first && ['departure','arrival','recipient_review'].includes(c.action))
    check(equal(refs.route,JSON.parse(JSON.stringify(route))),'route');
  if(first){
    driver();
    check(c.manifestId===s.manifest_id && c.eventId===s.anchor_id,'manifest');
    check(!s.pending_handoff && (local?s.status==='at_dest_station' && s.driver_user_id===who.person:
      s.status==='dropped_off' && !s.driver_user_id),'state');
    await event(db,s,c.eventId,local?'arrived_dest':'intake',local?dest:origin,
      local?s.dest_owner_id:s.origin_owner_id);
    if(last) check(last.driver_id!==o.driver_id && equal(last.refs.pieces,refs.pieces),'replacement');
    await capacity(db,s,o,true);
    if(local) refs.binding=await binding(db,s,o);
  }else if(c.action==='withdraw'){
    driver();previous('accept');
    check(!local && !s.driver_user_id && s.status==='dropped_off' && !s.pending_handoff &&
      c.eventId===last.anchor_id,'state');
  }else if(c.action==='departure'){
    previous('accept');at(local?dest:origin);currentDriver();
    check(s.status===(local?'out_for_delivery':'in_transit') && !s.pending_handoff,'state');
    await capacity(db,s,o,false);
    check(equal(refs.pieces,await manifest(db,s)),'manifest');
    if(local) check(equal(refs.binding,await binding(db,s,o)),'relay');
    refs.load=await scans(db,s,who,last,refs.pieces,'load');
    const e=await event(db,s,c.eventId,local?'out_for_delivery':'dispatched',
      local?dest:origin,who.person);
    // Keep ordering in PostgreSQL so sub-millisecond event times are preserved.
    const accepted=await one(db,`SELECT id FROM logistics_custody_events WHERE shipment_id=$1
      AND event_type=$2 AND actor_user_id=$3 AND station_id=$4
      AND created_at BETWEEN (SELECT created_at FROM movement_proof.steps
        WHERE shipment_id=$1 AND request_id=$5) AND
        (SELECT created_at FROM logistics_custody_events WHERE shipment_id=$1 AND id=$6)`,
      [s.id,local?'handoff_pending':'driver_accepted',o.driver_id,local?dest:origin,last.request_id,e.id]);
    await one(db,`SELECT 1 FROM logistics_custody_events e WHERE e.id=$1
      AND NOT EXISTS(SELECT 1 FROM fixture_checks a WHERE a.id=ANY($2::uuid[])
        AND a.observed_at>e.created_at)`,[e.id,refs.load],'scan');
    refs.initiator=accepted.id;
    refs.departure=e.id;
  }else if(c.action==='arrival'){
    previous('departure');at(dest);currentDriver();
    check(!local && s.dest_status==='active' && s.destination_staffed && s.status==='at_dest_station' && !s.pending_handoff &&
      s.manifest_driver===o.driver_id && s.prior_event_id===refs.departure,'state');
    await event(db,s,c.eventId,'arrived_dest',dest,who.person);
    check(equal(refs.pieces,await manifest(db,s)),'manifest');
    for(const piece of refs.pieces){
      await one(db,`SELECT a.request_id FROM depot_proof.observations a
        JOIN depot_proof.observations b ON b.shipment_id=a.shipment_id AND b.piece_id=a.piece_id
          AND b.anchor_id=a.anchor_id AND b.kind='present'
        WHERE a.shipment_id=$1 AND a.piece_id=$2 AND a.anchor_id=$3 AND a.lane='transfer'
          AND a.kind IN ('scan','correct') AND a.actor_id=$4 AND b.actor_id=$5
          AND a.evidence->'command'->>'seal'=$6 AND a.evidence->'command'->>'label'=$7
          AND a.recorded_at<=(SELECT created_at FROM logistics_custody_events WHERE id=$8)`,
        [s.id,piece.piece_id,s.pending_event,who.person,o.driver_id,piece.seal,piece.label,c.eventId],'incomplete');
    }
  }else if(c.action==='recipient_review'){
    previous('departure');currentDriver();
    check(local && who.person===s.recipient_user_id && s.status==='out_for_delivery' &&
      c.eventId===refs.departure && !s.pending_handoff);
    check(equal(refs.pieces,await manifest(db,s)),'manifest');
    check(equal(refs.binding,await binding(db,s,o)),'relay');
    await one(db,`SELECT id FROM fixture_receipts WHERE id=$1 AND shipment_id=$2 AND manifest_id=$3
      AND recipient=$4 AND driver_id=$5 AND release_event=$6 AND previous_id=$7 AND stop_id=$8
      AND expires_at>clock_timestamp() AND isfinite(expires_at)`,[c.receiptId,s.id,s.manifest_id,who.person,
      o.driver_id,c.eventId,last.request_id,refs.binding.stop],'receipt');
  }else if(c.action==='safe_stop'){
    check(['departure','recipient_review'].includes(last.action),'sequence');
    driver();currentDriver();
    check(c.eventId===refs.departure && s.status===(local?'out_for_delivery':'in_transit'),'state');
  }else if(c.action==='abort'){
    previous('safe_stop');driver();currentDriver();
    check(s.status==='exception' && s.exception_from_status===(local?'out_for_delivery':'in_transit')
      && !s.pending_handoff,'state');
    await event(db,s,c.eventId,'exception',null,who.person);
    await one(db,`SELECT 1 FROM logistics_custody_events e JOIN movement_proof.steps t
      ON e.shipment_id=t.shipment_id WHERE e.id=$1 AND t.request_id=$2 AND e.created_at>=t.created_at`,
      [c.eventId,last.request_id]);
    check((c.stationId===origin && c.custodianId===s.origin_owner_id && s.origin_status==='active')
      || (c.stationId===dest && c.custodianId===s.dest_owner_id && s.dest_status==='active'),'custodian');
    refs.returnSite=c.stationId;
    refs.returnTo=c.custodianId;
  }else{
    previous('abort');at(refs.returnSite);currentDriver();
    check(who.person===refs.returnTo && c.eventId===last.anchor_id && s.status==='exception' &&
      (who.site===origin?s.origin_status==='active' && s.origin_staffed:s.dest_status==='active' && s.destination_staffed));
    await event(db,s,c.eventId,'exception',null,o.driver_id);
    check(c.manifestId===s.manifest_id && equal(refs.pieces,await manifest(db,s)),'manifest');
    refs.returnScans=await scans(db,s,who,last,refs.pieces,'return');
  }
  await db.query('RESET ROLE');
  await db.query('SELECT fixture_append_step($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)',
    [who.principal,s.id,c.requestId,c.previousId,who.person,who.device,c.eventId,c.action,o.id,o.driver_id,
     o.vehicle_id,s.manifest_id,s.starts_at,s.ends_at,c,refs]);
  return {recorded:c.requestId,replay:false};
}

async function review(pool,role,input){
  const socket=process.env.DEPOT_TEST_SOCKET;
  check(process.env.NODE_ENV==='test' && /^\/tmp\/oxsteed-depot\.[a-zA-Z0-9]{8}$/.test(socket)
    && roles.includes(role) && pool?.options?.host===socket);
  const c={...input};
  validate(c);
  const db=await pool.connect();
  try{
    await db.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    await one(db,`SELECT 1 WHERE current_database()='parcel_depot_test' AND inet_server_addr() IS NULL
      AND current_setting('depot_proof.socket_path',true)=$1 AND session_user='fx_movement_runtime'`,[socket],'scope');
    await db.query('SELECT fixture_movement_lock()');
    await db.query('SET LOCAL ROLE '+role);
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['parcel:'+c.shipmentId]);
    const who=await one(db,`SELECT * FROM fixture_identity WHERE principal=current_user
      AND until_at>clock_timestamp()`,[],'scope');
    let result;
    if(c.action==='safety_queue'){
      check(who.principal==='fx_assist');
      result=(await db.query(`SELECT request_id AS "requestId",reason FROM movement_proof.safety_tasks
        WHERE shipment_id=$1`,[c.shipmentId])).rows;
    }else result=feeds.includes(c.action)?await notice(db,who,c,check):await movement(db,who,c);
    await db.query('COMMIT');
    return result;
  }catch(error){
    await db.query('ROLLBACK');throw error;
  }finally{db.release();}
}
module.exports={review};
