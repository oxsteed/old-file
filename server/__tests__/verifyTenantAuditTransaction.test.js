'use strict';
const fs=require('node:fs'),path=require('node:path');
const {mockQuery}=require('./setup');
const {Pool}=require('pg');
jest.mock('../utils/transaction',()=>jest.requireActual('../utils/transaction'));
const verify=require('../services/oxsteedVerifyService');
const keyring=require('../utils/encryptionKeyring');
const {decryptJsonbPayload}=require('../security/jsonbEncryption');
const modulePath=process.env.VERIFY_TENANT_PGLITE_MODULE;
const kek='51'.repeat(32),env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(keyring.generateExplicitKeyring({newKekHex:kek,version:'tenantfixture'}))};
const actor='10000000-0000-4000-8000-000000000001';
const load=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
(modulePath?describe:describe.skip)('actual tenant insert and audit transaction on disposable PostgreSQL',()=>{
 let pg,old;
 beforeAll(async()=>{
  old=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));Object.assign(process.env,env);
  const {PGlite}=require(modulePath);pg=new PGlite();
  await pg.exec('CREATE TABLE users(id uuid PRIMARY KEY);CREATE TABLE credit_stations(id uuid PRIMARY KEY,owner_user_id uuid references users(id),status text);');
  await pg.exec(load('20261217090000_oxsteed_verify.sql'));
  await pg.exec(load('20261217100000_oxsteed_verify_hardening.sql'));
  await pg.exec(load('20261221150000_verify_sandbox_products.sql'));
  await pg.query('INSERT INTO users VALUES($1)',[actor]);
  mockQuery.mockImplementation(async(sql,args)=>{const r=await pg.query(sql,args);return{...r,rowCount:r.affectedRows??r.rows.length};});
  Pool.mockConnect.mockResolvedValue({query:mockQuery,release:jest.fn()});
 },30000);
 afterAll(async()=>{if(pg)await pg.close();for(const[k,v]of Object.entries(old||{}))if(v===undefined)delete process.env[k];else process.env[k]=v;});
 test('database audit rejection rolls back tenant creation rather than leaving unlogged tenant',async()=>{
  await pg.exec("ALTER TABLE verify_audit_log ADD CONSTRAINT fixture_deny_tenant_created CHECK(action <> 'tenant_created')");
  try{
   await expect(verify.createTenant({name:'synthetic rejected',actorUserId:actor})).rejects.toThrow();
   expect((await pg.query("SELECT count(*)::int n FROM verify_tenants WHERE name='synthetic rejected'")).rows[0].n).toBe(0);
   expect((await pg.query("SELECT count(*)::int n FROM verify_audit_log WHERE action='tenant_created'")).rows[0].n).toBe(0);
  }finally{await pg.exec('ALTER TABLE verify_audit_log DROP CONSTRAINT fixture_deny_tenant_created');}
 });
 test('normal creation retains exact configured pricing/sandbox/retention and authenticated audit detail',async()=>{
  const name='Synthetic tenant fixture',pricing={document_check:{USD:12}};
  const tenant=await verify.createTenant({name,pricing,retentionDays:18,sandbox:true,actorUserId:actor});
  expect(tenant).toMatchObject({name,pricing,retention_days:18,sandbox:true,created_by:actor});
  const {rows}=await pg.query("SELECT * FROM verify_audit_log WHERE tenant_id=$1 AND action='tenant_created'",[tenant.id]);
  expect(rows).toHaveLength(1);expect(rows[0].actor_user_id).toBe(actor);
  expect(rows[0].detail.sandbox).toBe(true);expect(rows[0].detail.name).toHaveProperty('$enc');
  expect(decryptJsonbPayload(rows[0].detail,{table:'verify_audit_log',column:'detail',rowId:tenant.id},env)).toEqual({name,sandbox:true});
 });
});
