'use strict';
// Disposable in-memory PostgreSQL, actual invitation handlers, lock helper,
// transaction runner, access projection SQL, email-change trigger. Every
// external notification/audit/network dependency stubbed; no app DB import.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {PGlite}=require(process.argv[2]||'@electric-sql/pglite');
const strict=process.argv[3]==='--strict';
const db=new PGlite();
const root=path.resolve(__dirname,'../..');
const query=async(sql,params=[])=>{const r=await db.query(sql,params);return{rows:r.rows,rowCount:r.affectedRows??r.rows.length};};
const pool={query,connect:async()=>({query,release(){}})};
function stub(file,exports){const filename=require.resolve(path.join(root,file));require.cache[filename]={id:filename,filename,loaded:true,exports};}
const noop=()=>{};
stub('db',pool);stub('utils/logger',{info:noop,debug:noop,warn:noop,error:noop});
for(const file of ['services/restaurantWorkforceScope','utils/directQuote','utils/businessOwnership','utils/businessListRestaurantEnrichment','services/staffOffboarding','utils/teamRanks','utils/email','services/team/membership','services/access/policyRegistry','services/access/lifecycle','services/access/resolver','services/access/informationRounds'])stub(file,{});
stub('services/businessAuditLog',{logBusinessAction:async()=>{}});
stub('services/permissionsService',{invalidateCache:noop});
stub('services/notificationService',{sendNotification:async()=>{}});
stub('services/businessOwner/common',{notify:async()=>{}});
stub('services/access/signupIntent',{consumeIntent:async()=>{}});
stub('security/userContactReadActivation',Object.freeze({encryptedReads:strict}));
delete process.env.OXSTEED_KEK;delete process.env.OXSTEED_DEK_KEYRING;
process.env.ENCRYPTION_KEY='a'.repeat(64);process.env.OXSTEED_BLIND_INDEX_KEY='b'.repeat(64);
const {userContactColumns}=require(path.join(root,'security/contactFields'));
const ctrl=require(path.join(root,'controllers/businessMembersController'));
const actor='10000000-0000-4000-8000-000000000001',other='10000000-0000-4000-8000-000000000002',email='fixture@example.test';
let checks=0;
const check=(condition,message)=>{assert.ok(condition,message);checks++;};
async function call(handler,id){
 const res={statusCode:200,status(code){this.statusCode=code;return this;},json(body){this.body=body;return this;}};
 await handler({user:{id:actor,email,email_verified:true},params:{id},headers:{}},res);
 return res;
}
(async()=>{
 try{
  await db.exec(`CREATE TABLE users(id uuid PRIMARY KEY,email text NOT NULL,first_name text,last_name text,profile_photo_url text,email_verified boolean NOT NULL DEFAULT FALSE,is_active boolean DEFAULT TRUE,deleted_at timestamptz,email_encrypted text,email_blind_index text);
  CREATE TABLE businesses(id bigint PRIMARY KEY,business_name text,description text,logo_url text);
  CREATE TABLE business_members(id bigint PRIMARY KEY,business_id bigint,owner_id uuid,member_id uuid,invite_email text,role text,status text,invited_at timestamptz DEFAULT NOW(),expires_at timestamptz,job_role text,accepted_at timestamptz,rehire_owner_approval_required boolean DEFAULT FALSE,rehire_owner_approved_at timestamptz);
  CREATE TABLE properties(id bigint PRIMARY KEY,label text);
  CREATE TABLE property_staff_assignments(id bigint PRIMARY KEY,property_id bigint,business_id bigint,user_id uuid,invite_email text,status text,ended_at timestamptz,end_reason text);
  CREATE TABLE staff_offboarding_records(id bigint PRIMARY KEY,rehired_membership_id bigint,rehired_at timestamptz);
  CREATE TABLE access_projection_versions(user_id uuid PRIMARY KEY,version integer,updated_at timestamptz DEFAULT NOW());`);
  await db.exec(fs.readFileSync(path.join(root,'migrations/196_email_verification_enforcement.sql'),'utf8'));
  const encrypted=userContactColumns(actor,{email,phone:null});
  await query('INSERT INTO users(id,email,email_encrypted,email_blind_index) VALUES($1,$2,$3,$4)',[actor,email,encrypted.email_encrypted,encrypted.email_blind_index]);
  await query("INSERT INTO users(id,email) VALUES($1,'owner@example.test')",[other]);
  await db.exec("INSERT INTO businesses VALUES(1,'Fixture',NULL,NULL);INSERT INTO properties VALUES(1,'Synthetic');");
  await query("INSERT INTO business_members(id,business_id,owner_id,member_id,invite_email,role,status) VALUES(1,1,$1,$2,$3,'employee','pending'),(2,1,$1,NULL,$3,'employee','pending'),(3,1,$1,$1,$3,'employee','pending')",[other,actor,email]);
  // Separate businesses avoid arbitrary multiple invites in one actual tenant.
  await db.exec("INSERT INTO businesses VALUES(2,'Fixture2',NULL,NULL),(3,'Fixture3',NULL,NULL);UPDATE business_members SET business_id=id; INSERT INTO properties VALUES(2,'Synthetic2');");
  await query("INSERT INTO property_staff_assignments(id,property_id,business_id,user_id,invite_email,status) VALUES(1,1,1,$1,$2,'invited'),(2,2,2,NULL,$2,'invited'),(3,1,1,$3,$2,'invited')",[actor,email,other]);
  await db.exec("INSERT INTO staff_offboarding_records VALUES(1,1,NULL)");
  const state=async()=>{
   const membership=(await query('SELECT status FROM business_members ORDER BY id')).rows.map(r=>r.status);
   const assignments=(await query('SELECT status FROM property_staff_assignments ORDER BY id')).rows.map(r=>r.status);
   const rehire=(await query('SELECT rehired_at FROM staff_offboarding_records')).rows[0].rehired_at;
   const projection=(await query('SELECT version FROM access_projection_versions')).rows;
   return {membership,assignments,rehire,projection};
  };
  const before=await state();
  check((await call(ctrl.listMyInvitations)).statusCode===403,'unverified actual lock stops listing');
  check((await call(ctrl.acceptInvitation,'1')).statusCode===403,'unverified active bound accepts denied');
  check((await call(ctrl.declineInvitation,'2')).statusCode===403,'unverified unbound exact email declines denied');
  assert.deepEqual(await state(),before);checks++;
  await query('UPDATE users SET email_verified=TRUE,email_verified_at=NOW() WHERE id=$1',[actor]);
  const verified=await call(ctrl.listMyInvitations);check(verified.statusCode===200&&verified.body.invitations.map(r=>Number(r.id)).sort().join(',')==='1,2','bound current and exact unbound list only');
  check((await call(ctrl.acceptInvitation,'3')).statusCode===404,'bound other exact email safe');
  check((await call(ctrl.acceptInvitation,'1')).statusCode===200,'verified bound acceptance');
  const accepted=await state();check(accepted.membership.join(',')==='active,pending,pending'&&accepted.assignments.join(',')==='active,invited,invited'&&accepted.rehire&&Number(accepted.projection[0].version)===1,'exact property and rehire/projection effects, bound other untouched');
  check((await call(ctrl.declineInvitation,'2')).statusCode===200,'verified unbound decline');
  const declined=await state();check(declined.membership.join(',')==='active,revoked,pending'&&declined.assignments.join(',')==='active,ended,invited','only exact unbound property ends');
  // Existing schema trigger erases verification on changed canonical email.
  await query("UPDATE users SET email='changed@example.test' WHERE id=$1",[actor]);
  check((await query('SELECT email_verified FROM users WHERE id=$1',[actor])).rows[0].email_verified===false,'actual trigger reverification');
  check((await call(ctrl.listMyInvitations)).statusCode===403,'stale request snapshot not authority');
  assert.deepEqual(await state(),declined);checks++;
  console.log(`PASS ${checks}/${checks} real synthetic PostgreSQL membership identity assertions (${strict?'strict':'source-off'})`);
 }finally{await db.close();}
})().catch(e=>{console.error(e.message);process.exitCode=1;});
