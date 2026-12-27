'use strict';

// Pending draft source is plaintext plus an equality HMAC, NOT row-bound
// ciphertext. This proof can establish exact current-root value congruence
// only. It is never evidence of historic ciphertext/OTP/token authority.
const crypto=require('node:crypto');
const activation=require('./pendingRegistrationSuccessorActivation');
const generation=require('./blindIndexGeneration');
const {NORMALIZERS}=require('../utils/blindIndex');
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const HMAC=/^[a-f0-9]{64}$/;
const MAX_COUNT=9223372036854775807n;
const VERSION='pending-registration-successor-v1';
const own=(obj,key)=>Object.hasOwn(obj,key);

function unavailable(code) {
  const err=new Error('Pending registration successor unavailable');
  err.code=code;
  return err;
}
function check(value,code='pending_successor_invalid') {if(!value)throw unavailable(code);}
function equalDigest(a,b) {
  if(a===null&&b===null)return true;
  return typeof a==='string'&&typeof b==='string'&&HMAC.test(a)&&HMAC.test(b)
    &&crypto.timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
}
function count(value) {
  check(typeof value==='string'&&/^\d{1,19}$/.test(value)&&BigInt(value)<=MAX_COUNT,'pending_successor_count_invalid');
  return BigInt(value);
}
function contextFor(env,create) {
  // Generation factory pins just the current and candidate HMAC roots.
  // No contact DEK/ciphertext exists for this family.
  try {
    const pinned=Object.freeze(Object.fromEntries([
      'ENCRYPTION_KEY','OXSTEED_BLIND_INDEX_KEY','OXSTEED_BLIND_INDEX_NEXT_KEY','OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID',
    ].map(name=>[name,env[name]])));
    const pairs=create(pinned);
    return Object.freeze({pairs,proof:pairs.keyProof()});
  } catch (_) {throw unavailable('pending_successor_generation_unavailable');}
}
function expectedProof(ctx,expected) {
  check(expected&&typeof expected==='object'&&Object.keys(expected).length===Object.keys(ctx.proof).length,
    'pending_successor_key_continuity_required');
  for(const [key,value] of Object.entries(ctx.proof)) {
    check(own(expected,key)&&(key.endsWith('Probe')?equalDigest(value,expected[key]):value===expected[key]),
      'pending_successor_key_continuity_required');
  }
}
const SOURCE_FIELDS=Object.freeze([
  'id','email','phone','email_blind_index','phone_blind_index','expires_at_exact','updated_at_exact',
  'role','default_mode','account_created','user_id','unexpired','helper_discriminator',
  'successor_registration_id','successor_generation_id','successor_email_blind_index','successor_phone_blind_index',
]);
const SELECT_COLUMNS=`p.id::text AS id,p.email,p.phone,p.email_blind_index,p.phone_blind_index,
  p.expires_at::text AS expires_at_exact,p.updated_at::text AS updated_at_exact,p.role,p.default_mode,
  p.account_created,p.user_id::text AS user_id,p.expires_at>CURRENT_TIMESTAMP AS unexpired,
  (p.role IS NOT DISTINCT FROM 'helper' AND p.default_mode IS NULL) AS helper_discriminator,
  s.registration_id::text AS successor_registration_id,s.generation_id AS successor_generation_id,
  s.email_blind_index AS successor_email_blind_index,s.phone_blind_index AS successor_phone_blind_index`;

