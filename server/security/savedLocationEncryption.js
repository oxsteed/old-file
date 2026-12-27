'use strict';

// Source-only, separately reviewed deployment gates. No environment or request
// flag can enable these runtime paths. Composite owner/row AAD requires the
// dedicated bounded owner verifier/rotation, not the generic id-only sweep.
const STAGE_SAVED_LOCATIONS = false;
const READ_SAVED_LOCATIONS = false;
const OWNER_SAVED_LOCATION_SWEEP = false;
if (READ_SAVED_LOCATIONS && !STAGE_SAVED_LOCATIONS) throw new Error('Saved location read requires staged writer');
const crypto = require('crypto');
const ring = require('../utils/encryptionKeyring');
const { withTransaction } = require('../utils/transaction');
const { AppError } = require('../middleware/errorHandler');
const TABLE='customer_saved_locations';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VERSION=2;
const REQUIRED=['label','address'];
const OPTIONAL=['entry_instructions','private_notes'];
const ALL=[...REQUIRED,...OPTIONAL];
const MAX=64*1024;
const BASE='id, entry_preset, is_default, created_at';
const OWNER_LEGACY='id, label, address, entry_instructions, entry_preset, private_notes, shared_with_household, is_archived, is_default, created_at, updated_at';
const SHARED_LEGACY='id, label, address, entry_instructions, entry_preset, is_default, created_at';
const ENCRYPTED=ALL.map(f=>f+'_encrypted');
const MARKERS=OPTIONAL.map(f=>f+'_present');
const STORAGE=[...ENCRYPTED,...MARKERS,'location_encryption_version'];
const OWNER_STRICT=BASE+', user_id, shared_with_household, is_archived, updated_at, '+STORAGE.join(', ');
const OWNER_DUAL=OWNER_LEGACY+', user_id, '+STORAGE.join(', ');
const SHARED_STRICT=BASE+', user_id, label_encrypted, address_encrypted, entry_instructions_encrypted, entry_instructions_present, location_encryption_version';
function fail(){return new AppError('Saved location unavailable',503,'saved_location_encryption_unavailable');}
function ensure(x){if(!x)throw fail();}
function activeKey(env){
 const state=ring.keyringStatus(env), key=state.activeKeyIds?.address;
 ensure(state.configured&&state.mode==='explicit-wrapped'&&state.kekSource==='OXSTEED_KEK'&&key&&!key.includes('bootstrap')&&(!env.ENCRYPTION_KEY||String(env.ENCRYPTION_KEY).trim().toLowerCase()!==String(env.OXSTEED_KEK).trim().toLowerCase()));
 return key;
}
function binding(row,field){
 ensure(UUID.test(String(row.id))&&UUID.test(String(row.user_id))&&ALL.includes(field));
 return {purpose:'address',table:TABLE,column:field+'_encrypted',rowId:JSON.stringify([String(row.id).toLowerCase(),String(row.user_id).toLowerCase()])};
}
function text(value){ensure(typeof value==='string'&&Buffer.byteLength(value,'utf8')<=MAX);return value;}
function cleanCipher(cipher,env){
 ensure(typeof cipher==='string'&&cipher.startsWith('v2.')&&cipher.length<=Math.ceil((MAX+1)/3)*4+512);
 const parts=cipher.split('.');
 ensure(parts.length===5&&/^[a-z][a-z0-9-]{1,63}$/.test(parts[1]));
 for(const [index,len] of [[2,12],[3,null],[4,16]]){
   const b=Buffer.from(parts[index],'base64url');
   ensure(b.toString('base64url')===parts[index]&&(len===null?b.length<=MAX+1:b.length===len));
 }
 return ring.classifyCiphertext(cipher).keyId;
}
function seal(row,env=process.env){
 const key=activeKey(env),out={location_encryption_version:VERSION};
 for(const field of ALL){
   const raw=row[field];
   if(OPTIONAL.includes(field)){ensure(raw===null||typeof raw==='string');out[field+'_present']=raw!==null;}
   // Authenticate null vs empty itself, not only a mutable presence flag.
   // Even a null optional field has a sealed one-byte sentinel.
   const plain=OPTIONAL.includes(field)?(raw===null?'0':'1'+text(raw)):text(raw);
   const cipher=ring.encryptValue(plain,binding(row,field),env);
   ensure(cleanCipher(cipher,env)===key);
   out[field+'_encrypted']=cipher;
 }
 return out;
}
function unseal(row,{shared=false,env=process.env}={}){
 activeKey(env);ensure(Number(row.location_encryption_version)===VERSION);
 const result={};
 for(const field of shared?['label','address','entry_instructions']:ALL){
   const cipher=row[field+'_encrypted'];
   cleanCipher(cipher,env);
   try{
     const plain=ring.decryptValue(cipher,binding(row,field),env);
     if(OPTIONAL.includes(field)){
       const present=row[field+'_present'];
       ensure(typeof present==='boolean'&&typeof plain==='string');
       if(present){ensure(plain.startsWith('1'));result[field]=text(plain.slice(1));}
       else {ensure(plain==='0');result[field]=null;}
     }else result[field]=text(plain);
   }catch{throw fail();}
 }
 return result;
}
function legacyProof(row,env){
 if(row.location_encryption_version==null){ensure(STORAGE.every(f=>row[f]==null));return;}
 const actual=unseal(row,{env});ensure(ALL.every(f=>actual[f]===row[f]));
}
function projection({shared=false,read=READ_SAVED_LOCATIONS}={}){
 return read?(shared?SHARED_STRICT:OWNER_STRICT):(shared?SHARED_LEGACY:OWNER_LEGACY);
}
function present(row,{shared=false,read=READ_SAVED_LOCATIONS,env=process.env}={}){
 if(!row)return row;
 // Explicit DTO prevents metadata/owner/another field sneaking through.
 const fields=(shared?SHARED_LEGACY:OWNER_LEGACY).split(', ');
 const protectedFields=read?unseal(row,{shared,env}):row;
 const out={};
 for(const f of fields)out[f]=ALL.includes(f)?protectedFields[f]:row[f];
 return out;
}
async function lockOwner(client,ownerId){
 ensure(UUID.test(String(ownerId)));
 const {rows}=await client.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[ownerId]);
 ensure(rows.length===1);
}
async function currentRow(client,id,ownerId,read){
 const select=read?OWNER_STRICT:'id, user_id, '+ALL.join(', ')+', '+STORAGE.join(', ');
 const {rows:[row]}=await client.query(`SELECT ${select} FROM ${TABLE} WHERE id=$1 AND user_id=$2 FOR UPDATE`,[id,ownerId]);
 return row;
}
async function create(db,ownerId,input,{stage=STAGE_SAVED_LOCATIONS,read=READ_SAVED_LOCATIONS,env=process.env}={}){
 ensure(!read||stage);
 return withTransaction(db,async client=>{
   await lockOwner(client,ownerId);
   let rows,expected;
   if(stage){
     const id=crypto.randomUUID(),row={id,user_id:ownerId,label:input[0],address:input[1],entry_instructions:input[2],private_notes:input[5]};
     expected=row;
     const encrypted=seal(row,env);
     const values=[ownerId,...input,id,...STORAGE.map(f=>encrypted[f])];
     ({rows}=await client.query(`INSERT INTO ${TABLE}
       (user_id,label,address,entry_instructions,is_default,entry_preset,private_notes,shared_with_household,id,${STORAGE.join(',')})
       VALUES (${values.map((_,i)=>'$'+(i+1)).join(',')}) RETURNING ${read?OWNER_STRICT:OWNER_DUAL}`,values));
   }else{
     ({rows}=await client.query(`INSERT INTO ${TABLE}
       (user_id,label,address,entry_instructions,is_default,entry_preset,private_notes,shared_with_household)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING ${OWNER_LEGACY}`,[ownerId,...input]));
   }
   ensure(rows?.length===1);
   if(stage){const verified=unseal(rows[0],{env});ensure(ALL.every(f=>verified[f]===expected[f]));if(!read)legacyProof(rows[0],env);}
   const out=present(rows[0],{read,env});
   if(input[3]===true)await client.query(`UPDATE ${TABLE} SET is_default=false WHERE user_id=$1 AND id<>$2`,[ownerId,out.id]);
   return out;
 },'create_saved_location');
}
async function update(db,id,ownerId,input,{stage=STAGE_SAVED_LOCATIONS,read=READ_SAVED_LOCATIONS,env=process.env}={}){
 ensure(!read||stage);
 return withTransaction(db,async client=>{
   await lockOwner(client,ownerId);
   let rows,expected;
   if(stage){
     const row=await currentRow(client,id,ownerId,read);
     if(!row)return null;
     const old=read?unseal(row,{env}):(legacyProof(row,env),row);
     const next={id:row.id,user_id:row.user_id,label:input[0]??old.label,address:input[1]??old.address,entry_instructions:input[2]??old.entry_instructions,private_notes:input[5]??old.private_notes};
     expected=next;
     const encoded=seal(next,env);
     const values=[id,next.label,next.address,next.entry_instructions,input[3],input[4],next.private_notes,input[6],input[7],ownerId,...STORAGE.map(f=>encoded[f])];
     ({rows}=await client.query(`UPDATE ${TABLE} SET label=$2,address=$3,entry_instructions=$4,is_default=COALESCE($5,is_default),
       entry_preset=COALESCE($6,entry_preset),private_notes=$7,shared_with_household=COALESCE($8,shared_with_household),
       is_archived=COALESCE($9,is_archived),updated_at=NOW(),${STORAGE.map((f,i)=>f+'=$'+(11+i)).join(',')}
       WHERE id=$1 AND user_id=$10 RETURNING ${read?OWNER_STRICT:OWNER_DUAL}`,values));
   }else{
     ({rows}=await client.query(`UPDATE ${TABLE} SET label=COALESCE($2,label),address=COALESCE($3,address),
       entry_instructions=COALESCE($4,entry_instructions),is_default=COALESCE($5,is_default),entry_preset=COALESCE($6,entry_preset),
       private_notes=COALESCE($7,private_notes),shared_with_household=COALESCE($8,shared_with_household),is_archived=COALESCE($9,is_archived),updated_at=NOW()
       WHERE id=$1 AND user_id=$10 RETURNING ${OWNER_LEGACY}`,[id,...input,ownerId]));
   }
   if(!rows.length)return null;
   if(stage){const verified=unseal(rows[0],{env});ensure(ALL.every(f=>verified[f]===expected[f]));if(!read)legacyProof(rows[0],env);}
   const out=present(rows[0],{read,env});
   if(input[3]===true)await client.query(`UPDATE ${TABLE} SET is_default=false WHERE user_id=$1 AND id<>$2`,[ownerId,out.id]);
   return out;
 },'update_saved_location');
}
async function sweepOwned(db,{ownerId,afterId=null,limit=100,mode='verify',env=process.env}={}){
 ensure(UUID.test(String(ownerId))&&(afterId===null||UUID.test(String(afterId)))&&Number.isSafeInteger(limit)&&limit>=1&&limit<=500&&['verify','apply','rotate'].includes(mode));
 const key=activeKey(env);
 async function run(client){
   // Bounded owner lock and immutable exact owner/id scope. All canonical
   // writers acquire the same owner then row lock; no concurrent overwrite.
   if(mode!=='verify')await lockOwner(client,ownerId);
   const {rows}=await client.query(`SELECT id,user_id,${ALL.join(',')},${STORAGE.join(',')}
     FROM ${TABLE} WHERE user_id=$1 AND ($2::uuid IS NULL OR id>$2::uuid)
     ORDER BY id LIMIT $3 ${mode==='verify'?'':'FOR UPDATE'}`,[ownerId,afterId,limit]);
   const report={checked:rows.length,missing:0,invalid:0,retired:0,active:0,updated:0,activeKeyId:key,
     complete:rows.length<limit,nextId:rows.length===limit?rows.at(-1).id:null};
   for(const row of rows){
     let missing,retired;
     try{
       legacyProof(row,env);
       missing=row.location_encryption_version==null;
       retired=!missing&&ENCRYPTED.some(f=>row[f]!==null&&cleanCipher(row[f],env)!==key);
     }catch{report.invalid++;continue;}
     if(missing)report.missing++;else if(retired)report.retired++;else report.active++;
     if((mode==='apply'&&missing)||(mode==='rotate'&&retired)){
       const encrypted=seal(row,env);
       const changed=await client.query(`UPDATE ${TABLE} SET ${STORAGE.map((f,i)=>f+'=$'+(3+i)).join(',')}
         WHERE id=$1 AND user_id=$2 RETURNING ${OWNER_DUAL}`,[row.id,ownerId,...STORAGE.map(f=>encrypted[f])]);
       ensure(changed.rows.length===1);legacyProof(changed.rows[0],env);ensure(ALL.every(f=>changed.rows[0][f]===row[f]));report.updated++;
     }
   }
   return report;
 }
 if(mode!=='verify')return withTransaction(db,run,'saved_location_owner_sweep');
 const client=await db.connect();
 try{await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');const report=await run(client);await client.query('COMMIT');return report;}
 catch(err){await client.query('ROLLBACK').catch(()=>{});throw err;}
 finally{client.release();}
}
async function ownerSweep(db,options){if(!OWNER_SAVED_LOCATION_SWEEP)throw fail();return sweepOwned(db,options);}
module.exports={STAGE_SAVED_LOCATIONS,READ_SAVED_LOCATIONS,OWNER_SAVED_LOCATION_SWEEP,
 projection,present,create:(db,owner,input)=>create(db,owner,input),update:(db,id,owner,input)=>update(db,id,owner,input),ownerSweep,
 ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({seal,unseal,legacyProof,sweepOwned,create,update})}:{})};
