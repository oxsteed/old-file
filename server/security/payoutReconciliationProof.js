'use strict';

const {performance}=require('node:perf_hooks');
const activation=require('./payoutReconciliationProofActivation');
const {loadKeyring,deriveBootstrapDek,_internals}=require('../utils/encryptionKeyring');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PREFIX='payout-reconciliation:v1:';
const MAX_BYTES=65536,MAX_CIPHER_BYTES=8*MAX_BYTES+4096;
const failure=()=>new Error('Payout reconciliation evidence encryption unavailable');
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
const FIELDS=Object.freeze(['bank_reference','bank_amount_cents']);
const TIMES=Object.freeze(['created_at','reconciled_at']);
const recordId=value=>{assert(typeof value==='string'&&UUID.test(value));return value;};
function bigint(value){
  assert(typeof value==='string'&&/^(0|-?[1-9][0-9]{0,18})$/.test(value));
  const n=BigInt(value);assert(n>=-9223372036854775808n&&n<=9223372036854775807n);return value;
}
function validValue(field,v){
  if(field==='bank_amount_cents'){bigint(v);return true;}
  return field==='bank_reference'&&(v===null||typeof v==='string'&&!v.includes('\0')&&Buffer.byteLength(v,'utf8')<=MAX_BYTES&&Buffer.from(v,'utf8').toString('utf8')===v);
}
function context(row,field){
  assert(FIELDS.includes(field)&&row.scopeMatched===true);
  const payout=row.payout_id===null?null:bigint(row.payout_id);
  const program=row.program_id===null?null:bigint(row.program_id);
  assert((payout===null)===(program===null));
  const date=row.bank_date;
  assert(typeof date==='string'&&/^[0-9]{4,7}-[0-9]{2}-[0-9]{2}( BC)?$/.test(date));
  assert([null,true,false].includes(row.reconciled));
  const times=TIMES.map(k=>{
    const v=row[k];assert(v===null||typeof v==='string'&&/^-?[0-9]+(?:\.[0-9]{1,6})?$/.test(v)&&v.length<=40);
    return [k,'timestamptz-epoch',v];
  });
  return {purpose:'payout',table:'payout_reconciliation_private',column:field+'_encrypted',
    rowId:JSON.stringify(['payout-reconciliation-proof-v1',recordId(row.id),recordId(row.helper_id),payout,program,
      ['bank_date','date',date],row.reconciled,times])};
}
function encode(row,field,keys){
  assert(validValue(field,row[field]));
  const value=row[field],cipher=_internals.encryptWithKeyring(keys.ring,PREFIX+JSON.stringify(value),context(row,field));
  assert(read(row,field,cipher,keys).value===value);return cipher;
}
function read(row,field,cipher,keys){
  assert(typeof cipher==='string'&&Buffer.byteLength(cipher,'utf8')<=MAX_CIPHER_BYTES);
  const p=cipher.split('.');
  assert(p.length===5&&p[0]==='v2'&&/^[a-z][a-z0-9-]{1,63}$/.test(p[1])&&canonicalSegment(p[2],12)&&canonicalSegment(p[3])&&canonicalSegment(p[4],16));
  const key=keys.ring.keys.get(p[1]);assert(key&&key.purpose==='payout');
  const plain=_internals.decryptWithKeyring(keys.ring,cipher,context(row,field),keys.env);
  assert(plain.startsWith(PREFIX));const value=JSON.parse(plain.slice(PREFIX.length));
  assert(validValue(field,value)&&PREFIX+JSON.stringify(value)===plain);
  return {value,current:p[1]===keys.activeKeyId,keyId:p[1]};
}
function activationReady(){return false;}
const COUNTS=['missing','invalid','ownerless','scopeMismatch','oversized','mismatch','authenticatedCurrent','authenticatedRetired'];
const counters=()=>Object.fromEntries(COUNTS.map(k=>[k,0]));
function inspect(row,keys){
  const out=counters();
  if(!row?.helper_id){out.ownerless++;return out;}
  if(row.scopeMatched!==true){out.scopeMismatch++;return out;}
  if(row.oversized){out.oversized++;return out;}
  try {
    for(const f of FIELDS){assert(validValue(f,row[f]));context(row,f);}
    if(row.bank_reference_encrypted===null&&row.bank_amount_cents_encrypted===null){out.missing++;return out;}
    const checks=FIELDS.map(f=>read(row,f,row[f+'_encrypted'],keys));
    if(checks.some((c,i)=>c.value!==row[FIELDS[i]]))out.mismatch++;
    else out[checks.every(c=>c.current)?'authenticatedCurrent':'authenticatedRetired']++;
  }catch{out.invalid++;}
  return out;
}
const PROGRAM='(SELECT ap.affiliate_program_id FROM public.affiliate_payouts ap WHERE ap.id=w.payout_id)';
const SCOPE=`EXISTS(SELECT 1 FROM public.users u WHERE u.id=w.helper_id)
 AND (w.payout_id IS NULL OR EXISTS(SELECT 1 FROM public.affiliate_payouts ap
 JOIN public.affiliate_programs ag ON ag.id=ap.affiliate_program_id
 WHERE ap.id=w.payout_id AND ag.helper_id=w.helper_id))`;
