'use strict';
// Actual admin actor middleware and existing legacy consumer route bindings on an isolated
// native PG16 database. Only JWT key/revocation dependency and logger are synthetic.
const {test,before,after,beforeEach}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),crypto=require('node:crypto'),vm=require('node:vm');
const {Pool}=require('pg');
const directFixture=process.env.CONTACT_ADMIN_AUDIT_DIRECT_FIXTURE==='1';
const jwt=directFixture?null:require('jsonwebtoken');
const express=directFixture?null:require('express');
const mountedRequest=directFixture?null:require('supertest');
// Explicit local-only direct adapter (not a mounted test). Default CI always
// uses actual Express/supertest; no automatic fallback from dependency failure.
function appDirect(){
 const routes=new Map();
 return {
  get(url,...handlers){routes.set('GET '+url,handlers);},
  put(url,...handlers){routes.set('PUT '+url,handlers);},
  async invoke(method,url,headers,query,body){
   const handlers=routes.get(method+' '+url);const req={headers,query,body};
   const result={status:200,body:null,headers:{}};const res={status(n){result.status=n;return this;},json(v){result.body=JSON.parse(JSON.stringify(v));return this;},set(k,v){result.headers[k.toLowerCase()]=v;return this;}};
   for(const handler of handlers){let permitted=false;await handler(req,res,()=>{permitted=true;});if(!permitted)break;}
   return result;
  }
 };
}
function request(app){
 if(!directFixture)return mountedRequest(app);
 const make=(method,url)=>{const headers={},query={};let body={},promise;
  const call={set(k,v){headers[k.toLowerCase()]=v;return this;},query(q){Object.assign(query,q);return this;},send(v){body=v;return this;},
   then(resolve,reject){promise ||= app.invoke(method,url,headers,query,body);return promise.then(resolve,reject);}};return call;};
 return {get:url=>make('GET',url),put:url=>make('PUT',url)};
}
const {userContactColumns}=require('../security/contactFields'),{generateExplicitKeyring}=require('../utils/encryptionKeyring');
const {createUserContactReader,userContactRead,adminAuthContactRead,adminProfileContactRead,adminDiditStalledContactRead}=require('../security/userContactRead');
const {NORMALIZERS}=require('../utils/blindIndex');
const {withTransaction}=require('../utils/transaction');
const {runUserContactSourceWrite,finishUserContactSuccessorWrite}=require('../security/userContactSuccessor');
const accessSource=fs.readFileSync(path.join(__dirname,'../utils/accessToken.js'),'utf8');
const isAccessTokenPayload=directFixture
 ? vm.runInNewContext(accessSource.slice(accessSource.indexOf('const ACCESS_TOKEN_TYPE'),accessSource.indexOf('class AccessTokenTypeError'))+'\nisAccessTokenPayload;')
 : require('../utils/accessToken').isAccessTokenPayload;
