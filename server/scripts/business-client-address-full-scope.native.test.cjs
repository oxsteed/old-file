'use strict';
process.env.NODE_ENV='test';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{execFileSync}=require('node:child_process'),{Client}=require('pg');
const service=require('../security/businessClientAddressMaintenance');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const env={OXSTEED_KEK:'41'.repeat(32)};env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'crmproof'}));
test('native CRM full-scope census refuses filtered role and wrong catalog, owner mode refuses before DB',async()=>{
 const activation=require('../security/businessClientAddressActivation');
 assert.deepEqual(activation,{dualWrite:false,strictRead:false,ownerMaintenance:false});assert(Object.isFrozen(activation));
 for(const mode of ['dry-run','verify','apply','rotate']){
  assert.throws(()=>service.assertOwnerMaintenance(mode),/disabled/);
  await assert.rejects(service.runOwnerMaintenance({connect(){throw Error('unexpected DB');}},{mode,env}),/disabled/);
 }
 // Explicit synthetic gate mock after real gate refusal. The production
 // exported runner remains the only entry, even under NODE_ENV=test.
 const gatePath=require.resolve('../security/businessClientAddressActivation'),modulePath=require.resolve('../security/businessClientAddressMaintenance');
 require.cache[gatePath].exports={dualWrite:true,strictRead:false,ownerMaintenance:true};delete require.cache[modulePath];
 const fixture=require(modulePath);require.cache[gatePath].exports=activation;
 const verifyBusinessClientAddress=(db,options)=>fixture.runOwnerMaintenance(db,{mode:'verify',...options});
 const maintainBusinessClientAddress=(client,options)=>fixture.runOwnerMaintenance({connect:async()=>({query:client.query.bind(client),release(){}})},options);
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'crm-address-full-scope-')),dir=path.join(root,'db'),bin=process.env.PG16_BIN_DIR,clients=[];assert(bin&&path.isAbsolute(bin));fs.chmodSync(root,0o700);
 function run(file,args){return execFileSync(path.join(bin,file),args,{stdio:['ignore','pipe','pipe'],timeout:30000,env:{PATH:'/usr/bin:/bin',LC_ALL:'C',HOME:root}});}
 let started=false;
 async function connect(user){const c=new Client({host:root,port:55432,user,database:'postgres',ssl:false,connectionTimeoutMillis:3000,statement_timeout:5000});await c.connect();clients.push(c);return c;}
 const person='00000000-0000-4000-8000-000000000001';
 try{
  run('initdb',['-D',dir,'-U','fixture_owner','-A','trust','--no-locale','--encoding=UTF8']);started=true;
  run('pg_ctl',['-D',dir,'-l',path.join(root,'log'),'-o',`-h '' -k ${root} -p 55432 -c max_connections=8 -c shared_buffers=16MB`,'-w','start']);
  const owner=await connect('fixture_owner'),{rows:[proof]}=await owner.query("SELECT current_setting('server_version_num')::int version,current_setting('data_directory') directory,inet_server_addr() address");assert(proof.version>=160000&&proof.version<170000);assert.equal(fs.realpathSync(proof.directory),fs.realpathSync(dir));assert.equal(proof.address,null);
  await owner.query('CREATE TABLE users(id uuid PRIMARY KEY);CREATE TABLE businesses(id integer PRIMARY KEY);INSERT INTO businesses VALUES(1),(2)');
  await owner.query('INSERT INTO users VALUES($1)',[person]);
  for(const f of ['215_business_clients.sql','20261227034200_business_client_address_encryption.sql'])await owner.query(fs.readFileSync(path.join(__dirname,'../migrations',f),'utf8'));
  await owner.query(`INSERT INTO business_clients(business_id,display_name,address_line,created_by) VALUES(1,'fixture','private fixture',$1),(2,'fixture hidden',NULL,$1)`,[person]);
  await owner.query('UPDATE business_clients SET deleted_at=NOW() WHERE business_id=2');
  await owner.query('CREATE ROLE fixture_maint LOGIN NOSUPERUSER;CREATE ROLE fixture_filter LOGIN NOSUPERUSER;GRANT SELECT ON business_clients TO fixture_maint,fixture_filter;GRANT UPDATE(address_line_encrypted) ON business_clients TO fixture_maint');
  const maint=await connect('fixture_maint'),filtered=await connect('fixture_filter');
  // Actual least-privilege synthetic maintenance role may mutate only
  // encrypted column; not originals, owner, tenant, or unrelated state.
  const pool=client=>({connect:async()=>({query:client.query.bind(client),release(){}})});
  const before=await verifyBusinessClientAddress(pool(maint),{env,batchSize:1,maxBatches:1});assert.equal(before.zeroAddressCoverageDebt,false);assert.equal(before.complete,false);
  await assert.rejects(maint.query("UPDATE business_clients SET address_line='tamper'"),{code:'42501'});
  const report=await maintainBusinessClientAddress(maint,{mode:'apply',env,batchSize:2,maxBatches:1});assert.equal(report.converted,2);
  const all=await verifyBusinessClientAddress(pool(maint),{env,batchSize:2,maxBatches:1});assert.equal(all.complete,true);assert.equal(all.checked,2);assert.equal(all.retainedDeleted,1);assert.equal(all.zeroAddressCoverageDebt,true);assert.equal(all.zeroRetiredAddressCiphertexts,true);
  // Temp look-alike relation must not become the proof target.
  await maint.query('CREATE TEMP TABLE business_clients AS SELECT * FROM public.business_clients WHERE false');
  const same=await verifyBusinessClientAddress(pool(maint),{env,batchSize:2,maxBatches:1});assert.equal(same.checked,2);assert.equal(same.zeroAddressCoverageDebt,true);
  // RLS restricts normal reader's observed count to one, even though
  // hidden second row exists. The actual verifier must refuse, not report
  // a misleading green proof for a policy-filtered subset.
  await owner.query('ALTER TABLE business_clients ENABLE ROW LEVEL SECURITY;CREATE POLICY filtered_scope ON business_clients TO fixture_filter USING (business_id=1)');
  assert.equal((await filtered.query('SELECT count(*)::int n FROM business_clients')).rows[0].n,1);
  await assert.rejects(verifyBusinessClientAddress(pool(filtered),{env}),{code:'42501'});
  // Verified owner with full visibility still has exact all-row proof.
  const full=await verifyBusinessClientAddress(pool(owner),{env});assert.equal(full.checked,2);assert.equal(full.zeroAddressCoverageDebt,true);
  // Catalog mismatch even if values would otherwise authenticate.
  await owner.query('ALTER TABLE business_clients ALTER COLUMN business_id DROP NOT NULL');
  await assert.rejects(verifyBusinessClientAddress(pool(owner),{env}),/column catalog/);
 }finally{for(const c of clients.reverse())await c.end().catch(()=>{});if(started)run('pg_ctl',['-D',dir,'-m','fast','-w','stop']);fs.rmSync(root,{recursive:true,force:true});}
});