const PROJECTION=`w.id::text AS id,w.helper_id::text AS helper_id,w.payout_id::text AS payout_id,
 ${PROGRAM}::text AS program_id,w.bank_date::text AS bank_date,w.reconciled,
 ${TIMES.map(f=>`extract(epoch FROM w.${f})::text AS ${f}`).join(',')},
 w.bank_amount_cents::text AS bank_amount_cents,CASE WHEN octet_length(w.bank_reference)<=${MAX_BYTES} THEN w.bank_reference END AS bank_reference,
 ${FIELDS.map(f=>`CASE WHEN octet_length(p.${f}_encrypted)<=${MAX_CIPHER_BYTES} THEN p.${f}_encrypted END AS ${f}_encrypted`).join(',')},
 (COALESCE(octet_length(w.bank_reference)>${MAX_BYTES},FALSE) OR ${FIELDS.map(f=>`COALESCE(octet_length(p.${f}_encrypted)>${MAX_CIPHER_BYTES},FALSE)`).join(' OR ')}) AS oversized,
 (${SCOPE}) AS "scopeMatched"`;
const FROM='FROM public.payout_reconciliation w LEFT JOIN public.payout_reconciliation_private p ON p.reconciliation_id=w.id';
function bound(v,max){assert(Number.isSafeInteger(v)&&v>=1&&v<=max);}
async function validateSchema(client){
  const relations=['payout_reconciliation','payout_reconciliation_private','affiliate_payouts','affiliate_programs','users'];
  for(const rel of relations){
    const name='public.'+rel;
    const pk=await client.query(`SELECT a.attname AS name,a.atttypid::regtype::text AS type
      FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
      WHERE i.indrelid=$1::regclass AND i.indisprimary`,[name]);
    assert(pk.rows.length===1&&pk.rows[0].name===(rel==='payout_reconciliation_private'?'reconciliation_id':'id')&&
      pk.rows[0].type===(rel.startsWith('affiliate_')?'bigint':'uuid'));
    const r=await client.query(`SELECT relkind,EXISTS(SELECT 1 FROM pg_inherits WHERE inhparent=c.oid) AS children FROM pg_class c WHERE c.oid=$1::regclass`,[name]);
    assert(r.rows.length===1&&r.rows[0].relkind==='r'&&r.rows[0].children===false);
  }
  const expected={
    helper_id:['uuid'],payout_id:['bigint'],bank_amount_cents:['bigint'],bank_date:['date'],bank_reference:['text','character varying'],
    reconciled:['boolean'],created_at:['timestamp with time zone'],reconciled_at:['timestamp with time zone']
  };
  const {rows}=await client.query(`SELECT attname AS name,atttypid::regtype::text AS type,attnotnull AS required
      FROM pg_attribute WHERE attrelid='public.payout_reconciliation'::regclass AND NOT attisdropped AND attname=ANY($1::text[])`,[Object.keys(expected)]);
  assert(rows.length===Object.keys(expected).length&&rows.every(r=>expected[r.name].includes(r.type))&&rows.filter(r=>['bank_date','bank_amount_cents'].includes(r.name)).every(r=>r.required));
  for(const [table,col,target,action] of [
    ['payout_reconciliation','helper_id','users','c'],['payout_reconciliation','payout_id','affiliate_payouts','a'],
    ['affiliate_payouts','affiliate_program_id','affiliate_programs','c'],['affiliate_programs','helper_id','users','c'],
    ['payout_reconciliation_private','reconciliation_id','payout_reconciliation','c']
  ]){
    const f=await client.query(`SELECT 1 FROM pg_constraint c JOIN pg_attribute source ON source.attrelid=c.conrelid AND c.conkey=ARRAY[source.attnum]::smallint[]
      JOIN pg_attribute dest ON dest.attrelid=c.confrelid AND c.confkey=ARRAY[dest.attnum]::smallint[]
      WHERE c.conrelid=$1::regclass AND c.confrelid=$2::regclass AND c.contype='f' AND c.convalidated AND source.attname=$3 AND dest.attname='id' AND c.confdeltype::text=$4`,
      ['public.'+table,'public.'+target,col,action]);
    assert(f.rows.length===1);
  }
  const c=await client.query(`SELECT atttypid::regtype::text AS type,attnotnull AS required FROM pg_attribute
    WHERE attrelid='public.payout_reconciliation_private'::regclass AND NOT attisdropped AND attname=ANY($1::text[])`,[FIELDS.map(f=>f+'_encrypted')]);
  assert(c.rows.length===2&&c.rows.every(r=>r.type==='text'&&r.required));
  const t=await client.query(`SELECT t.tgenabled,t.tgtype::int AS type,p.proname,p.prosecdef,p.pronamespace::regnamespace::text AS namespace,t.tgattr::text AS columns
    FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid WHERE t.tgrelid='public.payout_reconciliation'::regclass AND t.tgname='trg_payout_reconciliation_private_invalidate'`);
  assert(t.rows.length===1&&['O','A'].includes(t.rows[0].tgenabled)&&t.rows[0].type===17&&t.rows[0].proname==='invalidate_payout_reconciliation_private'&&
    t.rows[0].prosecdef&&t.rows[0].namespace==='public'&&t.rows[0].columns==='');
}
async function setup(client){
  await client.query("SET LOCAL statement_timeout='5s'");
  await client.query("SET LOCAL DateStyle='ISO, YMD'");
  await client.query('SET LOCAL row_security=off');
  await validateSchema(client);
}
async function verify(client,{env=process.env,batchSize=5,maxRows=20000,maxDurationMs=120000}={}){
  const keys=prepareKeys(env);bound(batchSize,25);bound(maxRows,20000);bound(maxDurationMs,120000);
  const report={evidenceMode:'payout-reconciliation-sidecar-only',activeKeyId:keys.activeKeyId,checked:0,complete:false,
    coverageComplete:false,statementProvenanceProven:false,settlementOwnerParityProven:false,activationReady:false,...counters()};
  const deadline=performance.now()+maxDurationMs;let began=false,after=null;
  try{
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');began=true;await setup(client);
    const p=await client.query("SELECT current_setting('transaction_isolation') AS isolation,current_setting('transaction_read_only') AS read_only,current_setting('row_security') AS row_security");
    assert(p.rows.length===1&&p.rows[0].isolation==='repeatable read'&&p.rows[0].read_only==='on'&&p.rows[0].row_security==='off');
    while(performance.now()<deadline){
      const take=Math.min(batchSize,maxRows-report.checked);
      const {rows}=await client.query(`SELECT ${PROJECTION} ${FROM} WHERE ($1::uuid IS NULL OR w.id>$1::uuid) ORDER BY w.id LIMIT $2`,[after,take+1]);
      for(const row of rows.slice(0,take)){
        if(performance.now()>=deadline)break;
        const c=inspect(row,keys);for(const k of COUNTS)report[k]+=c[k];report.checked++;after=recordId(row.id);
      }
      if(performance.now()>=deadline)break;
      if(rows.length<=take){report.complete=true;break;}
      if(report.checked>=maxRows)break;
    }
    report.orphan=Number((await client.query('SELECT COUNT(*)::int AS n FROM public.payout_reconciliation_private p LEFT JOIN public.payout_reconciliation w ON w.id=p.reconciliation_id WHERE w.id IS NULL')).rows[0].n);
    await client.query('COMMIT');began=false;
  }catch{if(began){try{await client.query('ROLLBACK');}catch{}}throw failure();}
  report.coverageComplete=report.complete&&report.orphan===0&&report.authenticatedCurrent===report.checked;
  return report;
}
async function repairBatch(client,{env=process.env,mode='apply',limit=10}={}){
  assert(['apply','rotate'].includes(mode));bound(limit,25);
  const keys=prepareKeys(env),result={mode,activeKeyId:keys.activeKeyId,checked:0,changed:0,skipped:0,invalid:0};let began=false;
  try{
    await client.query('BEGIN');began=true;await setup(client);
    const pred=mode==='apply'?'p.reconciliation_id IS NULL':"p.reconciliation_id IS NOT NULL AND (p.bank_reference_encrypted NOT LIKE ('v2.' || $2 || '.%') OR p.bank_amount_cents_encrypted NOT LIKE ('v2.' || $2 || '.%'))";
    const {rows:ids}=await client.query(`SELECT w.id::text AS id ${FROM} WHERE ${pred} ORDER BY w.id LIMIT $1 FOR UPDATE OF w SKIP LOCKED`,
      mode==='apply'?[limit]:[limit,keys.activeKeyId]);
    for(const {id} of ids){
      result.checked++;
      const {rows}=await client.query(`SELECT ${PROJECTION} ${FROM} WHERE w.id=$1::uuid`,[id]);
      if(rows.length!==1){result.skipped++;continue;}
      const row=rows[0],c=inspect(row,keys);
      if(!(mode==='apply'?c.missing:c.authenticatedRetired)){if(c.authenticatedCurrent)result.skipped++;else result.invalid++;continue;}
      const [ref,amount]=FIELDS.map(f=>encode(row,f,keys));
      const params=[id,ref,amount,row.helper_id,row.payout_id,row.program_id,row.bank_date,row.reconciled,row.created_at,row.reconciled_at,row.bank_reference,row.bank_amount_cents];
      const where=`w.id=$1::uuid AND w.helper_id IS NOT DISTINCT FROM $4::uuid AND w.payout_id IS NOT DISTINCT FROM $5::bigint
        AND ${PROGRAM} IS NOT DISTINCT FROM $6::bigint AND ${SCOPE} AND w.bank_date::text IS NOT DISTINCT FROM $7::text
        AND w.reconciled IS NOT DISTINCT FROM $8::boolean AND extract(epoch FROM w.created_at)::text IS NOT DISTINCT FROM $9::text
        AND extract(epoch FROM w.reconciled_at)::text IS NOT DISTINCT FROM $10::text
        AND w.bank_reference::text COLLATE "C" IS NOT DISTINCT FROM $11::text COLLATE "C" AND w.bank_amount_cents IS NOT DISTINCT FROM $12::bigint`;
      const change=mode==='apply'
        ?await client.query(`INSERT INTO public.payout_reconciliation_private(reconciliation_id,bank_reference_encrypted,bank_amount_cents_encrypted)
            SELECT w.id,$2,$3 FROM public.payout_reconciliation w WHERE ${where} ON CONFLICT DO NOTHING RETURNING bank_reference_encrypted,bank_amount_cents_encrypted`,params)
        :await client.query(`UPDATE public.payout_reconciliation_private p SET bank_reference_encrypted=$2,bank_amount_cents_encrypted=$3
            FROM public.payout_reconciliation w WHERE p.reconciliation_id=w.id AND ${where}
            AND p.bank_reference_encrypted COLLATE "C" IS NOT DISTINCT FROM $13::text COLLATE "C"
            AND p.bank_amount_cents_encrypted COLLATE "C" IS NOT DISTINCT FROM $14::text COLLATE "C"
            RETURNING p.bank_reference_encrypted,p.bank_amount_cents_encrypted`,[...params,row.bank_reference_encrypted,row.bank_amount_cents_encrypted]);
      if(change.rows.length!==1){result.skipped++;continue;}
      assert(change.rows[0].bank_reference_encrypted===ref&&change.rows[0].bank_amount_cents_encrypted===amount);
      result.changed++;
    }
    await client.query('COMMIT');began=false;return result;
  }catch{if(began){try{await client.query('ROLLBACK');}catch{}}throw failure();}
}
async function runOwnerMaintenance({pool,mode='verify',options}={}){
  assert(activation.ownerMaintenance&&mode==='verify');prepareKeys(process.env);
  const client=await(pool||require('../db')).connect();
  try{return await verify(client,{...options,env:process.env});}finally{client.release();}
}
module.exports={runOwnerMaintenance,activationReady,
  ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({prepareKeys,verify,repairBatch,encode,read,inspect,context})}:{})};
