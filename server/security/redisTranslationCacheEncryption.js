'use strict';
// Use existing cache keys/TTL only. A pre-upgrade legacy reader returns
// raw Redis strings as translations, so all old readers must be drained
// before activating either gate. Coordinated activation/rollback is required.
const STAGE_REDIS_TRANSLATION_CACHE=false;
const READ_REDIS_TRANSLATION_CACHE=false;
const REDIS_TRANSLATION_CACHE_CUTOVER_APPROVED=false;
if(STAGE_REDIS_TRANSLATION_CACHE!==READ_REDIS_TRANSLATION_CACHE||
  (STAGE_REDIS_TRANSLATION_CACHE&&!REDIS_TRANSLATION_CACHE_CUTOVER_APPROVED))
  throw new Error('redis_translation_cache_cutover_not_approved');
const keyring=require('../utils/encryptionKeyring');
const LIMITS=Object.freeze({platform:256*1024,legacy:64*1024});

function fail(){throw new Error('redis_translation_cache_encryption_unavailable');}
function assert(ok){if(!ok)fail();}
function keyId(env){
 const status=keyring.keyringStatus(env);
 assert(status.configured&&status.mode==='explicit-wrapped'&&status.kekSource==='OXSTEED_KEK'&&status.activeKeyIds?.messaging);
 return status.activeKeyIds.messaging;
}
function limit(kind){assert(Object.hasOwn(LIMITS,kind));return LIMITS[kind];}
function context(key,kind){
 limit(kind);
 assert(typeof key==='string'&&Buffer.byteLength(key,'utf8')<=512);
 // Only the two actual body key families, never the language-detect caches.
 // Bind the full old key, not a rehash or a fabricated requester identity.
 assert(kind==='platform'?/^translation-platform:v2:translation:[0-9a-f]{64}$/.test(key):
   /^translation:[\s\S]*:[0-9a-f]{32}$/.test(key));
 return {purpose:'messaging',table:'redis_translation_cache',column:kind+'_value',rowId:key};
}
function payload(value,kind){
 if(kind==='legacy'){
  assert(typeof value==='string'&&Buffer.byteLength(value,'utf8')<=limit(kind)
    &&Buffer.from(value,'utf8').toString('utf8')===value);
  return value;
 }
 assert(value&&typeof value==='object'&&!Array.isArray(value)&&typeof value.translatedText==='string');
 const raw=JSON.stringify(value);
 // Preserve the exact JSON serialization used by the existing cache, but
 // don't write a value whose serialized form lacks its required body.
 assert(typeof raw==='string'&&Buffer.byteLength(raw,'utf8')<=limit(kind));
 const json=JSON.parse(raw);assert(json&&typeof json==='object'&&!Array.isArray(json)&&typeof json.translatedText==='string');
 return raw;
}
function canonical(value,bytes,max){
 assert(typeof value==='string'&&value.length<=max);
 const decoded=Buffer.from(value,'base64url');
 assert(decoded.toString('base64url')===value&&(bytes===undefined||decoded.length===bytes));
 return decoded;
}
function parts(value,kind){
 const max=Math.ceil(limit(kind)/3)*4+512;
 assert(typeof value==='string'&&value.length<=max);
 const p=value.split('.');
 assert(p.length===5&&p[0]==='v2'&&/^[a-z][a-z0-9-]{1,63}$/.test(p[1]));
 canonical(p[2],12,max);assert(canonical(p[3],undefined,max).length<=limit(kind));canonical(p[4],16,max);
 return p;
}
function seal(key,kind,value,env=process.env){
 const active=keyId(env),scope=context(key,kind),raw=payload(value,kind);
 assert(Buffer.byteLength(raw,'utf8')<=limit(kind));
 const ciphertext=keyring.encryptValue(raw,scope,env);
 assert(parts(ciphertext,kind)[1]===active);
 return ciphertext;
}
function open(key,kind,value,env=process.env){
 keyId(env);const scope=context(key,kind);parts(value,kind);
 let raw;try{raw=keyring.decryptValue(value,scope,env);}catch{fail();}
 assert(typeof raw==='string'&&Buffer.byteLength(raw,'utf8')<=limit(kind));
 if(kind==='legacy')return raw;
 let parsed;try{parsed=JSON.parse(raw);}catch{fail();}
 assert(parsed&&typeof parsed==='object'&&!Array.isArray(parsed)&&typeof parsed.translatedText==='string');
 return parsed;
}
// Cache is an optimization. A keyring/format/size error must not persist
// raw data or suppress the existing authorized translation result/fallback.
function encode(key,kind,value,stage=STAGE_REDIS_TRANSLATION_CACHE,env=process.env){
 if(!stage)return kind==='platform'?JSON.stringify(value):value;
 try{return seal(key,kind,value,env);}catch{return null;}
}
function decode(key,kind,value,strict=READ_REDIS_TRANSLATION_CACHE,env=process.env){
 if(!strict)return kind==='platform'?(value?JSON.parse(value):null):value;
 if(!value)return null;
 try{return open(key,kind,value,env);}catch{return null;}
}
module.exports={STAGE_REDIS_TRANSLATION_CACHE,READ_REDIS_TRANSLATION_CACHE,REDIS_TRANSLATION_CACHE_CUTOVER_APPROVED,LIMITS,
 seal,open,encode,decode};
