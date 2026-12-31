'use strict';

const activation=require('./userProfileStreetActivation');
const {loadKeyring,deriveBootstrapDek,_internals}=require('../utils/encryptionKeyring');
const FIELDS=Object.freeze(['address_line1','address_line2']);
const PREFIX='user-profile-street:v1:';
const MAX_BYTES=65536,MAX_CIPHER_BYTES=6*MAX_BYTES+4096;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const failure=()=>new Error('User profile street encryption unavailable');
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
  assert(typeof value==='string'&&UUID.test(value));
  return value;
}
function ctx(row,field){
  assert(FIELDS.includes(field)&&row);
  // The users UUID is the exact profile identity, not a service-region key.
  return {purpose:'address',table:'user_profile_street_private',column:field+'_encrypted',rowId:recordId(row.id)};
}
function valid(field,value){
  if(value===null)return true;
  return typeof value==='string'&&!value.includes('\0')&&Buffer.byteLength(value,'utf8')<=MAX_BYTES&&
    Buffer.from(value,'utf8').toString('utf8')===value&&[...value].length<=255;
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
const SOURCE_FIELDS=['id','address_line1','address_line2','source_present','deleted_at_exact','pseudonymized_at_exact','is_active','deletion_scheduled_at_exact'];
const ELIGIBLE_SQL='u.deleted_at IS NULL AND u.pseudonymized_at IS NULL AND u.is_active IS TRUE AND u.deletion_scheduled_at IS NULL';
const SELECT_COLUMNS=`u.id::text AS id,
 CASE WHEN ${ELIGIBLE_SQL} THEN u.address_line1 END AS address_line1,
 CASE WHEN ${ELIGIBLE_SQL} THEN u.address_line2 END AS address_line2,
 (u.address_line1 IS NOT NULL OR u.address_line2 IS NOT NULL) AS source_present,
 u.deleted_at::text AS deleted_at_exact,u.pseudonymized_at::text AS pseudonymized_at_exact,
 u.is_active,u.deletion_scheduled_at::text AS deletion_scheduled_at_exact,
 p.user_id::text AS sidecar_id,
 CASE WHEN ${ELIGIBLE_SQL} AND octet_length(p.address_line1_encrypted)<=${MAX_CIPHER_BYTES} THEN p.address_line1_encrypted END AS address_line1_encrypted,
 CASE WHEN ${ELIGIBLE_SQL} AND octet_length(p.address_line2_encrypted)<=${MAX_CIPHER_BYTES} THEN p.address_line2_encrypted END AS address_line2_encrypted,
 COALESCE(octet_length(p.address_line1_encrypted)>${MAX_CIPHER_BYTES} OR octet_length(p.address_line2_encrypted)>${MAX_CIPHER_BYTES},FALSE) AS oversized`;
const eligible=r=>r.deleted_at_exact===null&&r.pseudonymized_at_exact===null&&r.is_active===true&&r.deletion_scheduled_at_exact===null;
function inspect(r,keys){
 try{
  recordId(r.id);assert(SOURCE_FIELDS.every(f=>Object.hasOwn(r,f))&&Object.hasOwn(r,'sidecar_id')&&typeof r.oversized==='boolean'&&typeof r.source_present==='boolean');
  if(!eligible(r))return r.sidecar_id!==null?'ineligibleSidecar':(r.source_present?'retainedInactiveSource':'inactiveAbsent');
  if(FIELDS.some(f=>!valid(f,r[f])))return 'invalidSource';
  if(r.sidecar_id===null)return FIELDS.every(f=>r[f+'_encrypted']===null)&&!r.oversized?'missing':'invalid';
  assert(r.sidecar_id===r.id&&!r.oversized);
  let current=true;
  for(const field of FIELDS){const value=readField(r,field,r[field+'_encrypted'],keys);if(value.value!==r[field])return 'mismatch';current=current&&value.current;}
  return current?'authenticatedCurrent':'authenticatedRetired';
 }catch{return 'invalid';}
}
async function selectLocked(client,id){
 const {rows}=await client.query(`SELECT ${SELECT_COLUMNS} FROM public.users u LEFT JOIN public.user_profile_street_private p ON p.user_id=u.id
  WHERE u.id=$1::uuid FOR UPDATE OF u`,[recordId(id)]);
 assert(rows.length===1&&rows[0].id===id);return rows[0];
}
async function stageLocked(client,row,keys){
 const status=inspect(row,keys);if(status==='authenticatedCurrent')return;
 assert(status==='missing');
 const cipher=encode(row,keys);
 const result=await client.query(`INSERT INTO public.user_profile_street_private(user_id,address_line1_encrypted,address_line2_encrypted)
  VALUES($1,$2,$3) ON CONFLICT(user_id) DO NOTHING RETURNING *`,[row.id,cipher.address_line1_encrypted,cipher.address_line2_encrypted]);
 assert(result.rows.length===1&&inspect({...row,...result.rows[0],sidecar_id:result.rows[0].user_id},keys)==='authenticatedCurrent');
}
async function writeInTransaction(client,{id,expected},keys){
 assert(expected&&Object.keys(expected).length&&Object.keys(expected).every(f=>FIELDS.includes(f)&&valid(f,expected[f])));
 // This must be the same existing transaction and source row lock.
 // A pool/autocommit caller fails closed before any write.
 await client.query('SAVEPOINT profile_street_source');
 const row=await selectLocked(client,id);
 assert(Object.entries(expected).every(([f,v])=>row[f]===v)&&eligible(row));
 await stageLocked(client,row,keys);
 await client.query('RELEASE SAVEPOINT profile_street_source');
}
async function afterStreetWrite(client,input){
 if(activation.dualWrite!==true)return;
 return writeInTransaction(client,input,prepareKeys());
}
const GUARDS=`SELECT current_setting('session_replication_role')='origin' AS trigger_mode,
 EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.users'::regclass AND tgname='trg_user_profile_street_invalidate'
   AND tgfoid='public.invalidate_user_profile_street_private()'::regprocedure AND NOT tgisinternal AND tgenabled IN ('O','A') AND tgtype=17 AND tgattr=''::int2vector) AS invalidation_trigger,
 EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.user_profile_street_private'::regclass AND tgname='trg_user_profile_street_guard'
   AND tgfoid='public.guard_user_profile_street_private()'::regprocedure AND NOT tgisinternal AND tgenabled IN ('O','A') AND tgtype=23 AND tgattr=''::int2vector) AS guard_trigger,
 EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.user_profile_street_private'::regclass AND confrelid='public.users'::regclass AND contype='f'
   AND convalidated AND confdeltype='c') AS cascade_fk,
 EXISTS(SELECT 1 FROM pg_index i WHERE i.indrelid='public.users'::regclass AND i.indisprimary AND i.indisvalid AND i.indisunique
  AND i.indnatts=1 AND pg_get_indexdef(i.indexrelid,1,true)='id') AS source_pk,
 EXISTS(SELECT 1 FROM pg_index i WHERE i.indrelid='public.user_profile_street_private'::regclass AND i.indisprimary AND i.indisvalid AND i.indisunique
  AND i.indnatts=1 AND pg_get_indexdef(i.indexrelid,1,true)='user_id') AS sidecar_pk`;
async function guards(client){const {rows}=await client.query(GUARDS);assert(rows.length===1&&Object.values(rows[0]).every(Boolean));}
function bound(v,max){assert(Number.isSafeInteger(v)&&v>=1&&v<=max);}
async function prove(pool,{env,batchSize=250,maxBatches=100}){
 const keys=prepareKeys(env);bound(batchSize,1000);bound(maxBatches,200);
 let client,open=false;
 try{
  client=await pool.connect();await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');open=true;
  await client.query('SET LOCAL row_security = off');await guards(client);
  const {rows:[totals]}=await client.query('SELECT (SELECT COUNT(*) FROM public.users)::text AS all_rows,(SELECT COUNT(*) FROM public.user_profile_street_private)::text AS sidecar_rows');
  assert(/^\d+$/.test(totals.all_rows)&&/^\d+$/.test(totals.sidecar_rows));
  const all=BigInt(totals.all_rows),sidecars=BigInt(totals.sidecar_rows),counts=Object.create(null);
  let cursor=null,scanned=0n,sideSeen=0n;
  for(let batch=0;batch<maxBatches;batch++){
   const {rows}=await client.query(`SELECT ${SELECT_COLUMNS} FROM public.users u LEFT JOIN public.user_profile_street_private p ON p.user_id=u.id
     WHERE ($1::uuid IS NULL OR u.id>$1::uuid) ORDER BY u.id LIMIT $2`,[cursor,batchSize]);
   for(const row of rows){assert(cursor===null||recordId(row.id)>cursor);cursor=row.id;scanned++;if(row.sidecar_id!==null)sideSeen++;
    const status=inspect(row,keys);counts[status]=(counts[status]||0n)+1n;}
   assert(scanned<=all&&sideSeen<=sidecars);
   if(rows.length<batchSize||scanned===all)break;
  }
  const complete=scanned===all&&sideSeen===sidecars;
  await client.query('COMMIT');open=false;
  return {ready:false,writerCoverageComplete:false,strictReadsEnabled:false,complete,activeKeyId:keys.activeKeyId,
   exactStreetCoverage:complete&&(counts.authenticatedCurrent||0n)+(counts.inactiveAbsent||0n)===all,
   all:all.toString(),checked:scanned.toString(),counts:Object.fromEntries(Object.entries(counts).map(([k,v])=>[k,v.toString()]))};
 }catch{if(open)await client.query('ROLLBACK').catch(()=>{});throw failure();}
 finally{if(client)client.release();}
}
async function verifyUserProfileStreet(pool,options={}){assert(activation.ownerProof===true);return prove(pool,options);}
function applyUserProfileStreet(){throw failure();}
async function insertMissing(pool,snapshot,env){
 const keys=prepareKeys(env);if(inspect(snapshot,keys)!=='missing')return {inserted:0,blocked:1,concurrent:0};
 let client,open=false;
 try{
  client=await pool.connect();await client.query('BEGIN');open=true;await guards(client);
  const row=await selectLocked(client,snapshot.id);
  if(!SOURCE_FIELDS.every(f=>row[f]===snapshot[f])||inspect(row,keys)==='authenticatedCurrent'){await client.query('COMMIT');open=false;return {inserted:0,blocked:0,concurrent:1};}
  await stageLocked(client,row,keys);await client.query('COMMIT');open=false;return {inserted:1,blocked:0,concurrent:0};
 }catch{if(open)await client.query('ROLLBACK').catch(()=>{});return {inserted:0,blocked:1,concurrent:0};}
 finally{if(client)client.release();}
}
module.exports=Object.freeze({afterStreetWrite,verifyUserProfileStreet,applyUserProfileStreet,
 ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({selectColumns:SELECT_COLUMNS,
  prove(pool,opts){assert(opts?.env&&opts.env!==process.env);return prove(pool,opts);},
  insertMissing(pool,snapshot,env){assert(env&&env!==process.env);return insertMissing(pool,snapshot,env);},
  writeInTransaction(client,input,env){assert(env&&env!==process.env);return writeInTransaction(client,input,prepareKeys(env));},
  // Synthetic congruence evidence only, not an operational reader. Verify
  // both fields, exact row identity, active key and all source eligibility
  // before returning the decrypted line for the isolated graph parity test.
  projectGraphStreet(row,env){assert(env&&env!==process.env);const keys=prepareKeys(env);
   assert(inspect(row,keys)==='authenticatedCurrent');
   return readField(row,'address_line1',row.address_line1_encrypted,keys).value;}
 })}:{})});
