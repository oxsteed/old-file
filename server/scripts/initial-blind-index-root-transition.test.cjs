'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{inspect}=require('node:util');
const keyring=require('../utils/encryptionKeyring');
const {verifyInitialBlindIndexRootTransition:verify}=require('./initialBlindIndexRootTransition.cjs');
const current={ENCRYPTION_KEY:'a'.repeat(64),OXSTEED_KEK:'b'.repeat(64),OXSTEED_TIN_HMAC_KEY:'c'.repeat(64),
 OXSTEED_DEK_KEYRING:JSON.stringify(keyring.generateExplicitKeyring({newKekHex:'b'.repeat(64),oldEncryptionKeyHex:'a'.repeat(64),version:'fixture'})),
 JWT_SECRET:Buffer.from('d'.repeat(64),'hex').toString('base64'),OXSTEED_USERS_CONTACT_ENCRYPTED_READS:'false'};
const candidate={...current,OXSTEED_BLIND_INDEX_KEY:'e'.repeat(64)};
test('one distinct dedicated root changes all BI purposes while keeping active/retired DEKs, legacy, TIN and unrelated config',()=>{
 const r=verify(current,candidate);assert.equal(r.purposeKeysPreserved,12);
 assert.equal(r.allWrappedEntriesPreserved,true);assert.equal(r.allBlindIndexPurposesChanged,true);
 assert.equal(r.productionAuthorized,false);assert.equal(r.actualEmptyInventoryVerified,false);
 for(const v of Object.values(candidate).filter(v=>v.length>=32))assert(!JSON.stringify(r).includes(v)&&!inspect(r).includes(v));
});
test('reused, existing, malformed or next-generation roots, switched/read gate and non-BI config mutation refuse',()=>{
 for(const next of ['a'.repeat(64),'b'.repeat(64),'c'.repeat(64),'d'.repeat(64),'0'.repeat(64),'bad']){
  assert.throws(()=>verify(current,{...candidate,OXSTEED_BLIND_INDEX_KEY:next}),{code:'initial_blind_index_transition_refused'});
 }
 const ring=keyring.loadKeyring(current);try{
  for(const entry of ring.keys.values())assert.throws(()=>verify(current,{...candidate,OXSTEED_BLIND_INDEX_KEY:entry.dek.toString('hex')}));
 }finally{for(const entry of ring.keys.values())entry.dek.fill(0);}
 for(const old of [{...current,OXSTEED_BLIND_INDEX_KEY:'f'.repeat(64)},{...current,OXSTEED_BLIND_INDEX_NEXT_KEY:'f'.repeat(64)},
  {...current,OXSTEED_USERS_CONTACT_ENCRYPTED_READS:'true'}]){
  assert.throws(()=>verify(old,{...old,OXSTEED_BLIND_INDEX_KEY:candidate.OXSTEED_BLIND_INDEX_KEY}));
 }
 for(const next of [{...candidate,JWT_SECRET:'different'}, {...candidate,OXSTEED_TIN_HMAC_KEY:'f'.repeat(64)},
  {...candidate,OXSTEED_DEK_KEYRING:'[]'},{...candidate,NEW_KEY:'unexpected'}])assert.throws(()=>verify(current,next));
});
