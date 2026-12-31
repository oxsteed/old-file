'use strict';
// Native PostgreSQL only. Never run on an application database.
// Mandatory separate disposable suite: CREATE DATABASE fin_data_<hex> TEMPLATE <fully migrated fixture template>;
// run DATABASE_URL=postgres://oxsteed@127.0.0.1:PORT/fin_data_<hex> NODE_ENV=test node migrate.js,
// then the same environment node scripts/independentFinanceRegression.cjs. Drop this disposable DB afterwards.
// Do not point a shared Jest database at this script: it deliberately uses an isolated
// rollback trigger to force audit failure and leaves synthetic rows for inspection.
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const target=new URL(process.env.DATABASE_URL||'');
assert.equal(process.env.NODE_ENV,'test','Native data regression requires NODE_ENV=test');
assert.ok(['postgres:','postgresql:'].includes(target.protocol));
assert.ok(['127.0.0.1','localhost','[::1]'].includes(target.hostname));
assert.ok(/^\/fin_data_[a-f0-9]{16}$/.test(target.pathname));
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
 const owner=await user('customer'),customer=await user('customer'),helper=await user('helper');
 const biz=(await one("INSERT INTO businesses(user_id,business_name,currency_code) VALUES($1,'Fixture business','EUR') RETURNING id",[owner.id])).id;
 const rbc=require('../controllers/businessRecurringBillingController');
 await check('FIN001–004 recurring',async()=>{
   const r=await call(rbc.createRecurring,req(owner,{businessId:biz},{client_name:'Fixture',client_email:'fixture@example.invalid',description:'Synthetic',amount_cents:10000,frequency:'monthly',next_billing_date:'2027-01-31'}));
   assert.equal(r.code,201);assert.equal(r.data.currency_code,'EUR');const id=r.data.id;
   const params={businessId:biz,id};
   const updated=await call(rbc.updateRecurring,req(owner,params,{client_email:''}));assert.equal(updated.data.client_email,null);
   const first=await call(rbc.generateInvoice,req(owner,params,{billing_date:'2027-01-31'}));assert.equal(first.code,201);assert.equal(first.data.currency_code,'EUR');assert.equal(Number(first.data.total),100);
   const next=await one('SELECT next_billing_date::text AS due FROM business_recurring_billing WHERE id=$1',[id]);assert.equal(next.due,'2027-02-28');
   const replay=await call(rbc.generateInvoice,req(owner,params,{billing_date:'2027-01-31'}));assert.equal(replay.code,200);assert.equal(replay.data.id,first.data.id);
   const second=await call(rbc.generateInvoice,req(owner,params,{billing_date:'2027-02-28'}));assert.equal(second.code,201);
   assert.equal((await one('SELECT next_billing_date::text due FROM business_recurring_billing WHERE id=$1',[id])).due,'2027-03-31');
 });
 await check('FIN006–009 expenses and immutable currency',async()=>{
   const c=require('../controllers/businessExpensesController');const category=(await one("INSERT INTO business_expense_categories(business_id,name,base_category) VALUES($1,'Fixture custom','materials') RETURNING id",[biz])).id;
   const params={businessId:biz},body={category:'materials',custom_category_id:category,description:'Fixture expense',amount_cents:2500,expense_date:'2026-08-15'};
   const key=randomUUID();const input=()=>({...req(owner,params,body),businessRole:'owner',permissions:new Set(['*']),get:()=>key});
   const first=await call(c.createExpense,input()),replay=await call(c.createExpense,input());assert.equal(first.code,201);assert.equal(replay.code,200);assert.equal(replay.data.id,first.data.id);
   const altered=input();altered.body={...body,amount_cents:2600};assert.equal((await call(c.createExpense,altered)).code,409);
   const update=await call(c.updateExpense,{...req(owner,{businessId:biz,expenseId:first.data.id},{notes:'Synthetic updated'}),businessRole:'owner',permissions:new Set(['*'])});assert.equal(update.data.custom_category_id,category);
   await q("UPDATE businesses SET currency_code='USD' WHERE id=$1",[biz]);
   await q("INSERT INTO business_expenses(business_id,category,description,amount_cents,expense_date,approval_status) VALUES($1,'materials','Synthetic rejected',3000,'2026-08-15','rejected')",[biz]);
   const tax=require('../routes/tax');const detail=await call(route(tax,'/expenses','get'),req(owner,{}, {},{year:2026}));
   assert.ok(detail.data.expenses.some(x=>String(x.id)===String(first.data.id)&&x.currency_code==='EUR'));assert.ok(!detail.data.expenses.some(x=>x.description==='Synthetic rejected'));
 });
 await check('FIN014–015 Life batch',async()=>{
   const c=require('../controllers/lifeDashboardController');const entry={client_id:randomUUID(),source:'Synthetic',amount:10,type:'income',date:'2026-08-15'};
   const invalid={...entry,client_id:randomUUID(),date:''};
   assert.equal((await call(c.bulkUpsertExpenses,req(owner,{}, {money_entries:[entry,invalid]}))).code,400);
   assert.equal(Number((await one('SELECT count(*) FROM expenses WHERE user_id=$1',[owner.id])).count),0);
   assert.equal((await call(c.bulkUpsertExpenses,req(owner,{}, {money_entries:Array(501).fill(entry)}))).code,400);
   const ok=await call(c.bulkUpsertExpenses,req(owner,{}, {money_entries:[entry]}));assert.deepEqual(ok.data.client_ids,[entry.client_id]);
 });
 await check('FIN026–028,033 mobile sections and offline',async()=>{
   const c=require('../controllers/mobileController');const input={...req(owner,{businessId:biz}),permissions:new Set(['invoices.view','calendar.view_all','products.view'])};
   const result=await call(c.getBusinessMobileSummary,input);assert.equal(result.code,200);assert.ok(result.data.data.invoices.length>=2);assert.ok(!result.data.data.overview.sectionErrors.includes('invoices'));
   const restricted=await call(c.getBusinessMobileSummary,{...input,permissions:new Set()});assert.equal(restricted.data.data.invoices,null);assert.equal(restricted.data.data.overview.outstanding,null);
   const id=randomUUID(),action={clientId:id,type:'fixture',payload:{a:1}};
   assert.equal((await call(c.offlineSync,req(owner,{}, {actions:[action]}))).data.data.results[0].status,'queued');
   assert.equal((await call(c.offlineSync,req(owner,{}, {actions:[{...action,payload:{a:2}}]}))).data.data.results[0].status,'failed');
   const stored=await one('SELECT payload FROM mobile_offline_actions WHERE user_id=$1 AND client_action_id=$2',[owner.id,id]);assert.deepEqual(stored.payload,{a:1});
 });
 await check('FIN016–017 OFX precision and identity',async()=>{
   const {buildOfx}=require('../services/ofxExportService');const doc={id:'one',product:'oxsteed',currencyCode:'JPY',period:{from:'2026-01-01',to:'2026-01-31'},accountReference:'example',openingBalanceCents:0,closingBalanceCents:2500,transactions:[{id:'tx',date:'2026-01-05',creditCents:2500}]};
   const a=buildOfx(doc).content,b=buildOfx({...doc,id:'two'}).content;assert.match(a,/<TRNAMT>2500</);assert.equal(a.match(/<FITID>[^<]+/)[0],b.match(/<FITID>[^<]+/)[0]);
 });
 await check('FIN005 payer preview and FIN012 cost currency',async()=>{
   const job=(await one("INSERT INTO jobs(client_id,assigned_helper_id,title,description,status) VALUES($1,$2,'Fixture paid job','Fixture','completed') RETURNING id",[customer.id,owner.id])).id;
   await q("INSERT INTO payments(job_id,payer_id,payee_id,amount,currency,status,payment_hold_status,released_at) VALUES($1,$2,$3,25.25,'USD','captured','released','2026-08-10')",[job,customer.id,owner.id]);
   const tax=require('../routes/tax');const preview=await call(route(tax,'/1099-preview','get'),req(owner,{}, {},{year:2026}));assert.equal(preview.code,200);assert.ok(preview.data.payers.some(p=>p.currency_code==='USD'&&p.total_paid_cents===2525));
   await q("INSERT INTO business_invoices(user_id,business_id,invoice_number,client_name,status,total,amount_paid,currency_code,paid_at) VALUES($1,$2,$3,'Fixture','paid',100,100,'USD','2026-08-10')",[owner.id,biz,randomUUID()]);
   const report=await require('../services/businessOwner/performanceService').computeCosts(db,biz,'2026-08-01');assert.equal(report.mixed_currency,true);assert.equal(report.margin_cents,null);
 });
 await check('FIN023–025 synthetic approval gate only',async()=>{
   const dual=require('../services/dualApprovalService');dual.registerMoneyMovementExecutor('job_refund',async()=>({refundAttemptStatus:'pending',refundAttemptId:'fixture'}));
   const checker=(await user('admin')).id;
   const input={movementType:'job_refund',referenceKey:'job:'+randomUUID(),amountCents:1000,currencyCode:'USD',requestedBy:owner.id,idempotencyKey:randomUUID(),payload:{jobId:randomUUID(),reason:'Synthetic'}};
   const q1=await dual.requestMoneyMovementApproval(input);
   assert.equal((await dual.requestMoneyMovementApproval(input)).approval.id,q1.approval.id);
   await assert.rejects(()=>dual.requestMoneyMovementApproval({...input,payload:{...input.payload,reason:'changed'}}),e=>e.code==='money_movement_idempotency_conflict');
   await assert.rejects(()=>dual.requestMoneyMovementApproval({...input,idempotencyKey:randomUUID()}),e=>e.code==='customer_refund_already_open');
   const pending=await dual.decideMoneyMovementApproval({approvalId:q1.approval.id,approverId:checker,decision:'approve'});
   assert.equal(pending.approval.status,'approved');assert.equal(pending.executed,false);
 });
 await check('FIN029–031,034 review idempotency/validation',async()=>{
   const review=(await one("INSERT INTO business_reviews(business_id,customer_id,rating,testimonial) VALUES($1,$2,4,'Fixture review') RETURNING id",[biz,customer.id])).id;
   const key=randomUUID(),description='Fixture report details';
   const report=(await one("INSERT INTO review_reports(review_type,business_review_id,reported_by,reason,description,client_request_id,status) VALUES('business',$1,$2,'spam',$3,$4,'resolved') RETURNING id",[review,owner.id,description,key])).id;
   const c=require('../controllers/reviewModerationController'),input={...req(owner,{reviewId:review},{reason:'spam',description,reviewType:'business'}),get:()=>key};
   const replay=await call(c.reportReview,input);assert.equal(replay.code,200);assert.equal(replay.data.data.id,report);
   await assert.rejects(()=>call(c.reportReview,{...input,body:{...input.body,description:'Something different'}}),e=>e.code==='report_idempotency_conflict');
   await assert.rejects(()=>call(c.resolveReport,req(owner,{reportId:report},{decision:'upheld',actionType:'hidden'})),e=>e.code==='report_already_resolved');
   await assert.rejects(()=>call(c.resolveReport,req(owner,{reportId:report},{decision:'upheld'})),e=>e.code==='validation_failed');
 });
 await check('FIN018–021 atomic exports and archive search',async()=>{
   const svc=require('../services/statementExportService'),item={product:'business',businessId:biz,currencyCode:'USD',format:'csv',from:'2026-01-01',to:'2026-01-31'};
   const key=randomUUID();
   await assert.rejects(()=>svc.requestBulk(owner.id,[item,{...item,businessId:99999999}],key));
   assert.equal(Number((await one('SELECT count(*) FROM statement_export_jobs WHERE requested_by=$1',[owner.id])).count),0);
   await assert.rejects(()=>svc.requestBulk(owner.id,Array(9).fill(item),randomUUID()),e=>e.code==='statement_export_queue_full');
   assert.equal(Number((await one('SELECT count(*) FROM statement_export_jobs WHERE requested_by=$1',[owner.id])).count),0);
   const first=await svc.requestBulk(owner.id,[item,item],key),repeat=await svc.requestBulk(owner.id,[item,item],key);
   assert.deepEqual(first.jobs.map(j=>j.id),repeat.jobs.map(j=>j.id));
   for(let n=0;n<21;n++){const id=randomUUID(),day=String(n+1).padStart(2,'0'),date='2026-08-'+day;
     const doc={receivables:{movements:[{sourceHistoryId:n===0?'oldest-fixture-id':'newer-'+n,invoicedCents:n===0?'25':'100',recordedAt:date}]}};
     await q("INSERT INTO settlement_statement_documents(id,product,scope_business_id,currency_code,period_from,period_to,generated_at,document,content_hash) VALUES($1,'business',$2,'JPY',$3,$3,NOW(),$4,$5)",[id,biz,date,JSON.stringify(doc),'a'.repeat(64)]);
   }
   const search=require('../services/statementSearchService');
   const old=await search.searchStatements(owner.id,{product:'business',q:'oldest-fixture-id'});assert.equal(old.groups[0].results[0].entryId,'oldest-fixture-id');
   const byAmount=await search.searchStatements(owner.id,{product:'business',q:'25'});assert.equal(byAmount.groups[0].results[0].entryId,'oldest-fixture-id');
   assert.equal((await search.searchStatements(customer.id,{product:'business',q:'oldest-fixture-id'})).total,0);
 });
 await db.end();process.exitCode=failures?1:0;
})().catch(async e=>{console.error(e);await db.end();process.exitCode=1;});
