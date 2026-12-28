'use strict';

// Existing plate ciphertext binds to owner UUID only, not unique vehicle
// BIGINT ID. Exact row/owner scope is independently verified in SQL.
const crypto=require('node:crypto');
const activation=require('./vehiclePlateSuccessorActivation');
const generation=require('./blindIndexGeneration');
const keyring=require('../utils/encryptionKeyring');
const {PLATE_CONTEXT,normalizePlateInput,plateLast4}=require('./phase2IdentityFields');
const {NORMALIZERS}=require('../utils/blindIndex');
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const HMAC=/^[a-f0-9]{64}$/;
const MAX_COUNT=9223372036854775807n;
const own=(o,k)=>Object.hasOwn(o,k);
function unavailable(code){const e=new Error('Vehicle plate successor unavailable');e.code=code;return e;}
function check(v,code='plate_successor_invalid'){if(!v)throw unavailable(code);}
function equalDigest(a,b){return typeof a==='string'&&typeof b==='string'&&HMAC.test(a)&&HMAC.test(b)&&crypto.timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));}
function vehicleId(id){
  check(typeof id==='string'&&/^(0|-?[1-9][0-9]{0,18})$/.test(id),'plate_successor_id_invalid');
  const value=BigInt(id);check(value>=-(1n<<63n)&&value<=(1n<<63n)-1n,'plate_successor_id_invalid');return value;
}
function count(v){check(typeof v==='string'&&/^\d{1,19}$/.test(v)&&BigInt(v)<=MAX_COUNT,'plate_successor_count_invalid');return BigInt(v);}
function contextFor(env,create){
  const pinned=Object.freeze(Object.fromEntries(['ENCRYPTION_KEY','OXSTEED_KEK','OXSTEED_DEK_KEYRING','OXSTEED_BLIND_INDEX_KEY',
    'OXSTEED_BLIND_INDEX_NEXT_KEY','OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID'].map(k=>[k,env[k]])));
  try{
    const status=keyring.keyringStatus(pinned);
    check(status.configured===true&&status.mode==='explicit-wrapped'&&status.kekSource==='OXSTEED_KEK'
      &&typeof status.activeKeyIds?.background==='string'&&status.activeKeyIds.background!==keyring.bootstrapKeyId('background'),'plate_successor_explicit_keys_required');
    keyring.validateKeyringOrThrow(pinned);const pairs=create(pinned);
    return Object.freeze({pinned,pairs,proof:Object.freeze({...pairs.keyProof(),backgroundKeyId:status.activeKeyIds.background,keyringMode:status.mode,kekSource:status.kekSource})});
  }catch(_){throw unavailable('plate_successor_explicit_keys_or_generation_required');}
}
function expectedProof(ctx,expected){
  check(expected&&typeof expected==='object'&&Object.keys(expected).length===Object.keys(ctx.proof).length,'plate_successor_key_continuity_required');
  for(const [k,v] of Object.entries(ctx.proof))check(own(expected,k)&&(k.endsWith('Probe')?equalDigest(v,expected[k]):v===expected[k]),'plate_successor_key_continuity_required');
}
const SOURCE_FIELDS=['id','user_id','owner_exists','plate','plate_encrypted','plate_blind_index','plate_last4','active','label'];
const FIELDS=[...SOURCE_FIELDS,'successor_vehicle_id','successor_owner_user_id','successor_generation_id','successor_plate_blind_index'];
const SELECT_COLUMNS=`b.id::text AS id,b.owner_user_id::text AS user_id,
  EXISTS(SELECT 1 FROM public.users u WHERE u.id=b.owner_user_id) AS owner_exists,
  b.plate,b.plate_encrypted,b.plate_blind_index,b.plate_last4,b.active,b.label,
  s.vehicle_id::text AS successor_vehicle_id,s.owner_user_id::text AS successor_owner_user_id,
  s.generation_id AS successor_generation_id,s.plate_blind_index AS successor_plate_blind_index`;
