'use strict';
// Real disposable PostgreSQL; no user, wallet, financial transaction or provider.
jest.unmock('pg');jest.unmock('../db');jest.unmock('../utils/transaction');
jest.mock('../services/stepupChallengeService',()=>({...jest.requireActual('../services/stepupChallengeService'),verifyStepupChallenge:jest.fn().mockResolvedValue({verified:true})}));
const crypto=require('node:crypto');
const raw=process.env.CREDIT_FEE_PRICING_TEST_DB_URL||'';
if(raw){const u=new URL(raw);if(process.env.NODE_ENV!=='test'||!['127.0.0.1','localhost','::1','[::1]'].includes(u.hostname)||!['postgres:','postgresql:'].includes(u.protocol)||u.pathname!=='/credit_fee_pricing_test'||u.search||u.hash)
 throw Error('Explicit isolated credit_fee_pricing_test database required');process.env.DATABASE_URL=raw;
}else if(process.env.CREDIT_FEE_PRICING_REQUIRE_DB_TESTS==='true')throw Error('Required Credit fee pricing test DB is absent');
process.env.OXSTEED_CREDIT_SUPPORTED_CURRENCIES='USD,HTG,JPY';
process.env.OXSTEED_CREDIT_ALLOW_CUSTOMER_TRANSFERS='true';
const native=raw?describe:describe.skip;
native('Native Credit new currency fee pricing',()=>{
 jest.setTimeout(120000);
 let pool,service,pending,credit,maker,checker,sender,recipient;const draft={create:true,operationType:'transfer',currencyCode:'HTG',expectedVersion:'absent',fixedCents:25,percentageBps:100,minFeeCents:0,maxFeeCents:500,isActive:false,amountCents:5000};
 async function user(role){const id=crypto.randomUUID();await pool.query(`INSERT INTO users(id,role,is_active,id_verified,terms_accepted,terms_accepted_at,terms_version,didit_status,didit_verified_at,email,password_hash,first_name,last_name)
 VALUES($1,$2::user_role,true,true,true,NOW(),'synthetic','verified',NOW(),$3,'synthetic-unusable','Fixture','Pricing')`,[id,role,id+'@example.invalid']);return id;}
 beforeAll(async()=>{pool=require('../db');service=require('../services/oxsteedCreditFeeScheduleService');pending=require('../services/oxsteedCreditPendingActionService');credit=require('../services/oxsteedCreditService');
 await pool.query("INSERT INTO feature_flags(key,is_enabled) VALUES('oxsteed_credit_enabled',true) ON CONFLICT(key) DO UPDATE SET is_enabled=true");
 maker=await user('super_admin');checker=await user('super_admin');sender=await user('customer');recipient=await user('customer');
 for(const id of [sender,recipient])await pool.query("INSERT INTO oxsteed_credit_sanctions_screenings(subject_type,subject_id,provider,result,payload_hash) VALUES('customer',$1,'manual_review','clear',$2)",[id,'fixture-'+id]);
 expect((await service.listFeeSchedule()).filter(r=>r.currency_code==='HTG'&&r.operation_type==='transfer')).toHaveLength(0);});
 afterAll(async()=>{await pool?.end();});
 async function tx(fn){const client=await pool.connect();try{await client.query('BEGIN');const result=await fn(client);await client.query('COMMIT');return result;}catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}}
 const approve=(action,actor=checker)=>pending.decidePendingAction({actionId:action.id,decidedBy:actor,decision:'approve',stepupChallengeId:'synthetic-checker-challenge',stepupCode:'123456'});
 const propose=async(payload)=> (await pending.requestPendingAction({actionType:'credit_fee_schedule_update',payload:{...payload,reason:'Synthetic pricing test'},requestedBy:maker,idempotencyKey:'native-fee-'+crypto.randomUUID()})).pendingAction;
 test('read-only preview, distinct native checker race, no default charge, exact stale fee refusal and replay',async()=>{
  expect(await service.previewNewFeeChange(pool,draft)).toMatchObject({amountCents:5000,proposedFeeCents:75,effectiveAfterApprovalCents:0,current:{source:'none',feeCents:0}});
  expect((await service.listFeeSchedule()).filter(r=>r.currency_code==='HTG'&&r.operation_type==='transfer')).toHaveLength(0);
  await expect(service.prepareNewFeeChange(pool,{...draft,currencyCode:'EUR'})).rejects.toMatchObject({code:'credit_currency_not_supported'});
  await expect(service.prepareNewFeeChange(pool,{...draft,operationType:'top_up'})).rejects.toMatchObject({code:'credit_fee_operation_invalid'});
  const [first,second]=await Promise.all([propose(draft),propose(draft)]);
  expect(first.status).toBe('pending');expect(second.status).toBe('pending');
  expect((await service.listFeeSchedule()).filter(r=>r.currency_code==='HTG'&&r.operation_type==='transfer')).toHaveLength(0);
  await expect(approve(first,maker)).rejects.toMatchObject({code:'credit_self_approval_forbidden'});
  const results=await Promise.allSettled([approve(first),approve(second)]);
  expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
  expect(results.find(r=>r.status==='rejected').reason.code).toBe('credit_fee_schedule_changed');
  const rows=(await service.listFeeSchedule()).filter(r=>r.currency_code==='HTG'&&r.operation_type==='transfer');
  expect(rows).toHaveLength(1);const row=rows[0];
  expect(row).toMatchObject({operation_type:'transfer',currency_code:'HTG',is_active:false});
  const reviewed=await service.quoteFee({operationType:'transfer',currencyCode:'HTG',amountCents:5000});
  expect(reviewed).toMatchObject({feeCents:0,source:'none'});
  await approve(await propose({id:row.id,expectedVersion:service.feeVersion(row),isActive:true}));
  expect(await service.quoteFee({operationType:'transfer',currencyCode:'HTG',amountCents:5000})).toMatchObject({feeCents:75,source:'schedule',scheduleId:row.id});
  await expect(service.prepareNewFeeChange(pool,draft)).rejects.toMatchObject({code:'credit_fee_schedule_changed'});
  await expect(tx(c=>service.updateFeeScheduleRow(c,{id:row.id,expectedVersion:service.feeVersion(row),fixedCents:30}))).rejects.toMatchObject({code:'credit_fee_schedule_changed'});
  const wallets=await tx(async c=>{
   const s=await credit.ensureAccount(c,{accountType:'customer_wallet',customerId:sender,currencyCode:'HTG'});
   const r=await credit.ensureAccount(c,{accountType:'customer_wallet',customerId:recipient,currencyCode:'HTG'});
   const treasury=await credit.ensureAccount(c,{accountType:'platform_treasury',currencyCode:'HTG'});
   await credit.postJournalTransaction(c,{transactionType:'load',debitAccountId:treasury.id,creditAccountId:s.id,amountCents:50000,currencyCode:'HTG',idempotencyKey:'native-fee-fund',actorType:'admin',actorUserId:maker,reason:'synthetic test',description:'Synthetic isolated test funding',referenceType:'test',referenceId:sender});
   return {s:s.id,r:r.id};
  });
  const balances=async()=>Object.fromEntries((await pool.query('SELECT id::text,balance_cents::text FROM oxsteed_credit_accounts WHERE id=ANY($1::bigint[])',[[wallets.s,wallets.r]])).rows.map(r=>[r.id,Number(r.balance_cents)]));
  const before=await balances(),args={senderCustomerId:sender,recipientCustomerId:recipient,currencyCode:'HTG',amountCents:5000,actorUserId:sender,idempotencyKey:'native-fee-transfer'};
  await expect(tx(c=>credit.transferCreditInTransaction(c,{...args,expectedFeeCents:reviewed.feeCents}))).rejects.toMatchObject({code:'credit_fee_quote_changed'});
  expect(await balances()).toEqual(before);
  const posted=await tx(c=>credit.transferCreditInTransaction(c,{...args,expectedFeeCents:75}));
  expect(posted.feeCents).toBe(75);const after=await balances();
  expect(after[wallets.s]).toBe(before[wallets.s]-5075);expect(after[wallets.r]).toBe(before[wallets.r]+5000);
  const now=(await service.listFeeSchedule()).find(r=>r.id===row.id);
  await approve(await propose({id:row.id,expectedVersion:service.feeVersion(now),fixedCents:50}));
  expect((await service.quoteFee({operationType:'transfer',currencyCode:'HTG',amountCents:5000})).feeCents).toBe(100);
  const replay=await tx(c=>credit.transferCreditInTransaction(c,{...args,expectedFeeCents:75}));
  expect(replay.transaction.id).toBe(posted.transaction.id);expect(await balances()).toEqual(after);
 });
});
