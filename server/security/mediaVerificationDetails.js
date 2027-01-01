'use strict';

/**
 * Staged JSONB checkpoint: public.media_verification_requests.details.notes.
 * Only the requester's free text is encrypted; request IDs, status, entity
 * identity, timestamps and other columns stay unchanged. No deployment env
 * or caller can enable the staged write/read/backfill modes.
 */
const { encryptJsonbPayload, decryptJsonbPayload, isEncryptedValue } = require('./jsonbEncryption');
const { keyringStatus, classifyCiphertext } = require('../utils/encryptionKeyring');
const {MARKER,encryptStrictJsonbPayload,decryptStrictJsonbPayload}=require('./jsonbStrictEncryption');
const WRITE_ACTIVE = false;
const STRICT_READ_ACTIVE = false;
const BACKFILL_ACTIVE = false;
// Exact single-cohort maintenance is independent of broad owner sweeps.
// Runtime build must keep this false even when strict reads are selected.
const EXACT_MAINTENANCE_ACTIVE = false;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const context = rowId => {
  if (!UUID.test(String(rowId))) throw new Error('Invalid verification request binding');
  return { table: 'media_verification_requests', column: 'details', rowId: String(rowId).toLowerCase() };
};
function validatePlain(details) {
  if (!isObject(details) || Object.keys(details).some(key => key !== 'notes')
      || (own(details, 'notes') && typeof details.notes !== 'string')) {
    throw new Error('Unknown or invalid verification details key path');
  }
}
function encryptedNotes(details) {
  return isObject(details) && own(details, 'notes') && isEncryptedValue(details.notes);
}
// Dedicated wrapping key and explicit per-purpose keyring are mandatory for
// newly enabled modes. Retired bootstrap keys may remain readable for rotation,
// but can never be selected for a new note write.
function requireExplicitKeyring(env) {
  const status = keyringStatus(env);
  const keyId = status.activeKeyIds?.jsonb;
  if (!status.configured || status.mode !== 'explicit-wrapped'
      || status.kekSource !== 'OXSTEED_KEK' || !keyId || keyId.includes('bootstrap')
      || (env.ENCRYPTION_KEY && String(env.ENCRYPTION_KEY).trim().toLowerCase()
        === String(env.OXSTEED_KEK).trim().toLowerCase())) {
    throw new Error('Explicit verification details keyring required');
  }
  return keyId;
}
// Pure mode-selectable functions for offline synthetic verification.
// Runtime callers must use the exports below, which pin hard-OFF flags.
function encodeDetails(details, rowId, { active = false, env = process.env } = {}) {
  validatePlain(details);
  if (!active) return { ...details };
  const activeKeyId = requireExplicitKeyring(env);
  if (!details.notes) return { ...details };
  const encoded = encryptJsonbPayload(details, context(rowId), env);
  if (!encryptedNotes(encoded) || classifyCiphertext(encoded.notes.$enc).keyId !== activeKeyId) {
    throw new Error('Verification details generation mismatch');
  }
  return encoded;
}
function decodeDetails(details, rowId, { strict = false, env = process.env } = {}) {
  if (strict) requireExplicitKeyring(env);
  if (details === null || details === undefined) return details;
  if (!isObject(details)) {
    if (strict) throw new Error('Invalid verification details');
    return details;
  }
  if (strict && Object.keys(details).some(key => key !== 'notes')) {
    throw new Error('Unknown verification details key path');
  }
  if (!own(details, 'notes') || details.notes === '' || details.notes === null) return details;
  if (encryptedNotes(details)) {
    // This path is string-only, never a caller-supplied marker or opaque JSON.
    if (typeof details.notes.$enc !== 'string' || !details.notes.$enc.startsWith('v2.')) {
      throw new Error('Invalid encrypted verification details');
    }
    let decoded;
    try { decoded = decryptJsonbPayload({ notes: details.notes }, context(rowId), env); }
    catch { throw new Error('Cannot authenticate verification details'); }
    if (typeof decoded.notes !== 'string') throw new Error('Invalid decrypted verification details');
    return { ...details, notes: decoded.notes };
  }
  if (isObject(details.notes) && (own(details.notes, '$enc') || own(details.notes, '$encJson'))) {
    throw new Error('Malformed encrypted verification details');
  }
  if (strict) throw new Error('Unencrypted or invalid verification details');
  return details;
}
// The old row-only staged codec remains readable in compatibility mode.
// New typed envelopes bind actual requester and owned entity, not only a
// request UUID. No existing $enc representation is reinterpreted.
function boundContext(scope){
  const {id,requester_user_id,entity_type,entity_id}=scope||{};
  if(!UUID.test(String(id))||!UUID.test(String(requester_user_id))||
     !['business','restaurant'].includes(entity_type)||typeof entity_id!=='string'||
     !/^[1-9][0-9]{0,18}$/.test(entity_id)||BigInt(entity_id)>9223372036854775807n)
    throw new Error('Invalid verification owner binding');
  return {table:'public.media_verification_requests',column:'details',
    rowId:JSON.stringify([id.toLowerCase(),requester_user_id.toLowerCase(),entity_type,entity_id])};
}
const typedMarker=details=>isObject(details)&&isObject(details.notes)&&own(details.notes,MARKER);
function boundText(v){
 if(typeof v!=='string'||v.length>4000||v.includes('\0')||Buffer.from(v,'utf8').toString('utf8')!==v)
   throw new Error('Invalid verification notes');
 return v;
}
function encodeBoundDetails(details,scope,env=process.env){
 validatePlain(details);
 const ctx=boundContext(scope);
 requireExplicitKeyring(env);
 if(!details.notes)return {...details};
 return encryptStrictJsonbPayload({notes:boundText(details.notes)},ctx,env);
}
function decodeBoundDetails(details,scope,{strict=false,env=process.env}={}){
 if(!typedMarker(details)){
  if(!strict)return decodeDetails(details,scope?.id,{env});
  requireExplicitKeyring(env);boundContext(scope);
  if(details===null||details===undefined)return details;
  if(!isObject(details)||Object.keys(details).some(k=>k!=='notes')||
    own(details,'notes')&&details.notes!==null&&details.notes!=='')
    throw new Error('Owner-bound verification details required');
  return details;
 }
 try{
  if(Object.keys(details).length!==1||Object.keys(details.notes).length!==1)throw new Error();
  const value=decryptStrictJsonbPayload(details,boundContext(scope),env);
  return {notes:boundText(value.notes)};
 }catch{throw new Error('Cannot authenticate owner-bound verification details');}
}
// Strict writer admission and receipt checks remain source gated. Holding a
// current nonerased actor row lock prevents a concurrent deletion/erasure
// from racing the new private write. Entity lock is held by the controller.
async function lockWriteActor(client,requesterId){
 if(!UUID.test(String(requesterId)))throw new Error('Invalid verification owner binding');
 const {rowCount}=await client.query(`SELECT 1 FROM public.users WHERE id=$1
   AND is_active=TRUE AND deleted_at IS NULL AND pseudonymized_at IS NULL FOR SHARE`,[requesterId]);
 return rowCount===1;
}
async function lockActorIfWriting(client,requesterId){
 return !WRITE_ACTIVE||await lockWriteActor(client,requesterId);
}
function proveWrittenRequest(row,scope,expected,env=process.env){
 validatePlain(expected);
 const keyId=requireExplicitKeyring(env);
 if(!row||JSON.stringify(boundContext(row))!==JSON.stringify(boundContext(scope))||row.status!=='submitted')
  throw new Error('Verification details write receipt unavailable');
 const details=decodeBoundDetails(row.details,scope,{strict:true,env});
 // The controller normalizes an empty input to {}. A trigger changing an
 // empty note to null/absent must not silently report the wrong shape.
 if(JSON.stringify(details)!==JSON.stringify(expected)||
   (expected.notes&&(!typedMarker(row.details)||classifyCiphertext(row.details.notes[MARKER]).keyId!==keyId)))
  throw new Error('Verification details write receipt unavailable');
 return {...row,details};
}
function readWrittenRequestIfActive(row,scope,details){
 if(!WRITE_ACTIVE)return null;
 return proveWrittenRequest(row,scope,details);
}
const writeDetails = (details,rowId,scope) => WRITE_ACTIVE
   ? encodeBoundDetails(details,{...scope,id:rowId}) : encodeDetails(details,rowId,{active:false});
