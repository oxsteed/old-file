'use strict';

const {performance}=require('node:perf_hooks');
const activation=require('./legalAcceptanceIpActivation');
const {loadKeyring,deriveBootstrapDek,_internals}=require('../utils/encryptionKeyring');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PREFIX='legal-acceptance-ip:v1:';
const MAX_BYTES=65536,MAX_CIPHER_BYTES=8*MAX_BYTES+4096;
const failure=()=>new Error('Legal acceptance IP encryption unavailable');
function assert(value){if(!value)throw failure();}
function canonicalSegment(s,length){
  if(typeof s!=='string'||!/^[A-Za-z0-9_-]*$/.test(s))return false;
  const b=Buffer.from(s,'base64url');
  return b.toString('base64url')===s&&(length===undefined||b.length===length);
}
function prepareKeys(env=process.env){
  try{
    const pinned=Object.freeze({OXSTEED_KEK:env.OXSTEED_KEK,OXSTEED_DEK_KEYRING:env.OXSTEED_DEK_KEYRING,ENCRYPTION_KEY:env.ENCRYPTION_KEY});
    const ring=loadKeyring(pinned),active=ring.activeByPurpose.get('identity');
    assert(ring.mode==='explicit-wrapped'&&ring.kekSource==='OXSTEED_KEK'&&active&&!active.keyId.includes('bootstrap'));
    const kek=Buffer.from(pinned.OXSTEED_KEK.trim(),'hex');
    const legacy=pinned.ENCRYPTION_KEY?(/^[0-9a-f]{64}$/i.test(pinned.ENCRYPTION_KEY.trim())?Buffer.from(pinned.ENCRYPTION_KEY.trim(),'hex'):null):null;
    assert((!pinned.ENCRYPTION_KEY||legacy)&&(!legacy||!legacy.equals(kek))&&!active.dek.equals(kek)&&
      !active.dek.equals(deriveBootstrapDek(kek,'identity'))&&(!legacy||(!active.dek.equals(legacy)&&!active.dek.equals(deriveBootstrapDek(legacy,'identity')))));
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
const TEXT_BINDINGS=Object.freeze(['document_type','signature_first_name','signature_last_name','first_name','last_name','user_agent']);
const TIME_BINDINGS=Object.freeze(['accepted_at','created_at','signature_timestamp']);
const TIME_TYPES=Object.freeze(['timestamp without time zone','timestamp with time zone']);
function recordId(value){assert(typeof value==='string'&&UUID.test(value));return value;}
function context(row){
  assert(row&&typeof row.user_id==='string'&&UUID.test(row.user_id)&&
    (row.document_id===null||typeof row.document_id==='string'&&UUID.test(row.document_id))&&
    (row.document_type!==null||row.document_id!==null)&&
    Number.isInteger(row.version_number)&&row.version_number>=-2147483648&&row.version_number<=2147483647&&
    TEXT_BINDINGS.every(field=>row[field]===null||validText(row[field]))&&!row.contextOversized);
  const times=TIME_BINDINGS.map(field=>{
    const kind=row[field+'_type'],value=row[field];
    assert(TIME_TYPES.includes(kind)&&(value===null||typeof value==='string'&&/^-?[0-9]+(?:\.[0-9]{1,6})?$/.test(value)&&value.length<=40));
    return [field,kind,value];
  });
  return {purpose:'identity',table:'legal_acceptance_ip_private',column:'ip_address_encrypted',
    rowId:JSON.stringify(['legal-acceptance-ip-proof-v1',recordId(row.id),row.user_id,row.document_id,row.document_type,
      row.version_number,times,TEXT_BINDINGS.slice(1).map(field=>[field,row[field]])])};
}
function validText(value){
  return typeof value==='string'&&!value.includes('\0')&&Buffer.byteLength(value,'utf8')<=MAX_BYTES&&Buffer.from(value,'utf8').toString('utf8')===value;
}
function encode(row,keys){
  assert(row.ip_address===null||validText(row.ip_address));
  const envelope=_internals.encryptWithKeyring(keys.ring,PREFIX+JSON.stringify(row.ip_address),context(row));
  assert(read(row,envelope,keys).value===row.ip_address);
  return envelope;
}
function read(row,envelope,keys){
  assert(typeof envelope==='string'&&Buffer.byteLength(envelope,'utf8')<=MAX_CIPHER_BYTES);
  const p=envelope.split('.');
  assert(p.length===5&&p[0]==='v2'&&/^[a-z][a-z0-9-]{1,63}$/.test(p[1])&&
    canonicalSegment(p[2],12)&&canonicalSegment(p[3])&&canonicalSegment(p[4],16));
  const key=keys.ring.keys.get(p[1]);assert(key&&key.purpose==='identity');
  const plain=_internals.decryptWithKeyring(keys.ring,envelope,context(row),keys.env);
  assert(plain.startsWith(PREFIX));
  const value=JSON.parse(plain.slice(PREFIX.length));
  assert((value===null||validText(value))&&PREFIX+JSON.stringify(value)===plain);
  return {value,keyId:p[1],current:p[1]===keys.activeKeyId};
}
// Proof-only: no runtime accept/restore reader/writer. The current raw audit
// mirror and canonical type-only INSERT schema blockers are not waived.
function activationReady(){return false;}
const COUNTS=['missing','invalid','ownerless','oversized','mismatch','authenticatedCurrent','authenticatedRetired'];
const counters=()=>Object.fromEntries(COUNTS.map(k=>[k,0]));
function inspect(row,keys){
  const out=counters();
  if(!row||typeof row.id!=='string'){out.invalid++;return out;}
  try{recordId(row.id);}catch{out.invalid++;return out;}
  if(row.user_id===null){out.ownerless++;return out;}
  if(row.ipOversized||row.cipherOversized||row.contextOversized){out.oversized++;return out;}
  if(!(row.ip_address===null||validText(row.ip_address))||!UUID.test(row.user_id)){out.invalid++;return out;}
  try{context(row);}catch{out.invalid++;return out;}
  if(row.ip_address_encrypted===null){out.missing++;return out;}
  try{
    const proof=read(row,row.ip_address_encrypted,keys);
    if(proof.value!==row.ip_address){out.mismatch++;return out;}
    out[proof.current?'authenticatedCurrent':'authenticatedRetired']++;
  }catch{out.invalid++;}
  return out;
}
const PROJECTION=`w.id::text AS id,w.user_id::text AS user_id,w.document_id::text AS document_id,w.version_number,
  ${TIME_BINDINGS.map(field=>`extract(epoch FROM w.${field})::text AS ${field}, pg_typeof(w.${field})::text AS ${field}_type`).join(',')},
  ${TEXT_BINDINGS.map(field=>`CASE WHEN octet_length(w.${field})<=${MAX_BYTES} THEN w.${field} END AS ${field}`).join(',')},
  ${TEXT_BINDINGS.map(field=>`COALESCE(octet_length(w.${field})>${MAX_BYTES},FALSE)`).join(' OR ')} AS "contextOversized",
  CASE WHEN octet_length(w.ip_address)<=${MAX_BYTES} THEN w.ip_address END AS ip_address,
  COALESCE(octet_length(w.ip_address)>${MAX_BYTES},FALSE) AS "ipOversized",
  CASE WHEN octet_length(p.ip_address_encrypted)<=${MAX_CIPHER_BYTES} THEN p.ip_address_encrypted END AS ip_address_encrypted,
  COALESCE(octet_length(p.ip_address_encrypted)>${MAX_CIPHER_BYTES},FALSE) AS "cipherOversized"`;
function safeBound(value,cap){assert(Number.isSafeInteger(value)&&value>=1&&value<=cap);return value;}
async function validateSchema(client){
    const pk=await client.query(`SELECT a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type
      FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
      WHERE i.indrelid='public.user_legal_acceptances'::regclass AND i.indisprimary`);
    assert(pk.rows.length===1&&pk.rows[0].name==='id'&&pk.rows[0].type==='uuid');
    const sidecar=await client.query(`SELECT a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type,
      EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid=i.indrelid AND c.contype='f'
        AND c.confrelid='public.user_legal_acceptances'::regclass AND c.convalidated AND c.confdeltype='c'
        AND c.conkey=ARRAY[a.attnum]::smallint[]
        AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.confrelid AND attname='id')]::smallint[]) AS fk
      FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
      WHERE i.indrelid='public.legal_acceptance_ip_private'::regclass AND i.indisprimary`);
    assert(sidecar.rows.length===1&&sidecar.rows[0].name==='acceptance_id'&&sidecar.rows[0].type==='uuid'&&sidecar.rows[0].fk===true);
    const relation=await client.query(`SELECT relkind,EXISTS(SELECT 1 FROM pg_inherits WHERE inhparent=c.oid) AS children
      FROM pg_class c WHERE c.oid IN ('public.user_legal_acceptances'::regclass,'public.legal_acceptance_ip_private'::regclass)`);
    assert(relation.rows.length===2&&relation.rows.every(row=>row.relkind==='r'&&row.children===false));
    const columns=await client.query(`SELECT attname AS name,atttypid::regtype::text AS type,attnotnull AS required
      FROM pg_attribute WHERE attrelid='public.user_legal_acceptances'::regclass AND NOT attisdropped
      AND attname IN ('user_id','document_id','version_number','ip_address','accepted_at','created_at','signature_timestamp',
      'document_type','signature_first_name','signature_last_name','first_name','last_name','user_agent')`);
    const byName=Object.fromEntries(columns.rows.map(r=>[r.name,r]));
    assert(columns.rows.length===13&&byName.user_id.type==='uuid'&&byName.document_id.type==='uuid'&&
      byName.version_number.type==='integer'&&byName.version_number.required&&
      ['character varying','text'].includes(byName.ip_address.type)&&
      TIME_BINDINGS.every(field=>TIME_TYPES.includes(byName[field].type))&&
      TEXT_BINDINGS.every(field=>['character varying','text'].includes(byName[field].type)));
    const cipherColumn=await client.query(`SELECT atttypid::regtype::text AS type,attnotnull AS required
      FROM pg_attribute WHERE attrelid='public.legal_acceptance_ip_private'::regclass
      AND attname='ip_address_encrypted' AND NOT attisdropped`);
    assert(cipherColumn.rows.length===1&&cipherColumn.rows[0].type==='text'&&cipherColumn.rows[0].required);
    const trigger=await client.query(`SELECT t.tgenabled,t.tgtype::int AS type,p.proname,p.prosecdef,
      p.pronamespace::regnamespace::text AS namespace, t.tgattr::text AS columns
      FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
      WHERE t.tgrelid='public.user_legal_acceptances'::regclass AND t.tgname='trg_legal_acceptance_ip_private_invalidate'`);
    assert(trigger.rows.length===1&&['O','A'].includes(trigger.rows[0].tgenabled)&&trigger.rows[0].type===17&&
      trigger.rows[0].proname==='invalidate_legal_acceptance_ip_private'&&trigger.rows[0].prosecdef&&
      trigger.rows[0].namespace==='public'&&trigger.rows[0].columns==='');
}
async function verify(client,{env=process.env,batchSize=5,maxRows=20000,maxDurationMs=120000}={}){
  const keys=prepareKeys(env);
  safeBound(batchSize,25);safeBound(maxRows,20000);safeBound(maxDurationMs,120000);
  const report={evidenceMode:'legal-acceptance-ip-sidecar-only',activeKeyId:keys.activeKeyId,checked:0,complete:false,coverageComplete:false,activationReady:false,...counters()};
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
        `SELECT ${PROJECTION} FROM public.user_legal_acceptances w LEFT JOIN public.legal_acceptance_ip_private p ON p.acceptance_id=w.id
         WHERE ($1::uuid IS NULL OR w.id>$1::uuid) ORDER BY w.id LIMIT $2`,[after,take+1]);
      for(const row of rows.slice(0,take)){
        if(performance.now()>=deadline)break;
        const counts=inspect(row,keys);for(const key of COUNTS)report[key]+=counts[key];
        report.checked++;after=recordId(row.id);
      }
      if(performance.now()>=deadline)break;
      if(rows.length<=take){report.complete=true;break;}
      if(report.checked>=maxRows)break;
    }
    const orphan=await client.query('SELECT COUNT(*)::int AS n FROM public.legal_acceptance_ip_private p LEFT JOIN public.user_legal_acceptances w ON w.id=p.acceptance_id WHERE w.id IS NULL');
    report.orphan=Number(orphan.rows[0].n);
    await client.query('COMMIT');began=false;
  }catch{if(began){try{await client.query('ROLLBACK');}catch{}}throw failure();}
  report.coverageComplete=report.complete&&report.orphan===0&&report.authenticatedCurrent===report.checked;
  return report;
}
// Run bounded owner-only missing-sidecar or retired-key repair in one
// transaction, taking parent row locks first, then projecting exact source
// and old sidecar. No original legal acceptance field is ever modified.
async function repairBatch(client,{env=process.env,mode='apply',limit=10}={}){
  assert(['apply','rotate'].includes(mode));safeBound(limit,25);
  const keys=prepareKeys(env),result={mode,activeKeyId:keys.activeKeyId,checked:0,changed:0,skipped:0,invalid:0};
  let began=false;
  try{
    await client.query('BEGIN');began=true;
    await client.query("SET LOCAL statement_timeout = '5s'");
    await client.query('SET LOCAL row_security = off');
    await validateSchema(client);
    const predicate=mode==='apply'?'p.acceptance_id IS NULL':"p.acceptance_id IS NOT NULL AND p.ip_address_encrypted NOT LIKE ('v2.' || $2 || '.%')";
    const params=mode==='apply'?[limit]:[limit,keys.activeKeyId];
    const {rows:ids}=await client.query(`SELECT w.id::text AS id FROM public.user_legal_acceptances w
      LEFT JOIN public.legal_acceptance_ip_private p ON p.acceptance_id=w.id WHERE ${predicate} ORDER BY w.id LIMIT $1 FOR UPDATE OF w SKIP LOCKED`,params);
    for(const {id}of ids){
      result.checked++;
      const {rows}=await client.query(`SELECT ${PROJECTION} FROM public.user_legal_acceptances w LEFT JOIN public.legal_acceptance_ip_private p ON p.acceptance_id=w.id WHERE w.id=$1::uuid`,[id]);
      if(rows.length!==1){result.skipped++;continue;}
      const row=rows[0],classified=inspect(row,keys);
      if((mode==='apply'&&!classified.missing)||(mode==='rotate'&&!classified.authenticatedRetired)){
        if(classified.authenticatedCurrent)result.skipped++;else result.invalid++;
        continue;
      }
      const cipher=encode(row,keys);
      // Parent lock plus exact source CAS; rotation also matches old
      // shadow. No legal timestamps, status or retained content changed.
      const params=[recordId(row.id),cipher,row.user_id,row.ip_address,row.document_id,row.version_number];
      const clauses=['w.id=$1::uuid','w.user_id IS NOT DISTINCT FROM $3::uuid',
        'w.ip_address::text COLLATE "C" IS NOT DISTINCT FROM $4::text COLLATE "C"',
        'w.document_id IS NOT DISTINCT FROM $5::uuid','w.version_number IS NOT DISTINCT FROM $6::int'];
      for(const field of TIME_BINDINGS){
        params.push(row[field],row[field+'_type']);
        clauses.push(`extract(epoch FROM w.${field})::text IS NOT DISTINCT FROM $${params.length-1}::text`,
          `pg_typeof(w.${field})::text IS NOT DISTINCT FROM $${params.length}::text`);
      }
      for(const field of TEXT_BINDINGS){
        params.push(row[field]);clauses.push(`w.${field}::text COLLATE "C" IS NOT DISTINCT FROM $${params.length}::text COLLATE "C"`);
      }
      const where=clauses.join(' AND ');
      const change=mode==='apply'
        ? await client.query(`INSERT INTO public.legal_acceptance_ip_private(acceptance_id,ip_address_encrypted)
            SELECT w.id,$2 FROM public.user_legal_acceptances w WHERE ${where} ON CONFLICT DO NOTHING RETURNING ip_address_encrypted`,params)
        : await client.query(`UPDATE public.legal_acceptance_ip_private p SET ip_address_encrypted=$2 FROM public.user_legal_acceptances w
            WHERE p.acceptance_id=w.id AND ${where} AND p.ip_address_encrypted COLLATE "C" IS NOT DISTINCT FROM $${params.length+1}::text COLLATE "C" RETURNING p.ip_address_encrypted`,
            [...params,row.ip_address_encrypted]);
      if(change.rows.length!==1){result.skipped++;continue;}
      assert(change.rows[0].ip_address_encrypted===cipher&&read(row,cipher,keys).value===row.ip_address);
      result.changed++;
    }
    await client.query('COMMIT');began=false;
    return result;
  }catch{if(began){try{await client.query('ROLLBACK');}catch{}}throw failure();}
}
async function runOwnerMaintenance({pool,mode='verify',options}={}){
  assert(activation.ownerMaintenance&&mode==='verify');
  prepareKeys(process.env);
  const client=await (pool||require('../db')).connect();
  try{return await verify(client,{...options,env:process.env});}
  finally{client.release();}
}
module.exports={runOwnerMaintenance,activationReady,
  ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({prepareKeys,verify,repairBatch,encode,read,inspect})}:{})};
