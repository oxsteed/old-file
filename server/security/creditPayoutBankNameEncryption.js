'use strict';
const {performance}=require('node:perf_hooks');
const activation=require('./creditPayoutBankNameActivation');
const {loadKeyring,deriveBootstrapDek,_internals}=require('../utils/encryptionKeyring');
const PURPOSE='payout',PREFIX='credit-payout-display-name:v1:',MAX_CIPHER=8192;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const KEY_ID=/^[a-z][a-z0-9-]{1,63}$/;
const failure=()=>new Error('Payout bank display encryption unavailable');
const assert=v=>{if(!v)throw failure();};
function canonical(s,len){
  if(typeof s!=='string'||!/^[A-Za-z0-9_-]*$/.test(s))return false;
  const b=Buffer.from(s,'base64url');return b.toString('base64url')===s&&(len===undefined||b.length===len);
}
function hexKey(v){assert(typeof v==='string'&&/^[0-9a-f]{64}$/i.test(v.trim()));return Buffer.from(v.trim(),'hex');}
function prepareKeys(env=process.env){
  try{
    const pinned=Object.freeze({OXSTEED_KEK:env.OXSTEED_KEK,OXSTEED_DEK_KEYRING:env.OXSTEED_DEK_KEYRING,ENCRYPTION_KEY:env.ENCRYPTION_KEY});
    const ring=loadKeyring(pinned),active=ring.activeByPurpose.get(PURPOSE);
    assert(ring.mode==='explicit-wrapped'&&ring.kekSource==='OXSTEED_KEK'&&active&&!active.keyId.includes('bootstrap'));
    const kek=hexKey(pinned.OXSTEED_KEK),legacy=pinned.ENCRYPTION_KEY?hexKey(pinned.ENCRYPTION_KEY):null;
    assert(!active.dek.equals(kek)&&!active.dek.equals(deriveBootstrapDek(kek,PURPOSE))&&
      (!legacy||(!legacy.equals(kek)&&!active.dek.equals(legacy)&&!active.dek.equals(deriveBootstrapDek(legacy,PURPOSE)))));
    const distinct=new Set();
    for(const entry of ring.keys.values()){const hex=entry.dek.toString('hex');assert(!distinct.has(hex));distinct.add(hex);}
    const raw=JSON.parse(pinned.OXSTEED_DEK_KEYRING);
    for(const record of Array.isArray(raw)?raw:raw.keys){const p=record.wrapped.split('.');assert(p.length===4&&p[0]==='w1'&&canonical(p[1],12)&&canonical(p[2],32)&&canonical(p[3],16));}
    return {ring,env:pinned,activeKeyId:active.keyId};
  }catch{throw failure();}
}
function recordId(value){
  assert(typeof value==='string'||Number.isSafeInteger(value));
  const str=String(value);assert(/^(0|-?[1-9][0-9]{0,18})$/.test(str));const n=BigInt(str);assert(n>=-(1n<<63n)&&n<=(1n<<63n)-1n);return str;
}
function ownerId(value){assert(typeof value==='string'&&UUID.test(value));return value;}
function ctx(row){return {purpose:PURPOSE,table:'credit_payout_bank_name_private',column:'bank_name_encrypted',rowId:JSON.stringify([recordId(row.id),ownerId(row.user_id)])};}
function valid(value){return typeof value==='string'&&!value.includes('\0')&&[...value].length<=160&&Buffer.from(value,'utf8').toString('utf8')===value;}
function encode(row,keys){
  assert(valid(row.bank_name));
  return _internals.encryptWithKeyring(keys.ring,PREFIX+JSON.stringify(row.bank_name),ctx(row));
}
function authenticate(row,keys){
  assert(typeof row.bank_name_encrypted==='string'&&row.bank_name_encrypted.length<=MAX_CIPHER);
  const p=row.bank_name_encrypted.split('.');
  assert(p.length===5&&p[0]==='v2'&&KEY_ID.test(p[1])&&canonical(p[2],12)&&canonical(p[3])&&canonical(p[4],16));
  assert(keys.ring.keys.get(p[1])?.purpose===PURPOSE);
  const raw=_internals.decryptWithKeyring(keys.ring,row.bank_name_encrypted,ctx(row),keys.env);
  assert(raw.startsWith(PREFIX));const value=JSON.parse(raw.slice(PREFIX.length));
  assert(valid(value)&&PREFIX+JSON.stringify(value)===raw);
  return {value,current:p[1]===keys.activeKeyId};
}
function inspect(row,keys){
  if(row.oversized)return 'oversized';
  try{
    recordId(row.id);ownerId(row.user_id);assert(valid(row.bank_name));
    if(row.sidecar_id===null)return 'missing';
    assert(row.sidecar_id===recordId(row.id));
    const proof=authenticate(row,keys);
    if(proof.value!==row.bank_name)return 'mismatch';
    return proof.current?'authenticatedCurrent':'authenticatedRetired';
  }catch{return 'invalid';}
}
const SOURCE=`d.id::text AS id,d.user_id::text AS user_id,d.bank_name,d.created_at::text AS created_at,d.updated_at::text AS updated_at,
  p.destination_id::text AS sidecar_id,CASE WHEN octet_length(p.bank_name_encrypted)<=${MAX_CIPHER} THEN p.bank_name_encrypted END AS bank_name_encrypted,
  COALESCE(octet_length(p.bank_name_encrypted)>${MAX_CIPHER},false) AS oversized`;
