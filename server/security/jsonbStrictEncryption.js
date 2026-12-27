'use strict';

// New opt-in strict format only. Existing legacy JSONB writers/readers are
// deliberately not changed: each family requires its own staged migration.
const {types:{isProxy}}=require('node:util');
const {encryptValue,decryptValue,loadKeyring,bootstrapKeyId}=require('../utils/encryptionKeyring');
const {classifyJsonbKey}=require('./jsonbClassification');
const MARKER='$encPath';
const RESERVED=new Set([MARKER,'$enc','$encJson','__proto__','constructor','prototype']);
const ID=/^[a-z_][a-z0-9_]*$/;
const TABLE=/^[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*$/;
const MAX_DEPTH=64,MAX_NODES=100000;
const safeErrors=new WeakSet();
function gateError(reason){
 const error=new Error('JSONB write blocked by classification gate: '+reason);
 error.code='JSONB_CLASSIFICATION_GATE';
 safeErrors.add(error);return error;
}
// A transparent/mutable Proxy can pass reflective shape checks and later
// serialize different data. Node's intrinsic test invokes no proxy traps,
// including for revoked proxies. Always reject before reflection.
function rejectProxy(value){
 if(isProxy(value))throw gateError('proxy values are not permitted');
}
function validString(value){
 return typeof value==='string'&&!value.includes('\0')&&Buffer.from(value,'utf8').toString('utf8')===value;
}
function validateContext(context){
 rejectProxy(context);
 if(!context||typeof context!=='object'||!plainObject(context))throw gateError('exact schema-qualified table, column and row binding required');
 const copy={};
 for(const k of ['table','column','rowId']){const d=Object.getOwnPropertyDescriptor(context,k);if(!d||!d.enumerable||!Object.hasOwn(d,'value'))throw gateError('exact schema-qualified table, column and row binding required');copy[k]=d.value;}
 if(typeof copy.table!=='string'||!TABLE.test(copy.table)||
   typeof copy.column!=='string'||!ID.test(copy.column)||
   !validString(copy.rowId)||copy.rowId.trim()===''||copy.rowId.length>2048)throw gateError('exact schema-qualified table, column and row binding required');
 return copy;
}
function validateKey(key){
 if(!validString(key)||!key.length||/[.\[\]\u0000-\u001f\u007f]/u.test(key)||RESERVED.has(key))throw gateError('ambiguous or reserved JSONB key');
}
function validateSegments(segments){
 rejectProxy(segments);
 if(!Array.isArray(segments)||Object.getPrototypeOf(segments)!==Array.prototype||!segments.length||segments.length>MAX_DEPTH||Reflect.ownKeys(segments).length!==segments.length+1)throw gateError('invalid typed JSONB path');
 const canonical=[];
 for(let i=0;i<segments.length;i++){
   const segment=descriptorValue(segments,String(i));
   rejectProxy(segment);
   if(!Array.isArray(segment)||Object.getPrototypeOf(segment)!==Array.prototype||segment.length!==2||Reflect.ownKeys(segment).length!==3)throw gateError('invalid typed JSONB path');
   const kind=descriptorValue(segment,'0'),part=descriptorValue(segment,'1');
   if(kind==='key')validateKey(part);
   else if(kind!=='index'||!Number.isSafeInteger(part)||part<0||Object.is(part,-0))throw gateError('invalid typed JSONB path');
   canonical.push([kind,part]);
 }
 if(canonical.at(-1)[0]!=='key')throw gateError('encrypted JSONB occurrence must end in a key');
 return canonical;
}

const b64=value=>Buffer.from(value,'utf8').toString('base64url');
// AAD components cannot alias across the keyring's delimiters. Table/column
// are static SQL identifiers; both exact typed path and original row string
// are encoded. No dot/bracket concat, numeric coercion or path wildcard.
function contextForJsonbPath(context,segments){
 return safeCall(()=>{
   const exact=validateContext(context),canonical=validateSegments(segments);
   return {purpose:'jsonb',table:exact.table,column:exact.column+':typed-path-v1:'+b64(JSON.stringify(canonical)),
     rowId:'typed-row-v1:'+b64(exact.rowId)};
 });
}
function requireExplicitJsonbKey(env){
 rejectProxy(env);
 let ring;
 try{ring=loadKeyring(env);}catch{throw gateError('explicit wrapped JSONB key unavailable');}
 const active=ring.activeByPurpose.get('jsonb');
 if(ring.mode!=='explicit-wrapped'||ring.kekSource!=='OXSTEED_KEK'||!active||active.keyId===bootstrapKeyId('jsonb'))throw gateError('explicit wrapped JSONB key unavailable');
 return active;
}
function canonicalSegment(part,length){
 if(typeof part!=='string'||!part.length||!/^[A-Za-z0-9_-]+$/.test(part))return false;
 const bytes=Buffer.from(part,'base64url');
 return bytes.toString('base64url')===part&&(length===undefined||bytes.length===length);
}
function validateEnvelope(cipher){
 if(typeof cipher!=='string')throw gateError('authenticated v2 JSONB value required');
 const p=cipher.split('.');
 if(p.length!==5||p[0]!=='v2'||!p[1]||p[1]===bootstrapKeyId('jsonb')||
    !canonicalSegment(p[2],12)||!canonicalSegment(p[3])||!canonicalSegment(p[4],16))throw gateError('authenticated v2 JSONB value required');
}
function plainObject(node){
 rejectProxy(node);
 const proto=Object.getPrototypeOf(node);return proto===Object.prototype||proto===null;
}
function descriptorValue(node,key){
 rejectProxy(node);
 const d=Object.getOwnPropertyDescriptor(node,key);
 if(!d||!d.enumerable||!Object.hasOwn(d,'value'))throw gateError('non-JSON object member');
 return d.value;
}
function keysOf(node){
 if(!plainObject(node))throw gateError('non-JSON object');
 const keys=Reflect.ownKeys(node);
 if(keys.some(key=>typeof key!=='string'))throw gateError('non-JSON object member');
 return keys;
}
function isMarker(node){
 rejectProxy(node);
 if(!node||typeof node!=='object'||Array.isArray(node))return false;
 return keysOf(node).includes(MARKER);
}
function unwrapMarker(node,context,path,env,ensureKey){
 if(!isMarker(node)||keysOf(node).length!==1)throw gateError('S2/S3 value must be encrypted per value');
 const cipher=descriptorValue(node,MARKER);
 validateEnvelope(cipher);ensureKey();
 try{
   const text=decryptValue(cipher,contextForJsonbPath(context,path),env);
   const value=JSON.parse(text);
   if(JSON.stringify(value)!==text)throw gateError('invalid typed payload encoding');
   return value;
 }catch{throw gateError('JSONB ciphertext authentication or typed decoding failed');}
}
function wrapMarker(value,context,path,env,ensureKey){
 ensureKey();
 let cipher;try{cipher=encryptValue(JSON.stringify(value),contextForJsonbPath(context,path),env);}
 catch{throw gateError('JSONB encryption failed');}
 validateEnvelope(cipher);
 return {[MARKER]:cipher};
}
function primitive(node){
 if(node===null||typeof node==='boolean'||validString(node))return node;
 if(typeof node==='number'&&Number.isFinite(node)&&!Object.is(node,-0)&&(!Number.isInteger(node)||Number.isSafeInteger(node)))return node;
 throw gateError('non-JSON or inexact scalar');
}
function transform(value,context,env,mode){
 // No key inspection for payloads containing exclusively classified
 // operational fields. Context and explicit keys are mandatory at the
 // first encrypted occurrence, even on verify/decode.
 let keyChecked=false;
 const ensureKey=()=>{if(!keyChecked){context=validateContext(context);requireExplicitJsonbKey(env);keyChecked=true;}};
 let nodes=0;const active=new Set();
 function walk(node,path,classified=false){
   rejectProxy(node);
   if(path.length>MAX_DEPTH||++nodes>MAX_NODES)throw gateError('JSONB structure exceeds strict limits');
   if(node===null||typeof node!=='object'){
     if(!classified)throw gateError('unclassified root JSONB scalar');
     return primitive(node);
   }
   if(active.has(node))throw gateError('cyclic JSONB value');
   active.add(node);
   try{
     if(Array.isArray(node)){
       if(Object.getPrototypeOf(node)!==Array.prototype)throw gateError('non-JSON array prototype');
       const keys=Reflect.ownKeys(node);
       if(keys.length!==node.length+1||node.length>MAX_NODES)throw gateError('sparse or non-JSON array');
       const out=[];
       for(let i=0;i<node.length;i++)out.push(walk(descriptorValue(node,String(i)),[...path,['index',i]],classified));
       return out;
     }
     const out={};
     for(const key of keysOf(node)){
       validateKey(key);
       const child=descriptorValue(node,key),childPath=[...path,['key',key]];
       const {class:cls,protection}=classifyJsonbKey(key);
       if(cls==='S1'){
         // Names like token_hash or card_last4 alone do not certify a
         // digest/truncation. No unreviewed secret-bearing value accepted.
         throw gateError(protection==='never-stored'?'S1 secret key must never be stored':'S1 digest/last4 lacks reviewed proof');
       }
       if(cls==='UNCLASSIFIED')throw gateError('unclassified JSONB key (fail closed)');
       if(cls==='S2'||cls==='S3'){
         if(mode==='encrypt'){
           // Authenticate each nested sensitive occurrence independently.
           // The outer value (including containers) is typed and opaque.
           out[key]=wrapMarker(walk(child,childPath,true),context,childPath,env,ensureKey);
         }else{
           const decrypted=unwrapMarker(child,context,childPath,env,ensureKey);
           out[key]=walk(decrypted,childPath,true);
         }
       }else out[key]=walk(child,childPath,true);
     }
     return out;
   }finally{active.delete(node);}
 }
 return walk(value,[]);
}
function ensureNoDeclarations(options){
 rejectProxy(options);
 if(options&&Object.hasOwn(options,'encryptedPaths'))throw gateError('encrypted path declarations are not authentication');
}
// Do not let arbitrary object/proxy or crypto implementation errors leak
// caller-controlled values or key identifiers into logs.
function safeCall(fn){
 try{return fn();}catch(error){if(error&&typeof error==='object'&&safeErrors.has(error))throw error;throw gateError('invalid JSONB input or cryptographic state');}
}
function assertStrictJsonbWriteAllowed(value,context={},env=process.env){
 return safeCall(()=>{ensureNoDeclarations(context);transform(value,context,env,'verify');return true;});
}
function encryptStrictJsonbPayload(value,context,env=process.env){
 return safeCall(()=>{
   ensureNoDeclarations(context);const exact=validateContext(context);
   const stored=transform(value,exact,env,'encrypt');
   assertStrictJsonbWriteAllowed(stored,exact,env);
   return stored;
 });
}
function decryptStrictJsonbPayload(value,context,env=process.env){
 return safeCall(()=>{ensureNoDeclarations(context);const exact=validateContext(context);return transform(value,exact,env,'verify');});
}
module.exports={MARKER,contextForJsonbPath,assertStrictJsonbWriteAllowed,encryptStrictJsonbPayload,decryptStrictJsonbPayload};
