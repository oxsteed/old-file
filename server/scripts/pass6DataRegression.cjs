'use strict';
// Native PostgreSQL only. Never run on an application database.
// Mandatory separate disposable suite: CREATE DATABASE pass6_data TEMPLATE <fully migrated fixture template>;
// run DATABASE_URL=postgres://oxsteed@127.0.0.1:PORT/pass6_data NODE_ENV=test node migrate.js,
// then the same environment node scripts/pass6DataRegression.cjs. Drop this disposable DB afterwards.
// Do not point a shared Jest database at this script: it deliberately uses an isolated
// rollback trigger to force audit failure and leaves synthetic rows for inspection.
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const target=new URL(process.env.DATABASE_URL||'');
assert.equal(process.env.NODE_ENV,'test','Native data regression requires NODE_ENV=test');
assert.ok(['postgres:','postgresql:'].includes(target.protocol));
assert.ok(['127.0.0.1','localhost','[::1]'].includes(target.hostname));
assert.ok(/^\/pass6_data(?:_[a-f0-9]{16})?$/.test(target.pathname));
assert.ok(!target.hash && [...target.searchParams].every(([k,v])=>k==='sslmode'&&v==='disable') && target.searchParams.getAll('sslmode').length<=1,'Refusing connection overrides');
const expectedDatabase=target.pathname.slice(1);
process.env.ENCRYPTION_KEY ||= '0123456789abcdef'.repeat(4); // disposable fixtures only
process.env.JWT_SECRET ||= 'synthetic-fixture-only-not-used-for-sign-in';
const db=require('../db');
const q=(sql,args=[])=>db.query(sql,args);
const one=async(sql,args)=> (await q(sql,args)).rows[0];
const req=(user,params={},body={},query={})=>({user,params,body,query,headers:{},get:()=>undefined});
const call=async(fn,r)=>{let code=200,data,forward;const res={status(n){code=n;return this},json(d){data=d;return this}};await fn(r,res,e=>{forward=e});if(forward)throw forward;return {code,data};};
const route=(router,path,method)=>router.stack.find(s=>s.route?.path===path&&s.route.methods[method]).route.stack.at(-1).handle;
async function fault(pattern,fn){const original=db.query;db.query=function(sql,...args){if(typeof sql==='string'&&pattern.test(sql))return Promise.reject(Error('synthetic unavailable source'));return original.call(this,sql,...args);};try{return await fn();}finally{db.query=original;}}
let failures=0;async function check(id,fn){try{await fn();console.log('PASS',id)}catch(e){failures++;console.error('FAIL',id,e.stack||e)}}
const user=async(role)=>{let id=randomUUID();await q("INSERT INTO users(id,email,password_hash,first_name,last_name,role,email_verified,is_active,onboarding_completed) VALUES ($1,$2,'fixture','Synthetic','Audit',$3,TRUE,TRUE,TRUE)",[id,id+'@example.invalid',role]);return {id,role}};
(async()=>{
 assert.equal((await one('SELECT current_database() AS name')).name,expectedDatabase,'Connected database must be owned disposable clone');
 const owner=await user('customer'),customer=await user('customer'),helper=await user('helper'),admin=await user('admin');
 const biz=(await one("INSERT INTO businesses(user_id,business_name,currency_code,description,phone,logo_url) VALUES($1,'Synthetic business','USD','Synthetic long description','5550100','https://example.invalid/logo') RETURNING id",[owner.id])).id;
 const biz2=(await one("INSERT INTO businesses(user_id,business_name,currency_code) VALUES($1,'Synthetic EUR business','EUR') RETURNING id",[owner.id])).id;
 await q("INSERT INTO business_clients(business_id,customer_id,display_name) VALUES($1,$2,'Synthetic linked client')",[biz,customer.id]);
 const leads=require('../controllers/businessLeadPipelineController');
 await check('BL51',async()=>{
  assert.equal((await call(leads.createLead,req(owner,{businessId:biz},{customer_id:'-'.repeat(36)}))).code,400);
  assert.equal((await call(leads.createLead,req(owner,{businessId:biz2},{customer_id:customer.id}))).code,404);
  const created=await call(leads.createLead,req(owner,{businessId:biz},{customer_id:customer.id,service_interest:'Synthetic repair',budget_cents:1200,notes:'Synthetic first'}));
  assert.equal(created.code,201);let id=created.data.id;
  assert.equal((await call(leads.updateLead,req(owner,{businessId:biz,leadId:id},{service_interest:'Synthetic revised'}))).code,200);
  assert.equal((await call(leads.addNote,req(owner,{businessId:biz,leadId:id},{note:'Synthetic second'}))).code,200);
  const read=await call(leads.getLead,req(owner,{businessId:biz,leadId:id}));assert.equal(read.data.customer_id,customer.id);assert.equal(read.data.description,'Synthetic revised');assert.deepEqual(read.data.notes.map(n=>n.note),['Synthetic first','Synthetic second']);
  assert.equal((await call(leads.addNote,req(owner,{businessId:biz2,leadId:id},{note:'foreign'}))).code,404);
  assert.equal((await call(leads.getLead,req(owner,{businessId:biz2,leadId:id}))).code,404);
  const encrypted=(await q('SELECT id,note_ciphertext FROM business_lead_notes WHERE lead_id=$1 ORDER BY id',[id])).rows;
  assert.equal(encrypted.length,2);assert.ok(encrypted.every(n=>n.note_ciphertext.startsWith('v2.')));
  // Swapping a valid ciphertext within the same lead must fail authentication.
  await q('UPDATE business_lead_notes SET note_ciphertext=$1 WHERE id=$2',[encrypted[1].note_ciphertext,encrypted[0].id]);
  try {await assert.rejects(()=>call(leads.getLead,req(owner,{businessId:biz,leadId:id})),/authenticate|authentication|unsupported state/i);}
  finally {await q('UPDATE business_lead_notes SET note_ciphertext=$1 WHERE id=$2',[encrypted[0].note_ciphertext,encrypted[0].id]);}
  assert.deepEqual((await call(leads.getLead,req(owner,{businessId:biz,leadId:id}))).data.notes.map(n=>n.note),['Synthetic first','Synthetic second']);
 });
 await check('BR51',async()=>{
  const service=await one("INSERT INTO business_services(business_id,name) VALUES($1,'Synthetic service') RETURNING id",[biz]);
  const appt=await one("INSERT INTO business_appointments(business_id,service_id,customer_id,start_time,end_time,status) VALUES($1,$2,$3,NOW()-interval '2 days',NOW()-interval '1 day','completed') RETURNING id",[biz,service.id,customer.id]);
  const c=require('../controllers/businessReviewManagementController'),body={customer_id:customer.id,appointment_id:appt.id,channel:'email'};
  const first=await call(c.sendReviewRequest,req(owner,{businessId:biz},body)),again=await call(c.sendReviewRequest,req(owner,{businessId:biz},body));
  assert.equal(first.code,201);assert.equal(again.data.id,first.data.id);assert.equal(again.data.replayed,true);assert.equal(first.data.status,'pending');
  const list=await call(c.listReviewRequests,req(owner,{businessId:biz}));assert.equal(list.data.filter(r=>r.id===first.data.id).length,1);assert.equal(list.data[0].customer_id,customer.id);
 });
 await check('MR61',async()=>{
  const r=require('../routes/messages'),handler=route(r,'/report','post'),key=randomUUID();
  const conv=await one("INSERT INTO conversations(customer_id,helper_id) VALUES($1,$2) RETURNING id",[customer.id,helper.id]);
  const msg=await one("INSERT INTO messages(conversation_id,sender_id,content) VALUES($1,$2,'Synthetic report message') RETURNING id",[conv.id,helper.id]);const id=msg.id;
  const input=req(customer,{}, {reportedUserId:helper.id,contentType:'message',contentId:id,reason:'spam',description:'Synthetic moderation'});input.get=h=>h.toLowerCase()==='idempotency-key'?key:undefined;input.headers={'idempotency-key':key};
  const first=await call(handler,input),again=await call(handler,input);assert.equal(first.code,201);assert.equal(again.data.reportId,first.data.reportId);
  const row=await one('SELECT target_id,content_id FROM content_reports WHERE id=$1',[first.data.reportId]);assert.equal(row.target_id,id);assert.equal(row.content_id,id);
 });
 await check('MR62',async()=>{
  const c=require('../controllers/reportingController');for(const status of ['resolved','dismissed']){
   const report=await one("INSERT INTO job_user_reports(reporter_id,reported_user_id,reason,description) VALUES($1,$2,'other','Synthetic report') RETURNING id",[customer.id,helper.id]);
   const r=await call(c.updateReportStatus,req(admin,{reportId:report.id},{status,adminNotes:'Synthetic decision'}));assert.equal(r.code,200);const row=await one('SELECT * FROM job_user_reports WHERE id=$1',[report.id]);assert.equal(row.status,status);assert.equal(row.reviewed_by,admin.id);assert.ok(row.resolved_at);
   assert.equal(Number((await one('SELECT count(*) FROM enforcement_audit_log WHERE report_id=$1',[report.id])).count),1);
  }
  const bad=await one("INSERT INTO job_user_reports(reporter_id,reported_user_id,reason,description) VALUES($1,$2,'other','Synthetic rollback') RETURNING id",[customer.id,helper.id]);
  await q(`CREATE OR REPLACE FUNCTION fixture_reject_report_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Synthetic audit failure'; END $$; CREATE TRIGGER fixture_reject_report_audit BEFORE INSERT ON enforcement_audit_log FOR EACH ROW WHEN (NEW.report_id = ${Number(bad.id)}) EXECUTE FUNCTION fixture_reject_report_audit()`);
  try {const r=await call(c.updateReportStatus,req(admin,{reportId:bad.id},{status:'resolved'}));assert.equal(r.code,500);assert.equal((await one('SELECT status FROM job_user_reports WHERE id=$1',[bad.id])).status,'submitted');}
  finally {await q('DROP TRIGGER fixture_reject_report_audit ON enforcement_audit_log; DROP FUNCTION fixture_reject_report_audit()');}

 });
 await check('MR63',async()=>{
  const c=require('../controllers/userReportController');for(const status of ['resolved','dismissed']){
   const report=await one("INSERT INTO user_reports(reporter_id,reported_user_id,report_type,description) VALUES($1,$2,'other','Synthetic rental report') RETURNING id",[customer.id,helper.id]);
   const r=await call(c.adminUpdateReportStatus,req(admin,{reportId:report.id},{status,platformAction:'none'}));assert.equal(r.code,200);assert.equal(r.data.status,status);assert.ok(r.data.resolved_at);
  }
 });
 await check('LG51/LG52',async()=>{
  const c=require('../controllers/logisticsComplianceController'),a=require('../controllers/logisticsAdminController');
  const claim=await one("INSERT INTO logistics_claims(reference,claim_type,claimant_user_id,status,description) VALUES($1,'other',$2,'open','Synthetic claim') RETURNING id",[randomUUID(),customer.id]);
  const lane=await one("INSERT INTO logistics_lanes(code,name,origin_country,destination_country,risk_tier) VALUES($1,'Synthetic restricted lane','US','HT','restricted') RETURNING id",[randomUUID()]);
  const supplier=await one("INSERT INTO supplier_profiles(code,company_name,country) VALUES($1,'Synthetic supplier','US') RETURNING id",[randomUUID()]);
  const po=await one("INSERT INTO purchase_orders(reference,supplier_id,lane_id,buyer_user_id,status,qty_ordered,unit_cost_usd) VALUES($1,$2,$3,$4,'draft',1,10) RETURNING id",[randomUUID(),supplier.id,lane.id,customer.id]);
  const shipment=await one("INSERT INTO shipment_records(reference,purchase_order_id,lane_id,status,freight_option) VALUES($1,$2,$3,'customs_hold','air') RETURNING id",[randomUUID(),po.id,lane.id]);
  const queue=await call(c.listReviewQueue,req(admin));assert.ok(queue.data.data.openClaims.some(x=>x.id===claim.id));
  assert.ok(queue.data.data.shipmentsNeedingReview.some(x=>x.id===shipment.id));assert.ok(queue.data.data.restrictedPurchaseOrders.some(x=>x.id===po.id));
  const decision=await call(a.updateClaim,req(admin,{id:claim.id},{status:'rejected',resolution_notes:'Synthetic decision'}));assert.equal(decision.data.data.status,'rejected');assert.equal(decision.data.data.resolved_by,admin.id);assert.ok(decision.data.data.resolved_at);
  assert.equal((await call(a.updateClaim,req(admin,{id:claim.id},{status:'approved'}))).code,409);
 });
 await check('RV51',async()=>{
  const c=require('../controllers/reviewModerationController');const p=await one("INSERT INTO marketplace_products(name) VALUES('Synthetic product') RETURNING id");
  const order=await one("INSERT INTO marketplace_orders(customer_id,total_cents,subtotal_cents,status,created_at) VALUES($1,1000,1000,'completed',NOW()-interval '3 days') RETURNING id",[helper.id]);
  await q('INSERT INTO marketplace_order_items(order_id,product_id,quantity,unit_price_cents,total_price_cents) VALUES($1,$2,1,1000,1000)',[order.id,p.id]);
  const review=await one("INSERT INTO product_reviews(product_id,helper_id,rating,review_text) VALUES($1,$2,4,'Synthetic review content') RETURNING id",[p.id,helper.id]);
  const report=await one("INSERT INTO review_reports(review_id,reported_by,reason,review_type) VALUES($1,$2,'spam','product') RETURNING id",[review.id,customer.id]);
  const mine=await call(c.getMyReports,req(customer));assert.ok(mine.data.data.some(x=>String(x.id)===String(report.id)&&x.product_comment==='Synthetic review content'));
  const queue=await call(c.listReports,req(admin));assert.ok(queue.data.data.some(x=>String(x.id)===String(report.id)));
  const detail=await call(c.getReportDetail,req(admin,{reportId:report.id}));assert.equal(detail.code,200);
 });
 await check('RV52',async()=>{
  const c=require('../controllers/profileVisibilityController');await q("INSERT INTO helper_profiles(user_id,bio_short,profile_photo_url,hourly_rate_min) VALUES($1,'Long synthetic helper bio','https://example.invalid/photo',25) ON CONFLICT(user_id) DO NOTHING",[helper.id]);
  const brand=await one(`INSERT INTO restaurant_brands(name,slug,owner_user_id) VALUES('Fixture brand',$1,$2) RETURNING id`,[randomUUID(),owner.id]);
  const restaurant=await one(`INSERT INTO food_restaurants(business_id,owner_user_id,display_name,brand_id,description,logo_url) VALUES($1,$2,'Synthetic restaurant',$3,'Synthetic long description','https://example.invalid/logo') RETURNING id`,[biz,owner.id,brand.id]);
  for(const [type,id] of [['helper',helper.id],['business',biz],['restaurant',restaurant.id]]){const result=await call(c.getRestoreChecklist,req(admin,{type,id}));assert.equal(result.code,200);assert.ok(result.data.items.length);}
 });
 await check('MB51/MB52',async()=>{
  await q("INSERT INTO jobs(client_id,title,description,status) VALUES($1,'Synthetic own job','Synthetic description','published'),($2,'Synthetic external job','Synthetic description','published')",[customer.id,owner.id]);
  await q("INSERT INTO appointments(customer_id,helper_id,service_description,scheduled_start_time,scheduled_end_time) VALUES($1,$2,'Synthetic meeting',NOW()+interval '2 hours',NOW()+interval '3 hours')",[customer.id,helper.id]);
  const c=require('../controllers/mobileController'),r=await call(c.getFeed,req(customer));assert.equal(r.code,200);assert.ok(r.data.data.summary.open_jobs>=1);assert.ok(r.data.data.jobs.available.some(j=>j.title==='Synthetic external job'));assert.ok(r.data.data.appointments.some(a=>a.title==='Synthetic meeting'));assert.ok(!r.data.data.section_errors.length);
  const degraded=await fault(/SELECT j.id, j.title, j.status, j.category_name/,()=>call(c.getFeed,req(customer)));assert.ok(degraded.data.data.section_errors.includes('available_jobs'));assert.ok(degraded.data.data.appointments.some(a=>a.title==='Synthetic meeting'));
 });
 await check('LD52',async()=>{
  const c=require('../controllers/lifeDashboardController'),goals=[{title:'Fixture goal '+randomUUID(),tier:'short',is_completed:false},{title:'Fixture goal '+randomUUID(),tier:'long',is_completed:false}];
  for(let i=0;i<2;i++)assert.equal((await call(c.bulkUpsertGoals,req(customer,{}, {goals}))).code,200);
  goals[0].is_completed=true;await call(c.bulkUpsertGoals,req(customer,{}, {goals}));
  await call(c.bulkUpsertGoals,req(customer,{}, {goals:goals.map(g=>({...g,is_completed:false}))})); // late retry must not undo completion
  const rows=(await q('SELECT * FROM goals WHERE user_id=$1 AND title=ANY($2)',[customer.id,goals.map(g=>g.title)])).rows;assert.equal(rows.length,2);assert.equal(rows.find(g=>g.title===goals[0].title).is_completed,true);
 });
 await check('LD51/LD53',async()=>{
  const c=require('../controllers/lifeDashboardController'),summary=await call(c.getDashboardSummary,req(customer));assert.equal(summary.code,200);assert.ok(summary.data.activity.active_jobs_posted>=1);
  await q("INSERT INTO tool_rentals(user_id,name,is_available) VALUES($1,'Synthetic rent tool',true)",[helper.id]);
  const stats=await call(c.getCommunityStats,req(customer,{}, {},{view:'customer'}));assert.equal(stats.code,200);assert.ok(stats.data.tools_for_rent>=1);assert.notEqual(stats.data.products_for_sale,null);assert.ok(Array.isArray(stats.data.top_categories));
  const degraded=await fault(/SELECT COUNT\(\*\) AS tools_for_rent/,()=>call(c.getCommunityStats,req(customer,{}, {},{view:'customer'})));assert.equal(degraded.data.tools_for_rent,null);assert.notEqual(degraded.data.products_for_sale,null);
  const summaryMissing=await fault(/AS active_jobs_posted/,()=>call(c.getDashboardSummary,req(customer)));assert.equal(summaryMissing.code,503);assert.equal(summaryMissing.data.section,'activity');
 });
 await check('TX51/TX52',async()=>{
  await q("INSERT INTO business_expenses(business_id,category,description,amount_cents) VALUES($1,'materials','Synthetic expense',1250),($2,'materials','Synthetic expense EUR',3000)",[biz,biz2]);
  const job=await one("INSERT INTO jobs(client_id,assigned_helper_id,title,description,status) VALUES($1,$2,'Synthetic paid job','Synthetic report fixture','completed') RETURNING id",[customer.id,owner.id]);
  await q("INSERT INTO payments(job_id,payer_id,payee_id,amount,currency,status,released_at) VALUES($1,$2,$3,120.25,'usd','released',NOW())",[job.id,customer.id,owner.id]);
  await q("INSERT INTO business_invoices(user_id,business_id,invoice_number,client_name,status,total,amount_paid,currency_code,paid_at) VALUES($1,$2,$3,'Synthetic invoice recipient','paid',35.50,35.50,'EUR',NOW())",[owner.id,biz2,randomUUID()]);
  await q("INSERT INTO business_invoices(user_id,business_id,invoice_number,client_name,status,total,amount_paid,currency_code,paid_at) VALUES($1,$2,$3,'Synthetic invoice recipient','paid',99,99,'EUR',NOW()-interval '2 years')",[owner.id,biz2,randomUUID()]);
  const r=require('../routes/tax'),year=new Date().getUTCFullYear();const summary=await call(route(r,'/summary','get'),req(owner,{}, {},{year}));assert.equal(summary.code,200);
  assert.deepEqual(summary.data.currencies.map(x=>[x.currency_code,x.total_expense_cents,x.helper_earnings.gross_cents,x.business_revenue.revenue_cents,x.net_income_cents]).sort(),[['EUR',3000,0,3550,550],['USD',1250,12025,0,10775]]);assert.equal(summary.data.total_income_cents,undefined);
  const detail=await call(route(r,'/expenses','get'),req(owner,{}, {},{year}));assert.equal(detail.code,200);assert.equal(detail.data.expenses.length,2);assert.ok(detail.data.expenses.every(e=>e.business_name));
 });
 await check('RC51',async()=>{
  const c=require('../controllers/recommendationController');
  const renter=await user('customer');await q("UPDATE users SET referral_code=$1 WHERE id=$2",[randomUUID().slice(0,8),renter.id]);
  const tool=await one("INSERT INTO tool_rentals(user_id,name,category) VALUES($1,'Synthetic plumbing rental','plumbing') RETURNING id",[helper.id]);
  await q("INSERT INTO tool_rentals_bookings(tool_id,customer_id,owner_id,start_date,end_date,status,total_price) VALUES($1,$2,$3,CURRENT_DATE-2,CURRENT_DATE-1,'completed',10)",[tool.id,renter.id,helper.id]);
  const r=await call(c.getRecommendations,req(renter));assert.equal(r.code,200);assert.deepEqual(r.data.source_errors,[]);
  assert.ok(r.data.recommendations.some(x=>x.id==='guide:plumbing-next'));assert.ok(r.data.recommendations.some(x=>x.type==='activate_referral'));
  const degraded=await fault(/FROM tool_rentals_bookings tb JOIN/,()=>call(c.getRecommendations,req(renter)));
  assert.ok(degraded.data.source_errors.includes('recent_rentals'));assert.ok(!degraded.data.recommendations.some(x=>x.id==='guide:plumbing-next'));assert.ok(degraded.data.recommendations.some(x=>x.type==='activate_referral'));
 });
 await db.end();process.exitCode=failures?1:0;
})().catch(async e=>{console.error(e);await db.end();process.exitCode=1});
