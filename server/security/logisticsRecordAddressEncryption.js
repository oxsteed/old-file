'use strict';

const pooledGate=require('./pooledDestinationAddressActivation');
const deliveryGate=require('./deliveryOrderAddressActivation');
const {loadKeyring,deriveBootstrapDek,_internals}=require('../utils/encryptionKeyring');
const PREFIX='logistics-record-address:v1:';
const MAX_BYTES=65536,MAX_CIPHER_BYTES=6*MAX_BYTES+4096;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const failure=()=>new Error('Logistics address encryption unavailable');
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
const descriptors=Object.freeze({
 pooled:Object.freeze({table:'pooled_order_participants',side:'pooled_participant_destination_private',pk:'participant_id',address:'destination_address',
  scope:Object.freeze(['pooled_order_id','user_id','business_id']),refs:Object.freeze({pooled_order_id:'pooled_orders',user_id:'users',business_id:'businesses'}),extra:Object.freeze(['destination_country','delivery_preference']),user:'user_id',business:'business_id',gate:pooledGate,
  trigger:'trg_pooled_participant_destination_invalidate',fn:'invalidate_pooled_participant_destination_private',guard:'trg_pooled_participant_destination_guard',guardFn:'guard_pooled_participant_destination_private'}),
 delivery:Object.freeze({table:'delivery_orders',side:'delivery_order_address_private',pk:'delivery_order_id',address:'delivery_address',
  scope:Object.freeze(['recipient_user_id','recipient_business_id','allocation_id','shipment_id']),refs:Object.freeze({recipient_user_id:'users',recipient_business_id:'businesses',allocation_id:'inventory_allocations',shipment_id:'shipment_records'}),extra:Object.freeze(['delivery_country','delivery_city','method']),user:'recipient_user_id',business:'recipient_business_id',gate:deliveryGate,
  trigger:'trg_delivery_order_address_invalidate',fn:'invalidate_delivery_order_address_private',guard:'trg_delivery_order_address_guard',guardFn:'guard_delivery_order_address_private'}),
});
function spec(name){assert(Object.hasOwn(descriptors,name));return descriptors[name];}
function serial(id){const str=String(id);assert((typeof id==='string'||Number.isInteger(id))&&/^(0|-?[1-9][0-9]{0,9})$/.test(str));const n=BigInt(str);assert(n>=-2147483648n&&n<=2147483647n);return str;}
function uuid(id){assert(typeof id==='string'&&UUID.test(id));return id;}
function scopeValue(d,key,value){return value===null?null:key===d.user?uuid(value):serial(value);}
function scope(d,row){if(d===descriptors.pooled)assert(row.pooled_order_id!==null&&row.user_id!==null);return [serial(row.id),...d.scope.map(k=>scopeValue(d,k,row[k]))];}
function ctx(d,row){return {purpose:'address',table:d.side,column:d.address+'_encrypted',rowId:JSON.stringify(scope(d,row))};}
function valid(value){return value===null||typeof value==='string'&&!value.includes('\0')&&Buffer.byteLength(value,'utf8')<=MAX_BYTES&&Buffer.from(value,'utf8').toString('utf8')===value;}
function decode(d,row,cipher,keys){
 assert(typeof cipher==='string'&&Buffer.byteLength(cipher,'utf8')<=MAX_CIPHER_BYTES);
 const p=cipher.split('.');assert(p.length===5&&p[0]==='v2'&&/^[a-z][a-z0-9-]{1,63}$/.test(p[1])&&canonical(p[2],12)&&canonical(p[3])&&canonical(p[4],16));
 const key=keys.ring.keys.get(p[1]);assert(key&&key.purpose==='address');
 const plain=_internals.decryptWithKeyring(keys.ring,cipher,ctx(d,row),keys.env);assert(plain.startsWith(PREFIX));
 const value=JSON.parse(plain.slice(PREFIX.length));assert(valid(value)&&PREFIX+JSON.stringify(value)===plain);
 return {value,current:p[1]===keys.activeKeyId};
}
function encode(d,row,keys){assert(valid(row.source_address));const value=_internals.encryptWithKeyring(keys.ring,PREFIX+JSON.stringify(row.source_address),ctx(d,row));assert(decode(d,row,value,keys).value===row.source_address);return value;}
function projection(d){
 const eligible=`EXISTS(SELECT 1 FROM public.users u WHERE u.id=l.${d.user} AND u.is_active IS TRUE AND u.deleted_at IS NULL AND u.pseudonymized_at IS NULL AND u.deletion_scheduled_at IS NULL)
  AND (l.${d.business} IS NULL OR EXISTS(SELECT 1 FROM public.businesses b WHERE b.id=l.${d.business}))`;
 return `l.id::text AS id,${d.scope.map(k=>'l.'+k+'::text AS '+k).join(',')},
   ${d.extra.map(k=>'l.'+k+'::text AS '+k).join(',')},
  (${eligible}) AS scope_ready,(l.${d.address} IS NOT NULL) AS source_present,
  CASE WHEN (${eligible}) AND octet_length(l.${d.address})<=${MAX_BYTES} THEN l.${d.address} END AS source_address,
  COALESCE(octet_length(l.${d.address})>${MAX_BYTES},FALSE) AS source_oversized,
  p.${d.pk}::text AS sidecar_id,
  CASE WHEN (${eligible}) AND octet_length(p.${d.address}_encrypted)<=${MAX_CIPHER_BYTES} THEN p.${d.address}_encrypted END AS cipher,
  COALESCE(octet_length(p.${d.address}_encrypted)>${MAX_CIPHER_BYTES},FALSE) AS cipher_oversized`;
}
function inspect(d,row,keys){
 try{
  scope(d,row);assert(typeof row.scope_ready==='boolean'&&typeof row.source_present==='boolean'&&typeof row.source_oversized==='boolean'&&typeof row.cipher_oversized==='boolean');
  if(!row.scope_ready)return row.sidecar_id!==null?'blockedScopeSidecar':(row.source_present?'blockedScopeSource':'blockedScopeAbsent');
  if(row.source_oversized||row.cipher_oversized)return 'oversized';
  assert(valid(row.source_address)&&row.source_present===(row.source_address!==null));
  if(row.sidecar_id===null)return row.cipher===null?'missing':'invalid';
  assert(row.sidecar_id===row.id);
  const proof=decode(d,row,row.cipher,keys);if(proof.value!==row.source_address)return 'mismatch';
  return proof.current?'authenticatedCurrent':'authenticatedRetired';
 }catch{return 'invalid';}
}
function guardSQL(d){
 return `SELECT current_setting('session_replication_role')='origin' AS trigger_mode,
 EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.${d.table}'::regclass AND tgname='${d.trigger}'
  AND tgfoid='public.${d.fn}()'::regprocedure AND NOT tgisinternal AND tgenabled IN ('O','A') AND tgtype=17 AND tgattr=''::int2vector) AS invalidate,
 EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.${d.side}'::regclass AND tgname='${d.guard}'
  AND tgfoid='public.${d.guardFn}()'::regprocedure AND NOT tgisinternal AND tgenabled IN ('O','A') AND tgtype=23 AND tgattr=''::int2vector) AS guard,
 EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.${d.side}'::regclass AND confrelid='public.${d.table}'::regclass AND contype='f' AND convalidated AND confdeltype='c' AND conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid='public.${d.side}'::regclass AND attname='${d.pk}')]::smallint[]
  AND confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid='public.${d.table}'::regclass AND attname='id')]::smallint[]) AS cascade,
 ${Object.entries(d.refs).map(([field,parent])=>`EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.${d.table}'::regclass
  AND confrelid='public.${parent}'::regclass AND contype='f' AND convalidated AND confdeltype='a'
  AND conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid='public.${d.table}'::regclass AND attname='${field}')]::smallint[]
  AND confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid='public.${parent}'::regclass AND attname='id')]::smallint[]) AS fk_${field}`).join(',')},

 EXISTS(SELECT 1 FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
  WHERE i.indrelid='public.${d.table}'::regclass AND i.indisprimary AND i.indisunique AND i.indisvalid AND i.indisready AND i.indnatts=1 AND a.attname='id' AND a.atttypid='integer'::regtype) AS source_pk,
 EXISTS(SELECT 1 FROM pg_index i WHERE i.indrelid='public.${d.side}'::regclass AND i.indisprimary AND i.indisunique AND i.indisvalid AND i.indisready AND i.indnatts=1 AND pg_get_indexdef(i.indexrelid,1,true)='${d.pk}') AS side_pk`;
}
async function guards(d,client){const {rows}=await client.query(guardSQL(d));assert(rows.length===1&&Object.values(rows[0]).every(Boolean));}
async function locked(d,client,id){
 // Acquire parent lock first; a single outer-join FOR UPDATE can have
 // an old sidecar snapshot after waiting on a competing parent lock.
 const lock=await client.query(`SELECT id FROM public.${d.table} WHERE id=$1::integer FOR UPDATE`,[serial(id)]);assert(lock.rows.length===1);
 const {rows}=await client.query(`SELECT ${projection(d)} FROM public.${d.table} l LEFT JOIN public.${d.side} p ON p.${d.pk}=l.id WHERE l.id=$1::integer`,[serial(id)]);
 assert(rows.length===1&&rows[0].id===serial(id));return rows[0];
}
async function stage(d,client,row,keys){
 const status=inspect(d,row,keys);
 if(status==='authenticatedCurrent')return;
 assert(status==='missing');
 const cipher=encode(d,row,keys),result=await client.query(`INSERT INTO public.${d.side}(${d.pk},${d.address}_encrypted)
  VALUES($1,$2) ON CONFLICT(${d.pk}) DO NOTHING RETURNING *`,[row.id,cipher]);
 assert(result.rows.length===1&&inspect(d,{...row,sidecar_id:serial(result.rows[0][d.pk]),cipher:result.rows[0][d.address+'_encrypted']},keys)==='authenticatedCurrent');
}
async function writeInTransaction(d,client,saved,keys){
 // The source RETURNING row is authoritative, not request normalization.
 // Existing parent/campaign and transaction boundaries are retained.
 assert(saved&&Object.hasOwn(saved,d.address));
 await client.query('SAVEPOINT logistics_address_source');
 const row=await locked(d,client,saved.id);
 const expectedScope=scope(d,saved);
 assert(scope(d,row).every((v,i)=>v===expectedScope[i]));
 if(!row.scope_ready){
  // Existing guest/staff/retained workflows are valid legacy operations.
  // No inferred owner and no candidate; entire family remains unready.
  assert(row.sidecar_id===null);
  await client.query('RELEASE SAVEPOINT logistics_address_source');return;
 }
 assert(!row.source_oversized&&row.source_address===saved[d.address]);
 await stage(d,client,row,keys);await client.query('RELEASE SAVEPOINT logistics_address_source');
}
async function afterLogisticsAddressWrite(name,client,saved){
 const d=spec(name);if(d.gate.dualWrite!==true)return;
 return writeInTransaction(d,client,saved,prepareKeys());
}
function bound(v,max){assert(Number.isSafeInteger(v)&&v>=1&&v<=max);}
async function prove(d,pool,{env,batchSize=250,maxBatches=100}){
 const keys=prepareKeys(env);bound(batchSize,1000);bound(maxBatches,200);
 let client,open=false;
 try{
  client=await pool.connect();await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');open=true;
  await client.query('SET LOCAL row_security = off');await guards(d,client);
  const {rows:[totals]}=await client.query(`SELECT (SELECT COUNT(*) FROM public.${d.table})::text AS all_rows,(SELECT COUNT(*) FROM public.${d.side})::text AS sidecar_rows`);
  assert(/^\d+$/.test(totals.all_rows)&&/^\d+$/.test(totals.sidecar_rows));
  const all=BigInt(totals.all_rows),sidecars=BigInt(totals.sidecar_rows),counts=Object.create(null);
  let cursor=null,scanned=0n,sideSeen=0n;
  for(let batch=0;batch<maxBatches;batch++){
   const {rows}=await client.query(`SELECT ${projection(d)} FROM public.${d.table} l LEFT JOIN public.${d.side} p ON p.${d.pk}=l.id
    WHERE ($1::integer IS NULL OR l.id>$1::integer) ORDER BY l.id LIMIT $2`,[cursor,batchSize]);
   assert(rows.length<=batchSize);
   for(const row of rows){assert(cursor===null||BigInt(serial(row.id))>BigInt(cursor));cursor=row.id;scanned++;if(row.sidecar_id!==null)sideSeen++;
    const status=inspect(d,row,keys);counts[status]=(counts[status]||0n)+1n;}
   assert(scanned<=all&&sideSeen<=sidecars);
   if(rows.length<batchSize||scanned===all)break;
  }
  const complete=scanned===all&&sideSeen===sidecars;
  await client.query('COMMIT');open=false;
  return {ready:false,writerCoverageComplete:false,strictReadsEnabled:false,complete,activeKeyId:keys.activeKeyId,
   exactAddressCoverage:complete&&(counts.authenticatedCurrent||0n)===all,all:all.toString(),checked:scanned.toString(),
   counts:Object.fromEntries(Object.entries(counts).map(([k,v])=>[k,v.toString()]))};
 }catch{if(open)await client.query('ROLLBACK').catch(()=>{});throw failure();}
 finally{if(client)client.release();}
}
async function verifyLogisticsAddress(name,pool,options={}){const d=spec(name);assert(d.gate.ownerProof===true);return prove(d,pool,options);}
function applyLogisticsAddress(){throw failure();}
async function insertMissing(d,pool,snapshot,env){
 const keys=prepareKeys(env);if(inspect(d,snapshot,keys)!=='missing')return {inserted:0,blocked:1,concurrent:0};
 let client,open=false;
 try{
  client=await pool.connect();await client.query('BEGIN');open=true;await guards(d,client);
  const row=await locked(d,client,snapshot.id),exact=['id',...d.scope,...d.extra,'scope_ready','source_present','source_address','source_oversized'];
  if(!exact.every(f=>row[f]===snapshot[f])||inspect(d,row,keys)==='authenticatedCurrent'){await client.query('COMMIT');open=false;return {inserted:0,blocked:0,concurrent:1};}
  await stage(d,client,row,keys);await client.query('COMMIT');open=false;return {inserted:1,blocked:0,concurrent:0};
 }catch{if(open)await client.query('ROLLBACK').catch(()=>{});return {inserted:0,blocked:1,concurrent:0};}
 finally{if(client)client.release();}
}
module.exports=Object.freeze({afterLogisticsAddressWrite,verifyLogisticsAddress,applyLogisticsAddress,
 ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({
   selectColumns:name=>projection(spec(name)),
   prove(name,pool,opts){assert(opts?.env&&opts.env!==process.env);return prove(spec(name),pool,opts);},
   insertMissing(name,pool,snapshot,env){assert(env&&env!==process.env);return insertMissing(spec(name),pool,snapshot,env);},
   writeInTransaction(name,client,saved,env){assert(env&&env!==process.env);return writeInTransaction(spec(name),client,saved,prepareKeys(env));}
 })}:{})});
