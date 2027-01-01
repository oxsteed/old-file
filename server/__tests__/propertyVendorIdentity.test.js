'use strict';
const fs=require('fs'),path=require('path');
const {mockQuery,resetMocks}=require('./setup');
const {routeQueries}=require('./helpers/sqlRouter');
// Exercise the real transaction wrapper against the suite's synthetic pg client.
jest.unmock('../utils/transaction');
jest.mock('../utils/businessOwnership',()=>({
  canAccessBusinessTeam:jest.fn().mockResolvedValue(true),
  canReadBusinessFinance:jest.fn().mockResolvedValue(null),
}));
const work=require('../services/propertyManager/workService');
const portfolio=require('../services/propertyManager/portfolioService');
const {licenseColumns,decryptVendorLicense,strictVendorLicense,serializeVendor,insertVendorRow,updateVendorRow}=require('../security/propertyVendorIdentity');
const {parseArgs}=require('../scripts/propertyVendorLicenseBackfill');
const {classifyColumn}=require('../security/dataClassification');
const {ENCRYPTED_COLUMNS,contextFor}=require('../security/encryptedColumns');
const {decryptValue,encryptValue,generateExplicitKeyring,wrapDek}=require('../utils/encryptionKeyring');
const {runVendorLicenseBackfill,verifyVendorLicenseCoverage}=require('../security/propertyVendorLicenseBackfill');

const A='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OWNER='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const PROP='ffffffff-ffff-4fff-8fff-ffffffffffff';
const BIZ=7, bootstrap={OXSTEED_KEK:'11'.repeat(32)};
const kek='22'.repeat(32);
const env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({
 newKekHex:kek,oldEncryptionKeyHex:bootstrap.OXSTEED_KEK,version:'fixture1',
}))};
const rotated={...env,OXSTEED_DEK_KEYRING:JSON.stringify([...generateExplicitKeyring({newKekHex:kek,version:'fixture2'}),...JSON.parse(env.OXSTEED_DEK_KEYRING).map(x=>({...x,status:'retired'}))])};
const license='FIXTURE-LIC-007';
const oldEnv={...process.env};
beforeEach(()=>{resetMocks();jest.clearAllMocks();process.env={...oldEnv,...env};delete process.env.PROPERTY_VENDOR_LICENSE_STRICT_READ;});
afterEach(()=>{process.env={...oldEnv};});

