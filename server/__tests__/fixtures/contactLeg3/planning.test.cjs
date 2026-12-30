'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {plannedWriterActivation,derivedContactMetadata,createFixtureWriteProjection,fixtureKeyPosture,fixtureTupleMatches}=require('./planning.cjs');
const {userContactColumns}=require('../../../security/contactFields');
const {generateExplicitKeyring,bootstrapKeyId,deriveBootstrapDek,wrapDek,PURPOSES}=require('../../../utils/encryptionKeyring');
const repo=path.resolve(__dirname,'../../../..');
const read=p=>fs.readFileSync(path.join(repo,p),'utf8');

test('all current and proposed activation literals remain hard off; fixture cannot read env as a switch',()=>{
  assert.equal(require('../../../security/userContactReadActivation').encryptedReads,false);
  assert.equal(Object.values(require('../../../security/userContactSuccessorActivation')).every(x=>x===false),true);
  assert.deepEqual(plannedWriterActivation,{encryptedWrites:false});
  assert.throws(()=>createFixtureWriteProjection({encrypted:true,strictReads:false}));
  assert.throws(()=>createFixtureWriteProjection({encrypted:'true',strictReads:true}));
  assert.equal(createFixtureWriteProjection({untrustedFlag:true}).encrypted,false);
});

test('canonical marker shapes preserve false vs omitted and legacy source predicate',()=>{
  const env={ENCRYPTION_KEY:'34'.repeat(32)};
  const c=userContactColumns('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',{email:' A@OxSteed.Internal ',phone:'+1 (123) 456-7890'},env);
  const strict=createFixtureWriteProjection({encrypted:true,strictReads:true});
  assert.equal(createFixtureWriteProjection().value(c,'email'),'a@oxsteed.internal');
  assert.equal(strict.field('email'),'is_internal_contact_domain');
  assert.equal(strict.field('phone'),'contact_phone_us_shape');
  assert.equal(strict.value(c,'email'),true);
  assert.equal(strict.value(c,'phone'),true);
  assert.equal(strict.optionalPhone({phone:'1234567890'}),false);
  assert.equal(strict.optionalPhone({phone:null}),null);
  assert.equal(strict.value({phone:null},'phone'),false);
  assert.equal(derivedContactMetadata('email',null),null);
  assert.equal(derivedContactMetadata('phone','abc+1 123-456-7890'),true);
  assert.throws(()=>strict.value({},'phone'));
  assert.throws(()=>strict.field('phone_e164'));
});

test('wrapped bootstrap continuity and dedicated index proof are distinct, even with explicit KEK',()=>{
  const old=Buffer.from('34'.repeat(32),'hex'),kek=Buffer.from('56'.repeat(32),'hex');
  const env={OXSTEED_KEK:kek.toString('hex'),OXSTEED_BLIND_INDEX_KEY:'78'.repeat(32)};
  const continuity=PURPOSES.map(purpose=>{
    const keyId=bootstrapKeyId(purpose);
    return {keyId,purpose,status:'active',wrapped:wrapDek(kek,keyId,purpose,deriveBootstrapDek(old,purpose))};
  });
  assert.throws(()=>fixtureKeyPosture({ENCRYPTION_KEY:old.toString('hex')}));
  assert.throws(()=>fixtureKeyPosture({...env,OXSTEED_DEK_KEYRING:JSON.stringify(continuity)}));
  const explicit={...env,OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'fixture'}))};
  assert.throws(()=>fixtureKeyPosture({...explicit,OXSTEED_BLIND_INDEX_KEY:undefined}));
  assert.deepEqual(fixtureKeyPosture(explicit),{syntheticOnly:true,productionReady:false,encryptionActivationAuthorized:false});
});

