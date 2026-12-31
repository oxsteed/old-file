'use strict';
const crypto = require('node:crypto');
const pool = require('../db');
const { withTransaction } = require('../utils/transaction');
const { AppError } = require('../middleware/errorHandler');
const mail = require('./oxsteedMailService');
const logistics = require('./oxsteedLogisticsService');
const { requireCapability, getCapabilities } = require('./oxsteedMailCapabilities');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (message,code,status=409) => { throw new AppError(message,status,code); };
const invalid = () => fail('Assistance session is unavailable','mail_assisted_unavailable',404);
const hash = token => crypto.createHash('sha256').update(token,'ascii').digest();
const safeId = id => { if (!UUID.test(String(id||''))) invalid(); return id; };
const ACTIVE_STATION = "s.status='active' AND s.country_code='HT' AND s.training_completed_at IS NOT NULL AND s.identity_verified_at IS NOT NULL AND s.latitude IS NOT NULL AND s.longitude IS NOT NULL";
const ACTIVE_ACCOUNT = "u.deleted_at IS NULL AND u.is_active IS TRUE AND COALESCE(u.is_banned,FALSE) IS FALSE";
async function scope(client, stationId, ownerId) {
  const station=await mail.getStation(client, safeId(stationId), { lock:true });
  const {rows} = await client.query(
    'SELECT owner_user_id FROM credit_stations WHERE id=$1 FOR SHARE',[stationId]);
  if (rows[0]?.owner_user_id!==ownerId) invalid();
  return station;
}
async function identity(client,userId) {
  // Verify Tier 2+ is server-established document + uniqueness evidence,
  // not a legacy identity_verified boolean or an operator assertion.
  const {rows}=await client.query(`SELECT i.id FROM verify_identities i
    JOIN users u ON u.id=i.user_id
    WHERE i.user_id=$1 AND i.status='active' AND i.entity_type='person'
      AND i.tier>=2 AND ${ACTIVE_ACCOUNT}
      AND lower(u.didit_status)='verified' AND u.didit_session_id IS NOT NULL
      AND u.didit_verified_at > now()-interval '2 years' AND u.didit_verified_at<=now()
      AND EXISTS (SELECT 1 FROM verify_consent_receipts c
        WHERE c.identity_id=i.id AND c.purpose='document_check' AND c.revoked_at IS NULL)
      AND EXISTS (SELECT 1 FROM verify_embeddings e WHERE e.identity_id=i.id
        AND e.tenant_id IS NULL AND e.purpose='face_dedup' AND e.deleted_at IS NULL)
    FOR SHARE OF i,u`,[userId]);
  if(!rows[0]) fail('Complete your own current identity verification first','mail_assisted_verification_required',403);
}
async function parcel(client,shipmentId,stationId,operatorId,recipientId=null) {
  const {rows}=await client.query(`SELECT id,recipient_user_id FROM logistics_shipments
    WHERE id=$1 AND dest_station_id=$2 AND mail_box_id IS NOT NULL
      AND service_type='station_station' AND status='at_dest_station' AND mail_delivery_route_id IS NULL
      AND recipient_user_id IS NOT NULL AND recipient_user_id<>$3 AND sender_user_id<>$3
      AND ($4::uuid IS NULL OR recipient_user_id=$4::uuid)
    FOR SHARE`,[safeId(shipmentId),stationId,operatorId,recipientId]);
  if(!rows[0]) invalid();
  return rows[0];
}
function view(row, actor) {
  const role=row.operator_user_id===actor?'operator':'recipient';
  return {
    id:row.id, stationId:row.station_id, purpose:row.purpose, role,
    expiresAt:row.expires_at, claimedAt:row.claimed_at, completedAt:row.completed_at,
    status:row.revoked_at?'revoked':row.completed_at?'completed':row.expired?'expired':row.claimed_at?'claimed':'pending',
    // Shipment id is already in canonical account/station workspace for
    // both these roles. No recipient identity/contact/Verify material.
    shipmentId:row.shipment_id,
  };
}
async function mine(userId) {
  return withTransaction(pool,async client=>{
    const capabilities=await getCapabilities(client);
    const enabled=capabilities.capabilities.some(c=>c.key==='assisted'&&c.enabled);
    const [stations,sessions]=await Promise.all([
      client.query(`SELECT s.id,s.name FROM credit_stations s JOIN users u ON u.id=s.owner_user_id
        WHERE s.owner_user_id=$1 AND ${ACTIVE_STATION} AND ${ACTIVE_ACCOUNT} ORDER BY s.name,s.id LIMIT 100`,[userId]),
      client.query(`SELECT id,station_id,operator_user_id,recipient_user_id,shipment_id,purpose,expires_at,
        claimed_at,completed_at,revoked_at,(expires_at<=now()) AS expired
        FROM oxsteed_mail_assisted_sessions
        WHERE operator_user_id=$1 OR recipient_user_id=$1 ORDER BY created_at DESC LIMIT 50`,[userId])
    ]);
    return {enabled,stations:enabled?stations.rows:[],sessions:sessions.rows.map(r=>view(r,userId))};
  },'mail_assisted_mine');
}
async function start({userId,stationId,purpose,trackingCode}) {
  const tracking=typeof trackingCode==='string'?trackingCode.trim().toUpperCase():'';
  if(!['enrollment','pickup'].includes(purpose) ||
    (purpose==='pickup'?!/^[A-Z0-9-]{4,24}$/.test(tracking):trackingCode!=null)) fail('Choose an assistance purpose','mail_assisted_invalid',400);
  return withTransaction(pool,async client=>{
    await requireCapability(client,'assisted');
    await scope(client,stationId,userId);
    let shipmentId=null;
    if(purpose==='pickup') {
      const result=await client.query('SELECT id FROM logistics_shipments WHERE tracking_code=$1 AND dest_station_id=$2',[tracking,stationId]);
      if(!result.rows[0]) invalid();
      shipmentId=result.rows[0].id;
      await parcel(client,shipmentId,stationId,userId);
    }
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`mail-assisted:${userId}`]);
    const active=await client.query(`SELECT count(*)::int AS n FROM oxsteed_mail_assisted_sessions
      WHERE operator_user_id=$1 AND expires_at>now() AND revoked_at IS NULL AND completed_at IS NULL`,[userId]);
    if(active.rows[0].n>=10) fail('Close an existing assistance session first','mail_assisted_limit',429);
    const token=crypto.randomBytes(16).toString('hex').toUpperCase();
    const {rows}=await client.query(`INSERT INTO oxsteed_mail_assisted_sessions
      (station_id,operator_user_id,purpose,shipment_id,claim_hash)
      VALUES ($1,$2,$3,$4,$5) RETURNING id,station_id,operator_user_id,recipient_user_id,shipment_id,purpose,expires_at,claimed_at,completed_at,revoked_at`,
      [stationId,userId,purpose,shipmentId||null,hash(token)]);
    return {session:view(rows[0],userId),claimCode:token.match(/.{8}/g).join('-')};
  },'mail_assisted_start');
}
async function load(client,id,userId) {
  const {rows}=await client.query(`SELECT id,station_id,operator_user_id,recipient_user_id,shipment_id,purpose,
      expires_at,claimed_at,completed_at,revoked_at,(expires_at<=now()) AS expired
      FROM oxsteed_mail_assisted_sessions WHERE id=$1 AND (operator_user_id=$2 OR recipient_user_id=$2) FOR UPDATE`,[safeId(id),userId]);
  if(!rows[0]) invalid();
  return rows[0];
}
function open(row) {
  if(row.expired||row.revoked_at||row.completed_at) invalid();
}
async function invitation(client,userId,claimCode) {
    const token=typeof claimCode==='string'?claimCode.trim().replace(/-/g,'').toUpperCase():'';
    if(!/^[0-9A-F]{32}$/.test(token)) invalid();
    const {rows}=await client.query(`SELECT id,station_id,operator_user_id,recipient_user_id,shipment_id,purpose,
      expires_at,claimed_at,completed_at,revoked_at,(expires_at<=now()) AS expired
      FROM oxsteed_mail_assisted_sessions WHERE claim_hash=$1 FOR UPDATE`,[hash(token)]);
    const row=rows[0];
    if(!row||row.operator_user_id===userId||row.claimed_at) invalid();
    open(row);
    const station=await scope(client,row.station_id,row.operator_user_id);
    if(row.purpose==='pickup') await parcel(client,row.shipment_id,row.station_id,row.operator_user_id,userId);
    await identity(client,userId);
    return {row,station};
}
async function review({userId,claimCode}) {
  return withTransaction(pool,async client=>{
    await requireCapability(client,'assisted');
    const {row,station}=await invitation(client,userId,claimCode);
    return {review:{id:row.id,stationName:station.name,purpose:row.purpose,expiresAt:row.expires_at}};
  },'mail_assisted_review');
}
async function claim({userId,claimCode,reviewId,consent}) {
  if(consent!==true) fail('Accept the assistance consent yourself','mail_assisted_consent_required',400);
  return withTransaction(pool,async client=>{
    await requireCapability(client,'assisted');
    const {row}=await invitation(client,userId,claimCode);
    if(row.id!==reviewId) fail('Review this exact Station invitation before consenting','mail_assisted_review_required',400);
    const updated=await client.query(`UPDATE oxsteed_mail_assisted_sessions SET recipient_user_id=$2,
      claim_hash=NULL,claimed_at=now(),accepted_policy=1 WHERE id=$1 AND expires_at>now()
      RETURNING id,station_id,operator_user_id,recipient_user_id,shipment_id,purpose,expires_at,claimed_at,completed_at,revoked_at`,[row.id,userId]);
    if(!updated.rows[0]) invalid();
    return {session:view(updated.rows[0],userId)};
  },'mail_assisted_claim');
}
async function completeEnrollment({userId,id}) {
  return withTransaction(pool,async client=>{
    await requireCapability(client,'assisted');
    const row=await load(client,id,userId);
    if(row.recipient_user_id!==userId||row.purpose!=='enrollment') invalid();
    if(row.completed_at&&!row.revoked_at) return {session:view(row,userId)};
    open(row);
    await scope(client,row.station_id,row.operator_user_id);
    await identity(client,userId);
    const {rows}=await client.query('SELECT id FROM oxsteed_mail_boxes WHERE user_id=$1 AND station_id=$2 FOR SHARE',[userId,row.station_id]);
    if(!rows[0]) fail('Create or switch your own Mail Box at this Station first','mail_assisted_box_required');
    const out=await client.query(`UPDATE oxsteed_mail_assisted_sessions SET completed_at=now() WHERE id=$1 AND expires_at>now()
      RETURNING id,station_id,operator_user_id,recipient_user_id,shipment_id,purpose,expires_at,claimed_at,completed_at,revoked_at`,[row.id]);
    if(!out.rows[0]) invalid();
    return {session:view(out.rows[0],userId)};
  },'mail_assisted_enrollment_complete');
}
async function revoke({userId,id}) {
  // Revocation available even when capability paused. It deletes the
  // claim secret, grants no access and cannot undo a parcel delivery.
  return withTransaction(pool,async client=>{
    const row=await load(client,id,userId);
    if(row.revoked_at) return {session:view(row,userId)};
    const {rows}=await client.query(`UPDATE oxsteed_mail_assisted_sessions
      SET claim_hash=NULL,revoked_at=now(),revoked_by=$2 WHERE id=$1
      RETURNING id,station_id,operator_user_id,recipient_user_id,shipment_id,purpose,expires_at,claimed_at,completed_at,revoked_at`,[row.id,userId]);
    return {session:view(rows[0],userId)};
  },'mail_assisted_revoke');
}
async function pickupCode({userId,id}) {
  // No alternate parcel credential and no station-issued PIN. The
  // recipient's own authenticated account is passed unchanged to the
  // canonical recipient-only method. No session ever authorizes release.
  const shipmentId=await withTransaction(pool,async client=>{
    await requireCapability(client,'assisted');
    const row=await load(client,id,userId);
    open(row);
    if(row.recipient_user_id!==userId||row.purpose!=='pickup') invalid();
    await scope(client,row.station_id,row.operator_user_id);
    await parcel(client,row.shipment_id,row.station_id,row.operator_user_id,userId);
    await identity(client,userId);
    return row.shipment_id;
  },'mail_assisted_pickup_check');
  return logistics.issuePickupCode({shipmentId,userId});
}
module.exports={mine,start,review,claim,completeEnrollment,revoke,pickupCode};
