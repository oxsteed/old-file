'use strict';
const keyring=require('../utils/encryptionKeyring');
const {encryptSignature,SIGNATURE_CONTEXTS}=require('../security/phase2IdentityFields');
const {runOwnerW9SignatureCoverage,applyW9SignatureMigration,testOnly:{verifyW9SignatureCoverage,buildW9SignatureCasPlan}}=require('../security/w9SignatureCoverage');
const kek='41'.repeat(32),legacy='42'.repeat(32);
const fixtureKeys=keyring.generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:legacy});
const env={OXSTEED_KEK:kek,ENCRYPTION_KEY:legacy,OXSTEED_DEK_KEYRING:JSON.stringify(fixtureKeys)};
const owner='00000000-0000-4000-8000-000000000111';
const value='  synthetic opaque data only  ';
const base={id:'-2147483648',user_id:owner,signed_at:'2026-01-01 12:00:00.123456+00',created_at:'2026-01-01 12:00:00.123456+00',year_applicable:2026,signature_data:null,signature_data_encrypted:null};
const current={...base,signature_data_encrypted:encryptSignature('w9',owner,value,env)};
const context={...SIGNATURE_CONTEXTS.w9,rowId:owner};
function clientFixture(rows=[],{badPosture=false,badPk=false}={}){
  return {query:jest.fn(async sql=>{
    if(sql.includes('current_setting'))return{rows:[{isolation:'repeatable read',read_only:badPosture?'off':'on',row_security:'off'}]};
    if(sql.includes('FROM pg_index'))return{rows:[{name:'id',type:badPk?'bigint':'integer'}]};
    if(sql.includes('FROM pg_class'))return{rows:[{relkind:'r',children:false}]};
    if(sql.includes('FROM public.w9_records'))return{rows};
    return{rows:[]};
  })};
}
test('source-off owner proof refuses before DB acquisition; no mutation entrypoint',async()=>{
  const pool={connect:jest.fn()};
  await expect(runOwnerW9SignatureCoverage({pool})).rejects.toThrow('disabled');
  expect(pool.connect).not.toHaveBeenCalled();expect(()=>applyW9SignatureMigration()).toThrow('inactive');
});
test.each([
  {OXSTEED_KEK:kek},{...env,OXSTEED_KEK:undefined},{...env,ENCRYPTION_KEY:'invalid'},
  {...env,OXSTEED_DEK_KEYRING:'{}'},
  {...env,OXSTEED_DEK_KEYRING:JSON.stringify(fixtureKeys.map((k,i)=>i?k:{...k,wrapped:k.wrapped+'='}))},
])('invalid explicit key config fails before any SQL',async bad=>{
  const client=clientFixture();
  await expect(verifyW9SignatureCoverage(client,{env:bad})).rejects.toThrow('Explicit W9 signature proof keys required');
  expect(client.query).not.toHaveBeenCalled();
});
test.each([{batchSize:0},{maxRows:20001},{maxDurationMs:Infinity}])('invalid bounds rejected before SQL',async limits=>{
  const client=clientFixture();
  await expect(verifyW9SignatureCoverage(client,{env,limits})).rejects.toThrow('bounds');
  expect(client.query).not.toHaveBeenCalled();
});
test.each([{badPosture:true},{badPk:true}])('bad transaction/schema refuses proof and rolls back',async opts=>{
  const client=clientFixture([],opts);
  await expect(verifyW9SignatureCoverage(client,{env})).rejects.toThrow('no usable proof');
  expect(client.query.mock.calls.at(-1)).toEqual(['ROLLBACK']);
});
test('current exact opaque value authenticates; no legal/TIN claims or raw evidence output',async()=>{
  const client=clientFixture([current]);
  const report=await verifyW9SignatureCoverage(client,{env});
  expect(report).toMatchObject({complete:true,checked:1,activeGeneration:1,zeroCoverageDebt:true,legalValidityAssessed:false,tinCoverageAssessed:false,sameOwnerTransplantDetectable:false});
  expect(JSON.stringify(report)).not.toContain(value);
  expect(JSON.stringify(report)).not.toContain(owner);
  expect(JSON.stringify(report)).not.toContain(base.id);
  expect(client.query.mock.calls.map(([sql])=>sql).join(' ')).not.toMatch(/tin_encrypted|legal_name|ssn_last4|address/);
});
test('same-owner transplant is intentionally not detectable under existing AAD',async()=>{
  expect((await verifyW9SignatureCoverage(clientFixture([{...current,id:'2147483647'}]),{env})).activeGeneration).toBe(1);
});
test('both missing, blank, mismatch, unknown metadata and ownerless legal evidence never planned',()=>{
  for(const row of [
    base,{...base,signature_data:''},{...base,signature_data:'  '},{...base,signature_data:value,user_id:null},
    {...current,signature_data:value.trim()},{...current,user_id:null},{...current,signed_at:'infinity'},
    {...current,signature_data:value,signature_data_encrypted:''},
  ])expect(buildW9SignatureCasPlan(row,env)).toBeNull();
});
test('no normalizing, re-signing, or changing legal timestamp/year; CAS guards exact mirrors and metadata',()=>{
  const plan=buildW9SignatureCasPlan({...base,signature_data:value},env);
  expect(plan.params[0]).toBe(base.id);
  expect(keyring.decryptValue(plan.params[1],context,env)).toBe(value);
  expect(plan.params[3]).toBe(value);
  expect(plan.params[5]).toBe(base.signed_at);
  expect(plan.params[6]).toBe(base.year_applicable);
  for(const field of ['user_id','signature_data','signature_data_encrypted','signed_at','year_applicable','created_at'])expect(plan.sql).toContain(field+' IS NOT DISTINCT FROM');
  expect(plan.sql.split('WHERE')[0]).not.toMatch(/signed_at|year_applicable|created_at|tin|legal_name|address/);
});
test('retained exact signature preserves ciphertext rather than re-encrypting',()=>{
  const plan=buildW9SignatureCasPlan({...current,signature_data:value},env);
  expect(plan.params[1]).toBe(current.signature_data_encrypted);
});
test('synthetic different column same owner/tax cipher fails signature auth, never reused',async()=>{
  const otherColumn=encryptSignature('w9',owner,value,env);
  const tinLike=keyring.encryptValue(value,{...context,column:'tin_encrypted'},env);
  expect(otherColumn).not.toBe(tinLike);
  const result=await verifyW9SignatureCoverage(clientFixture([{...current,signature_data_encrypted:tinLike}]),{env});
  expect(result).toMatchObject({authenticationFailed:1,manualReview:1,zeroCoverageDebt:false});
});
