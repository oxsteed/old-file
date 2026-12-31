'use strict';
// Disposable PG16 proof through the real business access + permission gates
// and CRM handlers. The authenticated actor is a synthetic request fixture;
// no JWT/provider, production DB/config or external call is used.
process.env.NODE_ENV='test';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process'),{Client}=require('pg');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const migration=f=>fs.readFileSync(path.join(__dirname,'../migrations',f),'utf8');
const env={OXSTEED_KEK:'91'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'crmroutefixture'}));
const OWNER='11111111-1111-4111-8111-111111111111',MANAGER='22222222-2222-4222-8222-222222222222',REP='33333333-3333-4333-8333-333333333333',EMP='44444444-4444-4444-8444-444444444444',OTHER='55555555-5555-4555-8555-555555555555',EXPIRED='66666666-6666-4666-8666-666666666666';

test('native CRM gates and handlers prove legacy/dual/strict scope and key/role integrity',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'crm-route-pg16-')),dir=path.join(root,'db'),bin=process.env.PG16_BIN_DIR,clients=[];
 assert(bin&&path.isAbsolute(bin));fs.chmodSync(root,0o700);
 function run(file,args){return execFileSync(path.join(bin,file),args,{stdio:['ignore','pipe','pipe'],timeout:30000,env:{PATH:'/usr/bin:/bin',LC_ALL:'C',HOME:root}});}
 let started=false;
 async function connect(user){const c=new Client({host:root,port:55433,user,database:'postgres',ssl:false,connectionTimeoutMillis:3000,statement_timeout:5000});await c.connect();clients.push(c);return c;}
 const dbPath=require.resolve('../db'),logPath=require.resolve('../utils/logger'),gatePath=require.resolve('../security/businessClientAddressActivation'),helperPath=require.resolve('../security/businessClientAddress'),ctrlPath=require.resolve('../controllers/businessClientsController'),maintPath=require.resolve('../security/businessClientAddressMaintenance');
 const actualGate=require(gatePath);
 assert.deepEqual(actualGate,{dualWrite:true,strictRead:true,ownerMaintenance:false});assert(Object.isFrozen(actualGate));
 const keys=['OXSTEED_KEK','OXSTEED_DEK_KEYRING'],prior=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
 const queries=[];
 function cacheMock(p,exports){require.cache[p]={id:p,filename:p,loaded:true,exports};}
 function ctrl(gates){
  if(gates)cacheMock(gatePath,gates);else cacheMock(gatePath,actualGate);
  delete require.cache[helperPath];delete require.cache[ctrlPath];
  const c=require(ctrlPath);cacheMock(gatePath,actualGate);return c;
 }
 function setKeys(values){for(const k of keys){if(values[k]===undefined)delete process.env[k];else process.env[k]=values[k];}}
 try{
  run('initdb',['-D',dir,'-U','fixture_owner','-A','trust','--no-locale','--encoding=UTF8']);
  run('pg_ctl',['-D',dir,'-l',path.join(root,'log'),'-o',`-h '' -k ${root} -p 55433 -c max_connections=8 -c shared_buffers=16MB`,'-w','start']);started=true;
  const owner=await connect('fixture_owner'),{rows:[proof]}=await owner.query("SELECT current_setting('server_version_num')::int version,current_setting('data_directory') directory,inet_server_addr() address");
  assert(proof.version>=160000&&proof.version<170000);assert.equal(fs.realpathSync(proof.directory),fs.realpathSync(dir));assert.equal(proof.address,null);
  await owner.query(`CREATE TABLE users(id UUID PRIMARY KEY,first_name TEXT,last_name TEXT,profile_photo_url TEXT);
   CREATE TABLE businesses(id INTEGER PRIMARY KEY,user_id UUID NOT NULL REFERENCES users(id),business_name TEXT NOT NULL,is_primary BOOLEAN DEFAULT false,tax_rate NUMERIC DEFAULT 0,is_active BOOLEAN NOT NULL DEFAULT true,deleted_at TIMESTAMPTZ);
   CREATE TABLE business_appointments(business_id INTEGER,staff_id UUID,customer_id UUID,customer_email TEXT);`);
  for(const id of [OWNER,MANAGER,REP,EMP,OTHER,EXPIRED])await owner.query('INSERT INTO users(id) VALUES($1)',[id]);
  await owner.query("INSERT INTO businesses(id,user_id,business_name) VALUES(1,$1,'Fixture A'),(2,$2,'Fixture B'),(3,$1,'Inactive fixture')",[OWNER,OTHER]);
  await owner.query('UPDATE businesses SET is_active=false WHERE id=3');
  await owner.query(migration('062_business_members.sql'));
  // Exact canonical permission catalog/default/override section of 245; its
  // unrelated role/audit/workspace changes are outside this fixture's scope.
  const grants=migration('245_team_roles_permissions_access_codes.sql'),a=grants.indexOf('CREATE TABLE IF NOT EXISTS team_roles ('),b=grants.indexOf('-- 8. Reusable per-business access codes');
  assert(a>0&&b>a);await owner.query(grants.slice(a,b));
  await owner.query('ALTER TABLE business_members ADD COLUMN access_valid_until TIMESTAMPTZ');
  await owner.query('ALTER TABLE business_members DROP CONSTRAINT business_members_role_check, ADD CONSTRAINT business_members_role_check CHECK (role IN (\'manager\',\'representative\',\'employee\',\'support_agent\'))');
  for(const [id,role,expiry] of [[MANAGER,'manager',null],[REP,'representative',null],[EMP,'employee',null],[EXPIRED,'representative','2000-01-01']]){
   await owner.query("INSERT INTO business_members(business_id,owner_id,member_id,role,invite_email,status,access_valid_until) VALUES(1,$1,$2,$3,'fixture@example.invalid','active',$4)",[OWNER,id,role,expiry]);
  }
  await owner.query(migration('215_business_clients.sql'));
  await owner.query(migration('20261227034200_business_client_address_encryption.sql'));
  await owner.query(migration('20261227034200_business_client_address_encryption.sql'));
  await owner.query(`CREATE ROLE fixture_app LOGIN NOSUPERUSER; CREATE ROLE fixture_maint LOGIN NOSUPERUSER;
   GRANT SELECT ON users,businesses,business_members,team_roles,team_permissions,team_role_permissions,membership_permission_overrides,business_appointments,business_clients TO fixture_app;
   GRANT INSERT,UPDATE ON business_clients TO fixture_app;
   GRANT USAGE,SELECT ON SEQUENCE business_clients_id_seq TO fixture_app;
   GRANT SELECT ON business_clients TO fixture_maint; GRANT UPDATE(address_line_encrypted) ON business_clients TO fixture_maint`);
  const app=await connect('fixture_app'),maint=await connect('fixture_maint');
  const {rows:[appRole]}=await app.query('SELECT current_user AS username,rolsuper FROM pg_roles WHERE rolname=current_user');
  assert.deepEqual(appRole,{username:'fixture_app',rolsuper:false});
  const query=(sql,params=[])=>{queries.push(sql);return app.query(sql,params);};
  const pool={query,connect:async()=>({query,release(){}})};
  cacheMock(dbPath,pool);cacheMock(logPath,{debug(){},info(){},warn(){},error(){}});
  setKeys(env);
  const access=require('../middleware/requireBusinessAccess')({paramName:'id',minRole:'any'});
  const permission=require('../middleware/requirePermission');
  const permissions=require('../services/permissionsService');
  const rules={listBusinessClients:permission(['customers.view_all','customers.view_assigned']),createBusinessClient:permission('customers.edit_notes'),updateBusinessClient:permission('customers.edit_notes'),deleteBusinessClient:permission(['customers.view_all','customers.edit_notes'],{mode:'all'})};
  const withActor=async(controller,method,user,biz,body={},id=null,queryParams={})=>{
   const req={user:user?{id:user}:undefined,params:{id:String(biz),clientId:id},body,query:queryParams};
   const res={statusCode:0,body:null,status(code){this.statusCode=code;return this;},json(body){this.body=body;return this;}};
   let admitted=false,permitted=false,error;
   await access(req,res,e=>{error=e;admitted=!e;});
   if(error)throw error;
   if(!admitted)return res;
   rules[method](req,res,()=>{permitted=true;});
   if(permitted)await controller[method](req,res);
   return res;
  };
  const get=async id=>(await owner.query('SELECT * FROM business_clients WHERE id=$1',[String(id)])).rows[0];
  // Zero-row prospective production posture using the actual literal
  // source configuration (no substitution). Synthetic writes are removed
  // only from this throwaway cluster before the legacy regression phases.
  const configured=ctrl();
  assert.equal((await withActor(configured,'listBusinessClients',OWNER,1)).body.total,0);
  assert.equal((await withActor(configured,'createBusinessClient',REP,1,{display_name:'Denied link',customer_id:EMP})).statusCode,403);
  const missing=await withActor(configured,'createBusinessClient',MANAGER,1,{display_name:'Missing link',customer_id:'77777777-7777-4777-8777-777777777777'});
  assert.equal(missing.statusCode,400);assert.equal(missing.body.fields.customer_id,'Customer not found');
  const configuredNew=await withActor(configured,'createBusinessClient',MANAGER,1,{display_name:'Configured fixture',address_line:'Configured street',customer_id:EMP,status:'lead'});
  assert.equal(configuredNew.statusCode,201);assert.equal(configuredNew.body.client.customer_id,EMP);
  const configuredId=String(configuredNew.body.client.id), configuredStored=await get(configuredId);
  assert.equal(configuredStored.customer_id,EMP);assert.equal(configuredStored.status,'lead');
  assert.equal(require(helperPath).decodeAddress(configuredStored,env),'Configured street');
  assert.equal((await withActor(configured,'listBusinessClients',OWNER,1)).body.clients[0].address_line,'Configured street');
  assert.equal((await withActor(configured,'updateBusinessClient',OWNER,1,{address_line:null},configuredId)).body.client.address_line,null);
  assert.equal((await withActor(configured,'updateBusinessClient',OTHER,2,{address_line:'Denied'},configuredId)).statusCode,404);
  setKeys({OXSTEED_KEK:env.OXSTEED_KEK});
  assert.equal((await withActor(configured,'createBusinessClient',OWNER,1,{display_name:'Unavailable'})).statusCode,500);
  assert.equal((await owner.query('SELECT count(*)::int n FROM business_clients')).rows[0].n,1);
  setKeys(env);
  await owner.query('DELETE FROM business_clients WHERE id=$1',[configuredId]);
  const legacy=ctrl({dualWrite:false,strictRead:false,ownerMaintenance:false});
  assert.equal((await withActor(legacy,'listBusinessClients',null,1)).statusCode,401);
  assert.equal((await withActor(legacy,'listBusinessClients',OTHER,1)).statusCode,404);
  assert.equal((await withActor(legacy,'listBusinessClients',OWNER,3)).statusCode,404);
  assert.equal((await withActor(legacy,'listBusinessClients',EXPIRED,1)).statusCode,404);
  const old=await withActor(legacy,'createBusinessClient',OWNER,1,{display_name:'Legacy fixture',address_line:'  Legacy exact  ',email:'assigned@example.invalid'});
  assert.equal(old.statusCode,201);const oldId=String(old.body.client.id);assert.equal(old.body.client.address_line,'  Legacy exact  ');assert(!Object.hasOwn(old.body.client,'address_line_encrypted'));assert.equal((await get(oldId)).address_line_encrypted,null);
  assert(!queries.at(-1).includes('address_line_encrypted'));
  const legacyList=await withActor(legacy,'listBusinessClients',OWNER,1);assert.equal(legacyList.statusCode,200);assert.equal(legacyList.body.total,1);
  const legacyChange=await withActor(legacy,'updateBusinessClient',MANAGER,1,{address_line:'Legacy edited'},oldId);assert.equal(legacyChange.statusCode,200);assert.equal((await get(oldId)).address_line_encrypted,null);assert.equal(legacyChange.body.client.address_line,'Legacy edited');
  assert(!queries.at(-1).includes('address_line_encrypted'));
  const stage=ctrl({dualWrite:true,strictRead:false,ownerMaintenance:false}),strict=ctrl();
  assert.equal((await withActor(strict,'listBusinessClients',OWNER,1)).statusCode,500); // legacy debt, never fallback
  assert.equal((await withActor(stage,'createBusinessClient',EMP,1,{display_name:'Denied employee'})).statusCode,403);
  assert.equal((await withActor(stage,'createBusinessClient',REP,1,{display_name:'Denied lifecycle',status:'blocked'})).statusCode,403);
  const repCreate=await withActor(stage,'createBusinessClient',REP,1,{display_name:'Own fixture',address_line:'  Rep own  '});
  assert.equal(repCreate.statusCode,201);const repId=String(repCreate.body.client.id);
  assert(!Object.hasOwn(repCreate.body.client,'address_line_encrypted'));
  assert.equal(require(helperPath).decodeAddress(await get(repId),env),'  Rep own  ');
  const otherCreate=await withActor(strict,'createBusinessClient',OTHER,2,{display_name:'Foreign fixture',address_line:null});
  assert.equal(otherCreate.statusCode,201);const otherId=String(otherCreate.body.client.id);
  assert.equal(otherCreate.body.client.address_line,null);
  assert.equal((await withActor(stage,'updateBusinessClient',REP,1,{address_line:'Denied unassigned'},oldId)).statusCode,404);
  assert.equal((await withActor(strict,'updateBusinessClient',OWNER,1,{address_line:'Denied foreign'},otherId)).statusCode,404);
  await owner.query('INSERT INTO business_appointments VALUES(1,$1,NULL,$2)',[REP,'assigned@example.invalid']);
  const assigned=await withActor(stage,'updateBusinessClient',REP,1,{internal_notes:'Assigned safe edit'},oldId);
  assert.equal(assigned.statusCode,200);assert.equal(require(helperPath).decodeAddress(await get(oldId),env),'Legacy edited');
  const list=await withActor(strict,'listBusinessClients',REP,1);
  assert.equal(list.statusCode,200);assert.deepEqual(new Set(list.body.clients.map(x=>String(x.id))),new Set([oldId,repId]));
  assert(list.body.clients.every(x=>!Object.hasOwn(x,'address_line_encrypted')));
  const select=queries.filter(q=>q.includes('SELECT bc.id')).at(-1);assert(select.includes('bc.address_line_encrypted'));assert(!/\bbc\.address_line\b/.test(select));
  assert.equal((await withActor(strict,'updateBusinessClient',REP,1,{},oldId)).body.client.address_line,'Legacy edited');
  assert.equal((await withActor(strict,'updateBusinessClient',REP,1,{customer_id:OWNER},oldId)).statusCode,403);
  const v=await get(repId),f=await get(otherId);
  await owner.query('UPDATE business_clients SET address_line_encrypted=$2 WHERE id=$1',[repId,f.address_line_encrypted]);
  assert.equal((await withActor(strict,'updateBusinessClient',REP,1,{internal_notes:'Denied tamper'},repId)).statusCode,500);
  assert.equal((await get(repId)).internal_notes,v.internal_notes);
  assert.equal((await withActor(strict,'listBusinessClients',REP,1)).statusCode,500);
  await owner.query('UPDATE business_clients SET address_line_encrypted=$2 WHERE id=$1',[repId,v.address_line_encrypted]);
  // The real role gate rejects a newly revoked member; override invalidation
  // is explicitly the permission subsystem's existing request-start contract.
  await owner.query("INSERT INTO membership_permission_overrides(membership_id,permission_id,effect) SELECT bm.id,p.id,'deny' FROM business_members bm CROSS JOIN team_permissions p WHERE bm.member_id=$1 AND p.code='customers.edit_notes'",[REP]);
  await permissions.invalidateCache(1,REP);
  assert.equal((await withActor(stage,'updateBusinessClient',REP,1,{address_line:'Denied override'},repId)).statusCode,403);
  await owner.query("UPDATE business_members SET status='revoked' WHERE member_id=$1",[REP]);
  assert.equal((await withActor(strict,'listBusinessClients',REP,1)).statusCode,404);
  assert.equal((await withActor(stage,'createBusinessClient',REP,1,{display_name:'Denied revoked'})).statusCode,404);
  // Explicit wrapped keys required in strict/stage, independent of role.
  setKeys({OXSTEED_KEK:env.OXSTEED_KEK});
  const beforeCount=(await owner.query('SELECT count(*)::int n FROM business_clients')).rows[0].n;
  assert.equal((await withActor(stage,'createBusinessClient',OWNER,1,{display_name:'No explicit key'})).statusCode,500);
  assert.equal((await withActor(strict,'listBusinessClients',OWNER,1)).statusCode,500);
  assert.equal((await owner.query('SELECT count(*)::int n FROM business_clients')).rows[0].n,beforeCount);
  setKeys(env);
  // Owner-maintenance operates in a separate restricted login; the real
  // service guard defaults OFF, then explicitly fixture-substitute gates.
  const noOwner=require(maintPath);await assert.rejects(noOwner.runOwnerMaintenance({connect(){throw Error('unexpected connect');}},{mode:'verify',env}),/disabled/);
  cacheMock(gatePath,{dualWrite:true,strictRead:false,ownerMaintenance:true});
  delete require.cache[maintPath];const ownerMaintenance=require(maintPath);cacheMock(gatePath,actualGate);
  const mp={connect:async()=>({query:maint.query.bind(maint),release(){}})};
  const full=await ownerMaintenance.runOwnerMaintenance(mp,{mode:'verify',env,batchSize:2,maxBatches:2});
  assert.equal(full.complete,true);assert.equal(full.checked,beforeCount);assert.equal(full.zeroAddressCoverageDebt,true);
  assert.equal((await withActor(strict,'deleteBusinessClient',OWNER,1,{},oldId)).statusCode,200);
  assert.notEqual((await get(oldId)).address_line_encrypted,null);assert((await get(oldId)).deleted_at);
  const retained=await ownerMaintenance.runOwnerMaintenance(mp,{mode:'verify',env,batchSize:2,maxBatches:2});
  assert.equal(retained.retainedDeleted,1);assert.equal(retained.zeroAddressCoverageDebt,true);
 }finally{
  setKeys(prior);
  for(const c of clients.reverse())await c.end().catch(()=>{});
  if(started)run('pg_ctl',['-D',dir,'-m','fast','-w','stop']);
  fs.rmSync(root,{recursive:true,force:true});
 }
});
