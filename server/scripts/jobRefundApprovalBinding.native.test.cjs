'use strict';
// Actual refund/executor SQL under native PG16 and a synthetic provider stub.
// Never loads the production db or provider client and uses socket-only fixture.
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const bin=process.env.JOB_REFUND_BINDING_NATIVE_PG_BIN,root=path.join(__dirname,'..');
const maker='00000000-0000-4000-8000-000000000111',checker='00000000-0000-4000-8000-000000000222',job='00000000-0000-4000-8000-000000000333';
const read=f=>fs.readFileSync(path.join(root,f),'utf8');
const mock=(file,exports)=>{const resolved=require.resolve(file);require.cache[resolved]={id:resolved,filename:resolved,loaded:true,exports};};
test('native approval binds exact payment/intent/currency/maker/attempt; worker retry and unsupported dispute fail closed',{skip:!bin,timeout:120000},async()=>{
 const {Client,Pool}=require('pg'),temp=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'refund-binding-'))),dir=path.join(temp,'db'),port=crypto.randomInt(54000,59000);
 fs.chmodSync(temp,0o700);let started=false,admin,pool;
 const run=(file,args)=>execFileSync(path.join(bin,file),args,{env:{PATH:'/usr/bin:/bin',LC_ALL:'C',HOME:temp},stdio:['ignore','pipe','pipe'],timeout:30000});
 try{
  run('initdb',['-D',dir,'-U','fixture_owner','-A','trust','--no-locale','--encoding=UTF8']);run('pg_ctl',['-D',dir,'-l',path.join(temp,'log'),'-o',`-h '' -k ${temp} -p ${port} -c max_connections=8 -c shared_buffers=16MB`,'-w','start']);started=true;
  admin=new Client({host:temp,port,user:'fixture_owner',database:'postgres'});await admin.connect();
  const {rows:[proof]}=await admin.query("SELECT current_setting('server_version_num')::int version,current_setting('data_directory') directory,inet_server_addr() address");a(proof.version>=160000&&proof.version<170000);a.equal(fs.realpathSync(proof.directory),fs.realpathSync(dir));a.equal(proof.address,null);
  await admin.query(`CREATE TABLE users(id uuid PRIMARY KEY);CREATE TABLE jobs(id uuid PRIMARY KEY);CREATE TABLE disputes(id bigint PRIMARY KEY,job_id uuid,status text);INSERT INTO users VALUES('${maker}'),('${checker}');INSERT INTO jobs VALUES('${job}');`);
  await admin.query(read('migrations/014_phase4_create_payments.sql'));
  await admin.query('ALTER TABLE payments ADD COLUMN stripe_account_id text;ALTER TABLE payments ADD COLUMN payment_hold_status text');
  await admin.query(read('migrations/597_payment_refund_reconciliation.sql'));await admin.query(read('migrations/772_payment_refund_void_kind.sql'));
  await admin.query('ALTER TABLE payment_refund_attempts ADD COLUMN impersonated_by uuid REFERENCES users(id) ON DELETE SET NULL');
  const stage=read('migrations/20261231171020_independent_fin_currency.sql');await admin.query(stage.slice(stage.indexOf('ALTER TABLE payment_refund_attempts')));
  await admin.query(read('migrations/865_money_movement_dual_approval.sql'));
  await admin.query('CREATE ROLE fixture_app LOGIN NOSUPERUSER; GRANT SELECT,INSERT,UPDATE ON payments,payment_refund_attempts,money_movement_approvals TO fixture_app;GRANT SELECT ON disputes TO fixture_app;GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO fixture_app');
  pool=new Pool({host:temp,port,user:'fixture_app',database:'postgres',max:4});
  a.equal((await pool.query('SELECT rolsuper FROM pg_roles WHERE rolname=current_user')).rows[0].rolsuper,false);
  const executors=new Map(),calls=[];let providerState='pending';
  const stripe={refunds:{create:async(params,opts)=>{calls.push({params,opts});return {id:'re_fixture',payment_intent:params.payment_intent,amount:params.amount,currency:'usd',status:providerState};},retrieve:async(id,opts)=>{calls.push({id,opts});return {id,payment_intent:'pi_fixture',amount:1000,currency:'usd',status:providerState};}}};
  mock('../db',pool);mock('../practice/stripeClient.js',{getStripeClient:()=>stripe});mock('../utils/logger',{debug(){},info(){},warn(){},error(){}});mock('../services/auditService',{logAdminAction:async()=>{}});mock('../services/notificationService',{sendNotification:async()=>{}});mock('../services/paymentRefundStateService',{verifiedChargeRefundTotal(){throw Error('not needed');}});
  mock('../services/dualApprovalService',{registerMoneyMovementExecutor:(name,fn)=>executors.set(name,fn),requestMoneyMovementApproval:async ({movementType,referenceKey,amountCents,currencyCode,requestedBy,idempotencyKey,payload})=>{const {rows:[approval]}=await pool.query('INSERT INTO money_movement_approvals(movement_type,reference_key,amount_cents,currency_code,requested_by,idempotency_key,payload) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *',[movementType,referenceKey,amountCents,currencyCode,requestedBy,idempotencyKey,payload]);return {queued:true,approval};}});
  const service=require('../services/paymentRefundService');require('../services/moneyMovementExecutors').registerMoneyMovementExecutors();
  const {rows:[payment]}=await admin.query('INSERT INTO payments(job_id,payer_id,payee_id,amount,currency,status,stripe_payment_intent_id,stripe_account_id) VALUES($1,$2,$3,50,\'usd\',\'captured\',\'pi_fixture\',\'acct_fixture\') RETURNING *',[job,maker,checker]);
  const payload={paymentId:payment.id,jobId:job,amountCents:1000,reason:'Fixture',requestId:'request-fixture-1',makerAdminId:maker};
  const requested=await service.processPaymentRefund({paymentId:payment.id,requestedAmountCents:1000,reason:'Fixture',actorUserId:maker,requestId:payload.requestId,dualApproval:{movementType:'job_refund',referenceKey:`job:${job}`,requestedBy:maker,idempotencyKey:'approval-fixture-1',payload}});
  const approval=requested.dualApproval.approval,call=(ap=approval,p=approval.payload,actor=checker)=>executors.get('job_refund')({approval:ap,payload:p,approverId:actor});
  a.equal(calls.length,0);a.deepEqual(approval.payload.paymentIdentity,service.paymentIdentitySnapshot(payment));
  for(const bad of [{...approval,currency_code:'EUR'},{...approval,reference_key:'payment:999'},{...approval,amount_cents:'1001'},{...approval,id:'999'}])await a.rejects(call(bad),{code:'refund_approval_mismatch'});
  await a.rejects(call(approval,{...approval.payload,makerAdminId:checker}),{code:'refund_approval_mismatch'});
  await a.rejects(call(approval,approval.payload,maker),{code:'refund_approval_mismatch'});
  await admin.query("UPDATE payments SET currency='eur' WHERE id=$1",[payment.id]);await a.rejects(call(),{code:'refund_approval_mismatch'});
  await admin.query("UPDATE payments SET currency='usd',stripe_payment_intent_id='pi_replaced' WHERE id=$1",[payment.id]);await a.rejects(call(),{code:'refund_approval_mismatch'});
  await admin.query("UPDATE payments SET stripe_payment_intent_id='pi_fixture',stripe_account_id='acct_replaced' WHERE id=$1",[payment.id]);await a.rejects(call(),{code:'refund_approval_mismatch'});
  await admin.query("UPDATE payments SET stripe_account_id='acct_fixture' WHERE id=$1",[payment.id]);
  await a.rejects(service.processPaymentRefund({paymentId:payment.id,requestedAmountCents:1000,requestId:payload.requestId,actorUserId:maker,skipDualApproval:true}),{code:'refund_approval_mismatch'});
  a.equal(calls.length,0);
  const first=await call();a.equal(first.refundAttemptStatus,'pending');a.equal(calls.length,1);a.equal(calls[0].params.amount,1000);a.equal(calls[0].opts.stripeAccount,'acct_fixture');
  const {rows:[attempt]}=await admin.query('SELECT * FROM payment_refund_attempts WHERE id=$1',[first.refundAttemptId]);a.equal(String(attempt.movement_approval_id),String(approval.id));a(attempt.execution_authorized_at);
  await a.rejects(call({...approval,id:'777'}),{code:'refund_approval_mismatch'});a.equal(calls.length,1);
  await a.rejects(service.reconcilePaymentRefundAttempt({payment,attempt}),{code:'refund_approval_mismatch'});a.equal(calls.length,1);
  // Actual checker decision SQL: a crashed outer approval may still be
  // pending, but its durable authorized attempt cannot now be rejected.
  delete require.cache[require.resolve('../services/dualApprovalService')];
  const realDual=require('../services/dualApprovalService');
  await a.rejects(realDual.decideMoneyMovementApproval({approvalId:approval.id,approverId:checker,decision:'reject'}),{code:'refund_approval_reconciliation_required'});
  a.equal((await admin.query('SELECT status FROM money_movement_approvals WHERE id=$1',[approval.id])).rows[0].status,'pending');
  const {rows:[ordinary]}=await admin.query('INSERT INTO money_movement_approvals(movement_type,reference_key,amount_cents,currency_code,requested_by,idempotency_key,payload) VALUES($1,$2,1000,$3,$4,$5,$6) RETURNING id',['job_refund',`job:${job}`,'USD',maker,'unexecuted-fixture',{}]);
  a.equal((await realDual.decideMoneyMovementApproval({approvalId:ordinary.id,approverId:checker,decision:'reject'})).approval.status,'rejected');

  await admin.query("UPDATE money_movement_approvals SET status='approved',decided_by=$2,result=$3 WHERE id=$1",[approval.id,checker,first]);
  await admin.query("UPDATE payments SET stripe_payment_intent_id='pi_replaced' WHERE id=$1",[payment.id]);await a.rejects(service.reconcilePaymentRefundAttempt({payment,attempt}),{code:'refund_approval_mismatch'});a.equal(calls.length,1);
  await admin.query("UPDATE payments SET stripe_payment_intent_id='pi_fixture' WHERE id=$1",[payment.id]);providerState='failed';
  const failed=await service.reconcilePaymentRefundAttempt({payment,attempt});a.equal(failed.attempt.status,'failed');a.equal(calls.length,2);
  const again=await service.reconcilePaymentRefundAttempt({payment,attempt:failed.attempt});a.equal(again.attempt.status,'failed');a.equal(calls.length,2);
  // Actual worker SQL handles a crash between terminal attempt commit and
  // approval result update, without issuing another provider call.
  mock('../jobs/jobLockingService',{withFencedJobLock:async(_name,fn)=>fn({db:pool,assertActive(){}})});
  mock('../services/reconciliationExceptions',{recordException:async()=>{}});
  await admin.query("UPDATE payment_refund_attempts SET updated_at=NOW()-INTERVAL '1 minute' WHERE id=$1",[attempt.id]);
  const worker=await require('../jobs/paymentRefundReconciliation').runPaymentRefundReconciliation();
  a.equal(worker.settled,1);a.equal(calls.length,2);
  a.equal((await admin.query('SELECT status FROM money_movement_approvals WHERE id=$1',[approval.id])).rows[0].status,'failed');

  await a.rejects(executors.get('dispute_refund')({payload:{disputeId:1,paymentId:payment.id},approverId:checker}),{code:'dispute_refund_reconciliation_unavailable'});a.equal(calls.length,2);
  a.equal((await admin.query('SELECT count(*)::int n FROM payment_refund_attempts')).rows[0].n,1);
 }finally{if(pool)await pool.end();if(admin)await admin.end();if(started)run('pg_ctl',['-D',dir,'-m','fast','-w','stop']);fs.rmSync(temp,{recursive:true,force:true});}
});