const readDetails = (details,rowId,scope) => {
 if(STRICT_READ_ACTIVE&&!WRITE_ACTIVE)throw new Error('Conflicting verification details protection stage');
 return decodeBoundDetails(details,{...scope,id:rowId},{strict:STRICT_READ_ACTIVE});
};
function readRequest(row) {
  if (!row || !own(row, 'details')) return row;
  return { ...row, details: readDetails(row.details, row.id, row) };
}
function readCenterRequest(row,scope) {
  if (!row || !own(row, 'request_details')) return row;
  // The center LEFT JOIN emits NULL request ID and NULL details for an
  // entity that has not requested verification yet. This is not a stored
  // request nor missing ciphertext; preserve the authorized empty slot.
  if(row.request_id===null&&row.request_details===null)return row;
  return { ...row, request_details: readDetails(row.request_details, row.request_id, scope) };
}

/** Owner-specific, bounded, keyset scan; unknown rows are counted, never logged.
 * CAS protects concurrent edits and owner changes. No timestamp mutation.
 * The design is intentionally not exposed through a runtime route or CLI.
 */
async function planOwnerBackfill(db, { requesterUserId, afterId = null, limit = 50, apply = false, env = process.env } = {}) {
  if (!UUID.test(String(requesterUserId)) || (afterId !== null && !UUID.test(String(afterId)))
      || !Number.isSafeInteger(limit) || limit < 1 || limit > 200) {
    throw new Error('Invalid owner backfill scope');
  }
  const activeKeyId = requireExplicitKeyring(env);
  const { rows } = await db.query(
    `SELECT id, details FROM media_verification_requests
      WHERE requester_user_id = $1 AND ($2::uuid IS NULL OR id > $2::uuid)
      ORDER BY id ASC LIMIT $3`,
    [requesterUserId, afterId, limit]
  );
  const result = { scanned: rows.length, pending: 0, encrypted: 0, skipped: 0, raced: 0, quarantined: 0,
    activeKeyId, activeGeneration: 0, retiredGeneration: 0, absentNotes: 0,
    emptyNotes: 0, nullNotes: 0, nullDetails: 0, unknownKeys: 0, malformed: 0,
    nextId: rows.length === limit ? rows[rows.length - 1].id : null };
  for (const row of rows) {
    let replacement;
    try {
      if (row.details === null) { result.nullDetails++; result.skipped++; continue; }
      if (!isObject(row.details)) throw new Error('Invalid verification details');
      if (Object.keys(row.details).some(key => key !== 'notes')) {
        result.unknownKeys++; result.quarantined++; continue;
      }
      if (!own(row.details, 'notes')) { result.absentNotes++; result.skipped++; continue; }
      if (row.details.notes === null) { result.nullNotes++; result.skipped++; continue; }
      if (row.details.notes === '') { result.emptyNotes++; result.skipped++; continue; }
      if (encryptedNotes(row.details)) {
        decodeDetails(row.details, row.id, { strict: true, env });
        if (classifyCiphertext(row.details.notes.$enc).keyId === activeKeyId) result.activeGeneration++;
        else result.retiredGeneration++;
        result.skipped++;
        continue;
      }
      validatePlain(row.details);
      replacement = encodeDetails(row.details, row.id, { active: true, env });
    } catch {
      result.malformed++;
      result.quarantined++;
      continue;
    }
    result.pending++;
    if (!apply) continue;
    const changed = await db.query(
      `UPDATE media_verification_requests SET details = $3::jsonb
        WHERE id = $1 AND requester_user_id = $2 AND details = $4::jsonb`,
      [row.id, requesterUserId, JSON.stringify(replacement), JSON.stringify(row.details)]
    );
    if (changed.rowCount === 1) result.encrypted++;
    else result.raced++;
  }
  return result;
}
async function planOwnerBoundBackfill(db,{requesterUserId,afterId=null,limit=50,apply=false,env=process.env}={}){
 if(!UUID.test(String(requesterUserId))||(afterId!==null&&!UUID.test(String(afterId)))||
    !Number.isSafeInteger(limit)||limit<1||limit>200)throw new Error('Invalid owner backfill scope');
 const activeKeyId=requireExplicitKeyring(env);
 const {rows}=await db.query(`SELECT id,requester_user_id,entity_type,entity_id,details FROM media_verification_requests
 WHERE requester_user_id=$1 AND ($2::uuid IS NULL OR id>$2::uuid) ORDER BY id LIMIT $3`,[requesterUserId,afterId,limit]);
 const result={scanned:rows.length,pending:0,converted:0,active:0,retired:0,absent:0,quarantined:0,rowOnly:0,raced:0,
  activeKeyId,nextId:rows.length===limit?rows.at(-1).id:null};
 for(const row of rows){
  let encoded;
  try{
   boundContext(row);
   if(row.requester_user_id.toLowerCase()!==requesterUserId.toLowerCase())throw new Error();
   if(typedMarker(row.details)){
    decodeBoundDetails(row.details,row,{strict:true,env});
    if(classifyCiphertext(row.details.notes[MARKER]).keyId===activeKeyId)result.active++;else result.retired++;
    continue;
   }
   // Existing row-only ciphertext cannot prove historical requester/entity
   // identity; do not upgrade it merely because it authenticates by row.
   if(encryptedNotes(row.details)){result.rowOnly++;result.quarantined++;continue;}
   if(row.details===null){result.absent++;continue;}
   if(isObject(row.details)&&Object.keys(row.details).every(k=>k==='notes')&&(!own(row.details,'notes')||row.details.notes===null||row.details.notes==='')){
    result.absent++;continue;
   }
   encoded=encodeBoundDetails(row.details,row,env);
  }catch{result.quarantined++;continue;}
  result.pending++;
  if(!apply)continue;
  const changed=await db.query(`UPDATE media_verification_requests SET details=$5::jsonb
   WHERE id=$1 AND requester_user_id=$2 AND entity_type=$3 AND entity_id=$4 AND details=$6::jsonb`,
   [row.id,row.requester_user_id,row.entity_type,row.entity_id,JSON.stringify(encoded),JSON.stringify(row.details)]);
  if(changed.rowCount===1)result.converted++;else result.raced++;
 }
 return result;
}
// Read-only type/shape census, without projecting any identity, note or
// ciphertext. This SQL is also usable by a separately approved count-only
// operator before activation. A shape count is never proof of authentication.
const EXACT_NOTES_CENSUS_SQL=`SELECT count(*)::int total,
 count(*) FILTER (WHERE jsonb_typeof(details)='object'
   AND details ? 'notes' AND details - 'notes' = '{}'::jsonb
   AND jsonb_typeof(details->'notes')='string' AND details->'notes' <> '""'::jsonb)::int plaintext,
 count(*) FILTER (WHERE jsonb_typeof(details)='object'
   AND details ? 'notes' AND details - 'notes' = '{}'::jsonb
   AND jsonb_typeof(details->'notes')='object'
   AND (details->'notes') ? '$encPath'
   AND (details->'notes') - '$encPath' = '{}'::jsonb)::int typed,
 count(*) FILTER (WHERE jsonb_typeof(details)='object'
   AND details ? 'notes' AND jsonb_typeof(details->'notes')='object'
   AND ((details->'notes') ? '$enc' OR (details->'notes') ? '$encJson'))::int row_only
 FROM public.media_verification_requests`;
