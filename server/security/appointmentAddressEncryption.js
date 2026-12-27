'use strict';

const activation=require('./appointmentAddressActivation');
const {loadKeyring,deriveBootstrapDek,_internals}=require('../utils/encryptionKeyring');
const FIELDS=Object.freeze(['location_address','address_unit']);
const PREFIX='appointment-address:v1:';
const MAX_BYTES=65536,MAX_CIPHER_BYTES=6*MAX_BYTES+4096;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const failure=()=>new Error('Appointment address encryption unavailable');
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
function bigint(value){
 const text=String(value);assert((typeof value==='string'||Number.isSafeInteger(value))&&/^(0|-?[1-9][0-9]{0,18})$/.test(text));
 const n=BigInt(text);assert(n>=-9223372036854775808n&&n<=9223372036854775807n);return text;
}
function uuid(value){assert(typeof value==='string'&&UUID.test(value));return value;}
function requestUuid(value){assert(typeof value==='string');return uuid(value.toLowerCase());}
function ctx(row,field){
 assert(FIELDS.includes(field)&&row.source==='user'&&row.created_by_user_id===row.customer_id&&row.job_id===null&&row.business_id===null);
 return {purpose:'address',table:'appointment_address_private',column:field+'_encrypted',rowId:JSON.stringify([bigint(row.id),uuid(row.customer_id),uuid(row.helper_id),row.source])};
}
function valid(field,v){return v===null||typeof v==='string'&&!v.includes('\0')&&Buffer.byteLength(v,'utf8')<=MAX_BYTES&&Buffer.from(v,'utf8').toString('utf8')===v&&[...v].length<=(field==='location_address'?500:120);}
function decode(row,field,cipher,keys){
 assert(typeof cipher==='string'&&Buffer.byteLength(cipher,'utf8')<=MAX_CIPHER_BYTES);
 const p=cipher.split('.');assert(p.length===5&&p[0]==='v2'&&/^[a-z][a-z0-9-]{1,63}$/.test(p[1])&&canonical(p[2],12)&&canonical(p[3])&&canonical(p[4],16));
 assert(keys.ring.keys.get(p[1])?.purpose==='address');
 const plain=_internals.decryptWithKeyring(keys.ring,cipher,ctx(row,field),keys.env);assert(plain.startsWith(PREFIX));
 const value=JSON.parse(plain.slice(PREFIX.length));assert(valid(field,value)&&PREFIX+JSON.stringify(value)===plain);
 return {value,current:p[1]===keys.activeKeyId};
}
function encode(row,keys){
 const out={};
 for(const field of FIELDS){assert(valid(field,row[field]));const cipher=_internals.encryptWithKeyring(keys.ring,PREFIX+JSON.stringify(row[field]),ctx(row,field));assert(decode(row,field,cipher,keys).value===row[field]);out[field+'_encrypted']=cipher;}
 return out;
}
const SCOPE_SQL=`CASE
 WHEN a.source='ai_chat' OR a.ai_thread_id IS NOT NULL OR a.guest_name IS NOT NULL OR a.guest_email IS NOT NULL OR a.guest_phone IS NOT NULL
   OR a.customer_id IN ('00000000-0000-4000-8000-000000000001'::uuid,'00000000-0000-0000-0000-000000000001'::uuid)
   OR a.helper_id IN ('00000000-0000-4000-8000-000000000001'::uuid,'00000000-0000-0000-0000-000000000001'::uuid) THEN 'guestOrPlaceholder'
 WHEN a.job_id IS NOT NULL OR a.source='job' THEN 'jobLinked'
 WHEN a.business_id IS NOT NULL THEN 'businessLinked'
 WHEN a.source IS DISTINCT FROM 'user' OR a.created_by_user_id IS DISTINCT FROM a.customer_id OR a.helper_id IS NULL OR a.helper_id=a.customer_id THEN 'unprovenDirectScope'
 WHEN NOT EXISTS(SELECT 1 FROM public.users u WHERE u.id=a.customer_id AND u.is_active IS TRUE AND u.deleted_at IS NULL AND u.pseudonymized_at IS NULL AND u.deletion_scheduled_at IS NULL)
  OR NOT EXISTS(SELECT 1 FROM public.users u WHERE u.id=a.helper_id AND u.is_active IS TRUE AND u.deleted_at IS NULL AND u.pseudonymized_at IS NULL AND u.deletion_scheduled_at IS NULL) THEN 'retainedOrInactive'
 ELSE 'direct' END`;