function validateRow(row) {
  const textOrNull=v=>v===null||typeof v==='string';
  check(row&&SOURCE_FIELDS.every(k=>own(row,k))&&typeof row.id==='string'&&UUID.test(row.id)
    &&typeof row.expires_at_exact==='string'&&textOrNull(row.updated_at_exact)
    &&textOrNull(row.role)&&textOrNull(row.default_mode)
    &&typeof row.account_created==='boolean'&&(row.user_id===null||typeof row.user_id==='string'&&UUID.test(row.user_id))
    &&typeof row.unexpired==='boolean'&&typeof row.helper_discriminator==='boolean'
    &&row.helper_discriminator===(row.role==='helper'&&row.default_mode===null)
    &&(row.successor_registration_id===null||row.successor_registration_id===row.id)
    &&(row.successor_registration_id!==null||['successor_generation_id','successor_email_blind_index','successor_phone_blind_index'].every(k=>row[k]===null)),
    'pending_successor_projection_invalid');
}
function inspectRow(row,ctx) {
  validateRow(row);
  // Normalize exactly as the original HMAC contract. Explicitly accept
  // nullable/empty phones as no index; refuse nonempty meaningless source.
  if(typeof row.email!=='string'||!NORMALIZERS.email(row.email)
    ||!(row.phone===null||typeof row.phone==='string')
    ||typeof row.phone==='string'&&row.phone.trim()&&!/\d/.test(NORMALIZERS.phone(row.phone))) {
    return {status:'sourceInvalid'};
  }
  const email=ctx.pairs.indexPair('contact-email','email',row.email);
  const phone=ctx.pairs.indexPair('contact-phone','phone',row.phone);
  if(email.legacy.index===null||!equalDigest(email.legacy.index,row.email_blind_index)
    ||!equalDigest(phone.legacy.index,row.phone_blind_index)) return {status:'legacyRootMismatch'};
  const candidate={generationId:ctx.proof.candidateGenerationId,emailIndex:email.candidate.index,phoneIndex:phone.candidate.index};
  if(email.candidate.generationId!==candidate.generationId||phone.candidate.generationId!==candidate.generationId
    ||typeof candidate.emailIndex!=='string'||!HMAC.test(candidate.emailIndex)
    ||!(candidate.phoneIndex===null||typeof candidate.phoneIndex==='string'&&HMAC.test(candidate.phoneIndex))) {
    return {status:'candidateInvalid'};
  }
  if(row.successor_registration_id===null)return {status:'missingSuccessor',candidate};
  // Never overwrite a retained unknown generation or a mismatching digest.
  if(row.successor_generation_id!==candidate.generationId)return {status:'successorGenerationMismatch'};
  if(!equalDigest(row.successor_email_blind_index,candidate.emailIndex)
    ||!equalDigest(row.successor_phone_blind_index,candidate.phoneIndex))return {status:'successorIndexMismatch'};
  return {status:'verified'};
}
const GUARDS=`SELECT
  current_setting('session_replication_role')='origin' AS normal_trigger_role,
  EXISTS(SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid='public.pending_registrations'::regclass
    AND tgname='trg_pending_registration_successor_invalidate'
    AND tgfoid='public.invalidate_pending_registration_successor()'::regprocedure
    AND NOT tgisinternal AND tgenabled IN ('O','A')) AS invalidation_trigger,
  EXISTS(SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid='public.pending_registration_successor_indexes'::regclass
    AND tgname='trg_pending_registration_successor_guard' AND tgfoid='public.guard_pending_registration_successor()'::regprocedure
    AND NOT tgisinternal AND tgenabled IN ('O','A')) AS sidecar_guard_trigger,
  EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='public.pending_registration_successor_indexes'::regclass
    AND confrelid='public.pending_registrations'::regclass AND contype='f' AND convalidated AND confdeltype='c') AS cascade_fk,
  EXISTS(SELECT 1 FROM pg_catalog.pg_index i WHERE i.indrelid='public.pending_registration_successor_indexes'::regclass
    AND i.indisprimary AND i.indisunique AND i.indisvalid AND i.indisready AND i.indnatts=1 AND i.indnkeyatts=1
    AND pg_catalog.pg_get_indexdef(i.indexrelid,1,true)='registration_id') AS sidecar_owner_pk,
  EXISTS(SELECT 1 FROM pg_catalog.pg_index i WHERE i.indrelid='public.pending_registrations'::regclass
    AND i.indisprimary AND i.indisunique AND i.indisvalid AND i.indisready AND i.indnatts=1 AND i.indnkeyatts=1
    AND pg_catalog.pg_get_indexdef(i.indexrelid,1,true)='id') AS parent_pk,
  EXISTS(SELECT 1 FROM pg_catalog.pg_constraint c JOIN pg_catalog.pg_index i ON i.indexrelid=c.conindid
    WHERE c.conrelid='public.pending_registrations'::regclass AND c.conname='pending_registrations_email_unique'
      AND c.contype='u' AND c.convalidated AND i.indisunique AND i.indisvalid AND i.indisready
      AND i.indnatts=1 AND i.indnkeyatts=1 AND i.indpred IS NULL
      AND pg_catalog.pg_get_indexdef(i.indexrelid,1,true)='email') AS plaintext_email_unique,
  EXISTS(SELECT 1 FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid=i.indexrelid
    WHERE c.relname='idx_pending_registrations_email_blind_index' AND i.indrelid='public.pending_registrations'::regclass
      AND NOT i.indisunique AND i.indisvalid AND i.indisready AND i.indnatts=1 AND i.indnkeyatts=1
      AND pg_catalog.pg_get_indexdef(i.indexrelid,1,true)='email_blind_index'
      AND regexp_replace(pg_catalog.pg_get_expr(i.indpred,i.indrelid),'[[:space:]()]','','g')='email_blind_indexISNOTNULL') AS old_email_index,
  EXISTS(SELECT 1 FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid=i.indexrelid
    WHERE c.relname='idx_pending_registrations_phone_blind_index' AND i.indrelid='public.pending_registrations'::regclass
      AND NOT i.indisunique AND i.indisvalid AND i.indisready AND i.indnatts=1 AND i.indnkeyatts=1
      AND pg_catalog.pg_get_indexdef(i.indexrelid,1,true)='phone_blind_index'
      AND regexp_replace(pg_catalog.pg_get_expr(i.indpred,i.indrelid),'[[:space:]()]','','g')='phone_blind_indexISNOTNULL') AS old_phone_index,
  EXISTS(SELECT 1 FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid=i.indexrelid
    WHERE c.relname='idx_pending_registration_successor_email' AND i.indrelid='public.pending_registration_successor_indexes'::regclass
      AND NOT i.indisunique AND i.indisvalid AND i.indisready AND i.indnatts=2 AND i.indnkeyatts=2 AND i.indpred IS NULL
      AND pg_catalog.pg_get_indexdef(i.indexrelid,1,true)='generation_id'
      AND pg_catalog.pg_get_indexdef(i.indexrelid,2,true)='email_blind_index') AS successor_email_nonunique,
  EXISTS(SELECT 1 FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid=i.indexrelid
    WHERE c.relname='idx_pending_registration_successor_phone' AND i.indrelid='public.pending_registration_successor_indexes'::regclass
      AND NOT i.indisunique AND i.indisvalid AND i.indisready AND i.indnatts=2 AND i.indnkeyatts=2
      AND pg_catalog.pg_get_indexdef(i.indexrelid,1,true)='generation_id'
      AND pg_catalog.pg_get_indexdef(i.indexrelid,2,true)='phone_blind_index'
      AND regexp_replace(pg_catalog.pg_get_expr(i.indpred,i.indrelid),'[[:space:]()]','','g')='phone_blind_indexISNOTNULL') AS successor_phone_nonunique,
  NOT EXISTS(SELECT 1 FROM pg_catalog.pg_index i WHERE i.indrelid='public.pending_registration_successor_indexes'::regclass
      AND i.indisunique AND NOT i.indisprimary) AS no_extra_sidecar_unique`;
