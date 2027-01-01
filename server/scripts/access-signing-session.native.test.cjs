'use strict';
// Disposable PG16 socket-only fixture. Actual refresh/logout handler source,
// auth/CSRF/revocation/session issuance modules; only provider-independent
// boundary stubs and shared synthetic Redis command store. No live config.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),cp=require('node:child_process');
const {createRequire}=require('node:module'),{Pool}=require('pg'),jwt=require('jsonwebtoken');
const ROOT=path.resolve(__dirname,'..'),LEGACY=crypto.randomBytes(48).toString('base64'),NEXT=crypto.randomBytes(32),KID='fixture-reader-first';
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const deny=()=>{throw Error('Unexpected fixture dependency or external operation');},logger={warn(){},info(){},debug(){},error(){}};
const fields={encrypted:false,project:(names,alias)=>names.map(n=>(alias?alias+'.':'')+n).join(', '),hydrate:row=>row};
function createSharedStore(){
 const map=new Map(),ttl=new Map();let fail=false;
 return {ttl,fail:v=>fail=v,async get(key){if(fail)throw Error('synthetic store unavailable');return map.get(key)||null;},async set(key,value,mode,secs){if(fail)throw Error('synthetic store unavailable');assert.equal(mode,'EX');assert(Number.isSafeInteger(secs)&&secs>0);map.set(key,String(value));ttl.set(key,secs);return 'OK';},async del(...keys){for(const k of keys)map.delete(k);},async scan(cursor,_match,pattern){return ['0',[...map.keys()].filter(k=>k.startsWith(pattern.replace(/\*$/,'')))];}};
}
const allowed=new Set(['utils/accessToken.js','utils/accessSigningRotationPrep.cjs','utils/accessTokenLifetime.js','utils/authCookies.js','utils/sessionIssuance.js','utils/adminSessionPolicy.js','middleware/csrf.js','services/tokenRevocationService.js','utils/processState.js','utils/transaction.js','utils/schemaProbe.js','constants/activeJobStatuses.js','middleware/auth.js','utils/appError.js']);
function runtime(pool,store,phase,contactEncrypted=false){
 const active=phase!=='hard-off',sign=phase==='active'||phase==='legacy-retired',retire=phase==='legacy-retired';
 const env={NODE_ENV:'production',JWT_SECRET:LEGACY,JWT_EXPIRES_IN:'15m',REFRESH_EXPIRES_IN:'7d',OXSTEED_APP_MODE:'standard',OXSTEED_ACCESS_SIGNING_KEYRING_VERIFY_ENABLED:active?'true':'false',OXSTEED_ACCESS_SIGNING_KEYRING_SIGN_ENABLED:sign?'true':'false',OXSTEED_ACCESS_SIGNING_KEYRING_JSON:JSON.stringify({version:1,phase:active?phase:'compatibility',nextKeyId:KID,nextKeyBase64:NEXT.toString('base64')})};
 const cache=new Map(),stubs={'../db':pool,'./logger':logger,'../utils/logger':logger,'../utils/redis':store,
 '../utils/diditGate':{},'../utils/trial':{},'../utils/suspension':{},'../practice/runtime':{isPracticeMode:()=>false},'../practice/worldContext':{currentPracticeContext:()=>null,normalizeWorldId:x=>x||null},'../practice/worldScope':{PRACTICE_PERSONAS:[]},'../security/userContactRead':{sharedAuthContactRead:{...fields,encrypted:contactEncrypted}},'../services/businessMembershipExpiry':{expireForUser:async()=>{}}};
 function load(rel){
  assert(allowed.has(rel));if(cache.has(rel))return cache.get(rel).exports;const full=path.join(ROOT,rel),m={exports:{}},req=createRequire(full);cache.set(rel,m);
  let source=fs.readFileSync(full,'utf8');
  if(rel==='utils/accessSigningRotationPrep.cjs')for(const [gate,v] of [['SOURCE_ACCESS_SIGNING_ROTATION_ENABLED',active],['SOURCE_ACCESS_SIGNING_ISSUANCE_ENABLED',sign],['SOURCE_ACCESS_SIGNING_LEGACY_RETIREMENT_ENABLED',retire]]){
   const old='const '+gate+' = false;';assert.equal(source.split(old).length,2);source=source.replace(old,'const '+gate+' = '+v+';');
  }
  function localRequire(name){
   if(Object.hasOwn(stubs,name))return stubs[name];
   if(['crypto','node:crypto','jsonwebtoken'].includes(name))return req(name);
   if(name.startsWith('.')){const resolved=path.relative(ROOT,req.resolve(name));if(allowed.has(resolved))return load(resolved);}
   return deny();
  }
  new Function('require','module','exports','process',source)(localRequire,m,m.exports,{env,exit:deny});return m.exports;
 }
 const access=load('utils/accessToken.js'),auth=load('middleware/auth.js'),csrf=load('middleware/csrf.js'),revocation=load('services/tokenRevocationService.js'),cookies=load('utils/authCookies.js'),issuance=load('utils/sessionIssuance.js'),admin=load('utils/adminSessionPolicy.js');
 access.assertAccessSigningRuntime(env);
 const source=fs.readFileSync(path.join(ROOT,'controllers/authController.js'),'utf8');
 const exactSlice=(a,b)=>{const start=source.indexOf(a),end=source.indexOf(b,start);assert(start>=0&&end>start&&source.indexOf(a,start+1)===-1);return source.slice(start,end);};
 // Execute the exact authored functions and SQL, not simulated rotation
 // statements. Provider/context/presentation/contact projection are scoped
 // fixture seams, not claims that those separate encryption paths ran.
 const s=[exactSlice('async function assertAdminSessionAllowed(','\nconst {\n  REFRESH_COOKIE_NAME'),
 exactSlice('function parseCookies(','\n// Refresh token source:'),exactSlice('function getRefreshTokenFromRequest(','\n// Modes a user may self-select'),
 exactSlice('function sessionAbsoluteMaxDays(','\n// ===== CUSTOMER REGISTRATION FLOW')].join('\n');
 const deps={pool,crypto,process:{env},logger,AppError:load('utils/appError.js'),sessionContactRead:fields,generateTokens:auth.generateTokens,recordSessionContext:async(_db,h)=>assert.match(h,/^[a-f0-9]{64}$/),setIssuedSessionCookies:issuance.setIssuedSessionCookies,issueSessionCsrf:csrf.issueSessionCsrf,bodyTokens:cookies.bodyTokens,formatAuthUser:u=>({id:u.id,role:u.role}),liftExpiredSuspension:deny,isAdminRole:admin.isAdminRole,adminIdleTimeoutMinutes:admin.adminIdleTimeoutMinutes,adminRefreshWindowMs:admin.adminRefreshWindowMs,checkAdminSessionAllowlist:admin.checkAdminSessionAllowlist,REFRESH_COOKIE_NAME:cookies.REFRESH_COOKIE_NAME,withTransaction:load('utils/transaction.js').withTransaction,tokenRevocationService:revocation,JWT_SECRET:LEGACY,tryVerifyAccessToken:access.tryVerifyAccessToken,userIdEq:load('utils/schemaProbe.js').userIdEq,invalidateSessionCsrfToken:csrf.invalidateSessionToken,invalidateCsrfToken:csrf.invalidateToken,supportChatThreads:{clearSupportThread:async()=>{}},clearRefreshTokenCookie:cookies.clearRefreshTokenCookie,isCookieSecure:cookies.isCookieSecure};
 const handlers=new Function(...Object.keys(deps),s+'\nreturn {refreshToken,logout};')(...Object.values(deps));
 return {access,auth,csrf,revocation,issuance,handlers};
}
function response(){return {statusCode:200,body:null,headers:{},cookies:{},status(n){this.statusCode=n;return this;},json(v){this.body=v;return this;},set(k,v){this.headers[k]=v;},setHeader(k,v){this.headers[k]=v;},getHeader(k){return this.headers[k];},cookie(k,v,opts){this.cookies[k]={v,opts};},clearCookie(k){delete this.cookies[k];}};}
function request({access,refresh,csrf,native=false}={}){
 const cookies=[access&&'oxsteed_access='+encodeURIComponent(access),refresh&&!native&&'oxsteed_rt='+encodeURIComponent(refresh)].filter(Boolean).join('; ');
 const headers={...(cookies?{cookie:cookies}:{}),...(csrf?{'x-csrf-token':csrf}:{})};
 return {method:'POST',path:'/api/fixture',headers,body:refresh&&native?{refreshToken:refresh}:{},get:n=>n.toLowerCase()==='x-oxsteed-client'?(native?'native':'web'):headers[n.toLowerCase()]};
}
async function invoke(handler,req){const res=response();let error;await handler(req,res,e=>{error=e;});return {res,error};}
async function schema(pool){
 await pool.query(`CREATE TABLE users(id uuid PRIMARY KEY,first_name text,last_name text,email text,phone text,role text,
 email_verified boolean,is_verified boolean,onboarding_status text,onboarding_completed boolean,contact_completed boolean,profile_completed boolean,tier_selected boolean,w9_completed boolean,terms_accepted boolean,tier text,membership_tier text,subscription_status text,id_verified boolean,background_check_passed boolean,city text,state text,zip_code text,preferred_language text,trial_started_at timestamptz,trial_ends_at timestamptz,didit_status text,didit_verified_at timestamptz,default_mode text,is_active boolean DEFAULT TRUE,is_suspended boolean DEFAULT FALSE,suspended_until timestamptz,didit_enforcement_required boolean DEFAULT FALSE,deleted_at timestamptz,logistics_role text,is_restricted boolean DEFAULT FALSE,totp_enabled boolean DEFAULT FALSE);
 CREATE TABLE sessions(id serial PRIMARY KEY,user_id uuid NOT NULL REFERENCES users(id),refresh_token text NOT NULL,access_token_hash text,expires_at timestamptz,absolute_expires_at timestamptz,created_at timestamptz DEFAULT NOW(),last_activity_at timestamptz,refresh_replay_noted_at timestamptz,csrf_sid uuid,remember_me boolean DEFAULT FALSE,is_valid boolean DEFAULT TRUE,is_revoked boolean DEFAULT FALSE,parent_session_id int,regenerated_from_session_id int);
 CREATE TABLE admin_session_allowlist(user_id uuid,entry_type text,value text); CREATE TABLE user_impersonation_log(token_jti uuid,ended_at timestamptz,admin_id uuid,target_user_id uuid,started_at timestamptz,exchange_code_used_at timestamptz,exchange_code_expires_at timestamptz);`);
}
test('native PG16 refresh/session hash, cookie/SID/CSRF, reader overlap, replay and logout continuity',{skip:!process.env.ACCESS_SIGNING_SESSION_NATIVE_PG_BIN,timeout:60000},async t=>{
 const bin=process.env.ACCESS_SIGNING_SESSION_NATIVE_PG_BIN;assert(path.isAbsolute(bin));
 const root=fs.realpathSync(fs.mkdtempSync('/tmp/ox-as-')),data=path.join(root,'data'),sock=path.join(root,'sock');fs.mkdirSync(sock,{mode:0o700});
 const cmd=(n,args)=>cp.execFileSync(path.join(bin,n),args,{env:{PATH:process.env.PATH,HOME:root,LC_ALL:'C'},encoding:'utf8',stdio:['pipe','pipe','pipe'],timeout:30000});
 assert.match(cmd('postgres',['--version']),/PostgreSQL\) 16\./);
 let pool,started=false;
 try{
  cmd('initdb',['-D',data,'--no-locale','-A','trust','-U','fixture']);cmd('pg_ctl',['-D',data,'-l',path.join(root,'pg.log'),'-o',"-h '' -k '"+sock+"' -p 55481 -c shared_buffers=16MB -c max_connections=12",'-w','start']);started=true;
  pool=new Pool({host:sock,port:55481,user:'fixture',database:'postgres',max:8,connectionTimeoutMillis:3000,statement_timeout:10000,lock_timeout:4000});await schema(pool);
  const user={id:crypto.randomUUID(),role:'customer',email:'synthetic@example.invalid'},store=createSharedStore();
  await pool.query('INSERT INTO users(id,email,role,first_name,last_name,preferred_language) VALUES($1,$2,$3,$4,$5,$6)',[user.id,user.email,user.role,'Synthetic','Fixture','en']);
  const off=runtime(pool,store,'hard-off'),reader=runtime(pool,store,'compatibility'),writer=runtime(pool,store,'active'),retired=runtime(pool,store,'legacy-retired');
  const legacy=off.auth.generateTokens(user),other=off.auth.generateTokens(user),deadline=new Date(Date.now()+86400000);
  await off.issuance.insertSession(pool,{user,tokens:legacy,rememberMe:true,absoluteExpiresAt:deadline});await off.issuance.insertSession(pool,{user,tokens:other});
  const oldCsrf=await off.csrf.getOrGenerateToken(user.id,legacy.sid),otherCsrf=await off.csrf.getOrGenerateToken(user.id,other.sid);assert.notEqual(oldCsrf,otherCsrf);
  const compatReq=request({access:legacy.accessToken,csrf:oldCsrf});let next=0;await reader.auth.parseAuthIdentity(compatReq,response(),()=>next++);assert.equal(compatReq.user.id,user.id);assert.equal(compatReq.csrfSid,legacy.sid);await reader.csrf.validateCsrfToken(compatReq,response(),()=>next++);assert.equal(next,2);
  const {res:rot,error}=await invoke(writer.handlers.refreshToken,request({refresh:legacy.refreshToken}));
  assert.equal(error,undefined);assert(rot.body.success);assert(!Object.hasOwn(rot.body,'accessToken')&&!Object.hasOwn(rot.body,'refreshToken'));
  const newAccess=rot.cookies.oxsteed_access.v,newRefresh=rot.cookies.oxsteed_rt.v;
  assert.equal(jwt.decode(newAccess,{complete:true}).header.kid,KID);assert.equal(jwt.decode(newRefresh,{complete:true}).header.kid,undefined);assert.equal(jwt.verify(newRefresh,LEGACY,{algorithms:['HS256']}).type,'refresh');
  assert.equal(reader.access.verifyAccessToken(newAccess,LEGACY).sid,legacy.sid);assert.equal(writer.access.verifyAccessToken(legacy.accessToken,LEGACY).sid,legacy.sid);
  assert.throws(()=>off.access.verifyAccessToken(newAccess,LEGACY));assert.throws(()=>retired.access.verifyAccessToken(legacy.accessToken,LEGACY));assert.equal(retired.access.verifyAccessToken(newAccess,LEGACY).sid,legacy.sid);
  assert.equal(rot.headers['X-CSRF-Token'],oldCsrf);assert.equal(rot.cookies.oxsteed_access.opts.maxAge,900000);assert(rot.cookies.oxsteed_access.opts.httpOnly&&rot.cookies.oxsteed_access.opts.secure);assert(rot.cookies.oxsteed_rt.opts.maxAge<=86400000);
  const rr=await pool.query('SELECT id,refresh_token,access_token_hash,csrf_sid,is_valid,is_revoked,parent_session_id,absolute_expires_at FROM sessions WHERE csrf_sid=$1 ORDER BY id',[legacy.sid]);
  assert.equal(rr.rows.length,2);assert.equal(rr.rows[0].refresh_token,hash(legacy.refreshToken));assert(!rr.rows[0].is_valid&&rr.rows[0].is_revoked);assert.equal(rr.rows[1].refresh_token,hash(newRefresh));assert.equal(rr.rows[1].access_token_hash,hash(newAccess));assert(rr.rows[1].is_valid&&!rr.rows[1].is_revoked);assert.equal(rr.rows[1].parent_session_id,rr.rows[0].id);assert.equal(rr.rows[1].absolute_expires_at.toISOString(),deadline.toISOString());
  const newReq=request({access:newAccess,csrf:oldCsrf});await reader.auth.parseAuthIdentity(newReq,response(),()=>next++);assert.equal(newReq.user.id,user.id);await reader.csrf.validateCsrfToken(newReq,response(),()=>next++);assert.equal(next,4);
  const wrong=request({access:newAccess,csrf:otherCsrf});await reader.auth.parseAuthIdentity(wrong,response(),()=>{});const denied=response();await reader.csrf.validateCsrfToken(wrong,denied,deny);assert.equal(denied.statusCode,403);
  // Simultaneous consumption of the same current refresh: only one native
  // UPDATE/INSERT succeeds. The loser may be recorded as first replay; no
  // second successor or unrelated-session invalidation is permitted.
  const race=await Promise.all([invoke(writer.handlers.refreshToken,request({refresh:newRefresh,native:true})),invoke(writer.handlers.refreshToken,request({refresh:newRefresh,native:true}))]);assert.equal(race.filter(x=>x.res.body?.success).length,1);assert.equal(race.filter(x=>x.error?.code==='token_reuse').length,1);
  const winner=race.find(x=>x.res.body?.success).res.body;assert.equal(jwt.decode(winner.accessToken,{complete:true}).header.kid,KID);
  const descendants=await pool.query('SELECT COUNT(*)::int n FROM sessions WHERE csrf_sid=$1',[legacy.sid]);assert.equal(descendants.rows[0].n,3);
  // Confirmed replay of consumed token revokes family only, never sibling.
  for(let i=0;i<2;i++){const replay=await invoke(writer.handlers.refreshToken,request({refresh:newRefresh}));assert.equal(replay.error?.code,'token_reuse');}
  const activeRows=await pool.query('SELECT csrf_sid,is_valid FROM sessions WHERE user_id=$1 AND is_valid',[user.id]);assert.deepEqual(activeRows.rows,[{csrf_sid:other.sid,is_valid:true}]);
  // Real admin refresh idle and allowlist checks remain ahead of consumption.
  const adminUser={id:crypto.randomUUID(),role:'super_admin',email:'synthetic-admin@example.invalid'};
  await pool.query('INSERT INTO users(id,email,role,totp_enabled) VALUES($1,$2,$3,TRUE)',[adminUser.id,adminUser.email,adminUser.role]);
  const adminTokens=off.auth.generateTokens(adminUser);
  const adminIssued=await off.issuance.insertSession(pool,{user:adminUser,tokens:adminTokens,rememberMe:true});assert.equal(adminIssued.rememberMe,false);assert(adminIssued.windowMs<=12*3600000);
  await pool.query("UPDATE sessions SET last_activity_at=NOW()-interval '31 minutes' WHERE refresh_token=$1",[hash(adminTokens.refreshToken)]);
  const idle=await invoke(writer.handlers.refreshToken,request({refresh:adminTokens.refreshToken}));assert.equal(idle.error?.code,'idle_timeout');
  assert.equal((await pool.query('SELECT is_valid FROM sessions WHERE refresh_token=$1',[hash(adminTokens.refreshToken)])).rows[0].is_valid,true);
  await pool.query('UPDATE sessions SET last_activity_at=NOW() WHERE refresh_token=$1',[hash(adminTokens.refreshToken)]);
  await pool.query("INSERT INTO admin_session_allowlist(user_id,entry_type,value) VALUES($1,'ip','192.0.2.10')",[adminUser.id]);
  const notAllowed=await invoke(writer.handlers.refreshToken,{...request({refresh:adminTokens.refreshToken}),ip:'192.0.2.11'});assert.equal(notAllowed.error?.code,'session_allowlist_mismatch');
  assert.equal((await pool.query('SELECT is_valid FROM sessions WHERE refresh_token=$1',[hash(adminTokens.refreshToken)])).rows[0].is_valid,true);
  const adminRefresh=await invoke(writer.handlers.refreshToken,{...request({refresh:adminTokens.refreshToken}),ip:'192.0.2.10'});assert(adminRefresh.res.body.success);assert.equal(jwt.decode(adminRefresh.res.cookies.oxsteed_access.v,{complete:true}).header.kid,KID);
  assert(adminRefresh.res.cookies.oxsteed_rt.opts.maxAge<=12*3600000);

  // The strict shared-auth ceremony checks exact current actor and target
  // records, exchange timestamp and ended_at. The contact decrypt itself
  // is a fixture seam; the DB binding and versioned signature are real.
  const strictReader=runtime(pool,store,'compatibility',true),impJti=crypto.randomUUID();
  await pool.query("INSERT INTO user_impersonation_log(token_jti,admin_id,target_user_id,started_at,exchange_code_used_at,exchange_code_expires_at) VALUES($1,$2,$3,NOW()-interval '1 minute',NOW()-interval '30 seconds',NOW()+interval '1 minute')",[impJti,adminUser.id,user.id]);
  const impPayload={id:user.id,role:'customer',typ:'access',impersonation:true,impersonated_by:adminUser.id,jti:impJti};
  const imp=writer.access.signAccessToken(impPayload,LEGACY,{algorithm:'HS256',expiresIn:'30m'});
  assert.equal(strictReader.access.verifyAccessToken(imp,LEGACY).impersonation,true);
  assert.equal((await strictReader.auth.verifyImpersonationSession(imp,strictReader.access.verifyAccessToken(imp,LEGACY))).valid,true);
  const wrongActor=writer.access.signAccessToken({...impPayload,impersonated_by:crypto.randomUUID()},LEGACY,{algorithm:'HS256',expiresIn:'30m'});
  assert.equal((await strictReader.auth.verifyImpersonationSession(wrongActor,strictReader.access.verifyAccessToken(wrongActor,LEGACY))).valid,false);
  await pool.query('UPDATE user_impersonation_log SET ended_at=NOW() WHERE token_jti=$1',[impJti]);
  assert.equal((await strictReader.auth.verifyImpersonationSession(imp,strictReader.access.verifyAccessToken(imp,LEGACY))).valid,false);

  // Native logout transaction remains recoverable when revocation storage
  // fails, and successful retry revokes the actual user + both generations.
  store.fail(true);const fail=await invoke(writer.handlers.logout,request({refresh:other.refreshToken}));assert.equal(fail.res.statusCode,500);assert.equal((await pool.query('SELECT is_valid FROM sessions WHERE refresh_token=$1',[hash(other.refreshToken)])).rows[0].is_valid,true);
  store.fail(false);const logout=await invoke(writer.handlers.logout,request({refresh:other.refreshToken}));assert.equal(logout.res.body.message,'Logged out');assert.equal((await pool.query('SELECT count(*)::int n FROM sessions WHERE user_id=$1 AND is_valid',[user.id])).rows[0].n,0);assert.equal(await reader.csrf.validateToken(user.id,otherCsrf,other.sid),false);
  assert.equal(await reader.revocation.isRevoked(hash(legacy.accessToken),user.id,jwt.decode(legacy.accessToken).iat),true);assert.equal(await reader.revocation.isRevoked(hash(newAccess),user.id,jwt.decode(newAccess).iat),true);
  const revoked=request({access:newAccess,csrf:oldCsrf});await reader.auth.parseAuthIdentity(revoked,response(),()=>{});assert.equal(revoked.user,undefined);
  // Real revocation service uses the exact maximum lifetime for both
  // per-token blacklist and impersonation JTI receipt.
  await writer.revocation.revokeAccessTokenId(hash(newAccess));assert.equal(store.ttl.get('revoked:'+hash(newAccess)),900);await writer.revocation.revokeImpersonationSession('synthetic-jti');assert.equal(store.ttl.get('revoked:impersonation-jti:synthetic-jti'),1800);
 }finally{if(pool)await pool.end().catch(()=>{});if(!started){try{cmd('pg_ctl',['-D',data,'status']);started=true;}catch(_){}}if(started)cmd('pg_ctl',['-D',data,'-m','fast','-w','stop']);fs.rmSync(root,{recursive:true,force:true});NEXT.fill(0);}
});
