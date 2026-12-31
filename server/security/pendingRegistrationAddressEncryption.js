'use strict';

const {performance}=require('node:perf_hooks');
const activation=require('./pendingRegistrationAddressActivation');
const {loadKeyring,deriveBootstrapDek,_internals}=require('../utils/encryptionKeyring');
const FIELDS=Object.freeze(['address_line1','zip_code']);
const PREFIX='pending-registration-address:v1:';
const MAX_BYTES=65536,MAX_CIPHER_BYTES=6*MAX_BYTES+4096;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const failure=()=>new Error('Pending registration address encryption unavailable');
function assert(value){if(!value)throw failure();}
function canonical(s,length){
  if(typeof s!=='string'||!/^[A-Za-z0-9_-]*$/.test(s))return false;
  const b=Buffer.from(s,'base64url');
  return b.toString('base64url')===s&&(length===undefined||b.length===length);
}
function prepareKeys(env=process.env){
  try{
    const pinned=Object.freeze({OXSTEED_KEK:env.OXSTEED_KEK,OXSTEED_DEK_KEYRING:env.OXSTEED_DEK_KEYRING,ENCRYPTION_KEY:env.ENCRYPTION_KEY});
    const ring=loadKeyring(pinned),active=ring.activeByPurpose.get('address');
    assert(ring.mode==='explicit-wrapped'&&ring.kekSource==='OXSTEED_KEK'&&active&&!active.keyId.includes('bootstrap'));
    const kek=Buffer.from(pinned.OXSTEED_KEK.trim(),'hex');
    const legacy=pinned.ENCRYPTION_KEY?(/^[0-9a-f]{64}$/i.test(pinned.ENCRYPTION_KEY.trim())?Buffer.from(pinned.ENCRYPTION_KEY.trim(),'hex'):null):null;
    assert((!pinned.ENCRYPTION_KEY||legacy)&&(!legacy||!legacy.equals(kek))&&!active.dek.equals(kek)&&
      !active.dek.equals(deriveBootstrapDek(kek,'address'))&&(!legacy||(!active.dek.equals(legacy)&&!active.dek.equals(deriveBootstrapDek(legacy,'address')))));
    const distinct=new Set();
    for(const entry of ring.keys.values()){
      const hex=entry.dek.toString('hex');assert(!distinct.has(hex));distinct.add(hex);
    }
    const raw=JSON.parse(pinned.OXSTEED_DEK_KEYRING);
    for(const record of Array.isArray(raw)?raw:raw.keys){
      const p=record.wrapped.split('.');
      assert(p.length===4&&p[0]==='w1'&&canonical(p[1],12)&&canonical(p[2],32)&&canonical(p[3],16));
    }
    return {ring,activeKeyId:active.keyId,env:pinned};
  }catch{throw failure();}
}
function recordId(value){
  assert(typeof value==='string'&&UUID.test(value));
  return value;
}
function ctx(row,field){
  assert(FIELDS.includes(field)&&row);
  // The draft UUID remains stable across bearer token rotation and the
  // nullable helper user linkage lifecycle. Neither mutable value is AAD.
  return {purpose:'address',table:'pending_registration_address_private',column:field+'_encrypted',rowId:recordId(row.id)};
}
function valid(field,value){
  if(value===null)return field==='address_line1';
  return typeof value==='string'&&!value.includes('\0')&&Buffer.byteLength(value,'utf8')<=MAX_BYTES&&
    Buffer.from(value,'utf8').toString('utf8')===value&&[...value].length<=(field==='address_line1'?255:20);
}
function readField(row,field,envelope,keys){
  assert(typeof envelope==='string'&&Buffer.byteLength(envelope,'utf8')<=MAX_CIPHER_BYTES);
  const p=envelope.split('.');
  assert(p.length===5&&p[0]==='v2'&&/^[a-z][a-z0-9-]{1,63}$/.test(p[1])&&canonical(p[2],12)&&canonical(p[3])&&canonical(p[4],16));
  const key=keys.ring.keys.get(p[1]);assert(key&&key.purpose==='address');
  const plain=_internals.decryptWithKeyring(keys.ring,envelope,ctx(row,field),keys.env);
  assert(plain.startsWith(PREFIX));
  const value=JSON.parse(plain.slice(PREFIX.length));
  assert(valid(field,value)&&PREFIX+JSON.stringify(value)===plain);
  return {value,current:p[1]===keys.activeKeyId};
}
function encode(row,keys){
  const values={};
  for(const field of FIELDS){
    assert(valid(field,row[field]));
    const envelope=_internals.encryptWithKeyring(keys.ring,PREFIX+JSON.stringify(row[field]),ctx(row,field));
    assert(readField(row,field,envelope,keys).value===row[field]);
    values[field+'_encrypted']=envelope;
  }
  return values;
}
function hydrate(row,expectedId,keys,{compareLegacy=false}={}){
  try{
    assert(row&&recordId(row.id)===recordId(expectedId));
    const out={...row};let current=true;
    for(const field of FIELDS){
      const proof=readField(row,field,row[field+'_encrypted'],keys);
      if(compareLegacy)assert(row[field]===proof.value);
      out[field]=proof.value;delete out[field+'_encrypted'];current=current&&proof.current;
    }
    delete out.addressOversized;delete out.cipherOversized;
    return {row:out,current};
  }catch{throw failure();}
}
const SHADOW=FIELDS.map(f=>`CASE WHEN octet_length(p.${f}_encrypted)<=${MAX_CIPHER_BYTES} THEN p.${f}_encrypted END AS ${f}_encrypted`).join(',');
const SOURCE=`l.id::text AS id,l.created_at::text AS created_at,l.updated_at::text AS updated_at,
  l.address_line1,l.zip_code,FALSE AS "addressOversized",${SHADOW},
  COALESCE(${FIELDS.map(f=>`octet_length(p.${f}_encrypted)>${MAX_CIPHER_BYTES}`).join(' OR ')},FALSE) AS "cipherOversized"`;
