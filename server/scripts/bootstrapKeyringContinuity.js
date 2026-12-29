'use strict';
// Owner-tooling primitive only. No CLI, process.env default, console, files,
// database, provider, activation or automatic rotation. Callers must keep the
// returned patch in trusted secret custody; never serialize it to logs/chat.
const crypto=require('node:crypto');
const {inspect}=require('node:util');
const keyring=require('../utils/encryptionKeyring');
const blind=require('../utils/blindIndex');
function refuse(code){const e=Error('Bootstrap keyring continuity refused');e.code=code;throw e;}
function hex(value,{min=32,exact=true,trim=true}={}){
 if(typeof value!=='string')refuse('bootstrap_continuity_key_invalid');
 const s=trim?value.trim():value;
 if(!/^[0-9a-fA-F]+$/.test(s)||s.length%2!==0||(exact?s.length!==min*2:s.length<min*2)||/^0+$/.test(s))refuse('bootstrap_continuity_key_invalid');
 return Buffer.from(s,'hex');
}
function same(a,b){return Buffer.isBuffer(a)&&Buffer.isBuffer(b)&&a.length===b.length&&crypto.timingSafeEqual(a,b);}
function sameText(a,b){return typeof a==='string'&&typeof b==='string'&&same(Buffer.from(a),Buffer.from(b));}
function optional(env,name){return typeof env[name]==='string'&&env[name].trim()!==''?env[name]:null;}
function secrets(env){
 if(!env||typeof env!=='object')refuse('bootstrap_continuity_input');
 // Retain the exact legacy string, not merely equivalent hex bytes:
 // guest-token and customer360 fallback consumers use the literal string.
 const s={};
 try{
  s.legacy=hex(env.ENCRYPTION_KEY,{trim:false});
  s.oldKek=optional(env,'OXSTEED_KEK')?hex(env.OXSTEED_KEK):Buffer.from(s.legacy);
  s.tin=optional(env,'OXSTEED_TIN_HMAC_KEY')?hex(env.OXSTEED_TIN_HMAC_KEY):
   Buffer.from(crypto.hkdfSync('sha256',s.oldKek,'oxsteed-tin-hmac-v1','oxsteed-tin-hmac:tin-hmac-1',32));
  s.bi=optional(env,'OXSTEED_BLIND_INDEX_KEY')?hex(env.OXSTEED_BLIND_INDEX_KEY,{exact:false}):Buffer.from(s.legacy);
  return s;
 }catch(e){wipe(s);throw e;}
}
function wipe(s){if(s)for(const b of Object.values(s))if(Buffer.isBuffer(b))b.fill(0);}
function wipeRing(r){if(r)for(const x of r.keys.values())x.dek.fill(0);}
function load(env,mode){
 try{const r=keyring.loadKeyring(env);if(r.mode!==mode){wipeRing(r);refuse('bootstrap_continuity_wrong_mode');}return r;}
 catch(e){if(e?.code?.startsWith('bootstrap_continuity_'))throw e;refuse('bootstrap_continuity_keyring_invalid');}
}
function separate(k,s){
 if([s.legacy,s.oldKek,s.tin,s.bi].some(x=>same(k,x)))refuse('bootstrap_continuity_kek_reused');
}
function verifyBootstrapWrappingTransition(currentEnv,candidateEnv){
 let oldSecrets,newSecrets,oldRing,newRing;
 try{
  oldSecrets=secrets(currentEnv);newSecrets=secrets(candidateEnv);
  separate(newSecrets.oldKek,oldSecrets);
  if(!candidateEnv.OXSTEED_KEK||!candidateEnv.OXSTEED_DEK_KEYRING||
   currentEnv.ENCRYPTION_KEY!==candidateEnv.ENCRYPTION_KEY||
   currentEnv.OXSTEED_BLIND_INDEX_KEY!==candidateEnv.OXSTEED_BLIND_INDEX_KEY||
   !candidateEnv.OXSTEED_TIN_HMAC_KEY||!same(oldSecrets.tin,newSecrets.tin)||!same(oldSecrets.bi,newSecrets.bi))
   refuse('bootstrap_continuity_root_changed');
  oldRing=load(currentEnv,'bootstrap-derived');newRing=load(candidateEnv,'explicit-wrapped');
  if(newRing.kekSource!=='OXSTEED_KEK'||oldRing.keys.size!==keyring.PURPOSES.length||newRing.keys.size!==keyring.PURPOSES.length)
   refuse('bootstrap_continuity_key_inventory');
  for(const purpose of keyring.PURPOSES){
   const old=oldRing.activeByPurpose.get(purpose),next=newRing.activeByPurpose.get(purpose);
   if(!old||!next||old.keyId!==keyring.bootstrapKeyId(purpose)||next.keyId!==old.keyId||next.status!=='active'||!same(old.dek,next.dek))
    refuse('bootstrap_continuity_dek_changed');
   const ctx={purpose,table:'synthetic_proof',column:'ciphertext',rowId:'proof-row'};
   const historical=keyring._internals.encryptWithKeyring(oldRing,'synthetic-bootstrap-proof',ctx);
   const newWrite=keyring._internals.encryptWithKeyring(newRing,'synthetic-bootstrap-proof',ctx);
   if(keyring._internals.decryptWithKeyring(newRing,historical,ctx,candidateEnv)!=='synthetic-bootstrap-proof'||
    keyring._internals.decryptWithKeyring(oldRing,newWrite,ctx,currentEnv)!=='synthetic-bootstrap-proof')
    refuse('bootstrap_continuity_ciphertext_mismatch');
  }
  // Exact old-v2 TIN and bare legacy hashes survive both configurations.
  const tinProbe='oxsteed-continuity-public-synthetic-probe';
  if(!sameText(keyring.hashTinValue(tinProbe,currentEnv),keyring.hashTinValue(tinProbe,candidateEnv))||
   !sameText(keyring.legacyTinHash(tinProbe,currentEnv),keyring.legacyTinHash(tinProbe,candidateEnv)))
   refuse('bootstrap_continuity_tin_changed');
  for(const purpose of blind.PURPOSES)for(const kind of Object.keys(blind.NORMALIZERS)){
   const value=kind==='phone'?'+1 (555) 010-0000':'Synthetic-Probe 123';
   if(!sameText(blind.blindIndex(purpose,kind,value,currentEnv),blind.blindIndex(purpose,kind,value,candidateEnv)))
    refuse('bootstrap_continuity_blind_changed');
  }
  const oldWords=blind.messageWordBlindIndexes('Synthetic scoped words','synthetic-scope',currentEnv);
  const newWords=blind.messageWordBlindIndexes('Synthetic scoped words','synthetic-scope',candidateEnv);
  if(oldWords.length!==newWords.length||oldWords.some((v,i)=>!sameText(v,newWords[i])))refuse('bootstrap_continuity_blind_changed');
  return Object.freeze({mode:'explicit-wrapped',purposeCount:keyring.PURPOSES.length,activeKeyIdsPreserved:true,
   bidirectionalV2:true,legacyKeyPreserved:true,tinEquivalent:true,blindIndexEquivalent:true,
   blindIndexSource:blind.blindIndexKeySource(candidateEnv),rotation:false,activationChanged:false});
 }catch(e){if(e?.code?.startsWith('bootstrap_continuity_'))throw e;refuse('bootstrap_continuity_verification_failed');}
 finally{wipe(oldSecrets);wipe(newSecrets);wipeRing(oldRing);wipeRing(newRing);}
}
function prepareBootstrapWrappingPatch({currentEnv,newKekHex}){
 let s,k,oldRing;
 try{
  s=secrets(currentEnv);k=hex(newKekHex,{trim:false});separate(k,s);
  oldRing=load(currentEnv,'bootstrap-derived');
  const entries=keyring.PURPOSES.map(purpose=>{
   const old=oldRing.activeByPurpose.get(purpose);
   if(!old||old.keyId!==keyring.bootstrapKeyId(purpose))refuse('bootstrap_continuity_key_inventory');
   return {keyId:old.keyId,purpose,status:'active',wrapped:keyring.wrapDek(k,old.keyId,purpose,old.dek)};
  });
  // Explicitly pin old effective TIN key before changing the KEK. Do not
  // set a fresh BI root or change ENCRYPTION_KEY in this continuity patch.
  const patch={OXSTEED_KEK:newKekHex,OXSTEED_DEK_KEYRING:JSON.stringify(entries),
   OXSTEED_TIN_HMAC_KEY:optional(currentEnv,'OXSTEED_TIN_HMAC_KEY')||s.tin.toString('hex')};
  // Accidental console/JSON serialization is redacted. Explicit property
  // access is still sensitive and reserved for the trusted secret injector.
  Object.defineProperties(patch,{toJSON:{value:()=> '[secret patch redacted]'},[inspect.custom]:{value:()=> '[secret patch redacted]'}});
  Object.freeze(patch);
  const proof=verifyBootstrapWrappingTransition(currentEnv,{...currentEnv,...patch});
  return Object.freeze({patch,proof});
 }catch(e){if(e?.code?.startsWith('bootstrap_continuity_'))throw e;refuse('bootstrap_continuity_preparation_failed');}
 finally{wipe(s);if(k)k.fill(0);wipeRing(oldRing);}
}
module.exports={prepareBootstrapWrappingPatch,verifyBootstrapWrappingTransition};
