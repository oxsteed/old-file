'use strict';
// Source-off continuity-only repair. No startup, scheduler, CLI, HTTP or
// operator apply entrypoint is enabled. Do not use this report as leg2 proof.
const crypto=require('node:crypto');
const keyring=require('../utils/encryptionKeyring');
const {blindIndex,blindIndexKeySource}=require('../utils/blindIndex');
const {normalizeEmail,normalizePhone,userContactColumns}=require('../security/contactFields');

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HASH=/^[0-9a-f]{64}$/;
const VERSION='users-contact-missing-pair-repair-v1';
const PROBE='oxsteed-users-contact-readiness-v1-public-probe';
const MAX_ROWS=1000;
const FIELDS=['email','phone'];
const COUNTS=['activeRows','deletedRows','deletedWithContactMaterial','erasedOrRetiring','classificationMismatch',
  'invalidCanonical','missingPairs','missingIndexes','nonCurrentCipher','invalidCipher','plaintextMismatch',
  'indexMismatch','missingCipherWithIndex','inconsistentNull','repairableRows','verifiedRows'];
const PROJECTION=`id::text,email,phone,email_encrypted,email_blind_index,phone_encrypted,phone_blind_index,
 deleted_at,pseudonymized_at,deletion_finalized_at,deletion_type,deletion_scheduled_at::text AS deletion_scheduled_at,
 original_email_hash,is_internal_contact_domain,public.users_internal_system_classification(email) AS expected_internal_contact_domain`;
function fail(code){return Object.assign(Error('User-contact missing-pair repair refused'),{code:'contact_missing_pair_'+code});}
function check(value,code){if(!value)throw fail(code);}
function digestEqual(a,b){return typeof a==='string'&&typeof b==='string'&&HASH.test(a)&&HASH.test(b)
  &&crypto.timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));}
