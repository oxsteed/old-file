'use strict';

const activation=require('./purchaseOrderAddressActivation');
const {loadKeyring,deriveBootstrapDek,_internals}=require('../utils/encryptionKeyring');
const PREFIX='purchase-order-destination:v1:';
const MAX_BYTES=65536,MAX_CIPHER_BYTES=6*MAX_BYTES+4096;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const failure=()=>new Error('Purchase order destination encryption unavailable');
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
const FK_FIELDS=Object.freeze({buyer_user_id:'users',buyer_business_id:'businesses',pooled_order_id:'pooled_orders',sourcing_request_id:'sourcing_requests',supplier_id:'supplier_profiles',lane_id:'logistics_lanes',supplier_product_id:'supplier_products',supplier_quote_id:'supplier_quotes'});
const SCOPE_FIELDS=Object.keys(FK_FIELDS);
function serial(value){
 const str=String(value);assert((typeof value==='string'||Number.isInteger(value))&&/^(0|-?[1-9][0-9]{0,9})$/.test(str));
 const n=BigInt(str);assert(n>=-2147483648n&&n<=2147483647n);return str;
}
function uuid(value){assert(typeof value==='string'&&UUID.test(value));return value;}
function idValue(field,v){return v===null?null:field==='buyer_user_id'?uuid(v):serial(v);}
function scope(row){return [serial(row.id),...SCOPE_FIELDS.map(f=>idValue(f,row[f]))];}
function ctx(row){
 assert(row.buyer_user_id!==null&&row.buyer_business_id===null&&row.pooled_order_id===null&&row.sourcing_request_id===null&&row.supplier_id!==null&&row.lane_id!==null);
 return {purpose:'address',table:'purchase_order_destination_private',column:'destination_address_encrypted',rowId:JSON.stringify(scope(row))};
}
function valid(v){return v===null||typeof v==='string'&&!v.includes('\0')&&Buffer.byteLength(v,'utf8')<=MAX_BYTES&&Buffer.from(v,'utf8').toString('utf8')===v;}
function decode(row,cipher,keys){
 assert(typeof cipher==='string'&&Buffer.byteLength(cipher,'utf8')<=MAX_CIPHER_BYTES);
 const p=cipher.split('.');assert(p.length===5&&p[0]==='v2'&&/^[a-z][a-z0-9-]{1,63}$/.test(p[1])&&canonical(p[2],12)&&canonical(p[3])&&canonical(p[4],16));
 assert(keys.ring.keys.get(p[1])?.purpose==='address');
 const plain=_internals.decryptWithKeyring(keys.ring,cipher,ctx(row),keys.env);assert(plain.startsWith(PREFIX));
 const value=JSON.parse(plain.slice(PREFIX.length));assert(valid(value)&&PREFIX+JSON.stringify(value)===plain);
 return {value,current:p[1]===keys.activeKeyId};
}
function encode(row,keys){assert(valid(row.source_address));const cipher=_internals.encryptWithKeyring(keys.ring,PREFIX+JSON.stringify(row.source_address),ctx(row));assert(decode(row,cipher,keys).value===row.source_address);return cipher;}
const SCOPE_SQL=`CASE
 WHEN l.pooled_order_id IS NOT NULL THEN 'pooledLinked'
 WHEN l.sourcing_request_id IS NOT NULL THEN 'sourcingLinked'
 WHEN l.buyer_business_id IS NOT NULL THEN 'businessLinked'
 WHEN l.buyer_user_id IS NULL OR l.buyer_user_id IN ('00000000-0000-4000-8000-000000000001'::uuid,'00000000-0000-0000-0000-000000000001'::uuid) THEN 'ownerless'
 WHEN NOT EXISTS(SELECT 1 FROM public.users u WHERE u.id=l.buyer_user_id AND u.is_active IS TRUE AND u.deleted_at IS NULL AND u.pseudonymized_at IS NULL AND u.deletion_scheduled_at IS NULL) THEN 'retainedOrInactive'
 WHEN NOT EXISTS(SELECT 1 FROM public.supplier_profiles sp WHERE sp.id=l.supplier_id) OR NOT EXISTS(SELECT 1 FROM public.logistics_lanes ll WHERE ll.id=l.lane_id) THEN 'supplierLaneUnproven'
 WHEN l.supplier_product_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.supplier_products pr WHERE pr.id=l.supplier_product_id AND pr.supplier_id=l.supplier_id) THEN 'productScopeUnproven'
 WHEN l.supplier_quote_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.supplier_quotes q WHERE q.id=l.supplier_quote_id AND q.supplier_id=l.supplier_id
   AND q.lane_id=l.lane_id AND q.supplier_product_id IS NOT DISTINCT FROM l.supplier_product_id AND q.sourcing_request_id IS NULL) THEN 'quoteScopeUnproven'
 ELSE 'direct' END`;
