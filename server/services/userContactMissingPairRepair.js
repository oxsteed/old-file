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
async function census(client,ctx,batchSize){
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
      const plan=inspectRow(row,ctx,tally);if(plan)plans.push(plan);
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
// A local test is not authority to run a production operation. A distinct
// reviewed source change must supply a trusted owner package adapter/fleet
// lock and approval binding, not expose this function via env or a CLI flag.
async function repairMissingUserContacts(){throw fail('owner_maintenance_inactive');}
module.exports=Object.freeze({repairMissingUserContacts,...(process.env.NODE_ENV==='test'?{
  testOnly:Object.freeze({
    keyProof(env){check(env&&env!==process.env,'synthetic_env_required');return proofContext(env).proof;},
    run(pool,options){check(options?.env&&options.env!==process.env,'synthetic_env_required');return runSynthetic(pool,options);}
  })}: {})});
