'use strict';
const {performance}=require('node:perf_hooks');
const activation=require('./legacyPayoutDisplayActivation');
const {loadKeyring,deriveBootstrapDek,_internals}=require('../utils/encryptionKeyring');
const PURPOSE='payout',PREFIX='legacy-payout-display:v1:',MAX_CIPHER=8192;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const KEY_ID=/^[a-z][a-z0-9-]{1,63}$/;
const FIELDS=Object.freeze(['bank_name','routing_number_last_four']);
const failure=()=>new Error('Legacy payout display encryption unavailable');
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
function recordId(value){assert(typeof value==='string'&&UUID.test(value));return value;}
function ownerId(value){return recordId(value);}
function ctx(row,field){assert(FIELDS.includes(field));return {purpose:PURPOSE,table:'payout_method_display_private',column:field+'_encrypted',rowId:JSON.stringify([recordId(row.id),ownerId(row.helper_id)])};}
function valid(field,value){
  return value===null||(typeof value==='string'&&!value.includes('\0')&&[...value].length<=(field==='bank_name'?255:4)&&Buffer.from(value,'utf8').toString('utf8')===value);
}
function authenticate(row,field,keys){
  assert(FIELDS.includes(field));const envelope=row[field+'_encrypted'];
  assert(typeof envelope==='string'&&envelope.length<=MAX_CIPHER);
  const p=envelope.split('.');
  assert(p.length===5&&p[0]==='v2'&&KEY_ID.test(p[1])&&canonical(p[2],12)&&canonical(p[3])&&canonical(p[4],16));
  assert(keys.ring.keys.get(p[1])?.purpose===PURPOSE);
  const raw=_internals.decryptWithKeyring(keys.ring,envelope,ctx(row,field),keys.env);
  assert(raw.startsWith(PREFIX));const value=JSON.parse(raw.slice(PREFIX.length));
  assert(valid(field,value)&&PREFIX+JSON.stringify(value)===raw);
  return {value,current:p[1]===keys.activeKeyId};
}
function encode(row,keys){
  const out={};
  for(const field of FIELDS){
    assert(valid(field,row[field]));
    const envelope=_internals.encryptWithKeyring(keys.ring,PREFIX+JSON.stringify(row[field]),ctx(row,field));
    assert(authenticate({...row,[field+'_encrypted']:envelope},field,keys).value===row[field]);
    out[field+'_encrypted']=envelope;
  }
  return out;
}
function inspect(row,keys){
  if(row.oversized)return 'oversized';
  try{
    recordId(row.id);ownerId(row.helper_id);assert(FIELDS.every(f=>valid(f,row[f])));
    if(row.sidecar_id===null)return 'missing';
    assert(row.sidecar_id===recordId(row.id));
    let current=true;
    for(const field of FIELDS){const proof=authenticate(row,field,keys);if(proof.value!==row[field])return 'mismatch';current=current&&proof.current;}
    return current?'authenticatedCurrent':'authenticatedRetired';
  }catch{return 'invalid';}
}
const SOURCE=`d.id::text AS id,d.helper_id::text AS helper_id,d.bank_name,d.routing_number_last_four,d.created_at::text AS created_at,d.updated_at::text AS updated_at,
  p.method_id::text AS sidecar_id,${FIELDS.map(f=>`CASE WHEN octet_length(p.${f}_encrypted)<=${MAX_CIPHER} THEN p.${f}_encrypted END AS ${f}_encrypted`).join(',')},
  COALESCE(${FIELDS.map(f=>`octet_length(p.${f}_encrypted)>${MAX_CIPHER}`).join(' OR ')},false) AS oversized`;