const SOURCE_FIELDS=['id',...SCOPE_FIELDS,'destination_country','scope','source_present','source_address','source_oversized'];
const SELECT_COLUMNS=`l.id::text AS id,${SCOPE_FIELDS.map(f=>'l.'+f+'::text AS '+f).join(',')},l.destination_country::text AS destination_country,
 (${SCOPE_SQL}) AS scope,(l.destination_address IS NOT NULL) AS source_present,
 CASE WHEN (${SCOPE_SQL})='direct' AND octet_length(l.destination_address)<=${MAX_BYTES} THEN l.destination_address END AS source_address,
 COALESCE(octet_length(l.destination_address)>${MAX_BYTES},FALSE) AS source_oversized,
 p.purchase_order_id::text AS sidecar_id,
 CASE WHEN (${SCOPE_SQL})='direct' AND octet_length(p.destination_address_encrypted)<=${MAX_CIPHER_BYTES} THEN p.destination_address_encrypted END AS cipher,
 COALESCE(octet_length(p.destination_address_encrypted)>${MAX_CIPHER_BYTES},FALSE) AS cipher_oversized`;
const JOIN='FROM public.purchase_orders l LEFT JOIN public.purchase_order_destination_private p ON p.purchase_order_id=l.id';
const blockedScopes=new Set(['pooledLinked','sourcingLinked','businessLinked','ownerless','retainedOrInactive','supplierLaneUnproven','productScopeUnproven','quoteScopeUnproven']);
function inspect(row,keys){
 try{
  serial(row.id);assert(SOURCE_FIELDS.every(k=>Object.hasOwn(row,k))&&typeof row.source_present==='boolean'&&typeof row.source_oversized==='boolean'&&typeof row.cipher_oversized==='boolean');
  if(row.scope!=='direct'){assert(blockedScopes.has(row.scope));return row.scope+(row.sidecar_id!==null?'Sidecar':row.source_present?'Source':'Absent');}
  ctx(row);
  if(row.source_oversized||row.cipher_oversized)return 'oversized';
  assert(valid(row.source_address)&&row.source_present===(row.source_address!==null));
  if(row.sidecar_id===null)return row.cipher===null?'missing':'invalid';
  assert(row.sidecar_id===row.id);
  const proof=decode(row,row.cipher,keys);if(proof.value!==row.source_address)return 'mismatch';
  return proof.current?'authenticatedCurrent':'authenticatedRetired';
 }catch{return 'invalid';}
}
async function locked(client,id){
 const lock=await client.query('SELECT id FROM public.purchase_orders WHERE id=$1::int FOR UPDATE',[serial(id)]);assert(lock.rows.length===1);
 const {rows}=await client.query(`SELECT ${SELECT_COLUMNS} ${JOIN} WHERE l.id=$1::int`,[serial(id)]);assert(rows.length===1&&rows[0].id===serial(id));return rows[0];
}
async function persist(client,row,keys){
 const status=inspect(row,keys);if(status==='authenticatedCurrent')return;assert(status==='missing');
 const cipher=encode(row,keys),r=await client.query('INSERT INTO public.purchase_order_destination_private(purchase_order_id,destination_address_encrypted) VALUES($1,$2) ON CONFLICT(purchase_order_id) DO NOTHING RETURNING *',[row.id,cipher]);
 assert(r.rows.length===1&&inspect({...row,sidecar_id:serial(r.rows[0].purchase_order_id),cipher:r.rows[0].destination_address_encrypted},keys)==='authenticatedCurrent');
}
async function afterPurchaseOrderAddressWrite(client,saved){
 if(!activation.dualWrite)return;
 assert(saved&&Object.hasOwn(saved,'destination_address'));const keys=prepareKeys();
 await client.query('SAVEPOINT purchase_order_address_source');
 const row=await locked(client,saved.id),expected=scope(saved);
 assert(scope(row).every((value,index)=>value===expected[index]));
 // Staff procurement may create on behalf of linked, business or other
 // legacy scopes. Preserve their existing source action; no guessed
 // buyer or cross-entity relationship.
 if(row.scope!=='direct'){assert(row.sidecar_id===null&&blockedScopes.has(row.scope));await client.query('RELEASE SAVEPOINT purchase_order_address_source');return;}
 assert(!row.source_oversized&&row.source_address===saved.destination_address);
 await persist(client,row,keys);await client.query('RELEASE SAVEPOINT purchase_order_address_source');
}
const GUARDS=`SELECT current_setting('session_replication_role')='origin' AS trigger_mode,
 EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.purchase_orders'::regclass AND tgname='trg_purchase_order_destination_invalidate' AND tgfoid='public.invalidate_purchase_order_destination_private()'::regprocedure
  AND NOT tgisinternal AND tgenabled IN ('O','A') AND tgtype=17 AND tgattr=''::int2vector) AS invalidate,
 EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.purchase_order_destination_private'::regclass AND tgname='trg_purchase_order_destination_guard' AND tgfoid='public.guard_purchase_order_destination_private()'::regprocedure
  AND NOT tgisinternal AND tgenabled IN ('O','A') AND tgtype=23 AND tgattr=''::int2vector) AS guard,
 EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.purchase_order_destination_private'::regclass AND confrelid='public.purchase_orders'::regclass AND contype='f' AND convalidated AND confdeltype='c'
  AND conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid='public.purchase_order_destination_private'::regclass AND attname='purchase_order_id')]::smallint[]
  AND confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid='public.purchase_orders'::regclass AND attname='id')]::smallint[]) AS side_fk,
 ${Object.entries(FK_FIELDS).map(([field,parent])=>`EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.purchase_orders'::regclass AND confrelid='public.${parent}'::regclass AND contype='f' AND convalidated AND confdeltype='a'
  AND conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid='public.purchase_orders'::regclass AND attname='${field}')]::smallint[]
  AND confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid='public.${parent}'::regclass AND attname='id')]::smallint[]) AS fk_${field}`).join(',')},
 EXISTS(SELECT 1 FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey) WHERE i.indrelid='public.purchase_orders'::regclass
  AND i.indisprimary AND i.indisunique AND i.indisvalid AND i.indisready AND i.indnatts=1 AND a.attname='id' AND a.atttypid='integer'::regtype) AS source_pk,
 EXISTS(SELECT 1 FROM pg_index i WHERE i.indrelid='public.purchase_order_destination_private'::regclass AND i.indisprimary AND i.indisunique AND i.indisvalid AND i.indisready AND i.indnatts=1 AND pg_get_indexdef(i.indexrelid,1,true)='purchase_order_id') AS side_pk`;
