'use strict';

// Inactive scoped candidate proof. Existing ciphertext authenticates the
// booking_id AAD, not subscription UUID/link_kind. Exact DB scope is
// separately locked/verified; never claim historical role-bound AAD.
const crypto=require('node:crypto');
const activation=require('./bookingUpdateEmailSuccessorActivation');
const generation=require('./blindIndexGeneration');
const keyring=require('../utils/encryptionKeyring');
const {normalizeEmail}=require('./contactFields');
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const HMAC=/^[a-f0-9]{64}$/;
const KINDS=new Set(['recipient','site_contact']);
const MAX_COUNT=9223372036854775807n;
const MAX_BOOKING_ROWS=1000;
const VERSION='booking-update-email-successor-v1';
const own=(obj,key)=>Object.hasOwn(obj,key);
function unavailable(code) {
  const err=new Error('Booking update email successor unavailable');err.code=code;return err;
}
function check(value,code='booking_successor_invalid') {if(!value)throw unavailable(code);}
function equalDigest(a,b) {
  return typeof a==='string'&&typeof b==='string'&&HMAC.test(a)&&HMAC.test(b)
    &&crypto.timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
}
function count(value) {
  check(typeof value==='string'&&/^\d{1,19}$/.test(value)&&BigInt(value)<=MAX_COUNT,'booking_successor_count_invalid');
  return BigInt(value);
}
function contextFor(env,create) {
  const pinned=Object.freeze(Object.fromEntries([
    'ENCRYPTION_KEY','OXSTEED_KEK','OXSTEED_DEK_KEYRING','OXSTEED_BLIND_INDEX_KEY',
    'OXSTEED_BLIND_INDEX_NEXT_KEY','OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID',
  ].map(name=>[name,env[name]])));
  try {
    const status=keyring.keyringStatus(pinned);
    check(status.configured===true&&status.mode==='explicit-wrapped'&&status.kekSource==='OXSTEED_KEK'
      &&typeof status.activeKeyIds?.contact==='string'&&status.activeKeyIds.contact!==keyring.bootstrapKeyId('contact'),
      'booking_successor_explicit_keys_required');
    keyring.validateKeyringOrThrow(pinned);
    const pairs=create(pinned);
    return Object.freeze({pinned,pairs,proof:Object.freeze({...pairs.keyProof(),contactKeyId:status.activeKeyIds.contact,
      keyringMode:status.mode,kekSource:status.kekSource})});
  }catch(_){throw unavailable('booking_successor_explicit_keys_or_generation_required');}
}
function expectedProof(ctx,expected) {
  check(expected&&typeof expected==='object'&&Object.keys(expected).length===Object.keys(ctx.proof).length,
    'booking_successor_key_continuity_required');
  for(const [key,value] of Object.entries(ctx.proof)) {
    check(own(expected,key)&&(key.endsWith('Probe')?equalDigest(value,expected[key]):value===expected[key]),
      'booking_successor_key_continuity_required');
  }
}
const EXACT_SOURCE=Object.freeze(['id','booking_id','link_kind','email','email_encrypted','email_blind_index','created_at_exact','updated_at_exact']);
const FIELDS=Object.freeze([...EXACT_SOURCE,'successor_update_email_id','successor_booking_id','successor_link_kind',
  'successor_generation_id','successor_email_blind_index']);
const SELECT_COLUMNS=`u.id::text AS id,u.booking_id::text AS booking_id,u.link_kind,u.email,u.email_encrypted,u.email_blind_index,
  u.created_at::text AS created_at_exact,u.updated_at::text AS updated_at_exact,
  s.update_email_id::text AS successor_update_email_id,s.booking_id::text AS successor_booking_id,
  s.link_kind AS successor_link_kind,s.generation_id AS successor_generation_id,s.email_blind_index AS successor_email_blind_index`;
