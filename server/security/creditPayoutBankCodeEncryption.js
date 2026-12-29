'use strict';

const {performance}=require('node:perf_hooks');
const activation=require('./creditPayoutBankCodeActivation');
const {loadKeyring,deriveBootstrapDek,_internals}=require('../utils/encryptionKeyring');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PREFIX='credit-payout-bank-code:v1:';
const MAX_BYTES=65536,MAX_CIPHER_BYTES=8*MAX_BYTES+4096;
const failure=()=>new Error('Credit payout bank code encryption unavailable');
function assert(value){if(!value)throw failure();}
function canonicalSegment(s,length){
  if(typeof s!=='string'||!/^[A-Za-z0-9_-]*$/.test(s))return false;
  const b=Buffer.from(s,'base64url');
  return b.toString('base64url')===s&&(length===undefined||b.length===length);
}
function prepareKeys(env=process.env){
  try{
    const pinned=Object.freeze({OXSTEED_KEK:env.OXSTEED_KEK,OXSTEED_DEK_KEYRING:env.OXSTEED_DEK_KEYRING,ENCRYPTION_KEY:env.ENCRYPTION_KEY});
    const ring=loadKeyring(pinned),active=ring.activeByPurpose.get('payout');
    assert(ring.mode==='explicit-wrapped'&&ring.kekSource==='OXSTEED_KEK'&&active&&!active.keyId.includes('bootstrap'));
    const kek=Buffer.from(pinned.OXSTEED_KEK.trim(),'hex');
    const legacy=pinned.ENCRYPTION_KEY?(/^[0-9a-f]{64}$/i.test(pinned.ENCRYPTION_KEY.trim())?Buffer.from(pinned.ENCRYPTION_KEY.trim(),'hex'):null):null;
    assert((!pinned.ENCRYPTION_KEY||legacy)&&(!legacy||!legacy.equals(kek))&&!active.dek.equals(kek)&&
      !active.dek.equals(deriveBootstrapDek(kek,'payout'))&&(!legacy||(!active.dek.equals(legacy)&&!active.dek.equals(deriveBootstrapDek(legacy,'payout')))));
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
  assert(row&&typeof row.user_id==='string'&&UUID.test(row.user_id)&&row.scopeMatched===true&&
    typeof row.country_code==='string'&&/^[A-Z]{2}$/.test(row.country_code)&&
    typeof row.currency_code==='string'&&/^[A-Z]{3}$/.test(row.currency_code)&&row.destination_type==='bank_account'&&
    typeof row.created_at==='string'&&/^-?[0-9]+(?:\.[0-9]{1,6})?$/.test(row.created_at)&&row.created_at.length<=40);
  return {purpose:'payout',table:'credit_payout_bank_code_private',column:'bank_code_encrypted',
    rowId:JSON.stringify(['credit-payout-bank-code-proof-v1',recordId(row.id),row.user_id,row.country_code,row.currency_code,row.destination_type,row.created_at])};
}
function validCode(value){
  return value===null||typeof value==='string'&&!value.includes('\0')&&Buffer.byteLength(value,'utf8')<=MAX_BYTES&&Buffer.from(value,'utf8').toString('utf8')===value;
}
function encode(row,keys){
  assert(validCode(row.bank_code));
  const envelope=_internals.encryptWithKeyring(keys.ring,PREFIX+JSON.stringify(row.bank_code),context(row));
  assert(read(row,envelope,keys).value===row.bank_code);
  return envelope;
}
function read(row,envelope,keys){
  assert(typeof envelope==='string'&&Buffer.byteLength(envelope,'utf8')<=MAX_CIPHER_BYTES);
  const p=envelope.split('.');
  assert(p.length===5&&p[0]==='v2'&&/^[a-z][a-z0-9-]{1,63}$/.test(p[1])&&
    canonicalSegment(p[2],12)&&canonicalSegment(p[3])&&canonicalSegment(p[4],16));
  const key=keys.ring.keys.get(p[1]);assert(key&&key.purpose==='payout');
  const plain=_internals.decryptWithKeyring(keys.ring,envelope,context(row),keys.env);
  assert(plain.startsWith(PREFIX));
  const value=JSON.parse(plain.slice(PREFIX.length));
  assert(validCode(value)&&PREFIX+JSON.stringify(value)===plain);
  return {value,keyId:p[1],current:p[1]===keys.activeKeyId};
}
// New exact shadow only after actual destination INSERT in existing
// transaction; no canonical account or bank details enter this module.
function safeId(value){
  assert(typeof value==='string'||typeof value==='bigint'||Number.isSafeInteger(value));
  return recordId(String(value));
}
function activationReady(){return false;}
async function persistNew(client,destinationId,userId,keys){
  try{
    assert(activation.dualWrite&&keys&&typeof userId==='string'&&UUID.test(userId));
    const {rows}=await client.query(`SELECT ${PROJECTION} ${FROM}
      WHERE w.id=$1::bigint AND w.user_id=$2::uuid`,[safeId(destinationId),userId]);
    assert(rows.length===1&&rows[0].user_id===userId&&inspect(rows[0],keys).missing===1);
    const row=rows[0],cipher=encode(row,keys);
    const result=await client.query('INSERT INTO public.credit_payout_bank_code_private(destination_id,bank_code_encrypted) VALUES($1,$2) RETURNING bank_code_encrypted',[row.id,cipher]);
    assert(result.rows.length===1&&result.rows[0].bank_code_encrypted===cipher&&read(row,cipher,keys).value===row.bank_code);
  }catch{throw failure();}
}
const COUNTS=['missing','invalid','ownerless','scopeMismatch','oversized','mismatch','authenticatedCurrent','authenticatedRetired'];
const counters=()=>Object.fromEntries(COUNTS.map(k=>[k,0]));
function inspect(row,keys){
  const out=counters();
  if(!row||typeof row.id!=='string'){out.invalid++;return out;}
  try{recordId(row.id);}catch{out.invalid++;return out;}
  if(!row.user_id){out.ownerless++;return out;}
  if(row.scopeMatched!==true){out.scopeMismatch++;return out;}
  if(row.cipherOversized||row.sourceOversized){out.oversized++;return out;}
  if(!validCode(row.bank_code)){out.invalid++;return out;}
  try{context(row);}catch{out.invalid++;return out;}
  if(row.bank_code_encrypted===null){out.missing++;return out;}
  try{
    const proof=read(row,row.bank_code_encrypted,keys);
    if(proof.value!==row.bank_code){out.mismatch++;return out;}
    out[proof.current?'authenticatedCurrent':'authenticatedRetired']++;
  }catch{out.invalid++;}
  return out;
}
const SCOPE_MATCH='EXISTS(SELECT 1 FROM public.users u WHERE u.id=w.user_id)';
const PROJECTION=`w.id::text AS id,w.user_id::text AS user_id,w.country_code::text AS country_code,w.currency_code::text AS currency_code,
  w.destination_type,extract(epoch FROM w.created_at)::text AS created_at,${SCOPE_MATCH} AS "scopeMatched",
  CASE WHEN octet_length(w.bank_code)<=${MAX_BYTES} THEN w.bank_code END AS bank_code,
  COALESCE(octet_length(w.bank_code)>${MAX_BYTES},FALSE) AS "sourceOversized",
  CASE WHEN octet_length(p.bank_code_encrypted)<=${MAX_CIPHER_BYTES} THEN p.bank_code_encrypted END AS bank_code_encrypted,
  COALESCE(octet_length(p.bank_code_encrypted)>${MAX_CIPHER_BYTES},FALSE) AS "cipherOversized"`;
const FROM='FROM public.credit_payout_destinations w LEFT JOIN public.credit_payout_bank_code_private p ON p.destination_id=w.id';
function safeBound(value,cap){assert(Number.isSafeInteger(value)&&value>=1&&value<=cap);return value;}
async function validateSchema(client){
    const pk=await client.query(`SELECT a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type
      FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
      WHERE i.indrelid='public.credit_payout_destinations'::regclass AND i.indisprimary`);
    assert(pk.rows.length===1&&pk.rows[0].name==='id'&&pk.rows[0].type==='bigint');
    const sidecar=await client.query(`SELECT a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type,
      EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid=i.indrelid AND c.contype='f'
        AND c.confrelid='public.credit_payout_destinations'::regclass AND c.convalidated AND c.confdeltype='c'
        AND c.conkey=ARRAY[a.attnum]::smallint[]
        AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.confrelid AND attname='id')]::smallint[]) AS fk
      FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
      WHERE i.indrelid='public.credit_payout_bank_code_private'::regclass AND i.indisprimary`);
    assert(sidecar.rows.length===1&&sidecar.rows[0].name==='destination_id'&&sidecar.rows[0].type==='bigint'&&sidecar.rows[0].fk===true);
    const relation=await client.query(`SELECT relkind,EXISTS(SELECT 1 FROM pg_inherits WHERE inhparent=c.oid) AS children
      FROM pg_class c WHERE c.oid IN ('public.credit_payout_destinations'::regclass,'public.credit_payout_bank_code_private'::regclass)`);
    assert(relation.rows.length===2&&relation.rows.every(row=>row.relkind==='r'&&row.children===false));
    const columns=await client.query(`SELECT attname AS name,atttypid::regtype::text AS type,attnotnull AS required
      FROM pg_attribute WHERE attrelid='public.credit_payout_destinations'::regclass AND NOT attisdropped
      AND attname IN ('user_id','country_code','currency_code','destination_type','created_at','bank_code')`);
    const byName=Object.fromEntries(columns.rows.map(r=>[r.name,r]));
    assert(columns.rows.length===6&&byName.user_id.type==='uuid'&&byName.user_id.required&&byName.created_at.type==='timestamp with time zone'&&
      byName.created_at.required&&['character varying','text'].includes(byName.bank_code.type)&&
      ['character varying','text'].includes(byName.destination_type.type)&&['country_code','currency_code'].every(k=>['character','character varying','text'].includes(byName[k].type)));
    const fk=await client.query(`SELECT EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid='public.credit_payout_destinations'::regclass
      AND c.contype='f' AND c.convalidated AND c.confdeltype='r' AND c.confrelid='public.users'::regclass
      AND c.conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.conrelid AND attname='user_id')]::smallint[]
      AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.confrelid AND attname='id')]::smallint[]) AS owner_fk`);
    assert(fk.rows.length===1&&fk.rows[0].owner_fk===true);
    const cipherColumn=await client.query(`SELECT atttypid::regtype::text AS type,attnotnull AS required
      FROM pg_attribute WHERE attrelid='public.credit_payout_bank_code_private'::regclass
      AND attname='bank_code_encrypted' AND NOT attisdropped`);
    assert(cipherColumn.rows.length===1&&cipherColumn.rows[0].type==='text'&&cipherColumn.rows[0].required);
    const trigger=await client.query(`SELECT t.tgenabled,t.tgtype::int AS type,p.proname,p.prosecdef,
      p.pronamespace::regnamespace::text AS namespace, t.tgattr::text AS columns
      FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
      WHERE t.tgrelid='public.credit_payout_destinations'::regclass AND t.tgname='trg_credit_payout_bank_code_private_invalidate'`);
    assert(trigger.rows.length===1&&['O','A'].includes(trigger.rows[0].tgenabled)&&trigger.rows[0].type===17&&
      trigger.rows[0].proname==='invalidate_credit_payout_bank_code_private'&&trigger.rows[0].prosecdef&&
      trigger.rows[0].namespace==='public'&&trigger.rows[0].columns==='');
}
async function verify(client,{env=process.env,batchSize=5,maxRows=20000,maxDurationMs=120000}={}){
  const keys=prepareKeys(env);
  safeBound(batchSize,25);safeBound(maxRows,20000);safeBound(maxDurationMs,120000);
  const report={evidenceMode:'credit-payout-bank-code-sidecar-only',activeKeyId:keys.activeKeyId,checked:0,complete:false,routingParityProven:false,coverageComplete:false,activationReady:false,...counters()};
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
        `SELECT ${PROJECTION} ${FROM}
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
    const orphan=await client.query('SELECT COUNT(*)::int AS n FROM public.credit_payout_bank_code_private p LEFT JOIN public.credit_payout_destinations w ON w.id=p.destination_id WHERE w.id IS NULL');
    report.orphan=Number(orphan.rows[0].n);
    await client.query('COMMIT');began=false;
  }catch{if(began){try{await client.query('ROLLBACK');}catch{}}throw failure();}
  report.coverageComplete=report.complete&&report.orphan===0&&report.authenticatedCurrent===report.checked;
  return report;
}
// Run bounded owner-only missing-sidecar or retired-key repair in one
// transaction, taking parent row locks first, then projecting exact source
// and old sidecar. No original destination field is ever modified.
async function repairBatch(client,{env=process.env,mode='apply',limit=10}={}){
  assert(['apply','rotate'].includes(mode));safeBound(limit,25);
  const keys=prepareKeys(env),result={mode,activeKeyId:keys.activeKeyId,checked:0,changed:0,skipped:0,invalid:0};
  let began=false;
  try{
    await client.query('BEGIN');began=true;
    await client.query("SET LOCAL statement_timeout = '5s'");
    await client.query('SET LOCAL row_security = off');
    await validateSchema(client);
    const predicate=mode==='apply'?'p.destination_id IS NULL':"p.destination_id IS NOT NULL AND p.bank_code_encrypted NOT LIKE ('v2.' || $2 || '.%')";
    const params=mode==='apply'?[limit]:[limit,keys.activeKeyId];
    const {rows:ids}=await client.query(`SELECT w.id::text AS id FROM public.credit_payout_destinations w
      LEFT JOIN public.credit_payout_bank_code_private p ON p.destination_id=w.id WHERE ${predicate} ORDER BY w.id LIMIT $1 FOR UPDATE OF w SKIP LOCKED`,params);
    for(const {id}of ids){
      result.checked++;
      const {rows}=await client.query(`SELECT ${PROJECTION} ${FROM} WHERE w.id=$1::bigint`,[id]);
      if(rows.length!==1){result.skipped++;continue;}
      const row=rows[0],classified=inspect(row,keys);
      if((mode==='apply'&&!classified.missing)||(mode==='rotate'&&!classified.authenticatedRetired)){
        if(classified.authenticatedCurrent)result.skipped++;else result.invalid++;
        continue;
      }
      const cipher=encode(row,keys);
      // Parent lock plus exact source CAS; rotation also matches old
      // shadow. No legal timestamps, status or retained content changed.
      const params=[recordId(row.id),cipher,row.bank_code,row.user_id,row.country_code,row.currency_code,row.destination_type,row.created_at];
      const where=`w.id=$1::bigint AND w.bank_code::text COLLATE "C" IS NOT DISTINCT FROM $3::text COLLATE "C"
        AND w.user_id=$4::uuid AND w.country_code::text COLLATE "C" IS NOT DISTINCT FROM $5::text COLLATE "C"
        AND w.currency_code::text COLLATE "C" IS NOT DISTINCT FROM $6::text COLLATE "C"
        AND w.destination_type::text COLLATE "C" IS NOT DISTINCT FROM $7::text COLLATE "C"
        AND extract(epoch FROM w.created_at)::text IS NOT DISTINCT FROM $8::text AND ${SCOPE_MATCH}`;
      const change=mode==='apply'
        ? await client.query(`INSERT INTO public.credit_payout_bank_code_private(destination_id,bank_code_encrypted)
            SELECT w.id,$2 FROM public.credit_payout_destinations w WHERE ${where} ON CONFLICT DO NOTHING RETURNING bank_code_encrypted`,params)
        : await client.query(`UPDATE public.credit_payout_bank_code_private p SET bank_code_encrypted=$2 FROM public.credit_payout_destinations w
            WHERE p.destination_id=w.id AND ${where} AND p.bank_code_encrypted COLLATE "C" IS NOT DISTINCT FROM $9::text COLLATE "C" RETURNING p.bank_code_encrypted`,
            [...params,row.bank_code_encrypted]);
      if(change.rows.length!==1){result.skipped++;continue;}
      assert(change.rows[0].bank_code_encrypted===cipher&&read(row,cipher,keys).value===row.bank_code);
      result.changed++;
    }
    await client.query('COMMIT');began=false;
    return result;
  }catch{if(began){try{await client.query('ROLLBACK');}catch{}}throw failure();}
}
async function runOwnerMaintenance({pool,mode='verify',options}={}){
  assert(activation.ownerMaintenance&&mode==='verify');
  prepareKeys(process.env);const client=await (pool||require('../db')).connect();
  try{return await verify(client,{...options,env:process.env});}
  finally{client.release();}
}
module.exports={prepareKeys,persistNew,runOwnerMaintenance,activationReady,
  ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({verify,repairBatch,encode,read,inspect})}:{})};