async function guards(client){const {rows}=await client.query(GUARDS);assert(rows.length===1&&Object.values(rows[0]).every(Boolean));}
function bound(v,max){assert(Number.isSafeInteger(v)&&v>=1&&v<=max);}
async function prove(pool,{env,batchSize=250,maxBatches=100}){
 const keys=prepareKeys(env);bound(batchSize,1000);bound(maxBatches,200);
 let client,open=false;
 try{
  client=await pool.connect();await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');open=true;
  await client.query('SET LOCAL row_security = off');await guards(client);
  const {rows:[totals]}=await client.query('SELECT (SELECT COUNT(*) FROM public.purchase_orders)::text AS all_rows,(SELECT COUNT(*) FROM public.purchase_order_destination_private)::text AS sidecar_rows');
  assert(/^\d+$/.test(totals.all_rows)&&/^\d+$/.test(totals.sidecar_rows));
  const all=BigInt(totals.all_rows),sidecars=BigInt(totals.sidecar_rows),counts=Object.create(null);
  let cursor=null,scanned=0n,sideSeen=0n,directSeen=0n;
  for(let batch=0;batch<maxBatches;batch++){
   const {rows}=await client.query(`SELECT ${SELECT_COLUMNS} ${JOIN} WHERE ($1::int IS NULL OR l.id>$1::int) ORDER BY l.id LIMIT $2`,[cursor,batchSize]);
   assert(rows.length<=batchSize);
   for(const row of rows){assert(cursor===null||BigInt(serial(row.id))>BigInt(cursor));cursor=row.id;scanned++;if(row.sidecar_id!==null)sideSeen++;if(row.scope==='direct')directSeen++;
    const status=inspect(row,keys);counts[status]=(counts[status]||0n)+1n;}
   assert(scanned<=all&&sideSeen<=sidecars);
   if(rows.length<batchSize||scanned===all)break;
  }
  const complete=scanned===all&&sideSeen===sidecars;
  await client.query('COMMIT');open=false;
  return {ready:false,writerCoverageComplete:false,strictReadsEnabled:false,complete,activeKeyId:keys.activeKeyId,
   exactDirectCoverage:complete&&directSeen>0n&&(counts.authenticatedCurrent||0n)===directSeen,allAddressCoverage:false,
   all:all.toString(),checked:scanned.toString(),directEligible:directSeen.toString(),counts:Object.fromEntries(Object.entries(counts).map(([k,v])=>[k,v.toString()]))};
 }catch{if(open)await client.query('ROLLBACK').catch(()=>{});throw failure();}
 finally{if(client)client.release();}
}
async function verifyPurchaseOrderAddress(pool,options={}){assert(activation.ownerProof===true);return prove(pool,options);}
function applyPurchaseOrderAddress(){throw failure();}
async function insertMissing(pool,snapshot,env){
 const keys=prepareKeys(env);if(inspect(snapshot,keys)!=='missing')return {inserted:0,blocked:1,concurrent:0};
 let client,open=false;
 try{
  client=await pool.connect();await client.query('BEGIN');open=true;await guards(client);
  const row=await locked(client,snapshot.id);
  if(!SOURCE_FIELDS.every(f=>row[f]===snapshot[f])||inspect(row,keys)==='authenticatedCurrent'){await client.query('COMMIT');open=false;return {inserted:0,blocked:0,concurrent:1};}
  await persist(client,row,keys);await client.query('COMMIT');open=false;return {inserted:1,blocked:0,concurrent:0};
 }catch{if(open)await client.query('ROLLBACK').catch(()=>{});return {inserted:0,blocked:1,concurrent:0};}
 finally{if(client)client.release();}
}
module.exports=Object.freeze({afterPurchaseOrderAddressWrite,verifyPurchaseOrderAddress,applyPurchaseOrderAddress,
 ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({selectColumns:SELECT_COLUMNS,
  prove(pool,opts){assert(opts?.env&&opts.env!==process.env);return prove(pool,opts);},
  insertMissing(pool,snapshot,env){assert(env&&env!==process.env);return insertMissing(pool,snapshot,env);}
 })}:{})});
