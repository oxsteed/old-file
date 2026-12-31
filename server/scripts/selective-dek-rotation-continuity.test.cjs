'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {inspect}=require('node:util');
const keyring=require('../utils/encryptionKeyring');
const blind=require('../utils/blindIndex');
const {prepareSelectiveDekRotation,verifySelectiveDekRotation,REVIEWED_PURPOSES}=require('./selectiveDekRotationContinuity.cjs');
const KEY='OXSTEED_DEK_KEYRING';
function fixture({wrapper=false,dedicated=true}={}){
 const legacy='a'.repeat(64),kek='b'.repeat(64),kekBytes=Buffer.from(kek,'hex'),old=Buffer.from(legacy,'hex');
 // The actual deployment shape may have wrapped active bootstrap IDs.
 // Others have ordinary active+retired IDs. Preserve canonical wrapped bytes.
 const entries=keyring.PURPOSES.flatMap(p=>{
  const bootstrap=keyring.bootstrapKeyId(p),base=keyring.deriveBootstrapDek(old,p);
  if(['messaging','jsonb','contact'].includes(p)){
   const result=[{keyId:bootstrap,purpose:p,status:'active',wrapped:keyring.wrapDek(kekBytes,bootstrap,p,base)}];
   const retired=p+'-older1',bytes=crypto.randomBytes(32);
   result.push({keyId:retired,purpose:p,status:'retired',wrapped:keyring.wrapDek(kekBytes,retired,p,bytes)});
   bytes.fill(0);base.fill(0);return result;
  }
  const active=p+'-live1',bytes=crypto.randomBytes(32);
  const result=[{keyId:active,purpose:p,status:'active',wrapped:keyring.wrapDek(kekBytes,active,p,bytes)},
   {keyId:bootstrap,purpose:p,status:'retired',wrapped:keyring.wrapDek(kekBytes,bootstrap,p,base)}];
  bytes.fill(0);base.fill(0);return result;
 });
 kekBytes.fill(0);old.fill(0);
 return {ENCRYPTION_KEY:legacy,OXSTEED_KEK:kek,[KEY]:JSON.stringify(wrapper?{keys:entries}:entries),
  ...(dedicated?{OXSTEED_TIN_HMAC_KEY:'c'.repeat(64),OXSTEED_BLIND_INDEX_KEY:'d'.repeat(64)}:{}),
  JWT_SECRET:'synthetic-operator-fixture-signing-secret',SOME_OTHER_FLAG:'unchanged'};
}
const parse=env=>{const x=JSON.parse(env[KEY]);return Array.isArray(x)?x:x.keys;};
const withEntries=(env,entries)=>({...env,[KEY]:JSON.stringify(Array.isArray(JSON.parse(env[KEY]))?entries:{keys:entries})});
const plan=(currentEnv,purposes=['messaging','jsonb'],version='rotation2')=>({currentEnv,expectedCurrentEnv:{...currentEnv},purposes,version});
function candidates(input){
 const result=prepareSelectiveDekRotation(input);
 return {...input,result,compatibilityEnv:{...input.currentEnv,...result.compatibilityPatch},activeEnv:{...input.currentEnv,...result.activePatch}};
}
function verification(x){const {result,...input}=x;return input;}
function rejects(fn,code){assert.throws(fn,e=>e.code==='selective_dek_'+code&&e.message==='Selective DEK continuity refused'&&!('cause' in e));}
function ctx(p){return {purpose:p,table:'fixture',column:'payload',rowId:'fixture-row'};}
for(const [wrapper,dedicated] of [[false,true],[true,false]])test('selective rotation preserves exact old entries and all historical reads; wrapper='+wrapper+', dedicated roots='+dedicated,()=>{
 const env=fixture({wrapper,dedicated});
 const x=candidates(plan(env)),old=parse(env),compat=parse(x.compatibilityEnv),active=parse(x.activeEnv);
 assert.equal(old.length,24);assert.equal(compat.length,26);assert.equal(active.length,26);
 assert.deepEqual(compat.slice(0,24),old);
 for(let i=0;i<24;i++)assert.deepEqual(active[i],{...old[i],status:old[i].status==='active'&&REVIEWED_PURPOSES.includes(old[i].purpose)?'retired':old[i].status});
 for(const p of keyring.PURPOSES){
  const a=keyring.loadKeyring(x.activeEnv).activeByPurpose.get(p).keyId,previous=keyring.loadKeyring(env).activeByPurpose.get(p).keyId;
  assert.equal(a,REVIEWED_PURPOSES.includes(p)?p+'-rotation2':previous);
  const historic=keyring.encryptValue('synthetic-old',ctx(p),env);
  assert.equal(keyring.decryptValue(historic,ctx(p),x.activeEnv),'synthetic-old');
  const newWrite=keyring.encryptValue('synthetic-new',ctx(p),x.activeEnv);
  assert.equal(keyring.decryptValue(newWrite,ctx(p),x.compatibilityEnv),'synthetic-new');
  assert.throws(()=>keyring.decryptValue(newWrite,{...ctx(p),rowId:'wrong-row'},x.compatibilityEnv));
  if(REVIEWED_PURPOSES.includes(p))assert.throws(()=>keyring.decryptValue(newWrite,ctx(p),env),/Unknown encryption keyId/);
  else assert.equal(keyring.decryptValue(newWrite,ctx(p),env),'synthetic-new');
 }
 assert.deepEqual(verifySelectiveDekRotation(verification(x)),x.result.proof);
 assert.equal(x.result.proof.retainedHistoricalCiphertextsVerified,true);assert.equal(x.result.proof.actualOwnerEvidenceVerified,false);
 assert.equal(x.result.proof.rotationAuthorized,false);assert.equal(x.result.proof.rollbackRequiresCompatibilityConfig,true);
 for(const k of Object.keys(env).filter(k=>k!==KEY)){assert.equal(x.compatibilityEnv[k],env[k]);assert.equal(x.activeEnv[k],env[k]);}
 assert.equal(blind.blindIndex('contact-email','email','test@example.invalid',env),blind.blindIndex('contact-email','email','test@example.invalid',x.activeEnv));
 assert.equal(keyring.hashTinValue('fixture',env),keyring.hashTinValue('fixture',x.activeEnv));
 assert.deepEqual(Object.keys(x.result.compatibilityPatch),[KEY]);assert.deepEqual(Object.keys(x.result.activePatch),[KEY]);
 assert(!JSON.stringify(x.result).includes('w1.'));assert(!inspect(x.result).includes('w1.'));
 assert.throws(()=>{x.result.activePatch[KEY]='invalid';},TypeError);
});
test('single-purpose selection only; selected version and values are fresh and independent',()=>{
 const env=fixture(),x=candidates(plan(env,['messaging'],'m2')),y=candidates(plan(env,['messaging'],'m2'));
 assert.equal(parse(x.activeEnv).length,25);
 assert.notEqual(parse(x.activeEnv).at(-1).wrapped,parse(y.activeEnv).at(-1).wrapped);
 assert.equal(keyring.loadKeyring(x.activeEnv).activeByPurpose.get('jsonb').keyId,'jsonb-bootstrap-1');
 rejects(()=>prepareSelectiveDekRotation(plan(x.activeEnv,['messaging'],'m2')),'duplicate_or_stale_key_id');
});
test('reject stale snapshot, duplicate/unsupported selection, malformed version, extra fake evidence and accessors',()=>{
 const env=fixture(),x=plan(env);
 rejects(()=>prepareSelectiveDekRotation({...x,expectedCurrentEnv:{...env,SOME_OTHER_FLAG:'changed'}}),'stale_snapshot');
 rejects(()=>prepareSelectiveDekRotation({...x,expectedCurrentEnv:env}),'independent_snapshot_required');
 for(const purposes of [[],['messaging','messaging'],['payout'],['contact'],['messaging','jsonb','payout'],new Array(1),['MESSAGING']])rejects(()=>prepareSelectiveDekRotation({...x,purposes}),'invalid_purpose_subset');
 rejects(()=>prepareSelectiveDekRotation({...x,version:'bootstrap'}),'invalid_version');
 rejects(()=>prepareSelectiveDekRotation({...x,actualOwnerEvidenceVerified:true}),'invalid_request');
 const getter={...x};Object.defineProperty(getter,'version',{get(){throw Error('must not run');},enumerable:true});
 rejects(()=>prepareSelectiveDekRotation(getter),'invalid_request');
 // An untrusted object throwing a lookalike refusal must not propagate a
 // raw value/error even if it pretends to be this helper's own error code.
 const hostile=new Proxy({}, {getPrototypeOf(){throw Object.assign(new Error('nonpublic fixture detail'),{code:'selective_dek_invalid_request'});}});
 rejects(()=>prepareSelectiveDekRotation({...x,currentEnv:hostile}),'verification_failed');
});
test('reject unwrapped, invalid, duplicate, partial, unknown-entry, or noncanonical current keyring',()=>{
 const env=fixture();
 rejects(()=>prepareSelectiveDekRotation(plan({...env,[KEY]:''})),'invalid_ring');
 rejects(()=>prepareSelectiveDekRotation(plan({...env,OXSTEED_KEK:'a'})),'invalid_key');
 rejects(()=>prepareSelectiveDekRotation(plan(withEntries(env,[...parse(env),parse(env)[0]]))),'invalid_ring');
 rejects(()=>prepareSelectiveDekRotation(plan(withEntries(env,parse(env).filter(k=>k.purpose!=='jsonb')))),'invalid_ring');
 const unknown=parse(env);unknown[0].surprise=true;
 rejects(()=>prepareSelectiveDekRotation(plan(withEntries(env,unknown))),'invalid_ring_entry');
 const duplicate=env[KEY].replace('"status":"active"','"status":"retired","status":"active"');
 rejects(()=>prepareSelectiveDekRotation(plan({...env,[KEY]:duplicate})),'noncanonical_ring');
});
test('reject arbitrary candidate roots/flags/old wrappers/status drift, missing compat or wrong ID',()=>{
 const env=fixture(),x=candidates(plan(env)),v=verification(x);
 for(const key of ['OXSTEED_KEK','ENCRYPTION_KEY','OXSTEED_BLIND_INDEX_KEY','OXSTEED_TIN_HMAC_KEY','JWT_SECRET','SOME_OTHER_FLAG']){
  rejects(()=>verifySelectiveDekRotation({...v,activeEnv:{...v.activeEnv,[key]:'changed'}}),'unapproved_env_change');
 }
 rejects(()=>verifySelectiveDekRotation({...v,compatibilityEnv:env}),'inventory_mismatch');
 const existing=parse(v.activeEnv),i=existing.findIndex(k=>k.status==='retired'&&k.purpose==='contact');
 // Rewrapping the same old key changes the old wrapped bytes; refuse even
 // though the keyring is cryptographically valid and all reads would pass.
 const k=Buffer.from(env.OXSTEED_KEK,'hex'),oldKey=keyring.unwrapDek(k,existing[i].keyId,existing[i].purpose,existing[i].wrapped);
 existing[i].wrapped=keyring.wrapDek(k,existing[i].keyId,existing[i].purpose,oldKey);
 rejects(()=>verifySelectiveDekRotation({...v,activeEnv:withEntries(v.activeEnv,existing)}),'old_entry_changed');
 oldKey.fill(0);k.fill(0);
 const a=parse(v.activeEnv);a[a.length-1].status='retired';
 rejects(()=>verifySelectiveDekRotation({...v,activeEnv:withEntries(v.activeEnv,a)}),'invalid_ring');
 rejects(()=>verifySelectiveDekRotation({...v,purposes:['messaging']}),'inventory_mismatch');
});
test('cryptographically valid forged candidate with reused old/root/new material is refused',()=>{
 const env=fixture(),x=candidates(plan(env)),v=verification(x),kek=Buffer.from(env.OXSTEED_KEK,'hex');
 const old=keyring.loadKeyring(env).activeByPurpose.get('contact').dek;
 for(const material of [old,Buffer.from(env.OXSTEED_KEK,'hex'),Buffer.from(env.OXSTEED_TIN_HMAC_KEY,'hex'),Buffer.from(env.OXSTEED_BLIND_INDEX_KEY,'hex'),Buffer.alloc(32)]){
  const compat=parse(v.compatibilityEnv),active=parse(v.activeEnv),idx=compat.length-1,entry=compat[idx];
  const forged=keyring.wrapDek(kek,entry.keyId,entry.purpose,material);
  compat[idx].wrapped=forged;active[idx].wrapped=forged;
  rejects(()=>verifySelectiveDekRotation({...v,compatibilityEnv:withEntries(v.compatibilityEnv,compat),activeEnv:withEntries(v.activeEnv,active)}),'reused_key_material');
  material.fill(0);
 }
 const compat=parse(v.compatibilityEnv),active=parse(v.activeEnv),first=compat.at(-2),second=compat.at(-1);
 const newDek=keyring.unwrapDek(kek,first.keyId,first.purpose,first.wrapped),forged=keyring.wrapDek(kek,second.keyId,second.purpose,newDek);
 compat.at(-1).wrapped=forged;active.at(-1).wrapped=forged;
 rejects(()=>verifySelectiveDekRotation({...v,compatibilityEnv:withEntries(v.compatibilityEnv,compat),activeEnv:withEntries(v.activeEnv,active)}),'reused_key_material');
 newDek.fill(0);kek.fill(0);
});