function missing(row){return FIELDS.every(f=>row[f+'_encrypted']===null);}
const GENERAL_FIELDS=Object.freeze(['id','token','email','password_hash','first_name','last_name','phone','city','state','country',
 'age_confirmed','role','default_mode','referral_ref','referral_link_code','signup_intent','signup_return_to','signup_device_fingerprint',
 'terms_accepted_at','terms_version','terms_acceptance_ip','terms_acceptance_ua','otp_code','otp_expires_at','otp_attempts','otp_locked_until','otp_last_sent_at','expires_at']);
const RESUME_FIELDS=Object.freeze(['id','token','first_name','last_name','phone','city','state','country','age_confirmed','role','default_mode','signup_intent','otp_code','otp_expires_at','otp_attempts','otp_locked_until','otp_last_sent_at','expires_at']);
const META_FIELDS=Object.freeze(['email','otp_last_sent_at','otp_expires_at','otp_locked_until','expires_at','terms_accepted_at','terms_version']);
const HELPER_FIELDS=Object.freeze(['id','token','email','password_hash','first_name','last_name','phone','city','state',
 'otp_code','otp_expires_at','otp_attempts','otp_locked_until','user_id','account_created','terms_accepted_at','terms_version','terms_acceptance_ip','terms_acceptance_ua','signup_device_fingerprint']);
