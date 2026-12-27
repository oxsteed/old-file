'use strict';

const activation=require('./deliveryStopAddressActivation');
const {loadKeyring,deriveBootstrapDek,_internals}=require('../utils/encryptionKeyring');
const PREFIX='delivery-stop-address:v1:';
const MAX_BYTES=65536,MAX_CIPHER_BYTES=6*MAX_BYTES+4096;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const failure=()=>new Error('Delivery stop address encryption unavailable');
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
const SOURCE_FIELDS=['id','delivery_job_id','customer_user_id','stop_type','is_core','city','state','country','lat','lng','scope_ready','core_mirror_matches','source_present','source_address','source_oversized'];
function bigint(value){
 const text=String(value);assert((typeof value==='string'||Number.isSafeInteger(value))&&/^(0|-?[1-9][0-9]{0,18})$/.test(text));
 const n=BigInt(text);assert(n>=-9223372036854775808n&&n<=9223372036854775807n);return text;
}
function uuid(value){assert(typeof value==='string'&&UUID.test(value));return value;}
function ctx(row){
 assert(['pickup','dropoff'].includes(row.stop_type)&&typeof row.is_core==='boolean');
 return {purpose:'address',table:'delivery_stop_address_private',column:'address_encrypted',
  rowId:JSON.stringify([bigint(row.id),bigint(row.delivery_job_id),uuid(row.customer_user_id),row.stop_type,row.is_core])};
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
const ELIGIBLE=`EXISTS(SELECT 1 FROM public.users u WHERE u.id=j.customer_user_id AND u.is_active IS TRUE
 AND u.deleted_at IS NULL AND u.pseudonymized_at IS NULL AND u.deletion_scheduled_at IS NULL)`;
const MIRROR=`(NOT s.is_core OR s.address IS NOT DISTINCT FROM CASE WHEN s.stop_type='pickup' THEN j.origin_address ELSE j.destination_address END)`;
const SELECT_COLUMNS=`s.id::text AS id,s.delivery_job_id::text AS delivery_job_id,j.customer_user_id::text AS customer_user_id,
 s.stop_type,s.is_core,s.city,s.state,s.country,s.lat::text AS lat,s.lng::text AS lng,
 (${ELIGIBLE}) AS scope_ready,(${MIRROR}) AS core_mirror_matches,(s.address IS NOT NULL) AS source_present,
 CASE WHEN (${ELIGIBLE}) AND (${MIRROR}) AND octet_length(s.address)<=${MAX_BYTES} THEN s.address END AS source_address,
 COALESCE(octet_length(s.address)>${MAX_BYTES},FALSE) AS source_oversized,
 p.stop_id::text AS sidecar_id,
 CASE WHEN (${ELIGIBLE}) AND (${MIRROR}) AND octet_length(p.address_encrypted)<=${MAX_CIPHER_BYTES} THEN p.address_encrypted END AS cipher,
 COALESCE(octet_length(p.address_encrypted)>${MAX_CIPHER_BYTES},FALSE) AS cipher_oversized`;
const SOURCE_JOIN='FROM public.delivery_job_stops s LEFT JOIN public.delivery_jobs j ON j.id=s.delivery_job_id LEFT JOIN public.delivery_stop_address_private p ON p.stop_id=s.id';
function inspect(row,keys){
 try{
  bigint(row.id);bigint(row.delivery_job_id);
  if(!row.scope_ready)return row.sidecar_id!==null?'blockedScopeSidecar':(row.source_present?'blockedScopeSource':'blockedScopeAbsent');
  ctx(row);
  assert(SOURCE_FIELDS.every(k=>Object.hasOwn(row,k))&&typeof row.core_mirror_matches==='boolean'&&typeof row.source_present==='boolean');
  if(!row.core_mirror_matches)return 'coreMirrorMismatch';
  if(row.source_oversized||row.cipher_oversized)return 'oversized';
  assert(valid(row.source_address)&&row.source_present===(row.source_address!==null));
  if(row.sidecar_id===null)return row.cipher===null?'missing':'invalid';
  assert(row.sidecar_id===row.id);
  const proof=decode(row,row.cipher,keys);if(proof.value!==row.source_address)return 'mismatch';
  return proof.current?'authenticatedCurrent':'authenticatedRetired';
 }catch{return 'invalid';}
}
async function lockParent(client,jobId,{auth=false}={}){
 const columns=auth?'id::text AS id,customer_user_id,helper_user_id,internal_driver_user_id,status,origin_address,destination_address':'id::text AS id';
 const {rows}=await client.query('SELECT '+columns+' FROM public.delivery_jobs WHERE id=$1::bigint FOR UPDATE',[bigint(jobId)]);
 assert(rows.length===1&&rows[0].id===bigint(jobId));return rows[0];
}
function authorizeParent(parent,job,actor){
 assert(job&&actor&&['owner','assigned'].includes(actor.kind)&&parent.id===bigint(job.id)&&parent.customer_user_id===job.customer_user_id);
 const id=uuid(actor.id);
 assert(actor.kind==='owner'?parent.customer_user_id===id:[parent.helper_user_id,parent.internal_driver_user_id].includes(id));
 // Preserve old status and source semantics; refuse stale locked source
 // instead of changing core mirror, recipient or authorization policy.
 assert(parent.status===job.status&&parent.origin_address===job.origin_address&&parent.destination_address===job.destination_address);
}
async function preparePinnedStopMaterialization(client,job,actor){
 if(!activation.dualWrite)return;
 await client.query('SAVEPOINT delivery_stop_parent_scope');
 const parent=await lockParent(client,job.id,{auth:true});authorizeParent(parent,job,actor);
 await client.query('RELEASE SAVEPOINT delivery_stop_parent_scope');
}
async function lockStop(client,jobId,stopId){
 // Parent-first order, then separate fresh source/sidecar read: avoids
 // stale outer-join snapshot after waiting on a competing parent lock.
 await lockParent(client,jobId);
 const r=await client.query('SELECT id FROM public.delivery_job_stops WHERE id=$1::bigint AND delivery_job_id=$2::bigint FOR UPDATE',[bigint(stopId),bigint(jobId)]);assert(r.rows.length===1);
 const {rows}=await client.query(`SELECT ${SELECT_COLUMNS} ${SOURCE_JOIN} WHERE s.id=$1::bigint AND s.delivery_job_id=$2::bigint`,[bigint(stopId),bigint(jobId)]);
 assert(rows.length===1&&rows[0].id===bigint(stopId));return rows[0];
}
async function stage(client,row,keys){
 const status=inspect(row,keys);if(status==='authenticatedCurrent')return;assert(status==='missing');
 const cipher=encode(row,keys),r=await client.query('INSERT INTO public.delivery_stop_address_private(stop_id,address_encrypted) VALUES($1,$2) ON CONFLICT(stop_id) DO NOTHING RETURNING *',[row.id,cipher]);
 assert(r.rows.length===1&&inspect({...row,sidecar_id:bigint(r.rows[0].stop_id),cipher:r.rows[0].address_encrypted},keys)==='authenticatedCurrent');
}
async function afterStopAddressWrite(client,job,saved,actor){
 if(!activation.dualWrite)return;
 const keys=prepareKeys();await client.query('SAVEPOINT delivery_stop_address_source');
 const parent=await lockParent(client,job.id,{auth:true});authorizeParent(parent,job,actor);
 const row=await lockStop(client,job.id,saved.id);
 assert(row.customer_user_id===job.customer_user_id&&row.stop_type===saved.stop_type&&row.is_core===saved.is_core);
 if(!row.scope_ready){assert(row.sidecar_id===null);await client.query('RELEASE SAVEPOINT delivery_stop_address_source');return;}
 assert(row.core_mirror_matches&&!row.source_oversized&&row.source_address===saved.address);
 await stage(client,row,keys);await client.query('RELEASE SAVEPOINT delivery_stop_address_source');
}
const GUARDS=`SELECT current_setting('session_replication_role')='origin' AS trigger_mode,
 EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.delivery_job_stops'::regclass AND tgname='trg_delivery_stop_address_invalidate' AND tgfoid='public.invalidate_delivery_stop_address_private()'::regprocedure
  AND NOT tgisinternal AND tgenabled IN ('O','A') AND tgtype=17 AND tgattr=''::int2vector) AS stop_invalidate,
 EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.delivery_jobs'::regclass AND tgname='trg_delivery_parent_stop_addresses_invalidate' AND tgfoid='public.invalidate_delivery_parent_stop_addresses()'::regprocedure
  AND NOT tgisinternal AND tgenabled IN ('O','A') AND tgtype=17 AND tgattr=''::int2vector) AS parent_invalidate,
 EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.delivery_stop_address_private'::regclass AND tgname='trg_delivery_stop_address_guard' AND tgfoid='public.guard_delivery_stop_address_private()'::regprocedure
  AND NOT tgisinternal AND tgenabled IN ('O','A') AND tgtype=23 AND tgattr=''::int2vector) AS guard,
 EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.delivery_stop_address_private'::regclass AND confrelid='public.delivery_job_stops'::regclass AND contype='f' AND convalidated AND confdeltype='c'
  AND conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid='public.delivery_stop_address_private'::regclass AND attname='stop_id')]::smallint[]
  AND confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid='public.delivery_job_stops'::regclass AND attname='id')]::smallint[]) AS side_fk,
 EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.delivery_job_stops'::regclass AND confrelid='public.delivery_jobs'::regclass AND contype='f' AND convalidated AND confdeltype='c'
  AND conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid='public.delivery_job_stops'::regclass AND attname='delivery_job_id')]::smallint[]
  AND confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid='public.delivery_jobs'::regclass AND attname='id')]::smallint[]) AS stop_fk,
 EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.delivery_jobs'::regclass AND confrelid='public.users'::regclass AND contype='f' AND convalidated AND confdeltype='a'
  AND conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid='public.delivery_jobs'::regclass AND attname='customer_user_id')]::smallint[]
  AND confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid='public.users'::regclass AND attname='id')]::smallint[]) AS customer_fk,
 EXISTS(SELECT 1 FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey) WHERE i.indrelid='public.delivery_job_stops'::regclass
  AND i.indisprimary AND i.indisunique AND i.indisvalid AND i.indisready AND i.indnatts=1 AND a.attname='id' AND a.atttypid='bigint'::regtype) AS stop_pk,
 EXISTS(SELECT 1 FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey) WHERE i.indrelid='public.delivery_jobs'::regclass
  AND i.indisprimary AND i.indisunique AND i.indisvalid AND i.indisready AND i.indnatts=1 AND a.attname='id' AND a.atttypid='bigint'::regtype) AS parent_pk,
 EXISTS(SELECT 1 FROM pg_index i WHERE i.indrelid='public.delivery_stop_address_private'::regclass AND i.indisprimary AND i.indisunique AND i.indisvalid AND i.indisready AND i.indnatts=1 AND pg_get_indexdef(i.indexrelid,1,true)='stop_id') AS side_pk`;
async function guards(client){const {rows}=await client.query(GUARDS);assert(rows.length===1&&Object.values(rows[0]).every(Boolean));}
function bound(v,max){assert(Number.isSafeInteger(v)&&v>=1&&v<=max);}
async function prove(pool,{env,batchSize=250,maxBatches=100}){
 const keys=prepareKeys(env);bound(batchSize,1000);bound(maxBatches,200);
 let client,open=false;
 try{
  client=await pool.connect();await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');open=true;
  await client.query('SET LOCAL row_security = off');await guards(client);
  const {rows:[totals]}=await client.query(`SELECT (SELECT COUNT(*) FROM public.delivery_job_stops)::text AS all_rows,
   (SELECT COUNT(*) FROM public.delivery_stop_address_private)::text AS sidecar_rows,
   (SELECT COUNT(*) FROM public.delivery_jobs j WHERE NOT EXISTS(SELECT 1 FROM public.delivery_job_stops s WHERE s.delivery_job_id=j.id))::text AS virtual_jobs,
   (SELECT COUNT(*) FROM (SELECT delivery_job_id FROM public.delivery_job_stops GROUP BY delivery_job_id
     HAVING COUNT(*) FILTER (WHERE is_core AND stop_type='pickup')<>1 OR COUNT(*) FILTER (WHERE is_core AND stop_type='dropoff')<>1) partial)::text AS partial_core_jobs`);
  assert([totals.all_rows,totals.sidecar_rows,totals.virtual_jobs,totals.partial_core_jobs].every(v=>/^\d+$/.test(v)));
  const all=BigInt(totals.all_rows),sidecars=BigInt(totals.sidecar_rows),counts=Object.create(null);
  let cursor=null,scanned=0n,sideSeen=0n,coreSeen=0n;
  for(let batch=0;batch<maxBatches;batch++){
   const {rows}=await client.query(`SELECT ${SELECT_COLUMNS} ${SOURCE_JOIN} WHERE ($1::bigint IS NULL OR s.id>$1::bigint) ORDER BY s.id LIMIT $2`,[cursor,batchSize]);
   assert(rows.length<=batchSize);
   for(const row of rows){assert(cursor===null||BigInt(bigint(row.id))>BigInt(cursor));cursor=row.id;scanned++;if(row.sidecar_id!==null)sideSeen++;if(row.is_core)coreSeen++;
    const status=inspect(row,keys);counts[status]=(counts[status]||0n)+1n;}
   assert(scanned<=all&&sideSeen<=sidecars);
   if(rows.length<batchSize||scanned===all)break;
  }
  const complete=scanned===all&&sideSeen===sidecars;
  await client.query('COMMIT');open=false;
  return {ready:false,writerCoverageComplete:false,strictReadsEnabled:false,complete,activeKeyId:keys.activeKeyId,
   exactStoredStopCoverage:complete&&(counts.authenticatedCurrent||0n)===all,virtualJobs:totals.virtual_jobs,partialCoreJobs:totals.partial_core_jobs,coreRowsSeen:coreSeen.toString(),
   all:all.toString(),checked:scanned.toString(),counts:Object.fromEntries(Object.entries(counts).map(([k,v])=>[k,v.toString()]))};
 }catch{if(open)await client.query('ROLLBACK').catch(()=>{});throw failure();}
 finally{if(client)client.release();}
}
async function verifyDeliveryStopAddress(pool,options={}){assert(activation.ownerProof===true);return prove(pool,options);}
function applyDeliveryStopAddress(){throw failure();}
async function insertMissing(pool,snapshot,env){
 const keys=prepareKeys(env);if(inspect(snapshot,keys)!=='missing')return {inserted:0,blocked:1,concurrent:0};
 let client,open=false;
 try{
  client=await pool.connect();await client.query('BEGIN');open=true;await guards(client);
  const row=await lockStop(client,snapshot.delivery_job_id,snapshot.id);
  if(!SOURCE_FIELDS.every(f=>row[f]===snapshot[f])||inspect(row,keys)==='authenticatedCurrent'){await client.query('COMMIT');open=false;return {inserted:0,blocked:0,concurrent:1};}
  await stage(client,row,keys);await client.query('COMMIT');open=false;return {inserted:1,blocked:0,concurrent:0};
 }catch{if(open)await client.query('ROLLBACK').catch(()=>{});return {inserted:0,blocked:1,concurrent:0};}
 finally{if(client)client.release();}
}
module.exports=Object.freeze({preparePinnedStopMaterialization,afterStopAddressWrite,verifyDeliveryStopAddress,applyDeliveryStopAddress,
 ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({selectColumns:SELECT_COLUMNS,
  prove(pool,opts){assert(opts?.env&&opts.env!==process.env);return prove(pool,opts);},
  insertMissing(pool,snapshot,env){assert(env&&env!==process.env);return insertMissing(pool,snapshot,env);}
 })}:{})});
