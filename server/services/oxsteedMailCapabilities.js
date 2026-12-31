'use strict';
const pool = require('../db');
const { withTransaction } = require('../utils/transaction');
const { AppError } = require('../middleware/errorHandler');

// Readiness references are opaque internal approval record identifiers,
// never legal documents, credentials, contact details or free text.
const KEYS=Object.freeze(['letters','express','home','community','stationOps','assisted','business','international','digital']);
const REQUIREMENTS=Object.freeze({
  letters:['postal_scope','sealed_custody','tariff','trained_staff'],
  express:['route_coverage','tariff','trained_staff'],
  home:['route_coverage','driver_safety','tariff','recipient_consent'],
  community:['route_coverage','driver_safety','tariff','recipient_consent'],
  stationOps:['physical_capacity','secure_storage','trained_staff','reconciliation'],
  assisted:['identity_process','trained_staff','recipient_consent','security_review'],
  business:['tenant_authority','tariff','payment_review'],
  international:['carrier_agreement','customs_agreement','insurance','tariff','route_coverage'],
  digital:['privacy_review','recipient_consent','secure_storage','trained_staff','retention_policy'],
});
const fail=(message,code,status=409)=>{throw new AppError(message,status,code);};
function assertKey(key){if(!KEYS.includes(key))fail('Unknown Mail capability','mail_capability_invalid',400);}
async function globalEnabled(client,{lock=false}={}){
  const {rows}=await client.query("SELECT key,value FROM logistics_parcel_config WHERE key IN ('enabled','station_parcels_enabled','mail_boxes_enabled','storage_free_days','storage_hold_days')"+(lock?' FOR SHARE':''));
  const c=Object.fromEntries(rows.map(r=>[r.key,r.value]));
  return c.enabled===true&&c.station_parcels_enabled===true&&c.mail_boxes_enabled===true&&Number.isSafeInteger(c.storage_free_days)&&c.storage_free_days>=7&&c.storage_free_days<=90&&Number.isSafeInteger(c.storage_hold_days)&&c.storage_hold_days>=c.storage_free_days&&c.storage_hold_days<=365;
}
function view(r,master,admin=false){
  if(!r)return null;
  return {key:r.capability_key,enabled:master&&r.enabled===true&&r.approved_at!=null&&r.readiness_ref!=null,revision:r.revision,approvedAt:r.approved_at,
    ...(admin?{configured:r.enabled,readinessRef:r.readiness_ref,requirements:REQUIREMENTS[r.capability_key]}:{})};
}
// Initiation-only gate. Completed or previously accepted obligations are
// handled by the canonical custody, claims and payment workflow even if paused.
async function requireCapability(client,key){
  assertKey(key);
  // Consistent row order for transactions that also read the parcel gates.
  const master=await globalEnabled(client,{lock:true});
  const {rows}=await client.query('SELECT capability_key,enabled,revision,approved_at,readiness_ref FROM oxsteed_mail_capabilities WHERE capability_key=$1 FOR SHARE',[key]);
  const result=view(rows[0],master);
  if(!result?.enabled)fail('This Mail service is not activated','mail_capability_unavailable',409);
  return result;
}
async function getCapabilities(client=pool,{admin=false}={}){
  const master=await globalEnabled(client);
  const {rows}=await client.query('SELECT capability_key,enabled,revision,approved_at,readiness_ref FROM oxsteed_mail_capabilities ORDER BY capability_key');
  const byKey=new Map(rows.map(r=>[r.capability_key,r]));
  return {mailEnabled:master,capabilities:KEYS.map(key=>view(byKey.get(key),master,admin)||{key,enabled:false,revision:0,approvedAt:null,...(admin?{configured:false,readinessRef:null,requirements:REQUIREMENTS[key]}:{})})};
}
async function setCapability({key,enabled,revision,readinessRef,confirmedRequirements,actorUserId}){
  assertKey(key);
  if(typeof enabled!=='boolean'||!Number.isSafeInteger(revision)||revision<1||typeof readinessRef!=='string'||!/^[A-Z0-9][A-Z0-9._:-]{2,96}$/.test(readinessRef))
    fail('A current revision and an internal readiness reference are required','mail_capability_input_invalid',400);
  if(enabled&&(!Array.isArray(confirmedRequirements)||new Set(confirmedRequirements).size!==REQUIREMENTS[key].length||!REQUIREMENTS[key].every(x=>confirmedRequirements.includes(x))))
    fail('Confirm all required readiness checks before activation','mail_capability_readiness_required',409);
  await withTransaction(pool,async client=>{
    // Route grants are necessary; the authoritative actor must also still
    // be active here. Do not let a stale administrative session activate.
    const actor=await client.query(`SELECT id,role FROM users u WHERE u.id=$1 AND u.deleted_at IS NULL AND u.is_active IS TRUE AND COALESCE(u.is_banned,FALSE) IS FALSE AND u.role IN ('admin','super_admin') FOR SHARE OF u`,[actorUserId]);
    if(!actor.rows[0])fail('Operations administrator required','mail_capability_forbidden',403);
    if(actor.rows[0].role!=='super_admin'){
      const {lookupGrants}=require('../middleware/adminAuth');
      const grants=await lookupGrants(actorUserId,'manage_operations',client);
      if(!grants.some(g=>g.region_id==null))fail('Operations administrator required','mail_capability_forbidden',403);
    }
    const {rows}=await client.query('SELECT revision,enabled FROM oxsteed_mail_capabilities WHERE capability_key=$1 FOR UPDATE',[key]);
    if(!rows[0]||rows[0].revision!==revision)fail('Readiness changed; reload before continuing','mail_capability_conflict',409);
    const changed=await client.query(`UPDATE oxsteed_mail_capabilities SET enabled=$2,revision=revision+1,approved_by=CASE WHEN $2 THEN $3::uuid ELSE approved_by END,approved_at=CASE WHEN $2 THEN NOW() ELSE approved_at END,readiness_ref=CASE WHEN $2 THEN $4 ELSE readiness_ref END,updated_at=NOW() WHERE capability_key=$1 RETURNING revision`,[key,enabled,actorUserId,readinessRef]);
    await client.query('INSERT INTO oxsteed_mail_capability_events(capability_key,revision,enabled,actor_user_id,readiness_ref) VALUES($1,$2,$3,$4,$5)',[key,changed.rows[0].revision,enabled,actorUserId,readinessRef]);
  },'mail_capability_change');
  return getCapabilities(pool,{admin:true});
}
module.exports={KEYS,REQUIREMENTS,globalEnabled,getCapabilities,requireCapability,setCapability};
