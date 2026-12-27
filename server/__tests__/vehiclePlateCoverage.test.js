'use strict';
const keyring=require('../utils/encryptionKeyring');
const {encryptPlate,serializeVehicle}=require('../security/phase2IdentityFields');
const {runOwnerPlateCoverage,applyPlateMigration,testOnly:{verifyPlateCoverage,buildPlateCasPlan}}=require('../security/vehiclePlateCoverage');
const kek='31'.repeat(32),legacy='32'.repeat(32);
const keys=keyring.generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:legacy});
const env={OXSTEED_KEK:kek,ENCRYPTION_KEY:legacy,OXSTEED_BLIND_INDEX_KEY:'33'.repeat(32),OXSTEED_DEK_KEYRING:JSON.stringify(keys)};
const owner='00000000-0000-4000-8000-000000000111';
const value='SYNTHETIC-PLATE-X1';
const base={id:'9007199254740993',owner_user_id:owner,label:'Synthetic vehicle',active:true,plate:null,
  plate_encrypted:null,plate_blind_index:null,plate_last4:null};
const current={...base,...encryptPlate(owner,value,env)};
function clientFixture(rows=[],{badPosture=false,badPk=false}={}){
  return {query:jest.fn(async sql=>{
    if(sql.includes('current_setting'))return{rows:[{isolation:'repeatable read',read_only:badPosture?'off':'on',row_security:'off'}]};
    if(sql.includes('FROM pg_index'))return{rows:[{name:'id',type:badPk?'integer':'bigint'}]};
    if(sql.includes('FROM pg_class'))return{rows:[{relkind:'r',children:false}]};
    if(sql.includes('FROM public.delivery_vehicles'))return{rows};
    return{rows:[]};
  })};
}
test('literal owner gate refuses before any DB connect or mutation',async()=>{
  const pool={connect:jest.fn()};
  await expect(runOwnerPlateCoverage({pool})).rejects.toThrow('disabled');expect(pool.connect).not.toHaveBeenCalled();
  expect(()=>applyPlateMigration()).toThrow('inactive');
});
test.each([
  {OXSTEED_KEK:kek,OXSTEED_BLIND_INDEX_KEY:'33'.repeat(32)},
  {...env,OXSTEED_KEK:undefined},{...env,OXSTEED_BLIND_INDEX_KEY:undefined},
  {...env,OXSTEED_BLIND_INDEX_KEY:kek},{...env,OXSTEED_BLIND_INDEX_KEY:legacy},
  {...env,OXSTEED_DEK_KEYRING:'{}'},{...env,ENCRYPTION_KEY:'invalid'},
  {...env,OXSTEED_DEK_KEYRING:JSON.stringify(keys.map((k,i)=>i?k:{...k,wrapped:k.wrapped+'='}))},
])('explicit proof keys required before any SQL even empty data',async bad=>{
  const client=clientFixture();
  await expect(verifyPlateCoverage(client,{env:bad})).rejects.toThrow('Explicit vehicle plate proof keys required');
  expect(client.query).not.toHaveBeenCalled();
});
test.each([{batchSize:0},{maxRows:50001},{maxDurationMs:Infinity}])('invalid bounds fail before queries',async limits=>{
  const client=clientFixture();
  await expect(verifyPlateCoverage(client,{env,limits})).rejects.toThrow('Invalid vehicle plate proof bounds');
  expect(client.query).not.toHaveBeenCalled();
});
test.each([{badPosture:true},{badPk:true}])('bad snapshot/schema fails generically and rolls back',async opts=>{
  const client=clientFixture([],opts);
  await expect(verifyPlateCoverage(client,{env})).rejects.toThrow('no usable proof');
  expect(client.query.mock.calls.at(-1)).toEqual(['ROLLBACK']);
});
test('proof accepts current mirror but never claims unique row binding or arbitrary label coverage',async()=>{
  const report=await verifyPlateCoverage(clientFixture([current]),{env});
  expect(report).toMatchObject({complete:true,checked:1,activeGeneration:1,zeroCoverageDebt:true,
    allPresentValuesIndexable:true,sameOwnerTransplantDetectable:false,labelScan:'known-plate-only'});
  expect(JSON.stringify(report)).not.toContain(value);
  expect(JSON.stringify(report)).not.toContain(owner);
  expect(JSON.stringify(report)).not.toContain(base.id);
});
test('same-owner transplanted ciphertext cannot be distinguished by existing owner AAD alone',async()=>{
  const transplant={...current,id:'9007199254740994'};
  expect((await verifyPlateCoverage(clientFixture([transplant]),{env})).activeGeneration).toBe(1);
});
test('casefolded index matching is not exact display-value consistency; label mirrors and conflict are never planned',async()=>{
  expect(buildPlateCasPlan({...current,plate:value.toLowerCase()},env)).toBeNull();
  expect(buildPlateCasPlan({...current,label:'Van synthetic plate x1'},env)).toBeNull();
  expect(buildPlateCasPlan({...base,plate:value,label:'Van '+value},env)).toBeNull();
});
test('only authorized owner serializer preserves full plate; ops serializer excludes storage forms',()=>{
  expect(serializeVehicle(current,{includePlate:true},env).plate).toBe(value);
  const ops=serializeVehicle(current,{},env);
  expect(ops.plate).toBeNull();expect(ops.plate_last4).toBe('TEX1');
  expect(ops).not.toHaveProperty('plate_encrypted');expect(ops).not.toHaveProperty('plate_blind_index');
});
test('missing/invalid owner and malformed cipher cannot fall back to legacy planner',()=>{
  expect(buildPlateCasPlan({...base,owner_user_id:null,plate:value},env)).toBeNull();
  expect(buildPlateCasPlan({...current,plate:value,plate_encrypted:''},env)).toBeNull();
});
test('current ciphertext preserved for metadata correction, exact BIGINT and all mirror/label/owner/active CAS predicates',()=>{
  const row={...current,plate_blind_index:'5'.repeat(64),plate_last4:null};
  const plan=buildPlateCasPlan(row,env);
  expect(plan.params[0]).toBe(base.id);expect(plan.params[1]).toBe(current.plate_encrypted);
  expect(plan.params[2]).toBe(current.plate_blind_index);expect(plan.params[3]).toBe(current.plate_last4);
  for(const field of ['owner_user_id','plate','plate_encrypted','plate_blind_index','plate_last4','label','active']){
    expect(plan.sql).toContain(field+' IS NOT DISTINCT FROM');
  }
  expect(()=>buildPlateCasPlan({...row,id:9007199254740993},env)).not.toThrow();
  expect(buildPlateCasPlan({...row,id:9007199254740993},env)).toBeNull();
});
