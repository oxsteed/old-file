'use strict';

const crypto=require('node:crypto');
const AppError=require('../utils/appError');
const ring=require('../utils/encryptionKeyring');
const {maskPhoneNumbers}=require('../utils/messageSanitizer');
const {maskContactDetails}=require('./contactMaskingService');
const TABLE='delivery_assignment_messages';
const retention=require('./deliveryAssignmentRetentionService');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const bigint=v=>/^[1-9]\d{0,18}$/.test(String(v))&&BigInt(v)<=9223372036854775807n;
const same=(a,b)=>a!=null&&b!=null&&String(a)===String(b);
const ACTIVE=new Set(['assigned','picked_up','in_transit','failed']);
const fail=(message,code,status=409)=>new AppError(message,status,code);
const unavailable=()=>fail('Delivery messages are unavailable','delivery_chat_unavailable',503);

function enabled(env=process.env){return env.DELIVERY_ASSIGNMENT_CHAT_ENABLED==='true';}
function requireKey(env){
  const status=ring.keyringStatus(env);
  if(!status.configured||status.mode!=='explicit-wrapped'||status.kekSource!=='OXSTEED_KEK'||!status.activeKeyIds?.messaging||status.activeKeyIds.messaging.includes('bootstrap'))throw unavailable();
  return status.activeKeyIds.messaging;
}
function rowContext(row) {
  const binding=[row.id,row.delivery_job_id,row.reservation_id,row.customer_user_id,row.driver_user_id,row.sender_user_id,row.client_message_id].join(':');
  return {purpose:'messaging',table:TABLE,column:'body_encrypted',rowId:binding};
}
function bodyText(raw){
  if(typeof raw!=='string'||!raw.trim()||[...raw.trim()].length>4000||Buffer.byteLength(raw.trim(),'utf8')>16000)throw fail('Enter a valid message','delivery_chat_invalid',400);
  // The delivery relay, not a chat message, owns telephone contact. Plain
  // React text rendering is escaped; no linkification or rich HTML.
  return maskContactDetails(maskPhoneNumbers(raw.trim()));
}
function seal(row,content,env) {
  try{const active=requireKey(env);const encrypted=ring.encryptValue(content,rowContext(row),env);
    const type=ring.classifyCiphertext(encrypted);if(type.format!=='v2'||!type.wellFormed||type.keyId!==active)throw Error();return encrypted;
  }catch{throw unavailable();}
}
function present(row,actorId,env){
  try{
    if(row.erased_at!=null&&row.body_encrypted==null)return {id:row.id,clientMessageId:row.client_message_id,mine:same(row.sender_user_id,actorId),createdAt:row.created_at,erased:true};
    requireKey(env);const type=ring.classifyCiphertext(row.body_encrypted);
    if(type.format!=='v2'||!type.wellFormed||row.binding_context!==rowContext(row).rowId)throw Error();
    const content=ring.decryptValue(row.body_encrypted,rowContext(row),env);
    if(typeof content!=='string'||Buffer.byteLength(content,'utf8')>16000)throw Error();
    return {id:row.id,clientMessageId:row.client_message_id,mine:same(row.sender_user_id,actorId),createdAt:row.created_at,content};
  }catch{throw unavailable();}
}
async function scope(client,jobId,actorId,write=false) {
  if(!bigint(jobId)||!UUID.test(String(actorId)))throw fail('Delivery not found','delivery_not_found',404);
  // All dispatch/transfer/reservation mutations lock the job first. A
  // read or send cannot authorize an old driver after that change commits.
  const {rows:[job]}=await client.query(
    'SELECT id,customer_user_id,helper_user_id,internal_driver_user_id,status FROM delivery_jobs WHERE id=$1 FOR '+(write?'UPDATE':'SHARE'),[jobId]);
  const driver=job?.helper_user_id||job?.internal_driver_user_id;
  if(!job||(!same(job.customer_user_id,actorId)&&!same(driver,actorId)))throw fail('Delivery not found','delivery_not_found',404);
  if(!driver||same(driver,job.customer_user_id)||job.helper_user_id&&job.internal_driver_user_id||!ACTIVE.has(job.status))return null;
  const {rows:[reservation]}=await client.query(
    "SELECT id,driver_user_id FROM delivery_assignment_reservations WHERE delivery_job_id=$1 AND status='active' FOR SHARE",[job.id]);
  if(!reservation||!same(reservation.driver_user_id,driver))return null;
  const participants=[String(job.customer_user_id),String(driver)].sort();
  // NOWAIT mirrors the ordinary message send lock-order discipline.
  const {rows:users}=await client.query(
    'SELECT id FROM users WHERE id=ANY($1::uuid[]) AND is_active=TRUE AND deleted_at IS NULL AND pseudonymized_at IS NULL AND deletion_finalized_at IS NULL ORDER BY id FOR SHARE NOWAIT',[participants]);
  if(users.length!==2)return null;
  const {rows:blocked}=await client.query(
    'SELECT 1 FROM user_blocks WHERE (blocker_id=$1 AND blocked_id=$2) OR (blocker_id=$2 AND blocked_id=$1) LIMIT 1',[job.customer_user_id,driver]);
  if(blocked.length)return null;
  return {jobId:String(job.id),reservationId:String(reservation.id),customerId:job.customer_user_id,driverId:driver};
}
// General inbox projection is deliberately separate from normal messages.
// No body, peer identity, draft, unread or generic conversation is queried.
// One MVCC snapshot applies the same current-scope predicates as scope();
// the actual detail read/send reauthorizes under the job lock on every action.
function inboxEnabled(env=process.env){return enabled(env)&&env.DELIVERY_ASSIGNMENT_CHAT_INBOX_ENABLED==='true';}
async function listInbox(client,{actorId,side='all',env=process.env}){
  if(!inboxEnabled(env))return {enabled:false,assignments:[],hasMore:false};
  if(!UUID.test(String(actorId))||!['all','customer','driver'].includes(side))throw fail('Delivery messages unavailable','delivery_chat_invalid',400);
  const {rows}=await client.query(`SELECT j.id AS job_id,r.id AS reservation_id,j.reference,j.status::text AS status,
      CASE WHEN j.customer_user_id=$1 THEN 'customer' ELSE 'driver' END AS role
    FROM delivery_jobs j
    JOIN delivery_assignment_reservations r ON r.delivery_job_id=j.id AND r.status='active'
    JOIN users customer ON customer.id=j.customer_user_id AND customer.is_active AND customer.deleted_at IS NULL
      AND customer.pseudonymized_at IS NULL AND customer.deletion_finalized_at IS NULL
    JOIN users driver ON driver.id=r.driver_user_id AND driver.is_active AND driver.deleted_at IS NULL
      AND driver.pseudonymized_at IS NULL AND driver.deletion_finalized_at IS NULL
    WHERE j.status::text=ANY($2::text[]) AND j.customer_user_id<>r.driver_user_id
      AND ((j.helper_user_id=r.driver_user_id AND j.internal_driver_user_id IS NULL)
        OR (j.internal_driver_user_id=r.driver_user_id AND j.helper_user_id IS NULL))
      AND (($3 IN ('all','customer') AND j.customer_user_id=$1) OR ($3 IN ('all','driver') AND r.driver_user_id=$1))
      AND NOT EXISTS(SELECT 1 FROM user_blocks b WHERE
        (b.blocker_id=j.customer_user_id AND b.blocked_id=r.driver_user_id)
        OR (b.blocker_id=r.driver_user_id AND b.blocked_id=j.customer_user_id))
    ORDER BY r.id DESC LIMIT 51`,[actorId,[...ACTIVE],side]);
  if(rows.length)requireKey(env);
  return {enabled:true,hasMore:rows.length>50,assignments:rows.slice(0,50).map(row=>({
    jobId:String(row.job_id),reservationId:String(row.reservation_id),reference:row.reference,status:row.status,role:row.role
  }))};
}