const SOURCE_FIELDS=['id','customer_id','helper_id','created_by_user_id','job_id','business_id','source','scope','source_present','location_address','address_unit','location_lat','location_lng'];
const SELECT_COLUMNS=`a.id::text AS id,a.customer_id::text AS customer_id,a.helper_id::text AS helper_id,a.created_by_user_id::text AS created_by_user_id,
 a.job_id::text AS job_id,a.business_id::text AS business_id,a.source,(${SCOPE_SQL}) AS scope,
 (a.location_address IS NOT NULL OR a.address_unit IS NOT NULL) AS source_present,
 CASE WHEN (${SCOPE_SQL})='direct' THEN a.location_address END AS location_address,
 CASE WHEN (${SCOPE_SQL})='direct' THEN a.address_unit END AS address_unit,
 CASE WHEN (${SCOPE_SQL})='direct' THEN a.location_lat::text END AS location_lat,
 CASE WHEN (${SCOPE_SQL})='direct' THEN a.location_lng::text END AS location_lng,
 p.appointment_id::text AS sidecar_id,
 CASE WHEN (${SCOPE_SQL})='direct' AND octet_length(p.location_address_encrypted)<=${MAX_CIPHER_BYTES} THEN p.location_address_encrypted END AS location_address_encrypted,
 CASE WHEN (${SCOPE_SQL})='direct' AND octet_length(p.address_unit_encrypted)<=${MAX_CIPHER_BYTES} THEN p.address_unit_encrypted END AS address_unit_encrypted,
 COALESCE(octet_length(p.location_address_encrypted)>${MAX_CIPHER_BYTES} OR octet_length(p.address_unit_encrypted)>${MAX_CIPHER_BYTES},FALSE) AS oversized`;
const JOIN='FROM public.appointments a LEFT JOIN public.appointment_address_private p ON p.appointment_id=a.id';
const blockedScopes=new Set(['guestOrPlaceholder','jobLinked','businessLinked','unprovenDirectScope','retainedOrInactive']);
function inspect(row,keys){
 try{
  bigint(row.id);assert(SOURCE_FIELDS.every(k=>Object.hasOwn(row,k))&&typeof row.source_present==='boolean'&&typeof row.oversized==='boolean');
  if(row.scope!=='direct'){
   assert(blockedScopes.has(row.scope));
   return row.scope+(row.sidecar_id!==null?'Sidecar':row.source_present?'Source':'Absent');
  }
  assert(ctx(row,'location_address')&&FIELDS.every(f=>valid(f,row[f]))&&row.source_present===FIELDS.some(f=>row[f]!==null));
  if(row.oversized)return 'oversized';
  if(row.sidecar_id===null)return FIELDS.every(f=>row[f+'_encrypted']===null)?'missing':'invalid';
  assert(row.sidecar_id===row.id);let current=true;
  for(const field of FIELDS){const proof=decode(row,field,row[field+'_encrypted'],keys);if(proof.value!==row[field])return 'mismatch';current=current&&proof.current;}
  return current?'authenticatedCurrent':'authenticatedRetired';
 }catch{return 'invalid';}
}
async function locked(client,id){
 // Parent lock then separate fresh source read to avoid stale outer-join
 // sidecar snapshot when another transaction just won the parent lock.
 const r=await client.query('SELECT id FROM public.appointments WHERE id=$1::bigint FOR UPDATE',[bigint(id)]);assert(r.rows.length===1);
 const {rows}=await client.query(`SELECT ${SELECT_COLUMNS} ${JOIN} WHERE a.id=$1::bigint`,[bigint(id)]);assert(rows.length===1&&rows[0].id===bigint(id));return rows[0];
}
async function persist(client,row,keys){
 const status=inspect(row,keys);if(status==='authenticatedCurrent')return;assert(status==='missing');
 const c=encode(row,keys),r=await client.query(`INSERT INTO public.appointment_address_private(appointment_id,location_address_encrypted,address_unit_encrypted)
 VALUES($1,$2,$3) ON CONFLICT(appointment_id) DO NOTHING RETURNING *`,[row.id,c.location_address_encrypted,c.address_unit_encrypted]);
 assert(r.rows.length===1&&inspect({...row,...r.rows[0],sidecar_id:bigint(r.rows[0].appointment_id)},keys)==='authenticatedCurrent');
}
async function afterDirectAppointmentAddressWrite(client,saved,{customerId,helperId}){
 if(!activation.dualWrite)return;
 const expectedCustomer=requestUuid(customerId),expectedHelper=requestUuid(helperId);
 assert(saved&&expectedCustomer===saved.customer_id&&expectedHelper===saved.helper_id&&FIELDS.every(f=>Object.hasOwn(saved,f)));
 const keys=prepareKeys();await client.query('SAVEPOINT appointment_address_source');
 const row=await locked(client,saved.id);assert(row.customer_id===expectedCustomer&&row.helper_id===expectedHelper);
 // Existing legitimate linked/guest/business/retained scope remains a
 // source-only operation in the bounded candidate. No inferred ownership.
 if(row.scope!=='direct'){assert(row.sidecar_id===null&&blockedScopes.has(row.scope));await client.query('RELEASE SAVEPOINT appointment_address_source');return;}
 assert(FIELDS.every(f=>row[f]===saved[f])&&row.source===saved.source&&row.created_by_user_id===saved.created_by_user_id);
 await persist(client,row,keys);await client.query('RELEASE SAVEPOINT appointment_address_source');
}
const GUARDS=`SELECT current_setting('session_replication_role')='origin' AS trigger_mode,
 EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.appointments'::regclass AND tgname='trg_appointment_address_invalidate' AND tgfoid='public.invalidate_appointment_address_private()'::regprocedure
  AND NOT tgisinternal AND tgenabled IN ('O','A') AND tgtype=17 AND tgattr=''::int2vector) AS invalidate,
 EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.appointment_address_private'::regclass AND tgname='trg_appointment_address_guard' AND tgfoid='public.guard_appointment_address_private()'::regprocedure
  AND NOT tgisinternal AND tgenabled IN ('O','A') AND tgtype=23 AND tgattr=''::int2vector) AS guard,
 EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.appointment_address_private'::regclass AND confrelid='public.appointments'::regclass AND contype='f' AND convalidated AND confdeltype='c'
  AND conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid='public.appointment_address_private'::regclass AND attname='appointment_id')]::smallint[]
  AND confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid='public.appointments'::regclass AND attname='id')]::smallint[]) AS side_fk,
 ${['customer_id','helper_id'].map(field=>`EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.appointments'::regclass AND confrelid='public.users'::regclass AND contype='f' AND convalidated AND confdeltype='c'
  AND conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid='public.appointments'::regclass AND attname='${field}')]::smallint[]
  AND confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid='public.users'::regclass AND attname='id')]::smallint[]) AS fk_${field}`).join(',')},
 EXISTS(SELECT 1 FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey) WHERE i.indrelid='public.appointments'::regclass
  AND i.indisprimary AND i.indisunique AND i.indisvalid AND i.indisready AND i.indnatts=1 AND a.attname='id' AND a.atttypid='bigint'::regtype) AS source_pk,
 EXISTS(SELECT 1 FROM pg_index i WHERE i.indrelid='public.appointment_address_private'::regclass AND i.indisprimary AND i.indisunique AND i.indisvalid AND i.indisready AND i.indnatts=1 AND pg_get_indexdef(i.indexrelid,1,true)='appointment_id') AS side_pk`;
