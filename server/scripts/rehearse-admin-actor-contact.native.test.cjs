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
 return {get(url,guard,handler){routes.set(url,[guard,handler]);},
  async invoke(url,headers,query){const [guard,handler]=routes.get(url);const req={headers,query};const result={status:200,body:null};const res={status(n){result.status=n;return this;},json(v){result.body=JSON.parse(JSON.stringify(v));return this;}};let permitted=false;await guard(req,res,()=>{permitted=true;});if(permitted)await handler(req,res);return result;}};
}
function request(app){
 if(!directFixture)return mountedRequest(app);
 return {get(url){const headers={},query={};let promise;
  const call={set(k,v){headers[k.toLowerCase()]=v;return this;},query(q){Object.assign(query,q);return this;},then(resolve,reject){promise ||= app.invoke(url,headers,query);return promise.then(resolve,reject);}};return call;}};
}
const {userContactColumns}=require('../security/contactFields'),{generateExplicitKeyring}=require('../utils/encryptionKeyring');
const {createUserContactReader,userContactRead,adminAuthContactRead}=require('../security/userContactRead');
const accessSource=fs.readFileSync(path.join(__dirname,'../utils/accessToken.js'),'utf8');
const isAccessTokenPayload=directFixture
 ? vm.runInNewContext(accessSource.slice(accessSource.indexOf('const ACCESS_TOKEN_TYPE'),accessSource.indexOf('class AccessTokenTypeError'))+'\nisAccessTokenPayload;')
 : require('../utils/accessToken').isAccessTokenPayload;
assert.equal(userContactRead.encrypted,false);assert.equal(adminAuthContactRead.encrypted,false);
const env={ENCRYPTION_KEY:'11'.repeat(32),OXSTEED_KEK:'22'.repeat(32),OXSTEED_BLIND_INDEX_KEY:'33'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,oldEncryptionKeyHex:env.ENCRYPTION_KEY,version:'auditfixture'}));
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
let root,data,socket,port,bin,real,started=false,legacyActorApp,strictActorApp,revoked=false,revocationOutage=false,practice=false,forcedRows=null,identitySnapshots=[];
function run(tool,args){return cp.execFileSync(path.join(bin,tool),args,{env:{PATH:bin+':/usr/bin:/bin',HOME:root,LC_ALL:'C'},stdio:'pipe',timeout:30000});}
function load(relative,dependencies){const exports={};const source=fs.readFileSync(path.join(__dirname,relative),'utf8');vm.runInNewContext(source,{exports,require(name){assert(Object.hasOwn(dependencies,name),'unexpected module dependency: '+name);return dependencies[name];},Buffer,Date,Promise},{filename:relative});return exports;}
const db={async query(q,args){queries.push([q,args]);const result=await real.query(q,args);if(forcedRows&&q.includes('COALESCE(totp_enabled, FALSE) AS totp_enabled'))return {rows:forcedRows};return result;}};
function app(actorReader=legacy){
 const auth=load('../middleware/adminAuth.js',{'../security/userContactRead':{adminAuthContactRead:actorReader},'../services/authService':{verifyToken},crypto,'../db':db,'../utils/logger':logger,'../services/tokenRevocationService':{isRevoked:async()=>{if(revocationOutage)throw Object.assign(Error('fixture outage'),{code:'token_revocation_unavailable'});return revoked;}},'../utils/accessToken':{isAccessTokenPayload},'../practice/runtime':{isPracticeMode:()=>require('../practice/runtime').isPracticeMode({OXSTEED_APP_MODE:practice?'practice':'standard'})}});
 const ctrl=load('../controllers/adminSearchController.js',{'../security/primaryMessageContentEncryption':{},'../security/userContactRead':{userContactRead:legacy},'../db':db,'../utils/encryption':{},'../utils/logger':logger,'../middleware/adminAuth':auth});
 const routes=fs.readFileSync(path.join(__dirname,'../routes/admin.js'),'utf8');
 const a=directFixture?appDirect():express();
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
 const profile=vm.runInNewContext(profileSource.slice(profileSource.indexOf('async function getMyProfile('),profileSource.indexOf('async function updateMyProfile('))+'\ngetMyProfile;',{db,contactRead:legacy,AppError:class extends Error{constructor(message,status,code){super(message);this.status=status;this.code=code;}}});
 a.get('/api/admin/settings/me',guard(auth.requireAdmin),(req,res)=>profile(req,res,err=>res.status(err.status||500).json({code:err.code})));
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
 await real.query('CREATE TABLE users(id uuid PRIMARY KEY,email text,phone text,email_blind_index text,phone_blind_index text,deleted_at timestamptz,is_active bool NOT NULL DEFAULT true,role text,first_name text,last_name text,totp_enabled bool DEFAULT true,profile_photo_url text,preferred_language text,created_at timestamptz DEFAULT NOW())');
 await real.query(fs.readFileSync(path.join(__dirname,'../migrations/20261223093000_encryption_users_contact_leg1.sql'),'utf8'));
 const ddl=fs.readFileSync(path.join(__dirname,'../migrations/049_admin_search_and_permissions.sql'),'utf8');await real.query(ddl.slice(ddl.indexOf('CREATE TABLE IF NOT EXISTS admin_search_log'),ddl.indexOf('-- ── 2.')));
 legacyActorApp=app(legacy);strictActorApp=app(strict);
});
after(async()=>{if(real)await real.end();if(started)run('pg_ctl',['-D',data,'-m','immediate','-w','stop']);if(root)fs.rmSync(root,{recursive:true,force:true});});
beforeEach(async()=>{
 revoked=false;revocationOutage=false;practice=false;forcedRows=null;identitySnapshots=[];queries.length=0;
 await real.query('TRUNCATE admin_search_log, users');
 for(const [label,id] of Object.entries(ids)){
  const c=userContactColumns(id,{email:label+'@fixture.test',phone:null},env);
  await real.query('INSERT INTO users(id,email,email_encrypted,email_blind_index,role,first_name,last_name,deleted_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[id,'legacy-'+label+'@fixture.test',c.email_encrypted,c.email_blind_index,label==='super'?'super_admin':label==='customer'?'customer':'admin',label,'Fixture',label==='deleted'?new Date():null]);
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
