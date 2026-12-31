'use strict';
const { encryptValue,decryptValue,loadKeyring,bootstrapKeyId,deriveBootstrapDek,classifyCiphertext }=require('../utils/encryptionKeyring');
const activation=require('./careerOfferCompensationActivation');
const TABLE='career_offer_compensation_private';
const FIELDS=Object.freeze(['compensation','pay_cents','snapshot_pay']);
const CIPHERS=Object.freeze(FIELDS.map(f=>f+'_encrypted'));
const SAFE_COLUMNS=Object.freeze('id application_id title currency_code compensation_period start_date expires_at team_role status created_by created_at decided_at location_id job_role_code pay_period outside_posted_range_reason first_shift conditions employer_model above_range above_range_approved_by above_range_approved_at letter_storage_key is_conditional expiry_warned_at withdrawn_reason'.split(' '));
function unavailable(){return Error('Career offer compensation encryption unavailable');}
function exactInt(value,min,max){
 if(typeof value!=='string'&&typeof value!=='bigint'&&!(typeof value==='number'&&Number.isSafeInteger(value)))throw unavailable();
 if(!/^-?\d+$/.test(String(value)))throw unavailable();
 const n=BigInt(value);if(n<min||n>max)throw unavailable();return n.toString();
}
const exactId=v=>exactInt(v,-9223372036854775808n,9223372036854775807n);
function value(field,raw){
 if(field==='compensation'){
   if(raw===null)return null;
   if(typeof raw!=='string'||!(/^-?(?:0|[1-9]\d{0,9})\.\d{2}$/).test(raw)||raw==='-0.00')throw unavailable();
   return raw;
 }
 if(field==='pay_cents')return raw===null?null:exactInt(raw,0n,9223372036854775807n);
 if(field!=='snapshot_pay'||!raw||typeof raw!=='object'||Array.isArray(raw))throw unavailable();
 // SQL NULL, JSON null, a missing key, explicit null, and exact integer
 // values are all independently authenticated. Malformed legacy shapes
 // remain unresolved rather than being silently normalized.
 if(['sql-null','json-null','missing','null'].includes(raw.kind)&&Object.keys(raw).length===1)return {kind:raw.kind};
 if(raw.kind==='number'&&Object.keys(raw).length===2&&typeof raw.value==='number'&&Number.isSafeInteger(raw.value)&&!Object.is(raw.value,-0))return {kind:'number',value:raw.value};
 throw unavailable();
}
function snapshotState(row){
 const shape=row.source_snapshot_shape;
 if(shape===null)return {kind:'sql-null'};
 if(shape==='null')return {kind:'json-null'};
 if(shape!=='object')throw unavailable();
 if(row.source_snapshot_pay_shape===null)return {kind:'missing'};
 if(row.source_snapshot_pay_shape==='null')return {kind:'null'};
 if(row.source_snapshot_pay_shape!=='number'||typeof row.source_snapshot_pay_text!=='string'||!(/^-?\d+(?:\.0+)?$/).test(row.source_snapshot_pay_text))throw unavailable();
 const n=Number(row.source_snapshot_pay_text);
 return value('snapshot_pay',{kind:'number',value:n});
}
function binding(row,field){
 if(!FIELDS.includes(field))throw unavailable();
 return {purpose:'payroll',table:TABLE,column:field+'_encrypted',rowId:exactId(row.application_id)+':'+exactId(row.id)};
}
function explicitRing(env){
 let ring;try{ring=loadKeyring(env);}catch{throw unavailable();}
 const active=ring.activeByPurpose.get('payroll');
 if(ring.mode!=='explicit-wrapped'||ring.kekSource!=='OXSTEED_KEK'||!active||active.keyId.includes('bootstrap'))throw unavailable();
 const kek=Buffer.from(env.OXSTEED_KEK.trim(),'hex'),legacy=env.ENCRYPTION_KEY?(/^[0-9a-f]{64}$/i.test(env.ENCRYPTION_KEY.trim())?Buffer.from(env.ENCRYPTION_KEY.trim(),'hex'):null):null;
 if((env.ENCRYPTION_KEY&&!legacy)||(legacy&&legacy.equals(kek))||active.dek.equals(kek)||active.dek.equals(deriveBootstrapDek(kek,'payroll'))||
    (legacy&&(active.dek.equals(legacy)||active.dek.equals(deriveBootstrapDek(legacy,'payroll')))))throw unavailable();
 const distinct=new Set();for(const entry of ring.keys.values()){const hex=entry.dek.toString('hex');if(distinct.has(hex))throw unavailable();distinct.add(hex);}
 return {ring,active};
}
function encode(row,field,raw,env=process.env){
 try{
   const {active}=explicitRing(env);
   const cipher=encryptValue(JSON.stringify(value(field,raw)),binding(row,field),env);
   if(!cipher.startsWith('v2.'+active.keyId+'.'))throw unavailable();
   return cipher;
 }catch{throw unavailable();}
}
function decode(row,field,env=process.env){
 try{
   const cipher=row[field+'_encrypted'];
   if(typeof cipher!=='string'||Buffer.byteLength(cipher,'utf8')>2048||!cipher.startsWith('v2.'))throw unavailable();
   const p=cipher.split('.');
   const canonical=(part,len)=>typeof part==='string'&&part.length&&/^[A-Za-z0-9_-]+$/.test(part)&&Buffer.from(part,'base64url').toString('base64url')===part&&(len===undefined||Buffer.from(part,'base64url').length===len);
   if(p.length!==5||p[1]===bootstrapKeyId('payroll')||!canonical(p[2],12)||!canonical(p[3])||!canonical(p[4],16))throw unavailable();
   const text=decryptValue(cipher,binding(row,field),env),plain=value(field,JSON.parse(text));
   if(JSON.stringify(plain)!==text)throw unavailable();
   return plain;
 }catch{throw unavailable();}
}
function requireKeys(env=process.env){
 const {ring,active}=explicitRing(env);
 const probe={id:'9223372036854775807',application_id:'9007199254740993'};
 for(const field of FIELDS){
   const v=field==='snapshot_pay'?{kind:'sql-null'}:null,c=encode(probe,field,v,env);
   if(!c.startsWith('v2.'+active.keyId+'.')||JSON.stringify(decode({...probe,[field+'_encrypted']:c},field,env))!==JSON.stringify(v))throw unavailable();
 }
 return {keyringMode:ring.mode,kekSource:ring.kekSource,activePayrollKeyId:active.keyId,retiredPayrollKeyIds:[...ring.keys.values()].filter(k=>k.purpose==='payroll'&&k.status==='retired').map(k=>k.keyId).sort()};
}
const join=(alias='of')=>'LEFT JOIN '+TABLE+' ocp ON ocp.offer_id='+alias+'.id';
const shadowProjection='ocp.offer_id AS compensation_offer_id, '+CIPHERS.map(f=>'ocp.'+f).join(', ');
const sourceSnapshot=(a)=>`jsonb_typeof(${a}.accepted_terms_snapshot) AS source_snapshot_shape,
 jsonb_typeof(${a}.accepted_terms_snapshot->'pay_cents') AS source_snapshot_pay_shape,
 ${a}.accepted_terms_snapshot->>'pay_cents' AS source_snapshot_pay_text`;