function validateRow(row) {
  const textOrNull=x=>x===null||typeof x==='string';
  check(row&&FIELDS.every(k=>own(row,k))&&typeof row.id==='string'&&UUID.test(row.id)
    &&typeof row.booking_id==='string'&&UUID.test(row.booking_id)&&KINDS.has(row.link_kind)
    &&textOrNull(row.email)&&textOrNull(row.email_encrypted)&&textOrNull(row.email_blind_index)
    &&typeof row.created_at_exact==='string'&&typeof row.updated_at_exact==='string'
    &&(row.successor_update_email_id===null||row.successor_update_email_id===row.id)
    &&(row.successor_update_email_id!==null||['successor_booking_id','successor_link_kind','successor_generation_id','successor_email_blind_index'].every(k=>row[k]===null)),
    'booking_successor_projection_invalid');
}
function inspectRow(row,ctx) {
  validateRow(row);
  if(row.email_encrypted===null) {
    return {status:normalizeEmail(row.email)!==null?'legacyPlaintextOnly':'sourceIncomplete'};
  }
  const cipher=keyring.classifyCiphertext(row.email_encrypted);
  if(cipher.format!=='v2'||!cipher.wellFormed)return {status:'ciphertextInvalid'};
  if(cipher.keyId!==ctx.proof.contactKeyId)return {status:'nonCurrentCiphertext'};
  let value;
  try {
    value=keyring.decryptValue(row.email_encrypted,{
      purpose:'contact',table:'booking_link_update_emails',column:'email_encrypted',rowId:row.booking_id,
    },ctx.pinned);
  }catch(_){return {status:'ciphertextInvalid'};}
  if(typeof value!=='string'||normalizeEmail(value)!==value)return {status:'sourceInvalid'};
  const pair=ctx.pairs.indexPair('contact-email','email',value);
  const digest=pair.candidate.index;
  if(pair.candidate.generationId!==ctx.proof.candidateGenerationId||typeof digest!=='string'||!HMAC.test(digest))
    return {status:'candidateInvalid'};
  // Count authenticated ciphertext equality collisions even when old
  // non-null roots disagree. Digest stays internal and never gets written
  // for a mismatching source.
  const scopeDigest=`${row.booking_id}:${row.link_kind}:${digest}`;
  if(row.email!==null&&normalizeEmail(row.email)!==value)return {status:'plaintextMismatch',scopeDigest};
  if(!equalDigest(pair.legacy.index,row.email_blind_index))return {status:'legacyRootMismatch',scopeDigest};
  if(row.successor_update_email_id===null)return {status:'missingSuccessor',scopeDigest,
    candidate:{generationId:ctx.proof.candidateGenerationId,emailIndex:digest}};
  if(row.successor_booking_id!==row.booking_id||row.successor_link_kind!==row.link_kind)
    return {status:'successorScopeMismatch',scopeDigest};
  if(row.successor_generation_id!==ctx.proof.candidateGenerationId)return {status:'successorGenerationMismatch',scopeDigest};
  if(!equalDigest(row.successor_email_blind_index,digest))return {status:'successorIndexMismatch',scopeDigest};
  return {status:'verified',scopeDigest};
}
const currentStatuses=new Set(['missingSuccessor','verified','successorScopeMismatch','successorGenerationMismatch','successorIndexMismatch']);
const GUARDS=`SELECT
  current_setting('session_replication_role')='origin' AS normal_trigger_role,
  EXISTS(SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid='public.booking_link_update_emails'::regclass
    AND tgname='trg_booking_update_email_successor_invalidate' AND tgfoid='public.invalidate_booking_update_email_successor()'::regprocedure
    AND NOT tgisinternal AND tgenabled IN ('O','A')) AS invalidation_trigger,
  EXISTS(SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid='public.booking_update_email_successor_indexes'::regclass
    AND tgname='trg_booking_update_email_successor_guard' AND tgfoid='public.guard_booking_update_email_successor()'::regprocedure
    AND NOT tgisinternal AND tgenabled IN ('O','A')) AS sidecar_guard_trigger,
  EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='public.booking_update_email_successor_indexes'::regclass
    AND confrelid='public.booking_link_update_emails'::regclass AND contype='f' AND convalidated AND confdeltype='c') AS cascade_fk,
  EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='public.booking_link_update_emails'::regclass
    AND confrelid='public.booking_requests'::regclass AND contype='f' AND convalidated AND confdeltype='c') AS booking_fk,
  EXISTS(SELECT 1 FROM pg_catalog.pg_index i WHERE i.indrelid='public.booking_update_email_successor_indexes'::regclass
    AND i.indisprimary AND i.indisunique AND i.indisvalid AND i.indisready AND i.indnatts=1 AND i.indnkeyatts=1
    AND pg_catalog.pg_get_indexdef(i.indexrelid,1,true)='update_email_id') AS sidecar_owner_pk,
  EXISTS(SELECT 1 FROM pg_catalog.pg_index i WHERE i.indrelid='public.booking_link_update_emails'::regclass
    AND i.indisprimary AND i.indisunique AND i.indisvalid AND i.indisready AND i.indnatts=1 AND i.indnkeyatts=1
    AND pg_catalog.pg_get_indexdef(i.indexrelid,1,true)='id') AS source_pk,
  EXISTS(SELECT 1 FROM pg_catalog.pg_constraint c JOIN pg_catalog.pg_index i ON i.indexrelid=c.conindid
    WHERE c.conrelid='public.booking_link_update_emails'::regclass AND c.contype='u' AND c.convalidated
      AND i.indisunique AND i.indisvalid AND i.indisready AND i.indnatts=3 AND i.indnkeyatts=3 AND i.indpred IS NULL
      AND pg_catalog.pg_get_indexdef(i.indexrelid,1,true)='booking_id'
      AND pg_catalog.pg_get_indexdef(i.indexrelid,2,true)='link_kind'
      AND pg_catalog.pg_get_indexdef(i.indexrelid,3,true)='email') AS plaintext_scope_unique,
  EXISTS(SELECT 1 FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid=i.indexrelid
    WHERE c.relname='idx_booking_link_update_emails_blind' AND i.indrelid='public.booking_link_update_emails'::regclass
      AND i.indisunique AND i.indisvalid AND i.indisready AND i.indnatts=3 AND i.indnkeyatts=3
      AND pg_catalog.pg_get_indexdef(i.indexrelid,1,true)='booking_id'
      AND pg_catalog.pg_get_indexdef(i.indexrelid,2,true)='link_kind'
      AND pg_catalog.pg_get_indexdef(i.indexrelid,3,true)='email_blind_index'
      AND regexp_replace(pg_catalog.pg_get_expr(i.indpred,i.indrelid),'[[:space:]()]','','g')='email_blind_indexISNOTNULL') AS legacy_scope_unique,
  EXISTS(SELECT 1 FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid=i.indexrelid
    WHERE c.relname='uq_booking_update_email_successor_scope' AND i.indrelid='public.booking_update_email_successor_indexes'::regclass
      AND i.indisunique AND i.indisvalid AND i.indisready AND i.indnatts=4 AND i.indnkeyatts=4 AND i.indpred IS NULL
      AND pg_catalog.pg_get_indexdef(i.indexrelid,1,true)='booking_id'
      AND pg_catalog.pg_get_indexdef(i.indexrelid,2,true)='link_kind'
      AND pg_catalog.pg_get_indexdef(i.indexrelid,3,true)='generation_id'
      AND pg_catalog.pg_get_indexdef(i.indexrelid,4,true)='email_blind_index') AS successor_scope_unique,
  (SELECT COUNT(*) FROM pg_catalog.pg_index i WHERE i.indrelid='public.booking_update_email_successor_indexes'::regclass AND i.indisunique)=2
    AS no_extra_sidecar_unique`;
