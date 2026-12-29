'use strict';

const {performance}=require('node:perf_hooks');
const activation=require('./creditBankReferenceActivation');
const {loadKeyring,deriveBootstrapDek,_internals}=require('../utils/encryptionKeyring');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PREFIX='credit-bank-reference:v1:';
const MAX_BYTES=65536,MAX_CIPHER_BYTES=8*MAX_BYTES+4096;
const failure=()=>new Error('Credit bank reference encryption unavailable');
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
const TIME_FIELDS=Object.freeze(['first_confirmed_at','second_confirmed_at','created_at','updated_at']);
const TEXT_FIELDS=Object.freeze(['country_code','currency_code','purpose','status','failure_code','first_confirmed_outcome']);
const uuidOrNull=value=>value===null||typeof value==='string'&&UUID.test(value);
function context(row){
  assert(row&&typeof row.user_id==='string'&&UUID.test(row.user_id)&&row.scopeMatched===true&&
    typeof row.country_code==='string'&&/^[A-Z]{2}$/.test(row.country_code)&&
    typeof row.currency_code==='string'&&/^[A-Z]{3}$/.test(row.currency_code)&&
    ['cashout','micro_deposit','verification_code','redemption','cashout_reissue'].includes(row.purpose)&&
    ['pending_export','exported','paid','returned','canceled'].includes(row.status)&&
    [null,'paid','returned'].includes(row.first_confirmed_outcome)&&uuidOrNull(row.first_confirmed_by)&&uuidOrNull(row.second_confirmed_by)&&
    validCode(row.failure_code)&&!row.contextOversized&&
    (!['paid','returned'].includes(row.status)||(row.first_confirmed_by&&row.second_confirmed_by&&row.first_confirmed_by!==row.second_confirmed_by)));
  const times=TIME_FIELDS.map(field=>{
    const value=row[field];assert((field==='first_confirmed_at'||field==='second_confirmed_at')&&value===null||
      typeof value==='string'&&/^-?[0-9]+(?:\.[0-9]{1,6})?$/.test(value)&&value.length<=40);
    return [field,'timestamptz-epoch',value];
  });
  const nullableId=v=>v===null?null:recordId(v);
  const amount=recordId(row.amount_minor);assert(BigInt(amount)>0n);
  return {purpose:'payout',table:'credit_bank_reference_private',column:'bank_reference_encrypted',
    rowId:JSON.stringify(['credit-bank-reference-proof-v1',recordId(row.id),row.user_id,recordId(row.destination_id),
      nullableId(row.cashout_id),nullableId(row.batch_id),amount,row.first_confirmed_by,row.second_confirmed_by,
      TEXT_FIELDS.map(field=>[field,row[field]]),times])};
}
function validCode(value){
  return value===null||typeof value==='string'&&!value.includes('\0')&&Buffer.byteLength(value,'utf8')<=MAX_BYTES&&Buffer.from(value,'utf8').toString('utf8')===value;
}
function encode(row,keys){
  assert(validCode(row.bank_reference));
  const envelope=_internals.encryptWithKeyring(keys.ring,PREFIX+JSON.stringify(row.bank_reference),context(row));
  assert(read(row,envelope,keys).value===row.bank_reference);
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
// Confirmation and settlement are not changed. No runtime writer/read
// stage and no raw audit JSONB migration; proof cannot authorize cutover.
function activationReady(){return false;}
const COUNTS=['missing','invalid','ownerless','scopeMismatch','oversized','mismatch','authenticatedCurrent','authenticatedRetired'];
const counters=()=>Object.fromEntries(COUNTS.map(k=>[k,0]));
function inspect(row,keys){
  const out=counters();
  if(!row||typeof row.id!=='string'){out.invalid++;return out;}
  try{recordId(row.id);}catch{out.invalid++;return out;}
  if(!row.user_id){out.ownerless++;return out;}
  if(row.scopeMatched!==true){out.scopeMismatch++;return out;}
  if(row.cipherOversized||row.sourceOversized||row.contextOversized){out.oversized++;return out;}
  if(!validCode(row.bank_reference)){out.invalid++;return out;}
  try{context(row);}catch{out.invalid++;return out;}
  if(row.bank_reference_encrypted===null){out.missing++;return out;}
  try{
    const proof=read(row,row.bank_reference_encrypted,keys);
    if(proof.value!==row.bank_reference){out.mismatch++;return out;}
    out[proof.current?'authenticatedCurrent':'authenticatedRetired']++;
  }catch{out.invalid++;}
  return out;
}
// Reissue can legitimately use another verified destination for the same
// cashout. Check subject linkage, never infer original destination or amount.
const SCOPE_MATCH=`EXISTS(SELECT 1 FROM public.users u WHERE u.id=w.user_id)
  AND EXISTS(SELECT 1 FROM public.credit_payout_destinations d WHERE d.id=w.destination_id AND d.user_id=w.user_id
    AND d.country_code=w.country_code AND d.currency_code=w.currency_code)
  AND (w.cashout_id IS NULL OR EXISTS(SELECT 1 FROM public.credit_cashout_requests c WHERE c.id=w.cashout_id AND c.user_id=w.user_id))
  AND (w.batch_id IS NULL OR EXISTS(SELECT 1 FROM public.credit_bank_payout_batches b WHERE b.id=w.batch_id
    AND b.country_code=w.country_code AND b.currency_code=w.currency_code))`;
// Preserve current reference + confirmation evidence exactly. Do not pull
// payment_reference (may carry a verification code), canonical bank/account
// details, idempotency keys or compliance audit JSONB into this proof.
const PROJECTION=`w.id::text AS id,w.user_id::text AS user_id,w.destination_id::text AS destination_id,
  w.cashout_id::text AS cashout_id,w.batch_id::text AS batch_id,w.amount_minor::text AS amount_minor,
  w.first_confirmed_by::text AS first_confirmed_by,w.second_confirmed_by::text AS second_confirmed_by,
  ${TIME_FIELDS.map(field=>`extract(epoch FROM w.${field})::text AS ${field}`).join(',')},
  ${TEXT_FIELDS.map(field=>`CASE WHEN octet_length(w.${field}::text)<=${MAX_BYTES} THEN w.${field}::text END AS ${field}`).join(',')},
  (${TEXT_FIELDS.map(field=>`COALESCE(octet_length(w.${field}::text)>${MAX_BYTES},FALSE)`).join(' OR ')}) AS "contextOversized",
  (${SCOPE_MATCH}) AS "scopeMatched",
  CASE WHEN octet_length(w.bank_reference)<=${MAX_BYTES} THEN w.bank_reference END AS bank_reference,
  COALESCE(octet_length(w.bank_reference)>${MAX_BYTES},FALSE) AS "sourceOversized",
  CASE WHEN octet_length(p.bank_reference_encrypted)<=${MAX_CIPHER_BYTES} THEN p.bank_reference_encrypted END AS bank_reference_encrypted,
  COALESCE(octet_length(p.bank_reference_encrypted)>${MAX_CIPHER_BYTES},FALSE) AS "cipherOversized"`;
const FROM='FROM public.credit_bank_payout_instructions w LEFT JOIN public.credit_bank_reference_private p ON p.instruction_id=w.id';
function safeBound(value,cap){assert(Number.isSafeInteger(value)&&value>=1&&value<=cap);return value;}
async function validateSchema(client){
    const pk=await client.query(`SELECT a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type
      FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
      WHERE i.indrelid='public.credit_bank_payout_instructions'::regclass AND i.indisprimary`);
    assert(pk.rows.length===1&&pk.rows[0].name==='id'&&pk.rows[0].type==='bigint');
    const sidecar=await client.query(`SELECT a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type,
      EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid=i.indrelid AND c.contype='f'
        AND c.confrelid='public.credit_bank_payout_instructions'::regclass AND c.convalidated AND c.confdeltype='c'
        AND c.conkey=ARRAY[a.attnum]::smallint[]
        AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.confrelid AND attname='id')]::smallint[]) AS fk
      FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
      WHERE i.indrelid='public.credit_bank_reference_private'::regclass AND i.indisprimary`);
    assert(sidecar.rows.length===1&&sidecar.rows[0].name==='instruction_id'&&sidecar.rows[0].type==='bigint'&&sidecar.rows[0].fk===true);
    const relation=await client.query(`SELECT relkind,EXISTS(SELECT 1 FROM pg_inherits WHERE inhparent=c.oid) AS children
      FROM pg_class c WHERE c.oid IN ('public.credit_bank_payout_instructions'::regclass,'public.credit_bank_reference_private'::regclass)`);
    assert(relation.rows.length===2&&relation.rows.every(row=>row.relkind==='r'&&row.children===false));
    const columns=await client.query(`SELECT attname AS name,atttypid::regtype::text AS type,attnotnull AS required
      FROM pg_attribute WHERE attrelid='public.credit_bank_payout_instructions'::regclass AND NOT attisdropped
      AND attname IN ('user_id','destination_id','cashout_id','batch_id','amount_minor','country_code','currency_code','purpose','status',
      'bank_reference','failure_code','first_confirmed_by','second_confirmed_by','first_confirmed_outcome','first_confirmed_at','second_confirmed_at','created_at','updated_at')`);
    const byName=Object.fromEntries(columns.rows.map(r=>[r.name,r]));
    assert(columns.rows.length===18&&['user_id','first_confirmed_by','second_confirmed_by'].every(k=>byName[k].type==='uuid')&&
      ['destination_id','cashout_id','batch_id','amount_minor'].every(k=>byName[k].type==='bigint')&&
      TIME_FIELDS.every(k=>byName[k].type==='timestamp with time zone')&&
      ['bank_reference','purpose','status','failure_code','first_confirmed_outcome'].every(k=>['character varying','text'].includes(byName[k].type))&&
      ['country_code','currency_code'].every(k=>['character','character varying','text'].includes(byName[k].type)));
    const fks=await client.query(`SELECT source.attname AS source,c.confrelid::regclass::text AS target,dest.attname AS dest,c.confdeltype::text AS action
      FROM pg_constraint c JOIN pg_attribute source ON source.attrelid=c.conrelid AND c.conkey=ARRAY[source.attnum]::smallint[]
      JOIN pg_attribute dest ON dest.attrelid=c.confrelid AND c.confkey=ARRAY[dest.attnum]::smallint[]
      WHERE c.conrelid='public.credit_bank_payout_instructions'::regclass AND c.contype='f' AND c.convalidated
        AND source.attname IN ('user_id','destination_id','cashout_id','batch_id','first_confirmed_by','second_confirmed_by')`);
    const expected={user_id:'users',destination_id:'credit_payout_destinations',cashout_id:'credit_cashout_requests',
      batch_id:'credit_bank_payout_batches',first_confirmed_by:'users',second_confirmed_by:'users'};
    assert(fks.rows.length===6&&fks.rows.every(f=>expected[f.source]&&[expected[f.source],'public.'+expected[f.source]].includes(f.target)&&f.dest==='id'&&f.action==='r'));
    const cipherColumn=await client.query(`SELECT atttypid::regtype::text AS type,attnotnull AS required
      FROM pg_attribute WHERE attrelid='public.credit_bank_reference_private'::regclass
      AND attname='bank_reference_encrypted' AND NOT attisdropped`);
    assert(cipherColumn.rows.length===1&&cipherColumn.rows[0].type==='text'&&cipherColumn.rows[0].required);
    const trigger=await client.query(`SELECT t.tgenabled,t.tgtype::int AS type,p.proname,p.prosecdef,
      p.pronamespace::regnamespace::text AS namespace, t.tgattr::text AS columns
      FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
      WHERE t.tgrelid='public.credit_bank_payout_instructions'::regclass AND t.tgname='trg_credit_bank_reference_private_invalidate'`);
    assert(trigger.rows.length===1&&['O','A'].includes(trigger.rows[0].tgenabled)&&trigger.rows[0].type===17&&
      trigger.rows[0].proname==='invalidate_credit_bank_reference_private'&&trigger.rows[0].prosecdef&&
      trigger.rows[0].namespace==='public'&&trigger.rows[0].columns==='');
}
async function verify(client,{env=process.env,batchSize=5,maxRows=20000,maxDurationMs=120000}={}){
  const keys=prepareKeys(env);
  safeBound(batchSize,25);safeBound(maxRows,20000);safeBound(maxDurationMs,120000);
  const report={evidenceMode:'credit-bank-reference-sidecar-only',activeKeyId:keys.activeKeyId,checked:0,complete:false,auditMirrorProtected:false,settlementParityProven:false,coverageComplete:false,activationReady:false,...counters()};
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
    const orphan=await client.query('SELECT COUNT(*)::int AS n FROM public.credit_bank_reference_private p LEFT JOIN public.credit_bank_payout_instructions w ON w.id=p.instruction_id WHERE w.id IS NULL');
    report.orphan=Number(orphan.rows[0].n);
    await client.query('COMMIT');began=false;
  }catch{if(began){try{await client.query('ROLLBACK');}catch{}}throw failure();}
  report.coverageComplete=report.complete&&report.orphan===0&&report.authenticatedCurrent===report.checked;
  return report;
}
// Run bounded owner-only missing-sidecar or retired-key repair in one
// transaction, taking parent row locks first, then projecting exact source
// and old sidecar. No original bank instruction field is ever modified.
async function repairBatch(client,{env=process.env,mode='apply',limit=10}={}){
  assert(['apply','rotate'].includes(mode));safeBound(limit,25);
  const keys=prepareKeys(env),result={mode,activeKeyId:keys.activeKeyId,checked:0,changed:0,skipped:0,invalid:0};
  let began=false;
  try{
    await client.query('BEGIN');began=true;
    await client.query("SET LOCAL statement_timeout = '5s'");
    await client.query('SET LOCAL row_security = off');
    await validateSchema(client);
    const predicate=mode==='apply'?'p.instruction_id IS NULL':"p.instruction_id IS NOT NULL AND p.bank_reference_encrypted NOT LIKE ('v2.' || $2 || '.%')";
    const params=mode==='apply'?[limit]:[limit,keys.activeKeyId];
    const {rows:ids}=await client.query(`SELECT w.id::text AS id FROM public.credit_bank_payout_instructions w
      LEFT JOIN public.credit_bank_reference_private p ON p.instruction_id=w.id WHERE ${predicate} ORDER BY w.id LIMIT $1 FOR UPDATE OF w SKIP LOCKED`,params);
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
      const params=[recordId(row.id),cipher,row.bank_reference,row.user_id,row.destination_id,row.cashout_id,row.batch_id,row.amount_minor,row.first_confirmed_by,row.second_confirmed_by];
      const clauses=['w.id=$1::bigint','w.bank_reference::text COLLATE "C" IS NOT DISTINCT FROM $3::text COLLATE "C"','w.user_id=$4::uuid',
        'w.destination_id=$5::bigint','w.cashout_id IS NOT DISTINCT FROM $6::bigint','w.batch_id IS NOT DISTINCT FROM $7::bigint',
        'w.amount_minor=$8::bigint','w.first_confirmed_by IS NOT DISTINCT FROM $9::uuid','w.second_confirmed_by IS NOT DISTINCT FROM $10::uuid'];
      for(const field of TEXT_FIELDS){params.push(row[field]);clauses.push(`w.${field}::text COLLATE "C" IS NOT DISTINCT FROM $${params.length}::text COLLATE "C"`);}
      for(const field of TIME_FIELDS){params.push(row[field]);clauses.push(`extract(epoch FROM w.${field})::text IS NOT DISTINCT FROM $${params.length}::text`);}
      clauses.push(`(${SCOPE_MATCH})`);const where=clauses.join(' AND ');
      const change=mode==='apply'
        ? await client.query(`INSERT INTO public.credit_bank_reference_private(instruction_id,bank_reference_encrypted)
            SELECT w.id,$2 FROM public.credit_bank_payout_instructions w WHERE ${where} ON CONFLICT DO NOTHING RETURNING bank_reference_encrypted`,params)
        : await client.query(`UPDATE public.credit_bank_reference_private p SET bank_reference_encrypted=$2 FROM public.credit_bank_payout_instructions w
            WHERE p.instruction_id=w.id AND ${where} AND p.bank_reference_encrypted COLLATE "C" IS NOT DISTINCT FROM $${params.length+1}::text COLLATE "C" RETURNING p.bank_reference_encrypted`,
            [...params,row.bank_reference_encrypted]);
      if(change.rows.length!==1){result.skipped++;continue;}
      assert(change.rows[0].bank_reference_encrypted===cipher&&read(row,cipher,keys).value===row.bank_reference);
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
module.exports={prepareKeys,runOwnerMaintenance,activationReady,
  ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({verify,repairBatch,encode,read,inspect})}:{})};
