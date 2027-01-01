'use strict';
// Exercise the compiled strict source-gate branch only in this synthetic suite.
jest.mock('../security/propertyVendorReadActivation',()=>({PROPERTY_VENDOR_STRICT_READ:true}));
jest.mock('../utils/businessOwnership',()=>({
  canAccessBusinessTeam:jest.fn().mockResolvedValue(true),
  canReadBusinessFinance:jest.fn().mockResolvedValue(null),
}));
const {mockQuery,resetMocks}=require('./setup');
const {routeQueries}=require('./helpers/sqlRouter');
const work=require('../services/propertyManager/workService');
const portfolio=require('../services/propertyManager/portfolioService');
const {licenseColumns,decryptVendorLicense}=require('../security/propertyVendorIdentity');
const A='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OWNER='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',PROP='ffffffff-ffff-4fff-8fff-ffffffffffff';
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const kek='11'.repeat(32);
const env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:kek,version:'fixture1'}))},BIZ=7;
const oldEnv={...process.env};
beforeEach(()=>{resetMocks();jest.clearAllMocks();process.env={...oldEnv,...env};});
afterEach(()=>{process.env={...oldEnv};});
function projected(id=A,value='FIXTURE-LIC') {
  const {license_number,...encrypted}=licenseColumns(id,value,env);
  return {id,business_id:BIZ,name:'Fixture',status:'pending',...encrypted};
}
function assertStrictProjection(sql) {
  expect(sql).toContain('v.license_number_encrypted');
  expect(sql).toContain('v.license_number_present');
  expect(sql).not.toMatch(/\bv\.license_number\b|SELECT\s+(?:\w+\.)?\*/i);
}
test('actual strict list and both exports project no legacy plaintext and hide operational storage fields',async()=>{
 const row=projected(), absent=projected(B,null);
 const calls=routeQueries(mockQuery,[[/FROM property_vendors v WHERE v\.business_id/, {rows:[row,absent]}]]);
 expect((await work.vendors(BIZ)).vendors).toEqual([
   {id:A,business_id:BIZ,name:'Fixture',status:'pending',license_number:'FIXTURE-LIC'},
   {id:B,business_id:BIZ,name:'Fixture',status:'pending',license_number:null},
 ]);
 expect((await portfolio.portfolioExport(BIZ,{format:'csv',section:'vendors'})).body).toContain('FIXTURE-LIC');
 expect((await portfolio.portfolioExport(BIZ,{format:'json'})).body.vendors[0].license_number).toBe('FIXTURE-LIC');
 const queries=calls.filter(c=>c.sql.includes('FROM property_vendors v WHERE v.business_id'));
 expect(queries).toHaveLength(3);
 for(const call of queries){assertStrictProjection(call.sql);expect(call.params[0]).toBe(BIZ);}
});
test.each([
 {license_number_present:null,license_number_encrypted:null},
 {license_number_present:false},
 {license_number_present:true,license_number_encrypted:null},
 {license_number_present:true,license_number_encrypted:'invalid'},
 {license_number_present:false,license_number_encrypted:'invalid'},
 {license_number_present:true,license_number_encrypted:licenseColumns(B,'WRONG-ROW',env).license_number_encrypted},
])('strict list refuses unclassified or inconsistent row ($license_number_present)',async fields=>{
 routeQueries(mockQuery,[[/FROM property_vendors v WHERE v\.business_id/,{rows:[{id:A,...fields}]}]]);
 await expect(work.vendors(BIZ)).rejects.toThrow();
});
test('strict transfer uses authoritative ciphertext with new row AAD and refuses uncovered source before writes',async()=>{
 const base=[
  [/SELECT id, user_id FROM businesses/,{rows:[{id:BIZ,user_id:OWNER}]}],
  [/SELECT \* FROM properties WHERE id/,{rows:[{id:PROP,business_id:BIZ,label:'Fixture',status:'active'}]}],
  [/SELECT 1 FROM properties WHERE business_id/,{rows:[]}],
  [/SELECT id, title FROM jobs/,{rows:[]}],
 ];
 const row=projected();let persisted;
 const calls=routeQueries(mockQuery,[...base,
  [/SELECT DISTINCT v\.name/,{rows:[row]}],
  [/SELECT id FROM property_vendors WHERE business_id/,{rows:[]}],
  [/SELECT pg_current_xact_id\(\)::text AS transaction_id/,{rows:[{transaction_id:'123'}]}],
  [/INSERT INTO property_vendors/,(_sql,params)=>{
   expect(params[0]).not.toBe(A);expect(params[1]).toBe(8);
   const cipher=params.find(x=>typeof x==='string'&&x.startsWith('v2.'));
   expect(decryptVendorLicense({id:params[0],license_number:'FIXTURE-LIC',license_number_encrypted:cipher,license_number_present:true})).toBe('FIXTURE-LIC');
   persisted={id:params[0],business_id:8,created_by:OWNER,license_number:'FIXTURE-LIC',license_number_encrypted:cipher,license_number_present:true};
   return {rowCount:1,rows:[persisted]};
  }],
  [/SELECT id,business_id,created_by,license_number,license_number_encrypted,license_number_present,/,()=>({rows:[{...persisted,transaction_id:'123'}]})],
 ]);
 await portfolio.transferProperty(BIZ,PROP,OWNER,{to_business_id:8});
 assertStrictProjection(calls.find(c=>c.sql.includes('SELECT DISTINCT v.name')).sql);
 const denied=routeQueries(mockQuery,[...base,[/SELECT DISTINCT v\.name/,{rows:[row,{...projected(B),license_number_present:null}]}]]);
 await expect(portfolio.transferProperty(BIZ,PROP,OWNER,{to_business_id:8})).rejects.toThrow();
 expect(denied.some(c=>/INSERT INTO property_vendors|UPDATE properties SET business_id/.test(c.sql))).toBe(false);
});
