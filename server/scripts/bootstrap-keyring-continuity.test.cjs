'use strict';
// Node-native synthetic rehearsal. Never reads process.env keys, real DB,
// production files, provider credentials or customer data. No key output.
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const keyring=require('../utils/encryptionKeyring'),blind=require('../utils/blindIndex');
const {prepareBootstrapWrappingPatch,verifyBootstrapWrappingTransition}=require('./bootstrapKeyringContinuity');
const random=()=>crypto.randomBytes(32).toString('hex');
function env({oldKek=false,dedicatedTin=false,dedicatedBi=false}={}){
 const e={ENCRYPTION_KEY:random().toUpperCase()};
 if(oldKek)e.OXSTEED_KEK=random();
 if(dedicatedTin)e.OXSTEED_TIN_HMAC_KEY=random();
 if(dedicatedBi)e.OXSTEED_BLIND_INDEX_KEY=crypto.randomBytes(48).toString('hex');
 return e;
}
function wrap(old){const result=prepareBootstrapWrappingPatch({currentEnv:old,newKekHex:random()});return {result,next:{...old,...result.patch}};}
function legacyV1(text,e){
 const iv=crypto.randomBytes(16),cipher=crypto.createCipheriv('aes-256-gcm',Buffer.from(e.ENCRYPTION_KEY,'hex'),iv);
 const ct=Buffer.concat([cipher.update(text,'utf8'),cipher.final()]);return [iv,cipher.getAuthTag(),ct].map(x=>x.toString('hex')).join(':');
}
function safeReject(fn,code){assert.throws(fn,e=>e.code===code&&e.message==='Bootstrap keyring continuity refused');}
test('all 12 purposes preserve active IDs, authenticated old/new v2 and legacy v1 in both directions',()=>{
 for(const old of [env(),env({oldKek:true}),env({oldKek:true,dedicatedTin:true,dedicatedBi:true})]){
  const {next,result}=wrap(old);
  assert.equal(result.proof.purposeCount,12);assert.equal(result.proof.rotation,false);assert.equal(result.proof.activationChanged,false);
  assert.equal(next.ENCRYPTION_KEY===old.ENCRYPTION_KEY,true);assert.equal(next.OXSTEED_BLIND_INDEX_KEY===old.OXSTEED_BLIND_INDEX_KEY,true);
  assert.equal(Object.keys(result.patch).sort().join(','),'OXSTEED_DEK_KEYRING,OXSTEED_KEK,OXSTEED_TIN_HMAC_KEY');
  assert.equal(keyring.validateKeyringOrThrow(next).mode,'explicit-wrapped');
  const status=keyring.keyringStatus(next);
  for(const purpose of keyring.PURPOSES){
   const ctx={purpose,table:'synthetic_table',column:'synthetic_ciphertext',rowId:'synthetic-row'};
   assert.equal(status.activeKeyIds[purpose],keyring.bootstrapKeyId(purpose));
   const oldBlob=keyring.encryptValue('synthetic old',ctx,old),newBlob=keyring.encryptValue('synthetic new',ctx,next);
   assert.equal(keyring.decryptValue(oldBlob,ctx,next),'synthetic old');
   assert.equal(keyring.decryptValue(newBlob,ctx,old),'synthetic new');
   assert.equal(keyring.decryptValue(legacyV1('synthetic v1',old),ctx,next),'synthetic v1');
   for(const changed of [{...ctx,rowId:'other'},{...ctx,table:'other'},{...ctx,column:'other'},{...ctx,purpose:purpose==='tax'?'contact':'tax'}])
    assert.throws(()=>keyring.decryptValue(oldBlob,changed,next));
  }
  keyring.resetKeyringCacheForTests();
 }
});
test('all blind-index purposes/normalizers and scoped word indices remain equal without dedicated-root relabeling',()=>{
 for(const old of [env(),env({dedicatedBi:true,oldKek:true})]){
  const {next,result}=wrap(old);
  assert.equal(result.proof.blindIndexSource,blind.blindIndexKeySource(old));
  assert.equal(result.proof.blindIndexEquivalent,true);
  for(const purpose of blind.PURPOSES)for(const kind of Object.keys(blind.NORMALIZERS)){
   const value=kind==='phone'?'+1 (555) 010-0101':'Synthetic Próbe-123';
   assert.equal(blind.blindIndex(purpose,kind,value,old)===blind.blindIndex(purpose,kind,value,next),true);
  }
  assert.equal(JSON.stringify(blind.messageWordBlindIndexes('Synthetic searchable words','scope-1',old))===JSON.stringify(blind.messageWordBlindIndexes('Synthetic searchable words','scope-1',next)),true);
  assert.equal(blind.blindIndex('contact-email','email','Synthetic@example.invalid',old)===blind.blindIndex('contact-email','email','Synthetic@example.invalid',{...next,OXSTEED_BLIND_INDEX_KEY:random()}),false);
  safeReject(()=>verifyBootstrapWrappingTransition(old,{...next,OXSTEED_BLIND_INDEX_KEY:random()}),'bootstrap_continuity_root_changed');
  if(!old.OXSTEED_BLIND_INDEX_KEY)safeReject(()=>verifyBootstrapWrappingTransition(old,{...next,OXSTEED_BLIND_INDEX_KEY:old.ENCRYPTION_KEY}),'bootstrap_continuity_root_changed');
 }
});
test('TIN old derived effective KEK or existing dedicated key and bare legacy candidates both survive',()=>{
 for(const old of [env(),env({oldKek:true}),env({oldKek:true,dedicatedTin:true})]){
  const {next}=wrap(old),value='synthetic-tin-probe';
  const historical=keyring.hashTinValue(value,old),bare=keyring.legacyTinHash(value,old);
  assert.equal(historical===keyring.hashTinValue(value,next),true);
  assert.equal(bare===keyring.legacyTinHash(value,next),true);
  assert.equal(keyring.verifyTinHash(value,historical,next),true);assert.equal(keyring.verifyTinHash(value,bare,next),true);
  assert.equal(keyring.verifyTinHash('wrong',historical,next),false);
  const wrong={...next,OXSTEED_TIN_HMAC_KEY:random()};
  assert.equal(keyring.verifyTinHash(value,historical,wrong),false);
  safeReject(()=>verifyBootstrapWrappingTransition(old,wrong),'bootstrap_continuity_root_changed');
 }
});
test('wrong KEK, wrapped tamper, missing purpose, legacy drift or reused roots refuse without raw keys',()=>{
 const old=env({oldKek:true,dedicatedTin:true,dedicatedBi:true}),{next}=wrap(old);
 safeReject(()=>verifyBootstrapWrappingTransition(old,{...next,OXSTEED_KEK:random()}),'bootstrap_continuity_keyring_invalid');
 const entries=JSON.parse(next.OXSTEED_DEK_KEYRING);
 safeReject(()=>verifyBootstrapWrappingTransition(old,{...next,OXSTEED_DEK_KEYRING:JSON.stringify(entries.slice(1))}),'bootstrap_continuity_keyring_invalid');
 const tampered=entries.map((x,i)=>i===0?{...x,wrapped:x.wrapped.slice(0,-1)+'!'}:x);
 safeReject(()=>verifyBootstrapWrappingTransition(old,{...next,OXSTEED_DEK_KEYRING:JSON.stringify(tampered)}),'bootstrap_continuity_keyring_invalid');
 safeReject(()=>verifyBootstrapWrappingTransition(old,{...next,ENCRYPTION_KEY:old.ENCRYPTION_KEY.toLowerCase()}),'bootstrap_continuity_root_changed');
 for(const k of [old.ENCRYPTION_KEY,old.OXSTEED_KEK,old.OXSTEED_TIN_HMAC_KEY])
  safeReject(()=>prepareBootstrapWrappingPatch({currentEnv:old,newKekHex:k}),'bootstrap_continuity_kek_reused');
 safeReject(()=>prepareBootstrapWrappingPatch({currentEnv:old,newKekHex:'malformed synthetic value'}),'bootstrap_continuity_key_invalid');
 safeReject(()=>prepareBootstrapWrappingPatch({currentEnv:next,newKekHex:random()}),'bootstrap_continuity_wrong_mode');
 const wrongLegacy={...next,ENCRYPTION_KEY:random()};
 assert.throws(()=>keyring.decryptValue(legacyV1('synthetic old',old),{purpose:'tax'},wrongLegacy));
 keyring.resetKeyringCacheForTests();
});
test('partial KEK-only config can pass startup but loses old data; redacted patch never serializes keys',()=>{
 const old=env(),{result,next}=wrap(old),partial={...old,OXSTEED_KEK:next.OXSTEED_KEK};
 // The application's structural startup check cannot prove old key continuity.
 assert.equal(keyring.validateKeyringOrThrow(partial).mode,'bootstrap-derived');
 const ctx={purpose:'identity',table:'synthetic',column:'value',rowId:'row'};
 const oldBlob=keyring.encryptValue('synthetic old',ctx,old),partialBlob=keyring.encryptValue('synthetic partial',ctx,partial);
 assert.throws(()=>keyring.decryptValue(oldBlob,ctx,partial));
 assert.throws(()=>keyring.decryptValue(partialBlob,ctx,old));
 safeReject(()=>verifyBootstrapWrappingTransition(old,partial),'bootstrap_continuity_root_changed');
 const serialized=JSON.stringify(result),inspected=require('node:util').inspect(result);
 for(const v of Object.values(result.patch)){assert.equal(serialized.includes(v),false);assert.equal(inspected.includes(v),false);}
 assert.match(serialized,/secret patch redacted/);assert.match(inspected,/secret patch redacted/);
 keyring.resetKeyringCacheForTests();
});
test('existing generator hazard: random active ID prevents rollback, wrong bootstrap root loses old v2, random TIN loses old-v2 challenge',()=>{
 const old=env({oldKek:true}),newKek=random();
 const historical=keyring.encryptValue('synthetic existing',{purpose:'contact'},old);
 // This reproduces the pure generator arguments; never run its secret-printing CLI.
 const generated={...old,OXSTEED_KEK:newKek,OXSTEED_DEK_KEYRING:JSON.stringify(keyring.generateExplicitKeyring({newKekHex:newKek,oldEncryptionKeyHex:old.ENCRYPTION_KEY})),OXSTEED_TIN_HMAC_KEY:random()};
 assert.throws(()=>keyring.decryptValue(historical,{purpose:'contact'},generated));
 const newBlob=keyring.encryptValue('synthetic new',{purpose:'contact'},generated);
 assert.throws(()=>keyring.decryptValue(newBlob,{purpose:'contact'},old));
 const value='synthetic-old-v2-tin';
 assert.equal(keyring.verifyTinHash(value,keyring.hashTinValue(value,old),generated),false);
 assert.equal(keyring.verifyTinHash(value,keyring.legacyTinHash(value,old),generated),true);
 safeReject(()=>verifyBootstrapWrappingTransition(old,generated),'bootstrap_continuity_root_changed');
 keyring.resetKeyringCacheForTests();
});
// Compile exact local payout service source in an isolated VM. All DB,
// notices, audit and encryption dependencies are fixed synthetic stubs;
// unexpected provider/module access fails immediately. No process.env keys.
function payoutService(e,row){
 const source=fs.readFileSync(path.join(__dirname,'../services/creditPayoutDestinationService.js'),'utf8'),module={exports:{}};
 let updates=0,notices=0,audits=0,attempts=0;
 const client={query:async(sql,params)=>{
  if(sql.includes('SELECT * FROM credit_payout_destinations'))return {rows:[{...row}]};
  if(sql.includes("SET status = 'verified'")){updates++;return {rows:[{...row,status:'verified',cooling_off_until:'2030-01-01T00:00:00Z'}]};}
  if(sql.includes('SET verification_attempts')){attempts++;return {rows:[{...row,verification_attempts:params[1]}]};}
  throw Error('unexpected synthetic query');
 }};
 class AppError extends Error{constructor(message,status,code){super(message);this.code=code;this.status=status;}}
 const deps={'crypto':crypto,'../security/creditPayoutPrivateFields':{},'../security/creditPayoutFingerprintInput':require('../security/creditPayoutFingerprintInput'),'../db':{},'../utils/logger':{warn(){}},
  '../middleware/errorHandler':{AppError},'../utils/transaction':{withTransaction:async(_,fn)=>fn(client)},
  '../utils/encryption':{encrypt:(v,c)=>keyring.encryptValue(v,c,e),decrypt:(v,c)=>keyring.decryptValue(v,c,e),
   hashTIN:v=>keyring.hashTinValue(v,e),tinHashCandidates:v=>keyring.tinHashCandidates(v,e),verifyTINHash:(v,s)=>keyring.verifyTinHash(v,s,e)},
  './creditCompliance/nameMatching':{},'./creditCompliance/notices':{sendUserNotice:async()=>{notices++;return{sent:true};}},
  './creditCompliance/audit':{insertComplianceAudit:async()=>{audits++;}}};
 vm.runInNewContext(source,{module,exports:module.exports,process:{env:{}},require:id=>{if(!Object.hasOwn(deps,id))throw Error('unexpected synthetic dependency');return deps[id];}},{filename:'synthetic-payout-service.js'});
 return {service:module.exports,counts:()=>({updates,notices,audits,attempts})};
}
test('actual payout microdeposit verification, fingerprint and six-digit legacy code survive, wrong values still reject',async()=>{
 const old=env({oldKek:true}),{next}=wrap(old),row={id:'synthetic-destination',status:'pending_verification',verification_method:'micro_deposit',verification_attempts:0,account_last4:'0000'};
 const previous=payoutService(old,row).service;
 const fingerprint={countryCode:'HT',bankCode:'synthetic',accountNumber:'00-00'};
 row.verification_secret_hash=previous.secretHash(row.id,previous.microDepositSecret(17,3));
 const current=payoutService(next,row);
 assert.equal(current.service.fingerprintFor(fingerprint)===previous.fingerprintFor(fingerprint),true);
 const verified=await current.service.verifyDestination({user:{id:'synthetic-user'},destinationId:row.id,amounts:[3,17]});
 assert.equal(verified.status,'verified');assert.deepEqual(current.counts(),{updates:1,notices:1,audits:1,attempts:0});
 const mismatch=payoutService(next,row);
 await assert.rejects(mismatch.service.verifyDestination({user:{id:'synthetic-user'},destinationId:row.id,amounts:[3,18]}),e=>e.code==='destination_verification_mismatch');
 assert.deepEqual(mismatch.counts(),{updates:0,notices:0,audits:0,attempts:1});
 const codeRow={...row,verification_method:'verification_code',verification_secret_hash:keyring.legacyTinHash('credit-payout-destination-secret:v1:'+row.id+':012345',old)};
 const code=payoutService(next,codeRow);
 assert.equal((await code.service.verifyDestination({user:{id:'synthetic-user'},destinationId:row.id,code:'012345'})).status,'verified');
 const wrongTin=payoutService({...next,OXSTEED_TIN_HMAC_KEY:random()},row);
 await assert.rejects(wrongTin.service.verifyDestination({user:{id:'synthetic-user'},destinationId:row.id,amounts:[3,17]}),e=>e.code==='destination_verification_mismatch');
 assert.deepEqual(wrongTin.counts(),{updates:0,notices:0,audits:0,attempts:1});
 keyring.resetKeyringCacheForTests();
});