assert.equal(userContactRead.encrypted,false);assert.equal(adminAuthContactRead.encrypted,true);assert.equal(adminProfileContactRead.encrypted,true);assert.equal(adminDiditStalledContactRead.encrypted,true);
const env={ENCRYPTION_KEY:'11'.repeat(32),OXSTEED_KEK:'22'.repeat(32),OXSTEED_BLIND_INDEX_KEY:'33'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,oldEncryptionKeyHex:env.ENCRYPTION_KEY,version:'auditfixture'}));
// The native CI command runs under env -i. Refuse an existing key environment;
// install only synthetic fixture keys in this isolated test process so the
// source-default readers, not a simulated boolean, authenticate the pair.
for(const name of Object.keys(env))assert.equal(process.env[name],undefined);
Object.assign(process.env,env);
const strict=createUserContactReader({encrypted:true,env}),legacy=createUserContactReader({encrypted:false,env});
const ids={super:crypto.randomUUID(),admin:crypto.randomUUID(),deleted:crypto.randomUUID(),customer:crypto.randomUUID()};
const secret=crypto.randomBytes(32),logger={error(){},warn(){}},queries=[];
const digest=value=>crypto.createHmac('sha256',secret).update(value).digest('base64url');
function token(id,claims={}){
 const payload={id,typ:'access',sid:'fixture',role:'super_admin',email:'stale-token@fixture.test',...claims};
 if(!directFixture)return jwt.sign(payload,secret,{algorithm:'HS256',expiresIn:'5m'});
 const body=Buffer.from(JSON.stringify(payload)).toString('base64url');return body+'.'+digest(body);
}
function verifyToken(t){
 if(!directFixture)return jwt.verify(t,secret,{algorithms:['HS256']});
 const parts=t.split('.');assert.equal(parts.length,2);assert.equal(parts[1],digest(parts[0]));return JSON.parse(Buffer.from(parts[0],'base64url').toString());
}
let root,data,socket,port,bin,real,started=false,legacyActorApp,strictActorApp,strictProfileApp,profileOnlyApp,diditOnlyApp,strictDiditApp,activatedApp,revoked=false,revocationOutage=false,practice=false,forcedRows=null,identitySnapshots=[],lockStarted=null,forcedProfileRows=null,wrongReturnedGeneration=false,revokeDiditGrantAfterList=null;
function run(tool,args){return cp.execFileSync(path.join(bin,tool),args,{env:{PATH:bin+':/usr/bin:/bin',HOME:root,LC_ALL:'C'},stdio:'pipe',timeout:30000});}
function load(relative,dependencies){const exports={},module={exports};const source=fs.readFileSync(path.join(__dirname,relative),'utf8');vm.runInNewContext(source,{exports,module,require(name){assert(Object.hasOwn(dependencies,name),'unexpected module dependency: '+name);return dependencies[name];},Buffer,Date,Promise,decodeURIComponent},{filename:relative});return module.exports;}
async function recordedQuery(target,q,args){
 queries.push([q,args]);
 if(lockStarted&&q.includes('FOR UPDATE')&&q.includes('contact_credential_generation'))lockStarted();
 const result=await target.query(q,args);
 if(revokeDiditGrantAfterList&&q.includes("FROM users u")&&q.includes("ORDER BY started.started_at")){ await real.query("UPDATE admin_permission_grants SET revoked_at=NOW() WHERE id=$1",[revokeDiditGrantAfterList]); revokeDiditGrantAfterList=null; }
 if(forcedRows&&q.includes('COALESCE(totp_enabled, FALSE) AS totp_enabled'))return {rows:forcedRows};
 if(forcedProfileRows&&q.includes('contact_credential_generation')&&!q.includes('COALESCE(totp_enabled, FALSE) AS totp_enabled')&&q.includes('FOR UPDATE'))return {rows:forcedProfileRows};
 if(wrongReturnedGeneration&&q.includes('UPDATE users SET')&&q.includes('RETURNING')&&q.includes('contact_credential_generation'))return {rows:result.rows.map(row=>({...row,contact_credential_generation:'0'}))};
 return result;
}
const db={query:(q,args)=>recordedQuery(real,q,args),async connect(){const client=await real.connect();return {query:(q,args)=>recordedQuery(client,q,args),release:()=>client.release()};}};
function app(actorReader=adminAuthContactRead,profileReader=adminProfileContactRead,diditReader=adminDiditStalledContactRead){
 const auth=load('../middleware/adminAuth.js',{'../security/userContactRead':{adminAuthContactRead:actorReader},'../services/authService':{verifyToken},crypto,'../db':db,'../utils/logger':logger,'../services/tokenRevocationService':{isRevoked:async()=>{if(revocationOutage)throw Object.assign(Error('fixture outage'),{code:'token_revocation_unavailable'});return revoked;}},'../utils/accessToken':{isAccessTokenPayload},'../practice/runtime':{isPracticeMode:()=>require('../practice/runtime').isPracticeMode({OXSTEED_APP_MODE:practice?'practice':'standard'})}});
 const ctrl=load('../controllers/adminSearchController.js',{'../security/primaryMessageContentEncryption':{},'../security/userContactRead':{userContactRead:legacy},'../db':db,'../utils/encryption':{},'../utils/logger':logger,'../middleware/adminAuth':auth});
 const routes=fs.readFileSync(path.join(__dirname,'../routes/admin.js'),'utf8');
 const a=directFixture?appDirect():express();
 if(!directFixture)a.use(express.json());
 const guard=fn=>async(req,res,next)=>{
  if(actorReader.encrypted)Object.assign(req,{user:{id:ids.customer,role:'super_admin'},isSuper:true,isAdmin:true,isSuperAdmin:true,isImpersonated:true,impersonatedBy:ids.deleted,impersonationJti:'stale',csrfIdentity:{id:ids.customer}});
  let accepted=false;
  await fn(req,res,()=>{accepted=true;});
  if(actorReader.encrypted)identitySnapshots.push(JSON.parse(JSON.stringify({user:req.user,isSuper:req.isSuper,isAdmin:req.isAdmin,isSuperAdmin:req.isSuperAdmin,isImpersonated:req.isImpersonated,impersonatedBy:req.impersonatedBy,impersonationJti:req.impersonationJti,csrfIdentity:req.csrfIdentity,accepted})));
  if(accepted)next();
 };
 for(const [url,handler] of [['/super/search-stats','getSearchStats']]){
  assert(routes.includes("router.get('"+url+"',")&&new RegExp("router.get\\('"+url+"',\\s+requireSuperAdmin, searchCtrl\\."+handler+"\\);").test(routes));
  a.get('/api/admin'+url,guard(auth.requireSuperAdmin),ctrl[handler]);
 }
 // The actual self-profile handler is mounted with the existing guard;
 // profile contact projection itself stays legacy in this actor-only cohort.
 assert.match(routes,/router.get\('\/settings\/me', requireAdmin, selfSettingsCtrl.getMyProfile\);/);
 const profileSource=fs.readFileSync(path.join(__dirname,'../controllers/adminSelfSettingsController.js'),'utf8');
 const profile=vm.runInNewContext(profileSource.slice(profileSource.indexOf('function requireCurrentAdminProfileActor('),profileSource.indexOf('// ── Sessions'))+'\n({getMyProfile,updateMyProfile});',{
  db,contactRead:profileReader,adminAuthContactRead:actorReader,NORMALIZERS,
  userContactColumns:(id,contact)=>userContactColumns(id,contact,env),withTransaction,runUserContactSourceWrite,finishUserContactSuccessorWrite,
  AppError:class extends Error{constructor(message,status,code){super(message);this.status=status;this.code=code;}}
 });
 const reject=load('../middleware/rejectImpersonated.js',{jsonwebtoken:directFixture?{
  decode:t=>{try{return JSON.parse(Buffer.from(t.split('.')[0],'base64url').toString());}catch{return null;}}
 }:jwt});
 assert.match(routes,/router.put\('\/settings\/me', requireAdmin, rejectImpersonated, selfSettingsCtrl.updateMyProfile\);/);
 const invokeProfile=fn=>(req,res)=>fn(req,res,err=>res.status(err.status||500).json({code:err.code}));
 a.get('/api/admin/settings/me',guard(auth.requireAdmin),invokeProfile(profile.getMyProfile));
 a.put('/api/admin/settings/me',guard(auth.requireAdmin),reject.rejectImpersonated,invokeProfile(profile.updateMyProfile));
 const didit=load('../services/adminDiditStalledService.js',{'../security/userContactRead':{adminDiditStalledContactRead:diditReader},'../db':db});
 const diditCtrl=load('../controllers/adminDiditStalledController.js',{'../security/userContactRead':{adminDiditStalledContactRead:diditReader,adminAuthContactRead:actorReader},'../middleware/adminAuth':auth,'../db':db,'../services/adminDiditStalledService':didit});
 assert.match(routes,/router.get\('\/didit-stalled', requireAdmin, requirePermission\('verify_users'\),/);
 a.get('/api/admin/didit-stalled',guard(auth.requireAdmin),auth.requirePermission('verify_users'),(req,res)=>diditCtrl.listStalled(req,res,err=>res.status(503).json({code:err.code})));
 return a;
}
before(async()=>{
 assert.notEqual(process.getuid(),0);bin=fs.realpathSync(process.env.CONTACT_ADMIN_ACTOR_NATIVE_PG_BIN||'');assert.match(cp.execFileSync(path.join(bin,'postgres'),['--version'],{encoding:'utf8'}),/^postgres \(PostgreSQL\) 16\./);
 root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ox-admin-actor-cohort-')));data=path.join(root,'data');socket=path.join(root,'socket');fs.mkdirSync(socket,{mode:0o700});port=22000+process.pid%20000;
 run('initdb',['-D',data,'-U','fixture','-A','trust','--no-locale','-E','UTF8']);run('pg_ctl',['-D',data,'-l',path.join(root,'postgres.log'),'-o',`-c listen_addresses='' -c unix_socket_directories='${socket}' -c unix_socket_permissions=0700 -p ${port} -c max_connections=12 -c shared_buffers=16MB`,'-w','start']);started=true;
 const opts={host:socket,port,user:'fixture',database:'postgres',password:'',ssl:false,max:4,connectionTimeoutMillis:3000,statement_timeout:10000},bootstrap=new Pool(opts);
 try{await bootstrap.query('CREATE DATABASE admin_actor_contact_fixture');}finally{await bootstrap.end();}
 real=new Pool({...opts,database:'admin_actor_contact_fixture'});
 assert.deepEqual((await real.query("SELECT current_database() db,host(inet_server_addr()) addr,current_setting('data_directory') dir,current_setting('listen_addresses') listen")).rows[0],{db:'admin_actor_contact_fixture',addr:null,dir:data,listen:''});
 await real.query(`CREATE TABLE users(id uuid PRIMARY KEY,email text,phone text,email_blind_index text,phone_blind_index text,deleted_at timestamptz,is_active bool NOT NULL DEFAULT true,role text,first_name text,last_name text,totp_enabled bool DEFAULT true,profile_photo_url text,preferred_language text,created_at timestamptz DEFAULT NOW(),
  updated_at timestamptz DEFAULT NOW(),is_suspended bool DEFAULT false,suspended_until timestamptz,is_restricted bool DEFAULT false,
  pseudonymized_at timestamptz,deletion_finalized_at timestamptz,email_verified bool DEFAULT true,
  phone_number text,phone_e164 text,phone_verified bool DEFAULT false,phone_verified_at timestamptz,
  otp_code text,otp_expires_at timestamptz,reset_token text,reset_token_expires timestamptz,
  otp_attempts integer DEFAULT 0,otp_locked_until timestamptz,otp_last_sent_at timestamptz, didit_status text, didit_session_id text, didit_enforcement_required bool DEFAULT false)`);
 await real.query(fs.readFileSync(path.join(__dirname,'../migrations/20261223093000_encryption_users_contact_leg1.sql'),'utf8'));
 await real.query(fs.readFileSync(path.join(__dirname,'../migrations/20261231003910_users_contact_credential_generation.sql'),'utf8'));
 const ddl=fs.readFileSync(path.join(__dirname,'../migrations/049_admin_search_and_permissions.sql'),'utf8');await real.query(ddl.slice(ddl.indexOf('CREATE TABLE IF NOT EXISTS admin_search_log'),ddl.indexOf('-- ── 2.')));
 await real.query(`CREATE TABLE didit_session_mints(user_id uuid,session_id text,minted_at timestamptz);
 CREATE TABLE identity_verifications(didit_session_id text,created_at timestamptz);
 CREATE TABLE admin_permission_grants(id uuid PRIMARY KEY,grantee_id uuid,permissions jsonb,expires_at timestamptz,revoked_at timestamptz,region_id uuid);
 CREATE TABLE delegation_grants(id uuid PRIMARY KEY,grantor_admin_id uuid,grantee_admin_id uuid,scopes text[],status text,expires_at timestamptz)`);
 diditOnlyApp=app(legacy,legacy,strict);strictDiditApp=app(adminAuthContactRead,legacy,adminDiditStalledContactRead);
 activatedApp=app();
 legacyActorApp=app(legacy,legacy,legacy);strictActorApp=app(adminAuthContactRead,legacy,legacy);strictProfileApp=app(adminAuthContactRead,adminProfileContactRead,legacy);profileOnlyApp=app(legacy,strict,legacy);
});
after(async()=>{if(real)await real.end();if(started)run('pg_ctl',['-D',data,'-m','immediate','-w','stop']);if(root)fs.rmSync(root,{recursive:true,force:true});});
beforeEach(async()=>{
 revoked=false;revocationOutage=false;practice=false;forcedRows=null;identitySnapshots=[];queries.length=0;lockStarted=null;forcedProfileRows=null;wrongReturnedGeneration=false;revokeDiditGrantAfterList=null;
 await real.query('TRUNCATE admin_search_log, users, didit_session_mints, identity_verifications, admin_permission_grants, delegation_grants');
 for(const [label,id] of Object.entries(ids)){
  const verified=label==='admin';
  const c=userContactColumns(id,{email:label+'@fixture.test',phone:verified?'+15550101111':null},env);
  await real.query(`INSERT INTO users(id,email,email_encrypted,email_blind_index,role,first_name,last_name,deleted_at,
     phone,phone_encrypted,phone_blind_index,phone_number,phone_e164,phone_verified,phone_verified_at,
     otp_code,otp_expires_at,reset_token,reset_token_expires,otp_attempts,otp_locked_until,otp_last_sent_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$12,$13,CASE WHEN $13 THEN NOW() ELSE NULL END,
            'synthetic-otp',NOW()+INTERVAL '5 min','synthetic-reset',NOW()+INTERVAL '5 min',3,NOW()+INTERVAL '10 min',NOW())`,
     [id,'legacy-'+label+'@fixture.test',c.email_encrypted,c.email_blind_index,label==='super'?'super_admin':label==='customer'?'customer':'admin',label,'Fixture',label==='deleted'?new Date():null,
      verified?'+15550999999':null,c.phone_encrypted,c.phone_blind_index,verified?c.phone:null,verified]);

 }
 await real.query("INSERT INTO admin_search_log(admin_id,query,result_count,created_at) VALUES($1,'Fixture',3,NOW()),($1,'Fixture',2,NOW()-INTERVAL '1 day'),($2,'Other',1,NOW()),($3,'Other',1,NOW()),($2,'Old',1,NOW()-INTERVAL '31 days')",[ids.super,ids.admin,ids.deleted]);
});
const actorGet=(endpoint,id=ids.super,claims={},cookie=false)=>request(strictActorApp).get(endpoint).set(cookie?'Cookie':'Authorization',cookie?'oxsteed_access='+encodeURIComponent(token(id,claims)):'Bearer '+token(id,claims));
const profilePath='/api/admin/settings/me', statsPath='/api/admin/super/search-stats';
function lastIdentity(accepted){const x=identitySnapshots.at(-1);assert.equal(x.accepted,accepted);assert.equal(x.csrfIdentity.id,ids.customer);assert.equal(x.isImpersonated,undefined);assert.equal(x.impersonatedBy,undefined);assert.equal(x.impersonationJti,undefined);if(!accepted){assert.equal(x.user,undefined);assert.equal(x.isSuper,false);assert.equal(x.isAdmin,false);assert.equal(x.isSuperAdmin,false);}return x;}
test('strict admin actor hydration uses signed subject, current role and authenticated email only',async()=>{
 const p=await actorGet(profilePath,ids.admin,{},true);assert.equal(p.status,200);const actor=lastIdentity(true);assert.equal(actor.user.id,ids.admin);assert.equal(actor.user.email,'admin@fixture.test');assert.equal(actor.user.role,'admin');assert.equal(actor.isSuper,false);assert.equal(actor.isAdmin,true);assert.equal(actor.isSuperAdmin,false);
 assert(!JSON.stringify(actor.user).match(/_encrypted|_blind_index|stale|legacy-/));assert.deepEqual(Array.from(queries[0][1]),[ids.admin]);assert.match(queries[0][0],/email_encrypted, email_blind_index/);assert(!queries[0][0].match(/, email,/));
 // The profile body still uses its own legacy projection; actor gate is independent.
 assert.equal(p.body.email,'legacy-admin@fixture.test');assert.equal((await actorGet(statsPath)).status,200);assert.equal(lastIdentity(true).isSuperAdmin,true);
});
test('strict admin privilege is revoked on the next request using the same signed subject',async()=>{
 for(const endpoint of [profilePath,statsPath]){
  const original=token(ids.super),send=()=>request(strictActorApp).get(endpoint).set('Authorization','Bearer '+original);
  await real.query("UPDATE users SET role='super_admin',is_active=TRUE,totp_enabled=TRUE,deleted_at=NULL WHERE id=$1",[ids.super]);assert.equal((await send()).status,200);
  await real.query("UPDATE users SET role='customer' WHERE id=$1",[ids.super]);assert.equal((await send()).status,403);lastIdentity(false);
  await real.query("UPDATE users SET role='super_admin',totp_enabled=FALSE WHERE id=$1",[ids.super]);assert.equal((await send()).status,403);lastIdentity(false);
  await real.query("UPDATE users SET totp_enabled=TRUE,is_active=FALSE WHERE id=$1",[ids.super]);assert.equal((await send()).status,endpoint===profilePath?401:403);lastIdentity(false);
  await real.query("UPDATE users SET is_active=TRUE,deleted_at=NOW() WHERE id=$1",[ids.super]);assert.equal((await send()).status,endpoint===profilePath?401:403);lastIdentity(false);
  await real.query("UPDATE users SET deleted_at=NULL WHERE id=$1",[ids.super]);revoked=true;assert.equal((await send()).status,401);lastIdentity(false);revoked=false;
  revocationOutage=true;assert.equal((await send()).status,503);lastIdentity(false);revocationOutage=false;
 }
});
test('signed impersonation of promoted target and practice credentials never reach admin DB or controller',async()=>{
 await real.query("UPDATE users SET role='super_admin' WHERE id=$1",[ids.customer]);
 const ceremony={impersonation:true,impersonated_by:ids.super,jti:crypto.randomUUID()};
 for(const endpoint of [profilePath,statsPath]){
  for(const claims of [ceremony,{impersonated_by:ids.super},{isImpersonated:true},{practice_world_id:crypto.randomUUID(),practice_persona:'customer'},{practice_persona:'customer'},{typ:'passkey_login'}]){
   queries.length=0;assert.equal((await actorGet(endpoint,ids.customer,claims)).status,401);lastIdentity(false);assert.equal(queries.length,0);
  }
  practice=true;queries.length=0;assert.equal((await actorGet(endpoint)).status,401);lastIdentity(false);assert.equal(queries.length,0);practice=false;
  assert.equal((await actorGet(endpoint,ids.customer)).status,200);lastIdentity(true);
 }
});
test('strict actor rejects malformed subject, wrong row, duplicate row and corrupted email without stale identity',async()=>{
 for(const endpoint of [profilePath,statsPath]){
  queries.length=0;assert.equal((await actorGet(endpoint,'not-a-uuid')).status,401);lastIdentity(false);assert.equal(queries.length,0);
  const rows=(await real.query('SELECT id,email_encrypted,email_blind_index,role,is_active,totp_enabled FROM users WHERE id=$1',[ids.super])).rows;
  forcedRows=[{...rows[0],id:ids.admin}];assert.equal((await actorGet(endpoint)).status,endpoint===profilePath?401:403);lastIdentity(false);
  forcedRows=[rows[0],rows[0]];assert.equal((await actorGet(endpoint)).status,endpoint===profilePath?401:403);lastIdentity(false);forcedRows=null;
  const other=(await real.query('SELECT email_encrypted FROM users WHERE id=$1',[ids.admin])).rows[0].email_encrypted;
  await real.query('UPDATE users SET email_encrypted=$2 WHERE id=$1',[ids.super,other]);assert.equal((await actorGet(endpoint)).status,401);lastIdentity(false);
  await real.query('UPDATE users SET email_encrypted=$2 WHERE id=$1',[ids.super,rows[0].email_encrypted]);
 }
});

test('literal OFF legacy actor and self profile remain unchanged, with existing current role/TOTP checks',async()=>{
 const r=await request(legacyActorApp).get(profilePath).set('Authorization','Bearer '+token(ids.admin));
 assert.equal(r.status,200);assert.equal(r.body.email,'legacy-admin@fixture.test');
 assert.match(queries[0][0],/, email,/);assert.equal(queries[0][1][0],ids.admin);
 await real.query("UPDATE users SET totp_enabled=FALSE WHERE id=$1",[ids.admin]);
 assert.equal((await request(legacyActorApp).get(profilePath).set('Authorization','Bearer '+token(ids.admin))).status,403);
 await real.query("UPDATE users SET role='customer',totp_enabled=TRUE WHERE id=$1",[ids.admin]);
 assert.equal((await request(legacyActorApp).get(profilePath).set('Authorization','Bearer '+token(ids.admin))).status,403);
});

test('explicit signed impersonation bearer cannot fall back to an ordinary valid admin cookie',async()=>{
  await real.query("UPDATE users SET role='super_admin' WHERE id=$1",[ids.customer]);
  for(const endpoint of [profilePath,statsPath]){
    queries.length=0;
    const denied=await request(strictActorApp).get(endpoint)
      .set('Cookie','oxsteed_access='+encodeURIComponent(token(ids.super)))
      .set('Authorization','Bearer '+token(ids.customer,{impersonation:true,impersonated_by:ids.super,jti:crypto.randomUUID()}));
    assert.equal(denied.status,401);lastIdentity(false);assert.equal(queries.length,0);
  }
});

test('strict actor refuses malformed or ambiguous explicit credentials instead of ambient cookie fallback',async()=>{
  const cookie='oxsteed_access='+encodeURIComponent(token(ids.super));
  for(const endpoint of [profilePath,statsPath]){
    for(const malformed of ['Bearer','Bearer ','Bearer   ','Basic fixture','Bearer '+token(ids.admin)+' trailing']){
      queries.length=0;
      const denied=await request(strictActorApp).get(endpoint).set('Cookie',cookie).set('Authorization',malformed);
      assert.equal(denied.status,401);lastIdentity(false);assert.equal(queries.length,0);
    }
    queries.length=0;
    const ambiguous=await request(strictActorApp).get(endpoint).set('Cookie',cookie)
      .set('Authorization',['Bearer '+token(ids.super),'Bearer '+token(ids.admin)]);
    assert.equal(ambiguous.status,401);lastIdentity(false);assert.equal(queries.length,0);
    assert.equal((await request(strictActorApp).get(endpoint).set('Cookie',cookie)).status,200);lastIdentity(true);
  }
  const legacyFallback=await request(legacyActorApp).get(profilePath).set('Cookie',cookie).set('Authorization','Basic fixture');
  assert.equal(legacyFallback.status,200);assert.equal(legacyFallback.body.email,'legacy-super@fixture.test');
});

const strictProfileRequest=(method,id=ids.admin,body={},claims={})=>{
 const call=request(strictProfileApp)[method](profilePath).set('Authorization','Bearer '+token(id,claims));
 return method==='put'?call.send(body):call;
};
const rowFor=async(id=ids.admin)=>(await real.query(
  "SELECT *, contact_credential_generation::text AS contact_credential_generation FROM users WHERE id=$1",[id])).rows[0];
const contactState=row=>Object.fromEntries(['email','email_encrypted','email_blind_index','phone','phone_encrypted','phone_blind_index','phone_number',
 'phone_e164','phone_verified','phone_verified_at','contact_credential_generation','otp_code','otp_expires_at','reset_token','reset_token_expires',
 'otp_attempts','otp_locked_until','otp_last_sent_at','email_verified'].map(k=>[k,row[k]]));
const assertNoStorageMetadata=profile=>assert(!Object.keys(profile).some(k=>/(_encrypted|_blind_index|contact_credential_generation|totp_enabled|phone_number|otp_code|reset_token)/.test(k)));
function assertCredentialBudget(before,after){
 for(const k of ['otp_attempts','otp_locked_until','otp_last_sent_at','phone_number','phone_e164','email_verified'])assert.deepEqual(after[k],before[k],k);
}

test('separately selected strict admin self-profile reads canonical contacts, not retained plaintext or supplied target',async()=>{
  const result=await strictProfileRequest('get');
  assert.equal(result.status,200);assert.equal(result.body.id,ids.admin);
  assert.equal(result.body.email,'admin@fixture.test');assert.equal(result.body.phone,'+15550101111');assertNoStorageMetadata(result.body);
  const sql=queries.at(-1);assert.deepEqual(Array.from(sql[1]),[ids.admin]);assert.match(sql[0],/email_encrypted, email_blind_index, phone_encrypted, phone_blind_index/);
  assert.match(sql[0],/is_active IS TRUE[\s\S]*totp_enabled IS TRUE/);
  assert.doesNotMatch(sql[0],/\b(?:email|phone)\s*,/);
  const noPhone=await strictProfileRequest('get',ids.super);assert.equal(noPhone.status,200);assert.equal(noPhone.body.phone,null);
  const legacyResponse=await request(strictActorApp).get(profilePath).set('Authorization','Bearer '+token(ids.admin));
  assert.equal(legacyResponse.status,200);assert.equal(legacyResponse.body.phone,'+15550999999'); // actor-only gate is independent
  queries.length=0;
  const noActor=await request(profileOnlyApp).get(profilePath).set('Authorization','Bearer '+token(ids.admin));
  assert.equal(noActor.status,403);assert.equal(noActor.body.code,'admin_profile_access_denied');assert.equal(queries.length,1);
});

test('strict self-profile noncontact or exactly unchanged phone edits preserve authenticated contact/verification/credential tuple and actor binding',async()=>{
  const prior=await rowFor(),otherPrior=await rowFor(ids.customer);
  const result=await strictProfileRequest('put',ids.admin,{id:ids.customer,role:'super_admin',email:'ignored@fixture.test',first_name:'Updated',preferred_language:'ht',phone:'+15550101111'});
  assert.equal(result.status,200);assert.equal(result.body.id,ids.admin);assert.equal(result.body.first_name,'Updated');
  assert.equal(result.body.phone,'+15550101111');assertNoStorageMetadata(result.body);
  const after=await rowFor();assert.deepEqual(contactState(after),contactState(prior));assert.equal(after.role,'admin');
  assert.equal(after.preferred_language,'ht');assert.deepEqual(await rowFor(ids.customer),otherPrior);
  assert(queries.some(([q])=>q.includes('FOR UPDATE')&&q.includes('totp_enabled IS TRUE')));
  const write=queries.find(([q])=>q.includes('UPDATE users SET'));assert.equal(write[1][3],null);assert.equal(write[1][8],false);
  const nullPrior=await rowFor(ids.super);
  const noPhone=await strictProfileRequest('put',ids.super,{first_name:'No phone'});
  assert.equal(noPhone.status,200);assert.equal(noPhone.body.phone,null);assert.deepEqual(contactState(await rowFor(ids.super)),contactState(nullPrior));
  for(const omitted of [{phone:null},{phone:''},{phone:'   '},{}]){
    const r=await strictProfileRequest('put',ids.admin,{...omitted,last_name:'Kept'});
    assert.equal(r.status,200);assert.deepEqual(contactState(await rowFor()),contactState(prior));
  }
});

test('strict canonical phone change invalidates verification and existing credentials atomically while retaining last verified aliases and fraud budgets',async()=>{
  const before=await rowFor();
  const result=await strictProfileRequest('put',ids.admin,{phone:'+15550102222',phone_verified:true,phone_verified_at:'fixture',phone_number:'+15550102222'});
  assert.equal(result.status,200);assert.equal(result.body.phone,'+15550102222');assertNoStorageMetadata(result.body);
  const after=await rowFor();assert.equal(after.phone,'+15550102222');
  assert.equal(strict.hydrate(after,['phone'],{rowId:ids.admin}).phone,'+15550102222');
  assert.equal(after.phone_verified,false);assert.equal(after.phone_verified_at,null);
  assertCredentialBudget(before,after);assert.equal(after.phone_number,'+15550101111');
  for(const key of ['otp_code','otp_expires_at','reset_token','reset_token_expires'])assert.equal(after[key],null,key);
  assert.equal(after.contact_credential_generation,'1');assert.equal(after.email_encrypted,before.email_encrypted);
  assert.equal(after.email_blind_index,before.email_blind_index);
  assert.notEqual(after.phone_encrypted,before.phone_encrypted);assert.notEqual(after.phone_blind_index,before.phone_blind_index);
  assert.equal(strict.verifiedSmsTarget(strict.hydrate(after,['phone'],{rowId:ids.admin})),null);
});

test('formatting-only canonical identity retains existing verification and exact same repeat does not regenerate or revoke',async()=>{
  const before=await rowFor();
  const formatted='+1 (555) 010-1111';
  const result=await strictProfileRequest('put',ids.admin,{phone:formatted});
  assert.equal(result.status,200);assert.equal(result.body.phone,formatted);
  const after=await rowFor();assert.equal(after.phone_verified,true);assert.deepEqual(after.phone_verified_at,before.phone_verified_at);
  assertCredentialBudget(before,after);assert.equal(after.contact_credential_generation,'1');
  assert.equal(after.phone_blind_index,before.phone_blind_index);assert.notEqual(after.phone_encrypted,before.phone_encrypted);
  for(const key of ['otp_code','otp_expires_at','reset_token','reset_token_expires'])assert.equal(after[key],null,key);
  assert.equal(strict.verifiedSmsTarget(strict.hydrate(after,['phone'],{rowId:ids.admin})),formatted);
  assert.equal((await strictProfileRequest('put',ids.admin,{phone:formatted})).status,200);
  assert.deepEqual(contactState(await rowFor()),contactState(after));
  assert.equal((await strictProfileRequest('put',ids.admin,{phone:'15550101111'})).status,200);
  const changed=await rowFor();assert.equal(changed.phone_verified,false);assert.equal(changed.phone_verified_at,null);
  assert.equal(changed.contact_credential_generation,'2');
});

test('strict self-profile rejects invalid input, wrong/duplicate signed row, bad pair and ambiguous generation; mutations roll back',async()=>{
  const original=await rowFor();
  for(const phone of [{value:'+15550102222'},42,'phone text','123']){
    queries.length=0;const r=await strictProfileRequest('put',ids.admin,{phone,first_name:'Not saved'});
    assert.equal(r.status,400);assert.equal(r.body.code,'invalid_phone');
    assert(!queries.some(([sql])=>sql.includes('UPDATE users SET')));assert.deepEqual(await rowFor(),original);
  }
  const {rows:[foreign]}=await real.query("SELECT id,role,totp_enabled,email_encrypted,email_blind_index,phone_encrypted,phone_blind_index,contact_credential_generation::text FROM users WHERE id=$1",[ids.super]);
  forcedProfileRows=[foreign];assert.equal((await strictProfileRequest('put',ids.admin,{first_name:'Wrong actor'})).status,403);
  const {rows:[same]}=await real.query("SELECT id,role,totp_enabled,email_encrypted,email_blind_index,phone_encrypted,phone_blind_index,contact_credential_generation::text FROM users WHERE id=$1",[ids.admin]);
  forcedProfileRows=[same,same];assert.equal((await strictProfileRequest('put',ids.admin,{first_name:'Duplicate'})).status,403);forcedProfileRows=null;
  wrongReturnedGeneration=true;
  const generation=await strictProfileRequest('put',ids.admin,{phone:'+15550103333',first_name:'Rolled back'});
  assert.equal(generation.status,409);assert.equal(generation.body.code,'admin_profile_state_conflict');
  wrongReturnedGeneration=false;assert.deepEqual(await rowFor(),original);
  // Canonical email in actor guard remains valid: corrupt specifically the
  // phone pair to prove the independent self-profile reader refuses it.
  await real.query('UPDATE users SET phone_blind_index=$2 WHERE id=$1',[ids.admin,'0'.repeat(64)]);
  const corrupt=await rowFor();
  assert.equal((await strictProfileRequest('get')).status,500);
  assert.equal((await strictProfileRequest('put',ids.admin,{first_name:'No mutation',phone:'+15550103333'})).status,500);
  assert.deepEqual(await rowFor(),corrupt);
  const foreignPair=userContactColumns(ids.customer,{phone:'+15550104444'},env);
  await real.query('UPDATE users SET phone_encrypted=$2,phone_blind_index=$3 WHERE id=$1',[ids.admin,foreignPair.phone_encrypted,foreignPair.phone_blind_index]);
  const wrongOwner=await rowFor();
  assert.equal((await strictProfileRequest('get')).status,500);
  assert.equal((await strictProfileRequest('put',ids.admin,{first_name:'Wrong owner'})).status,500);
  assert.deepEqual(await rowFor(),wrongOwner);
});

test('strict self-profile current policy and concurrent role revocation cannot authorize a stale actor snapshot',async()=>{
  for(const update of ["is_restricted=TRUE","is_suspended=TRUE,suspended_until=NULL","pseudonymized_at=NOW()","deletion_finalized_at=NOW()"]){
    await real.query("UPDATE users SET is_restricted=FALSE,is_suspended=FALSE,suspended_until=NULL,pseudonymized_at=NULL,deletion_finalized_at=NULL WHERE id=$1",[ids.admin]);
    await real.query('UPDATE users SET '+update+' WHERE id=$1',[ids.admin]);
    // The stricter actor boundary now refuses before the profile handler;
    // retain proof of denial, no stale identity, and no write.
    assert.equal((await strictProfileRequest('get')).status,401);lastIdentity(false);
    assert.equal((await strictProfileRequest('put',ids.admin,{first_name:'Not authorized'})).status,401);lastIdentity(false);
    assert.equal((await rowFor()).first_name,'admin');
  }
  await real.query("UPDATE users SET is_restricted=FALSE,is_suspended=TRUE,suspended_until=NOW()-INTERVAL '1 hour',pseudonymized_at=NULL,deletion_finalized_at=NULL WHERE id=$1",[ids.admin]);
  assert.equal((await strictProfileRequest('get')).status,200);
  await real.query("UPDATE users SET is_suspended=FALSE,suspended_until=NULL WHERE id=$1",[ids.admin]);
  const beforeRace=await rowFor();
  const client=await real.connect();
  let resolveLock, timer;
  const locked=new Promise((resolve,reject)=>{resolveLock=resolve;timer=setTimeout(()=>reject(Error('profile lock not reached')),5000);});
  try{
    await client.query('BEGIN');
    await client.query("UPDATE users SET role='customer',totp_enabled=FALSE WHERE id=$1",[ids.admin]);
    lockStarted=resolveLock;
    const pending=Promise.resolve(strictProfileRequest('put',ids.admin,{first_name:'Stale request',phone:'+15550103333'}));
    await locked;clearTimeout(timer);
    // The actual actor middleware selected the old committed admin; the
    // subsequent locked read must re-evaluate after this concurrent commit.
    assert.equal(identitySnapshots.at(-1).accepted,true);
    await client.query('COMMIT');
    const denied=await pending;assert.equal(denied.status,403);assert.equal(denied.body.code,'admin_profile_access_denied');
    const after=await rowFor();assert.equal(after.role,'customer');assert.equal(after.first_name,'admin');
    assert.equal(after.phone,'+15550999999');assert.equal(after.contact_credential_generation,beforeRace.contact_credential_generation);
  }finally{clearTimeout(timer);lockStarted=null;await client.query('ROLLBACK').catch(()=>{});client.release();}
});

test('literal OFF legacy self-profile PUT shape and historical verification behavior remain unchanged',async()=>{
  const before=await rowFor();
  const result=await request(legacyActorApp).put(profilePath).set('Authorization','Bearer '+token(ids.admin))
    .send({phone:'+15550103333',first_name:'Legacy'});
  assert.equal(result.status,200);assert.equal(result.body.email,'legacy-admin@fixture.test');assert.equal(result.body.phone,'+15550103333');
  const after=await rowFor();assert.equal(after.phone_verified,true);assert.deepEqual(after.phone_verified_at,before.phone_verified_at);
  assertCredentialBudget(before,after);assert.equal(after.contact_credential_generation,'1');
  assert(!queries.some(([q])=>q.includes('FOR UPDATE')));
});

test('literal OFF null blank and whitespace profile phone never clear or open a contact transaction',async()=>{
  const before=await rowFor();
  for(const phone of [null,'','   ',false,0]){
    queries.length=0;
    const result=await request(legacyActorApp).put(profilePath).set('Authorization','Bearer '+token(ids.admin)).send({phone});
    assert.equal(result.status,200);
    assert.equal(result.body.phone,before.phone);
    assert(!queries.some(([q])=>/^(BEGIN|COMMIT|ROLLBACK)\b/.test(q.trim())));
    const updated=await rowFor();
    assert.equal(updated.phone,before.phone);
    assert.equal(updated.phone_encrypted,before.phone_encrypted);
    assert.equal(updated.phone_blind_index,before.phone_blind_index);
    assert.equal(updated.contact_credential_generation,before.contact_credential_generation);
  }
});

test('scoped stalled Didit queue needs current strict actor and global grant and discloses canonical email only',async()=>{
 const started=await real.query("UPDATE users SET didit_status='pending',didit_session_id='session-'||id::text,updated_at=NOW()-INTERVAL '80 hours' WHERE id IN ($1,$2,$3) RETURNING id",[ids.admin,ids.customer,ids.deleted]);
 assert.equal(started.rowCount,3);
 const get=(app,id=ids.admin)=>request(app).get('/api/admin/didit-stalled').set('Authorization','Bearer '+token(id));
 assert.equal((await get(strictDiditApp)).status,403);
 const grant=crypto.randomUUID();
 await real.query(`INSERT INTO admin_permission_grants VALUES ($1,$2,'["verify_users"]'::jsonb,NOW()+INTERVAL '1 day',NULL,$3)`,[grant,ids.admin,crypto.randomUUID()]);
 assert.equal((await get(strictDiditApp)).status,403);
 await real.query("UPDATE admin_permission_grants SET region_id=NULL WHERE id=$1",[grant]);
 assert.equal((await get(diditOnlyApp)).status,403);
 const success=await get(strictDiditApp);assert.equal(success.status,200);assert.equal(success.headers['cache-control'],'private, no-store');
 assert.equal(success.body.total,2);assert.deepEqual(success.body.verifications.map(r=>r.user_id),[ids.admin,ids.customer].sort());
 const data=success.body.verifications;assert.deepEqual(data.map(r=>r.email).sort(),['admin@fixture.test','customer@fixture.test']);
 assert(data.every(r=>r.match_summary===null&&!Object.hasOwn(r,'didit_session_id')&&!Object.hasOwn(r,'email_encrypted')));
 const legacyResult=await get(legacyActorApp);assert.equal(legacyResult.status,200);assert(legacyResult.body.verifications.every(r=>r.email.startsWith('legacy-')));
 revokeDiditGrantAfterList=grant;const revokedDuringRead=await get(strictDiditApp);assert.equal(revokedDuringRead.status,403);assert(!Object.hasOwn(revokedDuringRead.body,"verifications"));
 assert.equal((await get(strictDiditApp)).status,403);
 await real.query("INSERT INTO delegation_grants VALUES ($1,$2,$3,ARRAY['verify_users'],'active',NOW()+INTERVAL '1 day')",[crypto.randomUUID(),ids.super,ids.admin]);
 assert.equal((await get(strictDiditApp)).status,200);
 await real.query("UPDATE users SET role='customer' WHERE id=$1",[ids.super]);assert.equal((await get(strictDiditApp)).status,403);
});
test('strict Didit queue refuses corrupt target email instead of fallback and preserves legacy projection',async()=>{
 await real.query("UPDATE users SET didit_status='pending',didit_session_id='current-session',updated_at=NOW()-INTERVAL '80 hours',email_blind_index='corrupt' WHERE id=$1",[ids.customer]);
 const get=app=>request(app).get('/api/admin/didit-stalled').set('Authorization','Bearer '+token(ids.super));
 const denied=await get(strictDiditApp);assert.equal(denied.status,503);assert.equal(denied.body.code,'user_contact_read_unavailable');
 const prior=await get(legacyActorApp);assert.equal(prior.status,200);assert.equal(prior.body.verifications[0].email,'legacy-customer@fixture.test');
});

test('actual selected source readers together: canonical actor/profile and Didit queue, explicit rollback reader keeps old shape',async()=>{
  const path='/api/admin/settings/me',header='Bearer '+token(ids.super);
  const current=await request(activatedApp).get(path).set('Authorization',header);
  assert.equal(current.status,200);assert.equal(current.body.email,'super@fixture.test');assert.equal(lastIdentity(true).user.email,'super@fixture.test');
  assert(!JSON.stringify(current.body).includes('email_encrypted'));
  const rollback=await request(legacyActorApp).get(path).set('Authorization',header);
  assert.equal(rollback.status,200);assert.equal(rollback.body.email,'legacy-super@fixture.test');
  await real.query("UPDATE users SET didit_status='pending',didit_session_id='session-'||id::text,updated_at=NOW()-INTERVAL '80 hours' WHERE id=$1",[ids.customer]);
  const queue=await request(activatedApp).get('/api/admin/didit-stalled').set('Authorization',header);
  assert.equal(queue.status,200);assert.equal(queue.headers['cache-control'],'private, no-store');assert.equal(queue.body.verifications[0].email,'customer@fixture.test');
  const old=await request(legacyActorApp).get('/api/admin/didit-stalled').set('Authorization',header);
  assert.equal(old.status,200);assert.equal(old.body.verifications[0].email,'legacy-customer@fixture.test');
});

test('strict current actor eligibility refuses retained restriction after promotion, live suspension and erasure for either admin role; rollback stays legacy',async()=>{
  for(const [role,endpoint] of [['admin',profilePath],['super_admin',statsPath]]){
    const id=ids.customer;
    await real.query("UPDATE users SET role='customer',is_active=TRUE,totp_enabled=TRUE,is_restricted=TRUE,is_suspended=FALSE,suspended_until=NULL,pseudonymized_at=NULL,deletion_finalized_at=NULL WHERE id=$1",[id]);
    // Match the actual promotion's role-only update; retained restriction
    // must not turn into privileged actor eligibility after the role change.
    await real.query("UPDATE users SET role=$2 WHERE id=$1 AND role='customer'",[id,role]);
    const credential='Bearer '+token(id);
    const get=app=>request(app).get(endpoint).set('Authorization',credential);
    const expected=role==='admin'?401:403;
    const restricted=await get(strictActorApp);assert.equal(restricted.status,expected);lastIdentity(false);
    assert.equal((await get(legacyActorApp)).status,200);
    await real.query("UPDATE users SET is_restricted=FALSE WHERE id=$1",[id]);assert.equal((await get(strictActorApp)).status,200);lastIdentity(true);
    for(const clause of ["is_suspended=TRUE,suspended_until=NULL","is_suspended=TRUE,suspended_until=NOW()+INTERVAL '1 hour'","pseudonymized_at=NOW()","deletion_finalized_at=NOW()"]){
      await real.query("UPDATE users SET is_suspended=FALSE,suspended_until=NULL,pseudonymized_at=NULL,deletion_finalized_at=NULL WHERE id=$1",[id]);
      await real.query("UPDATE users SET "+clause+" WHERE id=$1",[id]);
      assert.equal((await get(strictActorApp)).status,expected);lastIdentity(false);
      assert.equal((await get(legacyActorApp)).status,200);
    }
    await real.query("UPDATE users SET is_suspended=TRUE,suspended_until=NOW()-INTERVAL '1 hour',pseudonymized_at=NULL,deletion_finalized_at=NULL WHERE id=$1",[id]);
    assert.equal((await get(strictActorApp)).status,200);lastIdentity(true);
  }
});