function proofContext(env){
  check(env&&typeof env==='object','env_required');
  const pinned=Object.freeze(Object.fromEntries([
    'ENCRYPTION_KEY','OXSTEED_KEK','OXSTEED_DEK_KEYRING','OXSTEED_BLIND_INDEX_KEY',
    'OXSTEED_TIN_HMAC_KEY','OXSTEED_BLIND_INDEX_NEXT_KEY','OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID',
    'OXSTEED_USERS_CONTACT_ENCRYPTED_READS',
  ].map(k=>[k,env[k]])));
  try{
    const status=keyring.keyringStatus(pinned),source=blindIndexKeySource(pinned);
    check(status.configured&&status.mode==='explicit-wrapped'&&status.kekSource==='OXSTEED_KEK'
      &&typeof status.activeKeyIds?.contact==='string'&&['dedicated','derived-from-encryption-key'].includes(source)
      &&!pinned.OXSTEED_BLIND_INDEX_NEXT_KEY&&!pinned.OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID
      &&[undefined,'','false'].includes(pinned.OXSTEED_USERS_CONTACT_ENCRYPTED_READS),'key_or_gate');
    keyring.validateKeyringOrThrow(pinned);
    return {pinned,proof:Object.freeze({mode:status.mode,contactKeyId:status.activeKeyIds.contact,
      blindIndexKeySource:source,blindIndexProbe:blindIndex('contact-email','generic',PROBE,pinned)})};
  }catch(_){throw fail('key_or_gate');}
}
function requireProof(ctx,expected){
  check(expected&&Object.keys(expected).sort().join(',')===Object.keys(ctx.proof).sort().join(',')
    &&ctx.proof.mode===expected.mode&&ctx.proof.contactKeyId===expected.contactKeyId
    &&ctx.proof.blindIndexKeySource===expected.blindIndexKeySource
    &&digestEqual(ctx.proof.blindIndexProbe,expected.blindIndexProbe),'key_continuity');
}
function count(value){
  check(/^\d+$/.test(String(value))&&Number.isSafeInteger(Number(value)),'count_invalid');
  return Number(value);
}
function canonical(field,row){
  const value=field==='email'?normalizeEmail(row.email):normalizePhone(row.phone);
  if(value===null)return field==='phone'?null:undefined;
  if(field==='email')return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
    &&!/^(?:deleted_.*@oxsteed\.(?:removed|invalid)|erased\+.*@invalid\.oxsteed\.com)$/i.test(value)?value:undefined;
  const digits=value.replace(/\D/g,'');
  return /^\+?[0-9(). -]+$/.test(value)&&digits.length>=7&&digits.length<=15?value:undefined;
}
// Validate ALL companions even when another field is incomplete. Return only
// private plans; never expose row identity, raw source or ciphertext in reports.
function inspectRow(row,ctx,tally){
  check(row&&typeof row.id==='string'&&UUID.test(row.id)&&row.deleted_at===null
    &&['email','phone','email_encrypted','email_blind_index','phone_encrypted','phone_blind_index',
      'pseudonymized_at','deletion_finalized_at','deletion_type','deletion_scheduled_at','original_email_hash',
      'is_internal_contact_domain','expected_internal_contact_domain'].every(k=>Object.hasOwn(row,k)),'row_scope');
  if(row.pseudonymized_at!==null||row.deletion_finalized_at!==null
    ||row.deletion_scheduled_at!==null||row.deletion_type==='self'){tally.erasedOrRetiring++;return null;}
  if(typeof row.is_internal_contact_domain!=='boolean'||row.is_internal_contact_domain!==row.expected_internal_contact_domain){
    tally.classificationMismatch++;return null;}
  let blocked=false;const missing={};
  for(const field of FIELDS){
    const value=canonical(field,row),cipher=row[field+'_encrypted'],index=row[field+'_blind_index'];
    if(value===undefined){tally.invalidCanonical++;blocked=true;continue;}
    if(value===null){
      if(cipher!==null||index!==null){tally.inconsistentNull++;blocked=true;}continue;
    }
    const expected=blindIndex('contact-'+field,field,value,ctx.pinned);
    check(HASH.test(expected),'canonical_invalid');
    if(cipher===null&&index===null){tally.missingPairs++;missing[field]='pair';continue;}
    if(cipher===null){tally.missingCipherWithIndex++;blocked=true;continue;}
    if(typeof cipher!=='string'||!cipher.startsWith('v2.')){tally.invalidCipher++;blocked=true;continue;}
    if(keyring.classifyCiphertext(cipher).keyId!==ctx.proof.contactKeyId){
      tally.nonCurrentCipher++;blocked=true;continue;}
    let decrypted;
    try{decrypted=keyring.decryptValue(cipher,{purpose:'contact',table:'users',column:field+'_encrypted',rowId:row.id},ctx.pinned);}
    catch(_){tally.invalidCipher++;blocked=true;continue;}
    if(decrypted!==value){tally.plaintextMismatch++;blocked=true;continue;}
    if(index===null){tally.missingIndexes++;missing[field]='index';}
    else if(!digestEqual(index,expected)){tally.indexMismatch++;blocked=true;}
  }
  if(blocked)return null;
  if(!Object.keys(missing).length){tally.verifiedRows++;return null;}
  tally.repairableRows++;
  return {row,missing};
}
function blockers(t){
  return ['erasedOrRetiring','classificationMismatch','invalidCanonical','nonCurrentCipher','invalidCipher',
    'plaintextMismatch','indexMismatch','missingCipherWithIndex','inconsistentNull'].some(k=>t[k]!==0);
}
function equalCounts(a,b){return b&&Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(k=>a[k]===b[k]);}
async function census(client,ctx,batchSize,{collectPlans=true,diagnostics=null,generation=null}={}){
  const tally=Object.fromEntries(COUNTS.map(k=>[k,0]));
  const {rows:totals}=await client.query(`SELECT COUNT(*)::bigint AS total,
   COUNT(*) FILTER (WHERE deleted_at IS NULL)::bigint AS active,
   COUNT(*) FILTER (WHERE deleted_at IS NOT NULL)::bigint AS deleted,
   COUNT(*) FILTER (WHERE deleted_at IS NOT NULL AND
    (email_encrypted IS NOT NULL OR email_blind_index IS NOT NULL OR phone_encrypted IS NOT NULL OR phone_blind_index IS NOT NULL))::bigint AS deleted_material
    FROM public.users`);
  check(totals.length===1,'census_invalid');
  const active=count(totals[0].active),deleted=count(totals[0].deleted);
  check(active+deleted===count(totals[0].total)&&active<=MAX_ROWS,'census_scope_limit');
  tally.deletedRows=deleted;tally.deletedWithContactMaterial=count(totals[0].deleted_material);
  check(tally.deletedWithContactMaterial<=deleted,'census_invalid');
  const plans=[];let after=null;
  for(;;){
    const {rows}=await client.query(`SELECT ${PROJECTION} FROM public.users
      WHERE deleted_at IS NULL AND ($1::uuid IS NULL OR id>$1::uuid)
      ORDER BY id LIMIT $2`,[after,batchSize]);
    check(Array.isArray(rows)&&rows.length<=batchSize,'census_invalid');
    if(!rows.length)break;
    for(const row of rows){
      check(typeof row.id==='string'&&UUID.test(row.id)&&(!after||row.id>after),'census_invalid');
      tally.activeRows++;check(tally.activeRows<=active,'census_invalid');after=row.id;
      const plan=inspectRow(row,ctx,tally);if(plan&&collectPlans)plans.push(plan);
      if(diagnostics)countDiagnostics(row,ctx,generation,diagnostics);
    }
  }
  check(tally.activeRows===active,'census_incomplete');
  return {tally,plans};
}
async function applyRow(client,plan,ctx){
  const {row,missing}=plan,next={};
  for(const field of FIELDS){
    const c=field+'_encrypted',i=field+'_blind_index';
    next[c]=row[c];next[i]=row[i];
    if(missing[field]==='pair'){
      const cols=userContactColumns(row.id,{[field]:row[field]},ctx.pinned);
      next[c]=cols[c];next[i]=cols[i];
    }else if(missing[field]==='index'){
      next[i]=blindIndex('contact-'+field,field,canonical(field,row),ctx.pinned);
    }
    if(missing[field])check(typeof next[c]==='string'&&HASH.test(next[i]),'candidate_invalid');
  }
  // SET only missing ciphertext/index cells. Present values remain exactly
  // unchanged, even for a partially repaired counterpart. No plaintext,
  // SMS-verified phone, user profile, or lifecycle field is ever assigned.
  const result=await client.query(`UPDATE public.users SET
    email_encrypted=COALESCE(email_encrypted,$1),email_blind_index=COALESCE(email_blind_index,$2),
    phone_encrypted=COALESCE(phone_encrypted,$3),phone_blind_index=COALESCE(phone_blind_index,$4)
    WHERE id=$5::uuid AND deleted_at IS NULL AND pseudonymized_at IS NULL AND deletion_finalized_at IS NULL
    AND deletion_type IS NOT DISTINCT FROM $6 AND deletion_scheduled_at::text IS NOT DISTINCT FROM $7
    AND email IS NOT DISTINCT FROM $8 AND phone IS NOT DISTINCT FROM $9
    AND email_encrypted IS NOT DISTINCT FROM $10 AND email_blind_index IS NOT DISTINCT FROM $11
    AND phone_encrypted IS NOT DISTINCT FROM $12 AND phone_blind_index IS NOT DISTINCT FROM $13
    AND original_email_hash IS NOT DISTINCT FROM $14 AND is_internal_contact_domain IS NOT DISTINCT FROM $15
    AND is_internal_contact_domain IS NOT DISTINCT FROM public.users_internal_system_classification(email)`,
  [next.email_encrypted,next.email_blind_index,next.phone_encrypted,next.phone_blind_index,row.id,
    row.deletion_type,row.deletion_scheduled_at,row.email,row.phone,row.email_encrypted,row.email_blind_index,
    row.phone_encrypted,row.phone_blind_index,row.original_email_hash,row.is_internal_contact_domain]);
  // A changed row invalidates the entire bounded transaction: don't publish
  // a partial write/census as a complete maintenance proof.
  check(result.rowCount===1,'concurrent_change');
}
async function runSynthetic(pool,{env,expectedKeyProof,apply=false,approvedCounts,batchSize=250}={}){
  check(typeof apply==='boolean'&&Number.isSafeInteger(batchSize)&&batchSize>=1&&batchSize<=MAX_ROWS,'input');
  const ctx=proofContext(env);requireProof(ctx,expectedKeyProof);
  let client,transaction=false;
  try{
    client=await pool.connect();
    await client.query(apply?'BEGIN ISOLATION LEVEL SERIALIZABLE':'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');transaction=true;
    const {tally,plans}=await census(client,ctx,batchSize);
    if(apply){
      check(!blockers(tally)&&tally.activeRows>0&&equalCounts(tally,approvedCounts),'apply_evidence');
      for(const plan of plans){requireProof(proofContext(env),ctx.proof);await applyRow(client,plan,ctx);}
      const post=await census(client,ctx,batchSize);
      check(!blockers(post.tally)&&post.tally.activeRows===tally.activeRows&&post.tally.deletedRows===tally.deletedRows
        &&post.tally.deletedWithContactMaterial===tally.deletedWithContactMaterial
        &&post.tally.missingPairs===0&&post.tally.missingIndexes===0&&post.tally.verifiedRows===tally.activeRows,'post_census');
    }
    // Context is frozen; also reject changes to the supplied live context
    // between scan and commit (not a substitute for actual fleet fencing).
    requireProof(proofContext(env),ctx.proof);
    await client.query('COMMIT');transaction=false;
    return {version:VERSION,censusComplete:true,counts:tally,updatedRows:apply?plans.length:0,
      blockersPresent:blockers(tally),strictReadiness:false,activationChanged:false,productionAuthorized:false};
  }catch(e){
    if(transaction)try{await client.query('ROLLBACK');}catch(_){}
    if(typeof e?.code==='string'&&e.code.startsWith('contact_missing_pair_'))throw e;
    throw fail('transaction_refused');
  }finally{if(client)client.release();}
}
// Additional read-only evidence. These counters never authorize repair of a
// non-current ciphertext, HMAC-only source, or a lifecycle tombstone.
const DETAIL_COUNTS=['activeTombstoneRows','lifecycleExcludedRows','classificationExcludedRows',
  'legacyV1Cipher','knownRetiredCipher','retiredAuthenticatedContactCipher','retiredUnverifiedCipher',
  'retiredPlaintextMismatch','retiredIndexMismatch','unknownGenerationCipher','wrongPurposeCipher',
  'malformedCipher','currentAuthenticationFailure','malformedIndex'];
