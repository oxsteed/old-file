'use strict';

const {performance}=require('node:perf_hooks');
const activation=require('./toolTermsIpActivation');
const {loadKeyring,deriveBootstrapDek,_internals}=require('../utils/encryptionKeyring');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PREFIX='tool-terms-ip:v1:';
const MAX_BYTES=65536,MAX_CIPHER_BYTES=8*MAX_BYTES+4096;
const failure=()=>new Error('Tool terms IP encryption unavailable');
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
function recordId(value){
  assert(typeof value==='string'&&/^(0|-?[1-9][0-9]{0,18})$/.test(value));
  const n=BigInt(value);assert(n>=-9223372036854775808n&&n<=9223372036854775807n);
  return value;
}
function context(row){
  assert(row&&typeof row.user_id==='string'&&UUID.test(row.user_id)&&
    ['customer','owner'].includes(row.user_role)&&validText(row.terms_version)&&row.terms_version!==''&&
    ['timestamp with time zone','timestamp without time zone'].includes(row.accepted_at_type)&&
    (row.accepted_at===null||typeof row.accepted_at==='string'&&/^-?[0-9]+(?:\.[0-9]{1,6})?$/.test(row.accepted_at)&&row.accepted_at.length<=40)&&
    (row.user_agent===null||validText(row.user_agent))&&!row.contextOversized&&row.roleMatched===true);
  return {purpose:'identity',table:'tool_terms_ip_private',column:'ip_address_encrypted',
    rowId:JSON.stringify(['tool-terms-ip-proof-v1',recordId(row.id),row.user_id,recordId(row.booking_id),
      row.user_role,row.terms_version,row.accepted_at_type,row.accepted_at,row.user_agent])};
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
// One transaction-aware writer helper for both exact pre-existing forms.
// The explicit endpoint owns a pool; booking-time already owns a transaction.
// Existing conflict/no-op replays do not create a fresh assertion or shadow.
const LEGACY_SQL=Object.freeze({
  explicit:`INSERT INTO tool_rental_terms_acceptance
       (booking_id, user_id, user_role, terms_version, ip_address, user_agent)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, accepted_at, user_role`,
  booking:`INSERT INTO tool_rental_terms_acceptance (booking_id, user_id, user_role, terms_version)
       VALUES ($1, $2, 'customer', $3)
       ON CONFLICT (booking_id, user_id) DO NOTHING`
});
function safeId(value){
  assert(typeof value==='string'||typeof value==='bigint'||Number.isSafeInteger(value));
  return recordId(String(value));
}
async function insertWithShadow(client,format,params,keys){
  const sql=LEGACY_SQL[format]+(format==='booking'?' RETURNING id::text AS id':'');
  const inserted=await client.query(sql,params);
  if(format==='booking'&&inserted.rows.length===0)return inserted;
  assert(inserted.rows.length===1);
  const {rows}=await client.query(`SELECT ${PROJECTION} FROM public.tool_rental_terms_acceptance w
    LEFT JOIN public.tool_terms_ip_private p ON p.acceptance_id=w.id
    WHERE w.id=$1::bigint AND w.user_id=$2::uuid AND w.booking_id=$3::bigint`,
    [safeId(inserted.rows[0].id),params[1],safeId(params[0])]);
  assert(rows.length===1&&rows[0].user_id===params[1]&&inspect(rows[0],keys).missing===1&&
    (format!=='booking'||rows[0].ip_address===null&&rows[0].user_agent===null));
  const row=rows[0],cipher=encode(row,keys);
  const result=await client.query('INSERT INTO public.tool_terms_ip_private(acceptance_id,ip_address_encrypted) VALUES($1,$2) RETURNING ip_address_encrypted',[row.id,cipher]);
  assert(result.rows.length===1&&result.rows[0].ip_address_encrypted===cipher&&read(row,cipher,keys).value===row.ip_address);
  return inserted;
}
async function insertToolTerms(db,format,params){
  assert(Object.hasOwn(LEGACY_SQL,format)&&Array.isArray(params)&&params.length===(format==='explicit'?6:3));
  const sql=LEGACY_SQL[format];
  if(!activation.dualWrite)return db.query(sql,params);
  let client,began=false;
  try{
    const keys=prepareKeys();
    if(format==='booking')return await insertWithShadow(db,format,params,keys);
    client=await db.connect();
    await client.query('BEGIN');began=true;
    const inserted=await insertWithShadow(client,format,params,keys);
    await client.query('COMMIT');began=false;return inserted;
  }catch{if(began)try{await client.query('ROLLBACK');}catch{}throw failure();}
  finally{if(client)client.release();}
}
const COUNTS=['missing','invalid','ownerless','roleMismatch','oversized','mismatch','authenticatedCurrent','authenticatedRetired'];
const counters=()=>Object.fromEntries(COUNTS.map(k=>[k,0]));
function inspect(row,keys){
  const out=counters();
  if(!row||typeof row.id!=='string'){out.invalid++;return out;}
  try{recordId(row.id);}catch{out.invalid++;return out;}
  if(row.user_id===null){out.ownerless++;return out;}
  if(row.roleMatched!==true){out.roleMismatch++;return out;}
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
const ROLE_MATCH=`EXISTS(SELECT 1 FROM public.tool_rentals_bookings b WHERE b.id=w.booking_id AND
  ((w.user_role='customer' AND b.customer_id=w.user_id) OR (w.user_role='owner' AND b.owner_id=w.user_id)))`;
const PROJECTION=`w.id::text AS id,w.user_id::text AS user_id,w.booking_id::text AS booking_id,
  CASE WHEN octet_length(w.user_role)<=${MAX_BYTES} THEN w.user_role END AS user_role,
  CASE WHEN octet_length(w.terms_version)<=${MAX_BYTES} THEN w.terms_version END AS terms_version,
  extract(epoch FROM w.accepted_at)::text AS accepted_at,pg_typeof(w.accepted_at)::text AS accepted_at_type,
  ${ROLE_MATCH} AS "roleMatched",
  CASE WHEN octet_length(w.user_agent)<=${MAX_BYTES} THEN w.user_agent END AS user_agent,
  COALESCE(octet_length(w.user_agent)>${MAX_BYTES},FALSE) OR COALESCE(octet_length(w.terms_version)>${MAX_BYTES},FALSE) OR COALESCE(octet_length(w.user_role)>${MAX_BYTES},FALSE) AS "contextOversized",
  CASE WHEN octet_length(w.ip_address)<=${MAX_BYTES} THEN w.ip_address END AS ip_address,
  COALESCE(octet_length(w.ip_address)>${MAX_BYTES},FALSE) AS "ipOversized",
  CASE WHEN octet_length(p.ip_address_encrypted)<=${MAX_CIPHER_BYTES} THEN p.ip_address_encrypted END AS ip_address_encrypted,
  COALESCE(octet_length(p.ip_address_encrypted)>${MAX_CIPHER_BYTES},FALSE) AS "cipherOversized"`;
function safeBound(value,cap){assert(Number.isSafeInteger(value)&&value>=1&&value<=cap);return value;}
async function validateSchema(client){
    const pk=await client.query(`SELECT a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type
      FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
      WHERE i.indrelid='public.tool_rental_terms_acceptance'::regclass AND i.indisprimary`);
    assert(pk.rows.length===1&&pk.rows[0].name==='id'&&pk.rows[0].type==='bigint');
    const sidecar=await client.query(`SELECT a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type,
      EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid=i.indrelid AND c.contype='f'
        AND c.confrelid='public.tool_rental_terms_acceptance'::regclass AND c.convalidated AND c.confdeltype='c'
        AND c.conkey=ARRAY[a.attnum]::smallint[]
        AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.confrelid AND attname='id')]::smallint[]) AS fk
      FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
      WHERE i.indrelid='public.tool_terms_ip_private'::regclass AND i.indisprimary`);
    assert(sidecar.rows.length===1&&sidecar.rows[0].name==='acceptance_id'&&sidecar.rows[0].type==='bigint'&&sidecar.rows[0].fk===true);
    const relation=await client.query(`SELECT relkind,EXISTS(SELECT 1 FROM pg_inherits WHERE inhparent=c.oid) AS children
      FROM pg_class c WHERE c.oid IN ('public.tool_rental_terms_acceptance'::regclass,'public.tool_terms_ip_private'::regclass)`);
    assert(relation.rows.length===2&&relation.rows.every(row=>row.relkind==='r'&&row.children===false));
    const columns=await client.query(`SELECT attname AS name,atttypid::regtype::text AS type,attnotnull AS required
      FROM pg_attribute WHERE attrelid='public.tool_rental_terms_acceptance'::regclass AND NOT attisdropped
      AND attname IN ('user_id','booking_id','user_role','terms_version','ip_address','accepted_at','user_agent')`);
    const byName=Object.fromEntries(columns.rows.map(r=>[r.name,r]));
    assert(columns.rows.length===7&&byName.user_id.type==='uuid'&&byName.booking_id.type==='bigint'&&
      ['character varying','text'].includes(byName.ip_address.type)&&
      ['timestamp with time zone','timestamp without time zone'].includes(byName.accepted_at.type)&&
      ['character varying','text'].includes(byName.user_role.type)&&['character varying','text'].includes(byName.terms_version.type)&&
      ['character varying','text'].includes(byName.user_agent.type));
    const fks=await client.query(`SELECT source.attname AS source,c.confrelid::regclass::text AS target,dest.attname AS dest,c.confdeltype::text AS action
      FROM pg_constraint c JOIN pg_attribute source ON source.attrelid=c.conrelid AND c.conkey=ARRAY[source.attnum]::smallint[]
      JOIN pg_attribute dest ON dest.attrelid=c.confrelid AND c.confkey=ARRAY[dest.attnum]::smallint[]
      WHERE c.conrelid='public.tool_rental_terms_acceptance'::regclass AND c.contype='f' AND c.convalidated
        AND source.attname IN ('user_id','booking_id')`);
    assert(fks.rows.length===2&&fks.rows.some(f=>f.source==='user_id'&&['users','public.users'].includes(f.target)&&f.dest==='id'&&f.action==='c')&&
      fks.rows.some(f=>f.source==='booking_id'&&['tool_rentals_bookings','public.tool_rentals_bookings'].includes(f.target)&&f.dest==='id'&&f.action==='c'));
    const cipherColumn=await client.query(`SELECT atttypid::regtype::text AS type,attnotnull AS required
      FROM pg_attribute WHERE attrelid='public.tool_terms_ip_private'::regclass
      AND attname='ip_address_encrypted' AND NOT attisdropped`);
    assert(cipherColumn.rows.length===1&&cipherColumn.rows[0].type==='text'&&cipherColumn.rows[0].required);
    const trigger=await client.query(`SELECT t.tgenabled,t.tgtype::int AS type,p.proname,p.prosecdef,
      p.pronamespace::regnamespace::text AS namespace, t.tgattr::text AS columns
      FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
      WHERE t.tgrelid='public.tool_rental_terms_acceptance'::regclass AND t.tgname='trg_tool_terms_ip_private_invalidate'`);
    assert(trigger.rows.length===1&&['O','A'].includes(trigger.rows[0].tgenabled)&&trigger.rows[0].type===17&&
      trigger.rows[0].proname==='invalidate_tool_terms_ip_private'&&trigger.rows[0].prosecdef&&
      trigger.rows[0].namespace==='public'&&trigger.rows[0].columns==='');
}
async function verify(client,{env=process.env,batchSize=5,maxRows=20000,maxDurationMs=120000}={}){
  const keys=prepareKeys(env);
  safeBound(batchSize,25);safeBound(maxRows,20000);safeBound(maxDurationMs,120000);
  const report={evidenceMode:'tool-terms-ip-sidecar-only',activeKeyId:keys.activeKeyId,checked:0,complete:false,ready:false,...counters()};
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
        `SELECT ${PROJECTION} FROM public.tool_rental_terms_acceptance w LEFT JOIN public.tool_terms_ip_private p ON p.acceptance_id=w.id
         WHERE ($1::bigint IS NULL OR w.id>$1::bigint) ORDER BY w.id LIMIT $2`,[after,take+1]);
      for(const row of rows.slice(0,take)){
        if(performance.now()>=deadline)break;
        const counts=inspect(row,keys);for(const key of COUNTS)report[key]+=counts[key];
        report.checked++;after=recordId(row.id);
      }
      if(performance.now()>=deadline)break;
      if(rows.length<=take){report.complete=true;break;}
      if(report.checked>=maxRows)break;
    }
    const orphan=await client.query('SELECT COUNT(*)::int AS n FROM public.tool_terms_ip_private p LEFT JOIN public.tool_rental_terms_acceptance w ON w.id=p.acceptance_id WHERE w.id IS NULL');
    report.orphan=Number(orphan.rows[0].n);
    await client.query('COMMIT');began=false;
  }catch{if(began){try{await client.query('ROLLBACK');}catch{}}throw failure();}
  report.ready=report.complete&&report.orphan===0&&report.authenticatedCurrent===report.checked;
  return report;
}
// Run bounded owner-only missing-sidecar or retired-key repair in one
// transaction, taking parent row locks first, then projecting exact source
// and old sidecar. No original tool terms field is ever modified.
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
    const {rows:ids}=await client.query(`SELECT w.id::text AS id FROM public.tool_rental_terms_acceptance w
      LEFT JOIN public.tool_terms_ip_private p ON p.acceptance_id=w.id WHERE ${predicate} ORDER BY w.id LIMIT $1 FOR UPDATE OF w SKIP LOCKED`,params);
    for(const {id}of ids){
      result.checked++;
      const {rows}=await client.query(`SELECT ${PROJECTION} FROM public.tool_rental_terms_acceptance w LEFT JOIN public.tool_terms_ip_private p ON p.acceptance_id=w.id WHERE w.id=$1::bigint`,[id]);
      if(rows.length!==1){result.skipped++;continue;}
      const row=rows[0],classified=inspect(row,keys);
      if((mode==='apply'&&!classified.missing)||(mode==='rotate'&&!classified.authenticatedRetired)){
        if(classified.authenticatedCurrent)result.skipped++;else result.invalid++;
        continue;
      }
      const cipher=encode(row,keys);
      // Parent lock plus exact source CAS; rotation also matches old
      // shadow. No legal timestamps, status or retained content changed.
      const params=[recordId(row.id),cipher,row.user_id,row.ip_address,row.booking_id,row.user_role,row.terms_version,
        row.accepted_at,row.accepted_at_type,row.user_agent];
      const where=`w.id=$1::bigint AND w.user_id IS NOT DISTINCT FROM $3::uuid
        AND w.ip_address::text COLLATE "C" IS NOT DISTINCT FROM $4::text COLLATE "C"
        AND w.booking_id IS NOT DISTINCT FROM $5::bigint AND w.user_role::text COLLATE "C" IS NOT DISTINCT FROM $6::text COLLATE "C"
        AND w.terms_version::text COLLATE "C" IS NOT DISTINCT FROM $7::text COLLATE "C"
        AND extract(epoch FROM w.accepted_at)::text IS NOT DISTINCT FROM $8::text
        AND pg_typeof(w.accepted_at)::text IS NOT DISTINCT FROM $9::text
        AND w.user_agent::text COLLATE "C" IS NOT DISTINCT FROM $10::text COLLATE "C" AND ${ROLE_MATCH}`;
      const change=mode==='apply'
        ? await client.query(`INSERT INTO public.tool_terms_ip_private(acceptance_id,ip_address_encrypted)
            SELECT w.id,$2 FROM public.tool_rental_terms_acceptance w WHERE ${where} ON CONFLICT DO NOTHING RETURNING ip_address_encrypted`,params)
        : await client.query(`UPDATE public.tool_terms_ip_private p SET ip_address_encrypted=$2 FROM public.tool_rental_terms_acceptance w
            WHERE p.acceptance_id=w.id AND ${where} AND p.ip_address_encrypted COLLATE "C" IS NOT DISTINCT FROM $11::text COLLATE "C" RETURNING p.ip_address_encrypted`,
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
  assert(activation.ownerMaintenance&&['verify','apply','rotate'].includes(mode));
  if(mode!=='verify')assert(activation.dualWrite);
  prepareKeys(process.env);
  const client=await (pool||require('../db')).connect();
  try{return mode==='verify'?await verify(client,{...options,env:process.env}):await repairBatch(client,{...options,mode,env:process.env});}
  finally{client.release();}
}
module.exports={prepareKeys,insertToolTerms,runOwnerMaintenance,
  ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({verify,repairBatch,encode,read,inspect})}:{})};
