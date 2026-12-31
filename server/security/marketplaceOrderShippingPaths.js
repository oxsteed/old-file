'use strict';
const {performance}=require('node:perf_hooks');
const activation=require('./marketplaceOrderShippingActivation');
const {loadKeyring,deriveBootstrapDek,_internals}=require('../utils/encryptionKeyring');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PREFIX='marketplace-shipping-path:v1:';
const TABLE='marketplace_order_shipping_private';
const PATHS=Object.freeze(['street','unit']);
const MAX_BYTES=65536,MAX_CIPHER_BYTES=8*MAX_BYTES+4096;
const failure=()=>new Error('Marketplace shipping path encryption unavailable');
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
function id(value){
  assert(typeof value==='string'&&/^(0|-?[1-9][0-9]{0,18})$/.test(value));
  const n=BigInt(value);assert(n>=-9223372036854775808n&&n<=9223372036854775807n);
  return value;
}
function context(row,path){
  assert(row&&UUID.test(row.customer_id)&&PATHS.includes(path));
  return {purpose:'address',table:TABLE,column:path+'_encrypted',
    rowId:JSON.stringify(['shipping-path-v1',id(row.id),row.customer_id,['key',path]])};
}
function validString(s){return typeof s==='string'&&!s.includes('\0')&&Buffer.byteLength(s,'utf8')<=MAX_BYTES&&Buffer.from(s,'utf8').toString('utf8')===s;}
function sourcePayload(row,path){
  context(row,path);
  assert(['object','sql-null','null'].includes(row.root)&&!row.unknownKeys&&!row.oversized);
  const raw=row[path+'_json'];
  if(raw===null)return [row.root,'absent'];
  assert(row.root==='object'&&validString(raw));
  const value=JSON.parse(raw);assert(value===null||validString(value));
  return [row.root,value===null?'json-null':'string',value];
}
function read(row,path,cipher,keys){
  assert(typeof cipher==='string'&&Buffer.byteLength(cipher,'utf8')<=MAX_CIPHER_BYTES);
  const p=cipher.split('.');
  assert(p.length===5&&p[0]==='v2'&&/^[a-z][a-z0-9-]{1,63}$/.test(p[1])&&canonicalSegment(p[2],12)&&canonicalSegment(p[3])&&canonicalSegment(p[4],16));
  const key=keys.ring.keys.get(p[1]);assert(key&&key.purpose==='address');
  const plain=_internals.decryptWithKeyring(keys.ring,cipher,context(row,path),keys.env);
  assert(plain.startsWith(PREFIX));
  const payload=JSON.parse(plain.slice(PREFIX.length));
  assert(PREFIX+JSON.stringify(payload)===plain&&Array.isArray(payload)&&['object','sql-null','null'].includes(payload[0]));
  if(payload[1]==='absent')assert(payload.length===2);
  else assert(payload[0]==='object'&&payload.length===3&&(payload[1]==='json-null'&&payload[2]===null||payload[1]==='string'&&validString(payload[2])));
  return {payload,current:p[1]===keys.activeKeyId};
}
function encode(row,path,keys){
  const expected=sourcePayload(row,path);
  const cipher=_internals.encryptWithKeyring(keys.ring,PREFIX+JSON.stringify(expected),context(row,path));
  assert(JSON.stringify(read(row,path,cipher,keys).payload)===JSON.stringify(expected));return cipher;
}
// SQL projects exact JSONB text for CAS without JS parsing any non-target
// values. Only known current root keys are accepted; historical shapes need
// explicit review before being declared complete. SQL NULL, JSON null,
// missing path and a path containing JSON null are distinct payloads.
const PROJECTION=`o.id::text AS id,o.customer_id::text AS customer_id,
  CASE WHEN o.shipping_address IS NULL THEN 'sql-null' ELSE jsonb_typeof(o.shipping_address) END AS root,
  CASE WHEN octet_length(o.shipping_address::text)<=${MAX_BYTES} THEN o.shipping_address::text END AS raw,
  COALESCE(octet_length(o.shipping_address::text)>${MAX_BYTES},FALSE) AS oversized,
  CASE WHEN jsonb_typeof(o.shipping_address)='object'
    THEN ((o.shipping_address - ARRAY['street','unit','city','state','zip','country']::text[])<>'{}'::jsonb
      OR EXISTS(SELECT 1 FROM jsonb_each(o.shipping_address) AS j(k,v) WHERE jsonb_typeof(j.v) NOT IN ('string','null')))
    ELSE FALSE END AS "unknownKeys",
  CASE WHEN octet_length((o.shipping_address->'street')::text)<=${MAX_BYTES} AND jsonb_typeof(o.shipping_address)='object'
    THEN (o.shipping_address->'street')::text END AS street_json,
  CASE WHEN octet_length((o.shipping_address->'unit')::text)<=${MAX_BYTES} AND jsonb_typeof(o.shipping_address)='object'
    THEN (o.shipping_address->'unit')::text END AS unit_json,
  p.order_id::text AS shadow_id,
  CASE WHEN octet_length(p.street_encrypted)<=${MAX_CIPHER_BYTES} THEN p.street_encrypted END AS street_encrypted,
  CASE WHEN octet_length(p.unit_encrypted)<=${MAX_CIPHER_BYTES} THEN p.unit_encrypted END AS unit_encrypted,
  COALESCE(octet_length(p.street_encrypted)>${MAX_CIPHER_BYTES} OR octet_length(p.unit_encrypted)>${MAX_CIPHER_BYTES},FALSE) AS "cipherOversized"`;