function countDiagnostics(row,ctx,generation,t){
  const email=normalizeEmail(row.email);
  if(email&&/^(?:deleted_.*@oxsteed\.(?:removed|invalid)|erased\+.*@invalid\.oxsteed\.com)$/i.test(email)){
    t.activeTombstoneRows++;return;
  }
  if(row.pseudonymized_at!==null||row.deletion_finalized_at!==null
    ||row.deletion_scheduled_at!==null||row.deletion_type==='self'){t.lifecycleExcludedRows++;return;}
  if(typeof row.is_internal_contact_domain!=='boolean'||row.is_internal_contact_domain!==row.expected_internal_contact_domain){
    t.classificationExcludedRows++;return;
  }
  for(const field of FIELDS){
    const cipher=row[field+'_encrypted'],index=row[field+'_blind_index'],value=canonical(field,row);
    if(index!==null&&(typeof index!=='string'||!HASH.test(index)))t.malformedIndex++;
    if(cipher===null)continue;
    const parsed=keyring.classifyCiphertext(cipher);
    if(parsed.format==='v1'){t.legacyV1Cipher++;continue;}
    if(parsed.format!=='v2'||!parsed.wellFormed||!parsed.keyId){t.malformedCipher++;continue;}
    if(parsed.keyId!==ctx.proof.contactKeyId){
      if(generation.retired.has(parsed.keyId)){
        t.knownRetiredCipher++;
        // A retired label is not proof of purpose or AAD. Do not read an
        // absent/invalid canonical source or classify it as recoverable.
        if(value===undefined||value===null){t.retiredUnverifiedCipher++;continue;}
        let decoded;
        try{decoded=keyring.decryptValue(cipher,{purpose:'contact',table:'users',column:field+'_encrypted',rowId:row.id},ctx.pinned);}
        catch(_){t.retiredUnverifiedCipher++;continue;}
        t.retiredAuthenticatedContactCipher++;
        if(decoded!==value)t.retiredPlaintextMismatch++;
        if(index!==null&&!digestEqual(blindIndex('contact-'+field,field,decoded,ctx.pinned),index))t.retiredIndexMismatch++;
      }else if(generation.activeOther.has(parsed.keyId))t.wrongPurposeCipher++;
      else t.unknownGenerationCipher++;
      continue;
    }
    if(value===undefined||value===null)continue;
    try{keyring.decryptValue(cipher,{purpose:'contact',table:'users',column:field+'_encrypted',rowId:row.id},ctx.pinned);}
    catch(_){t.currentAuthenticationFailure++;}
  }
}
function validatedScope(expected){
  check(expected&&Object.keys(expected).sort().join(',')==='databaseName,migrationCatalogSha256,roleName,schemaMigrationCount'
    &&[expected.databaseName,expected.roleName].every(v=>typeof v==='string'&&/^[A-Za-z0-9_]{1,63}$/.test(v))
    &&Number.isSafeInteger(expected.schemaMigrationCount)&&expected.schemaMigrationCount>0&&expected.schemaMigrationCount<=10000
    &&typeof expected.migrationCatalogSha256==='string'&&HASH.test(expected.migrationCatalogSha256),'scope_proof_required');
  return Object.freeze({...expected});
}
function catalogFingerprint(rows){
  check(Array.isArray(rows)&&rows.length>0&&rows.length<=10000,'schema_scope');
  const names=new Set(),tuples=[];
  for(const row of rows){
    check(row&&Object.keys(row).sort().join(',')==='checksum,filename,status'
      &&typeof row.filename==='string'&&/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,255}\.sql$/.test(row.filename)
      &&!names.has(row.filename)&&row.status==='applied'
      &&(row.checksum===null||(typeof row.checksum==='string'&&HASH.test(row.checksum))),'schema_scope');
    names.add(row.filename);tuples.push([row.filename,row.status,row.checksum]);
  }
  tuples.sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);
  return crypto.createHash('sha256').update(JSON.stringify(tuples)).digest('hex');
}
async function proveScopedTransaction(client,expected,{write=false}={}){
  // Do not accept DSNs, caller-supplied SQL, advisory writes, arbitrary
  // schema/table names or an environment mode flag. RLS off does not bypass
  // RLS for a restricted subject: PostgreSQL errors if rows would be hidden.
  const {rows}=await client.query(`SELECT current_database() AS database_name,
    current_user AS active_role,session_user AS session_role,pg_catalog.pg_is_in_recovery() AS recovery,
    current_setting('transaction_read_only') AS read_only,current_setting('transaction_isolation') AS isolation,
    current_setting('row_security') AS row_security,pg_catalog.pg_backend_pid() AS backend_pid,
    (SELECT relkind FROM pg_catalog.pg_class WHERE oid=pg_catalog.to_regclass('public.users')) AS relation_kind`);
  check(rows.length===1&&rows[0].database_name===expected.databaseName&&rows[0].active_role===expected.roleName
    &&rows[0].session_role===expected.roleName&&rows[0].recovery===false&&rows[0].read_only===(write?'off':'on')
    &&rows[0].isolation===(write?'serializable':'repeatable read')&&rows[0].row_security==='off'&&rows[0].relation_kind==='r','database_scope');
  const {rows:migrations}=await client.query(`SELECT filename,status,checksum FROM public._migrations
    ORDER BY filename COLLATE "C" LIMIT $1`,[expected.schemaMigrationCount+1]);
  check(migrations.length===expected.schemaMigrationCount
    &&digestEqual(catalogFingerprint(migrations),expected.migrationCatalogSha256),'schema_scope');
  return rows[0].backend_pid;
}
// Operational READ-ONLY adapter, not a standalone CLI. A separately reviewed
// trusted local operator supplies the explicitly pinned private env and pool,
// authenticated owner proof, exact serving-release catalog fingerprint and
// target scope. This method never authorizes an operator or config changes.
// There is no production write path, even if caller passes arbitrary options.
async function censusConfiguredUserContacts(pool,options={}){
  const allowed=['env','expectedKeyProof','expectedScope','batchSize'];
  check(options&&Object.keys(options).every(k=>allowed.includes(k)),'input');
  const {env,expectedKeyProof,expectedScope,batchSize=250}=options;
  check(Number.isSafeInteger(batchSize)&&batchSize>=1&&batchSize<=MAX_ROWS,'input');
  const scope=validatedScope(expectedScope),ctx=proofContext(env);requireProof(ctx,expectedKeyProof);
  const status=keyring.keyringStatus(ctx.pinned);
  check(status.configured===true&&Array.isArray(status.retiredKeyIds),'key_or_gate');
  const generation={retired:new Set(status.retiredKeyIds),
    activeOther:new Set(Object.values(status.activeKeyIds).filter(k=>k!==ctx.proof.contactKeyId))};
  const diagnostics=Object.fromEntries(DETAIL_COUNTS.map(k=>[k,0]));
  let client,transaction=false;
  try{
    client=await pool.connect();
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');transaction=true;
    await client.query("SET LOCAL statement_timeout = '30s'");
    await client.query("SET LOCAL lock_timeout = '3s'");
    await client.query("SET LOCAL idle_in_transaction_session_timeout = '30s'");
    await client.query('SET LOCAL row_security = off');
    await proveScopedTransaction(client,scope);
    const {tally}=await census(client,ctx,batchSize,{collectPlans:false,diagnostics,generation});
    await proveScopedTransaction(client,scope);
    requireProof(proofContext(env),ctx.proof);
    await client.query('COMMIT');transaction=false;
    return Object.freeze({version:'users-contact-configured-census-v1',readOnly:true,scopeVerified:true,
      censusComplete:true,counts:Object.freeze(tally),diagnostics:Object.freeze(diagnostics),
      blockersPresent:blockers(tally),strictReadiness:false,activationChanged:false,productionAuthorized:false});
  }catch(e){
    if(transaction)try{await client.query('ROLLBACK');}catch(_){}
    if(typeof e?.code==='string'&&e.code.startsWith('contact_missing_pair_'))throw e;
    throw fail('read_only_census_refused');
  }finally{if(client)client.release();}
}

