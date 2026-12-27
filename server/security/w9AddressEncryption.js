'use strict';

const {performance}=require('node:perf_hooks');
const activation=require('./w9AddressActivation');
const {loadKeyring,deriveBootstrapDek,_internals}=require('../utils/encryptionKeyring');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PREFIX='w9-address:v1:';
const MAX_BYTES=1024*1024,MAX_CIPHER_BYTES=2*MAX_BYTES+4096;
const failure=()=>new Error('W9 address encryption unavailable');
function assert(value){if(!value)throw failure();}
function canonicalSegment(s,length){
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
      assert(p.length===4&&p[0]==='w1'&&canonicalSegment(p[1],12)&&canonicalSegment(p[2],32)&&canonicalSegment(p[3],16));
    }
    return {ring,activeKeyId:active.keyId,env:pinned};
  }catch{throw failure();}
}
function recordId(value){
  const str=String(value);
  assert(/^(0|-?[1-9][0-9]{0,9})$/.test(str)&&Number.isInteger(Number(str))&&Number(str)>=-2147483648&&Number(str)<=2147483647);
  return str;
}
function context(row){
  assert(row&&typeof row.user_id==='string'&&UUID.test(row.user_id));
  return {purpose:'address',table:'w9_address_private',column:'address_encrypted',rowId:JSON.stringify([recordId(row.id),row.user_id])};
}
function validText(value){
  return typeof value==='string'&&!value.includes('\0')&&Buffer.byteLength(value,'utf8')<=MAX_BYTES&&Buffer.from(value,'utf8').toString('utf8')===value;
}
function encode(row,keys){
  assert(validText(row.address));
  const envelope=_internals.encryptWithKeyring(keys.ring,PREFIX+JSON.stringify(row.address),context(row));
  assert(read(row,envelope,keys).value===row.address);
  return envelope;
}
function read(row,envelope,keys){
  assert(typeof envelope==='string'&&Buffer.byteLength(envelope,'utf8')<=MAX_CIPHER_BYTES);
  const p=envelope.split('.');
  assert(p.length===5&&p[0]==='v2'&&/^[a-z][a-z0-9-]{1,63}$/.test(p[1])&&
    canonicalSegment(p[2],12)&&canonicalSegment(p[3])&&canonicalSegment(p[4],16));
  const key=keys.ring.keys.get(p[1]);assert(key&&key.purpose==='address');
  const plain=_internals.decryptWithKeyring(keys.ring,envelope,context(row),keys.env);
  assert(plain.startsWith(PREFIX));
  const value=JSON.parse(plain.slice(PREFIX.length));
  assert(validText(value)&&PREFIX+JSON.stringify(value)===plain);
  return {value,keyId:p[1],current:p[1]===keys.activeKeyId};
}
async function insertNewW9Address(client,row,keys){
  try {
    assert(activation.dualWrite);
    const envelope=encode(row,keys);
    // A new W9 parent has just been inserted by the existing transaction.
    // This private derived row commits with it and the existing user flags.
    const {rows}=await client.query(
      'INSERT INTO public.w9_address_private(w9_record_id,address_encrypted) VALUES($1,$2) RETURNING address_encrypted',
      [recordId(row.id),envelope]);
    assert(rows.length===1&&rows[0].address_encrypted===envelope&&read(row,rows[0].address_encrypted,keys).value===row.address);
  }catch{throw failure();}
}
const COUNTS=['missing','invalid','ownerless','oversized','mismatch','authenticatedCurrent','authenticatedRetired'];
const counters=()=>Object.fromEntries(COUNTS.map(k=>[k,0]));
function inspect(row,keys){
  const out=counters();
  if(!row||typeof row.id!=='string'){out.invalid++;return out;}
  try{recordId(row.id);}catch{out.invalid++;return out;}
  if(row.user_id===null){out.ownerless++;return out;}
  if(row.addressOversized||row.cipherOversized){out.oversized++;return out;}
  if(!validText(row.address)||!UUID.test(row.user_id)){out.invalid++;return out;}
  if(row.address_encrypted===null){out.missing++;return out;}
  try{
    const proof=read(row,row.address_encrypted,keys);
    if(proof.value!==row.address){out.mismatch++;return out;}
    out[proof.current?'authenticatedCurrent':'authenticatedRetired']++;
  }catch{out.invalid++;}
  return out;
}
const PROJECTION=`w.id::text AS id,w.user_id::text AS user_id,
  w.signed_at::text AS signed_at,w.year_applicable,w.created_at::text AS created_at,
  CASE WHEN octet_length(w.address)<=${MAX_BYTES} THEN w.address END AS address,
  COALESCE(octet_length(w.address)>${MAX_BYTES},FALSE) AS "addressOversized",
  CASE WHEN octet_length(p.address_encrypted)<=${MAX_CIPHER_BYTES} THEN p.address_encrypted END AS address_encrypted,
  COALESCE(octet_length(p.address_encrypted)>${MAX_CIPHER_BYTES},FALSE) AS "cipherOversized"`;
