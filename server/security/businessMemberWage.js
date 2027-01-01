'use strict';
const {encryptValue,decryptValue,loadKeyring,bootstrapKeyId,deriveBootstrapDek,PURPOSES,classifyCiphertext}=require('../utils/encryptionKeyring');
const activation=require('./businessMemberWageActivation');
const TABLE='business_member_wage_private';
const FIELDS=Object.freeze(['hourly_wage_cents','pay_rate_cents']);
const CIPHERS=Object.freeze(FIELDS.map(f=>f+'_encrypted'));
function unavailable(){return Error('Business membership wage encryption unavailable');}
function integer(value,min,max){
 if(typeof value!=='string'&&typeof value!=='bigint'&&!(typeof value==='number'&&Number.isSafeInteger(value)))throw unavailable();
 if(!/^-?\d+$/.test(String(value)))throw unavailable();
 const n=BigInt(value);if(n<min||n>max)throw unavailable();return n.toString();
}
const exactMember=v=>integer(v,-9223372036854775808n,9223372036854775807n);
const exactBusiness=v=>integer(v,-2147483648n,2147483647n);
function value(raw){
 if(raw===null)return null;
 // Canonical PostgreSQL INTEGER is exactly representable as a JS Number.
 // Do not treat null, zero, whitespace, or a decimal as interchangeable.
 if(typeof raw!=='number'||!Number.isInteger(raw)||raw<0||raw>2147483647||Object.is(raw,-0))throw unavailable();
 return raw;
}
function binding(row,field){
 if(!FIELDS.includes(field))throw unavailable();
 return {purpose:'payroll',table:TABLE,column:field+'_encrypted',rowId:exactBusiness(row.business_id)+':'+exactMember(row.id)};
}
function encode(row,field,raw,env=process.env){
 try{return encryptValue(JSON.stringify(value(raw)),binding(row,field),env);}catch{throw unavailable();}
}
function decode(row,field,env=process.env){
 try{
   const cipher=row[field+'_encrypted'];
   if(typeof cipher!=='string'||!cipher.startsWith('v2.'))throw unavailable();
   const parts=cipher.split('.');
   const canonical=(part,len)=>typeof part==='string'&&part.length&&/^[A-Za-z0-9_-]+$/.test(part)&&Buffer.from(part,'base64url').toString('base64url')===part&&(len===undefined||Buffer.from(part,'base64url').length===len);
   if(parts.length!==5||parts[1]===bootstrapKeyId('payroll')||!canonical(parts[2],12)||!canonical(parts[3])||!canonical(parts[4],16))throw unavailable();
   const text=decryptValue(cipher,binding(row,field),env),plain=value(JSON.parse(text));
   if(JSON.stringify(plain)!==text)throw unavailable();
   return plain;
 }catch{throw unavailable();}
}
function requireKeys(env=process.env){
 let ring;try{ring=loadKeyring(env);}catch{throw unavailable();}
 const active=ring.activeByPurpose.get('payroll');
 if(ring.mode!=='explicit-wrapped'||ring.kekSource!=='OXSTEED_KEK'||!active||active.keyId.includes('bootstrap'))throw unavailable();
 try{
   const roots=[env.OXSTEED_KEK,env.ENCRYPTION_KEY].filter(Boolean).map(v=>{
     if(typeof v!=='string'||!/^[0-9a-f]{64}$/i.test(v.trim()))throw unavailable();
     return Buffer.from(v.trim(),'hex');
   });
   if(roots.length>1&&roots[0].equals(roots[1]))throw unavailable();
   const distinct=new Set();
   for(const entry of ring.keys.values()){
     const hex=entry.dek.toString('hex');
     if(distinct.has(hex)||roots.some(root=>root.equals(entry.dek)))throw unavailable();
     distinct.add(hex);
   }
   if(roots.some(root=>PURPOSES.some(p=>deriveBootstrapDek(root,p).equals(active.dek))))throw unavailable();
 }catch{throw unavailable();}
 const probe={id:'9223372036854775807',business_id:1};
 for(const field of FIELDS){
   const cipher=encode(probe,field,null,env);
   if(!cipher.startsWith('v2.'+active.keyId+'.')||decode({...probe,[field+'_encrypted']:cipher},field,env)!==null)throw unavailable();
 }
 return {keyringMode:ring.mode,kekSource:ring.kekSource,activePayrollKeyId:active.keyId,retiredPayrollKeyIds:[...ring.keys.values()].filter(k=>k.purpose==='payroll'&&k.status==='retired').map(k=>k.keyId).sort()};
}
const join=alias=>'LEFT JOIN '+TABLE+' wp ON wp.membership_id='+alias+'.id';
const projection='wp.membership_id AS wage_membership_id, '+CIPHERS.map(f=>'wp.'+f).join(', ');
function readStrict(row,env=process.env){
 requireKeys(env);
 if(row.wage_membership_id==null||exactMember(row.wage_membership_id)!==exactMember(row.id))throw unavailable();
 return Object.fromEntries(FIELDS.map(f=>[f,decode(row,f,env)]));
}
function validatePrior(row,{strict=false,env=process.env}={}){
 const legacy=Object.fromEntries(FIELDS.map(f=>[f,value(row[f])]));
 if(row.wage_membership_id==null){
   if(strict||CIPHERS.some(f=>row[f]!=null))throw unavailable();
   return legacy;
 }
 const decrypted=readStrict(row,env);
 for(const field of FIELDS)if(decrypted[field]!==legacy[field])throw unavailable();
 return decrypted;
}
async function lockedSource(db,id,businessId){
 const {rows:[row]}=await db.query(`SELECT bm.id,bm.business_id,bm.hourly_wage_cents,bm.pay_rate_cents,${projection}
   FROM business_members bm ${join('bm')} WHERE bm.id=$1 AND bm.business_id=$2 FOR UPDATE OF bm`,[id,businessId]);
 if(!row||exactMember(row.id)!==exactMember(id)||exactBusiness(row.business_id)!==exactBusiness(businessId))throw unavailable();
 return row;
}
function createMode({dualWrite=false,strictRead=false}={}){
 if(strictRead&&!dualWrite)throw unavailable();
 return Object.freeze({dualWrite,strictRead,
   preflight(env=process.env){if(dualWrite||strictRead)requireKeys(env);},
   rosterColumns:strictRead?'bm.business_id AS wage_business_id, '+projection:'bm.pay_rate_cents',
   rosterJoin:strictRead?join('bm'):'',
   // Only the exact existing roster pay rate is restored, and only for the
   // authorized payroll viewer or the employee themself. Metadata is stripped
   // even for unauthorized readers; no new hourly field on this DTO.
   rosterRow(row,authorized,env=process.env){
     if(!strictRead)return row;
     const {wage_business_id,wage_membership_id,hourly_wage_cents_encrypted,pay_rate_cents_encrypted,...safe}=row;
     safe.pay_rate_cents=authorized?readStrict({...row,business_id:wage_business_id},env).pay_rate_cents:null;
     return safe;
   },
 });
}
const mode=createMode(activation);
async function validateLockedPrior(db,id,businessId,env=process.env){
 mode.preflight(env);
 return validatePrior(await lockedSource(db,id,businessId),{strict:mode.strictRead,env});
}
// Every canonical insert/wage update calls this one helper in the existing
// transaction. Read actual persisted cents and exact stable membership ID;
// ciphertext cannot be copied from one tenure to another.
async function writeActual(db,id,businessId,env=process.env){
 if(!mode.dualWrite)return;
 requireKeys(env);
 const row=await lockedSource(db,id,businessId);
 validatePrior(row,{env});
 const ciphers=FIELDS.map(f=>encode(row,f,row[f],env));
 await db.query(`INSERT INTO ${TABLE} (membership_id,${CIPHERS.join(',')}) VALUES ($1,$2,$3)
   ON CONFLICT (membership_id) DO UPDATE SET ${CIPHERS.map(f=>f+'=EXCLUDED.'+f).join(',')}`,[id,...ciphers]);
}
module.exports={TABLE,FIELDS,CIPHERS,exactMember,exactBusiness,value,binding,encode,decode,requireKeys,join,projection,readStrict,validatePrior,lockedSource,createMode,mode,validateLockedPrior,writeActual,classifyCiphertext};