async function persistNew(client,row,expectedOwner,keys){
  try{
    assert(activation.dualWrite&&ownerId(row.user_id)===ownerId(expectedOwner.toLowerCase()));
    const id=recordId(row.id),cipher=encode(row,keys);
    const {rows}=await client.query(`INSERT INTO public.credit_payout_bank_name_private(destination_id,bank_name_encrypted)
      VALUES($1,$2) RETURNING destination_id::text AS sidecar_id,bank_name_encrypted`,[id,cipher]);
    assert(rows.length===1&&inspect({...row,...rows[0]},keys)==='authenticatedCurrent');
  }catch{throw failure();}
}
async function schema(client){
  const pk=await client.query(`SELECT a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type
    FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
    WHERE i.indisprimary AND i.indrelid IN ('public.credit_payout_destinations'::regclass,'public.credit_payout_bank_name_private'::regclass)`);
  assert(pk.rows.length===2&&pk.rows.every(r=>r.type==='bigint')&&pk.rows.some(r=>r.name==='id')&&pk.rows.some(r=>r.name==='destination_id'));
  const fk=await client.query(`SELECT count(*)::int AS n FROM pg_constraint c WHERE c.conrelid='public.credit_payout_bank_name_private'::regclass
    AND c.confrelid='public.credit_payout_destinations'::regclass AND c.contype='f' AND c.convalidated AND c.confdeltype='c'
    AND c.conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.conrelid AND attname='destination_id')]::smallint[]
    AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.confrelid AND attname='id')]::smallint[]`);
  assert(fk.rows[0].n===1);
  const rel=await client.query(`SELECT relkind,EXISTS(SELECT 1 FROM pg_inherits WHERE inhparent=c.oid) AS children FROM pg_class c
    WHERE c.oid IN ('public.credit_payout_destinations'::regclass,'public.credit_payout_bank_name_private'::regclass)`);
  assert(rel.rows.length===2&&rel.rows.every(r=>r.relkind==='r'&&!r.children));
  const type=await client.query(`SELECT attname AS name,format_type(atttypid,atttypmod) AS type,attnotnull FROM pg_attribute
    WHERE attrelid='public.credit_payout_destinations'::regclass AND attname IN ('user_id','bank_name') AND NOT attisdropped`);
  assert(type.rows.length===2&&type.rows.every(r=>r.attnotnull)&&type.rows.some(r=>r.name==='user_id'&&r.type==='uuid')&&type.rows.some(r=>r.name==='bank_name'&&r.type==='character varying(160)'));
  const trigger=await client.query(`SELECT count(*)::int AS n FROM pg_trigger t
    WHERE t.tgrelid='public.credit_payout_destinations'::regclass AND t.tgname='trg_credit_payout_bank_name_private_invalidate'
      AND NOT t.tgisinternal AND t.tgenabled IN ('O','A') AND t.tgtype=17
      AND t.tgfoid='public.invalidate_credit_payout_bank_name_private()'::regprocedure
      AND ARRAY(SELECT x FROM unnest(t.tgattr::smallint[]) x ORDER BY x)=
        ARRAY(SELECT attnum FROM pg_attribute WHERE attrelid=t.tgrelid AND attname IN ('user_id','bank_name') ORDER BY attnum)`);
  assert(trigger.rows[0].n===1);
}
function bounds(n,max){assert(Number.isSafeInteger(n)&&n>=1&&n<=max);}
const counts=['missing','invalid','oversized','mismatch','authenticatedCurrent','authenticatedRetired'];
async function verify(client,{env=process.env,batchSize=25,maxRows=50000,maxDurationMs=120000}={}){
  const keys=prepareKeys(env);bounds(batchSize,50);bounds(maxRows,50000);bounds(maxDurationMs,120000);
  const report={evidenceMode:'payout-bank-display-name-only',activeKeyId:keys.activeKeyId,checked:0,complete:false,ready:false,...Object.fromEntries(counts.map(k=>[k,0]))};
  const deadline=performance.now()+maxDurationMs;let after=null,began=false;
  try{
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');began=true;
    await client.query("SET LOCAL statement_timeout = '5s'");await client.query('SET LOCAL row_security = off');
    const {rows:posture}=await client.query("SELECT current_setting('transaction_isolation') AS isolation,current_setting('transaction_read_only') AS read_only,current_setting('row_security') AS row_security");
    assert(posture.length===1&&posture[0].isolation==='repeatable read'&&posture[0].read_only==='on'&&posture[0].row_security==='off');await schema(client);
    while(performance.now()<deadline){
      const take=Math.min(batchSize,maxRows-report.checked);
      const {rows}=await client.query(`SELECT ${SOURCE} FROM public.credit_payout_destinations d LEFT JOIN public.credit_payout_bank_name_private p ON p.destination_id=d.id
        WHERE ($1::bigint IS NULL OR d.id>$1::bigint) ORDER BY d.id LIMIT $2`,[after,take+1]);
      for(const row of rows.slice(0,take)){
        if(performance.now()>=deadline)break;report[inspect(row,keys)]++;report.checked++;after=recordId(row.id);
      }
      if(performance.now()>=deadline)break;
      if(rows.length<=take){report.complete=true;break;}
      if(report.checked>=maxRows)break;
    }
    const orphan=await client.query('SELECT count(*)::int AS n FROM public.credit_payout_bank_name_private p LEFT JOIN public.credit_payout_destinations d ON d.id=p.destination_id WHERE d.id IS NULL');report.orphan=orphan.rows[0].n;
    await client.query('COMMIT');began=false;
  }catch{if(began){try{await client.query('ROLLBACK');}catch{}}throw failure();}
  report.ready=report.complete&&report.orphan===0&&report.checked===report.authenticatedCurrent;return report;
}
async function repair(client,{env=process.env,mode='apply',limit=25}={}){
  const keys=prepareKeys(env);bounds(limit,25);assert(['apply','rotate'].includes(mode));
  const result={mode,activeKeyId:keys.activeKeyId,checked:0,changed:0,invalid:0,skipped:0};let began=false;
  try{
    await client.query('BEGIN');began=true;await client.query("SET LOCAL statement_timeout = '5s'");await client.query('SET LOCAL row_security = off');await schema(client);
    const predicate=mode==='apply'?'p.destination_id IS NULL':"p.destination_id IS NOT NULL AND p.bank_name_encrypted NOT LIKE ('v2.' || $2 || '.%')";
    const {rows:ids}=await client.query(`SELECT d.id::text AS id FROM public.credit_payout_destinations d LEFT JOIN public.credit_payout_bank_name_private p ON p.destination_id=d.id
      WHERE ${predicate} ORDER BY d.id LIMIT $1 FOR UPDATE OF d SKIP LOCKED`,mode==='apply'?[limit]:[limit,keys.activeKeyId]);
    for(const {id}of ids){
      result.checked++;
      const {rows}=await client.query(`SELECT ${SOURCE} FROM public.credit_payout_destinations d LEFT JOIN public.credit_payout_bank_name_private p ON p.destination_id=d.id WHERE d.id=$1`,[id]);
      if(rows.length!==1){result.skipped++;continue;}
      const row=rows[0],state=inspect(row,keys);
      if(state!==(mode==='apply'?'missing':'authenticatedRetired')){if(state==='authenticatedCurrent')result.skipped++;else result.invalid++;continue;}
      const cipher=encode(row,keys),params=[id,cipher,row.user_id,row.bank_name,row.created_at,row.updated_at];
      const where=`d.id=$1::bigint AND d.user_id=$3::uuid AND convert_to(d.bank_name,'UTF8')=convert_to($4::text,'UTF8')
        AND d.created_at::text IS NOT DISTINCT FROM $5 AND d.updated_at::text IS NOT DISTINCT FROM $6`;
      const changed=mode==='apply'?await client.query(`INSERT INTO public.credit_payout_bank_name_private(destination_id,bank_name_encrypted)
        SELECT d.id,$2 FROM public.credit_payout_destinations d WHERE ${where} ON CONFLICT DO NOTHING RETURNING destination_id::text AS sidecar_id,bank_name_encrypted`,params):
        await client.query(`UPDATE public.credit_payout_bank_name_private p SET bank_name_encrypted=$2 FROM public.credit_payout_destinations d WHERE p.destination_id=d.id AND ${where}
          AND convert_to(p.bank_name_encrypted,'UTF8')=convert_to($7::text,'UTF8') RETURNING p.destination_id::text AS sidecar_id,p.bank_name_encrypted`,[...params,row.bank_name_encrypted]);
      if(changed.rows.length!==1){result.skipped++;continue;}
      assert(inspect({...row,...changed.rows[0]},keys)==='authenticatedCurrent');result.changed++;
    }
    await client.query('COMMIT');began=false;return result;
  }catch{if(began){try{await client.query('ROLLBACK');}catch{}}throw failure();}
}
async function runOwnerMaintenance({pool,mode='verify',options}={}){
  assert(activation.ownerMaintenance&&['verify','apply','rotate'].includes(mode));
  if(mode!=='verify')assert(activation.dualWrite);
  prepareKeys();const client=await(pool||require('../db')).connect();
  try{return mode==='verify'?await verify(client,{...options,env:process.env}):await repair(client,{...options,env:process.env,mode});}
  finally{client.release();}
}
module.exports={prepareKeys,persistNew,runOwnerMaintenance,...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({encode,authenticate,inspect,verify,repair})}:{})};
