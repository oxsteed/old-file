'use strict';
const keyring=require('../utils/encryptionKeyring');
const {encryptBirthYear,BIRTH_YEAR_CONTEXT}=require('../security/phase2IdentityFields');
const {runOwnerVerifyBirthYearCoverage,applyVerifyBirthYearMigration,testOnly:{verifyBirthYearCoverage,buildBirthYearCasPlan}}=require('../security/verifyBirthYearCoverage');
const kek='51'.repeat(32),legacy='52'.repeat(32);
const keys=keyring.generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:legacy});
const env={OXSTEED_KEK:kek,ENCRYPTION_KEY:legacy,OXSTEED_DEK_KEYRING:JSON.stringify(keys)};
const owner='00000000-0000-4000-8000-000000000111';
const other='00000000-0000-4000-8000-000000000222';
const base={id:'00000000-0000-0000-0000-000000000000',user_id:owner,birth_year:null,birth_year_encrypted:null,
  age_attested_at:'2026-01-01 12:00:00.123456+00',entity_type:'person',status:'active',tier:0,
  created_at:'2026-01-01 12:00:00.123456+00',updated_at:'2026-01-01 12:00:00.123456+00'};
const current={...base,birth_year_encrypted:encryptBirthYear(owner,1987,env)};
function clientFixture(rows=[],{badPosture=false,badPk=false,badOwner=false}={}){
  return {query:jest.fn(async sql=>{
    if(sql.includes('current_setting'))return{rows:[{isolation:'repeatable read',read_only:badPosture?'off':'on',row_security:'off'}]};
    if(sql.includes('FROM pg_index i JOIN'))return{rows:[{name:'id',type:badPk?'bigint':'uuid'}]};
    if(sql.includes('FROM pg_class'))return{rows:[{relkind:'r',children:false}]};
    if(sql.includes('AS unique_owner'))return{rows:[{attnotnull:true,unique_owner:!badOwner}]};
    if(sql.includes('FROM public.verify_identities'))return{rows};
    return{rows:[]};
  })};
}
test('hard-off owner proof and apply refuse before SQL',async()=>{
  const pool={connect:jest.fn()};await expect(runOwnerVerifyBirthYearCoverage({pool})).rejects.toThrow('disabled');
  expect(pool.connect).not.toHaveBeenCalled();expect(()=>applyVerifyBirthYearMigration()).toThrow('inactive');
});
test.each([
  {OXSTEED_KEK:kek},{...env,OXSTEED_KEK:undefined},{...env,ENCRYPTION_KEY:'invalid'},
  {...env,OXSTEED_DEK_KEYRING:'{}'},
  {...env,OXSTEED_DEK_KEYRING:JSON.stringify(keys.map((k,i)=>i?k:{...k,wrapped:k.wrapped+'='}))},
])('invalid explicit key config fails before SQL',async bad=>{
  const client=clientFixture();
  await expect(verifyBirthYearCoverage(client,{env:bad})).rejects.toThrow('Explicit Verify birth-year proof keys required');
  expect(client.query).not.toHaveBeenCalled();
});
test.each([{batchSize:0},{maxRows:50001},{maxDurationMs:Infinity}])('invalid bounds rejected before SQL',async limits=>{
  const client=clientFixture();await expect(verifyBirthYearCoverage(client,{env,limits})).rejects.toThrow('bounds');
  expect(client.query).not.toHaveBeenCalled();
});
test.each([{badPosture:true},{badPk:true},{badOwner:true}])('schema or posture drift fails generically',async opts=>{
  const client=clientFixture([],opts);await expect(verifyBirthYearCoverage(client,{env})).rejects.toThrow('no usable proof');
  expect(client.query.mock.calls.at(-1)).toEqual(['ROLLBACK']);
});
test('authenticated canonical year proves narrow mirror only, no values/owner IDs',async()=>{
  const result=await verifyBirthYearCoverage(clientFixture([current]),{env});
  expect(result).toMatchObject({complete:true,checked:1,activeGeneration:1,zeroCoverageDebt:true,
    historicalTransferBindingProved:false,ageEligibilityAssessed:false});
  expect(JSON.stringify(result)).not.toContain('1987');expect(JSON.stringify(result)).not.toContain(owner);
  expect(JSON.stringify(result)).not.toContain(base.id);
});
test('missing after attestation is quarantined; unattested optional birth year is absent, not age proof',async()=>{
  expect(await verifyBirthYearCoverage(clientFixture([base]),{env})).toMatchObject({missingAttested:1,manualReview:1,zeroCoverageDebt:false});
  const absent={...base,age_attested_at:null};
  expect(await verifyBirthYearCoverage(clientFixture([absent]),{env})).toMatchObject({absentUnattested:1,zeroCoverageDebt:true,ageEligibilityAssessed:false});
});
test('owner transfer ciphertext mismatch is quarantined even with retained legacy; never recover previous owner',async()=>{
  const changed={...current,user_id:other,birth_year:1987};
  expect(await verifyBirthYearCoverage(clientFixture([changed]),{env})).toMatchObject({authenticationFailed:1,manualReview:1,zeroCoverageDebt:false});
  expect(buildBirthYearCasPlan(changed,env)).toBeNull();
});
test.each([' 1987','01987','1987.0','1899','2101',''])('noncanonical ciphertext year %s rejected',value=>{
  const row={...current,birth_year_encrypted:keyring.encryptValue(value,{...BIRTH_YEAR_CONTEXT,rowId:owner},env)};
  expect(buildBirthYearCasPlan(row,env)).toBeNull();
});
test('exact storage value and CAS owner/timestamps/identity metadata; no age/status mutation',()=>{
  const plan=buildBirthYearCasPlan({...base,birth_year:1987},env);
  expect(keyring.decryptValue(plan.params[1],{...BIRTH_YEAR_CONTEXT,rowId:owner},env)).toBe('1987');
  expect(plan.params[0]).toBe(base.id);
  for(const field of ['user_id','birth_year','birth_year_encrypted','age_attested_at','entity_type','status','tier','created_at','updated_at'])expect(plan.sql).toContain(field+' IS NOT DISTINCT FROM');
  expect(plan.sql.split('WHERE')[0]).not.toMatch(/age_attested_at|status|tier|updated_at|user_id/);
  expect(buildBirthYearCasPlan({...current,birth_year:1987},env).params[1]).toBe(current.birth_year_encrypted);
  expect(buildBirthYearCasPlan({...current,birth_year:1988},env)).toBeNull();
});
