'use strict';
const {encryptValue,decryptValue,loadKeyring,bootstrapKeyId,classifyCiphertext}=require('../utils/encryptionKeyring');
const activation=require('./creditSavedMethodBankActivation');
const TABLE='credit_saved_method_bank_private',CIPHER='bank_name_encrypted';
function unavailable(){return Error('Saved payment method display encryption unavailable');}
function exactId(raw){
 if(typeof raw!=='string'&&typeof raw!=='bigint'&&!(typeof raw==='number'&&Number.isSafeInteger(raw)))throw unavailable();
 if(!/^-?\d+$/.test(String(raw)))throw unavailable();
 const n=BigInt(raw);if(n< -9223372036854775808n||n>9223372036854775807n)throw unavailable();return n.toString();
}
function exactUser(raw){
 if(typeof raw!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw))throw unavailable();
 return raw.toLowerCase();
}
function binding(row){return {purpose:'payout',table:TABLE,column:CIPHER,rowId:exactUser(row.user_id)+':'+exactId(row.id)};}
function value(raw){
 // PostgreSQL VARCHAR(120) counts characters, not JS code units. Preserve
 // exact historical null, empty, case, whitespace and Unicode.
 if(raw===null)return null;
 if(typeof raw!=='string'||[...raw].length>120||raw.includes('\0')||Buffer.from(raw,'utf8').toString('utf8')!==raw)throw unavailable();
 return raw;
}
function encode(row,raw,env=process.env){
 try{return encryptValue(JSON.stringify(value(raw)),binding(row),env);}catch{throw unavailable();}
}
function decode(row,env=process.env){
 try{
   const cipher=row[CIPHER];
   if(typeof cipher!=='string'||!cipher.startsWith('v2.'))throw unavailable();
   const parts=cipher.split('.');
   const canonical=(part,len)=>typeof part==='string'&&part.length&&/^[A-Za-z0-9_-]+$/.test(part)&&Buffer.from(part,'base64url').toString('base64url')===part&&(len===undefined||Buffer.from(part,'base64url').length===len);
   if(parts.length!==5||parts[1]===bootstrapKeyId('payout')||!canonical(parts[2],12)||!canonical(parts[3])||!canonical(parts[4],16))throw unavailable();
   const text=decryptValue(cipher,binding(row),env),plain=value(JSON.parse(text));
   if(JSON.stringify(plain)!==text)throw unavailable();return plain;
 }catch{throw unavailable();}
}
function requireKeys(env=process.env){
 let ring;try{ring=loadKeyring(env);}catch{throw unavailable();}
 const active=ring.activeByPurpose.get('payout');
 if(ring.mode!=='explicit-wrapped'||ring.kekSource!=='OXSTEED_KEK'||!active||active.keyId===bootstrapKeyId('payout'))throw unavailable();
 const probe={id:'9223372036854775807',user_id:'00000000-0000-4000-8000-000000000001'};
 const cipher=encode(probe,null,env);
 if(!cipher.startsWith('v2.'+active.keyId+'.')||decode({...probe,[CIPHER]:cipher},env)!==null)throw unavailable();
 return {keyringMode:ring.mode,kekSource:ring.kekSource,activePayoutKeyId:active.keyId,retiredPayoutKeyIds:[...ring.keys.values()].filter(k=>k.purpose==='payout'&&k.status==='retired').map(k=>k.keyId).sort()};
}
const join=alias=>'LEFT JOIN '+TABLE+' bp ON bp.method_id='+alias+'.id';
const projection='bp.method_id AS bank_method_id,bp.bank_name_encrypted';
function readStrict(row,env=process.env){
 requireKeys(env);
 if(row.bank_method_id==null||exactId(row.bank_method_id)!==exactId(row.id))throw unavailable();
 return decode(row,env);
}
function validatePrior(row,{strict=false,env=process.env}={}){
 const legacy=value(row.bank_name);
 if(row.bank_method_id==null){
   if(strict||row[CIPHER]!=null)throw unavailable();
   return legacy;
 }
 const actual=readStrict(row,env);if(actual!==legacy)throw unavailable();return actual;
}
function createMode({dualWrite=false,strictRead=false}={}){
 if(strictRead&&!dualWrite)throw unavailable();
 return Object.freeze({dualWrite,strictRead,
   preflight(env=process.env){if(dualWrite||strictRead)requireKeys(env);},
   listColumns:strictRead?'m.id,m.user_id,m.method_type,m.brand,m.last4,m.exp_month,m.exp_year,m.created_at,'+projection:'*',
   listJoin:strictRead?join('m'):'',
   chargeColumns:strictRead?'id,user_id,stripe_customer_id,stripe_payment_method_id,method_type,stripe_mandate_id':'*',
   removeColumns:strictRead?'stripe_payment_method_id':'*',
   display(row,env=process.env){
     if(!strictRead)return row;
     const {bank_method_id,bank_name_encrypted,...safe}=row;
     safe.bank_name=readStrict(row,env);return safe;
   }
 });
}
const mode=createMode(activation);
// Caller already holds the exact new/locked existing same-owner row.
// Do not copy ciphertext across rows or replace a previously authenticated
// unchanged sidecar on idempotent restore.
async function stageRow(client,row,prior=null,env=process.env){
 if(!mode.dualWrite)throw unavailable();
 mode.preflight(env);
 const bank=value(row.bank_name);
 if(prior&&prior.bank_method_id!=null){
   if(exactId(row.id)!==exactId(prior.id)||exactUser(row.user_id)!==exactUser(prior.user_id)||bank!==validatePrior(prior,{strict:true,env}))throw unavailable();
   return {...row,bank_method_id:prior.bank_method_id,bank_name_encrypted:prior.bank_name_encrypted};
 }
 const cipher=encode(row,bank,env);
 const {rows:[stored]}=await client.query(
   'INSERT INTO '+TABLE+' (method_id,bank_name_encrypted) VALUES($1,$2) RETURNING method_id AS bank_method_id,bank_name_encrypted',
   [row.id,cipher]);
 if(!stored||exactId(stored.bank_method_id)!==exactId(row.id)||decode({...row,...stored},env)!==bank)throw unavailable();
 return {...row,...stored};
}
module.exports={TABLE,CIPHER,exactId,exactUser,binding,value,encode,decode,requireKeys,join,projection,readStrict,validatePrior,createMode,mode,stageRow,classifyCiphertext};
