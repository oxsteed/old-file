'use strict';

// Business tax ID ciphertext binds to the SERIAL business ID. Owner UUID
// is independently verified DB scope, not historical owner-bound AAD.
const crypto=require('node:crypto');
const activation=require('./businessEinSuccessorActivation');
const generation=require('./blindIndexGeneration');
const keyring=require('../utils/encryptionKeyring');
const {EIN_CONTEXT,normalizeEinInput,einValidationError}=require('./businessEin');
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const HMAC=/^[a-f0-9]{64}$/;
const MAX_COUNT=9223372036854775807n;
const own=(o,k)=>Object.hasOwn(o,k);
function unavailable(code){const e=new Error('Business EIN successor unavailable');e.code=code;return e;}
function check(v,code='ein_successor_invalid'){if(!v)throw unavailable(code);}
function equalDigest(a,b){return typeof a==='string'&&typeof b==='string'&&HMAC.test(a)&&HMAC.test(b)&&crypto.timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));}
function businessId(id){
  check(typeof id==='string'&&/^(0|-?[1-9][0-9]{0,9})$/.test(id),'ein_successor_id_invalid');
  const value=BigInt(id);check(value>=-2147483648n&&value<=2147483647n,'ein_successor_id_invalid');return value;
}
function count(v){check(typeof v==='string'&&/^\d{1,19}$/.test(v)&&BigInt(v)<=MAX_COUNT,'ein_successor_count_invalid');return BigInt(v);}
function contextFor(env,create){
  const pinned=Object.freeze(Object.fromEntries(['ENCRYPTION_KEY','OXSTEED_KEK','OXSTEED_DEK_KEYRING','OXSTEED_BLIND_INDEX_KEY',
    'OXSTEED_BLIND_INDEX_NEXT_KEY','OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID'].map(k=>[k,env[k]])));
  try{
    const status=keyring.keyringStatus(pinned);
    check(status.configured===true&&status.mode==='explicit-wrapped'&&status.kekSource==='OXSTEED_KEK'
      &&typeof status.activeKeyIds?.tax==='string'&&status.activeKeyIds.tax!==keyring.bootstrapKeyId('tax'),'ein_successor_explicit_keys_required');
    keyring.validateKeyringOrThrow(pinned);const pairs=create(pinned);
    return Object.freeze({pinned,pairs,proof:Object.freeze({...pairs.keyProof(),taxKeyId:status.activeKeyIds.tax,keyringMode:status.mode,kekSource:status.kekSource})});
  }catch(_){throw unavailable('ein_successor_explicit_keys_or_generation_required');}
}
function expectedProof(ctx,expected){
  check(expected&&typeof expected==='object'&&Object.keys(expected).length===Object.keys(ctx.proof).length,'ein_successor_key_continuity_required');
  for(const [k,v] of Object.entries(ctx.proof))check(own(expected,k)&&(k.endsWith('Probe')?equalDigest(v,expected[k]):v===expected[k]),'ein_successor_key_continuity_required');
}
const SOURCE_FIELDS=['id','user_id','owner_exists','ein','ein_encrypted','ein_blind_index','ein_last4','is_active','deleted_at_exact'];
const FIELDS=[...SOURCE_FIELDS,'successor_business_id','successor_owner_user_id','successor_generation_id','successor_ein_blind_index'];
const SELECT_COLUMNS=`b.id::text AS id,b.user_id::text AS user_id,
  EXISTS(SELECT 1 FROM public.users u WHERE u.id=b.user_id) AS owner_exists,
  b.ein,b.ein_encrypted,b.ein_blind_index,b.ein_last4,b.is_active,b.deleted_at::text AS deleted_at_exact,
  s.business_id::text AS successor_business_id,s.owner_user_id::text AS successor_owner_user_id,
  s.generation_id AS successor_generation_id,s.ein_blind_index AS successor_ein_blind_index`;
