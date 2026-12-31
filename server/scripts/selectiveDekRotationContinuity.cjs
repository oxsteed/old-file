'use strict';
// Owner tooling only: no runtime import, CLI, process.env, filesystem,
// database, provider, deployment, sweep, or authorization authority.
const crypto=require('node:crypto');
const {inspect}=require('node:util');
const ring=require('../utils/encryptionKeyring');
const blind=require('../utils/blindIndex');
const {encryptWithKeyring,decryptWithKeyring}=ring._internals;
const REVIEWED_PURPOSES=Object.freeze(['messaging','jsonb']);
const RING='OXSTEED_DEK_KEYRING';
const FIELD_NAMES=['keyId','purpose','status','wrapped'];
const refusals=new WeakSet();
function refuse(code){const e=Error('Selective DEK continuity refused');e.code='selective_dek_'+code;refusals.add(e);throw e;}
function scoped(fn){try{return fn();}catch(e){if(refusals.has(e))throw e;refuse('verification_failed');}}
function same(a,b){return Buffer.isBuffer(a)&&Buffer.isBuffer(b)&&a.length===b.length&&crypto.timingSafeEqual(a,b);}
function wipe(buf){if(Buffer.isBuffer(buf))buf.fill(0);}
function wipeRing(r){if(r)for(const k of r.keys.values())wipe(k.dek);}
function hex(value,min=32,exact=true){
 if(typeof value!=='string'||!(/^[0-9a-fA-F]+$/.test(value))||value.length%2||(exact?value.length!==min*2:value.length<min*2)||/^0+$/.test(value))refuse('invalid_key');
 return Buffer.from(value,'hex');
}
function copyEnv(env){
 if(!env||typeof env!=='object'||![Object.prototype,null].includes(Object.getPrototypeOf(env)))refuse('invalid_environment');
 const copy=Object.create(null);
 for(const k of Reflect.ownKeys(env)){
  const d=Object.getOwnPropertyDescriptor(env,k);
  if(typeof k!=='string'||!d?.enumerable||!Object.hasOwn(d,'value')||typeof d.value!=='string'||!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)||d.value.includes('\0'))refuse('invalid_environment');
  copy[k]=d.value;
 }
 return copy;
}
function sameEnv(a,b,{ignoreRing=false}={}){
 const keys=x=>Object.keys(x).filter(k=>!ignoreRing||k!==RING).sort();
 const ak=keys(a),bk=keys(b);
 return ak.length===bk.length&&ak.every((k,i)=>k===bk[i]&&a[k]===b[k]);
}
function pinned(currentEnv,expectedCurrentEnv){
 if(currentEnv===expectedCurrentEnv)refuse('independent_snapshot_required');
 const current=copyEnv(currentEnv),expected=copyEnv(expectedCurrentEnv);
 if(!sameEnv(current,expected))refuse('stale_snapshot');
 return current;
}
function request(input,fields){
 if(!input||typeof input!=='object'||![Object.prototype,null].includes(Object.getPrototypeOf(input))||
  Reflect.ownKeys(input).length!==fields.length||
  !fields.every(k=>{const d=Object.getOwnPropertyDescriptor(input,k);return d?.enumerable&&Object.hasOwn(d,'value');}))refuse('invalid_request');
 return input;
}
function selected(purposes,version){
 if(!Array.isArray(purposes)||Object.getPrototypeOf(purposes)!==Array.prototype||purposes.length>REVIEWED_PURPOSES.length||
  Reflect.ownKeys(purposes).length!==purposes.length+1||
  Array.from({length:purposes.length},(_,i)=>Object.getOwnPropertyDescriptor(purposes,String(i))).some(d=>!d?.enumerable||!Object.hasOwn(d,'value')||typeof d.value!=='string'))refuse('invalid_purpose_subset');
 if(!Array.isArray(purposes)||!purposes.length||purposes.length>REVIEWED_PURPOSES.length||
  new Set(purposes).size!==purposes.length||purposes.some(p=>!REVIEWED_PURPOSES.includes(p)))refuse('invalid_purpose_subset');
 if(typeof version!=='string'||!/^[a-z0-9]{2,16}$/.test(version)||version.includes('bootstrap'))refuse('invalid_version');
 return REVIEWED_PURPOSES.filter(p=>purposes.includes(p));
}
function parse(env){
 let kek,legacy,parsed,loaded;
 try{
  kek=hex(env.OXSTEED_KEK);legacy=hex(env.ENCRYPTION_KEY);
  if(typeof env[RING]!=='string'||!env[RING]||env[RING].length>1024*1024)refuse('invalid_ring');
  // The native loader tolerates wrappers and duplicate JSON member names;
  // owner rotation requires unambiguous canonical input and exact known
  // entry fields instead of silently discarding unknown/duplicate members.
  parsed=JSON.parse(env[RING]);
  if(JSON.stringify(parsed)!==env[RING].trim())refuse('noncanonical_ring');
  const array=Array.isArray(parsed),entries=array?parsed:parsed?.keys;
  if(!array&&(!parsed||Object.keys(parsed).length!==1||!Object.hasOwn(parsed,'keys')))refuse('invalid_ring');
  if(!Array.isArray(entries)||!entries.length||entries.some(e=>!e||typeof e!=='object'||Array.isArray(e)||
    Object.keys(e).length!==FIELD_NAMES.length||!FIELD_NAMES.every(f=>Object.hasOwn(e,f)&&typeof e[f]==='string')))refuse('invalid_ring_entry');
  // Explicit roots, every purpose, all wrapped bytes/auth tags and IDs
  // checked by actual runtime loader. Never trust supplied status evidence.
  loaded=ring.loadKeyring(env);
  if(loaded.mode!=='explicit-wrapped'||loaded.kekSource!=='OXSTEED_KEK'||loaded.keys.size!==entries.length)refuse('wrong_mode');
  return {array,entries,loaded};
 }catch(e){wipeRing(loaded);if(refusals.has(e))throw e;refuse('invalid_ring');}
 finally{wipe(kek);wipe(legacy);}
}
function serialize(array,entries){return JSON.stringify(array?entries:{keys:entries});}
function withRing(env,raw){return Object.assign(Object.create(null),env,{[RING]:raw});}
function redactedPatch(raw){
 const p={[RING]:raw};
 Object.defineProperties(p,{toJSON:{value:()=> '[wrapped keyring patch redacted]'},[inspect.custom]:{value:()=> '[wrapped keyring patch redacted]'}});
 return Object.freeze(p);
}
function ensureIds(old,purposes,version){
 for(const p of purposes){
  if(old.loaded.keys.has(p+'-'+version)||!old.loaded.activeByPurpose.has(p))refuse('duplicate_or_stale_key_id');
 }
}
function checkNewMaterial(candidate,old,other,env){
 const protectedKeys=[...old.loaded.keys.values()].map(e=>e.dek).concat(other);
 // A fresh candidate must not reuse even a retired DEK, roots, or another
 // independent explicit key encoded as 32 raw bytes, hex, base64/base64url.
 // Existing fallback reuse is not changed or relabeled by this operation.
 const temporary=[];
 try{
  for(const [name,value] of Object.entries(env)){
   if(name===RING)continue;
   if(/^[0-9a-fA-F]{64,}$/.test(value)&&value.length%2===0)temporary.push(Buffer.from(value,'hex'));
   if(Buffer.byteLength(value)===32)temporary.push(Buffer.from(value));
   if(/^[A-Za-z0-9+/_-]{43}=?$/.test(value)){
    const b=Buffer.from(value,'base64');
    if(b.length===32&&(b.toString('base64')===value||b.toString('base64url')===value))temporary.push(b);else wipe(b);
   }
  }
  // TIN derived fallback has a separate fixed HKDF implementation.
  if(!env.OXSTEED_TIN_HMAC_KEY){
   const kek=hex(env.OXSTEED_KEK);
   try{temporary.push(Buffer.from(crypto.hkdfSync('sha256',kek,'oxsteed-tin-hmac-v1','oxsteed-tin-hmac:tin-hmac-1',32)));}finally{wipe(kek);}
  }
  if(protectedKeys.concat(temporary).some(k=>same(candidate,k))||candidate.every(b=>b===0))refuse('reused_key_material');
 }finally{temporary.forEach(wipe);}
}
function fixedRootProof(current,compat,active){
 // Compare exact env bytes except the sole ring patch. The public fixed
 // inputs do not expose key material or real HMACs in logs or the proof.
 if(!sameEnv(current,compat,{ignoreRing:true})||!sameEnv(current,active,{ignoreRing:true}))refuse('unapproved_env_change');
 const tin='selective-dek-synthetic-tin';
 for(const e of [compat,active]){
  if(ring.hashTinValue(tin,e)!==ring.hashTinValue(tin,current)||ring.legacyTinHash(tin,e)!==ring.legacyTinHash(tin,current)||
    blind.blindIndexKeySource(e)!==blind.blindIndexKeySource(current))refuse('root_changed');
  for(const p of blind.PURPOSES)for(const kind of Object.keys(blind.NORMALIZERS)){
   const input=kind==='phone'?'+1 (555) 010-0000':'Synthetic-123';
   if(blind.blindIndex(p,kind,input,e)!==blind.blindIndex(p,kind,input,current))refuse('root_changed');
  }
  const oldWords=blind.messageWordBlindIndexes('Synthetic scoped words','synthetic-scope',current);
  const nextWords=blind.messageWordBlindIndexes('Synthetic scoped words','synthetic-scope',e);
  if(oldWords.length!==nextWords.length||oldWords.some((v,i)=>v!==nextWords[i]))refuse('root_changed');
 }
}
// Exercise historical ciphertext for every retained entry, including
// retired entries. A private synthetic ring selects that one existing key
// for one encryption probe without altering actual object or config.
function probe(r,k){
 const ctx={purpose:k.purpose,table:'synthetic_dek_continuity',column:'payload',rowId:'fixture-1'};
 const map=new Map(r.activeByPurpose);map.set(k.purpose,k);
 return {ctx,value:encryptWithKeyring({...r,activeByPurpose:map},'synthetic-dek-proof',ctx)};
}
function decryptProof(r,e,blob){
 if(decryptWithKeyring(r,blob.value,blob.ctx,e)!=='synthetic-dek-proof')refuse('ciphertext_mismatch');
}
function legacyProof(current,compat,active,oldRing,compatRing,activeRing){
 const k=hex(current.ENCRYPTION_KEY),iv=crypto.randomBytes(16);
 try{
  const c=crypto.createCipheriv('aes-256-gcm',k,iv);
  const ct=Buffer.concat([c.update('synthetic-dek-proof'),c.final()]);
  const legacy=iv.toString('hex')+':'+c.getAuthTag().toString('hex')+':'+ct.toString('hex');
  const ctx={purpose:'messaging',table:'synthetic_dek_continuity',column:'payload',rowId:'fixture-1'};
  for(const [r,e] of [[oldRing,current],[compatRing,compat],[activeRing,active]])decryptProof(r,e,{ctx,value:legacy});
 }finally{wipe(k);wipe(iv);}
}
function verifySelectiveDekRotation(input){
 return scoped(()=>{
  const {currentEnv,expectedCurrentEnv,compatibilityEnv,activeEnv,purposes,version}=request(input,
    ['currentEnv','expectedCurrentEnv','compatibilityEnv','activeEnv','purposes','version']);
  let old,compat,active;
  try{
   const current=pinned(currentEnv,expectedCurrentEnv),ce=copyEnv(compatibilityEnv),ae=copyEnv(activeEnv),ps=selected(purposes,version);
   fixedRootProof(current,ce,ae);
   old=parse(current);compat=parse(ce);active=parse(ae);ensureIds(old,ps,version);
   if(compat.array!==old.array||active.array!==old.array||compat.entries.length!==old.entries.length+ps.length||
    active.entries.length!==compat.entries.length)refuse('inventory_mismatch');
   for(let i=0;i<old.entries.length;i++){
    const previous=old.entries[i],selectedActive=previous.status==='active'&&ps.includes(previous.purpose);
    const expectedActive={...previous,status:selectedActive?'retired':previous.status};
    if(JSON.stringify(compat.entries[i])!==JSON.stringify(previous)||JSON.stringify(active.entries[i])!==JSON.stringify(expectedActive))refuse('old_entry_changed');
    const oldKey=old.loaded.keys.get(previous.keyId),compatKey=compat.loaded.keys.get(previous.keyId),activeKey=active.loaded.keys.get(previous.keyId);
    if(!same(oldKey.dek,compatKey.dek)||!same(oldKey.dek,activeKey.dek))refuse('old_key_changed');
    const historical=probe(old.loaded,oldKey);
    decryptProof(compat.loaded,ce,historical);decryptProof(active.loaded,ae,historical);
   }
   const fresh=[];
   for(let i=0;i<ps.length;i++){
    const p=ps[i],id=p+'-'+version,index=old.entries.length+i,c=compat.entries[index],a=active.entries[index];
    if(c.keyId!==id||c.purpose!==p||c.status!=='retired'||JSON.stringify(a)!==JSON.stringify({...c,status:'active'}))refuse('new_entry_mismatch');
    const ck=compat.loaded.keys.get(id),ak=active.loaded.keys.get(id);
    if(!ck||!ak||!same(ck.dek,ak.dek))refuse('new_key_changed');
    checkNewMaterial(ak.dek,old,fresh,current);fresh.push(ak.dek);
    if(compat.loaded.activeByPurpose.get(p).keyId!==old.loaded.activeByPurpose.get(p).keyId||active.loaded.activeByPurpose.get(p).keyId!==id)refuse('active_inventory_mismatch');
    const newBlob=probe(active.loaded,ak);
    // Compatibility config contains the new key retired and can decrypt
    // a post-activation write. Original config deliberately cannot.
    decryptProof(compat.loaded,ce,newBlob);
    let oldDenied=false;try{decryptWithKeyring(old.loaded,newBlob.value,newBlob.ctx,current);}catch{oldDenied=true;}
    if(!oldDenied)refuse('original_unexpected_new_key');
   }
   for(const p of ring.PURPOSES){
    const prior=old.loaded.activeByPurpose.get(p),next=active.loaded.activeByPurpose.get(p),pre=compat.loaded.activeByPurpose.get(p);
    if(pre.keyId!==prior.keyId||(!ps.includes(p)&&next.keyId!==prior.keyId))refuse('active_inventory_mismatch');
    const preWrite=probe(compat.loaded,pre);decryptProof(old.loaded,current,preWrite);decryptProof(active.loaded,ae,preWrite);
    const postWrite=probe(active.loaded,next);decryptProof(compat.loaded,ce,postWrite);
    if(!ps.includes(p))decryptProof(old.loaded,current,postWrite);
   }
   legacyProof(current,ce,ae,old.loaded,compat.loaded,active.loaded);
   return Object.freeze({purposeCount:ring.PURPOSES.length,selectedPurposes:Object.freeze(ps),oldEntriesPreserved:old.entries.length,
    retainedHistoricalCiphertextsVerified:true,unchangedUnselectedActive:true,legacyV1Verified:true,tinEquivalent:true,blindIndexEquivalent:true,
    compatibilityReadsBothGenerations:true,originalReadsSelectedNewGeneration:false,rollbackRequiresCompatibilityConfig:true,
    actualOwnerEvidenceVerified:false,rotationAuthorized:false,activationChanged:false});
  }finally{wipeRing(old?.loaded);wipeRing(compat?.loaded);wipeRing(active?.loaded);}
 });
}
function prepareSelectiveDekRotation(input){
 return scoped(()=>{
  const {currentEnv,expectedCurrentEnv,purposes,version}=request(input,['currentEnv','expectedCurrentEnv','purposes','version']);
  let old,kek;const fresh=[];
  try{
   const current=pinned(currentEnv,expectedCurrentEnv),ps=selected(purposes,version);
   old=parse(current);ensureIds(old,ps,version);kek=hex(current.OXSTEED_KEK);
   const additions=ps.map(p=>{
    const dek=crypto.randomBytes(32);fresh.push(dek);checkNewMaterial(dek,old,fresh.slice(0,-1),current);
    const id=p+'-'+version;
    return {keyId:id,purpose:p,status:'retired',wrapped:ring.wrapDek(kek,id,p,dek)};
   });
   const compatibilityPatch=redactedPatch(serialize(old.array,[...old.entries,...additions]));
   const activePatch=redactedPatch(serialize(old.array,[...old.entries.map(e=>e.status==='active'&&ps.includes(e.purpose)?{...e,status:'retired'}:e),...additions.map(e=>({...e,status:'active'}))]));
   const proof=verifySelectiveDekRotation({currentEnv,expectedCurrentEnv,purposes,version,
    compatibilityEnv:withRing(current,compatibilityPatch[RING]),activeEnv:withRing(current,activePatch[RING])});
   return Object.freeze({compatibilityPatch,activePatch,proof});
  }finally{wipeRing(old?.loaded);wipe(kek);fresh.forEach(wipe);}
 });
}
module.exports={REVIEWED_PURPOSES,prepareSelectiveDekRotation,verifySelectiveDekRotation};