function validateRow(row){
  const nullableText=v=>v===null||typeof v==='string';
  check(row&&FIELDS.every(k=>own(row,k))&&typeof row.owner_exists==='boolean'
    &&(row.user_id===null||typeof row.user_id==='string'&&UUID.test(row.user_id))
    &&['plate','plate_encrypted','plate_blind_index','plate_last4'].every(k=>nullableText(row[k]))
    &&typeof row.active==='boolean'&&typeof row.label==='string'
    &&(row.successor_vehicle_id===null||row.successor_vehicle_id===row.id)
    &&(row.successor_vehicle_id!==null||['successor_owner_user_id','successor_generation_id','successor_plate_blind_index'].every(k=>row[k]===null)),
    'plate_successor_projection_invalid');
  vehicleId(row.id);
}
function knownLabelMirror(label,value){
  if(!value)return false;
  const normalized=NORMALIZERS.identifier(value);
  return label.includes(value)||Boolean(normalized&&NORMALIZERS.identifier(label).includes(normalized));
}
function inspectRow(row,ctx){
  validateRow(row);
  const absent=row.plate===null&&row.plate_encrypted===null&&row.plate_blind_index===null&&row.plate_last4===null;
  // Ownerless ops vehicles with no plate are legitimate absence. Do not
  // infer a plate from arbitrary labels or mark ownerless plate evidence safe.
  if(row.user_id===null)return {status:absent?(row.successor_vehicle_id===null?'absent':'orphanSuccessor'):'ownerlessPlateSource'};
  if(!row.owner_exists)return {status:'ownerUnavailable'};
  if(row.plate_encrypted===null){
    if(row.plate_blind_index!==null||row.plate_last4!==null)return {status:'orphanMetadata'};
    if(row.plate!==null){
      if(knownLabelMirror(row.label,normalizePlateInput(row.plate)))return {status:'possibleLabelMirror'};
      return {status:normalizePlateInput(row.plate)===null?'legacyBlank':'legacyOnly'};
    }
    return {status:row.successor_vehicle_id===null?'absent':'orphanSuccessor'};
  }
  if(row.plate_encrypted.length>4096)return {status:'ciphertextInvalid'};
  const cipher=keyring.classifyCiphertext(row.plate_encrypted);
  if(cipher.format!=='v2'||!cipher.wellFormed)return {status:'ciphertextInvalid'};
  if(cipher.keyId!==ctx.proof.backgroundKeyId)return {status:'nonCurrentCiphertext'};
  let value;
  try{value=keyring.decryptValue(row.plate_encrypted,{...PLATE_CONTEXT,rowId:row.user_id},ctx.pinned);}
  catch(_){return {status:'ciphertextInvalid'};}
  if(typeof value!=='string'||!value||normalizePlateInput(value)!==value||[...value].length>32)return {status:'sourceInvalid'};
  if(knownLabelMirror(row.label,value))return {status:'possibleLabelMirror'};
  if(row.plate!==null&&normalizePlateInput(row.plate)!==value)return {status:'legacyMismatch'};
  const last4=plateLast4(value);
  const pair=ctx.pairs.indexPair('vehicle-plate','identifier',value);
  if(pair.legacy.index===null||last4===null)return {status:'nonIndexable'};
  if(row.plate_last4!==last4)return {status:'last4Mismatch'};
  if(!equalDigest(pair.legacy.index,row.plate_blind_index))return {status:'legacyRootMismatch'};
  const candidate={generationId:ctx.proof.candidateGenerationId,index:pair.candidate.index};
  if(pair.candidate.generationId!==candidate.generationId||typeof candidate.index!=='string'||!HMAC.test(candidate.index))return {status:'candidateInvalid'};
  if(row.successor_vehicle_id===null)return {status:'missingSuccessor',candidate};
  if(row.successor_owner_user_id!==row.user_id)return {status:'successorOwnerMismatch'};
  if(row.successor_generation_id!==candidate.generationId)return {status:'successorGenerationMismatch'};
  if(!equalDigest(row.successor_plate_blind_index,candidate.index))return {status:'successorIndexMismatch'};
  return {status:'verified'};
}
const currentStatuses=new Set(['absent','orphanSuccessor','missingSuccessor','verified','successorOwnerMismatch','successorGenerationMismatch','successorIndexMismatch']);
const GUARDS=`SELECT
  current_setting('session_replication_role')='origin' AS normal_trigger_role,
  EXISTS(SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid='public.delivery_vehicles'::regclass AND tgname='trg_vehicle_plate_successor_invalidate'
    AND tgfoid='public.invalidate_vehicle_plate_successor()'::regprocedure AND NOT tgisinternal AND tgenabled IN ('O','A')) AS invalidation_trigger,
  EXISTS(SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid='public.vehicle_plate_successor_indexes'::regclass AND tgname='trg_vehicle_plate_successor_guard'
    AND tgfoid='public.guard_vehicle_plate_successor()'::regprocedure AND NOT tgisinternal AND tgenabled IN ('O','A')) AS sidecar_guard_trigger,
  EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='public.vehicle_plate_successor_indexes'::regclass
    AND confrelid='public.delivery_vehicles'::regclass AND contype='f' AND convalidated AND confdeltype='c') AS cascade_fk,
  EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid='public.delivery_vehicles'::regclass
    AND confrelid='public.users'::regclass AND contype='f' AND convalidated AND confdeltype='c'
    AND conkey=ARRAY[(SELECT attnum FROM pg_catalog.pg_attribute WHERE attrelid='public.delivery_vehicles'::regclass AND attname='owner_user_id')]::smallint[]) AS owner_fk,
  EXISTS(SELECT 1 FROM pg_catalog.pg_index i WHERE i.indrelid='public.vehicle_plate_successor_indexes'::regclass
    AND i.indisprimary AND i.indisunique AND i.indisvalid AND i.indisready AND i.indnatts=1 AND i.indnkeyatts=1
    AND pg_catalog.pg_get_indexdef(i.indexrelid,1,true)='vehicle_id') AS sidecar_pk,
  EXISTS(SELECT 1 FROM pg_catalog.pg_index i JOIN pg_catalog.pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
    WHERE i.indrelid='public.delivery_vehicles'::regclass AND i.indisprimary AND i.indisunique AND i.indisvalid AND i.indisready
    AND i.indnatts=1 AND i.indnkeyatts=1 AND a.attname='id' AND a.atttypid='bigint'::regtype) AS source_pk,
  EXISTS(SELECT 1 FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid=i.indexrelid
    WHERE c.relname='idx_delivery_vehicles_plate_blind_index' AND i.indrelid='public.delivery_vehicles'::regclass
    AND NOT i.indisunique AND i.indisvalid AND i.indisready AND i.indnatts=1 AND i.indnkeyatts=1
    AND pg_catalog.pg_get_indexdef(i.indexrelid,1,true)='plate_blind_index'
    AND regexp_replace(pg_catalog.pg_get_expr(i.indpred,i.indrelid),'[[:space:]()]','','g')='plate_blind_indexISNOTNULL') AS old_nonunique,
  EXISTS(SELECT 1 FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid=i.indexrelid
    WHERE c.relname='idx_vehicle_plate_successor_generation' AND i.indrelid='public.vehicle_plate_successor_indexes'::regclass
    AND NOT i.indisunique AND i.indisvalid AND i.indisready AND i.indnatts=2 AND i.indnkeyatts=2 AND i.indpred IS NULL
    AND pg_catalog.pg_get_indexdef(i.indexrelid,1,true)='generation_id' AND pg_catalog.pg_get_indexdef(i.indexrelid,2,true)='plate_blind_index') AS successor_nonunique,
  NOT EXISTS(SELECT 1 FROM pg_catalog.pg_index i WHERE i.indrelid='public.vehicle_plate_successor_indexes'::regclass AND i.indisunique AND NOT i.indisprimary)
    AS no_extra_sidecar_unique`;