function validateRow(row){
  const nullableText=v=>v===null||typeof v==='string';
  check(row&&FIELDS.every(k=>own(row,k))&&typeof row.owner_exists==='boolean'
    &&(row.user_id===null||typeof row.user_id==='string'&&UUID.test(row.user_id))
    &&['ein','ein_encrypted','ein_blind_index','ein_last4','deleted_at_exact'].every(k=>nullableText(row[k]))
    &&(row.is_active===null||typeof row.is_active==='boolean')
    &&(row.successor_business_id===null||row.successor_business_id===row.id)
    &&(row.successor_business_id!==null||['successor_owner_user_id','successor_generation_id','successor_ein_blind_index'].every(k=>row[k]===null)),
    'ein_successor_projection_invalid');
  businessId(row.id);
}
function inspectRow(row,ctx){
  validateRow(row);
  if(!row.user_id||!row.owner_exists)return {status:'ownerUnavailable'};
  if(row.ein_encrypted===null){
    if(row.ein_blind_index!==null||row.ein_last4!==null)return {status:'orphanMetadata'};
    if(row.ein!==null)return {status:normalizeEinInput(row.ein)===null?'legacyBlank':'legacyOnly'};
    return {status:row.successor_business_id===null?'absent':'orphanSuccessor'};
  }
  const cipher=keyring.classifyCiphertext(row.ein_encrypted);
  if(cipher.format!=='v2'||!cipher.wellFormed)return {status:'ciphertextInvalid'};
  if(cipher.keyId!==ctx.proof.taxKeyId)return {status:'nonCurrentCiphertext'};
  let value;
  try{value=keyring.decryptValue(row.ein_encrypted,{...EIN_CONTEXT,rowId:row.id},ctx.pinned);}
  catch(_){return {status:'ciphertextInvalid'};}
  if(typeof value!=='string'||normalizeEinInput(value)!==value||einValidationError(value))return {status:'sourceInvalid'};
  if(row.ein!==null&&normalizeEinInput(row.ein)!==value)return {status:'legacyMismatch'};
  const last4=value.replace(/[^a-zA-Z0-9]/g,'').slice(-4);
  if(row.ein_last4!==last4)return {status:'last4Mismatch'};
  const pair=ctx.pairs.indexPair('identity-tax','identifier',value);
  if(!equalDigest(pair.legacy.index,row.ein_blind_index))return {status:'legacyRootMismatch'};
  const candidate={generationId:ctx.proof.candidateGenerationId,index:pair.candidate.index};
  if(pair.candidate.generationId!==candidate.generationId||typeof candidate.index!=='string'||!HMAC.test(candidate.index))return {status:'candidateInvalid'};
  if(row.successor_business_id===null)return {status:'missingSuccessor',candidate};
  if(row.successor_owner_user_id!==row.user_id)return {status:'successorOwnerMismatch'};
  if(row.successor_generation_id!==candidate.generationId)return {status:'successorGenerationMismatch'};
  if(!equalDigest(row.successor_ein_blind_index,candidate.index))return {status:'successorIndexMismatch'};
  return {status:'verified'};
}
const currentStatuses=new Set(['absent','orphanSuccessor','missingSuccessor','verified','successorOwnerMismatch','successorGenerationMismatch','successorIndexMismatch']);
const GUARDS=`SELECT
  current_setting('session_replication_role')='origin' AS normal_trigger_role,
  EXISTS(SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid='public.businesses'::regclass AND tgname='trg_business_ein_successor_invalidate'
    AND tgfoid='public.invalidate_business_ein_successor()'::regprocedure AND NOT tgisinternal AND tgenabled IN ('O','A')) AS invalidation_trigger,
  EXISTS(SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid='public.business_ein_successor_indexes'::regclass AND tgname='trg_business_ein_successor_guard'
    AND tgfoid='public.guard_business_ein_successor()'::regprocedure AND NOT tgisinternal AND tgenabled IN ('O','A')) AS sidecar_guard_trigger,
  EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='public.business_ein_successor_indexes'::regclass
    AND confrelid='public.businesses'::regclass AND contype='f' AND convalidated AND confdeltype='c') AS cascade_fk,
  EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='public.businesses'::regclass
    AND confrelid='public.users'::regclass AND contype='f' AND convalidated AND confdeltype='c'
    AND conkey=ARRAY[(SELECT attnum FROM pg_catalog.pg_attribute WHERE attrelid='public.businesses'::regclass AND attname='user_id')]::smallint[]) AS owner_fk,
  EXISTS(SELECT 1 FROM pg_catalog.pg_index i WHERE i.indrelid='public.business_ein_successor_indexes'::regclass
    AND i.indisprimary AND i.indisunique AND i.indisvalid AND i.indisready AND i.indnatts=1 AND i.indnkeyatts=1
    AND pg_catalog.pg_get_indexdef(i.indexrelid,1,true)='business_id') AS sidecar_pk,
  EXISTS(SELECT 1 FROM pg_catalog.pg_index i JOIN pg_catalog.pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
    WHERE i.indrelid='public.businesses'::regclass AND i.indisprimary AND i.indisunique AND i.indisvalid AND i.indisready
    AND i.indnatts=1 AND i.indnkeyatts=1 AND a.attname='id' AND a.atttypid='integer'::regtype) AS source_pk,
  EXISTS(SELECT 1 FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid=i.indexrelid
    WHERE c.relname='idx_businesses_ein_blind_index' AND i.indrelid='public.businesses'::regclass
    AND NOT i.indisunique AND i.indisvalid AND i.indisready AND i.indnatts=1 AND i.indnkeyatts=1
    AND pg_catalog.pg_get_indexdef(i.indexrelid,1,true)='ein_blind_index'
    AND regexp_replace(pg_catalog.pg_get_expr(i.indpred,i.indrelid),'[[:space:]()]','','g')='ein_blind_indexISNOTNULL') AS old_nonunique,
  EXISTS(SELECT 1 FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid=i.indexrelid
    WHERE c.relname='idx_business_ein_successor_generation' AND i.indrelid='public.business_ein_successor_indexes'::regclass
    AND NOT i.indisunique AND i.indisvalid AND i.indisready AND i.indnatts=2 AND i.indnkeyatts=2 AND i.indpred IS NULL
    AND pg_catalog.pg_get_indexdef(i.indexrelid,1,true)='generation_id' AND pg_catalog.pg_get_indexdef(i.indexrelid,2,true)='ein_blind_index') AS successor_nonunique,
  NOT EXISTS(SELECT 1 FROM pg_catalog.pg_index i WHERE i.indrelid='public.business_ein_successor_indexes'::regclass AND i.indisunique AND NOT i.indisprimary)
    AS no_extra_sidecar_unique`;