const FROM='FROM public.marketplace_orders o LEFT JOIN public.marketplace_order_shipping_private p ON p.order_id=o.id';
function inspect(row,keys){
  if(!row||typeof row.customer_id!=='string'||!UUID.test(row.customer_id))return 'ownerless';
  if(row.oversized||row.cipherOversized)return 'oversized';
  if(row.unknownKeys)return 'unknownKeys';
  try{
    const expected=PATHS.map(path=>sourcePayload(row,path));
    if(row.shadow_id===null)return 'missing';
    if(row.shadow_id!==row.id)return 'invalid';
    const decoded=PATHS.map(path=>read(row,path,row[path+'_encrypted'],keys));
    if(decoded.some((d,i)=>JSON.stringify(d.payload)!==JSON.stringify(expected[i])))return 'mismatch';
    return decoded.every(d=>d.current)?'authenticatedCurrent':'authenticatedRetired';
  }catch{return 'invalid';}
}
async function insertAfterOrder(client,orderId,customerId,keys){
  if(!keys)return;
  try{
    assert(activation.dualWrite&&typeof customerId==='string'&&UUID.test(customerId));
    assert(typeof orderId==='string'||typeof orderId==='bigint'||Number.isSafeInteger(orderId));
    const result=await client.query(`SELECT ${PROJECTION} ${FROM} WHERE o.id=$1::bigint AND o.customer_id=$2::uuid`,[id(String(orderId)),customerId]);
    assert(result.rows.length===1&&result.rows[0].customer_id===customerId&&inspect(result.rows[0],keys)==='missing');
    const row=result.rows[0],street=encode(row,'street',keys),unit=encode(row,'unit',keys);
    const saved=await client.query(`INSERT INTO public.${TABLE}(order_id,street_encrypted,unit_encrypted)
      VALUES($1,$2,$3) RETURNING street_encrypted,unit_encrypted`,[row.id,street,unit]);
    assert(saved.rows.length===1&&saved.rows[0].street_encrypted===street&&saved.rows[0].unit_encrypted===unit);
  }catch{throw failure();}
}
function prepareWriter(){return activation.dualWrite?prepareKeys():null;}
const counts=()=>({missing:0,invalid:0,ownerless:0,oversized:0,unknownKeys:0,mismatch:0,authenticatedCurrent:0,authenticatedRetired:0});
function safeBound(n,cap){assert(Number.isSafeInteger(n)&&n>=1&&n<=cap);return n;}
async function validateSchema(client){
  const pk=await client.query(`SELECT a.attname AS name,a.atttypid::regtype::text AS type
    FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
    WHERE i.indrelid='public.marketplace_orders'::regclass AND i.indisprimary`);
  assert(pk.rows.length===1&&pk.rows[0].name==='id'&&pk.rows[0].type==='bigint');
  const side=await client.query(`SELECT a.attname AS name,a.atttypid::regtype::text AS type,
    EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid=i.indrelid AND c.contype='f' AND c.convalidated
      AND c.confrelid='public.marketplace_orders'::regclass AND c.confdeltype='c'
      AND c.conkey=ARRAY[a.attnum]::smallint[]
      AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.confrelid AND attname='id')]::smallint[]) AS fk
    FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
    WHERE i.indrelid='public.marketplace_order_shipping_private'::regclass AND i.indisprimary`);
  assert(side.rows.length===1&&side.rows[0].name==='order_id'&&side.rows[0].type==='bigint'&&side.rows[0].fk===true);
  const cols=await client.query(`SELECT attname AS name,atttypid::regtype::text AS type,attnotnull AS required
    FROM pg_attribute WHERE NOT attisdropped AND ((attrelid='public.marketplace_orders'::regclass AND attname IN ('customer_id','shipping_address'))
      OR (attrelid='public.marketplace_order_shipping_private'::regclass AND attname IN ('street_encrypted','unit_encrypted')))`);
  const c=Object.fromEntries(cols.rows.map(r=>[r.name,r]));
  assert(cols.rows.length===4&&c.customer_id.type==='uuid'&&c.customer_id.required&&c.shipping_address.type==='jsonb'&&
    PATHS.every(path=>c[path+'_encrypted'].type==='text'&&c[path+'_encrypted'].required));
  const rel=await client.query(`SELECT relkind,EXISTS(SELECT 1 FROM pg_inherits WHERE inhparent=c.oid) AS children
    FROM pg_class c WHERE c.oid IN ('public.marketplace_orders'::regclass,'public.marketplace_order_shipping_private'::regclass)`);
  assert(rel.rows.length===2&&rel.rows.every(r=>r.relkind==='r'&&!r.children));
  const tr=await client.query(`SELECT t.tgenabled,t.tgtype::int AS type,p.proname,p.prosecdef,
    p.pronamespace::regnamespace::text AS namespace,t.tgattr::text AS columns
    FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid WHERE t.tgrelid='public.marketplace_orders'::regclass
      AND t.tgname='trg_marketplace_order_shipping_private_invalidate'`);
  assert(tr.rows.length===1&&['O','A'].includes(tr.rows[0].tgenabled)&&tr.rows[0].type===17&&tr.rows[0].prosecdef&&
    tr.rows[0].namespace==='public'&&tr.rows[0].columns===''&&tr.rows[0].proname==='invalidate_marketplace_order_shipping_private');
}
async function verify(client,{env=process.env,batchSize=20,maxRows=20000,maxDurationMs=120000}={}){
  const keys=prepareKeys(env);safeBound(batchSize,50);safeBound(maxRows,20000);safeBound(maxDurationMs,120000);
  const report={mode:'street-unit-shadow-only',activeKeyId:keys.activeKeyId,checked:0,complete:false,knownPathProofReady:false,activationReady:false,...counts()};
  let began=false,after=null;const deadline=performance.now()+maxDurationMs;
  try{
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');began=true;
    await client.query("SET LOCAL statement_timeout = '5s'");await client.query('SET LOCAL row_security = off');
    const posture=await client.query("SELECT current_setting('transaction_isolation') AS isolation,current_setting('transaction_read_only') AS read_only,current_setting('row_security') AS row_security");
    assert(posture.rows.length===1&&posture.rows[0].isolation==='repeatable read'&&posture.rows[0].read_only==='on'&&posture.rows[0].row_security==='off');
    await validateSchema(client);
    while(performance.now()<deadline){
      const take=Math.min(batchSize,maxRows-report.checked);
      const {rows}=await client.query(`SELECT ${PROJECTION} ${FROM} WHERE ($1::bigint IS NULL OR o.id>$1::bigint) ORDER BY o.id LIMIT $2`,[after,take+1]);
      for(const row of rows.slice(0,take)){
        if(performance.now()>=deadline)break;
        report[inspect(row,keys)]++;report.checked++;after=id(row.id);
      }
      if(performance.now()>=deadline)break;
      if(rows.length<=take){report.complete=true;break;}
      if(report.checked>=maxRows)break;
    }
    const orphan=await client.query(`SELECT COUNT(*)::int AS n FROM public.${TABLE} p LEFT JOIN public.marketplace_orders o ON p.order_id=o.id WHERE o.id IS NULL`);
    report.orphan=orphan.rows[0].n;
    await client.query('COMMIT');began=false;
  }catch{if(began)try{await client.query('ROLLBACK');}catch{}throw failure();}
  report.knownPathProofReady=report.complete&&report.orphan===0&&report.authenticatedCurrent===report.checked;
  // No whole JSONB proof/read cutover; this flag must remain false.
  return report;
}
async function repairBatch(client,{env=process.env,mode='apply',limit=20}={}){
  assert(['apply','rotate'].includes(mode));safeBound(limit,50);const keys=prepareKeys(env);
  const report={mode,activeKeyId:keys.activeKeyId,checked:0,changed:0,invalid:0,skipped:0};let began=false;
  try{
    await client.query('BEGIN');began=true;await client.query("SET LOCAL statement_timeout = '5s'");await client.query('SET LOCAL row_security = off');
    await validateSchema(client);
    const predicate=mode==='apply'?'p.order_id IS NULL':"p.order_id IS NOT NULL AND (p.street_encrypted NOT LIKE ('v2.'||$2||'.%') OR p.unit_encrypted NOT LIKE ('v2.'||$2||'.%'))";
    const {rows:ids}=await client.query(`SELECT o.id::text AS id ${FROM} WHERE ${predicate} ORDER BY o.id LIMIT $1 FOR UPDATE OF o SKIP LOCKED`,mode==='apply'?[limit]:[limit,keys.activeKeyId]);
    for(const selection of ids){
      report.checked++;
      const {rows}=await client.query(`SELECT ${PROJECTION} ${FROM} WHERE o.id=$1::bigint`,[id(selection.id)]);
      if(rows.length!==1){report.skipped++;continue;}const row=rows[0],state=inspect(row,keys);
      if(state!==(mode==='apply'?'missing':'authenticatedRetired')){if(state==='authenticatedCurrent')report.skipped++;else report.invalid++;continue;}
      const street=encode(row,'street',keys),unit=encode(row,'unit',keys);
      const params=[row.id,street,unit,row.customer_id,row.raw];
      const where='o.id=$1::bigint AND o.customer_id=$4::uuid AND o.shipping_address::text COLLATE "C" IS NOT DISTINCT FROM $5::text COLLATE "C"';
      const changed=mode==='apply'
        ?await client.query(`INSERT INTO public.${TABLE}(order_id,street_encrypted,unit_encrypted) SELECT o.id,$2,$3 FROM public.marketplace_orders o WHERE ${where} ON CONFLICT DO NOTHING RETURNING street_encrypted,unit_encrypted`,params)
        :await client.query(`UPDATE public.${TABLE} p SET street_encrypted=$2,unit_encrypted=$3 FROM public.marketplace_orders o WHERE p.order_id=o.id AND ${where}
          AND p.street_encrypted COLLATE "C" IS NOT DISTINCT FROM $6::text COLLATE "C" AND p.unit_encrypted COLLATE "C" IS NOT DISTINCT FROM $7::text COLLATE "C"
          RETURNING p.street_encrypted,p.unit_encrypted`,[...params,row.street_encrypted,row.unit_encrypted]);
      if(changed.rows.length!==1){report.skipped++;continue;}
      assert(changed.rows[0].street_encrypted===street&&changed.rows[0].unit_encrypted===unit);report.changed++;
    }
    await client.query('COMMIT');began=false;return report;
  }catch{if(began)try{await client.query('ROLLBACK');}catch{}throw failure();}
}
async function runOwnerMaintenance({pool,mode='verify',options}={}){
  assert(activation.ownerMaintenance&&['verify','apply','rotate'].includes(mode));if(mode!=='verify')assert(activation.dualWrite);
  prepareKeys();const client=await (pool||require('../db')).connect();
  try{return mode==='verify'?await verify(client,{...options,env:process.env}):await repairBatch(client,{...options,mode,env:process.env});}
  finally{client.release();}
}
module.exports={prepareWriter,insertAfterOrder,runOwnerMaintenance,
  ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({prepareKeys,sourcePayload,encode,read,inspect,verify,repairBatch,projection:PROJECTION,from:FROM})}:{})};