// A separate contact-only verification receipt, never a global rotation sweep.
// Private operator API only: the caller must authenticate the actual owner
// approval, config, serving release and repair journal before invoking it.
// The transaction independently recomputes every row and writes only an
// aggregate evidence record; it cannot touch user/contact or successor data.
const CONTACT_VERIFY_MODE='contact_verify';
const CONTACT_VERIFY_VERSION='users-contact-verification-v1';
function evidenceDigest(value){
  return crypto.createHash('sha256').update(JSON.stringify(Object.fromEntries(Object.keys(value).sort().map(k=>[k,value[k]])))).digest('hex');
}
function verifyEvidenceOptions(options){
  check(options&&Object.keys(options).every(k=>['env','expectedKeyProof','expectedScope','expectedCounts','repairIntentDigest','batchSize','runId'].includes(k)),'verification_input');
  const {env,expectedKeyProof,expectedScope,expectedCounts,repairIntentDigest,batchSize=250,runId}=options;
  const ctx=proofContext(env),scope=validatedScope(expectedScope);requireProof(ctx,expectedKeyProof);
  check(ctx.proof.blindIndexKeySource==='dedicated'&&HASH.test(repairIntentDigest||'')
    &&Number.isSafeInteger(batchSize)&&batchSize>=1&&batchSize<=MAX_ROWS
    &&expectedCounts&&Object.keys(expectedCounts).sort().join(',')===COUNTS.slice().sort().join(',')
    &&COUNTS.every(k=>Number.isSafeInteger(expectedCounts[k])&&expectedCounts[k]>=0)
    &&expectedCounts.activeRows>0&&expectedCounts.activeRows<=MAX_ROWS
    &&expectedCounts.deletedWithContactMaterial===0&&expectedCounts.missingPairs===0&&expectedCounts.missingIndexes===0
    &&expectedCounts.repairableRows===0&&expectedCounts.verifiedRows===expectedCounts.activeRows&&!blockers(expectedCounts),'verification_input');
  return {env,ctx,scope,batchSize,runId,report:Object.freeze({version:CONTACT_VERIFY_VERSION,mode:CONTACT_VERIFY_MODE,
    scope:'users.email_phone_only',repairIntentDigest,scopeDigest:evidenceDigest(scope),keyProofDigest:evidenceDigest(ctx.proof),
    counts:Object.freeze(Object.fromEntries(COUNTS.map(k=>[k,expectedCounts[k]]))),globalSweep:false,activationChanged:false})};
}
function matchingReceipt(a,b){
  return a&&Object.keys(a).sort().join(',')===Object.keys(b).sort().join(',')
    &&Object.keys(b).every(k=>k==='counts'?equalCounts(b.counts,a.counts):a[k]===b[k]);
}
async function scopedContactVerification(pool,options,record){
  const {env,ctx,scope,batchSize,runId,report}=verifyEvidenceOptions(options);
  check(record?runId===undefined:typeof runId==='string'&&/^[1-9][0-9]{0,18}$/.test(runId)&&BigInt(runId)<=9223372036854775807n,'verification_input');
  let client,transaction=false,commitPending=false;
  try{
    client=await pool.connect();await setupScoped(client,record);transaction=true;
    if(record){
      // Prevent competing verifier receipts and concurrent contact changes
      // during the census. NOWAIT is intentionally fail-closed.
      await client.query('LOCK TABLE public.users, public.user_contact_successor_indexes IN SHARE MODE NOWAIT');
      await client.query('LOCK TABLE public.encryption_rotation_runs IN SHARE ROW EXCLUSIVE MODE NOWAIT');
    }
    await proveScopedTransaction(client,scope,{write:record});
    await requireEmptySuccessor(client);
    const {tally}=await census(client,ctx,batchSize,{collectPlans:false});
    check(equalCounts(tally,report.counts),'verification_census_changed');
    requireProof(proofContext(env),ctx.proof);
    await proveScopedTransaction(client,scope,{write:record});
    let row;
    if(record){
      const prior=await client.query(`SELECT id::text FROM public.encryption_rotation_runs WHERE mode=$1 AND report->>'repairIntentDigest'=$2 LIMIT 2`,[CONTACT_VERIFY_MODE,report.repairIntentDigest]);
      check(prior.rows.length===0,'verification_receipt_already_exists');
      const inserted=await client.query(`INSERT INTO public.encryption_rotation_runs(mode,converted,skipped_concurrent,errors,report)
        VALUES($1,0,0,0,$2::jsonb) RETURNING id::text,created_at`,[CONTACT_VERIFY_MODE,JSON.stringify(report)]);
      check(inserted.rows.length===1,'verification_receipt_missing');row=inserted.rows[0];
    }else{
      const selected=await client.query(`SELECT id::text,mode,converted,skipped_concurrent,errors,report,created_at,transaction_timestamp() AS snapshot_at
        FROM public.encryption_rotation_runs WHERE id=$1::bigint`,[runId]);
      check(selected.rows.length===1,'verification_receipt_missing');row=selected.rows[0];
      check(row.mode===CONTACT_VERIFY_MODE&&count(row.converted)===0&&count(row.skipped_concurrent)===0&&count(row.errors)===0
        &&matchingReceipt(row.report,report)&&Number.isFinite(Date.parse(row.created_at))&&Number.isFinite(Date.parse(row.snapshot_at))
        &&Date.parse(row.snapshot_at)-Date.parse(row.created_at)>=0&&Date.parse(row.snapshot_at)-Date.parse(row.created_at)<=24*60*60*1000,'verification_receipt_invalid');
    }
    commitPending=record;await client.query('COMMIT');transaction=false;commitPending=false;
    return Object.freeze({runId:row.id,recorded:record,independentVerification:!record,scope:'users.email_phone_only',
      counts:report.counts,globalSweep:false,strictReadiness:false,activationChanged:false});
  }catch(e){
    if(commitPending)throw fail('verification_commit_uncertain_no_retry');
    if(transaction)try{await client.query('ROLLBACK');}catch(_){}
    if(typeof e?.code==='string'&&e.code.startsWith('contact_missing_pair_'))throw e;
    throw fail('verification_refused');
  }finally{if(client)client.release(commitPending?Error('Uncertain evidence commit'):undefined);}
}
// No HTTP, scheduler or CLI entry point. A recorded receipt is not itself
// proof of activation; a fresh independent read must re-authenticate it.
async function recordScopedContactVerification(pool,options){return scopedContactVerification(pool,options,true);}
async function verifyScopedContactVerification(pool,options){return scopedContactVerification(pool,options,false);}