const projection=(fields)=>fields.join(',');
function generalProjection(){return activation.strictRead?projection(GENERAL_FIELDS):'*';}
function resumeProjection(){return activation.strictRead?projection(RESUME_FIELDS):'*';}
function metadataProjection(){return activation.strictRead?projection(META_FIELDS):'*';}
function helperProjection(){return activation.strictRead?projection(HELPER_FIELDS):null;}
async function persistStage(client,saved,keys){
  assert(activation.dualWrite&&saved);
  const id=recordId(saved.id),cipher=encode(saved,keys);
  const result=await client.query(`INSERT INTO public.pending_registration_address_private(registration_id,address_line1_encrypted,zip_code_encrypted) VALUES($1,$2,$3)
    ON CONFLICT(registration_id) DO UPDATE SET address_line1_encrypted=EXCLUDED.address_line1_encrypted,zip_code_encrypted=EXCLUDED.zip_code_encrypted RETURNING *`,
    [id,cipher.address_line1_encrypted,cipher.zip_code_encrypted]);
  assert(result.rows.length===1&&hydrate({...saved,...result.rows[0]},id,keys,{compareLegacy:true}).current);
}
async function readVerifiedLocked(client,pending,{helper=false,resume=false}={}){
  assert(activation.strictRead&&activation.dualWrite&&pending);
  const id=recordId(pending.id),fields=helper?HELPER_FIELDS:resume?RESUME_FIELDS:GENERAL_FIELDS;
  // Caller has already validated OTP (and helper consent). For helper its
  // original SELECT already locks the row; for general verify/resume the
  // lock plus exact snapshot comparison rejects draft/token replacement.
  const {rows}=await client.query(`SELECT ${fields.map(f=>'l.'+f).join(',')},${SHADOW}
    FROM public.pending_registrations l LEFT JOIN public.pending_registration_address_private p ON p.registration_id=l.id
    WHERE l.id=$1::uuid AND l.token=$2 ${helper?"AND l.role='helper'":"AND l.expires_at>NOW()"} FOR UPDATE OF l`,[id,pending.token]);
  const equal=(a,b)=>a===b||(a instanceof Date&&b instanceof Date&&a.getTime()===b.getTime());
  if(rows.length!==1||fields.some(f=>!equal(rows[0][f],pending[f])))return null;
  // Exact existing helper expiry/lock semantics are already checked in its
  // original locked flow; general checks expire again under this lock.
  if(!helper&&(!rows[0].otp_expires_at||new Date(rows[0].otp_expires_at)<=new Date()||
    (rows[0].otp_locked_until&&new Date(rows[0].otp_locked_until)>new Date())))return null;
  const checked=hydrate(rows[0],id,prepareKeys()).row;
  return {address_line1:checked.address_line1,zip_code:checked.zip_code};
}
const COUNTS=['missing','invalid','oversized','mismatch','authenticatedCurrent','authenticatedRetired'];
const counters=()=>Object.fromEntries(COUNTS.map(k=>[k,0]));
function inspect(row,keys){
  const out=counters();
  try{recordId(row.id);}catch{out.invalid++;return out;}
  if(row.addressOversized||row.cipherOversized){out.oversized++;return out;}
  if(FIELDS.some(f=>!valid(f,row[f]))){out.invalid++;return out;}
  if(missing(row)){out.missing++;return out;}
  try{
    let current=true;
    for(const field of FIELDS){
      const proof=readField(row,field,row[field+'_encrypted'],keys);
      if(proof.value!==row[field]){out.mismatch++;return out;}
      current=current&&proof.current;
    }
    out[current?'authenticatedCurrent':'authenticatedRetired']++;
  }catch{out.invalid++;}
  return out;
}
async function validateSchema(client){
  const pk=await client.query(`SELECT a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type
    FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
    WHERE i.indrelid='public.pending_registrations'::regclass AND i.indisprimary`);
  assert(pk.rows.length===1&&pk.rows[0].name==='id'&&pk.rows[0].type==='uuid');
  const sidecar=await client.query(`SELECT a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type,
    EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid=i.indrelid AND c.contype='f'
      AND c.confrelid='public.pending_registrations'::regclass AND c.convalidated AND c.confdeltype='c'
      AND c.conkey=ARRAY[a.attnum]::smallint[]
      AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.confrelid AND attname='id')]::smallint[]) AS fk
    FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
    WHERE i.indrelid='public.pending_registration_address_private'::regclass AND i.indisprimary`);
  assert(sidecar.rows.length===1&&sidecar.rows[0].name==='registration_id'&&sidecar.rows[0].type==='uuid'&&sidecar.rows[0].fk===true);
  const relation=await client.query(`SELECT relkind,EXISTS(SELECT 1 FROM pg_inherits WHERE inhparent=c.oid) AS children FROM pg_class c
    WHERE c.oid IN ('public.pending_registrations'::regclass,'public.pending_registration_address_private'::regclass)`);
  assert(relation.rows.length===2&&relation.rows.every(row=>row.relkind==='r'&&row.children===false));
  const trigger=await client.query(`SELECT t.tgenabled,t.tgtype::int AS type,pg_get_triggerdef(t.oid) AS definition,p.prosrc
    FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
    WHERE t.tgrelid='public.pending_registrations'::regclass AND NOT t.tgisinternal
      AND t.tgname='trg_pending_registration_address_private_invalidate'`);
  const body=`BEGIN IF NEW.address_line1 IS DISTINCT FROM OLD.address_line1 OR NEW.zip_code IS DISTINCT FROM OLD.zip_code THEN DELETE FROM public.pending_registration_address_private WHERE registration_id=OLD.id; END IF; RETURN NEW; END`;
  assert(trigger.rows.length===1&&['O','A'].includes(trigger.rows[0].tgenabled)&&trigger.rows[0].type===17
    && /AFTER UPDATE OF address_line1, zip_code ON (?:public\.)?pending_registrations FOR EACH ROW EXECUTE FUNCTION (?:public\.)?invalidate_pending_registration_address_private\(\)/.test(trigger.rows[0].definition)
    && trigger.rows[0].prosrc.trim().replace(/\s+/g,' ')==body);

}
function bound(value,cap){assert(Number.isSafeInteger(value)&&value>=1&&value<=cap);}
async function verify(client,{env=process.env,batchSize=10,maxRows=50000,maxDurationMs=120000}={}){
  const keys=prepareKeys(env);bound(batchSize,50);bound(maxRows,50000);bound(maxDurationMs,120000);
  const report={evidenceMode:'pending-registration-address-sidecar-only',activeKeyId:keys.activeKeyId,checked:0,complete:false,ready:false,...counters()};
  const deadline=performance.now()+maxDurationMs;
  let began=false,after=null;
  try{
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');began=true;
    await client.query("SET LOCAL statement_timeout = '5s'");
    await client.query('SET LOCAL row_security = off');
    const {rows:posture}=await client.query("SELECT current_setting('transaction_isolation') AS isolation,current_setting('transaction_read_only') AS read_only,current_setting('row_security') AS row_security");
    assert(posture.length===1&&posture[0].isolation==='repeatable read'&&posture[0].read_only==='on'&&posture[0].row_security==='off');
    await validateSchema(client);
    while(performance.now()<deadline){
      const take=Math.min(batchSize,maxRows-report.checked);
      const {rows}=await client.query(`SELECT ${SOURCE} FROM public.pending_registrations l LEFT JOIN public.pending_registration_address_private p ON p.registration_id=l.id
        WHERE ($1::uuid IS NULL OR l.id>$1::uuid) ORDER BY l.id LIMIT $2`,[after,take+1]);
      for(const row of rows.slice(0,take)){
        if(performance.now()>=deadline)break;
        const c=inspect(row,keys);for(const k of COUNTS)report[k]+=c[k];
        report.checked++;after=recordId(row.id);
      }
      if(performance.now()>=deadline)break;
      if(rows.length<=take){report.complete=true;break;}
      if(report.checked>=maxRows)break;
    }
    const orphan=await client.query('SELECT COUNT(*)::int AS n FROM public.pending_registration_address_private p LEFT JOIN public.pending_registrations l ON l.id=p.registration_id WHERE l.id IS NULL');
    report.orphan=Number(orphan.rows[0].n);
    await client.query('COMMIT');began=false;
  }catch{if(began){try{await client.query('ROLLBACK');}catch{}}throw failure();}
  report.ready=report.complete&&report.orphan===0&&report.authenticatedCurrent===report.checked;
  return report;
}
async function repairBatch(client,{env=process.env,mode='apply',limit=10}={}){
  assert(['apply','rotate'].includes(mode));bound(limit,25);
  const keys=prepareKeys(env),result={mode,activeKeyId:keys.activeKeyId,checked:0,changed:0,skipped:0,invalid:0};
  let began=false;
  try{
    await client.query('BEGIN');began=true;
    await client.query("SET LOCAL statement_timeout = '5s'");
    await client.query('SET LOCAL row_security = off');
    await validateSchema(client);
    const predicate=mode==='apply'?'p.registration_id IS NULL':`p.registration_id IS NOT NULL AND (${FIELDS.map(f=>`p.${f}_encrypted NOT LIKE ('v2.' || $2 || '.%')`).join(' OR ')})`;
    const {rows:ids}=await client.query(`SELECT l.id::text AS id FROM public.pending_registrations l LEFT JOIN public.pending_registration_address_private p ON p.registration_id=l.id
      WHERE ${predicate} ORDER BY l.id LIMIT $1 FOR UPDATE OF l SKIP LOCKED`,mode==='apply'?[limit]:[limit,keys.activeKeyId]);
    for(const {id}of ids){
      result.checked++;
      const {rows}=await client.query(`SELECT ${SOURCE} FROM public.pending_registrations l LEFT JOIN public.pending_registration_address_private p ON p.registration_id=l.id
        WHERE l.id=$1::uuid`,[id]);
      if(rows.length!==1){result.skipped++;continue;}
      const row=rows[0],classification=inspect(row,keys);
      if((mode==='apply'&&!classification.missing)||(mode==='rotate'&&!classification.authenticatedRetired)){
        if(classification.authenticatedCurrent)result.skipped++;else result.invalid++;
        continue;
      }
      const cipher=encode(row,keys);
      const params=[recordId(row.id),cipher.address_line1_encrypted,cipher.zip_code_encrypted,row.address_line1,row.zip_code,row.created_at,row.updated_at];
      const where=`l.id=$1::uuid AND l.address_line1 IS NOT DISTINCT FROM $4 AND l.zip_code IS NOT DISTINCT FROM $5
        AND l.created_at IS NOT DISTINCT FROM $6::timestamptz AND l.updated_at IS NOT DISTINCT FROM $7::timestamptz`;
      const change=mode==='apply'
        ?await client.query(`INSERT INTO public.pending_registration_address_private(registration_id,address_line1_encrypted,zip_code_encrypted)
          SELECT l.id,$2,$3 FROM public.pending_registrations l WHERE ${where} ON CONFLICT DO NOTHING RETURNING *`,params)
        :await client.query(`UPDATE public.pending_registration_address_private p SET address_line1_encrypted=$2,zip_code_encrypted=$3
          FROM public.pending_registrations l WHERE p.registration_id=l.id AND ${where}
          AND p.address_line1_encrypted=$8 AND p.zip_code_encrypted=$9 RETURNING p.*`,
          [...params,...FIELDS.map(f=>row[f+'_encrypted'])]);
      if(change.rows.length!==1){result.skipped++;continue;}
      assert(hydrate({...row,...change.rows[0]},row.id,keys,{compareLegacy:true}).current);
      result.changed++;
    }
    await client.query('COMMIT');began=false;return result;
  }catch{if(began){try{await client.query('ROLLBACK');}catch{}}throw failure();}
}
async function runOwnerMaintenance({pool,mode='verify',options}={}){
  assert(activation.ownerMaintenance&&['verify','apply','rotate'].includes(mode));
  if(mode!=='verify')assert(activation.dualWrite);
  prepareKeys();
  const client=await (pool||require('../db')).connect();
  try{return mode==='verify'?await verify(client,{...options,env:process.env}):await repairBatch(client,{...options,env:process.env,mode});}
  finally{client.release();}
}
module.exports={prepareKeys,generalProjection,resumeProjection,metadataProjection,helperProjection,persistStage,readVerifiedLocked,runOwnerMaintenance,
  ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({verify,repairBatch,encode,hydrate,inspect})}:{})};