const GUARD_FIELDS=[
  'normal_trigger_role','invalidation_trigger','sidecar_guard_trigger','cascade_fk','sidecar_owner_pk','parent_pk',
  'plaintext_email_unique','old_email_index','old_phone_index','successor_email_nonunique','successor_phone_nonunique','no_extra_sidecar_unique',
];
async function guardState(client) {
  const {rows}=await client.query(GUARDS);
  check(rows.length===1&&GUARD_FIELDS.every(k=>typeof rows[0][k]==='boolean'),'pending_successor_schema_guards_unavailable');
  return Object.fromEntries(GUARD_FIELDS.map(k=>[k,rows[0][k]]));
}
function limits({batchSize=250,maxBatches=100}={}) {
  check(Number.isSafeInteger(batchSize)&&batchSize>=1&&batchSize<=1000&&Number.isSafeInteger(maxBatches)&&maxBatches>=1&&maxBatches<=200,
    'pending_successor_bounds_invalid');
  return {batchSize,maxBatches};
}
async function prove(pool,ctx,expected,options) {
  expectedProof(ctx,expected);
  const {batchSize,maxBatches}=limits(options);
  let client,open=false;
  try {
    client=await pool.connect();
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');open=true;
    const guards=await guardState(client);
    const {rows:totals}=await client.query(`SELECT
      (SELECT COUNT(*) FROM public.pending_registrations)::text AS all_rows,
      (SELECT COUNT(*) FROM public.pending_registrations WHERE expires_at>CURRENT_TIMESTAMP)::text AS unexpired_rows,
      (SELECT COUNT(*) FROM public.pending_registration_successor_indexes)::text AS sidecar_rows`);
    check(totals.length===1,'pending_successor_count_invalid');
    const all=count(totals[0].all_rows),unexpired=count(totals[0].unexpired_rows),sidecars=count(totals[0].sidecar_rows);
    check(unexpired<=all&&sidecars<=all,'pending_successor_census_inconsistent');
    let scanned=0n,activeSeen=0n,sideSeen=0n,current=0n,verified=0n,helper=0n,consumed=0n,linked=0n,ambiguousLifecycle=0n;
    let cursor=null,batches=0,exhausted=false;
    const tallies=Object.create(null);
    while(batches<maxBatches) {
      const {rows}=await client.query(`SELECT ${SELECT_COLUMNS} FROM public.pending_registrations p
        LEFT JOIN public.pending_registration_successor_indexes s ON s.registration_id=p.id
        WHERE ($1::uuid IS NULL OR p.id>$1::uuid) ORDER BY p.id LIMIT $2`,[cursor,batchSize]);
      check(Array.isArray(rows)&&rows.length<=batchSize,'pending_successor_census_unavailable');
      batches++;
      for(const row of rows) {
        validateRow(row);check(!cursor||row.id>cursor,'pending_successor_census_inconsistent');
        cursor=row.id;scanned++;
        if(row.unexpired)activeSeen++;
        if(row.helper_discriminator)helper++;
        if(row.account_created)consumed++;
        if(row.user_id!==null)linked++;
        if(row.account_created&&row.user_id===null||!row.account_created&&row.user_id!==null)ambiguousLifecycle++;
        if(row.successor_registration_id!==null)sideSeen++;
        const {status}=inspectRow(row,ctx);tallies[status]=(tallies[status]||0n)+1n;
        if(['verified','missingSuccessor','successorGenerationMismatch','successorIndexMismatch'].includes(status))current++;
        if(status==='verified')verified++;
      }
      check(scanned<=all&&activeSeen<=unexpired&&sideSeen<=sidecars,'pending_successor_census_inconsistent');
      if(rows.length<batchSize||scanned===all){exhausted=true;break;}
    }
    const censusComplete=exhausted&&scanned===all&&activeSeen===unexpired&&sideSeen===sidecars;
    const guardReady=Object.values(guards).every(Boolean);
    const currentRootComplete=guardReady&&censusComplete&&current===all;
    const successorCoverageComplete=currentRootComplete&&verified===all&&sideSeen===verified;
    await client.query('COMMIT');open=false;
    return {version:VERSION,ready:false,writerCoverageComplete:false,successorReadsEnabled:false,
      sourceAssurance:'normalized-plaintext-current-root-hmac-only',encryptedSourceAuthenticated:false,
      censusComplete,guardReady,guards,currentRootComplete,successorCoverageComplete,
      counts:{all:all.toString(),unexpired:unexpired.toString(),scanned:scanned.toString(),unexpiredSeen:activeSeen.toString(),
        expiredSeen:(scanned-activeSeen).toString(),helperDiscriminatorSeen:helper.toString(),accountCreatedSeen:consumed.toString(),
        linkedSeen:linked.toString(),ambiguousLifecycleSeen:ambiguousLifecycle.toString(),currentRootVerified:current.toString(),
        successorVerified:verified.toString(),...Object.fromEntries(Object.entries(tallies).map(([k,v])=>[k,v.toString()]))},
      keyProof:ctx.proof};
  } catch (_) {
    if(open)await client.query('ROLLBACK').catch(()=>{});
    throw unavailable('pending_successor_census_failed');
  } finally {if(client)client.release();}
}
async function verifyPendingRegistrationSuccessor(pool,{env=process.env,expectedKeyProof,...options}={}) {
  check(activation.ownerProofEnabled===true,'pending_successor_proof_inactive');
  return prove(pool,contextFor(env,pinned=>generation.createBlindIndexGenerationContext({env:pinned})),expectedKeyProof,options);
}
function applyPendingRegistrationSuccessor() {throw unavailable('pending_successor_apply_inactive');}
async function insertMissingSynthetic(pool,row,ctx,expected) {
  expectedProof(ctx,expected);
  const plan=inspectRow(row,ctx);
  if(plan.status!=='missingSuccessor')return {inserted:0,concurrent:0,blocked:1};
  const {generationId,emailIndex,phoneIndex}=plan.candidate;
  let client,open=false;
  try {
    client=await pool.connect();await client.query('BEGIN');open=true;
    check(Object.values(await guardState(client)).every(Boolean),'pending_successor_schema_guards_unavailable');
    const result=await client.query(`WITH locked AS (
      SELECT id FROM public.pending_registrations WHERE id=$1::uuid
        AND email IS NOT DISTINCT FROM $2 AND phone IS NOT DISTINCT FROM $3
        AND email_blind_index IS NOT DISTINCT FROM $4 AND phone_blind_index IS NOT DISTINCT FROM $5
        AND expires_at IS NOT DISTINCT FROM $6::timestamptz AND updated_at IS NOT DISTINCT FROM $7::timestamptz
        AND role IS NOT DISTINCT FROM $8 AND default_mode IS NOT DISTINCT FROM $9
        AND account_created IS NOT DISTINCT FROM $10::boolean AND user_id::text IS NOT DISTINCT FROM $11
      FOR UPDATE)
      INSERT INTO public.pending_registration_successor_indexes(registration_id,generation_id,email_blind_index,phone_blind_index)
      SELECT id,$12,$13,$14 FROM locked ON CONFLICT(registration_id) DO NOTHING`,
      [row.id,row.email,row.phone,row.email_blind_index,row.phone_blind_index,row.expires_at_exact,row.updated_at_exact,
        row.role,row.default_mode,row.account_created,row.user_id,generationId,emailIndex,phoneIndex]);
    check(result.rowCount===0||result.rowCount===1,'pending_successor_cas_invalid');
    await client.query('COMMIT');open=false;
    return {inserted:result.rowCount,concurrent:1-result.rowCount,blocked:0};
  }catch(_) {
    if(open)await client.query('ROLLBACK').catch(()=>{});
    return {inserted:0,concurrent:0,blocked:1};
  }finally{if(client)client.release();}
}
module.exports=Object.freeze({
  verifyPendingRegistrationSuccessor,applyPendingRegistrationSuccessor,
  ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({
    selectColumns:SELECT_COLUMNS,
    createSyntheticProof(env){check(env&&env!==process.env,'pending_successor_synthetic_env_required');return contextFor(env,generation.testOnly.createContext).proof;},
    prove(pool,{env,expectedKeyProof,...options}){check(env&&env!==process.env,'pending_successor_synthetic_env_required');return prove(pool,contextFor(env,generation.testOnly.createContext),expectedKeyProof,options);},
    insertMissing(pool,row,{env,expectedKeyProof}){check(env&&env!==process.env,'pending_successor_synthetic_env_required');return insertMissingSynthetic(pool,row,contextFor(env,generation.testOnly.createContext),expectedKeyProof);},
  })}:{}),
});
