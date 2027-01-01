'use strict';
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),crypto=require('node:crypto');
const {Pool}=require('pg'),jwt=require('jsonwebtoken'),express=require('express'),request=require('supertest');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const {userContactColumns}=require('../security/contactFields');
const socket=process.env.RECIPIENT_CONTACT_FIXTURE_SOCKET;
assert.equal(process.env.NODE_ENV,'test');assert.match(socket||'',/^\/tmp\/oxsteed-recipient-contact\.[a-zA-Z0-9]+$/);
for(const key of ['ENCRYPTION_KEY','OXSTEED_KEK','OXSTEED_BLIND_INDEX_KEY','OXSTEED_DEK_KEYRING'])assert.equal(process.env[key],undefined);
Object.assign(process.env,{ENCRYPTION_KEY:'11'.repeat(32),OXSTEED_KEK:'22'.repeat(32),OXSTEED_BLIND_INDEX_KEY:'33'.repeat(32)});
process.env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:process.env.OXSTEED_KEK,oldEncryptionKeyHex:process.env.ENCRYPTION_KEY,version:'grantfixture'}));
const authActivation=require('../security/userContactReadActivation');
assert.equal(authActivation.adminMessageRecipientReads,false);assert.equal(authActivation.adminAuthReads,true);
const legacy=require('../security/userContactRead');
const activationFile=require.resolve('../security/userContactReadActivation'),readerFile=require.resolve('../security/userContactRead');
const previousActivation=require.cache[activationFile],previousReader=require.cache[readerFile];
require.cache[activationFile]={id:activationFile,filename:activationFile,loaded:true,exports:Object.freeze({...authActivation,adminMessageRecipientReads:true})};
delete require.cache[readerFile];const strict=require(readerFile);require.cache[activationFile]=previousActivation;require.cache[readerFile]=previousReader;
assert.equal(legacy.adminMessageRecipientContactRead.encrypted,false);assert.equal(strict.adminMessageRecipientContactRead.encrypted,true);assert.equal(strict.userContactRead.encrypted,false);
const admin=new Pool({host:socket,port:5432,user:'synthetic',database:'postgres',max:2});
const pool=new Pool({host:socket,port:5432,user:'recipient_contact_reader',database:'postgres',max:3});
const ids=Object.fromEntries(['super','staff','other','erased','customer','region','regional','delegate','denied','internal','unknown'].map(k=>[k,crypto.randomUUID()]));
const email=key=>key==='internal'?'private@oxsteed.internal':key+'@recipient-fixture.invalid',poison=key=>'legacy-'+email(key);
const secret=crypto.randomBytes(32),logs=[],queries=[];
let grants={}, revokeAfterRead=null, eraseAfterRead=null, practice=false;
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
  if(revokeAfterRead&&sql.includes('FROM users')&&sql.includes('is_internal_contact_domain')&&sql.includes('LIMIT $3')){
   const id=revokeAfterRead;revokeAfterRead=null;
   await admin.query('UPDATE admin_permission_grants SET revoked_at=NOW() WHERE id=$1',[id]);
  }
  if(eraseAfterRead&&sql.includes('FROM users')&&sql.includes('is_internal_contact_domain')&&sql.includes('LIMIT $3')){
   const id=eraseAfterRead;eraseAfterRead=null;await admin.query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[id]);
  }
  return result;
 }};
}};
function http(reader=legacy){
 const auth=load('middleware/adminAuth.js',{'../security/userContactRead':reader,
  '../services/authService':{verifyToken:t=>jwt.verify(t,secret,{algorithms:['HS256']})},crypto,'../db':db,'../utils/logger':logger,
  '../services/tokenRevocationService':{isRevoked:async()=>false},'../utils/accessToken':require('../utils/accessToken'),
  '../practice/runtime':{isPracticeMode:()=>practice}});
 const ctrl=load('controllers/adminMessageController.js',{'../security/userContactRead':reader,'../security/userContactReadActivation':reader===strict?{...authActivation,adminMessageRecipientReads:true}:authActivation,
  '../security/primaryMessageContentEncryption':{},'../db':db,'../middleware/adminAuth':auth,
  '../services/socketService':{},'../services/auditService':{logAdminAction:()=>{throw Error('fixture must not write audit');}},'../utils/logger':logger,
  '../utils/messageSanitizer':{sanitizeMessage:()=>{throw Error('fixture must not send');}},'../services/messageNotificationService':{},'../utils/likeEscape':require('../utils/likeEscape'),
  '../services/adminMessageStageAuthority':{},'../middleware/rejectImpersonated':{}});
 const source=fs.readFileSync(path.join(__dirname,'../routes/admin.js'),'utf8');
 assert.match(source,/router.get\('\/messages\/recipients',\s+requireAdmin, requirePermission\('message_users'\), adminMsgCtrl.searchRecipients\);/);
 const app=express();app.get('/api/admin/messages/recipients',auth.requireAdmin,auth.requirePermission('message_users'),ctrl.searchRecipients);
 return request(app);
}
const token=(key,extra={})=>jwt.sign({id:ids[key],typ:'access',sid:'fixture',role:'super_admin',...extra},secret,{algorithm:'HS256',expiresIn:'5m'});
const get=(reader,key,params={},claims={})=>http(reader).get('/api/admin/messages/recipients').set('Authorization','Bearer '+token(key,claims)).query(params);
before(async()=>{
 await admin.query(`CREATE TABLE users(id uuid PRIMARY KEY,role text,is_active boolean NOT NULL DEFAULT true,deleted_at timestamptz,pseudonymized_at timestamptz,deletion_finalized_at timestamptz,totp_enabled bool DEFAULT true,is_restricted bool DEFAULT false,is_suspended bool DEFAULT false,suspended_until timestamptz,first_name text,last_name text,email text,phone text,email_blind_index text,phone_blind_index text);
 CREATE TABLE admin_regions(id uuid PRIMARY KEY,name text)`);
 await admin.query(fs.readFileSync(path.join(__dirname,'../migrations/20261223093000_encryption_users_contact_leg1.sql'),'utf8'));
 const grantsSql=fs.readFileSync(path.join(__dirname,'../migrations/049_admin_search_and_permissions.sql'),'utf8');
 const delegationSql=fs.readFileSync(path.join(__dirname,'../migrations/646_delegation_grants.sql'),'utf8');
 await admin.query(grantsSql.match(/CREATE TABLE IF NOT EXISTS admin_permission_grants \([\s\S]*?\n\);/)[0]);
 await admin.query('ALTER TABLE admin_permission_grants ADD COLUMN region_id uuid REFERENCES admin_regions(id)');
 await admin.query(delegationSql.match(/CREATE TABLE IF NOT EXISTS delegation_grants \([\s\S]*?\n\);/)[0]);
 for(const key of ['super','staff','other','erased','customer','regional','delegate','denied','internal','unknown']){
  const x=userContactColumns(ids[key],{email:email(key),phone:null});
  await admin.query('INSERT INTO users(id,role,first_name,last_name,email,email_encrypted,email_blind_index) VALUES($1,$2,$3,$4,$5,$6,$7)',[ids[key],key==='super'?'super_admin':['customer','internal','unknown','erased'].includes(key)?'customer':'admin','Fixture',key,poison(key),x.email_encrypted,x.email_blind_index]);
 }
 await admin.query(fs.readFileSync(path.join(__dirname,'../migrations/20261227025501_user_internal_system_classification.sql'),'utf8'));
 await admin.query('UPDATE users SET email=email');
 await admin.query('INSERT INTO admin_regions(id,name) VALUES($1,$2)',[ids.region,'Synthetic']);
 const grant=async (to,permission,region=null,from='super')=>(await admin.query("INSERT INTO admin_permission_grants(grantor_id,grantee_id,permissions,expires_at,region_id) VALUES($1,$2,$3::jsonb,NOW()+INTERVAL '1 day',$4) RETURNING id",[ids[from],ids[to],JSON.stringify([permission]),region])).rows[0].id;
 grants.staff=await grant('staff','message_users');grants.other=await grant('other','message_users');
 grants.erased=await grant('erased','manage_users');grants.regional=await grant('regional','message_users',ids.region);
 grants.delegate=await grant('delegate','manage_users');grants.delegated=(await admin.query("INSERT INTO delegation_grants(grantor_admin_id,grantee_admin_id,scopes,expires_at) VALUES($1,$2,ARRAY['message_users'],NOW()+INTERVAL '1 day') RETURNING id",[ids.super,ids.delegate])).rows[0].id;
 await admin.query('UPDATE users SET pseudonymized_at=NOW(),email_encrypted=$2 WHERE id=$1',[ids.erased,'corrupt-erased-shadow']);
 await admin.query('ALTER TABLE users DISABLE TRIGGER trg_users_internal_system_classification');
 await admin.query('UPDATE users SET is_internal_contact_domain=NULL WHERE id=$1',[ids.unknown]);
 await admin.query('ALTER TABLE users ENABLE TRIGGER trg_users_internal_system_classification');
 await admin.query('CREATE ROLE recipient_contact_reader LOGIN; GRANT USAGE ON SCHEMA public TO recipient_contact_reader; GRANT SELECT ON users,admin_permission_grants,admin_regions,delegation_grants TO recipient_contact_reader');
});
after(async()=>{await pool.end();await admin.end();});
test('OFF preserves existing partial email and legacy response without new transaction',async()=>{
 queries.length=0;
 const r=await get(legacy,'super',{q:'legacy-customer'});assert.equal(r.status,200);assert.equal(r.body.users[0].email,poison('customer'));
 assert.ok(queries.some(q=>q.includes('email ILIKE $2')));assert.ok(!queries.some(q=>q.startsWith('BEGIN')));assert.equal(r.body.contact_search,undefined);
});
test('scoped ON uses exact authenticated email, partial name/ID, bounded minimal result with existing direct/delegated permissions',async()=>{
 queries.length=0;
 const r=await get(strict,'super',{q:email('customer')});assert.equal(r.status,200);assert.deepEqual(r.body.users.map(u=>u.email),[email('customer')]);
 assert.deepEqual(Object.keys(r.body.users[0]).sort(),['email','first_name','id','last_name','role']);
 assert.equal(r.headers['cache-control'],'private, no-store');assert.equal(r.body.contact_search.mode,'exact_email');
 const list=queries.find(q=>q.includes('is_internal_contact_domain')&&q.includes('LIMIT $3'));
 assert.ok(list.includes('email_encrypted, email_blind_index'));assert.ok(!/\bemail ILIKE|LOWER\(email\)/.test(list));assert.ok(!/phone_encrypted|phone_blind_index/.test(list));
 for(const q of ['legacy-customer','customer@recipient-fixture','@recipient-fixture'])assert.deepEqual((await get(strict,'super',{q})).body.users,[]);
 for(const q of ['customer',ids.customer.slice(0,10)])assert.equal((await get(strict,'super',{q})).body.users[0].email,email('customer'));
 for(const key of ['staff','delegate'])assert.equal((await get(strict,key,{q:'customer'})).status,200);
 for(const key of ['customer','denied','regional'])assert.equal((await get(strict,key,{q:'customer'})).status,403);
 const broad=await get(strict,'super',{q:'Fixture',limit:25});
 assert.equal(broad.status,200);assert.ok(broad.body.users.some(u=>u.id===ids.staff));assert.ok(!broad.body.users.some(u=>[ids.super,ids.erased,ids.internal,ids.unknown,ids.regional,ids.denied].includes(u.id)));
});
test('wrong owner or corrupt active encrypted contact fails whole result; internal-classification drift cannot leak',async()=>{
 const original=(await admin.query('SELECT email_encrypted,email_blind_index FROM users WHERE id=$1',[ids.customer])).rows[0];
 const wrong=(await admin.query('SELECT email_encrypted FROM users WHERE id=$1',[ids.staff])).rows[0].email_encrypted;
 for(const [cipher,index] of [[wrong,original.email_blind_index],[null,null],['corrupt',original.email_blind_index]]){
  await admin.query('UPDATE users SET email_encrypted=$2,email_blind_index=$3 WHERE id=$1',[ids.customer,cipher,index]);
  const r=await get(strict,'super',{q:'customer'});assert.equal(r.status,500);assert.deepEqual(r.body,{error:'Failed to search recipients.'});assert.deepEqual(logs.at(-1),['Scoped recipient contact read unavailable']);
 }
 await admin.query('UPDATE users SET email_encrypted=$2,email_blind_index=$3 WHERE id=$1',[ids.customer,original.email_encrypted,original.email_blind_index]);
 await admin.query('ALTER TABLE users DISABLE TRIGGER trg_users_internal_system_classification');
 await admin.query('UPDATE users SET is_internal_contact_domain=FALSE WHERE id=$1',[ids.internal]);
 await admin.query('ALTER TABLE users ENABLE TRIGGER trg_users_internal_system_classification');
 const internal=await get(strict,'super',{q:'internal'});assert.equal(internal.status,500);assert.deepEqual(internal.body,{error:'Failed to search recipients.'});
 await admin.query('UPDATE users SET email=email WHERE id=$1',[ids.internal]);
});
test('current actor and target revocation after snapshot deny before disclosure',async()=>{
 revokeAfterRead=grants.staff;
 let r=await get(strict,'staff',{q:'customer'});assert.equal(r.status,403);
 await admin.query('UPDATE admin_permission_grants SET revoked_at=NULL WHERE id=$1',[grants.staff]);
 eraseAfterRead=ids.customer;
 r=await get(strict,'staff',{q:'customer'});assert.equal(r.status,409);assert.deepEqual(r.body,{error:'Recipient search changed. Try again.'});
 assert.deepEqual((await get(strict,'staff',{q:'customer'})).body.users,[]);
 await admin.query('UPDATE users SET pseudonymized_at=NULL WHERE id=$1',[ids.customer]);
 assert.equal((await get(strict,'staff',{q:'customer'})).status,200);
});
test('existing strict admin actor rejects practice, impersonation, raw internal and MFA; valid admin portal access remains scoped',async()=>{
 for(const claims of [{impersonation:true,impersonated_by:ids.staff},{practice_world_id:ids.other},{isMfaToken:true},{isInternalAccessToken:true,typ:'internal_access'}])assert.equal((await get(strict,'super',{q:'customer'},claims)).status,401);
 practice=true;try{assert.equal((await get(strict,'super',{q:'customer'})).status,401);}finally{practice=false;}
 assert.equal((await get(strict,'staff',{q:'customer'}, {internalAccessId:ids.other,internalAccessRoute:'admin_portal'})).status,200);
});
