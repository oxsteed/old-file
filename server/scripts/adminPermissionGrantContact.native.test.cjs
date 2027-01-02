'use strict';
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),crypto=require('node:crypto');
const {Pool}=require('pg'),jwt=require('jsonwebtoken'),express=require('express'),request=require('supertest');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const {userContactColumns}=require('../security/contactFields');
const socket=process.env.GRANT_CONTACT_FIXTURE_SOCKET;
assert.equal(process.env.NODE_ENV,'test');assert.match(socket||'',/^\/tmp\/oxsteed-grant-contact\.[a-zA-Z0-9]+$/);
for(const key of ['ENCRYPTION_KEY','OXSTEED_KEK','OXSTEED_BLIND_INDEX_KEY','OXSTEED_DEK_KEYRING'])assert.equal(process.env[key],undefined);
Object.assign(process.env,{ENCRYPTION_KEY:'11'.repeat(32),OXSTEED_KEK:'22'.repeat(32),OXSTEED_BLIND_INDEX_KEY:'33'.repeat(32)});
process.env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:process.env.OXSTEED_KEK,oldEncryptionKeyHex:process.env.ENCRYPTION_KEY,version:'grantfixture'}));
const authActivation=require('../security/userContactReadActivation');
assert.equal(authActivation.adminPermissionGrantReads,false);assert.equal(authActivation.adminAuthReads,true);
const legacy=require('../security/userContactRead');
const activationFile=require.resolve('../security/userContactReadActivation'),readerFile=require.resolve('../security/userContactRead');
const previousActivation=require.cache[activationFile],previousReader=require.cache[readerFile];
require.cache[activationFile]={id:activationFile,filename:activationFile,loaded:true,exports:Object.freeze({...authActivation,adminPermissionGrantReads:true})};
delete require.cache[readerFile];const strict=require(readerFile);require.cache[activationFile]=previousActivation;require.cache[readerFile]=previousReader;
assert.equal(legacy.adminPermissionGrantContactRead.encrypted,false);assert.equal(strict.adminPermissionGrantContactRead.encrypted,true);assert.equal(strict.userContactRead.encrypted,false);
const admin=new Pool({host:socket,port:5432,user:'synthetic',database:'postgres',max:2});
const pool=new Pool({host:socket,port:5432,user:'grant_contact_reader',database:'postgres',max:3});
const ids=Object.fromEntries(['super','staff','other','erased','customer','region','regional','delegate','denied'].map(k=>[k,crypto.randomUUID()]));
const email=key=>key+'@grant-fixture.invalid',poison=key=>'legacy-'+email(key);
const contactTuple=(id,value)=>userContactColumns(id,{email:value,phone:null});
const secret=crypto.randomBytes(32),logs=[],queries=[];
let grants={}, revokeAfterRead=null, mutateAfterRead=null, practice=false;
const logger={error:(...args)=>logs.push(args),warn(){}};
function load(file,deps){
 const filename=path.join(__dirname,'..',file),module={exports:{}};
 vm.runInThisContext('(function(require,module,exports){'+fs.readFileSync(filename,'utf8')+'\n})',{filename})(
  id=>{assert.ok(Object.hasOwn(deps,id),'unexpected dependency '+id);return deps[id];},module,module.exports);
 return module.exports;
}
const db={query:(sql,args)=>{queries.push(sql);return pool.query(sql,args);},async connect(){
 const c=await pool.connect();return {release:()=>c.release(),async query(sql,args){
  queries.push(sql);const result=await c.query(sql,args);
  // Actual independent committed revocation after the snapshot's query:
  // never substitute or rewrite application SQL/rows.
  if(revokeAfterRead&&sql.includes('FROM admin_permission_grants g')&&sql.includes('grantor_name')){
   const id=revokeAfterRead;revokeAfterRead=null;
   await admin.query('UPDATE admin_permission_grants SET revoked_at=NOW() WHERE id=$1',[id]);
  }
  if(mutateAfterRead&&sql.includes('FROM admin_permission_grants g')&&sql.includes('grantor_name')){
   const mutation=mutateAfterRead;mutateAfterRead=null;await mutation();
  }
  return result;
 }};
}};
function http(reader=legacy){
 const auth=load('middleware/adminAuth.js',{'../security/userContactRead':reader,
  '../services/authService':{verifyToken:t=>jwt.verify(t,secret,{algorithms:['HS256']})},crypto,'../db':db,'../utils/logger':logger,
  '../services/tokenRevocationService':{isRevoked:async()=>false},'../utils/accessToken':require('../utils/accessToken'),
  '../practice/runtime':{isPracticeMode:()=>practice}});
 const ctrl=load('controllers/adminPermissionController.js',{'../security/userContactRead':reader,'../db':db,'../middleware/adminAuth':auth,'node:util':require('node:util'),
  '../services/auditService':{logAdminAction:()=>{throw Error('fixture must not write audit');}},'../utils/logger':logger});
 const source=fs.readFileSync(path.join(__dirname,'../routes/admin.js'),'utf8');
 assert.match(source,/router.get\('\/permission-grants',\s+requireAdmin, requirePermission\('manage_admin_accounts'\), permCtrl.listGrants\);/);
 const app=express();app.get('/api/admin/permission-grants',auth.requireAdmin,auth.requirePermission('manage_admin_accounts'),ctrl.listGrants);
 return request(app);
}
const token=(key,extra={})=>jwt.sign({id:ids[key],typ:'access',sid:'fixture',role:'super_admin',...extra},secret,{algorithm:'HS256',expiresIn:'5m'});
const get=(reader,key,params={},claims={})=>http(reader).get('/api/admin/permission-grants').set('Authorization','Bearer '+token(key,claims)).query(params);
before(async()=>{
 await admin.query(`CREATE TABLE users(id uuid PRIMARY KEY,role text,is_active boolean NOT NULL DEFAULT true,deleted_at timestamptz,pseudonymized_at timestamptz,deletion_finalized_at timestamptz,totp_enabled bool DEFAULT true,is_restricted bool DEFAULT false,is_suspended bool DEFAULT false,suspended_until timestamptz,first_name text,last_name text,email text,phone text,email_blind_index text,phone_blind_index text);
 CREATE TABLE admin_regions(id uuid PRIMARY KEY,name text)`);
 await admin.query(fs.readFileSync(path.join(__dirname,'../migrations/20261223093000_encryption_users_contact_leg1.sql'),'utf8'));
 const grantsSql=fs.readFileSync(path.join(__dirname,'../migrations/049_admin_search_and_permissions.sql'),'utf8');
 const delegationSql=fs.readFileSync(path.join(__dirname,'../migrations/646_delegation_grants.sql'),'utf8');
 await admin.query(grantsSql.match(/CREATE TABLE IF NOT EXISTS admin_permission_grants \([\s\S]*?\n\);/)[0]);
 await admin.query('ALTER TABLE admin_permission_grants ADD COLUMN region_id uuid REFERENCES admin_regions(id)');
 await admin.query(delegationSql.match(/CREATE TABLE IF NOT EXISTS delegation_grants \([\s\S]*?\n\);/)[0]);
 for(const key of ['super','staff','other','erased','customer','regional','delegate','denied']){
  const x=contactTuple(ids[key],email(key));
  await admin.query('INSERT INTO users(id,role,first_name,last_name,email,email_encrypted,email_blind_index) VALUES($1,$2,$3,$4,$5,$6,$7)',[ids[key],key==='super'?'super_admin':key==='customer'?'customer':'admin','Fixture',key,poison(key),x.email_encrypted,x.email_blind_index]);
 }
 await admin.query('INSERT INTO admin_regions(id,name) VALUES($1,$2)',[ids.region,'Synthetic']);
 const grant=async (to,permission,region=null,from='super')=>(await admin.query("INSERT INTO admin_permission_grants(grantor_id,grantee_id,permissions,expires_at,region_id) VALUES($1,$2,$3::jsonb,NOW()+INTERVAL '1 day',$4) RETURNING id",[ids[from],ids[to],JSON.stringify([permission]),region])).rows[0].id;
 grants.staff=await grant('staff','manage_admin_accounts');grants.other=await grant('other','manage_admin_accounts');
 grants.erased=await grant('erased','manage_users');grants.regional=await grant('regional','manage_admin_accounts',ids.region);
 grants.delegate=await grant('delegate','manage_users');grants.delegated=(await admin.query("INSERT INTO delegation_grants(grantor_admin_id,grantee_admin_id,scopes,expires_at) VALUES($1,$2,ARRAY['manage_admin_accounts'],NOW()+INTERVAL '1 day') RETURNING id",[ids.super,ids.delegate])).rows[0].id;
 await admin.query('UPDATE users SET pseudonymized_at=NOW(),email_encrypted=$2 WHERE id=$1',[ids.erased,'corrupt-erased-shadow']);
 await admin.query('CREATE ROLE grant_contact_reader LOGIN; GRANT USAGE ON SCHEMA public TO grant_contact_reader; GRANT SELECT ON users,admin_permission_grants,admin_regions,delegation_grants TO grant_contact_reader');
});
after(async()=>{await pool.end();await admin.end();});
test('OFF actual mounted route returns legacy contact, no transaction or new read gate',async()=>{
 queries.length=0;const result=await get(legacy,'super',{grantee_id:ids.staff});assert.equal(result.status,200);
 assert.equal(result.body.grants[0].grantee_email,poison('staff'));assert.equal(result.body.grants[0].grantor_email,poison('super'));
 assert.ok(queries.some(q=>q.includes('grantor.email AS grantor_email')));assert.ok(!queries.some(q=>q.startsWith('BEGIN')));
});
test('hypothetical scoped strict grant list validates both owners, preserves exact actor/role permission scope and masks erased contact',async()=>{
 queries.length=0;const result=await get(strict,'super',{include_expired:'true'});assert.equal(result.status,200);
 assert.equal(result.headers['cache-control'],'private, no-store');
 const rows=result.body.grants;assert.equal(rows.find(r=>r.grantee_id===ids.staff).grantee_email,email('staff'));
 assert.equal(rows.find(r=>r.grantee_id===ids.erased).grantee_email,null);
 assert.ok(rows.every(r=>r.grantor_email===email('super')));assert.ok(!JSON.stringify(rows).includes('__uc_'));assert.ok(!JSON.stringify(rows).includes('legacy-'));
 assert.ok(queries.some(q=>q.startsWith('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')));
 const list=queries.find(q=>q.includes('FROM admin_permission_grants g')&&q.includes('grantor_name'));assert.ok(!/\b(?:grantor|grantee)\.email\b/.test(list));assert.ok(!/phone_encrypted|phone_blind_index/.test(list));
 const staff=await get(strict,'staff',{grantee_id:ids.other});assert.equal(staff.status,200);assert.deepEqual(staff.body.grants.map(r=>r.grantee_id),[ids.staff]);
 const delegate=await get(strict,'delegate',{grantee_id:ids.other});assert.equal(delegate.status,200);assert.deepEqual(delegate.body.grants.map(r=>r.grantee_id),[ids.delegate]);
 for(const key of ['customer','denied','regional'])assert.equal((await get(strict,key)).status,403);
});
test('wrong owner shadow, missing or corrupt active email fails whole page, no partial data or raw log',async()=>{
 const original=(await admin.query('SELECT email_encrypted,email_blind_index FROM users WHERE id=$1',[ids.other])).rows[0];
 const wrong=(await admin.query('SELECT email_encrypted FROM users WHERE id=$1',[ids.staff])).rows[0].email_encrypted;
 for(const [cipher,index] of [[wrong,original.email_blind_index],[null,null],['corrupt',original.email_blind_index]]){
  await admin.query('UPDATE users SET email_encrypted=$2,email_blind_index=$3 WHERE id=$1',[ids.other,cipher,index]);
  const result=await get(strict,'super');assert.equal(result.status,500);assert.deepEqual(result.body,{error:'Failed to fetch grants.'});
  assert.deepEqual(logs.at(-1),['Scoped grant contact read unavailable']);
 }
 await admin.query('UPDATE users SET email_encrypted=$2,email_blind_index=$3 WHERE id=$1',[ids.other,original.email_encrypted,original.email_blind_index]);
 assert.equal((await get(strict,'super')).status,200);
});
test('existing auth rejects practice, impersonation, raw internal-access and MFA token; legitimate portal access keeps same role/grant semantics',async()=>{
 for(const claims of [{impersonation:true,impersonated_by:ids.staff},{practice_world_id:ids.other},{isMfaToken:true},{isInternalAccessToken:true,typ:'internal_access'}])assert.equal((await get(strict,'super',{},claims)).status,401);
 practice=true;try{assert.equal((await get(strict,'super')).status,401);}finally{practice=false;}
 assert.equal((await get(strict,'staff',{}, {internalAccessId:ids.other,internalAccessRoute:'admin_portal'})).status,200);
});
test('concurrent actual grant revocation after snapshot read denies disclosure at fresh authority check',async()=>{
 revokeAfterRead=grants.staff;
 const result=await get(strict,'staff');assert.equal(result.status,403);assert.deepEqual(result.body,{error:'Grant access denied.'});
 assert.equal((await get(strict,'staff')).status,403);
 await admin.query('UPDATE admin_permission_grants SET revoked_at=NULL WHERE id=$1',[grants.staff]);
 assert.equal((await get(strict,'staff')).status,200);
});
test('deleted, finalized and pseudonymized contact are omitted even when an old unusable encrypted tuple remains',async()=>{
 for(const field of ['deleted_at','deletion_finalized_at','pseudonymized_at']){
  await admin.query('UPDATE users SET deleted_at=NULL,deletion_finalized_at=NULL,pseudonymized_at=NULL WHERE id=$1',[ids.erased]);
  await admin.query('UPDATE users SET '+field+'=NOW() WHERE id=$1',[ids.erased]);
  const result=await get(strict,'super',{grantee_id:ids.erased,include_expired:'true'});
  assert.equal(result.status,200);assert.equal(result.body.grants[0].grantee_email,null);
  assert.ok(!JSON.stringify(result.body).includes('corrupt-erased-shadow'));
 }
});
test('concurrent committed erasure of either joined owner denies entire stale page before contact decode',async()=>{
 const added=(await admin.query("INSERT INTO admin_permission_grants(grantor_id,grantee_id,permissions,expires_at) VALUES($1,$2,'[]',NOW()+INTERVAL '1 day') RETURNING id",[ids.other,ids.staff])).rows[0].id;
 try{
  for(const [owner,field] of [['staff','grantee_email'],['other','grantor_email']]){
   mutateAfterRead=()=>admin.query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[ids[owner]]);
   const denied=await get(strict,'super',{grantee_id:ids.staff});
   assert.equal(denied.status,409);assert.deepEqual(denied.body,{error:'Grant list changed. Try again.'});
   const masked=await get(strict,'super',{grantee_id:ids.staff});
   assert.equal(masked.status,200);assert.equal(masked.body.grants.find(g=>g.id===added)[field],null);
   await admin.query('UPDATE users SET pseudonymized_at=NULL WHERE id=$1',[ids[owner]]);
  }
 }finally{await admin.query('UPDATE users SET pseudonymized_at=NULL WHERE id=ANY($1::uuid[])',[[ids.staff,ids.other]]);await admin.query('DELETE FROM admin_permission_grants WHERE id=$1',[added]);}
});
test('concurrent committed authenticated contact rotation denies stale response; fresh request returns current email',async()=>{
 const original=(await admin.query('SELECT email,email_encrypted,email_blind_index FROM users WHERE id=$1',[ids.staff])).rows[0];
 const rotated=contactTuple(ids.staff,'rotated@grant-fixture.invalid');
 try{
  mutateAfterRead=()=>admin.query('UPDATE users SET email=$2,email_encrypted=$3,email_blind_index=$4 WHERE id=$1',[ids.staff,rotated.email,rotated.email_encrypted,rotated.email_blind_index]);
  const denied=await get(strict,'super',{grantee_id:ids.staff});
  assert.equal(denied.status,409);assert.deepEqual(denied.body,{error:'Grant list changed. Try again.'});
  const current=await get(strict,'super',{grantee_id:ids.staff});assert.equal(current.status,200);assert.equal(current.body.grants[0].grantee_email,rotated.email);
 }finally{await admin.query('UPDATE users SET email=$2,email_encrypted=$3,email_blind_index=$4 WHERE id=$1',[ids.staff,original.email,original.email_encrypted,original.email_blind_index]);}
});