const GUARD_FIELDS=['normal_trigger_role','invalidation_trigger','sidecar_guard_trigger','cascade_fk','booking_fk','sidecar_owner_pk',
  'source_pk','plaintext_scope_unique','legacy_scope_unique','successor_scope_unique','no_extra_sidecar_unique'];
async function guardState(client) {
  const {rows}=await client.query(GUARDS);
  check(rows.length===1&&GUARD_FIELDS.every(k=>typeof rows[0][k]==='boolean'),'booking_successor_schema_guards_unavailable');
  return Object.fromEntries(GUARD_FIELDS.map(k=>[k,rows[0][k]]));
}
function limits({batchSize=250,maxBatches=100}={}) {
  check(Number.isSafeInteger(batchSize)&&batchSize>=1&&batchSize<=1000&&Number.isSafeInteger(maxBatches)&&maxBatches>=1&&maxBatches<=200,
    'booking_successor_bounds_invalid');
  return {batchSize,maxBatches};
}
async function prove(pool,ctx,expected,options) {
  expectedProof(ctx,expected);
  const {batchSize,maxBatches}=limits(options);
  let client,open=false;
  try{
    client=await pool.connect();await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');open=true;
    const guards=await guardState(client);
    const {rows:totals}=await client.query(`SELECT
      (SELECT COUNT(*) FROM public.booking_link_update_emails)::text AS all_rows,
      (SELECT COUNT(*) FROM public.booking_update_email_successor_indexes)::text AS sidecar_rows,
      (SELECT COUNT(*) FROM public.booking_link_update_emails WHERE email IS NOT NULL)::text AS plaintext_rows`);
    check(totals.length===1,'booking_successor_count_invalid');
    const all=count(totals[0].all_rows),sidecars=count(totals[0].sidecar_rows),plain=count(totals[0].plaintext_rows);
    check(sidecars<=all&&plain<=all,'booking_successor_census_inconsistent');
    let scanned=0n,sideSeen=0n,plainSeen=0n,current=0n,verified=0n,conflictGroups=0n,conflictRows=0n;
    let cursor=null,batches=0,exhausted=false;
    const tallies=Object.create(null),scopeDigests=new Map();
    while(batches<maxBatches) {
      const {rows}=await client.query(`SELECT ${SELECT_COLUMNS} FROM public.booking_link_update_emails u
        LEFT JOIN public.booking_update_email_successor_indexes s ON s.update_email_id=u.id
        WHERE ($1::uuid IS NULL OR u.id>$1::uuid) ORDER BY u.id LIMIT $2`,[cursor,batchSize]);
      check(Array.isArray(rows)&&rows.length<=batchSize,'booking_successor_census_unavailable');batches++;
      for(const row of rows) {
        validateRow(row);check(!cursor||row.id>cursor,'booking_successor_census_inconsistent');cursor=row.id;scanned++;
        if(row.email!==null)plainSeen++;if(row.successor_update_email_id!==null)sideSeen++;
        const plan=inspectRow(row,ctx);
        tallies[plan.status]=(tallies[plan.status]||0n)+1n;
        if(currentStatuses.has(plan.status))current++;
        if(plan.status==='verified')verified++;
        if(plan.scopeDigest) {
          const prior=scopeDigests.get(plan.scopeDigest)||0;
          if(prior===1){conflictGroups++;conflictRows+=2n;}else if(prior>1)conflictRows++;
          scopeDigests.set(plan.scopeDigest,prior+1);
        }
      }
      check(scanned<=all&&sideSeen<=sidecars&&plainSeen<=plain,'booking_successor_census_inconsistent');
      if(rows.length<batchSize||scanned===all){exhausted=true;break;}
    }
    const censusComplete=exhausted&&scanned===all&&sideSeen===sidecars&&plainSeen===plain;
    const guardReady=Object.values(guards).every(Boolean);
    const currentRootComplete=guardReady&&censusComplete&&current===all&&conflictGroups===0n;
    const successorCoverageComplete=currentRootComplete&&verified===all&&sideSeen===verified;
    await client.query('COMMIT');open=false;
    return {version:VERSION,ready:false,writerCoverageComplete:false,successorReadsEnabled:false,
      sourceAssurance:'booking-id-aad-plus-exact-db-scope',historicalSubscriptionRoleAAD:false,
      censusComplete,guardReady,guards,currentRootComplete,successorCoverageComplete,
      counts:{all:all.toString(),scanned:scanned.toString(),legacyPlaintextPresent:plainSeen.toString(),
        currentRootVerified:current.toString(),successorVerified:verified.toString(),
        authenticatedScopeConflictGroups:conflictGroups.toString(),authenticatedScopeConflictRows:conflictRows.toString(),
        ...Object.fromEntries(Object.entries(tallies).map(([k,v])=>[k,v.toString()]))},keyProof:ctx.proof};
  }catch(_){
    if(open)await client.query('ROLLBACK').catch(()=>{});
    throw unavailable('booking_successor_census_failed');
  }finally{if(client)client.release();}
}
async function verifyBookingUpdateEmailSuccessor(pool,{env=process.env,expectedKeyProof,...options}={}) {
  check(activation.ownerProofEnabled===true,'booking_successor_proof_inactive');
  return prove(pool,contextFor(env,pinned=>generation.createBlindIndexGenerationContext({env:pinned})),expectedKeyProof,options);
}
function applyBookingUpdateEmailSuccessor(){throw unavailable('booking_successor_apply_inactive');}
async function insertMissingSynthetic(pool,row,ctx,expected) {
  expectedProof(ctx,expected);
  const prior=inspectRow(row,ctx);
  if(prior.status!=='missingSuccessor')return {inserted:0,concurrent:0,blocked:1};
  let client,open=false;
  try{
    client=await pool.connect();await client.query('BEGIN');open=true;
    check(Object.values(await guardState(client)).every(Boolean),'booking_successor_schema_guards_unavailable');
    // Parent-first lock blocks booking deletion and inserts/FK reparenting.
    // Lock all existing subscriptions for booking (both kinds) so a
    // concurrent scope move cannot slip through the historical conflict scan.
    const booking=await client.query('SELECT id FROM public.booking_requests WHERE id=$1::uuid FOR UPDATE',[row.booking_id]);
    if(booking.rows.length!==1){await client.query('COMMIT');open=false;return {inserted:0,concurrent:1,blocked:0};}
    const {rows}=await client.query(`SELECT ${SELECT_COLUMNS} FROM public.booking_link_update_emails u
      LEFT JOIN public.booking_update_email_successor_indexes s ON s.update_email_id=u.id
      WHERE u.booking_id=$1::uuid ORDER BY u.id LIMIT $2 FOR UPDATE OF u`,[row.booking_id,MAX_BOOKING_ROWS+1]);
    check(rows.length<=MAX_BOOKING_ROWS,'booking_successor_scope_too_large');
    const target=rows.find(r=>r.id===row.id);
    if(!target||!EXACT_SOURCE.every(k=>target[k]===row[k])) {
      await client.query('COMMIT');open=false;return {inserted:0,concurrent:1,blocked:0};
    }
    const seen=new Set();let targetPlan;
    for(const scoped of rows.filter(r=>r.link_kind===row.link_kind)) {
      const plan=inspectRow(scoped,ctx);
      check(['missingSuccessor','verified'].includes(plan.status)&&!seen.has(plan.scopeDigest),'booking_successor_scope_unverified');
      seen.add(plan.scopeDigest);
      if(scoped.id===row.id)targetPlan=plan;
    }
    if(targetPlan?.status==='verified'){await client.query('COMMIT');open=false;return {inserted:0,concurrent:1,blocked:0};}
    check(targetPlan?.status==='missingSuccessor','booking_successor_scope_unverified');
    const {candidate}=targetPlan;
    const result=await client.query(`INSERT INTO public.booking_update_email_successor_indexes
      (update_email_id,booking_id,link_kind,generation_id,email_blind_index)
      VALUES($1,$2,$3,$4,$5) ON CONFLICT(update_email_id) DO NOTHING`,
      [target.id,target.booking_id,target.link_kind,candidate.generationId,candidate.emailIndex]);
    check(result.rowCount===1,'booking_successor_cas_inconsistent');
    await client.query('COMMIT');open=false;return {inserted:1,concurrent:0,blocked:0};
  }catch(_){
    if(open)await client.query('ROLLBACK').catch(()=>{});
    return {inserted:0,concurrent:0,blocked:1};
  }finally{if(client)client.release();}
}
module.exports=Object.freeze({
  verifyBookingUpdateEmailSuccessor,applyBookingUpdateEmailSuccessor,
  ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({
    selectColumns:SELECT_COLUMNS,
    createSyntheticProof(env){check(env&&env!==process.env,'booking_successor_synthetic_env_required');return contextFor(env,generation.testOnly.createContext).proof;},
    prove(pool,{env,expectedKeyProof,...options}){check(env&&env!==process.env,'booking_successor_synthetic_env_required');return prove(pool,contextFor(env,generation.testOnly.createContext),expectedKeyProof,options);},
    insertMissing(pool,row,{env,expectedKeyProof}){check(env&&env!==process.env,'booking_successor_synthetic_env_required');return insertMissingSynthetic(pool,row,contextFor(env,generation.testOnly.createContext),expectedKeyProof);},
  })}:{}),
});