async function guards(client){const {rows}=await client.query(GUARDS);assert(rows.length===1&&Object.values(rows[0]).every(Boolean));}
function bound(v,max){assert(Number.isSafeInteger(v)&&v>=1&&v<=max);}
async function prove(pool,{env,batchSize=250,maxBatches=100}){
 const keys=prepareKeys(env);bound(batchSize,1000);bound(maxBatches,200);
 let client,open=false;
 try{
  client=await pool.connect();await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');open=true;
  await client.query('SET LOCAL row_security = off');await guards(client);
  const {rows:[totals]}=await client.query('SELECT (SELECT COUNT(*) FROM public.appointments)::text AS all_rows,(SELECT COUNT(*) FROM public.appointment_address_private)::text AS sidecar_rows');
  assert(/^\d+$/.test(totals.all_rows)&&/^\d+$/.test(totals.sidecar_rows));
  const all=BigInt(totals.all_rows),sidecars=BigInt(totals.sidecar_rows),counts=Object.create(null);
  let cursor=null,scanned=0n,sideSeen=0n,directSeen=0n;
  for(let batch=0;batch<maxBatches;batch++){
   const {rows}=await client.query(`SELECT ${SELECT_COLUMNS} ${JOIN} WHERE ($1::bigint IS NULL OR a.id>$1::bigint) ORDER BY a.id LIMIT $2`,[cursor,batchSize]);
   assert(rows.length<=batchSize);
   for(const row of rows){assert(cursor===null||BigInt(bigint(row.id))>BigInt(cursor));cursor=row.id;scanned++;if(row.sidecar_id!==null)sideSeen++;if(row.scope==='direct')directSeen++;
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
async function verifyAppointmentAddress(pool,options={}){assert(activation.ownerProof===true);return prove(pool,options);}
function applyAppointmentAddress(){throw failure();}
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
module.exports=Object.freeze({afterDirectAppointmentAddressWrite,verifyAppointmentAddress,applyAppointmentAddress,
 ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({selectColumns:SELECT_COLUMNS,
  prove(pool,opts){assert(opts?.env&&opts.env!==process.env);return prove(pool,opts);},
  insertMissing(pool,snapshot,env){assert(env&&env!==process.env);return insertMissing(pool,snapshot,env);}
 })}:{})});