async function persistNew(client,row,expectedOwner,keys){
  try{
    assert(activation.dualWrite&&ownerId(row.helper_id)===ownerId(expectedOwner.toLowerCase()));
    const id=recordId(row.id),v=encode(row,keys);
    const {rows}=await client.query(`INSERT INTO public.payout_method_display_private(method_id,bank_name_encrypted,routing_number_last_four_encrypted)
      VALUES($1,$2,$3) RETURNING method_id::text AS sidecar_id,bank_name_encrypted,routing_number_last_four_encrypted`,
      [id,v.bank_name_encrypted,v.routing_number_last_four_encrypted]);
    assert(rows.length===1&&inspect({...row,...rows[0]},keys)==='authenticatedCurrent');
  }catch{throw failure();}
}
// The owner and display stages must both be ready before either display
// field can be returned through the strict method reader.
function readDisplay(row,expectedOwner,keys){
  try{
    assert(require('./privateRecordActivation').payout.strictRead&&activation.dualWrite);
    assert(ownerId(row.helper_id)===ownerId(expectedOwner.toLowerCase())&&row.sidecar_id===recordId(row.id));
    const values={};
    for(const field of FIELDS){
      const {value}=authenticate(row,field,keys);
      assert(value===row[field]);
      values[field]=value;
    }
    return values;
  }catch{throw failure();}
}
async function schema(client){
  const pk=await client.query(`SELECT a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type
    FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
    WHERE i.indisprimary AND i.indrelid IN ('public.payout_methods'::regclass,'public.payout_method_display_private'::regclass)`);
  assert(pk.rows.length===2&&pk.rows.every(r=>r.type==='uuid')&&pk.rows.some(r=>r.name==='id')&&pk.rows.some(r=>r.name==='method_id'));
  const fk=await client.query(`SELECT count(*)::int AS n FROM pg_constraint c WHERE c.conrelid='public.payout_method_display_private'::regclass
    AND c.confrelid='public.payout_methods'::regclass AND c.contype='f' AND c.convalidated AND c.confdeltype='c'
    AND c.conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.conrelid AND attname='method_id')]::smallint[]
    AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.confrelid AND attname='id')]::smallint[]`);
  assert(fk.rows[0].n===1);
  const rel=await client.query(`SELECT relkind,EXISTS(SELECT 1 FROM pg_inherits WHERE inhparent=c.oid) AS children FROM pg_class c
    WHERE c.oid IN ('public.payout_methods'::regclass,'public.payout_method_display_private'::regclass)`);
  assert(rel.rows.length===2&&rel.rows.every(r=>r.relkind==='r'&&!r.children));
  const type=await client.query(`SELECT attname AS name,format_type(atttypid,atttypmod) AS type,attnotnull FROM pg_attribute
    WHERE attrelid='public.payout_methods'::regclass AND attname IN ('helper_id','bank_name','routing_number_last_four') AND NOT attisdropped`);
  assert(type.rows.length===3&&type.rows.some(r=>r.name==='helper_id'&&r.type==='uuid'&&r.attnotnull)&&type.rows.some(r=>r.name==='bank_name'&&r.type==='character varying(255)'&&!r.attnotnull)&&type.rows.some(r=>r.name==='routing_number_last_four'&&r.type==='character varying(4)'&&!r.attnotnull));
  const trigger=await client.query(`SELECT count(*)::int AS n FROM pg_trigger t
    WHERE t.tgrelid='public.payout_methods'::regclass AND t.tgname='trg_payout_method_display_private_invalidate'
      AND NOT t.tgisinternal AND t.tgenabled IN ('O','A') AND t.tgtype=17
      AND t.tgfoid='public.invalidate_payout_method_display_private()'::regprocedure
      AND ARRAY(SELECT x FROM unnest(t.tgattr::smallint[]) x ORDER BY x)=
        ARRAY(SELECT attnum FROM pg_attribute WHERE attrelid=t.tgrelid AND attname IN ('helper_id','bank_name','routing_number_last_four') ORDER BY attnum)`);
  assert(trigger.rows[0].n===1);
}
function bounds(n,max){assert(Number.isSafeInteger(n)&&n>=1&&n<=max);}
const counts=['missing','invalid','oversized','mismatch','authenticatedCurrent','authenticatedRetired'];
async function verify(client,{env=process.env,batchSize=25,maxRows=50000,maxDurationMs=120000}={}){
  const keys=prepareKeys(env);bounds(batchSize,50);bounds(maxRows,50000);bounds(maxDurationMs,120000);
  const report={evidenceMode:'legacy-payout-display-sidecars-only',activeKeyId:keys.activeKeyId,checked:0,complete:false,ready:false,...Object.fromEntries(counts.map(k=>[k,0]))};
  const deadline=performance.now()+maxDurationMs;let after=null,began=false;
  try{
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');began=true;
    await client.query("SET LOCAL statement_timeout = '5s'");await client.query('SET LOCAL row_security = off');
    const {rows:posture}=await client.query("SELECT current_setting('transaction_isolation') AS isolation,current_setting('transaction_read_only') AS read_only,current_setting('row_security') AS row_security");
    assert(posture.length===1&&posture[0].isolation==='repeatable read'&&posture[0].read_only==='on'&&posture[0].row_security==='off');await schema(client);
    while(performance.now()<deadline){
      const take=Math.min(batchSize,maxRows-report.checked);
      const {rows}=await client.query(`SELECT ${SOURCE} FROM public.payout_methods d LEFT JOIN public.payout_method_display_private p ON p.method_id=d.id
        WHERE ($1::uuid IS NULL OR d.id>$1::uuid) ORDER BY d.id LIMIT $2`,[after,take+1]);
      for(const row of rows.slice(0,take)){
        if(performance.now()>=deadline)break;report[inspect(row,keys)]++;report.checked++;after=recordId(row.id);
      }
      if(performance.now()>=deadline)break;
      if(rows.length<=take){report.complete=true;break;}
      if(report.checked>=maxRows)break;
    }
    const orphan=await client.query('SELECT count(*)::int AS n FROM public.payout_method_display_private p LEFT JOIN public.payout_methods d ON d.id=p.method_id WHERE d.id IS NULL');report.orphan=orphan.rows[0].n;
    await client.query('COMMIT');began=false;
  }catch{if(began){try{await client.query('ROLLBACK');}catch{}}throw failure();}
  report.ready=report.complete&&report.orphan===0&&report.checked===report.authenticatedCurrent;return report;
}
async function repair(client,{env=process.env,mode='apply',limit=25}={}){
  const keys=prepareKeys(env);bounds(limit,25);assert(['apply','rotate'].includes(mode));
  const result={mode,activeKeyId:keys.activeKeyId,checked:0,changed:0,invalid:0,skipped:0};let began=false;
  try{
    await client.query('BEGIN');began=true;await client.query("SET LOCAL statement_timeout = '5s'");await client.query('SET LOCAL row_security = off');await schema(client);
    const predicate=mode==='apply'?'p.method_id IS NULL':"p.method_id IS NOT NULL AND (p.bank_name_encrypted NOT LIKE ('v2.' || $2 || '.%') OR p.routing_number_last_four_encrypted NOT LIKE ('v2.' || $2 || '.%'))";
    const {rows:ids}=await client.query(`SELECT d.id::text AS id FROM public.payout_methods d LEFT JOIN public.payout_method_display_private p ON p.method_id=d.id
      WHERE ${predicate} ORDER BY d.id LIMIT $1 FOR UPDATE OF d SKIP LOCKED`,mode==='apply'?[limit]:[limit,keys.activeKeyId]);
    for(const {id}of ids){
      result.checked++;
      const {rows}=await client.query(`SELECT ${SOURCE} FROM public.payout_methods d LEFT JOIN public.payout_method_display_private p ON p.method_id=d.id WHERE d.id=$1`,[id]);
      if(rows.length!==1){result.skipped++;continue;}
      const row=rows[0],state=inspect(row,keys);
      if(state!==(mode==='apply'?'missing':'authenticatedRetired')){if(state==='authenticatedCurrent')result.skipped++;else result.invalid++;continue;}
      const v=encode(row,keys),params=[id,v.bank_name_encrypted,v.routing_number_last_four_encrypted,row.helper_id,row.bank_name,row.routing_number_last_four,row.created_at,row.updated_at];
      const where=`d.id=$1::uuid AND d.helper_id=$4::uuid
        AND convert_to(d.bank_name,'UTF8') IS NOT DISTINCT FROM convert_to($5::text,'UTF8')
        AND convert_to(d.routing_number_last_four,'UTF8') IS NOT DISTINCT FROM convert_to($6::text,'UTF8')
        AND d.created_at::text IS NOT DISTINCT FROM $7 AND d.updated_at::text IS NOT DISTINCT FROM $8`;
      const changed=mode==='apply'?await client.query(`INSERT INTO public.payout_method_display_private(method_id,bank_name_encrypted,routing_number_last_four_encrypted)
        SELECT d.id,$2,$3 FROM public.payout_methods d WHERE ${where} ON CONFLICT DO NOTHING
        RETURNING method_id::text AS sidecar_id,bank_name_encrypted,routing_number_last_four_encrypted`,params):
        await client.query(`UPDATE public.payout_method_display_private p SET bank_name_encrypted=$2,routing_number_last_four_encrypted=$3
          FROM public.payout_methods d WHERE p.method_id=d.id AND ${where}
          AND convert_to(p.bank_name_encrypted,'UTF8')=convert_to($9::text,'UTF8')
          AND convert_to(p.routing_number_last_four_encrypted,'UTF8')=convert_to($10::text,'UTF8')
          RETURNING p.method_id::text AS sidecar_id,p.bank_name_encrypted,p.routing_number_last_four_encrypted`,
          [...params,row.bank_name_encrypted,row.routing_number_last_four_encrypted]);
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
module.exports={prepareKeys,persistNew,readDisplay,runOwnerMaintenance,...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({encode,authenticate,inspect,verify,repair})}:{})};
