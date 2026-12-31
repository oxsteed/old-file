'use strict';

const {performance}=require('node:perf_hooks');
const activation=require('./directSavedAddressActivation');
const {loadKeyring,deriveBootstrapDek,_internals}=require('../utils/encryptionKeyring');
const FIELDS=Object.freeze(['address_line1','address_line2','postal_code']);
const PREFIX='direct-saved-address:v1:';
const MAX_BYTES=65536,MAX_CIPHER_BYTES=6*MAX_BYTES+4096;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const failure=()=>new Error('Direct saved address encryption unavailable');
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
  if(typeof value==='number')assert(Number.isSafeInteger(value));
  const str=String(value);
  assert(/^(0|-?[1-9][0-9]{0,18})$/.test(str));
  const n=BigInt(str);assert(n>=-(1n<<63n)&&n<=(1n<<63n)-1n);
  return str;
}
function ctx(row,field){
  assert(FIELDS.includes(field)&&row&&typeof row.user_id==='string'&&UUID.test(row.user_id));
  return {purpose:'address',table:'direct_location_address_private',column:field+'_encrypted',rowId:JSON.stringify([recordId(row.id),row.user_id])};
}
function valid(field,value){
  if(value===null)return field!=='address_line1';
  return typeof value==='string'&&!value.includes('\0')&&Buffer.byteLength(value,'utf8')<=MAX_BYTES&&
    Buffer.from(value,'utf8').toString('utf8')===value&&(field!=='postal_code'||[...value].length<=20);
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
function hydrate(row,expectedOwner,keys,{compareLegacy=false}={}){
  try{
    assert(row&&typeof expectedOwner==='string'&&row.user_id===expectedOwner.toLowerCase());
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
const OTHER=`l.id::text AS id,l.user_id::text AS user_id,l.label,l.city,l.region,l.country_code,l.notes,l.is_default,l.created_at,l.updated_at`;
const SOURCE=`l.id::text AS id,l.user_id::text AS user_id,l.is_default,l.created_at::text AS created_at,l.updated_at::text AS updated_at,
  CASE WHEN octet_length(l.address_line1)<=${MAX_BYTES} THEN l.address_line1 END AS address_line1,
  CASE WHEN octet_length(l.address_line2)<=${MAX_BYTES} THEN l.address_line2 END AS address_line2,
  l.postal_code,
  COALESCE(octet_length(l.address_line1)>${MAX_BYTES} OR octet_length(l.address_line2)>${MAX_BYTES},FALSE) AS "addressOversized",
  ${FIELDS.map(f=>`CASE WHEN octet_length(p.${f}_encrypted)<=${MAX_CIPHER_BYTES} THEN p.${f}_encrypted END AS ${f}_encrypted`).join(',')},
  COALESCE(${FIELDS.map(f=>`octet_length(p.${f}_encrypted)>${MAX_CIPHER_BYTES}`).join(' OR ')},FALSE) AS "cipherOversized"`;
function missing(row){return FIELDS.every(f=>row[f+'_encrypted']===null);}
async function listStrict(client,owner){
  assert(activation.strictRead&&activation.dualWrite);
  const keys=prepareKeys();
  const {rows}=await client.query(`SELECT ${OTHER},${SHADOW} FROM public.direct_customer_locations l
    LEFT JOIN public.direct_location_address_private p ON p.location_id=l.id
    WHERE l.user_id=$1 ORDER BY l.is_default DESC,l.created_at DESC`,[owner]);
  return rows.map(row=>{
    const proof=hydrate(row,owner,keys);assert(proof.current);return proof.row;
  });
}
async function lockPrior(client,id,owner,keys){
  try{
    assert(activation.dualWrite);
    const {rows}=await client.query(`SELECT ${SOURCE} FROM public.direct_customer_locations l
      LEFT JOIN public.direct_location_address_private p ON p.location_id=l.id
      WHERE l.id=$1::bigint AND l.user_id=$2 FOR UPDATE OF l`,[recordId(id),owner]);
    if(!rows.length)return null;
    assert(rows.length===1&&rows[0].user_id===owner.toLowerCase()&&!rows[0].addressOversized&&!rows[0].cipherOversized);
    const prior=rows[0];
    if(missing(prior))assert(!activation.strictRead);
    else hydrate(prior,owner,keys,{compareLegacy:true});
    return prior;
  }catch{throw failure();}
}
async function persistStage(client,saved,owner,keys){
  try{
    assert(activation.dualWrite&&saved&&typeof owner==='string'&&saved.user_id===owner.toLowerCase());
    const id=recordId(saved.id);
    // Parent row was inserted/updated by the existing transaction and
    // remains locked. If a source change deleted the sidecar via trigger,
    // insert; if unchanged authenticate exact current row before repair.
    const {rows}=await client.query(`SELECT ${FIELDS.map(f=>f+'_encrypted').join(',')}
      FROM public.direct_location_address_private WHERE location_id=$1::bigint FOR UPDATE`,[id]);
    assert(rows.length<=1);
    if(rows.length){
      const current=hydrate({...saved,...rows[0]},owner,keys,{compareLegacy:true});
      if(current.current)return current.row;
    }
    const cipher=encode(saved,keys);
    const params=[id,...FIELDS.map(f=>cipher[f+'_encrypted'])];
    let result;
    if(rows.length){
      result=await client.query(`UPDATE public.direct_location_address_private SET
        address_line1_encrypted=$2,address_line2_encrypted=$3,postal_code_encrypted=$4
        WHERE location_id=$1::bigint AND address_line1_encrypted=$5 AND address_line2_encrypted=$6 AND postal_code_encrypted=$7 RETURNING *`,
        [...params,...FIELDS.map(f=>rows[0][f+'_encrypted'])]);
    }else{
      result=await client.query(`INSERT INTO public.direct_location_address_private(location_id,address_line1_encrypted,address_line2_encrypted,postal_code_encrypted)
        VALUES($1,$2,$3,$4) RETURNING *`,params);
    }
    assert(result.rows.length===1);
    const checked=hydrate({...saved,...result.rows[0]},owner,keys,{compareLegacy:true});
    assert(checked.current);
    delete checked.row.location_id;
    return checked.row;
  }catch{throw failure();}
}
const COUNTS=['missing','invalid','oversized','mismatch','authenticatedCurrent','authenticatedRetired'];
const counters=()=>Object.fromEntries(COUNTS.map(k=>[k,0]));
function inspect(row,keys){
  const out=counters();
  try{recordId(row.id);assert(UUID.test(row.user_id));}catch{out.invalid++;return out;}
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
    WHERE i.indrelid='public.direct_customer_locations'::regclass AND i.indisprimary`);
  assert(pk.rows.length===1&&pk.rows[0].name==='id'&&pk.rows[0].type==='bigint');
  const sidecar=await client.query(`SELECT a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type,
    EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid=i.indrelid AND c.contype='f'
      AND c.confrelid='public.direct_customer_locations'::regclass AND c.convalidated AND c.confdeltype='c'
      AND c.conkey=ARRAY[a.attnum]::smallint[]
      AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.confrelid AND attname='id')]::smallint[]) AS fk
    FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
    WHERE i.indrelid='public.direct_location_address_private'::regclass AND i.indisprimary`);
  assert(sidecar.rows.length===1&&sidecar.rows[0].name==='location_id'&&sidecar.rows[0].type==='bigint'&&sidecar.rows[0].fk===true);
  const relation=await client.query(`SELECT relkind,EXISTS(SELECT 1 FROM pg_inherits WHERE inhparent=c.oid) AS children FROM pg_class c
    WHERE c.oid IN ('public.direct_customer_locations'::regclass,'public.direct_location_address_private'::regclass)`);
  assert(relation.rows.length===2&&relation.rows.every(row=>row.relkind==='r'&&row.children===false));
  // A census is not scope proof if a compatible-looking but drifted table
  // permits NULL owners/ciphertext, changes typmods or loses invalidation.
  const columns=await client.query(`SELECT c.relname AS relation,a.attname AS name,
    format_type(a.atttypid,a.atttypmod) AS type,a.attnotnull AS required
    FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid
    WHERE c.oid IN ('public.direct_customer_locations'::regclass,'public.direct_location_address_private'::regclass)
      AND a.attnum>0 AND NOT a.attisdropped`);
  const expected={
    direct_customer_locations:{id:['bigint',true],user_id:['uuid',true],address_line1:['text',true],
      address_line2:['text',false],postal_code:['character varying(20)',false],is_default:['boolean',true],
      created_at:['timestamp with time zone',true],updated_at:['timestamp with time zone',true]},
    direct_location_address_private:{location_id:['bigint',true],address_line1_encrypted:['text',true],
      address_line2_encrypted:['text',true],postal_code_encrypted:['text',true]}
  };
  for(const [table,fields] of Object.entries(expected))for(const [name,[type,required]] of Object.entries(fields)){
    const row=columns.rows.find(c=>c.relation===table&&c.name===name);
    assert(row&&row.type===type&&row.required===required);
  }
  const trigger=await client.query(`SELECT t.tgenabled AS mode,p.proname,n.nspname,
    t.tgtype::int AS kind,ARRAY(SELECT a.attname FROM unnest(t.tgattr::smallint[]) AS k(num)
      JOIN pg_attribute a ON a.attrelid=t.tgrelid AND a.attnum=k.num ORDER BY a.attname)::text[] AS fields
    FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE t.tgrelid='public.direct_customer_locations'::regclass AND NOT t.tgisinternal
      AND t.tgname='trg_direct_location_address_private_invalidate'`);
  assert(trigger.rows.length===1&&['O','A'].includes(trigger.rows[0].mode)&&
    trigger.rows[0].proname==='invalidate_direct_location_address_private'&&trigger.rows[0].nspname==='public'&&
    trigger.rows[0].kind===17&&JSON.stringify(trigger.rows[0].fields)===JSON.stringify(['address_line1','address_line2','postal_code','user_id']));
}
function bound(value,cap){assert(Number.isSafeInteger(value)&&value>=1&&value<=cap);}
async function verify(client,{env=process.env,batchSize=10,maxRows=50000,maxDurationMs=120000}={}){
  const keys=prepareKeys(env);bound(batchSize,50);bound(maxRows,50000);bound(maxDurationMs,120000);
  const report={evidenceMode:'direct-saved-address-sidecar-only',activeKeyId:keys.activeKeyId,checked:0,complete:false,ready:false,...counters()};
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
      const {rows}=await client.query(`SELECT ${SOURCE} FROM public.direct_customer_locations l LEFT JOIN public.direct_location_address_private p ON p.location_id=l.id
        WHERE ($1::bigint IS NULL OR l.id>$1::bigint) ORDER BY l.id LIMIT $2`,[after,take+1]);
      for(const row of rows.slice(0,take)){
        if(performance.now()>=deadline)break;
        const c=inspect(row,keys);for(const k of COUNTS)report[k]+=c[k];
        report.checked++;after=recordId(row.id);
      }
      if(performance.now()>=deadline)break;
      if(rows.length<=take){report.complete=true;break;}
      if(report.checked>=maxRows)break;
    }
    const orphan=await client.query('SELECT COUNT(*)::int AS n FROM public.direct_location_address_private p LEFT JOIN public.direct_customer_locations l ON l.id=p.location_id WHERE l.id IS NULL');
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
    const predicate=mode==='apply'?'p.location_id IS NULL':`p.location_id IS NOT NULL AND (${FIELDS.map(f=>`p.${f}_encrypted NOT LIKE ('v2.' || $2 || '.%')`).join(' OR ')})`;
    const {rows:ids}=await client.query(`SELECT l.id::text AS id FROM public.direct_customer_locations l LEFT JOIN public.direct_location_address_private p ON p.location_id=l.id
      WHERE ${predicate} ORDER BY l.id LIMIT $1 FOR UPDATE OF l SKIP LOCKED`,mode==='apply'?[limit]:[limit,keys.activeKeyId]);
    for(const {id}of ids){
      result.checked++;
      const {rows}=await client.query(`SELECT ${SOURCE} FROM public.direct_customer_locations l LEFT JOIN public.direct_location_address_private p ON p.location_id=l.id
        WHERE l.id=$1::bigint`,[id]);
      if(rows.length!==1){result.skipped++;continue;}
      const row=rows[0],classification=inspect(row,keys);
      if((mode==='apply'&&!classification.missing)||(mode==='rotate'&&!classification.authenticatedRetired)){
        if(classification.authenticatedCurrent)result.skipped++;else result.invalid++;
        continue;
      }
      const cipher=encode(row,keys);
      const params=[recordId(row.id),...FIELDS.map(f=>cipher[f+'_encrypted']),row.user_id,...FIELDS.map(f=>row[f]),row.is_default,row.created_at,row.updated_at];
      const where=`l.id=$1::bigint AND l.user_id IS NOT DISTINCT FROM $5::uuid
        AND l.address_line1 IS NOT DISTINCT FROM $6 AND l.address_line2 IS NOT DISTINCT FROM $7 AND l.postal_code IS NOT DISTINCT FROM $8
        AND l.is_default IS NOT DISTINCT FROM $9::boolean AND l.created_at IS NOT DISTINCT FROM $10::timestamptz AND l.updated_at IS NOT DISTINCT FROM $11::timestamptz`;
      const change=mode==='apply'
        ?await client.query(`INSERT INTO public.direct_location_address_private(location_id,address_line1_encrypted,address_line2_encrypted,postal_code_encrypted)
          SELECT l.id,$2,$3,$4 FROM public.direct_customer_locations l WHERE ${where} ON CONFLICT DO NOTHING RETURNING *`,params)
        :await client.query(`UPDATE public.direct_location_address_private p SET address_line1_encrypted=$2,address_line2_encrypted=$3,postal_code_encrypted=$4
          FROM public.direct_customer_locations l WHERE p.location_id=l.id AND ${where}
          AND p.address_line1_encrypted=$12 AND p.address_line2_encrypted=$13 AND p.postal_code_encrypted=$14 RETURNING p.*`,
          [...params,...FIELDS.map(f=>row[f+'_encrypted'])]);
      if(change.rows.length!==1){result.skipped++;continue;}
      assert(hydrate({...row,...change.rows[0]},row.user_id,keys,{compareLegacy:true}).current);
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
module.exports={prepareKeys,listStrict,lockPrior,persistStage,runOwnerMaintenance,
  ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({verify,repairBatch,encode,hydrate,inspect})}:{})};
