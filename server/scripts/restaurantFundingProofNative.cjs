'use strict';
// Exact mounted food routes, real isolated PostgreSQL and local storage only.
// Invoke with NODE_ENV=test and a fully migrated disposable funding_proof_<16hex>
// database on loopback. The caller must drop the disposable DB afterwards.
const assert=require('node:assert/strict'), {randomUUID,randomBytes}=require('node:crypto');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const url=new URL(process.env.DATABASE_URL||'');
assert.equal(process.env.NODE_ENV,'test');
assert.ok(['postgres:','postgresql:'].includes(url.protocol)&&['127.0.0.1','localhost','[::1]'].includes(url.hostname));
assert.equal(url.username,'oxsteed');
assert.match(url.pathname,/^\/funding_proof_[a-f0-9]{16}$/);
assert.ok(!url.hash&&[...url.searchParams].every(([k,v])=>k==='sslmode'&&v==='disable')&&url.searchParams.getAll('sslmode').length<=1);
for(const key of Object.keys(process.env)) if(/^(AWS_|S3_|STRIPE_|REDIS_|CLAMAV_|DIDIT_|CHECKR_|SMTP_|TWILIO_|RESEND_|OPENAI_|OXSTEED_PRACTICE)/.test(key)) delete process.env[key];
process.env.JWT_SECRET='fixture independent funding proof token only';
process.env.SIGNED_URL_SECRET='fixture independent funding signed links only';
process.env.ENCRYPTION_KEY='0123456789abcdef'.repeat(4);
process.env.OXSTEED_BLIND_INDEX_KEY=randomBytes(32).toString('hex');
process.env.FILE_SCAN_ALLOW_SKIP='true';
delete process.env.APP_URL;delete process.env.CLIENT_URL;
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'funding-proof-fixture-'));process.env.LOCAL_UPLOAD_DIR=temp;
const {userContactColumns}=require('../security/contactFields');
const db=require('../db'), express=require('express'), request=require('supertest'), jwt=require('jsonwebtoken'), sharp=require('sharp');
const app=express();app.use(express.json());app.use('/api/food',require('../routes/food'));app.use('/api/storage',require('../routes/storage'));
app.use((e,req,res,next)=>res.status(e.statusCode||e.status||500).json({error:e.message,code:e.code}));
const q=(sql,params=[])=>db.query(sql,params),one=async(sql,params)=>(await q(sql,params)).rows[0];
const token=(id,role)=>jwt.sign({id,role,typ:'access',sid:randomUUID(),jti:randomUUID()},process.env.JWT_SECRET,{expiresIn:'2h',algorithm:'HS256'});
async function user(role){
 const id=randomUUID(),email=id+'@example.invalid',contact=userContactColumns(id,{email,phone:null});
 const result=await q(`INSERT INTO users(id,email,password_hash,first_name,last_name,role,email_verified,is_active,onboarding_completed,totp_enabled,
   email_encrypted,email_blind_index,phone_encrypted,phone_blind_index)
   VALUES($1,$2,'synthetic','Test','Fixture',$3,TRUE,TRUE,TRUE,TRUE,$4,$5,$6,$7)`,
 [id,email,role,contact.email_encrypted,contact.email_blind_index,contact.phone_encrypted,contact.phone_blind_index]);
 assert.equal(result.rowCount,1);return{id,token:token(id,role)};
}
async function main(){
 assert.equal((await one('SELECT current_database() name')).name,url.pathname.slice(1));
 const owner=await user('customer'),other=await user('customer'),superAdmin=await user('super_admin'),reviewer=await user('admin'),regional=await user('admin'),ungranted=await user('admin');
 await q("INSERT INTO admin_permission_grants(grantor_id,grantee_id,permissions,expires_at) VALUES($1,$2,'[\"view_financials\"]',NOW()+interval '1 day')",[superAdmin.id,reviewer.id]);
 const region=await one("INSERT INTO admin_regions(name,boundary_definition,created_by) VALUES($1,'{\"type\":\"country_region\",\"entries\":[]}'::jsonb,$2) RETURNING id",['Synthetic '+randomUUID(),superAdmin.id]);
 await q("INSERT INTO admin_permission_grants(grantor_id,grantee_id,permissions,expires_at,region_id) VALUES($1,$2,'[\"view_financials\"]',NOW()+interval '1 day',$3)",[superAdmin.id,regional.id,region.id]);
 const biz=await one("INSERT INTO businesses(user_id,business_name) VALUES($1,'Synthetic proof fixture') RETURNING id",[owner.id]);
 const r=await one("INSERT INTO food_restaurants(business_id,owner_user_id,display_name,status,currency_code) VALUES($1,$2,'Synthetic proof restaurant','active','HTG') RETURNING id",[biz.id,owner.id]);
 await q("INSERT INTO restaurant_credit_approvals(restaurant_id,status,funding_status) VALUES($1,'approved','pending')",[r.id]);
 const photo=await sharp({create:{width:12,height:12,channels:3,background:'red'}}).jpeg().toBuffer();
 const changed=await sharp({create:{width:12,height:12,channels:3,background:'blue'}}).jpeg().toBuffer();
 const submitUrl='/api/food/merchant/credit-approval/funding-proof';
 const key=randomUUID(); const submit=(actor,bytes=photo,k=key)=>request(app).post(submitUrl).auth(actor.token,{type:'bearer'}).field('restaurantId',String(r.id)).field('amountCents','1000').field('currencyCode','HTG').field('reference','TEST').field('idempotencyKey',k).attach('proof',bytes,{filename:'synthetic.jpg',contentType:'image/jpeg'});
 const denied=await submit(other);assert.equal(denied.status,404,JSON.stringify(denied.body));
 const first=await submit(owner);assert.equal(first.status,201,JSON.stringify(first.body));
 const sid=first.body.submission.id;assert.equal(first.body.submission.proofStatus,'available');assert.ok(!first.body.submission.proofUrl && !first.body.submission.proofStorageKey);
 const replay=await submit(owner);assert.equal(replay.status,201,JSON.stringify(replay.body));assert.equal(replay.body.submission.id,sid);
 assert.equal((await submit(owner,changed)).status,409);
 const stored=await one('SELECT * FROM restaurant_credit_funding_submissions WHERE id=$1',[sid]);
 assert.equal(stored.proof_url,null);assert.equal(stored.proof_submitted_by,owner.id);assert.match(stored.proof_storage_key,new RegExp('^private/restaurant-credit-funding-proofs/'+r.id+'/'+owner.id+'/'+sid+'/'));
 assert.equal(Number((await one('SELECT COUNT(*) n FROM restaurant_credit_funding_submissions WHERE restaurant_id=$1',[r.id])).n),1);
 assert.equal((await one('SELECT funding_status FROM restaurant_credit_approvals WHERE restaurant_id=$1',[r.id])).funding_status,'pending');
 const proof='/api/food/admin/credit-funding/submissions/'+sid+'/proof';
 for(const actor of [owner,other,ungranted,regional]){const result=await request(app).get(proof).auth(actor.token,{type:'bearer'});assert.equal(result.status,403,JSON.stringify(result.body));}
 assert.equal((await request(app).get(proof)).status,401);
 const list=await request(app).get('/api/food/admin/credit-funding/submissions').auth(reviewer.token,{type:'bearer'});assert.equal(list.status,200);assert.equal(list.body.submissions.find(x=>x.id===sid).proofStatus,'available');
 const link=await request(app).get(proof).auth(reviewer.token,{type:'bearer'});assert.equal(link.status,200,JSON.stringify(link.body));assert.equal(link.headers['cache-control'],'private, no-store');
 const signed=link.body.url;assert.match(signed,/^\/api\/storage\/files\//);const before=await request(app).get(signed);assert.equal(before.status,200);assert.equal(before.headers['content-type'],'image/jpeg');
 assert.equal((await request(app).get('/api/storage/public/'+stored.proof_storage_key)).status,404);
 const oldNow=Date.now;const clock=oldNow();try{
   Date.now=()=>clock+901000;
   assert.equal((await request(app).get(signed)).status,403);
   const remint=await request(app).get(proof).auth(reviewer.token,{type:'bearer'});assert.equal(remint.status,200,JSON.stringify(remint.body));
   assert.notEqual(remint.body.url,signed);const after=await request(app).get(remint.body.url);assert.equal(after.status,200);
   assert.deepEqual(after.body,before.body);
 }finally{Date.now=oldNow}
 // A legacy row with a caller-controlled URL cannot authorize any new bearer.
 const legacy=await one("INSERT INTO restaurant_credit_funding_submissions(restaurant_id,amount_cents,currency_code,proof_url,idempotency_key) VALUES($1,1000,'HTG',$2,$3) RETURNING id",[r.id,signed,randomUUID()]);
 const legacyRead=await request(app).get('/api/food/admin/credit-funding/submissions/'+legacy.id+'/proof').auth(reviewer.token,{type:'bearer'});assert.equal(legacyRead.status,409);
 const injection=await request(app).post(submitUrl).auth(owner.token,{type:'bearer'}).send({restaurantId:r.id,amountCents:1000,currencyCode:'HTG',reference:'TEST',proofUrl:signed,idempotencyKey:randomUUID()});assert.equal(injection.status,400);
 const keyInjection=await request(app).post(submitUrl).auth(owner.token,{type:'bearer'}).send({restaurantId:r.id,amountCents:1000,currencyCode:'HTG',reference:'TEST',proofStorageKey:stored.proof_storage_key,idempotencyKey:randomUUID()});assert.equal(keyInjection.status,400);
 // The pricing snapshot now seals the proof submitter. A tamper attempt is
 // rejected by PostgreSQL; the authentic attachment remains readable.
 await assert.rejects(q('UPDATE restaurant_credit_funding_submissions SET proof_submitted_by=$2 WHERE id=$1',[sid,other.id]),{code:'23514'});
 assert.equal((await one('SELECT proof_submitted_by FROM restaurant_credit_funding_submissions WHERE id=$1',[sid])).proof_submitted_by,owner.id);
 assert.equal((await request(app).get(proof).auth(reviewer.token,{type:'bearer'})).status,200);
 // Independently prove that a malformed historical object binding cannot
 // mint a URL. Keep the actor fixed and spoof the key's owner component.
 const wrongOwnerKey=stored.proof_storage_key.replace('/'+owner.id+'/','/'+other.id+'/');
 assert.notEqual(wrongOwnerKey,stored.proof_storage_key);
 await q('UPDATE restaurant_credit_funding_submissions SET proof_storage_key=$2 WHERE id=$1',[sid,wrongOwnerKey]);
 assert.equal((await request(app).get(proof).auth(reviewer.token,{type:'bearer'})).status,409);
 // Seed a separate malformed legacy row at insertion, instead of bypassing
 // immutable submitter protection. The existing object's submission ID
 // does not match the new row, even with the correct restaurant and owner.
 await q('UPDATE restaurant_credit_funding_submissions SET proof_storage_key=NULL WHERE id=$1',[sid]);
 await assert.rejects(q('UPDATE restaurant_credit_funding_submissions SET proof_submitted_by=$2 WHERE id=$1',[legacy.id,owner.id]),{code:'23514'});
 const wrongSubmission=await one("INSERT INTO restaurant_credit_funding_submissions(restaurant_id,amount_cents,currency_code,proof_submitted_by,proof_storage_key,idempotency_key) VALUES($1,1000,'HTG',$2,$3,$4) RETURNING id",[r.id,owner.id,stored.proof_storage_key,randomUUID()]);
 assert.notEqual(wrongSubmission.id,sid);
 assert.equal((await request(app).get('/api/food/admin/credit-funding/submissions/'+wrongSubmission.id+'/proof').auth(reviewer.token,{type:'bearer'})).status,409);
 console.log('PASS UP-B02 mounted merchant/reviewer routes, local object, exact replay, immutable submitter, wrong owner and row binding, denied grants, regional denial, >900s remint, legacy recovery and no money movement');
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{await db.end();fs.rmSync(temp,{recursive:true,force:true})});
