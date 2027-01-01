'use strict';
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const id=()=>crypto.randomUUID();
let mockDb;
jest.mock('../db',()=>({query:(...args)=>mockDb.query(...args)}));
jest.mock('../utils/transaction',()=>({withTransaction:(_pool,fn)=>mockDb.transaction(fn)}));
jest.mock('../services/restaurantCreditOwnerNotices',()=>({notifyRestaurantOwner:jest.fn().mockResolvedValue({sent:true})}));
const reserve=require('../services/restaurantCreditReserveService'),funding=require('../services/restaurantCreditFundingService');
const pricing=require('../pricing/restaurantReservePricing');
const PGLITE=process.env.PGLITE_MODULE;
test('exact reserve fee calculation, current expected terms and legacy currency boundaries',async()=>{
 expect(pricing.compute(1020,250)).toEqual({feeCents:26,issuableCents:994});
 expect(()=>pricing.verifyExpected({pricingPolicyVersion:3,feeCents:10,issuableCents:990},null,true)).toThrow();
 expect(()=>pricing.quote(999,{source:'reviewed',minPurchaseMinor:1000,maxPurchaseMinor:10000,feeBps:200,currencyCode:'USD',version:1})).toThrow();
 expect(pricing.stored({amount_cents:1000,currency_code:'HTG'})).toMatchObject({pricingPolicyVersion:0,feeCents:25,issuableCents:975});
 expect((await pricing.terms(null,'HTG')).source).toBe('legacy');
});
(PGLITE?test:test.skip)('exact migrated reviewed card and manual funding quotes retain prior policy, no currency mixing or premature credit',async()=>{
 mockDb=new(require(PGLITE).PGlite)();const old=process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED;
 try{
  await mockDb.exec(`CREATE TABLE food_restaurants(id bigint PRIMARY KEY,address_country text,currency_code text,display_name text);
  INSERT INTO food_restaurants VALUES(1,'HT','USD','Synthetic manual'),(2,'US','USD','Synthetic card');
  CREATE TABLE payment_country_policies(country_code text PRIMARY KEY,stripe_rail_enabled boolean);
  INSERT INTO payment_country_policies VALUES('HT',false),('US',true);
  CREATE TABLE oxsteed_funding_instructions(id int,country_code text,currency_code text,instructions text,is_active bool);
  INSERT INTO oxsteed_funding_instructions VALUES(1,'HT','USD','Synthetic test only',true);
  CREATE TABLE restaurant_credit_approvals(restaurant_id bigint PRIMARY KEY,status text,funding_status text,funding_method text,funded_at timestamptz,updated_at timestamptz);
  INSERT INTO restaurant_credit_approvals(restaurant_id,status,funding_status) VALUES(1,'approved','pending');
  CREATE TABLE restaurant_credit_reserve_purchases(id bigserial PRIMARY KEY,restaurant_id bigint NOT NULL,amount_cents bigint NOT NULL,fee_cents bigint NOT NULL,issuable_cents bigint NOT NULL,currency_code varchar(3),status text,idempotency_key text,initiated_by uuid,stripe_payment_intent_id text,confirmed_at timestamptz,updated_at timestamptz,UNIQUE(restaurant_id,idempotency_key));
  CREATE TABLE restaurant_credit_funding_submissions(id bigserial PRIMARY KEY,restaurant_id bigint NOT NULL,amount_cents bigint NOT NULL,currency_code char(3),proof_submitted_by uuid,proof_url text,proof_storage_key text,proof_content_hash text,reference text,note text,status text,idempotency_key text,verified_by_user_id uuid,verified_at timestamptz,updated_at timestamptz,created_at timestamptz DEFAULT clock_timestamp(),UNIQUE(restaurant_id,idempotency_key));
  CREATE TABLE restaurant_credit_reserves(restaurant_id bigint PRIMARY KEY,balance_cents bigint,currency_code text,lifetime_purchased_cents bigint,lifetime_issued_cents bigint,updated_at timestamptz);
  CREATE TABLE restaurant_credit_reserve_ledger(id bigserial PRIMARY KEY,restaurant_id bigint,amount_cents bigint,balance_after_cents bigint,reference_type text,reference_id text,stripe_payment_intent_id text);
  `);
  for(const file of ['20270101014500_operational_pricing_policies.sql','20270101014540_restaurant_reserve_pricing_snapshots.sql'])
   await mockDb.exec(fs.readFileSync(path.join(__dirname,'../migrations',file),'utf8'));
  const maker=id(),checker=id(),operator=id();
  async function publish(version,feeBps){
   const first=await mockDb.query("INSERT INTO pricing_operational_policies(policy_key,revision,terms,request_id,created_by) VALUES('restaurant_reserve',$1,$2,$3,$4) RETURNING id",[version,JSON.stringify({feeBps,minPurchaseMinor:1000,maxPurchaseMinor:1000000}),id(),maker]);
   if(version>1)await mockDb.query("UPDATE pricing_operational_policies SET status='superseded',effective_to=clock_timestamp() WHERE revision=$1",[version-1]);
   await mockDb.query("UPDATE pricing_operational_policies SET status='active',approved_by=$2,approved_at=clock_timestamp(),approval_request_id=$3,effective_from=clock_timestamp() WHERE id=$1",[first.rows[0].id,checker,id()]);
  }
  await publish(1,300);process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED='true';
  const expectedPricing={pricingPolicyVersion:1,feeCents:300,issuableCents:9700};
  const args={restaurantId:1,operatorUserId:operator,amountCents:10000,requestId:id(),expectedPricing};
  const q=await funding.createManualFundingQuote(args);
  expect(q).toMatchObject({amountCents:10000,...expectedPricing});
  expect(await funding.createManualFundingQuote(args)).toMatchObject({id:q.id});
  const provider={paymentIntents:{create:jest.fn().mockResolvedValue({id:'pi_synthetic',client_secret:'synthetic'}),retrieve:jest.fn().mockResolvedValue({id:'pi_synthetic',client_secret:'synthetic',amount:10000,currency:'usd',status:'succeeded'})}};
  const cardArgs={restaurantId:2,operatorUserId:operator,amountCents:10000,currencyCode:'USD',idempotencyKey:'exact',expectedPricing,getStripe:()=>provider};
  const card=await reserve.createReservePurchase(cardArgs);expect(card).toMatchObject({feeCents:300,issuableCents:9700,purchase:{pricing_policy_version:1}});
  expect((await mockDb.query('SELECT count(*)::int AS n FROM restaurant_credit_reserves')).rows[0].n).toBe(0);
  await publish(2,500);
  expect(await reserve.createReservePurchase(cardArgs)).toMatchObject({feeCents:300,issuableCents:9700,replayed:true});
  expect(provider.paymentIntents.create).toHaveBeenCalledTimes(1);
  await expect(reserve.createReservePurchase({...cardArgs,idempotencyKey:'new'})).rejects.toMatchObject({status:409});
  await reserve.confirmReservePurchase({restaurantId:2,purchaseId:card.purchase.id,getStripe:()=>provider});
  const proof={restaurantId:1,operatorUserId:operator,amountCents:10000,currencyCode:'USD',reference:'SYNTHETIC',idempotencyKey:'proof',fundingQuoteId:q.id};
  await expect(funding.submitManualFundingProof({...proof,fundingQuoteId:null})).rejects.toMatchObject({status:409});
  await expect(funding.submitManualFundingProof({...proof,fundingQuoteId:null,currencyCode:'HTG'})).rejects.toMatchObject({code:'credit_funding_currency_invalid'});
  await expect(funding.submitManualFundingProof({...proof,amountCents:10001})).rejects.toMatchObject({status:409});
  const s=await funding.submitManualFundingProof(proof);
  expect(s).toMatchObject({feeCents:300,issuableCents:9700,pricingPolicyVersion:1,fundingQuoteId:q.id,status:'pending'});
  expect(await funding.submitManualFundingProof(proof)).toMatchObject({id:s.id});
  await expect(funding.submitManualFundingProof({...proof,idempotencyKey:'duplicate'})).rejects.toMatchObject({status:409});
  const verify={submissionId:s.id,adminUserId:checker,makerAdminId:maker,approve:true,expectedAmountCents:10000,expectedRestaurantId:1,expectedCurrencyCode:'USD',expectedFundingQuoteId:q.id,expectedFeeCents:300,expectedIssuableCents:9700};
  await expect(funding.verifyManualFunding(verify)).rejects.toMatchObject({status:409});
  await expect(funding.verifyManualFunding({...verify,reviewedTransferAt:new Date(q.expiresAt).toISOString()})).rejects.toMatchObject({status:409});
  await expect(mockDb.query('UPDATE restaurant_credit_funding_submissions SET fee_cents=500,issuable_cents=9500 WHERE id=$1',[s.id])).rejects.toThrow();
  const time=new Date(new Date(q.createdAt).getTime()+1).toISOString();
  const final=await funding.verifyManualFunding({...verify,reviewedTransferAt:time});
  expect(final).toMatchObject({feeCents:300,issuableCents:9700,reserve:{balanceCents:9700}});
  expect((await mockDb.query('SELECT balance_cents FROM restaurant_credit_reserves ORDER BY restaurant_id')).rows.map(r=>Number(r.balance_cents))).toEqual([9700,9700]);
  expect((await mockDb.query('SELECT count(*)::int n FROM restaurant_credit_reserve_ledger')).rows[0].n).toBe(2);
 }finally{if(old===undefined)delete process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED;else process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED=old;await mockDb.close();}
},60000);
