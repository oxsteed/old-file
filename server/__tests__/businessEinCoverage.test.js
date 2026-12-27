'use strict';
const {generateExplicitKeyring,encryptValue,wrapDek}=require('../utils/encryptionKeyring');
const {encryptEin,EIN_CONTEXT}=require('../security/businessEin');
const {EIN_READ_MIGRATION_ACTIVE,EIN_AUTOMATIC_MUTATION_ACTIVE,requireExplicitEinKeys,verifyBusinessEinCoverage,applyBusinessEinMigration,testOnly}=require('../security/businessEinCoverage');
const {parseArgs}=require('../scripts/businessEinCoverage');
const {buildEinCasPlan}=testOnly;
const kek='1'.repeat(64),bi='2'.repeat(64);
const old={OXSTEED_KEK:kek,OXSTEED_BLIND_INDEX_KEY:bi,OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:kek,version:'fixture1'}))};
const env={...old,OXSTEED_DEK_KEYRING:JSON.stringify([...generateExplicitKeyring({newKekHex:kek,version:'fixture2'}),...JSON.parse(old.OXSTEED_DEK_KEYRING).map(x=>({...x,status:'retired'}))])};
const VALUE='TEST-1234',OTHER='TEST-4321';
const row=(id,parts={})=>({id,ein:null,ein_encrypted:null,ein_blind_index:null,ein_last4:null,...parts});
const configured=(id,opts=env)=>row(id,encryptEin(id,VALUE,opts));
const fakeDb=rows=>({query:jest.fn(async(sql,[after,limit])=>({
 rows:rows.filter(r=>after===null||Number(r.id)>Number(after)).slice(0,limit),
}))});
test('owner proof refuses derived, missing, invalid, shared or bootstrap-active keys before SQL even empty',async()=>{
 const bootstrapActive={...env,OXSTEED_DEK_KEYRING:JSON.stringify(JSON.parse(env.OXSTEED_DEK_KEYRING).map(k=>k.purpose==='tax'&&k.status==='active'?{...k,keyId:'tax-bootstrap-1',wrapped:wrapDek(Buffer.from(kek,'hex'),'tax-bootstrap-1','tax',Buffer.alloc(32,4))}:k))};
 const bad=[{}, {ENCRYPTION_KEY:'a'.repeat(64)}, {...env,OXSTEED_DEK_KEYRING:undefined},
  {...env,OXSTEED_KEK:undefined},{...env,OXSTEED_BLIND_INDEX_KEY:undefined,ENCRYPTION_KEY:'a'.repeat(64)},
  {...env,OXSTEED_BLIND_INDEX_KEY:kek},{...env,ENCRYPTION_KEY:kek},{...env,ENCRYPTION_KEY:bi},
  {...env,OXSTEED_BLIND_INDEX_KEY:'bad'},bootstrapActive];
 for(const e of bad){
  const db=fakeDb([]);
  await expect(verifyBusinessEinCoverage(db,{env:e})).rejects.toThrow(/proof keys required/);
  expect(db.query).not.toHaveBeenCalled();
 }
 expect(requireExplicitEinKeys(env)).toBe('tax-fixture2');
 const none=await verifyBusinessEinCoverage(fakeDb([]),{env});
 expect(none).toMatchObject({checked:0,complete:true,zeroCoverageDebt:true,activeKeyId:'tax-fixture2',blindIndexSource:'dedicated'});
});
test('bounded complete proof authenticates current generation, exact blind index and last4; counts all retained/invalid/absent shapes',async()=>{
 const rows=[
  row(-1),configured(1),row(2,{ein:VALUE}),row(3,{ein:''}),row(4,{ein:'  '}),
  row(5,{...encryptEin(5,VALUE,{...env,OXSTEED_BLIND_INDEX_KEY:'3'.repeat(64)}),ein:VALUE}),
  configured(6,old),row(7,{ein_last4:'1234'}),row(8,encryptEin(1,VALUE,env)),
  row(9,{...encryptEin(9,VALUE,env),ein:OTHER}),row(10,{...encryptEin(10,VALUE,env),ein_blind_index:null,ein_last4:null}),
  row(11,{ein:'???'}),row(12,{ein_encrypted:''}),
 ];
 const db=fakeDb(rows);
 const result=await verifyBusinessEinCoverage(db,{mode:'plan',batchSize:3,maxBatches:6,env});
 expect(result).toMatchObject({checked:13,batches:5,complete:true,zeroCoverageDebt:false,legacyNull:7,
  legacyEmpty:1,legacyWhitespace:1,legacyNonempty:4,absent:1,missingCiphertext:1,orphanMetadata:1,
  invalidCiphertext:2,invalidLegacy:1,legacyMismatch:1,activeGeneration:4,retiredGeneration:1,
  indexMismatch:1,indexMissing:1,last4Missing:1,planRows:6,planLegacyOnly:1,planBlankOnly:2,
  planRetainedLegacy:1,planMetadataRepair:2,planGenerationRotation:1,manualReview:5});
 expect(db.query.mock.calls.map(([,p])=>p)).toEqual([[null,3],['2',3],['5',3],['8',3],['11',3]]);
 expect(db.query.mock.calls.every(([sql])=>sql.startsWith('SELECT id,ein')&&!sql.includes('UPDATE'))).toBe(true);
 expect(JSON.stringify(result)).not.toContain(VALUE);
 expect(JSON.stringify(result)).not.toContain('ein_encrypted');
});
test('current zero-legacy proof only on complete rows; stale metadata, retired keys or incomplete scan block',async()=>{
 const good=[row(-1),configured(1),configured(2)];
 const pass=await verifyBusinessEinCoverage(fakeDb(good),{batchSize:2,maxBatches:2,env});
 expect(pass).toMatchObject({checked:3,activeGeneration:2,absent:1,zeroCoverageDebt:true});
 const partial=await verifyBusinessEinCoverage(fakeDb(good),{batchSize:1,maxBatches:1,env});
 expect(partial).toMatchObject({checked:1,complete:false,zeroCoverageDebt:false});
 for(const bad of [configured(1,old),row(1,{...encryptEin(1,VALUE,env),ein_last4:'0000'}),
   row(1,{...encryptEin(1,VALUE,env),ein_blind_index:encryptEin(1,VALUE,{...env,OXSTEED_BLIND_INDEX_KEY:'4'.repeat(64)}).ein_blind_index}),
   row(1,{ein:''}),row(1,{ein_encrypted:encryptValue('???',{...EIN_CONTEXT,rowId:1},env)})]){
  expect((await verifyBusinessEinCoverage(fakeDb([bad]),{env})).zeroCoverageDebt).toBe(false);
 }
});
test('safe CAS planner never overwrites contradictory/malformed or orphaned evidence and preserves valid current ciphertext',()=>{
 const current=configured(1);
 for(const bad of [row(1,{...current,ein:OTHER}),row(1,{...current,ein:''}),
    {...current,id:2},row(1,{ein_blind_index:'a'.repeat(64)}),row(1,{ein_encrypted:'not-v2'})]){
  expect(buildEinCasPlan(bad,env)).toBeNull();
 }
 const stale=row(1,{...current,ein:VALUE,ein_blind_index:'0'.repeat(64),ein_last4:null});
 const plan=buildEinCasPlan(stale,env);
 expect(plan.sql).toContain('ein IS NOT DISTINCT FROM $5');
 expect(plan.sql).toContain('ein_encrypted IS NOT DISTINCT FROM $6');
 expect(plan.sql).toContain('ein_blind_index IS NOT DISTINCT FROM $7');
 expect(plan.sql).toContain('ein_last4 IS NOT DISTINCT FROM $8');
 expect(plan.params).toEqual(['1',current.ein_encrypted,current.ein_blind_index,current.ein_last4,VALUE,current.ein_encrypted,'0'.repeat(64),null]);
 const legacy=buildEinCasPlan(row(2,{ein:VALUE}),env);
 expect(legacy.params[1]).toMatch(/^v2\.tax-fixture2\./);
 const retired=buildEinCasPlan(configured(3,old),env);
 expect(retired.params[1]).toMatch(/^v2\.tax-fixture2\./);
 const blank=buildEinCasPlan(row(4,{ein:'  '}),env);
 expect(blank.params.slice(1,4)).toEqual([null,null,null]);
});
test('source gates remain off; only read-only explicit CLI modes and bounded scans available',async()=>{
 expect([EIN_READ_MIGRATION_ACTIVE,EIN_AUTOMATIC_MUTATION_ACTIVE]).toEqual([false,false]);
 expect(()=>applyBusinessEinMigration()).toThrow(/inactive/);
 expect(parseArgs(['--plan','--batch-size','20'])).toEqual({mode:'plan',batchSize:20});
 for(const args of [[],['--apply'],['--verify','--plan'],['--verify','--batch-size','501']])expect(()=>parseArgs(args)).toThrow();
 const db=fakeDb([]);
 await expect(verifyBusinessEinCoverage(db,{batchSize:501,env})).rejects.toThrow();
 expect(db.query).not.toHaveBeenCalled();
});
