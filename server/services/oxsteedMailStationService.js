'use strict';
const pool=require('../db');
const {withTransaction}=require('../utils/transaction');
const AppError=require('../utils/appError');
const {requireCapability,getCapabilities}=require('./oxsteedMailCapabilities');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=(code,status=409)=>{throw new AppError(code,status,code);};
const uuid=value=>{if(!UUID.test(String(value||'')))fail('mail_station_invalid_id',400);return value;};
const verified='s.status=\'active\' AND s.country_code=\'HT\' AND s.training_completed_at IS NOT NULL AND s.identity_verified_at IS NOT NULL AND s.latitude IS NOT NULL AND s.longitude IS NOT NULL';
const validActor='u.deleted_at IS NULL AND u.is_active IS TRUE AND COALESCE(u.is_banned,FALSE) IS FALSE';
const viewStation=s=>({id:s.id,name:s.name,tier:s.tier,territory:s.territory,verified:s.verified});
async function operator(client,stationId,userId,{lock=false,admin=false}={}){
  uuid(stationId);uuid(userId);
  const {rows:[s]}=await client.query(`SELECT s.id,s.name,s.tier,s.territory,(${verified}) AS verified
  FROM credit_stations s JOIN users u ON u.id=s.owner_user_id
  WHERE s.id=$1 AND s.country_code='HT' AND ${validActor} ${admin?'':'AND s.owner_user_id=$2'}
  ${lock?'FOR UPDATE OF s':''}`,admin?[stationId]:[stationId,userId]);
  if(!s)fail('mail_station_not_found',404);
  return s;
}
const payloadSlots=value=>{
  if(!Array.isArray(value)||value.length<1||value.length>1000)fail('mail_station_slots_invalid',400);
  const codes=value.map(x=>typeof x==='string'?x.trim().toUpperCase():'');
  // Explicit Rack/Shelf/Slot codes only; no customer or free-text data.
  if(codes.some(x=>!/^[-A-Z0-9]{1,20}\/[-A-Z0-9]{1,20}\/[-A-Z0-9]{1,20}$/.test(x))||new Set(codes).size!==codes.length)fail('mail_station_slots_invalid',400);
  return codes.sort();
};
async function listStations(userId){
  const {rows}=await pool.query(`SELECT s.id,s.name,s.tier,s.territory,(${verified}) AS verified
    FROM credit_stations s JOIN users u ON u.id=s.owner_user_id
    WHERE s.owner_user_id=$1 AND s.country_code='HT' AND ${validActor} ORDER BY s.name,s.id`,[uuid(userId)]);
  return {stations:rows.map(viewStation)};
}
async function propose({stationId,userId,revision,slotCodes,readinessAttested}){
  const codes=payloadSlots(slotCodes);
  if(!Number.isInteger(revision)||revision<0||readinessAttested!==true)fail('mail_station_proposal_invalid',400);
  return withTransaction(pool,async c=>{
    const s=await operator(c,stationId,userId,{lock:true});
    if(!s.verified)fail('mail_station_not_verified',403);
    await requireCapability(c,'stationOps');
    const {rows:[last]}=await c.query('SELECT revision,status,slot_codes,id FROM oxsteed_mail_station_proposals WHERE station_id=$1 ORDER BY revision DESC LIMIT 1',[stationId]);
    // A network retry of precisely the pending proposal is harmless.
    if(last?.status==='pending'&&last.revision===revision+1&&JSON.stringify(last.slot_codes)===JSON.stringify(codes))return {proposalId:last.id,revision:last.revision,replayed:true};
    if((last?.revision||0)!==revision)fail('mail_station_revision_conflict');
    await c.query("UPDATE oxsteed_mail_station_proposals SET status='superseded' WHERE station_id=$1 AND status='pending'",[stationId]);
    const {rows:[p]}=await c.query('INSERT INTO oxsteed_mail_station_proposals(station_id,revision,proposed_by,slot_codes,readiness_attested) VALUES($1,$2,$3,$4::jsonb,TRUE) RETURNING id,revision',[stationId,revision+1,userId,JSON.stringify(codes)]);
    return {proposalId:p.id,revision:p.revision};
  },'mail_station_propose');
}
async function assertAdmin(c,userId){
  uuid(userId);
  const {rows:[actor]}=await c.query(`SELECT u.id FROM users u WHERE u.id=$1 AND ${validActor} AND
    (u.role='super_admin' OR (u.role='admin' AND EXISTS(SELECT 1 FROM admin_permission_grants g WHERE g.grantee_id=u.id
      AND g.permissions ? 'manage_operations' AND g.region_id IS NULL AND g.revoked_at IS NULL AND g.expires_at>NOW())))`,[userId]);
  if(!actor)fail('mail_station_admin_required',403);
}
async function listProposals({userId,after=null}){
  await assertAdmin(pool,userId);if(after)uuid(after);
  const {rows}=await pool.query(`SELECT p.id,p.station_id,p.revision,p.proposed_at,p.slot_codes,s.name,s.tier,s.territory,(${verified}) AS verified
  FROM oxsteed_mail_station_proposals p JOIN credit_stations s ON s.id=p.station_id JOIN users u ON u.id=s.owner_user_id
  WHERE p.status='pending' AND s.country_code='HT' AND ${validActor} AND ($1::uuid IS NULL OR p.id>$1) ORDER BY p.id LIMIT 51`,[after]);
  return {proposals:rows.slice(0,50),nextCursor:rows.length>50?rows[49].id:null};
}
async function decide({stationId,userId,proposalId,approve,readinessVerified}){
  uuid(proposalId);if(typeof approve!=='boolean'||(approve&&readinessVerified!==true))fail('mail_station_decision_invalid',400);
  return withTransaction(pool,async c=>{
    await assertAdmin(c,userId);
    const s=await operator(c,stationId,userId,{lock:true,admin:true});
    const {rows:[p]}=await c.query('SELECT * FROM oxsteed_mail_station_proposals WHERE station_id=$1 AND id=$2 FOR UPDATE',[stationId,proposalId]);
    if(!p)fail('mail_station_proposal_not_found',404);
    const target=approve?'approved':'rejected';
    if(p.status===target&&p.decided_by===userId)return {status:target,replayed:true};
    if(p.status!=='pending')fail('mail_station_revision_conflict');
    if(approve){
      if(!s.verified)fail('mail_station_not_verified',403);
      if(p.proposed_by===userId)fail('mail_station_self_approval',403);
      await requireCapability(c,'stationOps');
      const occupied=await c.query(`SELECT 1 FROM oxsteed_mail_station_slots sl JOIN oxsteed_mail_station_placements pl ON pl.slot_id=sl.id AND pl.released_at IS NULL WHERE sl.station_id=$1 AND NOT(sl.code=ANY($2::text[])) LIMIT 1`,[stationId,p.slot_codes]);
      if(occupied.rows.length)fail('mail_station_occupied_slot');
      await c.query('UPDATE oxsteed_mail_station_slots SET active=FALSE WHERE station_id=$1 AND NOT(code=ANY($2::text[]))',[stationId,p.slot_codes]);
      await c.query(`INSERT INTO oxsteed_mail_station_slots(station_id,code,approved_proposal_id)
        SELECT $1,code,$3 FROM unnest($2::text[]) code ON CONFLICT(station_id,code) DO UPDATE SET active=TRUE,approved_proposal_id=EXCLUDED.approved_proposal_id`,[stationId,p.slot_codes,p.id]);
    }
    await c.query('UPDATE oxsteed_mail_station_proposals SET status=$2,decided_by=$3,decided_at=NOW() WHERE id=$1',[p.id,target,userId]);
    return {status:target};
  },'mail_station_decide');
}
function canonicalStation(s){
  const status=s.status==='exception'?s.exception_from_status:s.status;
  return status==='dropped_off'?s.origin_station_id:status==='at_dest_station'?s.dest_station_id:null;
}
function queueKind(s,stationId){
  if(canonicalStation(s)===stationId){
    if(s.status==='exception')return 'exception';
    if(s.status==='dropped_off')return s.pending_handoff==='dispatch'?'dispatch':'sorting';
    return 'pickup';
  }
  if(s.placement_id)return 'reconcile';
  if(s.status==='created'&&s.origin_station_id===stationId)return 'intake';
  if(s.status==='in_transit'&&s.dest_station_id===stationId)return s.pending_handoff==='dest_receipt'?'receipt':'incoming';
  return 'exception';
}
async function desk({stationId,userId,after=null}){
  if(after)uuid(after);
  const s=await operator(pool,stationId,userId);
  const [proposal,slots,shipments,history,capabilities]=await Promise.all([
    pool.query('SELECT id,revision,status,slot_codes,proposed_at,decided_at FROM oxsteed_mail_station_proposals WHERE station_id=$1 ORDER BY revision DESC LIMIT 1',[stationId]),
    pool.query(`SELECT sl.id,sl.code,sl.active,pl.id AS placement_id,pl.shipment_id,pl.placed_at,
      (SELECT state FROM oxsteed_mail_station_observations o WHERE o.placement_id=pl.id ORDER BY o.observed_at DESC,o.id DESC LIMIT 1) AS observed_state
      FROM oxsteed_mail_station_slots sl LEFT JOIN oxsteed_mail_station_placements pl ON pl.slot_id=sl.id AND pl.released_at IS NULL
      WHERE sl.station_id=$1 AND (sl.active OR pl.id IS NOT NULL) ORDER BY sl.code`,[stationId]),
    pool.query(`SELECT s.id,s.tracking_code,s.status,s.exception_from_status,s.pending_handoff,s.origin_station_id,s.dest_station_id,s.arrived_dest_at,s.weight_grams,s.contents_category,
      CASE WHEN s.arrived_dest_at IS NOT NULL AND jsonb_typeof(s.price_breakdown->'storageHoldDays')='number' THEN FLOOR(EXTRACT(EPOCH FROM (NOW()-s.arrived_dest_at))/86400)>(s.price_breakdown->>'storageHoldDays')::numeric ELSE NULL END AS storage_hold_expired,
      pl.id AS placement_id,pl.slot_id
      FROM logistics_shipments s LEFT JOIN oxsteed_mail_station_placements pl ON pl.shipment_id=s.id AND pl.station_id=$1 AND pl.released_at IS NULL
      WHERE s.mail_box_id IS NOT NULL AND s.hub_marketplace_order_id IS NULL AND (pl.id IS NOT NULL OR ((s.origin_station_id=$1 AND (s.status IN ('created','dropped_off') OR (s.status='exception' AND s.exception_from_status IN ('created','dropped_off')))) OR (s.dest_station_id=$1 AND (s.status IN ('in_transit','at_dest_station') OR (s.status='exception' AND s.exception_from_status IN ('in_transit','at_dest_station'))))))
      AND ($2::uuid IS NULL OR s.id>$2) ORDER BY s.id LIMIT 101`,[stationId,after]),
    pool.query(`SELECT pl.id,sl.code,s.tracking_code,pl.placed_at,pl.released_at,pl.release_reason,ev.event_type AS exit_event
      FROM oxsteed_mail_station_placements pl JOIN oxsteed_mail_station_slots sl ON sl.id=pl.slot_id JOIN logistics_shipments s ON s.id=pl.shipment_id LEFT JOIN logistics_custody_events ev ON ev.id=pl.exit_event_id
      WHERE pl.station_id=$1 AND pl.released_at IS NOT NULL ORDER BY pl.released_at DESC,pl.id DESC LIMIT 50`,[stationId]),
    getCapabilities(pool)
  ]);
  const queue=shipments.rows.slice(0,100).map(r=>({...r,queue:queueKind(r,stationId),canPlace:canonicalStation(r)===stationId}));
  return {station:viewStation(s),canPropose:s.verified&&capabilities.capabilities.some(x=>x.key==='stationOps'&&x.enabled),proposal:proposal.rows[0]||null,slots:slots.rows,capacity:slots.rows.filter(r=>r.active).length,occupied:slots.rows.filter(r=>r.placement_id).length,queue,nextCursor:shipments.rows.length>100?queue[99].id:null,releases:history.rows};
}
async function shipment(c,shipmentId,stationId){
  const {rows:[s]}=await c.query(`SELECT id,status,pending_handoff,exception_from_status,origin_station_id,dest_station_id FROM logistics_shipments
    WHERE id=$1 AND mail_box_id IS NOT NULL AND hub_marketplace_order_id IS NULL AND (origin_station_id=$2 OR dest_station_id=$2) FOR UPDATE`,[uuid(shipmentId),stationId]);
  if(!s)fail('mail_station_shipment_not_found',404);return s;
}
async function place({stationId,userId,shipmentId,slotId,currentPlacementId=null}){
  uuid(slotId);if(currentPlacementId)uuid(currentPlacementId);
  return withTransaction(pool,async c=>{
    await operator(c,stationId,userId,{lock:true});
    const s=await shipment(c,shipmentId,stationId);
    if(canonicalStation(s)!==stationId)fail('mail_station_not_in_custody');
    const {rows:[slot]}=await c.query('SELECT id FROM oxsteed_mail_station_slots WHERE station_id=$1 AND id=$2 AND active FOR UPDATE',[stationId,slotId]);
    if(!slot)fail('mail_station_slot_not_found',404);
    const {rows:[prior]}=await c.query('SELECT id,slot_id,station_id FROM oxsteed_mail_station_placements WHERE shipment_id=$1 AND released_at IS NULL FOR UPDATE',[shipmentId]);
    if(prior?.station_id!==stationId&&prior)fail('mail_station_prior_placement');
    if(prior?.slot_id===slotId)return {placementId:prior.id,replayed:true};
    if((prior?.id||null)!==currentPlacementId)fail('mail_station_revision_conflict');
    const {rows:[occupied]}=await c.query('SELECT id FROM oxsteed_mail_station_placements WHERE slot_id=$1 AND released_at IS NULL',[slotId]);
    if(occupied)fail('mail_station_occupied_slot');
    const {rows:[ev]}=await c.query(`SELECT id FROM logistics_custody_events WHERE shipment_id=$1 AND station_id=$2 AND event_type=$3 ORDER BY created_at DESC,id DESC LIMIT 1`,[shipmentId,stationId,(s.status==='exception'?s.exception_from_status:s.status)==='dropped_off'?'intake':'arrived_dest']);
    if(!ev)fail('mail_station_custody_evidence_missing');
    if(prior)await c.query("UPDATE oxsteed_mail_station_placements SET released_at=NOW(),released_by=$2,release_reason='relocated' WHERE id=$1",[prior.id,userId]);
    const {rows:[pl]}=await c.query('INSERT INTO oxsteed_mail_station_placements(station_id,slot_id,shipment_id,placed_by,intake_event_id) VALUES($1,$2,$3,$4,$5) RETURNING id',[stationId,slotId,shipmentId,userId,ev.id]);
    return {placementId:pl.id};
  },'mail_station_place');
}
async function observe({stationId,userId,placementId,state}){
  uuid(placementId);if(!['present','missing'].includes(state))fail('mail_station_observation_invalid',400);
  return withTransaction(pool,async c=>{
    await operator(c,stationId,userId,{lock:true});
    const {rows:[pl]}=await c.query('SELECT id FROM oxsteed_mail_station_placements WHERE station_id=$1 AND id=$2 AND released_at IS NULL FOR UPDATE',[stationId,placementId]);
    if(!pl)fail('mail_station_placement_not_found',404);
    const {rows:[o]}=await c.query('INSERT INTO oxsteed_mail_station_observations(placement_id,observed_by,state) VALUES($1,$2,$3) RETURNING id',[placementId,userId,state]);
    return {observationId:o.id};
  },'mail_station_observe');
}
async function release({stationId,userId,placementId,physicalRemovalConfirmed}){
  uuid(placementId);if(physicalRemovalConfirmed!==true)fail('mail_station_removal_confirmation_required',400);
  return withTransaction(pool,async c=>{
    await operator(c,stationId,userId,{lock:true});
    const {rows:[pl]}=await c.query('SELECT * FROM oxsteed_mail_station_placements WHERE station_id=$1 AND id=$2 FOR UPDATE',[stationId,placementId]);
    if(!pl)fail('mail_station_placement_not_found',404);
    if(pl.released_at){if(pl.release_reason==='canonical_exit')return {released:true,replayed:true};fail('mail_station_revision_conflict');}
    const s=await shipment(c,pl.shipment_id,stationId);
    if(canonicalStation(s)===stationId)fail('mail_station_still_in_custody');
    // Canonical departure event must exist. Slot reconciliation never creates a scan, changes custody or pays anything.
    const state=s.status==='exception'?s.exception_from_status:s.status;
    const terminal=['delivered','returned','cancelled','lost'].includes(state);
    const types=terminal?['delivered','returned','cancelled','claim_paid','lost']:stationId===s.origin_station_id?['dispatched']:['out_for_delivery'];
    const {rows:[ev]}=await c.query(`SELECT id FROM logistics_custody_events WHERE shipment_id=$1 AND event_type=ANY($2::text[]) AND ($3 OR station_id=$4) ORDER BY created_at DESC,id DESC LIMIT 1`,[s.id,types,terminal,stationId]);
    if(!ev)fail('mail_station_custody_evidence_missing');
    await c.query("UPDATE oxsteed_mail_station_placements SET released_at=NOW(),released_by=$2,release_reason='canonical_exit',exit_event_id=$3 WHERE id=$1",[pl.id,userId,ev.id]);
    return {released:true};
  },'mail_station_release');
}
module.exports={listStations,propose,listProposals,decide,desk,place,observe,release,canonicalStation,queueKind};
