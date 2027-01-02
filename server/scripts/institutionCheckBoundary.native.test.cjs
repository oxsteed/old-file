'use strict';
// L08 is a missing capability, not a simulated implementation. Native fixture
// proves existing individual read routes cannot select another subject by
// sponsor/body/query claims, and no mounted sponsor contract exists here.
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const crypto=require('node:crypto');
const path=require('node:path');
const {Pool}=require('pg');
const express=require('express');
const request=require('supertest');
const AppError=require('../utils/appError');
const socket=process.env.INSTITUTION_CHECK_FIXTURE_SOCKET;
assert.equal(process.env.NODE_ENV,'test');
assert.match(socket||'',/^\/tmp\/oxsteed-institution-check\.[a-zA-Z0-9]+$/);
const admin=new Pool({host:socket,port:5432,user:'synthetic',database:'postgres',max:1});
const db=new Pool({host:socket,port:5432,user:'institution_read_fixture',database:'postgres',max:2});
const [actor,subject]=[crypto.randomUUID(),crypto.randomUUID()];
const sentinel='synthetic-private-subject';
let externalCalls=0;
function noExternal(){externalCalls++;throw Error('fixture blocked external action');}
function load(file,deps){
 const filename=path.join(__dirname,'..',file),module={exports:{}};
 vm.runInThisContext('(function(require,module,exports){'+fs.readFileSync(filename,'utf8')+'\n})',{filename})(
  id=>{if(!Object.hasOwn(deps,id))throw Error('unexpected fixture dependency '+id);return deps[id];},module,module.exports);
 return module.exports;
}
const helper=load('services/helperOnboarding.js',{'../db':db,'../constants/termsConfig':{TERMS_CONFIG:{terms_of_service:{version:'fixture'}}}});
const controller=load('controllers/verificationController.js',{
 '../security/userContactRead':{userContactRead:{encrypted:false,hydrate:noExternal,project:noExternal}},
 crypto,'../practice/stripeClient.js':{getStripeClient:()=>null},'node-fetch':noExternal,'../db':db,
 '../utils/transaction':{withTransaction:noExternal},'../security/backgroundCheckIdentity':{preflightBackgroundIdentity:noExternal,insertBackgroundCheck:noExternal,completeBackgroundCheck:noExternal},
 '../practice/runtime':{isPracticeMode:()=>false},'../services/notificationService':{sendNotification:noExternal},
 '../utils/email':{sendEmail:noExternal},'../utils/emailTemplate':{renderOxSteedEmail:noExternal},
 '../utils/logger':{error:noExternal,warn:noExternal},'../middleware/errorHandler':{AppError},
 '../utils/i18n':{tNotif:noExternal},'../services/helperOnboarding':helper,
});
function http(asUser){
 const auth=(req,res,next)=>{if(!asUser)return res.sendStatus(401);req.user={id:asUser};next();};
 const routes=load('routes/verification.js',{express,'../middleware/auth':{authenticate:auth},'../controllers/verificationController':controller});
 const app=express();app.use(express.json());
 for(const prefix of ['/api/verification','/api/subscription/background-check','/api/subscription/identity'])app.use(prefix,routes);
 app.use((err,req,res,next)=>res.status(err instanceof AppError?err.status:500).json({code:err instanceof AppError?err.code:'fixture_unexpected'}));
 return request(app);
}
before(async()=>{
 await admin.query('CREATE TABLE users(id uuid PRIMARY KEY,didit_status text);');
 await admin.query(fs.readFileSync(path.join(__dirname,'../migrations/011_phase3_create_background_checks.sql'),'utf8'));
 await admin.query('INSERT INTO users(id,didit_status) VALUES($1,$2),($3,$4)',[actor,'pending',subject,'verified']);
 await admin.query(`INSERT INTO background_checks(user_id,checkr_candidate_id,status,result) VALUES($1,'fixture-self','pending',NULL),($2,$3,'complete','consider')`,[actor,subject,sentinel]);
 await admin.query(`INSERT INTO identity_verifications(user_id,stripe_verification_session_id,status,verified_name,verified_dob,document_type,last_error) VALUES($1,'fixture-self','requires_input',NULL,NULL,NULL,NULL),($2,$3::varchar,'verified',$3::varchar,'1990-01-01','synthetic',$3::text)`,[actor,subject,sentinel]);
 await admin.query(`INSERT INTO badges(user_id,type,label,metadata) VALUES($1,'public_test','Public fixture',jsonb_build_object('private',$2::text))`,[subject,sentinel]);
 await admin.query('CREATE ROLE institution_read_fixture LOGIN; GRANT USAGE ON SCHEMA public TO institution_read_fixture; GRANT SELECT ON users,background_checks,identity_verifications,badges TO institution_read_fixture;');
});
after(async()=>{assert.equal(externalCalls,0);await db.end();await admin.end();});
test('individual background and identity status remain authenticated subject-bound across actual aliases; sponsor/body/query do not redirect reads',async()=>{
 for(const prefix of ['/api/verification','/api/subscription/background-check','/api/subscription/identity']){
  for(const suffix of ['/background-check/status','/identity/status']){
   const response=await http(actor).get(prefix+suffix).query({userId:subject,customerId:subject,recipientId:subject,sponsorId:subject,institutionId:'fixture'}).send({userId:subject});
   assert.equal(response.status,200);assert.ok(!JSON.stringify(response.body).includes(sentinel));
   if(suffix.startsWith('/identity')){assert.equal(response.body.verified,false);assert.equal(response.body.identity.status,'requires_input');}
   else assert.equal(response.body.backgroundCheck.status,'pending');
   assert.equal((await http(null).get(prefix+suffix)).status,401);
  }
 }
});
test('existing subject can read own private status; public badge allowlist excludes provider identifiers, result, DOB, metadata and identity details',async()=>{
 const self=await http(subject).get('/api/verification/identity/status');
 assert.equal(self.status,200);assert.equal(self.body.verified,true);assert.equal(self.body.identity.verified_name,sentinel);
 const publicBadge=await http(null).get('/api/verification/badges/'+subject);
 assert.equal(publicBadge.status,200);assert.equal(publicBadge.body.badges.length,1);
 assert.deepEqual(Object.keys(publicBadge.body.badges[0]).sort(),['earned_at','expires_at','label','type']);
 assert.ok(!JSON.stringify(publicBadge.body).includes(sentinel));
});
test('no mounted institution sponsorship entitlement, consent or billing endpoint in verification router; unavailable legacy identity provider cannot create a verification',async()=>{
 for(const suffix of ['/institution-sponsored-checks','/sponsored-checks/request','/sponsored-checks/consent','/sponsored-checks/charge']){
  assert.equal((await http(actor).post('/api/verification'+suffix).send({recipientId:subject,sponsorId:actor})).status,404);
 }
 const response=await http(actor).post('/api/verification/identity/session').send({recipientId:subject,sponsorId:actor,consent:true});
 assert.equal(response.status,503);assert.equal(response.body.code,'identity_verification_unavailable');
 const counts=await admin.query('SELECT (SELECT count(*)::int FROM identity_verifications) identity,(SELECT count(*)::int FROM background_checks) background,(SELECT count(*)::int FROM badges) badges');
 assert.deepEqual(counts.rows[0],{identity:2,background:2,badges:1});assert.equal(externalCalls,0);
});
