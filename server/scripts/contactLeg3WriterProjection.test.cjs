'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {ACTIVATION,SITES,projectRuntimeWrite,projectSyntheticWrite:project}=require('../staging/contact-leg3/writerProjection');
const {userContactColumns}=require('../security/contactFields');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const repo=path.resolve(__dirname,'../..');
const read=p=>fs.readFileSync(path.join(repo,p),'utf8');
const rowId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const env={OXSTEED_KEK:'12'.repeat(32),OXSTEED_BLIND_INDEX_KEY:'23'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'leg3fixture'}));
const email='fixture@oxsteed.internal',phone='+1 (123) 456-7890';
function params(site,contact,scope=SITES[site].scope){
  return {site,scope,rowId,tuple:userContactColumns(rowId,contact,env),env};
}
function fixtureContact(contract){
  switch(contract.kind){
    case 'insert_both':case 'dynamic':case 'blocked':return {email,phone};
    case 'insert_email':case 'email':return {email:contract.scope==='isolated_practice'?'practice-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa-customer@users.invalid':email};
    default:return {phone};
  }
}
test('all leg3 writer authority remains permanently OFF and rejects forged proof',()=>{
  assert.deepEqual(ACTIVATION,{encryptedWrites:false,productionProjectionAuthorized:false});
  assert.equal(require('../security/userContactReadActivation').encryptedReads,true);
  assert.ok(Object.values(require('../security/userContactSuccessorActivation')).every(x=>x===false));
  for(const arg of [undefined,{approved:true,encryptedWrites:true},{site:'agent-create',env,verified:true}])
    assert.throws(()=>projectRuntimeWrite(arg),{code:'contact_leg3_projection_unavailable'});
});
test('current 21 + isolated 1 logical site accounting, including both OTP branches and blocked sites',()=>{
  const inv=JSON.parse(read('docs/encryption-contact-leg3-prep/inventory.json'));
  const sites=Object.values(SITES);
  assert.equal(sites.filter(x=>x.scope==='ordinary').length,21);
  assert.equal(sites.filter(x=>x.scope==='isolated_practice').length,1);
  for(const row of inv.writers){
    const found=sites.filter(x=>'server/'+x.source===row.source&&x.scope===row.scope);
    assert.equal(found.length,row.logicalSites);
    const src=read(row.source).split('\n');
    const actual=src.flatMap((s,i)=>s.includes('userContactColumns(')&&!s.trim().startsWith('//')?[i+1]:[]);
    assert.deepEqual(found.flatMap(x=>x.lines).sort((a,b)=>a-b),actual);
  }
  assert.deepEqual(Object.keys(SITES).filter(x=>SITES[x].kind==='blocked'),['retained-restoration','broad-legacy-sweeper']);
});
test('all 20 projected synthetic sites return only canonical ciphertext/index and boolean metadata, never authorization',()=>{
  let count=0;
  for(const [site,c] of Object.entries(SITES)){
    const input=params(site,fixtureContact(c));
    if(c.kind==='blocked'){assert.throws(()=>project(input));continue;}
    const result=project(input);count++;
    assert.equal(result.canWrite,false);assert.equal(result.canActivate,false);
    assert.equal(result.operationalCoverageProven,false);assert.equal(result.syntheticOnly,true);
    assert.equal(Object.isFrozen(result.columns),true);
    for(const plain of [input.tuple.email,input.tuple.phone].filter(Boolean))assert.ok(!JSON.stringify(result).includes(plain));
    assert.ok(Object.keys(result.columns).every(k=>['is_internal_contact_domain','contact_phone_us_shape','email_encrypted','email_blind_index','phone_encrypted','phone_blind_index'].includes(k)));
    if(c.kind==='verified_phone')assert.equal(result.verifiedAliasPolicy,'preserve_existing_otp_only');
  }
  assert.equal(count,20);
});
test('optional omission, explicit dynamic clear, supplied false and email-only insert remain distinct',()=>{
  for(const site of ['admin-self-profile','auth-profile','mobile-profile']){
    assert.deepEqual(project(params(site,{})).columns,{});
    assert.deepEqual(project(params(site,{phone:null})).columns,{});
    assert.equal(project(params(site,{phone:'1234567890'})).columns.contact_phone_us_shape,false);
  }
  const clear=project(params('super-admin-user-edit',{phone:null})).columns;
  assert.deepEqual(clear,{contact_phone_us_shape:false,phone_encrypted:null,phone_blind_index:null});
  const insert=project(params('super-admin-create',{email})).columns;
  assert.equal(insert.contact_phone_us_shape,false);assert.equal(insert.phone_encrypted,null);
  assert.throws(()=>project(params('admin-phone-otp',{phone:null})));
  assert.throws(()=>project(params('email-change-confirm',{email:null})));
});
test('wrong row, key/index, ciphertext, scope, field or forged approval all deny and never surface values',()=>{
  const x=params('registration-verify',{email,phone});
  const deny=v=>assert.throws(()=>project(v),{code:'contact_leg3_projection_unavailable'});
  deny({...x,rowId:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'});
  deny({...x,env:{...env,OXSTEED_BLIND_INDEX_KEY:'45'.repeat(32)}});
  deny({...x,tuple:{...x.tuple,email_blind_index:'0'.repeat(64)}});
  deny({...x,tuple:{...x.tuple,email:'different@oxsteed.internal'}});
  deny({...x,tuple:{...x.tuple,email_encrypted:x.tuple.phone_encrypted}});
  deny({...x,tuple:{...x.tuple,phone_number:phone}});
  deny({...x,scope:'isolated_practice'});
  deny(params('practice-world-create',{email},'isolated_practice'));
  deny(params('practice-world-create',{email:'practice-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa-customer@users.invalid'},'ordinary'));
  deny({...x,env:{ENCRYPTION_KEY:'11'.repeat(32)}});
  // Valid retired bootstrap ciphertext under the same dedicated BI is not
  // the active DEK proof a proposed new strict writer requires.
  const old={ENCRYPTION_KEY:'34'.repeat(32),OXSTEED_BLIND_INDEX_KEY:env.OXSTEED_BLIND_INDEX_KEY};
  const current={...env,OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,oldEncryptionKeyHex:old.ENCRYPTION_KEY,version:'nextfixture'}))};
  deny({...x,env:current,tuple:userContactColumns(rowId,{email,phone},old)});
  deny({...x,verified:true});
  deny({...x,site:'retained-restoration'});
  deny({...x,site:'broad-legacy-sweeper'});
});
test('no active schema, registry, or runtime entrypoint mounts staged projection',()=>{
  const registry=require('../security/dataClassificationRegistry.json');
  assert.equal(registry.tables['public.users'].contact_phone_us_shape,undefined);
  const active=read('server/index.js');
  assert.ok(!active.includes('staging/contact-leg3'));
  for(const file of new Set(Object.values(SITES).map(x=>x.source))){
    assert.ok(!read('server/'+file).includes('staging/contact-leg3'));
  }
  for(const field of ['email','phone'])assert.equal(registry.tables['public.users'][field][1],'plaintext-debt');
});