const GUARD_FIELDS=['normal_trigger_role','invalidation_trigger','sidecar_guard_trigger','cascade_fk','owner_fk','sidecar_pk','source_pk','old_nonunique','successor_nonunique','no_extra_sidecar_unique'];
async function guardState(client){
  const {rows}=await client.query(GUARDS);
  check(rows.length===1&&GUARD_FIELDS.every(k=>typeof rows[0][k]==='boolean'),'plate_successor_schema_guards_unavailable');
  return Object.fromEntries(GUARD_FIELDS.map(k=>[k,rows[0][k]]));
}
function bounds({batchSize=250,maxBatches=100}={}){
  check(Number.isSafeInteger(batchSize)&&batchSize>=1&&batchSize<=1000&&Number.isSafeInteger(maxBatches)&&maxBatches>=1&&maxBatches<=200,'plate_successor_bounds_invalid');
  return {batchSize,maxBatches};
}
async function prove(pool,ctx,expected,options){
  expectedProof(ctx,expected);const {batchSize,maxBatches}=bounds(options);
  let client,open=false;
  try{
    client=await pool.connect();await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');open=true;
    await client.query('SET LOCAL row_security = off');
    const guards=await guardState(client);
    const {rows:totals}=await client.query(`SELECT (SELECT COUNT(*) FROM public.delivery_vehicles)::text AS all_rows,
      (SELECT COUNT(*) FROM public.vehicle_plate_successor_indexes)::text AS sidecar_rows`);
    check(totals.length===1,'plate_successor_count_invalid');
    const all=count(totals[0].all_rows),sidecars=count(totals[0].sidecar_rows);check(sidecars<=all,'plate_successor_census_inconsistent');
    let scanned=0n,sideSeen=0n,current=0n,verified=0n,absent=0n,ownerless=0n,inactive=0n,legacy=0n;
    let cursor=null,batches=0,exhausted=false;const tallies=Object.create(null);
    while(batches<maxBatches){
      const {rows}=await client.query(`SELECT ${SELECT_COLUMNS} FROM public.delivery_vehicles b
        LEFT JOIN public.vehicle_plate_successor_indexes s ON s.vehicle_id=b.id
        WHERE ($1::bigint IS NULL OR b.id>$1::bigint) ORDER BY b.id LIMIT $2`,[cursor,batchSize]);
      check(Array.isArray(rows)&&rows.length<=batchSize,'plate_successor_census_unavailable');batches++;
      for(const row of rows){
        validateRow(row);check(cursor===null||vehicleId(row.id)>vehicleId(cursor),'plate_successor_census_inconsistent');cursor=row.id;scanned++;
        if(row.user_id===null)ownerless++;if(row.active!==true)inactive++;if(row.plate!==null)legacy++;
        if(row.successor_vehicle_id!==null)sideSeen++;
        const {status}=inspectRow(row,ctx);tallies[status]=(tallies[status]||0n)+1n;
        if(currentStatuses.has(status))current++;if(status==='verified')verified++;if(status==='absent')absent++;
      }
      check(scanned<=all&&sideSeen<=sidecars,'plate_successor_census_inconsistent');
      if(rows.length<batchSize||scanned===all){exhausted=true;break;}
    }
    const censusComplete=exhausted&&scanned===all&&sideSeen===sidecars,guardReady=Object.values(guards).every(Boolean);
    const currentRootComplete=guardReady&&censusComplete&&current===all;
    const successorCoverageComplete=currentRootComplete&&verified+absent===all&&sideSeen===verified;
    await client.query('COMMIT');open=false;
    return {version:'vehicle-plate-successor-v1',ready:false,writerCoverageComplete:false,successorReadsEnabled:false,
      sourceAssurance:'owner-id-aad-plus-current-db-vehicle',sameOwnerTransplantDetectable:false,labelScan:'known-plate-only',arbitraryLabelCoverage:false,censusComplete,guardReady,guards,
      currentRootComplete,successorCoverageComplete,
      counts:{all:all.toString(),scanned:scanned.toString(),ownerlessSeen:ownerless.toString(),inactiveSeen:inactive.toString(),
        legacyPresent:legacy.toString(),currentRootOrAbsent:current.toString(),successorVerified:verified.toString(),
        ...Object.fromEntries(Object.entries(tallies).map(([k,v])=>[k,v.toString()]))},keyProof:ctx.proof};
  }catch(_){if(open)await client.query('ROLLBACK').catch(()=>{});throw unavailable('plate_successor_census_failed');}
  finally{if(client)client.release();}
}
async function verifyVehiclePlateSuccessor(pool,{env=process.env,expectedKeyProof,...options}={}){
  check(activation.ownerProofEnabled===true,'plate_successor_proof_inactive');
  return prove(pool,contextFor(env,pinned=>generation.createBlindIndexGenerationContext({env:pinned})),expectedKeyProof,options);
}
function applyVehiclePlateSuccessor(){throw unavailable('plate_successor_apply_inactive');}
async function insertMissingSynthetic(pool,row,ctx,expected){
  expectedProof(ctx,expected);const prior=inspectRow(row,ctx);if(prior.status!=='missingSuccessor')return {inserted:0,concurrent:0,blocked:1};
  let client,open=false;
  try{
    client=await pool.connect();await client.query('BEGIN');open=true;await client.query('SET LOCAL row_security = off');
    check(Object.values(await guardState(client)).every(Boolean),'plate_successor_schema_guards_unavailable');
    // Exact vehicle row lock fences owner transfer, lifecycle, label and source.
    const {rows}=await client.query(`SELECT ${SELECT_COLUMNS} FROM public.delivery_vehicles b
      LEFT JOIN public.vehicle_plate_successor_indexes s ON s.vehicle_id=b.id WHERE b.id=$1::bigint FOR UPDATE OF b`,[row.id]);
    if(rows.length!==1||!SOURCE_FIELDS.every(k=>rows[0][k]===row[k])){
      await client.query('COMMIT');open=false;return {inserted:0,concurrent:1,blocked:0};
    }
    const plan=inspectRow(rows[0],ctx);
    if(plan.status==='verified'){await client.query('COMMIT');open=false;return {inserted:0,concurrent:1,blocked:0};}
    check(plan.status==='missingSuccessor','plate_successor_source_unverified');
    const {candidate}=plan;
    const result=await client.query(`INSERT INTO public.vehicle_plate_successor_indexes
      (vehicle_id,owner_user_id,generation_id,plate_blind_index) VALUES($1,$2,$3,$4) ON CONFLICT(vehicle_id) DO NOTHING`,
      [row.id,row.user_id,candidate.generationId,candidate.index]);
    check(result.rowCount===1,'plate_successor_cas_inconsistent');
    await client.query('COMMIT');open=false;return {inserted:1,concurrent:0,blocked:0};
  }catch(_){if(open)await client.query('ROLLBACK').catch(()=>{});return {inserted:0,concurrent:0,blocked:1};}
  finally{if(client)client.release();}
}
module.exports=Object.freeze({
  verifyVehiclePlateSuccessor,applyVehiclePlateSuccessor,
  ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({
    selectColumns:SELECT_COLUMNS,
    createSyntheticProof(env){check(env&&env!==process.env,'plate_successor_synthetic_env_required');return contextFor(env,generation.testOnly.createContext).proof;},
    prove(pool,{env,expectedKeyProof,...options}){check(env&&env!==process.env,'plate_successor_synthetic_env_required');return prove(pool,contextFor(env,generation.testOnly.createContext),expectedKeyProof,options);},
    insertMissing(pool,row,{env,expectedKeyProof}){check(env&&env!==process.env,'plate_successor_synthetic_env_required');return insertMissingSynthetic(pool,row,contextFor(env,generation.testOnly.createContext),expectedKeyProof);},
  })}:{}),
});