function safeBound(value,cap){assert(Number.isSafeInteger(value)&&value>=1&&value<=cap);return value;}
async function validateSchema(client){
    const pk=await client.query(`SELECT a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type
      FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
      WHERE i.indrelid='public.w9_records'::regclass AND i.indisprimary`);
    assert(pk.rows.length===1&&pk.rows[0].name==='id'&&pk.rows[0].type==='integer');
    const sidecar=await client.query(`SELECT a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type,
      EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid=i.indrelid AND c.contype='f'
        AND c.confrelid='public.w9_records'::regclass AND c.convalidated AND c.confdeltype='c'
        AND c.conkey=ARRAY[a.attnum]::smallint[]
        AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.confrelid AND attname='id')]::smallint[]) AS fk
      FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
      WHERE i.indrelid='public.w9_address_private'::regclass AND i.indisprimary`);
    assert(sidecar.rows.length===1&&sidecar.rows[0].name==='w9_record_id'&&sidecar.rows[0].type==='integer'&&sidecar.rows[0].fk===true);
    const relation=await client.query(`SELECT relkind,EXISTS(SELECT 1 FROM pg_inherits WHERE inhparent=c.oid) AS children
      FROM pg_class c WHERE c.oid IN ('public.w9_records'::regclass,'public.w9_address_private'::regclass)`);
    assert(relation.rows.length===2&&relation.rows.every(row=>row.relkind==='r'&&row.children===false));
}
async function verify(client,{env=process.env,batchSize=5,maxRows=20000,maxDurationMs=120000}={}){
  const keys=prepareKeys(env);
  safeBound(batchSize,25);safeBound(maxRows,20000);safeBound(maxDurationMs,120000);
  const report={evidenceMode:'w9-address-sidecar-only',activeKeyId:keys.activeKeyId,checked:0,complete:false,ready:false,...counters()};
  const deadline=performance.now()+maxDurationMs;
  let began=false,after=null;
  try{
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');began=true;
    await client.query("SET LOCAL statement_timeout = '5s'");
    await client.query('SET LOCAL row_security = off');
    const posture=await client.query("SELECT current_setting('transaction_isolation') AS isolation,current_setting('transaction_read_only') AS read_only,current_setting('row_security') AS row_security");
    assert(posture.rows.length===1&&posture.rows[0].isolation==='repeatable read'&&posture.rows[0].read_only==='on'&&posture.rows[0].row_security==='off');
    await validateSchema(client);
    while(performance.now()<deadline){
      const take=Math.min(batchSize,maxRows-report.checked);
      const {rows}=await client.query(
        `SELECT ${PROJECTION} FROM public.w9_records w LEFT JOIN public.w9_address_private p ON p.w9_record_id=w.id
         WHERE ($1::int IS NULL OR w.id>$1::int) ORDER BY w.id LIMIT $2`,[after,take+1]);
      for(const row of rows.slice(0,take)){
        if(performance.now()>=deadline)break;
        const counts=inspect(row,keys);for(const key of COUNTS)report[key]+=counts[key];
        report.checked++;after=recordId(row.id);
      }
      if(performance.now()>=deadline)break;
      if(rows.length<=take){report.complete=true;break;}
      if(report.checked>=maxRows)break;
    }
    const orphan=await client.query('SELECT COUNT(*)::int AS n FROM public.w9_address_private p LEFT JOIN public.w9_records w ON w.id=p.w9_record_id WHERE w.id IS NULL');
    report.orphan=Number(orphan.rows[0].n);
    await client.query('COMMIT');began=false;
  }catch{if(began){try{await client.query('ROLLBACK');}catch{}}throw failure();}
  report.ready=report.complete&&report.orphan===0&&report.authenticatedCurrent===report.checked;
  return report;
}
// Run bounded owner-only missing-sidecar or retired-key repair in one
// transaction, taking parent row locks first, then projecting exact source
// and old sidecar. No original W9 field is ever modified.
async function repairBatch(client,{env=process.env,mode='apply',limit=10}={}){
  assert(['apply','rotate'].includes(mode));safeBound(limit,25);
  const keys=prepareKeys(env),result={mode,activeKeyId:keys.activeKeyId,checked:0,changed:0,skipped:0,invalid:0};
  let began=false;
  try{
    await client.query('BEGIN');began=true;
    await client.query("SET LOCAL statement_timeout = '5s'");
    await client.query('SET LOCAL row_security = off');
    await validateSchema(client);
    const predicate=mode==='apply'?'p.w9_record_id IS NULL':"p.w9_record_id IS NOT NULL AND p.address_encrypted NOT LIKE ('v2.' || $2 || '.%')";
    const params=mode==='apply'?[limit]:[limit,keys.activeKeyId];
    const {rows:ids}=await client.query(`SELECT w.id::text AS id FROM public.w9_records w
      LEFT JOIN public.w9_address_private p ON p.w9_record_id=w.id WHERE ${predicate} ORDER BY w.id LIMIT $1 FOR UPDATE OF w SKIP LOCKED`,params);
    for(const {id}of ids){
      result.checked++;
      const {rows}=await client.query(`SELECT ${PROJECTION} FROM public.w9_records w LEFT JOIN public.w9_address_private p ON p.w9_record_id=w.id WHERE w.id=$1::int`,[id]);
      if(rows.length!==1){result.skipped++;continue;}
      const row=rows[0],classified=inspect(row,keys);
      if((mode==='apply'&&!classified.missing)||(mode==='rotate'&&!classified.authenticatedRetired)){
        if(classified.authenticatedCurrent)result.skipped++;else result.invalid++;
        continue;
      }
      const cipher=encode(row,keys);
      // Parent lock plus exact source CAS; rotation also matches old
      // shadow. No legal timestamps, status or retained content changed.
      const params=[recordId(row.id),cipher,row.user_id,row.address,row.signed_at,row.year_applicable,row.created_at];
      const where=`w.id=$1::int AND w.user_id IS NOT DISTINCT FROM $3::uuid AND w.address IS NOT DISTINCT FROM $4
        AND w.signed_at IS NOT DISTINCT FROM $5::timestamptz AND w.year_applicable IS NOT DISTINCT FROM $6::int
        AND w.created_at IS NOT DISTINCT FROM $7::timestamptz`;
      const change=mode==='apply'
        ? await client.query(`INSERT INTO public.w9_address_private(w9_record_id,address_encrypted)
            SELECT w.id,$2 FROM public.w9_records w WHERE ${where} ON CONFLICT DO NOTHING RETURNING address_encrypted`,params)
        : await client.query(`UPDATE public.w9_address_private p SET address_encrypted=$2 FROM public.w9_records w
            WHERE p.w9_record_id=w.id AND ${where} AND p.address_encrypted IS NOT DISTINCT FROM $8 RETURNING p.address_encrypted`,
            [...params,row.address_encrypted]);
      if(change.rows.length!==1){result.skipped++;continue;}
      assert(change.rows[0].address_encrypted===cipher&&read(row,cipher,keys).value===row.address);
      result.changed++;
    }
    await client.query('COMMIT');began=false;
    return result;
  }catch{if(began){try{await client.query('ROLLBACK');}catch{}}throw failure();}
}
async function runOwnerMaintenance({pool,mode='verify',options}={}){
  assert(activation.ownerMaintenance&&['verify','apply','rotate'].includes(mode));
  if(mode!=='verify')assert(activation.dualWrite);
  prepareKeys(process.env);
  const client=await (pool||require('../db')).connect();
  try{return mode==='verify'?await verify(client,{...options,env:process.env}):await repairBatch(client,{...options,mode,env:process.env});}
  finally{client.release();}
}
module.exports={prepareKeys,insertNewW9Address,runOwnerMaintenance,
  ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({verify,repairBatch,encode,read,inspect})}:{})};
