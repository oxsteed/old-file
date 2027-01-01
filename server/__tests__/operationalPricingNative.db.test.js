'use strict';
jest.unmock('pg');jest.unmock('../db');jest.unmock('../utils/transaction');
const id=()=>require('node:crypto').randomUUID();
const raw=process.env.OPERATIONAL_PRICING_TEST_DB_URL;
if(raw){const u=new URL(raw);if(process.env.NODE_ENV!=='test'||!['127.0.0.1','localhost','[::1]'].includes(u.hostname)||u.pathname!=='/operational_pricing_test'||u.search||u.hash)throw Error('Explicit isolated operational_pricing_test required');process.env.DATABASE_URL=raw;}
else if(process.env.OPERATIONAL_PRICING_REQUIRE_DB_TESTS==='true')throw Error('Operational pricing native fixture required');
(raw?test:test.skip)('native migrated database enforces independent review, competing checker, exact intervals and immutable price snapshots',async()=>{
 const pool=require('../db'),p=require('../pricing/operationalPolicies'),old=process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED;
 async function user(role){const actor=id();await pool.query("INSERT INTO users(id,role,is_active,id_verified,terms_accepted,terms_accepted_at,terms_version,didit_status,didit_verified_at,email,password_hash,first_name,last_name) VALUES($1,$2::user_role,true,true,true,NOW(),'synthetic','verified',NOW(),$3,'synthetic-unusable','Fixture','Pricing')",[actor,role,actor+'@example.invalid']);return actor;}
 try{
  const maker=await user('super_admin'),checker=await user('super_admin'),other=await user('super_admin');
  const key='qr_export',values={...p.getSpec(key).defaults,svg:350};
  delete process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED;
  const d=await p.draft(pool,maker,{requestId:id(),policyKey:key,values,effectiveFrom:null});
  await expect(p.approve(pool,maker,{requestId:id(),confirmed:true},d.id)).rejects.toMatchObject({status:403});
  const decisions=await Promise.allSettled([p.approve(pool,checker,{requestId:id(),confirmed:true},d.id),p.approve(pool,other,{requestId:id(),confirmed:true},d.id)]);
  expect(decisions.filter(x=>x.status==='fulfilled')).toHaveLength(1);
  expect(decisions.filter(x=>x.status==='rejected')).toHaveLength(1);
  expect(await p.loadOperationalPolicy(pool,key)).toMatchObject({source:'legacy',version:0,values:{svg:100}});
  process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED='true';
  expect(await p.loadOperationalPolicy(pool,key)).toMatchObject({source:'reviewed',version:1,values:{svg:350}});
  const d2=await p.draft(pool,maker,{requestId:id(),policyKey:key,values:{...values,svg:400},effectiveFrom:new Date(Date.now()+3600000).toISOString()});
  const reviewed=await p.approve(pool,checker,{requestId:id(),confirmed:true},d2.id);
  expect(reviewed.status).toBe('active');
  expect(await p.loadOperationalPolicy(pool,key)).toMatchObject({version:1,values:{svg:350}});
  await expect(pool.query("UPDATE pricing_operational_policies SET terms='{}' WHERE id=$1",[d.id])).rejects.toMatchObject({code:'23514'});
  await expect(pool.query('DELETE FROM pricing_operational_policies WHERE id=$1',[d.id])).rejects.toMatchObject({code:'23514'});
  const job='job_cancellation',j=await p.draft(pool,maker,{requestId:id(),policyKey:job,values:p.getSpec(job).defaults,effectiveFrom:null});
  expect(await p.approve(pool,checker,{requestId:id(),confirmed:true},j.id)).toMatchObject({status:'reviewed',effectiveFrom:null});
  expect(await p.loadOperationalPolicy(pool,job)).toMatchObject({version:0,source:'legacy'});
  const cols=(await pool.query("SELECT table_name,column_name FROM information_schema.columns WHERE table_schema='public' AND ((table_name='marketplace_orders' AND column_name='shipping_policy_version') OR (table_name='qr_export_purchases' AND column_name='checkout_attempt_id') OR (table_name='restaurant_credit_funding_submissions' AND column_name='funding_quote_id') OR (table_name='restaurant_credit_funding_quotes' AND column_name='pricing_policy_version'))")).rows;
  expect(cols).toHaveLength(4);
 }finally{if(old===undefined)delete process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED;else process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED=old;await pool.end();}
},120000);