const snapshotProjection=a=>`jsonb_typeof(${a}.accepted_terms_snapshot) AS compensation_snapshot_shape,
 CASE WHEN jsonb_typeof(${a}.accepted_terms_snapshot)='object' THEN ${a}.accepted_terms_snapshot-'pay_cents' ELSE NULL END AS compensation_snapshot_rest`;
const readProjection=a=>SAFE_COLUMNS.map(c=>a+'.'+c).join(', ')+', '+snapshotProjection(a)+', '+shadowProjection;
const legacyProjection=a=>`${a}.id,${a}.application_id,${a}.compensation::text AS compensation,${a}.pay_cents::text AS pay_cents,${a}.currency_code,${a}.pay_period,${a}.compensation_period,${a}.accepted_terms_snapshot::text AS source_snapshot_raw,`+sourceSnapshot(a)+', '+shadowProjection;
function readStrict(row,env=process.env,{requireCurrent=true}={}){
 const {activePayrollKeyId}=requireKeys(env);
 if(row.compensation_offer_id==null||exactId(row.compensation_offer_id)!==exactId(row.id))throw unavailable();
 if(requireCurrent&&FIELDS.some(f=>classifyCiphertext(row[f+'_encrypted']).keyId!==activePayrollKeyId))throw unavailable();
 return Object.fromEntries(FIELDS.map(f=>[f,decode(row,f,env)]));
}
function sourceValues(row){
 return {compensation:value('compensation',row.compensation),pay_cents:value('pay_cents',row.pay_cents),snapshot_pay:snapshotState(row)};
}
function validatePrior(row,{strict=false,requireCurrent=strict,env=process.env}={}){
 const legacy=sourceValues(row);
 if(row.compensation_offer_id==null){
   if(strict||CIPHERS.some(f=>row[f]!=null))throw unavailable();
   return legacy;
 }
 const actual=readStrict(row,env,{requireCurrent});
 for(const field of FIELDS)if(JSON.stringify(actual[field])!==JSON.stringify(legacy[field]))throw unavailable();
 return actual;
}
function restoreSnapshot(row,v){
 const shape=row.compensation_snapshot_shape,rest=row.compensation_snapshot_rest;
 if(['sql-null','json-null'].includes(v.kind)){
   if(shape!==(v.kind==='sql-null'?null:'null')||rest!==null)throw unavailable();
   return null;
 }
 if(shape!=='object'||!rest||typeof rest!=='object'||Array.isArray(rest)||Object.hasOwn(rest,'pay_cents'))throw unavailable();
 if(v.kind==='missing')return rest;
 return {...rest,pay_cents:v.kind==='null'?null:v.value};
}
function strip(row){
 const {compensation_offer_id,compensation_encrypted,pay_cents_encrypted,snapshot_pay_encrypted,compensation_snapshot_shape,compensation_snapshot_rest,...safe}=row;
 return safe;
}
function hydrate(row,{env=process.env,kind='full'}={}){
 const values=readStrict(row,env),safe=strip(row);
 if(kind==='full')return {...safe,compensation:values.compensation,pay_cents:values.pay_cents,accepted_terms_snapshot:restoreSnapshot(row,values.snapshot_pay)};
 if(kind==='snapshot')return {...safe,pay_cents:values.pay_cents,accepted_terms_snapshot:restoreSnapshot(row,values.snapshot_pay)};
 if(kind==='pay')return {...safe,pay_cents:values.pay_cents};
 if(kind==='jsonPay'){
   const pay=values.pay_cents===null?null:Number(values.pay_cents);
   if(pay!==null&&!Number.isSafeInteger(pay))throw unavailable();
   return {...safe,pay_cents:pay};
 }
 throw unavailable();
}
function createMode({dualWrite=false,strictRead=false}={}){
 if(strictRead&&!dualWrite)throw unavailable();
 return Object.freeze({dualWrite,strictRead,
   preflight(env=process.env){if(dualWrite||strictRead)requireKeys(env);},
   columns:a=>strictRead?readProjection(a):a+'.*',
   join:a=>strictRead?join(a):'',
   returning:strictRead?'id,application_id':'*',
   hydrate:(row,options)=>strictRead&&row?hydrate(row,options):row,
 });
}
const mode=createMode(activation);
async function lockedSource(db,id,appId){
 const {rows:[row]}=await db.query(`SELECT ${legacyProjection('of')} FROM career_offers of ${join('of')} WHERE of.id=$1 AND of.application_id=$2 FOR UPDATE OF of`,[id,appId]);
 if(!row||exactId(row.id)!==exactId(id)||exactId(row.application_id)!==exactId(appId))throw unavailable();
 return row;
}
async function validateLockedPrior(db,id,appId,env=process.env){
 if(!mode.dualWrite)return;
 mode.preflight(env);
 return validatePrior(await lockedSource(db,id,appId),{strict:mode.strictRead,env});
}
async function writeActual(db,id,appId,env=process.env){
 if(!mode.dualWrite)return;
 mode.preflight(env);
 const row=await lockedSource(db,id,appId),values=validatePrior(row,{env}),ciphers=FIELDS.map(f=>encode(row,f,values[f],env));
 await db.query(`INSERT INTO ${TABLE}(offer_id,${CIPHERS.join(',')}) VALUES($1,$2,$3,$4)
 ON CONFLICT(offer_id) DO UPDATE SET ${CIPHERS.map(f=>f+'=EXCLUDED.'+f).join(',')}`,[id,...ciphers]);
}
async function readAfter(db,row,env=process.env){
 if(!mode.strictRead)return row;
 const {rows:[fresh]}=await db.query(`SELECT ${readProjection('of')} FROM career_offers of ${join('of')} WHERE of.id=$1 AND of.application_id=$2`,[row.id,row.application_id]);
 if(!fresh)throw unavailable();
 return hydrate(fresh,{env});
}
module.exports={TABLE,FIELDS,CIPHERS,SAFE_COLUMNS,exactId,value,binding,encode,decode,requireKeys,join,shadowProjection,sourceSnapshot,snapshotProjection,legacyProjection,readProjection,readStrict,validatePrior,lockedSource,createMode,mode,hydrate,validateLockedPrior,writeActual,readAfter,classifyCiphertext};
