'use strict';
const {types:{isProxy}}=require('node:util');
const {encryptStrictJsonbPayload,decryptStrictJsonbPayload,assertStrictJsonbWriteAllowed,MARKER}=require('./jsonbStrictEncryption');
const {decryptValue,loadKeyring,bootstrapKeyId,classifyCiphertext}=require('../utils/encryptionKeyring');
const activation=require('./writingStyleGuideActivation');
const COLUMN='terms_strict_encrypted';
function fail(){return Error('Writing style guide encrypted terms unavailable');}
function integer(value,min,max){
 if(typeof value!=='string'&&typeof value!=='bigint'&&!(typeof value==='number'&&Number.isSafeInteger(value)))throw fail();
 if(!/^-?\d+$/.test(String(value)))throw fail();
 const n=BigInt(value);if(n<min||n>max)throw fail();return n.toString();
}
const exactId=value=>integer(value,-9223372036854775808n,9223372036854775807n);
const exactBusiness=value=>integer(value,-2147483648n,2147483647n);
function exactUser(value){
 if(typeof value!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value))throw fail();
 return value.toLowerCase();
}
function scope(row){return row.business_id==null?'user:'+exactUser(row.user_id):'business:'+exactBusiness(row.business_id);}
function context(row){return {table:'public.writing_style_guides',column:COLUMN,rowId:exactId(row.id)+':'+scope(row)};}
function dataMember(value,key){
 const d=Object.getOwnPropertyDescriptor(value,key);
 if(!d||!d.enumerable||!Object.hasOwn(d,'value'))throw fail();
 return d.value;
}
function plainKeys(value,expected){
 if(!value||typeof value!=='object'||isProxy(value)||Object.getPrototypeOf(value)!==Object.prototype)throw fail();
 const keys=Reflect.ownKeys(value);
 if(keys.length!==expected.length||expected.some(key=>!keys.includes(key)))throw fail();
 return expected.map(key=>dataMember(value,key));
}
function array(value,max){
 if(isProxy(value)||!Array.isArray(value)||Object.getPrototypeOf(value)!==Array.prototype||value.length>max||
    Reflect.ownKeys(value).length!==value.length+1)throw fail();
 return Array.from({length:value.length},(_,i)=>dataMember(value,String(i)));
}
function term(value){
 // Don't normalize historic valid strings: retain case/spacing, empty values,
 // and exact order. Current writer already trims/bounds values. Unsupported
 // historic shape/size, invalid code points or extra keys block owner proof.
 if(typeof value!=='string'||value.length>120||value.includes('\0')||Buffer.from(value,'utf8').toString('utf8')!==value)throw fail();
 return value;
}
function toTuples(terms){return array(terms,100).map(pair=>plainKeys(pair,['avoid','use']).map(term));}
function fromTuples(tuples){
 return array(tuples,100).map(pair=>{const items=array(pair,2);if(items.length!==2)throw fail();return {avoid:term(items[0]),use:term(items[1])};});
}
function requireKeys(env=process.env){
 let ring;try{ring=loadKeyring(env);}catch{throw fail();}
 const active=ring.activeByPurpose.get('jsonb');
 if(ring.mode!=='explicit-wrapped'||ring.kekSource!=='OXSTEED_KEK'||!active||active.keyId===bootstrapKeyId('jsonb'))throw fail();
 // Proof of the actual typed path encryption and exact domain decoding.
 const probe={id:'1',user_id:'00000000-0000-4000-8000-000000000001',business_id:null};
 const cipher=encode(probe,[],env);
 if(decode({...probe,[COLUMN]:cipher},env).length!==0||classifyCiphertext(cipher.terms[MARKER]).keyId!==active.keyId)throw fail();
 return {keyringMode:ring.mode,kekSource:ring.kekSource,activeJsonbKeyId:active.keyId,
   retiredJsonbKeyIds:[...ring.keys.values()].filter(k=>k.purpose==='jsonb'&&k.status==='retired').map(k=>k.keyId).sort()};
}
function encode(row,terms,env=process.env){
 try{return encryptStrictJsonbPayload({terms:toTuples(terms)},context(row),env);}catch{throw fail();}
}
function decode(row,env=process.env){
 try{
   const stored=row[COLUMN];
   if(!stored)throw fail();
   const [tuples]=plainKeys(decryptStrictJsonbPayload(stored,context(row),env),['terms']);
   return fromTuples(tuples);
 }catch{throw fail();}
}
function canonicalSegment(value,len){
 if(typeof value!=='string'||!value.length||!/^[A-Za-z0-9_-]+$/.test(value))return false;
 const bytes=Buffer.from(value,'base64url');return bytes.toString('base64url')===value&&(len===undefined||len===bytes.length);
}
function legacyTerms(row,env=process.env){
 // Exactly the two historical formats the sole runtime writer/reader use.
 // Bootstrap v2 legacy may be decoded under an explicitly wrapped retired
 // key for owner proof; never allow bootstrap for strict new ciphertext.
 try{
   if(Array.isArray(row.terms))return fromTuples(toTuples(row.terms));
   const [marker]=plainKeys(row.terms,['terms']),[cipher]=plainKeys(marker,['$encJson']);
   if(typeof cipher!=='string')throw fail();
   const parts=cipher.split('.');
   if(parts.length!==5||parts[0]!=='v2'||!parts[1]||!canonicalSegment(parts[2],12)||!canonicalSegment(parts[3])||!canonicalSegment(parts[4],16))throw fail();
   const text=decryptValue(cipher,{purpose:'jsonb',table:'writing_style_guides',column:'terms:terms',rowId:scope(row)},env);
   return fromTuples(toTuples(JSON.parse(text)));
 }catch{throw fail();}
}
function equalTerms(a,b){return JSON.stringify(toTuples(a))===JSON.stringify(toTuples(b));}
function validatePrior(row,{strict=false,env=process.env}={}){
 const legacy=legacyTerms(row,env);
 if(row[COLUMN]==null){if(strict)throw fail();return legacy;}
 if(!equalTerms(legacy,decode(row,env)))throw fail();
 return legacy;
}
function createMode({dualWrite=false,strictRead=false}={}){
 if(strictRead&&!dualWrite)throw fail();
 return Object.freeze({dualWrite,strictRead,projection:strictRead?COLUMN:'terms'});
}
const mode=createMode(activation);
module.exports={COLUMN,exactId,exactBusiness,exactUser,scope,context,toTuples,fromTuples,requireKeys,encode,decode,legacyTerms,equalTerms,validatePrior,createMode,mode,classifyCiphertext,MARKER};