async function proveExactOneNote(pool,{apply=false,env=process.env}={}){
 const activeKeyId=requireExplicitKeyring(env);
 if(typeof apply!=='boolean'||!pool||typeof pool.connect!=='function')throw new Error('Invalid exact verification maintenance scope');
 const client=await pool.connect();
 try{
  // The caller must supply an approved dedicated connection pool, never a
  // shared transaction client. Source gate prevents any live entry by default.
  await client.query('BEGIN');
  await client.query("SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='10s'; SET LOCAL row_security=off");
  const {rows:[visibility]}=await client.query("SELECT row_security_active('public.media_verification_requests'::regclass) AS filtered");
  if(visibility?.filtered!==false)throw new Error('Exact verification census requires complete table visibility');
  await client.query('LOCK TABLE public.media_verification_requests IN SHARE ROW EXCLUSIVE MODE');
  const {rows:[census]}=await client.query(EXACT_NOTES_CENSUS_SQL);
  if(census?.total!==1||census.row_only!==0||census.plaintext+census.typed!==1)
   throw new Error('Unexpected exact verification notes census');
  const {rows}=await client.query(`SELECT id,requester_user_id,entity_type,entity_id,details,status,
    submitted_at::text,reviewed_at::text,updated_at::text FROM public.media_verification_requests FOR UPDATE`);
  if(rows.length!==1)throw new Error('Unexpected exact verification row count');
  const row=rows[0];boundContext(row);
  // Match the actual createRequest owned-entity predicates. Lock the
  // current requester + owner entity and reject inactive/pseudonymized user.
  const user=await client.query(`SELECT 1 FROM public.users WHERE id=$1 AND deleted_at IS NULL
    AND pseudonymized_at IS NULL AND is_active=TRUE FOR SHARE`,[row.requester_user_id]);
  const entitySQL=row.entity_type==='business'
    ? 'SELECT 1 FROM public.businesses WHERE id::text=$1 AND user_id=$2 AND deleted_at IS NULL FOR SHARE'
    : "SELECT 1 FROM public.food_restaurants WHERE id::text=$1 AND owner_user_id=$2 AND status <> 'suspended' FOR SHARE";
  const entity=await client.query(entitySQL,[row.entity_id,row.requester_user_id]);
  if(user.rowCount!==1||entity.rowCount!==1)throw new Error('Verification owner/entity proof unavailable');
  let original,converted=0;
  if(census.plaintext===1){
   validatePlain(row.details);original={notes:boundText(row.details.notes)};
   const encoded=encodeBoundDetails(original,row,env);
   const trial=decodeBoundDetails(encoded,row,{strict:true,env});
   if(trial.notes!==original.notes||classifyCiphertext(encoded.notes[MARKER]).keyId!==activeKeyId)
    throw new Error('Verification notes parity unavailable');
   if(apply){
    const changed=await client.query(`UPDATE public.media_verification_requests SET details=$5::jsonb
     WHERE id=$1 AND requester_user_id=$2 AND entity_type=$3 AND entity_id=$4 AND details=$6::jsonb`,
     [row.id,row.requester_user_id,row.entity_type,row.entity_id,JSON.stringify(encoded),JSON.stringify(row.details)]);
    if(changed.rowCount!==1)throw new Error('Verification notes conversion raced');
    converted=1;
   }
  }else{
   original=decodeBoundDetails(row.details,row,{strict:true,env});
   if(classifyCiphertext(row.details.notes[MARKER]).keyId!==activeKeyId)
    throw new Error('Retired verification notes generation');
  }
  let authenticatedCurrent=0;
  if(apply||census.typed===1){
   const {rows:[saved]}=await client.query(`SELECT id,requester_user_id,entity_type,entity_id,details,status,
    submitted_at::text,reviewed_at::text,updated_at::text FROM public.media_verification_requests WHERE id=$1`,[row.id]);
   if(!saved||JSON.stringify(boundContext(saved))!==JSON.stringify(boundContext(row))||
     ['status','submitted_at','reviewed_at','updated_at'].some(k=>saved[k]!==row[k])||
     decodeBoundDetails(saved.details,saved,{strict:true,env}).notes!==original.notes||
     classifyCiphertext(saved.details.notes[MARKER]).keyId!==activeKeyId)
    throw new Error('Verification notes readback parity unavailable');
   const {rows:[after]}=await client.query(EXACT_NOTES_CENSUS_SQL);
   if(after.total!==1||after.typed!==1||after.plaintext!==0||after.row_only!==0)
    throw new Error('Incomplete verification notes coverage');
   authenticatedCurrent=1;
  }
  await client.query('COMMIT');
  // Receipt never returns IDs, note values or encrypted contents.
  return {total:1,converted,authenticatedCurrent,pending:authenticatedCurrent?0:1,
    rowOnly:0,activeKeyId,strictReady:authenticatedCurrent===1};
 }catch(error){
  await client.query('ROLLBACK').catch(()=>{});
  throw new Error('Exact verification notes proof unavailable');
 }finally{client.release();}
}
async function exactMediaNotesMaintenance(pool,options){
 if(!EXACT_MAINTENANCE_ACTIVE)throw new Error('Verification details backfill is inactive');
 return proveExactOneNote(pool,options);
}
async function backfillOwnerDetails(db, options) {
  if (!BACKFILL_ACTIVE) throw new Error('Verification details backfill is inactive');
  return planOwnerBoundBackfill(db, options);
}
module.exports = {
  WRITE_ACTIVE, STRICT_READ_ACTIVE, BACKFILL_ACTIVE, EXACT_MAINTENANCE_ACTIVE, writeDetails, readDetails, readRequest, lockActorIfWriting, readWrittenRequestIfActive,
  readCenterRequest, backfillOwnerDetails, exactMediaNotesMaintenance, EXACT_NOTES_CENSUS_SQL,
  // Offline synthetic verification seam: no runtime route or script imports it.
  ...(process.env.NODE_ENV === 'test' ? { testOnly: Object.freeze({ encodeDetails, decodeDetails, planOwnerBackfill, encodeBoundDetails, decodeBoundDetails, planOwnerBoundBackfill, proveExactOneNote, lockWriteActor, proveWrittenRequest }) } : {}),
};
