'use strict';

/** Code-only owner coverage; no runtime identity or recovery import. */
const {performance}=require('node:perf_hooks');
const {loadKeyring,deriveBootstrapDek,_internals}=require('../utils/encryptionKeyring');
const {BIRTH_YEAR_CONTEXT,encryptBirthYear}=require('./phase2IdentityFields');
const OWNER_VERIFY_BIRTH_YEAR_PROOF_ENABLED=false;
const VERIFY_BIRTH_YEAR_READ_MIGRATION_ACTIVE=false;
const VERIFY_BIRTH_YEAR_MUTATION_ACTIVE=false;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FIELDS=['id','user_id','birth_year','birth_year_encrypted','age_attested_at','entity_type','status','tier','created_at','updated_at'];
const COUNTS=['legacyNull','legacyPresent','invalidLegacy','absentUnattested','missingAttested','missingCiphertext',
  'malformed','invalidBinding','invalidMetadata','legacyV1Unbound','unknownGeneration','wrongPurpose','authenticationFailed',
  'invalidCiphertextValue','legacyMismatch','activeGeneration','retiredGeneration','manualReview',
  'planRows','planLegacyOnly','planRetainedLegacy','planGenerationRotation'];
const counters=()=>Object.fromEntries(COUNTS.map(k=>[k,0]));
const failure=()=>new Error('Verify birth-year proof unavailable; no usable proof');
function canonicalSegment(s,length){
  if(typeof s!=='string'||!/^[A-Za-z0-9_-]*$/.test(s))return false;
  const b=Buffer.from(s,'base64url');
  return b.toString('base64url')===s&&(length===undefined||b.length===length);
}
function explicitKeys(env){
  try{
    const pinned=Object.freeze({OXSTEED_KEK:env.OXSTEED_KEK,OXSTEED_DEK_KEYRING:env.OXSTEED_DEK_KEYRING,ENCRYPTION_KEY:env.ENCRYPTION_KEY});
    const ring=loadKeyring(pinned),active=ring.activeByPurpose.get('identity');
    if(ring.mode!=='explicit-wrapped'||ring.kekSource!=='OXSTEED_KEK'||!active||active.keyId.includes('bootstrap'))throw new Error();
    const kek=Buffer.from(pinned.OXSTEED_KEK.trim(),'hex');
    const legacy=pinned.ENCRYPTION_KEY?(/^[0-9a-f]{64}$/i.test(pinned.ENCRYPTION_KEY.trim())?Buffer.from(pinned.ENCRYPTION_KEY.trim(),'hex'):null):null;
    if((pinned.ENCRYPTION_KEY&&!legacy)||(legacy&&legacy.equals(kek))||active.dek.equals(kek)||
      active.dek.equals(deriveBootstrapDek(kek,'identity'))||
      (legacy&&(active.dek.equals(legacy)||active.dek.equals(deriveBootstrapDek(legacy,'identity')))))throw new Error();
    const distinct=new Set();
    for(const entry of ring.keys.values()){
      const hex=entry.dek.toString('hex');if(distinct.has(hex))throw new Error();distinct.add(hex);
    }
    const raw=JSON.parse(pinned.OXSTEED_DEK_KEYRING);
    for(const record of Array.isArray(raw)?raw:raw.keys){
      const p=record.wrapped.split('.');
      if(p.length!==4||p[0]!=='w1'||!canonicalSegment(p[1],12)||!canonicalSegment(p[2],32)||!canonicalSegment(p[3],16))throw new Error();
    }
    return {ring,activeKeyId:active.keyId,env:pinned};
  }catch{throw new Error('Explicit Verify birth-year proof keys required');}
}
function validYear(value){return Number.isInteger(value)&&value>=1900&&value<=2100;}
function validStamp(value){return typeof value==='string'&&value.length<=80&&Number.isFinite(Date.parse(value));}
function inspect(row,keys){
  const out=counters(),actions={};
  const manual=()=>{out.manualReview=1;return {out,actions:{},value:null};};
  if(!row||FIELDS.some(k=>!Object.hasOwn(row,k))||typeof row.id!=='string'||!UUID.test(row.id)){
    out.malformed++;return manual();
  }
  if(typeof row.user_id!=='string'||!UUID.test(row.user_id)){out.invalidBinding++;return manual();}
  if(!['person','business','restaurant','helper','station','circle'].includes(row.entity_type)||
     !['active','suspended','revoked'].includes(row.status)||!Number.isInteger(row.tier)||row.tier<0||row.tier>3||
     !validStamp(row.created_at)||!validStamp(row.updated_at)||(row.age_attested_at!==null&&!validStamp(row.age_attested_at))){
    out.invalidMetadata++;return manual();
  }
  const legacy=row.birth_year,cipher=row.birth_year_encrypted;
  if(legacy===null)out.legacyNull++;
  else{
    out.legacyPresent++;
    if(!validYear(legacy)){out.invalidLegacy++;return manual();}
  }
  if(row.cipherOversized===true){out.malformed++;return manual();}
  if(cipher===null){
    if(legacy===null){
      // Nullable by schema; a recorded attestation with neither storage
      // form is observable missing evidence, never infer a birth year.
      if(row.age_attested_at!==null){out.missingAttested++;return manual();}
      out.absentUnattested++;return {out,actions,value:null};
    }
    out.missingCiphertext++;out.planLegacyOnly++;out.planRows++;actions.legacyOnly=true;
    return {out,actions,value:legacy};
  }
  if(typeof cipher==='string'&&/^[0-9a-f]{32}:[0-9a-f]{32}:(?:[0-9a-f]{2})*$/i.test(cipher)){
    out.legacyV1Unbound++;return manual();
  }
  const parts=typeof cipher==='string'?cipher.split('.'):[];
  if(parts.length!==5||parts[0]!=='v2'||!/^[a-z][a-z0-9-]{1,63}$/.test(parts[1])||
      !canonicalSegment(parts[2],12)||!canonicalSegment(parts[3])||!canonicalSegment(parts[4],16)){
    out.malformed++;return manual();
  }
  const key=keys.ring.keys.get(parts[1]);
  if(!key){out.unknownGeneration++;return manual();}
  if(key.purpose!=='identity'){out.wrongPurpose++;return manual();}
  let text;
  try{text=_internals.decryptWithKeyring(keys.ring,cipher,{...BIRTH_YEAR_CONTEXT,rowId:row.user_id},keys.env);}
  catch{out.authenticationFailed++;return manual();}
  // The actual writer uses String(integer) exactly. Never accept
  // ambiguous strings through coercion (spaces, leading zeros, decimals).
  if(!/^\d{4}$/.test(text)||!validYear(Number(text))){out.invalidCiphertextValue++;return manual();}
  const value=Number(text);
  if(key.keyId===keys.activeKeyId)out.activeGeneration++;else out.retiredGeneration++;
  if(legacy!==null&&legacy!==value){out.legacyMismatch++;return manual();}
  if(legacy!==null){actions.retainedLegacy=true;out.planRetainedLegacy++;}
  if(out.retiredGeneration){actions.generationRotation=true;out.planGenerationRotation++;}
  if(Object.keys(actions).length)out.planRows++;
  return {out,actions,value};
}
function buildBirthYearCasPlan(row,env){
  const keys=explicitKeys(env),{out,actions,value}=inspect(row,keys);
  if(out.manualReview||!out.planRows)return null;
  let cipher=row.birth_year_encrypted;
  if(actions.legacyOnly||actions.generationRotation){
    cipher=encryptBirthYear(row.user_id,value,keys.env);
    if(!cipher.startsWith('v2.'+keys.activeKeyId+'.')||
        _internals.decryptWithKeyring(keys.ring,cipher,{...BIRTH_YEAR_CONTEXT,rowId:row.user_id},keys.env)!==String(value))throw failure();
  }
  return {
    sql:`UPDATE public.verify_identities SET birth_year=NULL,birth_year_encrypted=$2
      WHERE id=$1::uuid AND user_id IS NOT DISTINCT FROM $3::uuid
        AND birth_year IS NOT DISTINCT FROM $4::smallint AND birth_year_encrypted IS NOT DISTINCT FROM $5
        AND age_attested_at IS NOT DISTINCT FROM $6::timestamptz AND entity_type IS NOT DISTINCT FROM $7
        AND status IS NOT DISTINCT FROM $8 AND tier IS NOT DISTINCT FROM $9::smallint
        AND created_at IS NOT DISTINCT FROM $10::timestamptz AND updated_at IS NOT DISTINCT FROM $11::timestamptz`,
    params:[row.id,cipher,row.user_id,row.birth_year,row.birth_year_encrypted,row.age_attested_at,row.entity_type,row.status,
      row.tier,row.created_at,row.updated_at],
  };
}
function bounds(options={}){
  const result={batchSize:100,maxRows:50000,maxDurationMs:120000,...options};
  for(const[k,cap]of Object.entries({batchSize:250,maxRows:50000,maxDurationMs:120000})){
    if(!Number.isSafeInteger(result[k])||result[k]<1||result[k]>cap)throw new Error('Invalid Verify birth-year proof bounds');
  }
  return result;
}
async function verifyBirthYearCoverage(client,{env,mode='verify',limits:options}={}){
  if(!['verify','plan'].includes(mode))throw new Error('Invalid Verify birth-year proof mode');
  const keys=explicitKeys(env),limits=bounds(options);
  const report={evidenceMode:'verify-birth-year-storage-only',mode,activeKeyId:keys.activeKeyId,keyringMode:'explicit-wrapped',
    binding:'current-owner-not-immutable-row',historicalTransferBindingProved:false,ageEligibilityAssessed:false,
    checked:0,complete:false,zeroCoverageDebt:false,...counters()};
  const deadline=performance.now()+limits.maxDurationMs;
  let began=false;
  try{
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');began=true;
    await client.query("SET LOCAL statement_timeout = '5s'");
    await client.query('SET LOCAL row_security = off');
    const posture=await client.query("SELECT current_setting('transaction_isolation') AS isolation,current_setting('transaction_read_only') AS read_only,current_setting('row_security') AS row_security");
    if(posture.rows.length!==1||posture.rows[0].isolation!=='repeatable read'||
        posture.rows[0].read_only!=='on'||posture.rows[0].row_security!=='off')throw failure();
    const pk=await client.query(`SELECT a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type
      FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
      WHERE i.indrelid='public.verify_identities'::regclass AND i.indisprimary`);
    if(pk.rows.length!==1||pk.rows[0].name!=='id'||pk.rows[0].type!=='uuid')throw failure();
    const relation=await client.query(`SELECT relkind,EXISTS(SELECT 1 FROM pg_inherits WHERE inhparent=c.oid) AS children
      FROM pg_class c WHERE c.oid='public.verify_identities'::regclass`);
    if(relation.rows.length!==1||relation.rows[0].relkind!=='r'||relation.rows[0].children!==false)throw failure();
    // Assert the observed NOT NULL UNIQUE owner relation too; this does
    // not make the owner immutable or authenticate historical transfers.
    const owner=await client.query(`SELECT a.attnotnull, EXISTS(
      SELECT 1 FROM pg_index i WHERE i.indrelid=a.attrelid AND i.indisunique AND i.indisvalid
        AND i.indnkeyatts=1 AND i.indkey[0]=a.attnum AND i.indpred IS NULL
      ) AS unique_owner FROM pg_attribute a WHERE a.attrelid='public.verify_identities'::regclass
      AND a.attname='user_id' AND NOT a.attisdropped`);
    if(owner.rows.length!==1||owner.rows[0].attnotnull!==true||owner.rows[0].unique_owner!==true)throw failure();
    let after=null;
    while(performance.now()<deadline){
      const take=Math.min(limits.batchSize,limits.maxRows-report.checked);
      const {rows}=await client.query(`SELECT id::text AS id,user_id::text AS user_id,birth_year,
        CASE WHEN octet_length(birth_year_encrypted)<=4096 THEN birth_year_encrypted END AS birth_year_encrypted,
        COALESCE(octet_length(birth_year_encrypted)>4096,FALSE) AS "cipherOversized",
        age_attested_at::text AS age_attested_at,entity_type,status,tier,created_at::text AS created_at,updated_at::text AS updated_at
        FROM public.verify_identities WHERE ($1::uuid IS NULL OR id>$1::uuid) ORDER BY verify_identities.id LIMIT $2`,[after,take+1]);
      for(const row of rows.slice(0,take)){
        if(performance.now()>=deadline)break;
        const {out}=inspect(row,keys);
        for(const key of COUNTS)report[key]+=out[key];
        report.checked++;after=row.id;
      }
      if(performance.now()>=deadline)break;
      if(rows.length<=take){report.complete=true;break;}
      if(report.checked>=limits.maxRows)break;
    }
    await client.query('COMMIT');began=false;
  }catch{
    if(began){try{await client.query('ROLLBACK');}catch{}}
    throw failure();
  }
  report.zeroCoverageDebt=report.complete&&report.legacyNull===report.checked&&report.manualReview===0&&
    report.planRows===0&&report.activeGeneration+report.absentUnattested===report.checked;
  return report;
}
async function runOwnerVerifyBirthYearCoverage({pool,mode,limits}={}){
  if(!OWNER_VERIFY_BIRTH_YEAR_PROOF_ENABLED)throw new Error('Verify birth-year owner proof is disabled in this release');
  explicitKeys(process.env);
  const client=await (pool||require('../db')).connect();
  try{return await verifyBirthYearCoverage(client,{env:process.env,mode,limits});}
  finally{client.release();}
}
function applyVerifyBirthYearMigration(){throw new Error('Verify birth-year migration is inactive');}
module.exports={OWNER_VERIFY_BIRTH_YEAR_PROOF_ENABLED,VERIFY_BIRTH_YEAR_READ_MIGRATION_ACTIVE,VERIFY_BIRTH_YEAR_MUTATION_ACTIVE,
  runOwnerVerifyBirthYearCoverage,applyVerifyBirthYearMigration,
  ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({verifyBirthYearCoverage,buildBirthYearCasPlan})}:{})};
