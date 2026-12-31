'use strict';
const crypto=require('node:crypto');
const {requireThat,uuid,enabled}=require('./rules');
const editions=require('./editions');
const {hasCreditWalletCapability}=require('../creditWalletCapability');
const {resolveAccess}=require('../access/featureRegistry');
const APPROVED="s.status='active' AND s.training_completed_at IS NOT NULL AND s.identity_verified_at IS NOT NULL";
const ACTIVE="u.is_active IS TRUE AND u.deleted_at IS NULL AND NOT coalesce(u.is_banned,false) AND NOT coalesce(u.is_restricted,false) AND NOT (coalesce(u.is_suspended,false) AND (u.suspended_until IS NULL OR u.suspended_until>now()))";
const ensure=()=>requireThat(enabled(),'disabled',404);
const hash=value=>crypto.createHash('sha256').update(value,'ascii').digest();
const nonce=value=>{
  const token=typeof value==='string'?value.trim().replace(/-/g,'').toUpperCase():'';
  requireThat(/^[A-F0-9]{32}$/.test(token),'assisted_unavailable',404);return hash(token);
};
const columns=`id,station_id,operator_user_id,holder_user_id,purpose,invited_at,invitation_expires_at,
  claimed_at,session_expires_at,retired_edition_id,retired_at,completed_edition_id,completed_at,revoked_at`;