const filter='delivery_job_id=$1 AND reservation_id=$2 AND customer_user_id=$3 AND driver_user_id=$4';
const params=s=>[s.jobId,s.reservationId,s.customerId,s.driverId];
async function read(client,{jobId,actorId,beforeId=null,expectedReservationId=null,env=process.env}){
  if(!enabled(env))return {enabled:false,available:false};
  const s=await scope(client,jobId,actorId);
  if(!s)return {enabled:true,available:false};
  requireKey(env);
  if(expectedReservationId!=null&&!same(expectedReservationId,s.reservationId))throw fail('Delivery assignment changed','delivery_chat_assignment_changed');
  let cursor='';
  const args=params(s);
  if(beforeId!=null){
    if(!UUID.test(String(beforeId))||!same(expectedReservationId,s.reservationId))throw fail('Invalid page','delivery_chat_invalid',400);
    const {rows:[row]}=await client.query(`SELECT id FROM ${TABLE} WHERE ${filter} AND id=$5`,[...args,beforeId]);
    if(!row)throw fail('Message page unavailable','delivery_chat_assignment_changed');
    cursor=` AND (created_at,id)<(SELECT created_at,id FROM ${TABLE} WHERE id=$5)`;args.push(beforeId);
  }
  const {rows}=await client.query(`SELECT * FROM ${TABLE} WHERE ${filter}${cursor} ORDER BY created_at DESC,id DESC LIMIT 51`,args);
  const nextBeforeId=rows.length>50?rows[49].id:null;
  return {enabled:true,available:true,reservationId:s.reservationId,messages:rows.slice(0,50).reverse().map(row=>present(row,actorId,env)),nextBeforeId};
}
async function send(client,{jobId,actorId,expectedReservationId,clientMessageId,content,env=process.env}){
  if(!enabled(env))throw fail('Delivery messages are unavailable','feature_disabled',404);
  const s=await scope(client,jobId,actorId,true);
  if(!s||!same(s.reservationId,expectedReservationId))throw fail('Delivery assignment changed','delivery_chat_assignment_changed');
  if(!UUID.test(String(clientMessageId)))throw fail('Invalid message request','delivery_chat_invalid',400);
  const clean=bodyText(content);
  const {rows:[saved]}=await client.query(`SELECT * FROM ${TABLE} WHERE ${filter} AND sender_user_id=$5 AND client_message_id=$6`,[...params(s),actorId,clientMessageId]);
  if(saved){
    const message=present(saved,actorId,env);
    if(message.erased||message.content!==clean)throw fail('Message retry does not match','delivery_chat_retry_conflict');
    return {reservationId:s.reservationId,message,duplicate:true};
  }
  const row={id:crypto.randomUUID(),delivery_job_id:s.jobId,reservation_id:s.reservationId,customer_user_id:s.customerId,driver_user_id:s.driverId,sender_user_id:String(actorId).toLowerCase(),client_message_id:String(clientMessageId).toLowerCase()};
  const ciphertext=seal(row,clean,env);
  const policy=await retention.policy(client,env);
  const {rows:[stored]}=await client.query(
    `INSERT INTO ${TABLE}(id,delivery_job_id,reservation_id,customer_user_id,driver_user_id,sender_user_id,client_message_id,body_encrypted,retention_document_id,retention_document_version,retention_days)
     SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11 WHERE NOT EXISTS
     (SELECT 1 FROM user_blocks WHERE (blocker_id=$4 AND blocked_id=$5) OR (blocker_id=$5 AND blocked_id=$4))
     RETURNING *`,[row.id,row.delivery_job_id,row.reservation_id,row.customer_user_id,row.driver_user_id,row.sender_user_id,row.client_message_id,ciphertext,policy?.documentId??null,policy?.version??null,policy?.days??null]);
  if(!stored)throw fail('Delivery assignment changed','delivery_chat_assignment_changed');
  return {reservationId:s.reservationId,message:present(stored,actorId,env),duplicate:false};
}
// This is deliberately not the interactive thread-access gate. The
// canonical verified privacy rights endpoints may deliver the subject's
// own authored retained text. Received content is authorized only for
// an exact current scope or the specific completed, pinned and presently
// published historical policy scope. Other former scopes need review
// rather than silently issuing an incomplete export or giving old drivers
// access to other parties' historical content. Feature pause never bypasses
// this check when previously stored rows exist.
async function exportSubject(db,subject,{env=process.env,allowReceived=true,impersonated=false}={}){
  if(!UUID.test(String(subject)))throw fail('Delivery message export unavailable','delivery_chat_export_unavailable',503);
  const client=await db.connect();let started=false;
  try{
    await client.query('BEGIN');started=true;
    await client.query("SET LOCAL statement_timeout='10s'");
    await client.query("SET LOCAL lock_timeout='2s'");
    const {rows:[presence]}=await client.query(`SELECT EXISTS(SELECT 1 FROM ${TABLE}
      WHERE (sender_user_id=$1 OR customer_user_id=$1 OR driver_user_id=$1) AND (body_encrypted IS NOT NULL OR retention_erased_at IS NOT NULL)) AS present`,[subject]);
    if(typeof presence?.present!=='boolean')throw unavailable();
    if(!presence.present){await client.query('COMMIT');started=false;return [];}
    if(impersonated)throw fail('Verify your own account before exporting delivery messages','delivery_chat_export_subject_required',403);
    const {rows:[user]}=await client.query('SELECT id FROM users WHERE id=$1 AND is_active AND deleted_at IS NULL AND pseudonymized_at IS NULL AND deletion_finalized_at IS NULL FOR SHARE NOWAIT',[subject]);
    if(!user)throw fail('Delivery message export unavailable','delivery_chat_export_unavailable',503);
    // Check metadata and byte budget before opening any bodies.
    const {rows:plan}=await client.query(`SELECT m.id,m.delivery_job_id,m.reservation_id,m.sender_user_id,
      m.customer_user_id,m.driver_user_id,m.created_at,m.retention_document_id,m.retention_document_version,m.retention_days,octet_length(m.body_encrypted) AS bytes,
      (j.id IS NOT NULL AND r.id IS NOT NULL AND j.customer_user_id=m.customer_user_id
       AND r.delivery_job_id=m.delivery_job_id AND r.driver_user_id=m.driver_user_id) AS exact_scope
      FROM ${TABLE} m LEFT JOIN delivery_jobs j ON j.id=m.delivery_job_id
      LEFT JOIN delivery_assignment_reservations r ON r.id=m.reservation_id
      WHERE (m.sender_user_id=$1 OR m.customer_user_id=$1 OR m.driver_user_id=$1) AND m.body_encrypted IS NOT NULL
      ORDER BY m.id LIMIT 10001`,[subject]);
    if(plan.length>10000||plan.reduce((n,row)=>n+Number(row.bytes),0)>16*1024*1024)throw fail('Delivery message export requires a larger workflow','delivery_chat_export_limit',409);
    if(plan.some(row=>row.exact_scope!==true||(!same(subject,row.customer_user_id)&&!same(subject,row.driver_user_id))))throw fail('Delivery message export requires scope review','delivery_chat_export_scope_review_required',409);
    // Group exact reservation/policy versions; the oldest row proves
    // the entire same-policy group's expiry. Bound actual DB scope checks.
    const received=new Map();
    for(const row of plan)if(!same(row.sender_user_id,subject)){
      const jobId=String(row.delivery_job_id);
      const key=[jobId,row.reservation_id,row.retention_document_id,row.retention_document_version,row.retention_days].join(':');
      const previous=received.get(key);
      if(!previous||new Date(row.created_at)<new Date(previous.created_at))received.set(key,row);
    }
    // Durable prepared exports can outlive assignment or policy revocation.
    // Only instant verified direct exports can contain received rows.
    if(received.size&&!allowReceived)throw fail('Delivery message export requires scope review','delivery_chat_export_scope_review_required',409);
    if(received.size>128)throw fail('Delivery message export requires a larger workflow','delivery_chat_export_limit',409);
    const currentScopes=new Map();
    const ordered=[...received.values()].sort((a,b)=>String(a.delivery_job_id).localeCompare(String(b.delivery_job_id)));
    for(const row of ordered){
      const jobId=String(row.delivery_job_id);
      if(!currentScopes.has(jobId)){
        let s=null;
        try{s=await scope(client,jobId,subject);}catch(error){if(error.status!==404)throw error;}
        currentScopes.set(jobId,s);
      }
      const s=currentScopes.get(jobId);
      if(s&&same(s.reservationId,row.reservation_id))continue;
      if(!await retention.historicalScope(client,row,subject,env))throw fail('Delivery message export requires scope review','delivery_chat_export_scope_review_required',409);
    }
    // Re-run the same candidate query after parent locks. A concurrent
    // change, addition or erasure refuses the export rather than silently
    // omitting rows. The second SQL filters the exact subject again.
    const {rows}=await client.query(`SELECT * FROM ${TABLE} WHERE
      (sender_user_id=$1 OR customer_user_id=$1 OR driver_user_id=$1) AND body_encrypted IS NOT NULL
      ORDER BY id LIMIT 10001 FOR SHARE NOWAIT`,[subject]);
    if(rows.length!==plan.length||rows.some((row,i)=>row.id!==plan[i].id||String(row.delivery_job_id)!==String(plan[i].delivery_job_id)||String(row.reservation_id)!==String(plan[i].reservation_id)||row.sender_user_id!==plan[i].sender_user_id))throw fail('Delivery message export requires scope review','delivery_chat_export_scope_review_required',409);
    // The subject sees that approved retention erased bodies, without
    // exposing another participant's identity or reconstructing any text.
    const {rows:[tombstones]}=await client.query(`SELECT COUNT(*)::text AS retention_count FROM ${TABLE} WHERE
      (sender_user_id=$1 OR customer_user_id=$1 OR driver_user_id=$1) AND retention_erased_at IS NOT NULL`,[subject]);
    const result=rows.map(row=>{const message=present(row,subject,env);return {id:row.id,delivery_job_id:row.delivery_job_id,reservation_id:row.reservation_id,
      sender_id:row.sender_user_id,receiver_id:same(row.sender_user_id,row.customer_user_id)?row.driver_user_id:row.customer_user_id,
      content:message.content,created_at:row.created_at};});
    if(result.reduce((n,row)=>n+Buffer.byteLength(row.content,'utf8'),0)>16*1024*1024)throw fail('Delivery message export requires a larger workflow','delivery_chat_export_limit',409);
    const retentionCount=Number(tombstones?.retention_count||0);
    if(!Number.isSafeInteger(retentionCount)||retentionCount<0)throw unavailable();
    if(retentionCount)Object.defineProperty(result,'retentionErasedCount',{value:retentionCount});
    await client.query('COMMIT');started=false;return result;
  }catch(error){
    if(started)await client.query('ROLLBACK').catch(()=>{});
    if(['delivery_chat_export_limit','delivery_chat_export_scope_review_required','delivery_chat_export_subject_required'].includes(error.code))throw error;
    throw fail('Delivery message export unavailable','delivery_chat_export_unavailable',503);
  }finally{client.release();}
}
module.exports={enabled,inboxEnabled,listInbox,read,send,exportSubject};