// Concrete operator transaction protocol, not a production authority.
// The fixture seam below shares the exact canonical census/CAS primitives.
// A future private Mac adapter must independently authenticate the signed
// owner intent, current config/backup and externally fenced writer fleet;
// no input flags or injected booleans can enable the production entrypoint.
const OPERATOR_SOURCE_BASE='696759f976d8e221e59554764e31942e4c6389b8';
const OPERATOR_FIELDS=['operationNonce','sourceBase','ownerApprovalDigest','configDigest','backupDigest',
  'fleetFenceDigest','expectedScope','approvedCounts','expectedKeyProof','syntheticOnly'];
function fixtureIntent(intent,scope,ctx){
  check(intent&&Object.keys(intent).sort().join(',')===OPERATOR_FIELDS.slice().sort().join(',')
    &&intent.syntheticOnly===true&&intent.sourceBase===OPERATOR_SOURCE_BASE
    &&['operationNonce','ownerApprovalDigest','configDigest','backupDigest','fleetFenceDigest'].every(k=>typeof intent[k]==='string'&&HASH.test(intent[k])),
    'operator_intent_invalid');
  const expected=validatedScope(intent.expectedScope);
  check(Object.keys(scope).every(k=>scope[k]===expected[k]),'operator_intent_scope');
  requireProof(ctx,intent.expectedKeyProof);
  const counts=intent.approvedCounts;
  check(counts&&Object.keys(counts).sort().join(',')===COUNTS.slice().sort().join(',')
    &&COUNTS.every(k=>Number.isSafeInteger(counts[k])&&counts[k]>=0)
    &&counts.activeRows>0&&counts.activeRows<=MAX_ROWS&&!blockers(counts)
    &&counts.repairableRows>0&&counts.missingPairs+counts.missingIndexes>0,'operator_intent_counts');
  // Only fixed bounded metadata leaves this function: key probe/rows do not.
  const canonical=Object.fromEntries(OPERATOR_FIELDS.map(k=>[k,
    k==='expectedScope'?Object.fromEntries(Object.keys(expected).sort().map(n=>[n,expected[n]])):
      k==='approvedCounts'?Object.fromEntries(COUNTS.map(n=>[n,counts[n]])):
      k==='expectedKeyProof'?Object.fromEntries(Object.keys(ctx.proof).sort().map(n=>[n,ctx.proof[n]])):intent[k]]));
  return Object.freeze({nonce:intent.operationNonce,intentDigest:crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex'),
    approvedCounts:Object.freeze({...counts})});
}
async function setupScoped(client,write){
  await client.query(write?'BEGIN ISOLATION LEVEL SERIALIZABLE READ WRITE':'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await client.query("SET LOCAL statement_timeout = '30s'");
  await client.query("SET LOCAL lock_timeout = '3s'");
  await client.query("SET LOCAL idle_in_transaction_session_timeout = '30s'");
  await client.query("SET LOCAL row_security = off");
  await client.query('SET LOCAL search_path TO pg_catalog, public');
}
async function requireEmptySuccessor(client){
  const {rows}=await client.query('SELECT count(*)::bigint AS total FROM public.user_contact_successor_indexes');
  check(rows.length===1&&count(rows[0].total)===0,'operator_successor_not_empty');
}
function requireCompletedCensus(before,after){
  check(!blockers(after)&&after.activeRows===before.activeRows&&after.deletedRows===before.deletedRows
    &&after.deletedWithContactMaterial===before.deletedWithContactMaterial&&after.missingPairs===0
    &&after.missingIndexes===0&&after.verifiedRows===before.activeRows,'post_census');
}
async function runOperatorFixture(pool,{env,expectedScope,intent,journal,batchSize=250}={}){
  check(env&&env!==process.env&&typeof journal==='function'&&Number.isSafeInteger(batchSize)&&batchSize>=1&&batchSize<=MAX_ROWS,'synthetic_operator_required');
  const scope=validatedScope(expectedScope),ctx=proofContext(env),binding=fixtureIntent(intent,scope,ctx);
  return runBoundOperator(pool,{env,scope,ctx,binding,journal,batchSize,syntheticOnly:true});
}
async function assertOwnerDatabaseFence(client,address,otherClients){
  const {rows}=await client.query(`SELECT host(inet_server_addr()) AS address,
    (SELECT count(*)::bigint FROM pg_stat_activity WHERE datname=current_database()
      AND backend_type='client backend' AND pid<>pg_backend_pid()) AS other_clients`);
  check(rows.length===1&&rows[0].address===address&&count(rows[0].other_clients)===otherClients,'operator_external_db_fence');
}
async function runBoundOperator(pool,{env,scope,ctx,binding,journal,batchSize,syntheticOnly,expectedDbAddress}){
  let phase='new',writer,reader;
  async function stamp(state,counts){
    // Synthetic callback and private fsynced owner journal share the exact
    // state graph. An uncertain COMMIT never permits automatic replay.
    const metadata=Object.freeze({version:1,syntheticOnly,operationNonce:binding.nonce,
      intentDigest:binding.intentDigest,state,...(counts?{counts:Object.freeze({...counts})}:{}),
      productionAuthorized:!syntheticOnly});
    check(await journal(metadata)===true,'operator_journal_unacknowledged');
  }
  try{
    await stamp('intent-recorded');
    writer=await pool.connect();phase='transaction';
    await setupScoped(writer,true);
    const writerPid=await proveScopedTransaction(writer,scope,{write:true});
    check(Number.isSafeInteger(writerPid)&&writerPid>0,'operator_writer_identity');
    if(!syntheticOnly){check(Date.now()<binding.expiresAt,'owner_intent_expired');await assertOwnerDatabaseFence(writer,expectedDbAddress,0);}
    await writer.query('LOCK TABLE public.users, public.user_contact_successor_indexes IN SHARE ROW EXCLUSIVE MODE NOWAIT');
    await requireEmptySuccessor(writer);
    const {tally,plans}=await census(writer,ctx,batchSize);
    check(!blockers(tally)&&equalCounts(tally,binding.approvedCounts)&&plans.length===tally.repairableRows,'apply_evidence');
    for(const plan of plans){requireProof(proofContext(env),ctx.proof);await applyRow(writer,plan,ctx);}
    const post=(await census(writer,ctx,batchSize,{collectPlans:false})).tally;
    requireCompletedCensus(tally,post);
    await requireEmptySuccessor(writer);
    check(await proveScopedTransaction(writer,scope,{write:true})===writerPid,'operator_writer_identity');
    requireProof(proofContext(env),ctx.proof);
    if(!syntheticOnly){check(Date.now()<binding.expiresAt,'owner_intent_expired');await assertOwnerDatabaseFence(writer,expectedDbAddress,0);}
    await stamp('commit-pending',post);phase='commit-pending';
    await writer.query('COMMIT');phase='committed-unverified';
    // Keep the acknowledged writer checked out until the distinct reader
    // has completed: a pooled reconnect must not reuse its physical session.
    // No further DML or retry is permitted after COMMIT.
    await stamp('commit-acknowledged');
    reader=await pool.connect();
    await setupScoped(reader,false);
    const readerPid=await proveScopedTransaction(reader,scope);
    check(Number.isSafeInteger(readerPid)&&readerPid>0&&readerPid!==writerPid,'operator_independent_reader');
    if(!syntheticOnly)await assertOwnerDatabaseFence(reader,expectedDbAddress,1);
    await requireEmptySuccessor(reader);
    const independent=(await census(reader,ctx,batchSize,{collectPlans:false})).tally;
    requireCompletedCensus(tally,independent);
    check(equalCounts(post,independent),'operator_post_readback_mismatch');
    check(await proveScopedTransaction(reader,scope)===readerPid,'operator_independent_reader');
    requireProof(proofContext(env),ctx.proof);
    if(!syntheticOnly)await assertOwnerDatabaseFence(reader,expectedDbAddress,1);
    await reader.query('COMMIT');
    await stamp('readback-verified',independent);phase='verified';
    return Object.freeze({syntheticOnly,productionAuthorized:!syntheticOnly,strictReadiness:false,activationChanged:false,
      intentDigest:binding.intentDigest,updatedRows:plans.length,independentReadbackVerified:true,counts:Object.freeze({...independent})});
  }catch(error){
    if(phase==='commit-pending'||phase==='committed-unverified'){
      // A missing acknowledgement can mean COMMIT actually succeeded.
      // Never claim rollback, retry apply or reopen the stopped fleet.
      try{await stamp('reconciliation-required-no-retry');}catch(_){}
      throw fail('operator_commit_or_readback_uncertain');
    }
    if(phase==='transaction'&&writer){
      try{await writer.query('ROLLBACK');await stamp('rolled-back');}
      catch(_){phase='rollback-uncertain';try{await stamp('reconciliation-required-no-retry');}catch(__){}throw fail('operator_rollback_uncertain');}
    }
    if(typeof error?.code==='string'&&error.code.startsWith('contact_missing_pair_'))throw error;
    throw fail('operator_refused');
  }finally{
    // Unknown COMMIT/session state must not return a pooled writer as clean.
    if(writer)writer.release(['commit-pending','rollback-uncertain'].includes(phase)?Error('Uncertain scoped transaction'):undefined);
    if(reader)reader.release(phase==='verified'?undefined:Error('Unverified scoped readback'));
  }
}

// A local test is not authority to run a production operation. A distinct
// reviewed source change must supply a trusted owner package adapter/fleet
// lock and approval binding, not expose this function via env or a CLI flag.
async function repairMissingUserContacts(){throw fail('owner_maintenance_inactive');}
// Explicit private maintenance entry only. There is still no public/web/
// scheduled repair path. The local coordinator separately verifies actual
// owner approval, recovery, source, backup and external writer fence;
// the signed one-use intent binds those independently verified facts.
async function runPrivateOwnerContactRepair(pool,{authority,configBytes,journalRoot,batchSize=250}={}){
  check(process.env.NODE_ENV!=='test'&&Buffer.isBuffer(configBytes)&&configBytes.length>0&&configBytes.length<=2*1024*1024
    &&Number.isSafeInteger(batchSize)&&batchSize>=1&&batchSize<=MAX_ROWS,'owner_maintenance_inactive');
  const {consumeOwnerContactRepairIntent}=require('../scripts/contactRepairOwnerIntent.cjs');
  const signed=consumeOwnerContactRepairIntent(authority),intent=signed.intent;
  check(digestEqual(crypto.createHash('sha256').update(configBytes).digest('hex'),intent.configDigest),'owner_config_digest');
  const env=Object.create(null),{TextDecoder}=require('node:util');let durable;
  try{
    const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(configBytes);
    check(!text.includes('\u0000')&&!text.includes('\r'),'owner_config_format');
    const lines=text.endsWith('\n')?text.slice(0,-1).split('\n'):text.split('\n');
    for(const line of lines){const i=line.indexOf('=');check(i>0&&/^[A-Za-z_][A-Za-z0-9_]*$/.test(line.slice(0,i))&&!Object.hasOwn(env,line.slice(0,i)),'owner_config_format');env[line.slice(0,i)]=line.slice(i+1);}
    const scope=validatedScope(intent.expectedScope),ctx=proofContext(env);requireProof(ctx,intent.expectedKeyProof);
    check(ctx.proof.blindIndexKeySource==='dedicated','owner_dedicated_root_required');
    const binding=Object.freeze({nonce:intent.operationNonce,intentDigest:signed.intentDigest,approvedCounts:intent.approvedCounts,expiresAt:intent.expiresAt});
    durable=require('../scripts/contactRepairDurableJournal.cjs').createOwnerContactRepairDurableJournal({root:journalRoot,binding:signed});
    return await runBoundOperator(pool,{env,scope,ctx,binding,journal:durable.stamp,batchSize,syntheticOnly:false,expectedDbAddress:intent.expectedDbAddress});
  }finally{durable?.close();for(const k of Object.keys(env))delete env[k];}
}
module.exports=Object.freeze({repairMissingUserContacts,censusConfiguredUserContacts,runPrivateOwnerContactRepair,recordScopedContactVerification,verifyScopedContactVerification,...(process.env.NODE_ENV==='test'?{
  testOnly:Object.freeze({
    keyProof(env){check(env&&env!==process.env,'synthetic_env_required');return proofContext(env).proof;},
    run(pool,options){check(options?.env&&options.env!==process.env,'synthetic_env_required');return runSynthetic(pool,options);},
    operatorFixture(pool,options){return runOperatorFixture(pool,options);}
  })}: {})});
