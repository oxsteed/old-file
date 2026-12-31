'use strict';
// Detached fixture-only orchestration; runtime entrypoints refuse before I/O.
const crypto=require('node:crypto');
const gate=Object.freeze({shadowCommit:false,contentRead:false,deleteBytes:false,retireSource:false});
const failure=()=>Object.assign(Error('Consulting shadow proof unavailable'),{code:'consulting_shadow_proof_unavailable'});
const refuse=()=>{throw failure();},need=x=>{if(!x)throw failure();};
const fn=require('./bytes.cjs');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const SELECT=`SELECT
 json_build_object('id',d.id::text,'session_id',s.id::text,'deliverable_id',d.deliverable_id::text,'uploaded_by',d.uploaded_by::text,'storage_key',d.storage_key,'size_bytes',d.size_bytes::text,'sha256',d.sha256::text,'content_type',d.content_type,'original_name',d.original_name,'visibility',d.visibility,'deleted_at',d.deleted_at::text,'expires_at',d.expires_at::text) AS row,
 json_build_object('storage_key',r.storage_key,'document_id',r.document_id::text,'session_id',r.session_id::text,'deliverable_id',r.deliverable_id::text,'actor_id',r.actor_id::text,'expected_size',r.expected_size::text,'expected_sha256',r.expected_sha256,'state',r.state) AS reservation,
 json_build_object('id',u.id::text,'role',u.role::text,'is_active',u.is_active,'deleted_at',u.deleted_at::text) AS actor,
 json_build_object('id',s.id::text,'user_id',s.user_id::text,'consultant_assigned_id',s.consultant_assigned_id::text,'status',s.status) AS session,
 (SELECT json_build_object('session_id',p.session_id::text,'user_id',p.user_id::text,'removed_at',p.removed_at::text) FROM public.consulting_session_participants p WHERE p.session_id=s.id AND p.user_id=u.id AND p.removed_at IS NULL) AS participant,
 (SELECT json_build_object('document_id',v.document_id::text,'user_id',v.user_id::text) FROM public.consulting_document_shares v WHERE v.document_id=d.id AND v.user_id=u.id) AS share,
 clock_timestamp()::text AS "databaseNow",
 CASE WHEN h.state='committed' THEN json_build_object('syntheticOnly',true,'format','consulting-document-v2','shadow',h.shadow_key,'documentId',h.document_id::text,'objectSha256',h.object_sha256,'objectBytes',h.object_size::integer,'aadSha256',h.aad_sha256,'keyId',h.key_id,'shadowIntentId',h.intent_id::text,'shadowVersion',h.version,'activationReady',false,'retirementAuthorized',false) END AS receipt
 FROM public.consulting_deliverable_documents d
 JOIN public.consulting_deliverables cd ON cd.id=d.deliverable_id
 JOIN public.consulting_sessions s ON s.id=cd.session_id
 JOIN consulting_document_retention_stage.reservations r ON r.document_id=d.id AND r.storage_key=d.storage_key
 JOIN public.users u ON u.id=$2
 LEFT JOIN consulting_document_retention_stage.shadow_intents h ON h.document_id=d.id AND h.source_key=r.storage_key
 WHERE d.id=$1`;
async function load(client,documentId,actorId){
 need(UUID.test(documentId)&&UUID.test(actorId));const {rows}=await client.query(SELECT,[documentId,actorId]);need(rows.length===1);
 const x=rows[0];if(x.receipt)x.reservation={...x.reservation,shadow_intent_id:x.receipt.shadowIntentId,shadow_version:x.receipt.shadowVersion};
 return x;
}
// Trusted local fixture owner supplies query/byte provider. No caller receipt,
// hash, key ID, or AAD is accepted; all are generated from actual readback.
async function stage({client,proofClient,documentId,actorId,provider,k,timeoutMs=5000}){
 try{
  const byte=fn.testOnly;need(byte&&typeof client?.query==='function'&&typeof proofClient?.query==='function'&&proofClient!==client&&UUID.test(actorId)&&UUID.test(documentId));
  const identitySQL="SELECT pg_backend_pid() pid,current_database() db,(pg_control_system()).system_identifier::text cluster";
  const w=(await client.query(identitySQL)).rows[0],v=(await proofClient.query(identitySQL)).rows[0];need(w&&v&&w.pid!==v.pid&&w.db===v.db&&w.cluster===v.cluster);
  const x=await load(client,documentId,actorId);need(x.receipt===null&&x.reservation.actor_id===actorId);
  const intentId=crypto.randomUUID(),version=1,shadow='private/encrypted-consulting-deliverable-documents/'+crypto.randomBytes(32).toString('hex')+'.enc';
  const reservation={...x.reservation,shadow_intent_id:intentId,shadow_version:version};
  const aad=sha(JSON.stringify(byte.ctx(x.row,reservation,shadow)));
  // Each SQL function call is one native DB transaction in this fixture.
  // The caller must use an independently autocommitting trusted connection,
  // not a transaction/pool that can absorb this durable reservation.
  await client.query('SELECT consulting_document_retention_stage.reserve_shadow($1,$2,$3,$4,$5,$6,$7,$8,$9)',[intentId,version,x.row.storage_key,documentId,actorId,shadow,aad,x.row.original_name,x.row.content_type]);
  // Independent backend sees committed reservation before any provider put.
  const committedIntent=(await proofClient.query('SELECT intent_id::text,version,source_key,document_id::text,actor_id::text,shadow_key,aad_sha256,state FROM consulting_document_retention_stage.shadow_intents WHERE intent_id=$1',[intentId])).rows;
  need(committedIntent.length===1&&Object.entries({intent_id:intentId,version,source_key:x.row.storage_key,document_id:documentId,actor_id:actorId,shadow_key:shadow,aad_sha256:aad,state:'reserved'}).every(([k,v])=>committedIntent[0][k]===v));
  const proof=await byte.stageObject({row:x.row,reservation,shadow,provider,k,timeoutMs});
  need(proof.syntheticOnly&&proof.shadowIntentId===intentId&&proof.shadowVersion===version&&proof.documentId===documentId&&proof.shadow===shadow&&proof.aadSha256===aad);
  await client.query('SELECT consulting_document_retention_stage.commit_shadow($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[intentId,version,x.row.storage_key,documentId,actorId,shadow,aad,proof.objectSha256,proof.objectBytes,proof.keyId]);
  const y=await load(proofClient,documentId,actorId);
  need(y.receipt&&JSON.stringify(Object.keys(proof).sort())===JSON.stringify(Object.keys(y.receipt).sort())&&Object.keys(proof).every(key=>proof[key]===y.receipt[key]));
  return {...proof,activationReady:false};
 }catch{throw failure();}
}
async function read({client,actorId,documentId,provider,k,timeoutMs=5000}){
 try{return await fn.testOnly.readContent({actorId,documentId,provider,k,timeoutMs,loadCurrent:(d,a)=>load(client,d,a)});}catch{throw failure();}
}
module.exports=Object.freeze({gate,stage:refuse,read:refuse,deleteProviderObject:refuse,
 ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({stage,read,load})}:{})});
