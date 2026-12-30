'use strict';
// Pure initial-dedicated-root transition verification. Never generates,
// persists, installs, or authorizes a key. Independently authenticate both
// configuration snapshots and prove the fenced target empty before calling.
const crypto=require('node:crypto');
const blind=require('../utils/blindIndex');
const keyring=require('../utils/encryptionKeyring');
const FIELD='OXSTEED_BLIND_INDEX_KEY';
const PROBE='oxsteed-first-dedicated-blind-index-synthetic-public-probe';
function refuse(){return Object.assign(Error('Initial blind-index transition refused'),{code:'initial_blind_index_transition_refused'});}
function must(ok){if(!ok)throw refuse();}
function validKey(s){return typeof s==='string'&&/^[a-fA-F0-9]{64}$/.test(s)&&!/^0+$/.test(s);}
function eq(a,b){return a.length===b.length&&crypto.timingSafeEqual(a,b);}
function sameText(a,b){return typeof a==='string'&&typeof b==='string'&&eq(Buffer.from(a),Buffer.from(b));}
function wipeRing(r){if(r)for(const entry of r.keys.values())entry.dek.fill(0);}
function byteCandidates(value){
 if(typeof value!=='string')return [];
 const candidates=[Buffer.from(value,'utf8')],trimmed=value.trim();
 if(/^[a-fA-F0-9]+$/.test(trimmed)&&trimmed.length%2===0)candidates.push(Buffer.from(trimmed,'hex'));
 if(/^[A-Za-z0-9+/_-]+={0,2}$/.test(trimmed)){
  const b=Buffer.from(trimmed,'base64');if(b.length)candidates.push(b);
 }
 return candidates;
}
function verifyInitialBlindIndexRootTransition(currentEnv,candidateEnv){
 let oldRing,newRing,newRoot;
 try{
  must(currentEnv&&candidateEnv&&currentEnv!==process.env&&candidateEnv!==process.env&&currentEnv!==candidateEnv);
  must(!currentEnv[FIELD]&&validKey(candidateEnv[FIELD])&&validKey(currentEnv.ENCRYPTION_KEY)&&validKey(currentEnv.OXSTEED_KEK)
    &&validKey(currentEnv.OXSTEED_TIN_HMAC_KEY)
    &&!currentEnv.OXSTEED_BLIND_INDEX_NEXT_KEY&&!currentEnv.OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID
    &&[undefined,'','false'].includes(currentEnv.OXSTEED_USERS_CONTACT_ENCRYPTED_READS));
  const expectedNames=Object.keys(currentEnv).filter(k=>k!==FIELD).sort();
  const candidateNames=Object.keys(candidateEnv).filter(k=>k!==FIELD).sort();
  must(JSON.stringify(expectedNames)===JSON.stringify(candidateNames)
    &&expectedNames.every(k=>typeof currentEnv[k]==='string'&&currentEnv[k]===candidateEnv[k]));
  newRoot=Buffer.from(candidateEnv[FIELD],'hex');
  // Check all configured independent secrets (literal, hex and base64) in
  // addition to every unwrapped DEK, including retired keys. The approved
  // injector must generate fresh CSPRNG bytes, not borrow any existing root.
  for(const name of expectedNames){
   const values=byteCandidates(currentEnv[name]);
   try{must(!values.some(v=>eq(newRoot,v)));}finally{for(const v of values)v.fill(0);}
  }
  oldRing=keyring.loadKeyring(currentEnv);newRing=keyring.loadKeyring(candidateEnv);
  must(oldRing.mode==='explicit-wrapped'&&newRing.mode==='explicit-wrapped'&&oldRing.kekSource==='OXSTEED_KEK'
    &&newRing.kekSource==='OXSTEED_KEK'&&oldRing.keys.size===newRing.keys.size);
  for(const [id,a] of oldRing.keys){
   const b=newRing.keys.get(id);must(b&&a.purpose===b.purpose&&a.status===b.status&&eq(a.dek,b.dek)&&!eq(newRoot,a.dek));
  }
  for(const purpose of keyring.PURPOSES){
   const a=oldRing.activeByPurpose.get(purpose),b=newRing.activeByPurpose.get(purpose);
   must(a&&b&&a.keyId===b.keyId);
   const ctx={purpose,table:'synthetic_probe',column:'ciphertext',rowId:'public-probe'};
   const oldCipher=keyring._internals.encryptWithKeyring(oldRing,PROBE,ctx);
   const newCipher=keyring._internals.encryptWithKeyring(newRing,PROBE,ctx);
   must(keyring._internals.decryptWithKeyring(newRing,oldCipher,ctx,candidateEnv)===PROBE
     &&keyring._internals.decryptWithKeyring(oldRing,newCipher,ctx,currentEnv)===PROBE);
  }
  must(sameText(keyring.hashTinValue(PROBE,currentEnv),keyring.hashTinValue(PROBE,candidateEnv))
    &&sameText(keyring.legacyTinHash(PROBE,currentEnv),keyring.legacyTinHash(PROBE,candidateEnv)));
  must(blind.blindIndexKeySource(currentEnv)==='derived-from-encryption-key'&&blind.blindIndexKeySource(candidateEnv)==='dedicated');
  for(const purpose of blind.PURPOSES)for(const kind of Object.keys(blind.NORMALIZERS)){
   const value=kind==='phone'?'+1 (555) 010-0000':PROBE;
   const a=blind.blindIndex(purpose,kind,value,currentEnv),b=blind.blindIndex(purpose,kind,value,candidateEnv);
   must(typeof a==='string'&&typeof b==='string'&&!sameText(a,b));
  }
  const beforeWords=blind.messageWordBlindIndexes('synthetic scoped words','probe',currentEnv);
  const afterWords=blind.messageWordBlindIndexes('synthetic scoped words','probe',candidateEnv);
  must(beforeWords.length>0&&beforeWords.length===afterWords.length&&beforeWords.every((v,i)=>!sameText(v,afterWords[i])));
  // Explicitly do NOT return old/new probes, raw keys, ciphertext or env.
  return Object.freeze({version:1,changedConfigKeys:1,purposeKeysPreserved:keyring.PURPOSES.length,
   allWrappedEntriesPreserved:true,tinPreserved:true,legacyKeyPreserved:true,allIndependentConfigValuesPreserved:true,
   allBlindIndexPurposesChanged:true,oldRootRetained:true,actualEmptyInventoryVerified:false,
   actualFenceVerified:false,actualRecoveryVerified:false,productionAuthorized:false,rootChangeAuthorized:false});
 }catch(_){throw refuse();}
 finally{if(newRoot)newRoot.fill(0);wipeRing(oldRing);wipeRing(newRing);}
}
module.exports=Object.freeze({verifyInitialBlindIndexRootTransition});