const selection=columns+",coalesce(session_expires_at,invitation_expires_at)<=clock_timestamp() AS expired";
async function station(db,id,operator) {
  const {rows:[row]}=await db.query(`SELECT s.id,s.name FROM credit_stations s JOIN users u ON u.id=s.owner_user_id
    WHERE s.id=$1 AND s.owner_user_id=$2 AND ${APPROVED} AND ${ACTIVE} FOR SHARE OF s,u`,[uuid(id),operator]);
  requireThat(row,'assisted_station',403);return row;
}
async function holder(db,actor) {
  // Match the underlying printed wallet identity floor. The Station
  // cannot assert a tier, grant a credential or create a wallet.
  const {rows:[row]}=await db.query(`SELECT u.role,i.id AS identity_id FROM verify_identities i JOIN users u ON u.id=i.user_id
    WHERE u.id=$1 AND ${ACTIVE} AND i.status='active' AND i.entity_type='person' AND i.tier>=1
      AND NOT EXISTS(SELECT 1 FROM user_restrictions r WHERE r.user_id=u.id AND r.restriction_type IN ('checkout','all')
        AND r.is_active AND (r.expires_at IS NULL OR r.expires_at>now()))
    FOR SHARE OF i,u`,[actor]);
  requireThat(row&&hasCreditWalletCapability(row.role),'assisted_identity',403);
  requireThat((await resolveAccess('creditWallet',{id:actor})).allowed,'eligibility',403);
  return row;
}
function view(row,actor) {
  const isHolder=row.holder_user_id===actor;
  // Operator gets consent/progress only; no account/edition/wallet
  // identifiers, balance, photo, PIN, printed token or private data.
  return {id:row.id,stationId:row.station_id,stationName:row.station_name||null,purpose:row.purpose,role:isHolder?'holder':'operator',
    expiresAt:row.session_expires_at||row.invitation_expires_at,claimedAt:row.claimed_at,
    state:row.revoked_at?'revoked':row.completed_at?'completed':row.expired?'expired':row.retired_at?'retired':row.claimed_at?'claimed':'pending',
    ...(isHolder?{retiredEditionId:row.retired_edition_id||null,completedEditionId:row.completed_edition_id||null}:{}),
  };
}
function open(row) {requireThat(row&&!row.expired&&!row.revoked_at&&!row.completed_at,'assisted_unavailable',404);}
async function load(db,id,actor) {
  const {rows:[row]}=await db.query(`SELECT ${selection} FROM credit_print_assisted_sessions
    WHERE id=$1 AND (operator_user_id=$2 OR holder_user_id=$2) FOR UPDATE`,[uuid(id),actor]);
  requireThat(row,'assisted_unavailable',404);return row;
}
async function list(db,actor) {
  const active=enabled();
  const [{rows:stations},{rows:sessions},{rows:ownEditions}]=await Promise.all([
    db.query(`SELECT s.id,s.name FROM credit_stations s JOIN users u ON u.id=s.owner_user_id
      WHERE s.owner_user_id=$1 AND ${APPROVED} AND ${ACTIVE} ORDER BY s.name,s.id LIMIT 100`,[actor]),
    db.query(`SELECT ${selection},(SELECT s.name FROM credit_stations s WHERE s.id=a.station_id) AS station_name FROM credit_print_assisted_sessions a
      WHERE operator_user_id=$1 OR holder_user_id=$1 ORDER BY invited_at DESC LIMIT 50`,[actor]),
    db.query(`SELECT e.id,e.station_id,e.state,c.credential_last4 AS last4,e.version
      FROM credit_print_editions e JOIN oxsteed_credit_cards c ON c.id=e.card_id
      WHERE c.customer_id=$1 AND e.state<>'retired' ORDER BY e.consent_at DESC LIMIT 200`,[actor])
  ]);
  return {enabled:active,stations:active?stations:[],sessions:sessions.map(r=>view(r,actor)),
    editions:active?ownEditions:[]};
}
async function start(db,operator,body) {
  ensure();requireThat(['enrollment','lost_card'].includes(body.purpose),'assisted_purpose',400);
  await station(db,body.stationId,operator);
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`credit-print-assist:${operator}`]);
  const {rows:[count]}=await db.query(`SELECT count(*)::int AS n FROM credit_print_assisted_sessions
    WHERE operator_user_id=$1 AND revoked_at IS NULL AND completed_at IS NULL
      AND coalesce(session_expires_at,invitation_expires_at)>clock_timestamp()`,[operator]);
  requireThat(count.n<10,'assisted_limit',429);
  const token=crypto.randomBytes(16).toString('hex').toUpperCase();
  const {rows:[row]}=await db.query(`INSERT INTO credit_print_assisted_sessions
    (station_id,operator_user_id,purpose,invitation_hash) VALUES($1,$2,$3,$4) RETURNING ${columns}`,
    [body.stationId,operator,body.purpose,hash(token)]);
  return {session:view(row,operator),code:token.match(/.{8}/g).join('-')};
}
async function invitation(db,actor,code) {
  const {rows:[row]}=await db.query(`SELECT ${selection} FROM credit_print_assisted_sessions
    WHERE invitation_hash=$1 FOR UPDATE`,[nonce(code)]);
  open(row);requireThat(!row.claimed_at&&row.operator_user_id!==actor,'assisted_unavailable',404);
  const place=await station(db,row.station_id,row.operator_user_id);
  await holder(db,actor);
  return {row,place};
}
async function review(db,actor,body) {
  ensure();const {row,place}=await invitation(db,actor,body.code);
  return {review:{id:row.id,station:place.name,purpose:row.purpose,expiresAt:row.invitation_expires_at}};
}
async function claim(db,actor,body) {
  ensure();requireThat(body.consent===true,'assisted_consent',400);
  const {row}=await invitation(db,actor,body.code);
  requireThat(row.id===body.reviewId,'assisted_review',400);
  const {rows:[claimed]}=await db.query(`UPDATE credit_print_assisted_sessions SET invitation_hash=NULL,
    holder_user_id=$2,claimed_at=clock_timestamp(),session_expires_at=clock_timestamp()+interval '2 hours',consent_version=1
    WHERE id=$1 AND invitation_expires_at>clock_timestamp() RETURNING ${columns}`,[row.id,actor]);
  requireThat(claimed,'assisted_unavailable',404);
  return {session:view(claimed,actor)};
}
async function retireLost(db,actor,body) {
  ensure();requireThat(body.confirmLost===true,'assisted_consent',400);
  const row=await load(db,body.id,actor);
  requireThat(row.holder_user_id===actor&&row.purpose==='lost_card','holder',403);
  open(row);
  await station(db,row.station_id,row.operator_user_id);
  await holder(db,actor);
  if(row.retired_edition_id){
    requireThat(row.retired_edition_id===body.editionId,'assisted_changed');
    return {session:view(row,actor)};
  }
  // Explicit holder step-up on the route, then the existing retirement
  // function with the exact authenticated holder. Never duplicate its
  // retirement/revocation logic, operate a wallet or accept a PIN.
  const {rows:[owned]}=await db.query(`SELECT e.id FROM credit_print_editions e
    JOIN oxsteed_credit_cards c ON c.id=e.card_id WHERE e.id=$1 AND c.customer_id=$2`,[uuid(body.editionId),actor]);
  requireThat(owned,'holder',403);
  const out=await editions.manage(db,actor,{action:'retire',id:owned.id});
  requireThat(out.state==='retired','card');
  const {rows:[next]}=await db.query(`UPDATE credit_print_assisted_sessions SET retired_edition_id=$2,retired_at=clock_timestamp()
    WHERE id=$1 RETURNING ${columns}`,[row.id,owned.id]);
  return {session:view(next,actor)};
}
async function complete(db,actor,body) {
  ensure();const row=await load(db,body.id,actor);
  requireThat(row.holder_user_id===actor,'holder',403);
  if(row.completed_at&&!row.revoked_at){
    requireThat(row.completed_edition_id===body.editionId,'assisted_changed');
    return {session:view(row,actor)};
  }
  open(row);await station(db,row.station_id,row.operator_user_id);await holder(db,actor);
  if(row.purpose==='lost_card')requireThat(row.retired_edition_id,'assisted_retire_first');
  // Evidence of the exact canonical flow, including independent in-person
  // review and actual holder activation, not an operator checkbox.
  const {rows:[edition]}=await db.query(`SELECT e.id FROM credit_print_editions e JOIN oxsteed_credit_cards c ON c.id=e.card_id
    JOIN verify_identities i ON i.id=e.identity_id AND i.user_id=c.customer_id
    WHERE e.id=$1 AND c.customer_id=$2 AND e.station_id=$3 AND e.consent_at>=$4::timestamptz
      AND e.state='active' AND e.expires_at>clock_timestamp() AND e.reviewed_by=$5 AND e.station_print
      AND e.activated_at IS NOT NULL AND e.printed_at IS NOT NULL
      AND ($6::uuid IS NULL OR EXISTS(SELECT 1 FROM credit_print_editions old
          WHERE old.id=$6::uuid AND old.state='retired' AND old.card_id=e.card_id AND e.version>old.version))
    FOR SHARE OF e,c,i`,[uuid(body.editionId),actor,row.station_id,row.claimed_at,row.operator_user_id,row.retired_edition_id]);
  requireThat(edition,'assisted_activation_required');
  const {rows:[next]}=await db.query(`UPDATE credit_print_assisted_sessions SET completed_edition_id=$2,completed_at=clock_timestamp()
    WHERE id=$1 AND session_expires_at>clock_timestamp() RETURNING ${columns}`,[row.id,edition.id]);
  requireThat(next,'assisted_unavailable',404);return {session:view(next,actor)};
}
async function revoke(db,actor,body) {
  const row=await load(db,body.id,actor);if(row.revoked_at)return {session:view(row,actor)};
  // Consent may be withdrawn, but canonical retirement remains permanent.
  const {rows:[next]}=await db.query(`UPDATE credit_print_assisted_sessions SET invitation_hash=NULL,revoked_at=clock_timestamp(),revoked_by=$2
    WHERE id=$1 RETURNING ${columns}`,[row.id,actor]);
  return {session:view(next,actor)};
}
module.exports={list,start,review,claim,retireLost,complete,revoke};
