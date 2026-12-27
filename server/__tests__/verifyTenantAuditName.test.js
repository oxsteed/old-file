'use strict';
const fs=require('node:fs'),path=require('node:path');
const {mockQuery}=require('./setup');
const {Pool}=require('pg');
jest.mock('../utils/transaction',()=>jest.requireActual('../utils/transaction'));
jest.mock('../security/verifyTenantAuditActivation',()=>({dualWrite:true,ownerBackfill:true}));
const verify=require('../services/oxsteedVerifyService');
const fields=require('../security/verifyTenantAuditName');
const keyring=require('../utils/encryptionKeyring');
const {encryptJsonbPayload}=require('../security/jsonbEncryption');
const modulePath=process.env.VERIFY_TENANT_PGLITE_MODULE;
const kek='51'.repeat(32),env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(keyring.generateExplicitKeyring({newKekHex:kek,version:'tenantfixture'}))};
const actor='10000000-0000-4000-8000-000000000001',a='20000000-0000-4000-8000-000000000001',b='20000000-0000-4000-8000-000000000002';
const name='  Synthetic 名称  ';
const load=n=>fs.readFileSync(path.join(__dirname,'../migrations',n),'utf8');
test('strict typed name bound to exact immutable audit row, legacy shape and source-off hard gates',()=>{
 expect(jest.requireActual('../security/verifyTenantAuditActivation')).toEqual({dualWrite:false,ownerBackfill:false});
 const encrypted=fields.encode(a,name,env);
 expect(encrypted.name.$encPath).toMatch(/^v2\.jsonb-tenantfixture\./);
 expect(JSON.stringify(encrypted)).not.toContain(name);
 expect(fields.decode(a,encrypted,env)).toBe(name);
 expect(()=>fields.decode(b,encrypted,env)).toThrow('unavailable');
 expect(()=>fields.decode(a,{name},env)).toThrow('unavailable');
 expect(()=>fields.encode(a,'name',{ENCRYPTION_KEY:kek})).toThrow('unavailable');
 expect(()=>fields.fromLiveDetail({name,sandbox:true,extra:'other'})).toThrow('unavailable');
 expect(()=>fields.fromLiveDetail({name,sandbox:'false'})).toThrow('unavailable');
 const legacy=encryptJsonbPayload({name,sandbox:true},{table:'verify_audit_log',column:'detail',rowId:a,operationalKeys:['sandbox']},env);
 expect(fields.legacy({action:'tenant_created',tenant_id:a,detail:legacy},env)).toEqual({name,legacyMode:'tenant-bound-v2'});
 expect(()=>fields.legacy({action:'tenant_created',tenant_id:null,detail:legacy},env)).toThrow('unavailable');
 expect(()=>fields.legacy({action:'tenant_created',tenant_id:b,detail:legacy},env)).toThrow('unavailable');
 expect(fields.legacy({action:'tenant_created',tenant_id:null,detail:{name,sandbox:false}},env)).toEqual({name,legacyMode:'plaintext'});
});
(modulePath?describe:describe.skip)('actual staged audit-name writer and owner-only shadow on disposable PostgreSQL',()=>{
 let pg,old,tenant,firstId;
 const db={query:async(sql,p)=>{const r=await pg.query(sql,p);return{...r,rowCount:r.affectedRows??r.rows.length};}};
 beforeAll(async()=>{
  // Jest provides a Proxy-backed process.env; strict JSONB rejects Proxy
  // payload/context/key inputs. Use a normal synthetic environment for the
  // actual service fixture, then restore Jest's environment object.
  old=process.env;process.env={...old,...env};
  const {PGlite}=require(modulePath);pg=new PGlite();
  await pg.exec('CREATE TABLE users(id uuid PRIMARY KEY);CREATE TABLE credit_stations(id uuid PRIMARY KEY,owner_user_id uuid references users(id),status text);');
  await pg.exec(load('20261217090000_oxsteed_verify.sql'));await pg.exec(load('20261217100000_oxsteed_verify_hardening.sql'));await pg.exec(load('20261221150000_verify_sandbox_products.sql'));
  const migration=load('20261227043200_verify_tenant_audit_name_envelopes.sql');await pg.exec(migration);await pg.exec(migration);
  await pg.query('INSERT INTO users VALUES($1)',[actor]);
  mockQuery.mockImplementation(db.query);Pool.mockConnect.mockResolvedValue({query:mockQuery,release:jest.fn()});
 },30000);
 afterAll(async()=>{if(pg)await pg.close();if(old)process.env=old;});
 test('actual tenant and audit row+shadow commit together; shadow write failure rolls both back',async()=>{
  await pg.exec('ALTER TABLE verify_audit_tenant_name_private ADD CONSTRAINT fixture_shadow_reject CHECK(false)');
  try{
   await expect(verify.createTenant({name:'reject shadow fixture',actorUserId:actor})).rejects.toThrow();
   expect((await db.query("SELECT count(*)::int n FROM verify_tenants WHERE name='reject shadow fixture'")).rows[0].n).toBe(0);
   expect((await db.query('SELECT count(*)::int n FROM verify_audit_log')).rows[0].n).toBe(0);
  }finally{await pg.exec('ALTER TABLE verify_audit_tenant_name_private DROP CONSTRAINT fixture_shadow_reject');}
  tenant=await verify.createTenant({name:'Exact synthetic tenant',actorUserId:actor,sandbox:true,retentionDays:33});
  const {rows:[row]}=await db.query("SELECT a.*,s.name_encrypted FROM verify_audit_log a JOIN verify_audit_tenant_name_private s ON s.audit_id=a.id WHERE a.tenant_id=$1",[tenant.id]);firstId=row.id;
  expect(row.detail.sandbox).toBe(true);
  expect(row.detail.name.$enc).toMatch(/^v2\./);
  expect(fields.decode(row.id,row.name_encrypted,env)).toBe(tenant.name);
  expect(JSON.stringify(row.name_encrypted)).not.toContain(tenant.name);
  expect(await fields.verifyCoverage(db,{env})).toMatchObject({scanned:1,tenantBoundLegacy:1,authenticatedShadows:1,activeKeyShadows:1,coverageReady:true});
  expect((await db.query("SELECT COUNT(*)::int n FROM verify_tenants WHERE sandbox AND retention_days=33")).rows[0].n).toBe(1);
 });
 test('bounded owner backfill copies exact legacy values, leaves original evidence unchanged, refuses mismatched and orphan binding',async()=>{
  const plain={name,sandbox:false},encrypted=encryptJsonbPayload({name:'other legacy',sandbox:true},{table:'verify_audit_log',column:'detail',rowId:tenant.id,operationalKeys:['sandbox']},env);
  for(const[id,tenantId,detail]of [[a,tenant.id,plain],[b,tenant.id,encrypted],['20000000-0000-4000-8000-000000000003',null,encrypted]]){
   await db.query("INSERT INTO verify_audit_log(id,tenant_id,action,detail) VALUES($1,$2,'tenant_created',$3::jsonb)",[id,tenantId,JSON.stringify(detail)]);
  }
  const before=(await db.query('SELECT id,detail,created_at::text AS created_at,tenant_id FROM verify_audit_log ORDER BY id')).rows;
  const partial=await fields.verifyCoverage(db,{limit:1,maxBatches:1,env});
  expect(partial.complete).toBe(false);expect(partial.coverageReady).toBe(false);
  // Exact CAS protects concurrent mutations; no change to original audit evidence by helper.
  let raced=false;const racing={query:async(sql,params)=>{
   if(sql.includes('INSERT INTO verify_audit_tenant_name_private')&&!raced){raced=true;const res=await db.query("UPDATE verify_audit_log SET detail=$2::jsonb WHERE id=$1",[params[0],JSON.stringify({name:'changed fixture',sandbox:false})]);expect(res.rowCount).toBe(1);}
   return db.query(sql,params);
  }};
  const first=await fields.backfillBatch(racing,{limit:1,env});expect(first).toMatchObject({scanned:1,inserted:0,changedOrConcurrent:1});
  // Restore the original disposable source for the parity test; this is not a helper mutation.
  await db.query('UPDATE verify_audit_log SET detail=$2::jsonb WHERE id=$1',[a,JSON.stringify(plain)]);
  const result=await fields.backfillBatch(db,{limit:10,env});expect(result).toMatchObject({scanned:3,inserted:2,malformedOrUnbound:1,complete:true});
  expect((await db.query('SELECT id,detail,created_at::text AS created_at,tenant_id FROM verify_audit_log ORDER BY id')).rows).toEqual(before);
  expect(fields.decode(a,(await db.query('SELECT name_encrypted FROM verify_audit_tenant_name_private WHERE audit_id=$1',[a])).rows[0].name_encrypted,env)).toBe(name);
  const proof=await fields.verifyCoverage(db,{env});expect(proof).toMatchObject({scanned:4,plaintextLegacy:1,tenantBoundLegacy:2,missingLegacyBinding:1,authenticatedShadows:3,missingShadows:1,coverageReady:false});
  expect(JSON.stringify(proof)).not.toContain(name);
  await db.query('UPDATE verify_audit_tenant_name_private SET name_encrypted=$2::jsonb WHERE audit_id=$1',[b,JSON.stringify(fields.encode(b,'wrong fixture',env))]);
  expect(await fields.verifyCoverage(db,{env})).toMatchObject({parityMismatches:1,coverageReady:false});
 });
 test('FK SET NULL retains authenticated immutable audit-name shadow but cannot prove legacy parity; existing audit delete cascades',async()=>{
  await db.query('DELETE FROM verify_tenants WHERE id=$1',[tenant.id]);
  const r=(await db.query('SELECT a.tenant_id,s.name_encrypted FROM verify_audit_log a JOIN verify_audit_tenant_name_private s ON s.audit_id=a.id WHERE a.id=$1',[firstId])).rows[0];
  expect(r.tenant_id).toBeNull();
  expect(fields.decode(firstId,r.name_encrypted,env)).toBe(tenant.name);
  const proof=await fields.verifyCoverage(db,{env});expect(proof.missingLegacyBinding).toBeGreaterThan(0);expect(proof.unprovableParity).toBeGreaterThan(0);expect(proof.coverageReady).toBe(false);
  await db.query('DELETE FROM verify_audit_log WHERE id=$1',[firstId]);
  expect((await db.query('SELECT * FROM verify_audit_tenant_name_private WHERE audit_id=$1',[firstId])).rows).toHaveLength(0);
 });
 test('retired row-bound shadow rotates only with exact source parity; unbound legacy remains quarantined',async()=>{
  const rotated={...env,OXSTEED_DEK_KEYRING:JSON.stringify([
   ...keyring.generateExplicitKeyring({newKekHex:kek,version:'tenantnext'}),
   ...JSON.parse(env.OXSTEED_DEK_KEYRING).map(e=>({...e,status:'retired'})),
  ])};
  const old=(await db.query('SELECT name_encrypted,created_at::text AS created_at FROM verify_audit_tenant_name_private WHERE audit_id=$1',[a])).rows[0];
  const oldAudit=(await db.query('SELECT detail,created_at::text AS created_at FROM verify_audit_log WHERE id=$1',[a])).rows[0];
  expect(await fields.rotateBatch(db,{limit:20,env:rotated})).toMatchObject({scanned:2,rotated:1,unprovableOrCorrupt:1,complete:true});
  const current=(await db.query('SELECT name_encrypted,created_at::text AS created_at FROM verify_audit_tenant_name_private WHERE audit_id=$1',[a])).rows[0];
  expect(current.name_encrypted.name.$encPath).toMatch(/^v2\.jsonb-tenantnext\./);
  expect(current.name_encrypted).not.toEqual(old.name_encrypted);
  expect(current.created_at).toBe(old.created_at);
  expect(fields.decode(a,current.name_encrypted,rotated)).toBe(name);
  expect((await db.query('SELECT detail,created_at::text AS created_at FROM verify_audit_log WHERE id=$1',[a])).rows[0]).toEqual(oldAudit);
 });
});
test('owner CLI requires explicit bounded operation and prohibits mid-census proof',()=>{
 const {args}=require('../scripts/verifyTenantAuditNameCoverage');
 expect(()=>args([])).toThrow('Explicit mode');
 expect(()=>args(['--verify','--after',a])).toThrow('Complete proof');
 expect(()=>args(['--backfill','--max-batches','4'])).toThrow('one bounded batch');
 expect(args(['--verify','--limit','10'])).toEqual({mode:'verify',limit:'10'});
});