const GUARD_FIELDS=['normal_trigger_role','invalidation_trigger','sidecar_guard_trigger','cascade_fk','owner_fk','sidecar_pk','source_pk','old_nonunique','successor_nonunique','no_extra_sidecar_unique'];
async function guardState(client){
  const {rows}=await client.query(GUARDS);
  check(rows.length===1&&GUARD_FIELDS.every(k=>typeof rows[0][k]==='boolean'),'ein_successor_schema_guards_unavailable');
  return Object.fromEntries(GUARD_FIELDS.map(k=>[k,rows[0][k]]));
}
function bounds({batchSize=250,maxBatches=100}={}){
  check(Number.isSafeInteger(batchSize)&&batchSize>=1&&batchSize<=1000&&Number.isSafeInteger(maxBatches)&&maxBatches>=1&&maxBatches<=200,'ein_successor_bounds_invalid');
  return {batchSize,maxBatches};
}
async function prove(pool,ctx,expected,options){
  expectedProof(ctx,expected);const {batchSize,maxBatches}=bounds(options);
  let client,open=false;
  try{
    client=await pool.connect();await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');open=true;
    await client.query('SET LOCAL row_security = off');
    const guards=await guardState(client);
    const {rows:totals}=await client.query(`SELECT (SELECT COUNT(*) FROM public.businesses)::text AS all_rows,
      (SELECT COUNT(*) FROM public.business_ein_successor_indexes)::text AS sidecar_rows`);
    check(totals.length===1,'ein_successor_count_invalid');
    const all=count(totals[0].all_rows),sidecars=count(totals[0].sidecar_rows);check(sidecars<=all,'ein_successor_census_inconsistent');
    let scanned=0n,sideSeen=0n,current=0n,verified=0n,absent=0n,deleted=0n,inactive=0n,legacy=0n;
    let cursor=null,batches=0,exhausted=false;const tallies=Object.create(null);
    while(batches<maxBatches){
      const {rows}=await client.query(`SELECT ${SELECT_COLUMNS} FROM public.businesses b
        LEFT JOIN public.business_ein_successor_indexes s ON s.business_id=b.id
        WHERE ($1::int IS NULL OR b.id>$1::int) ORDER BY b.id LIMIT $2`,[cursor,batchSize]);
      check(Array.isArray(rows)&&rows.length<=batchSize,'ein_successor_census_unavailable');batches++;
      for(const row of rows){
        validateRow(row);check(cursor===null||businessId(row.id)>businessId(cursor),'ein_successor_census_inconsistent');cursor=row.id;scanned++;
        if(row.deleted_at_exact!==null)deleted++;if(row.is_active!==true)inactive++;if(row.ein!==null)legacy++;
        if(row.successor_business_id!==null)sideSeen++;
        const {status}=inspectRow(row,ctx);tallies[status]=(tallies[status]||0n)+1n;
        if(currentStatuses.has(status))current++;if(status==='verified')verified++;if(status==='absent')absent++;
      }
      check(scanned<=all&&sideSeen<=sidecars,'ein_successor_census_inconsistent');
      if(rows.length<batchSize||scanned===all){exhausted=true;break;}
    }
    const censusComplete=exhausted&&scanned===all&&sideSeen===sidecars,guardReady=Object.values(guards).every(Boolean);
    const currentRootComplete=guardReady&&censusComplete&&current===all;
    const successorCoverageComplete=currentRootComplete&&verified+absent===all&&sideSeen===verified;
    await client.query('COMMIT');open=false;
    return {version:'business-ein-successor-v1',ready:false,writerCoverageComplete:false,successorReadsEnabled:false,
      sourceAssurance:'business-id-aad-plus-current-db-owner',historicalOwnerAAD:false,censusComplete,guardReady,guards,
      currentRootComplete,successorCoverageComplete,
      counts:{all:all.toString(),scanned:scanned.toString(),deletedSeen:deleted.toString(),inactiveSeen:inactive.toString(),
        legacyPresent:legacy.toString(),currentRootOrAbsent:current.toString(),successorVerified:verified.toString(),
        ...Object.fromEntries(Object.entries(tallies).map(([k,v])=>[k,v.toString()]))},keyProof:ctx.proof};
  }catch(_){if(open)await client.query('ROLLBACK').catch(()=>{});throw unavailable('ein_successor_census_failed');}
  finally{if(client)client.release();}
}
async function verifyBusinessEinSuccessor(pool,{env=process.env,expectedKeyProof,...options}={}){
  check(activation.ownerProofEnabled===true,'ein_successor_proof_inactive');
  return prove(pool,contextFor(env,pinned=>generation.createBlindIndexGenerationContext({env:pinned})),expectedKeyProof,options);
}
function applyBusinessEinSuccessor(){throw unavailable('ein_successor_apply_inactive');}
async function insertMissingSynthetic(pool,row,ctx,expected){
  expectedProof(ctx,expected);const prior=inspectRow(row,ctx);if(prior.status!=='missingSuccessor')return {inserted:0,concurrent:0,blocked:1};
  let client,open=false;
  try{
    client=await pool.connect();await client.query('BEGIN');open=true;await client.query('SET LOCAL row_security = off');
    check(Object.values(await guardState(client)).every(Boolean),'ein_successor_schema_guards_unavailable');
    // Parent row lock fences owner transfer, lifecycle and canonical source.
    const {rows}=await client.query(`SELECT ${SELECT_COLUMNS} FROM public.businesses b
      LEFT JOIN public.business_ein_successor_indexes s ON s.business_id=b.id WHERE b.id=$1::int FOR UPDATE OF b`,[row.id]);
    if(rows.length!==1||!SOURCE_FIELDS.every(k=>rows[0][k]===row[k])){
      await client.query('COMMIT');open=false;return {inserted:0,concurrent:1,blocked:0};
    }
    const plan=inspectRow(rows[0],ctx);
    if(plan.status==='verified'){await client.query('COMMIT');open=false;return {inserted:0,concurrent:1,blocked:0};}
    check(plan.status==='missingSuccessor','ein_successor_source_unverified');
    const {candidate}=plan;
    const result=await client.query(`INSERT INTO public.business_ein_successor_indexes
      (business_id,owner_user_id,generation_id,ein_blind_index) VALUES($1,$2,$3,$4) ON CONFLICT(business_id) DO NOTHING`,
      [row.id,row.user_id,candidate.generationId,candidate.index]);
    check(result.rowCount===1,'ein_successor_cas_inconsistent');
    await client.query('COMMIT');open=false;return {inserted:1,concurrent:0,blocked:0};
  }catch(_){if(open)await client.query('ROLLBACK').catch(()=>{});return {inserted:0,concurrent:0,blocked:1};}
  finally{if(client)client.release();}
}
module.exports=Object.freeze({
  verifyBusinessEinSuccessor,applyBusinessEinSuccessor,
  ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({
    selectColumns:SELECT_COLUMNS,
    createSyntheticProof(env){check(env&&env!==process.env,'ein_successor_synthetic_env_required');return contextFor(env,generation.testOnly.createContext).proof;},
    prove(pool,{env,expectedKeyProof,...options}){check(env&&env!==process.env,'ein_successor_synthetic_env_required');return prove(pool,contextFor(env,generation.testOnly.createContext),expectedKeyProof,options);},
    insertMissing(pool,row,{env,expectedKeyProof}){check(env&&env!==process.env,'ein_successor_synthetic_env_required');return insertMissingSynthetic(pool,row,contextFor(env,generation.testOnly.createContext),expectedKeyProof);},
  })}:{}),
});