test('exact row-bound ciphertext, strict fallback OFF, malformed/foreign ciphertext or disagreement refuses; serializers strip storage',()=>{
 const first=licenseColumns(A,license,env),second=licenseColumns(B,license,env);
 expect(first.license_number_encrypted).toMatch(/^v2\.identity-fixture1\./);
 expect(first.license_number_encrypted).not.toEqual(second.license_number_encrypted);
 expect(first.license_number_encrypted).not.toContain(license);
 expect(decryptVendorLicense({id:A,...first},env)).toBe(license);
 expect(()=>decryptVendorLicense({id:B,...first},env)).toThrow();
 expect(()=>decryptVendorLicense({id:A,...first,license_number:'different'},env)).toThrow(/disagree/);
 expect(()=>decryptVendorLicense({id:A,...first,license_number:null},env)).toThrow(/disagree/);
 expect(()=>decryptVendorLicense({id:A,license_number:license,license_number_encrypted:'invalid'},env)).toThrow();
 expect(decryptVendorLicense({id:A,license_number:license},env)).toBe(license);
 expect(serializeVendor({id:A,license_number:license,license_number_encrypted:'invalid'},{...env,PROPERTY_VENDOR_LICENSE_STRICT_READ:'true'})).toEqual({id:A,license_number:license});
 expect(()=>strictVendorLicense({id:A,license_number_present:null,license_number_encrypted:null},env)).toThrow(/missing/);
 expect(()=>strictVendorLicense({id:A,license_number_present:false,license_number_encrypted:null},env)).toThrow(/missing/);
 expect(strictVendorLicense({id:A,...licenseColumns(A,null,env)},env)).toBeNull();
 expect(serializeVendor({id:A,...first,name:'Fixture vendor'},env)).toEqual({id:A,license_number:license,name:'Fixture vendor'});
 expect(()=>licenseColumns(A,null,{})).toThrow();
 expect(licenseColumns(A,null,env)).toMatchObject({license_number:null,license_number_encrypted:expect.stringMatching(/^v2\./),license_number_present:false});
 expect(()=>licenseColumns(A,license,{})).toThrow();
 expect(licenseColumns(A,'',env).license_number_encrypted).toMatch(/^v2\./);
});
test('typed null, empty and exact strings authenticate presence marker and preserve bootstrap compatibility before strict rollout',()=>{
 for(const value of [null,'','property-vendor-license:v1:null','  Fixture  ','例']){
  const columns=licenseColumns(A,value,env);
  expect(columns.license_number).toBe(value);
  expect(strictVendorLicense({id:A,...columns},env)).toBe(value);
  expect(()=>strictVendorLicense({id:A,...columns,license_number_present:!columns.license_number_present},env)).toThrow(/disagree/);
  expect(()=>strictVendorLicense({id:B,...columns},env)).toThrow();
  expect(()=>decryptVendorLicense({id:A,...columns,license_number_encrypted:null},env)).toThrow(/missing/);
 }
 const legacy=licenseColumns(A,license,bootstrap);
 expect(legacy.license_number_encrypted).toMatch(/^v2\.identity-bootstrap-1\./);
 expect(decryptVendorLicense({id:A,...legacy},bootstrap)).toBe(license);
 expect(decryptVendorLicense({id:A,...legacy},env)).toBe(license);
 expect(()=>strictVendorLicense({id:A,...legacy},bootstrap)).toThrow(/keyring required/);
 const untyped=encryptValue(license,{purpose:'identity',table:'property_vendors',column:'license_number_encrypted',rowId:A},env);
 expect(()=>decryptVendorLicense({id:A,...legacy,license_number_encrypted:untyped},env)).toThrow(/ciphertext/);
});
test('owner apply and verify require dedicated explicit identity keyring before any query; proof counts active/retired/null/empty and fails incomplete',async()=>{
 const bootstrapActive={...env,OXSTEED_DEK_KEYRING:JSON.stringify(JSON.parse(env.OXSTEED_DEK_KEYRING).filter(k=>k.keyId!=='identity-bootstrap-1').map(k=>k.purpose==='identity'&&k.status==='active'?{...k,keyId:'identity-bootstrap-1',wrapped:wrapDek(Buffer.from(kek,'hex'),'identity-bootstrap-1','identity',Buffer.alloc(32,7))}:k))};
 for(const bad of [bootstrap,bootstrapActive,{...env,OXSTEED_KEK:undefined},{...env,ENCRYPTION_KEY:kek},{...env,OXSTEED_DEK_KEYRING:'bad'}]){
  const db={query:jest.fn()};
  await expect(runVendorLicenseBackfill(db,{apply:true,env:bad})).rejects.toThrow(/keyring required/);
  await expect(verifyVendorLicenseCoverage(db,{env:bad})).rejects.toThrow(/keyring required/);
  expect(db.query).not.toHaveBeenCalled();
 }
 const rows=[{id:A,...licenseColumns(A,null,rotated)},{id:B,...licenseColumns(B,'',env)}];
 const db={query:jest.fn(async()=>({rows}))};
 const proof=await verifyVendorLicenseCoverage(db,{batchSize:3,maxBatches:1,env:rotated});
 expect(proof).toMatchObject({activeKeyId:'identity-fixture2',activeGeneration:1,retiredGeneration:1,nullLicenses:1,emptyLicenses:1,checked:2,complete:true,zeroCoverageDebt:false});
 const noRows=await verifyVendorLicenseCoverage({query:async()=>({rows:[]})},{env:rotated});
 expect(noRows).toMatchObject({activeKeyId:'identity-fixture2',checked:0,complete:true,zeroCoverageDebt:true});
 expect(JSON.stringify(proof)).not.toContain(license);
});
test('generic column rotation rewraps authenticated typed null and strings without modifying marker or retained license',async()=>{
 const rows=[{id:A,...licenseColumns(A,null,env)},{id:B,...licenseColumns(B,'',env)}];
 const original=rows.map(row=>({...row}));
 const registered=ENCRYPTED_COLUMNS.find(x=>x.table==='public.property_vendors'&&x.column==='license_number_encrypted');
 Object.assign(process.env,rotated);
 const adapter={query:jest.fn(async(sql,params)=>{
  if(sql.startsWith('SELECT')&&sql.includes('FROM "public"."property_vendors"')) return {rows:rows.filter(r=>!r.license_number_encrypted.startsWith('v2.'+params[1]+'.')).slice(0,params[2]).map(r=>({...r}))};
  if(sql.startsWith('UPDATE "public"."property_vendors"')){
   const [cipher,old,id]=params;
   const r=rows.find(r=>r.id===id&&r.license_number_encrypted===old);
   if(!r)return{rowCount:0};
   r.license_number_encrypted=cipher;return{rowCount:1};
  }
  throw new Error('Unexpected rotation query');
 })};
 const result=await require('../services/encryptionRotationSweeper')._internals.sweepColumn(adapter,registered,{batchSize:10,maxBatches:2,delayMs:0,dryRun:false});
 expect(result).toMatchObject({converted:2,errors:0,skippedConcurrent:0});
 for(let i=0;i<rows.length;i++){
  expect(rows[i].license_number_encrypted).toMatch(/^v2\.identity-fixture2\./);
  expect(rows[i].license_number_present).toBe(original[i].license_number_present);
  expect(strictVendorLicense(rows[i],rotated)).toBe(original[i].license_number);
  expect(decryptValue(rows[i].license_number_encrypted,contextFor(registered,rows[i]),rotated)).toBe(decryptValue(original[i].license_number_encrypted,contextFor(registered,original[i]),env));
 }
});
test('legacy product reads cannot be switched by environment and do not hydrate ciphertext',async()=>{
 process.env.PROPERTY_VENDOR_LICENSE_STRICT_READ='true';
 const calls=routeQueries(mockQuery,[[/FROM property_vendors v WHERE v\.business_id/,{rows:[{id:A,license_number:license,license_number_encrypted:'corrupt',license_number_present:true}]}]]);
 expect((await work.vendors(BIZ)).vendors).toEqual([{id:A,license_number:license}]);
 expect(calls[0].sql).toContain('v.license_number');
 expect(calls[0].sql).not.toContain('license_number_encrypted');
 expect(calls[0].sql).not.toContain('license_number_present');
 expect(require('../security/propertyVendorReadActivation').PROPERTY_VENDOR_STRICT_READ).toBe(false);
});
test('actual service create/update/list/exports return prior license view, no ciphertext, ordinary partial update retains existing storage',async()=>{
 let stored;
 const create=routeQueries(mockQuery,[[/INSERT INTO property_vendors/,(_sql,params)=>{
   const rowId=params[0],ct=params.find(x=>typeof x==='string'&&x.startsWith('v2.'));
   expect(params[1]).toBe(BIZ);expect(params).toContain(license);
   stored={id:rowId,business_id:BIZ,name:'Fixture Vendor',license_number:license,license_number_encrypted:ct,status:'pending'};
   return {rows:[stored]};
 }]]);
 const created=await work.createVendor(BIZ,OWNER,{name:'Fixture Vendor',license_number:license});
 expect(created).not.toHaveProperty('license_number_encrypted');
 expect(created.license_number).toBe(license);
 expect(decryptVendorLicense(stored)).toBe(license);
 expect(create.some(c=>c.sql.includes('license_number_encrypted'))).toBe(true);
 const update=routeQueries(mockQuery,[[/SELECT id, license_number,.*FOR UPDATE/,{rows:[stored]}],[/UPDATE property_vendors SET/,(_sql,params)=>{expect(params[0]).toBe(stored.id);expect(params[1]).toBe(BIZ);return{rows:[{...stored,name:'Updated'}]};}]]);
 expect(await work.updateVendor(BIZ,stored.id,{name:'Updated'})).toMatchObject({name:'Updated',license_number:license});
 expect(update.find(c=>c.sql.includes('UPDATE property_vendors')).sql).not.toContain('license_number');
 routeQueries(mockQuery,[[/SELECT id, license_number,.*FOR UPDATE/,{rows:[stored]}],[/UPDATE property_vendors SET/,(_sql,params)=>{
   expect(params).toContain('FIXTURE-NEW');const ct=params.find(x=>typeof x==='string'&&x.startsWith('v2.'));
   stored={...stored,license_number:'FIXTURE-NEW',license_number_encrypted:ct};
   return {rows:[stored]};
 }]]);
 expect((await work.updateVendor(BIZ,stored.id,{license_number:'FIXTURE-NEW'})).license_number).toBe('FIXTURE-NEW');
 routeQueries(mockQuery,[[/FROM property_vendors v WHERE v\.business_id/, {rows:[stored]}],[/SELECT \* FROM property_vendors/,{rows:[stored]}]]);
 expect((await work.vendors(BIZ)).vendors[0]).toMatchObject({license_number:'FIXTURE-NEW'});
 expect((await work.vendors(BIZ)).vendors[0]).not.toHaveProperty('license_number_encrypted');
 const csv=await portfolio.portfolioExport(BIZ,{format:'csv',section:'vendors'});
 expect(csv.body).toContain('FIXTURE-NEW');expect(csv.body).not.toContain('v2.');
 const json=await portfolio.portfolioExport(BIZ,{format:'json'});
 expect(json.body.vendors[0].license_number).toBe('FIXTURE-NEW');
 expect(json.body.vendors[0]).not.toHaveProperty('license_number_encrypted');
 const scope=routeQueries(mockQuery,[[/UPDATE property_vendors SET/,{rows:[]}]]);
 await expect(work.updateVendor(9,stored.id,{license_number:'not-owner'})).rejects.toMatchObject({status:404});
 expect(scope.find(c=>c.sql.includes('FOR UPDATE')).params).toEqual([stored.id,9]);
 expect(scope.some(c=>c.sql.includes('UPDATE property_vendors SET'))).toBe(false);
});
test('corrupt current license fails closed and rolls back a public vendor edit rather than reporting failure after commit',async()=>{
 const invalid={id:A,business_id:BIZ,license_number:license,license_number_encrypted:'invalid'};
 const calls=routeQueries(mockQuery,[[/SELECT id, license_number,.*FOR UPDATE/,{rows:[invalid]}]]);
 await expect(work.updateVendor(BIZ,A,{name:'Fixture updated'})).rejects.toThrow(/ciphertext/);
 expect(calls.some(c=>c.sql==='ROLLBACK')).toBe(true);
 expect(calls.some(c=>c.sql==='COMMIT')).toBe(false);
 expect(calls.some(c=>c.sql.includes('UPDATE property_vendors SET'))).toBe(false);
});
test('actual transfer copies source license with new vendor UUID, rejects inconsistent foreign source before any vendor copy',async()=>{
 const first={id:A,business_id:BIZ,name:'Fixture Vendor',trade:'general',status:'pending',...licenseColumns(A,license,env)};
 const base=[
  [/SELECT id, user_id FROM businesses/, { rows: [{ id:BIZ,user_id:OWNER }] }],
  [/SELECT \* FROM properties WHERE id/, { rows: [{id:PROP,business_id:BIZ,label:'Fixture House',status:'active'}] }],
  [/SELECT 1 FROM properties WHERE business_id/, {rows:[]}],
  [/SELECT id, title FROM jobs/, {rows:[]}],
 ];
 const calls=routeQueries(mockQuery,[...base,
  [/SELECT DISTINCT v\.name/,{rows:[first]}],
  [/SELECT id FROM property_vendors WHERE business_id/,{rows:[]}],
  [/INSERT INTO property_vendors/,(_sql,params)=>{
    expect(params[0]).not.toBe(A);expect(params[1]).toBe(8);
    const ct=params.find(x=>typeof x==='string'&&x.startsWith('v2.'));
    expect(ct).not.toEqual(first.license_number_encrypted);
    expect(decryptVendorLicense({id:params[0],license_number:license,license_number_encrypted:ct})).toBe(license);
    return {rows:[{id:params[0]}]};
  }],
 ]);
 await portfolio.transferProperty(BIZ,PROP,OWNER,{to_business_id:8});
 expect(calls.some(c=>c.sql.includes('INSERT INTO property_vendors'))).toBe(true);
 const denied=routeQueries(mockQuery,[...base,[/SELECT DISTINCT v\.name/,{rows:[first,{...first,id:B,business_id:99}]}]]);
 await expect(portfolio.transferProperty(BIZ,PROP,OWNER,{to_business_id:8})).rejects.toMatchObject({status:409,code:'vendor_scope_mismatch'});
 expect(denied.some(c=>/INSERT INTO property_vendors|UPDATE properties SET business_id/.test(c.sql))).toBe(false);
});
test('bounded backfill defaults dry run, refuses overlap/drift, reports counts only; CLI demands explicit apply acknowledgment',async()=>{
 const db={query:jest.fn(async(sql)=>{
  if(sql.includes('COUNT(*)'))return{rows:[{missing:1}]};
  throw Error('unexpected query');
 })};
 expect(await runVendorLicenseBackfill(db)).toMatchObject({mode:'dry-run',remaining:1,converted:0});
 expect(db.query).toHaveBeenCalledTimes(1);
 await expect(runVendorLicenseBackfill(db,{batchSize:501})).rejects.toThrow(/batch-size/);
 expect(()=>parseArgs([])).toThrow();
 expect(()=>parseArgs(['--apply'])).toThrow(/ack/);
 expect(parseArgs(['--apply','--ack-legacy-dual-write','--batch-size','2'])).toEqual({mode:'--apply',opts:{batchSize:2}});
 const corrupt={id:A,license_number:license,license_number_encrypted:'not-v2',license_number_present:true};
 const check=await verifyVendorLicenseCoverage({query:async()=>({rows:[corrupt]})},{batchSize:2,maxBatches:1,env});
 expect(check).toMatchObject({checked:1,invalid:1,complete:true,zeroCoverageDebt:false});
 expect(JSON.stringify(check)).not.toContain(license);
});
test('additive migration and explicit registration; writer coverage gate enumerates every application SQL writer',()=>{
 const root=path.resolve(__dirname,'..');
 const migration=fs.readFileSync(path.join(root,'migrations/20261227025502_property_vendor_license_encryption.sql'),'utf8');
 expect(migration).toMatch(/ADD COLUMN IF NOT EXISTS license_number_encrypted TEXT/);
 expect(migration).not.toMatch(/UPDATE\s+public\.|DROP\s+COLUMN/i);
 expect(classifyColumn('public.property_vendors','license_number_encrypted','text').protection).toBe('encrypted');
 expect(classifyColumn('public.property_vendors','license_number','varchar').protection).toBe('plaintext-debt');
 const registered=ENCRYPTED_COLUMNS.find(x=>x.table==='public.property_vendors'&&x.column==='license_number_encrypted');
 expect(contextFor(registered,{id:A})).toEqual({purpose:'identity',table:'property_vendors',column:'license_number_encrypted',rowId:A});
 expect(decryptValue(licenseColumns(A,license,env).license_number_encrypted,contextFor(registered,{id:A}),env)).toBe('property-vendor-license:v1:'+JSON.stringify(license));
 const found=[];
 function walk(dir){for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
  if(['node_modules','__tests__','migrations','coverage'].includes(entry.name))continue;
  const file=path.join(dir,entry.name);
  if(entry.isDirectory()){walk(file);continue;}
  if(!/\.(js|cjs)$/.test(entry.name))continue;
  // These named synthetic fixtures are guarded against live databases.
  if(path.relative(root,file)==='scripts/property-vendor-license-sql-check.cjs')continue;
  if(path.relative(root,file)==='scripts/pass6ScheduleNative.cjs'){
   const fixture=fs.readFileSync(file,'utf8');
   expect(fixture).toContain("nativeUrl(process.env.PASS6_SCHEDULE_DATABASE_URL)");
   expect(fixture).toContain("process.env.NODE_ENV='test'");
   continue;
  }
  const source=fs.readFileSync(file,'utf8'), matches=[...source.matchAll(/\b(INSERT\s+INTO|UPDATE)\s+(?:public\.)?"?property_vendors"?\b/gi)];
  if(matches.length)found.push([path.relative(root,file),matches.length]);
 }}
 walk(root);
 expect(found.sort()).toEqual([
  // Two mutually exclusive INSERT variants (literal strict gate and legacy),
  // plus one common UPDATE statement. Both synthetic fixture files stay
  // explicitly counted instead of excluding all scripts from this guard.
  ['security/propertyVendorIdentity.js',3],
  ['scripts/property-vendor-license-integrity-native-check.cjs',2],
  ['scripts/property-vendor-license-integrity.test.cjs',2],
  ['security/propertyVendorLicenseBackfill.js',1],
  ['services/propertyManager/portfolioService.js',1], // insurance only
 ].sort());
 const runtime=fs.readFileSync(path.join(root,'security/propertyVendorIdentity.js'),'utf8');
 expect(runtime).toMatch(/if\(PROPERTY_VENDOR_STRICT_READ\)\{\s*const xid=await transactionId\(db\);[\s\S]*?INSERT INTO property_vendors[\s\S]*?WHERE pg_current_xact_id\(\)::text=[\s\S]*?return verifyPersisted\(db,result,[\s\S]*?\n  \}\s*const \{ rows: \[row\] \} = await db.query\([\s\S]*?INSERT INTO property_vendors/);
 expect(runtime).toContain('const sql=`UPDATE property_vendors SET');
 expect(runtime).toContain('return verifyPersisted(db,result,{...prior,...values},xid,env');
 expect(require('../security/propertyVendorReadActivation').PROPERTY_VENDOR_STRICT_READ).toBe(false);
 const nativeFixture=fs.readFileSync(path.join(root,'scripts/property-vendor-license-integrity-native-check.cjs'),'utf8');
 expect(nativeFixture).toContain("command('initdb',['-D',dir");
 expect(nativeFixture).toContain("host:'127.0.0.1',port,user,password,database:'postgres'");
 expect(nativeFixture).toContain("await assert.rejects(app.query('UPDATE public.property_vendors SET business_id=8'),e=>e.code==='42501')");
 expect(nativeFixture).toContain("UPDATE public.property_vendors SET license_number_encrypted='v2.fixture-tampered' WHERE id=NEW.id");
 expect(nativeFixture).toContain("await app.query('ROLLBACK');assert.deepEqual(await read(),stored)");
 const pureFixture=fs.readFileSync(path.join(root,'scripts/property-vendor-license-integrity.test.cjs'),'utf8');
 expect(pureFixture).toContain("const db={async query(sql,params)");
 expect(pureFixture).toContain("if(sql.includes('INSERT INTO property_vendors'))");
 expect(pureFixture).toContain("if(sql.includes('UPDATE property_vendors'))");
 expect(pureFixture).toContain("row=original;rollback=true;throw e");
 const portfolioSource=fs.readFileSync(path.join(root,'services/propertyManager/portfolioService.js'),'utf8');
 expect(portfolioSource).toContain('UPDATE property_vendors SET insurance_expires_on=COALESCE(insurance_expires_on,$2)');
 expect(portfolioSource).toContain('license_number: transferLicenses.get(v.id)');
 expect(portfolioSource).toContain('insertVendorRow(db');
 const workSource=fs.readFileSync(path.join(root,'services/propertyManager/workService.js'),'utf8');
 expect(workSource).toContain('insertVendorRow(db');expect(workSource).toContain('updateVendorRow(db');
});