test('row-bound ciphertext, BI, metadata drift and unknown/deleted scope refuse synthetic tuple proof',()=>{
  const env={ENCRYPTION_KEY:'34'.repeat(32)};
  const row={...userContactColumns('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',{email:'fixture@example.invalid',phone:null},env),
    deleted_at:null,is_internal_contact_domain:false,contact_phone_us_shape:false};
  assert.equal(fixtureTupleMatches(row,env),true);
  assert.equal(fixtureTupleMatches({...row,id:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'},env),false);
  assert.equal(fixtureTupleMatches({...row,email_blind_index:'0'.repeat(64)},env),false);
  assert.equal(fixtureTupleMatches({...row,email_encrypted:null},env),false);
  assert.equal(fixtureTupleMatches({...row,contact_phone_us_shape:null},env),false);
  assert.equal(fixtureTupleMatches({...row,deleted_at:'2026-12-30'},env),false);
  assert.equal(fixtureTupleMatches({...row,phone:undefined},env),false);
});

test('current immutable schema and registry prove leg3 remains a separate dependency migration',()=>{
  const sql=read('server/migrations/20261227051400_users_contact_successor_indexes.sql');
  for(const source of ['NEW.email IS DISTINCT FROM OLD.email','NEW.phone IS DISTINCT FROM OLD.phone',
    'NEW.email_encrypted IS DISTINCT FROM OLD.email_encrypted','NEW.email_blind_index IS DISTINCT FROM OLD.email_blind_index'])
    assert.ok(sql.includes(source));
  const registry=require('../../../security/dataClassificationRegistry.json');
  for(const field of ['email','phone']){
    assert.equal(registry.tables['public.users'][field][1],'plaintext-debt');
    assert.ok(registry.debtBaseline.includes('public.users.'+field));
    assert.equal(registry.tables['public.users'][field+'_encrypted'][1],'encrypted');
    assert.equal(registry.tables['public.users'][field+'_blind_index'][1],'hashed');
    assert.equal(registry.tables['public.user_contact_successor_indexes'][field+'_blind_index'][1],'hashed');
  }
  assert.equal(registry.tables['public.users'].contact_phone_us_shape,undefined);
});

test('current source inventory distinguishes ordinary and practice lexical accounting without claiming leg3 coverage',()=>{
  const inv=JSON.parse(read('docs/encryption-contact-leg3-prep/inventory.json'));
  const contract=read(inv.sourceContract);
  assert.equal(inv.leg3RuntimeVariantsIntegrated,0);
  for(const flag of ['operationalCoverageProven','ownerEvidenceVerified','strictReaderActivated','encryptedOnlyWritesActivated','plaintextRetirementAuthorized'])
    assert.equal(inv[flag],false);
  const expected={ordinary:[],isolated_practice:[]};
  for(const [scope,label] of [['ordinary','product'],['isolated_practice','isolatedPractice']]){
    const block=contract.split('const '+label+'=Object.freeze({')[1].split('});')[0];
    for(const m of block.matchAll(/'([^']+)':\[(\d+),(\d+),(\d+),(\d+)\]/g))
      expected[scope].push({source:'server/'+m[1],scope,canonicalHelperLexicalOccurrences:Number(m[2]),
        successorHookLexicalOccurrences:Number(m[3]),logicalSites:Number(m[4]),successorStagedSites:Number(m[5]),
        leg3Disposition:'unreconciled_preserve_current_writers'});
  }
  assert.deepEqual(inv.writers,[...expected.ordinary,...expected.isolated_practice]);
  assert.equal(new Set(inv.writers.map(x=>x.source)).size,inv.writers.length);
  for(const entry of inv.writers){
    const src=read(entry.source);
    assert.equal((src.match(/\buserContactColumns\s*\(/g)||[]).length,entry.canonicalHelperLexicalOccurrences);
    assert.equal((src.match(/\bfinishUserContactSuccessorWrite\s*\(/g)||[]).length,entry.successorHookLexicalOccurrences);
  }
  const sum=(rows,k)=>rows.reduce((n,row)=>n+row[k],0);
  assert.equal(sum(expected.ordinary,'logicalSites'),21);
  assert.equal(sum(expected.ordinary,'successorStagedSites'),20);
  assert.equal(sum(expected.isolated_practice,'logicalSites'),1);
  assert.equal(sum(expected.isolated_practice,'successorStagedSites'),1);
});
