'use strict';
const spec=require('../pricing/operationalPolicySpecs/job_cancellation');
const schedule=require('../services/cancellationFeeSchedule');
const input=(currency,amountMinor,hoursBeforeStart)=>({currency,amountMinor,hoursBeforeStart});
const calculate=(values,terms,version=0)=>spec.preview(values,terms,version);

test('planning-only defaults equal historical post-effective cap and tier arithmetic without invented provider costs',()=>{
 expect(spec.planningOnly).toBe(true);
 expect(spec.preview(spec.defaults,input('USD',40000,1)).policyVersion).toBeNull();
 for(const [currency,cap] of Object.entries(schedule.FEE_CAP_MINOR_BY_CURRENCY)){
  expect(spec.defaults['cap_'+currency]).toBe(cap);
 }
 const at=Date.parse(schedule.EFFECTIVE_AT)+1000;
 for(const [currency,amount] of [['USD',40000],['HTG',50000000],['JPY',1000000],['KWD',1000000]]){
  for(const hours of [null,72,71.9,24,23.9,0,-1]){
   const historical=schedule.computeCancellationFee({bid:{amount_cents:amount,currency_code:currency},hoursBeforeStart:hours,nowMs:at});
   const proposed=calculate(spec.defaults,input(currency,amount,hours),1);
   expect(proposed).toMatchObject({mode:'planning_only',activationAllowed:false,collectionAvailable:false,policyVersion:1,feeCapMinor:historical.feeCapCents,hypotheticalFeeMinor:historical.feeToPay,actualProviderCostMinor:null,actualHelperNetMinor:null,actualFeeMinor:null});
  }
 }
 const usd=calculate(spec.defaults,input('USD',40000,1));
 expect(usd.platformRateBps).toBe(710);expect(usd.hypotheticalPlatformShareMinor).toBe(284);
 expect(calculate(spec.defaults,input('JPY',40000,1)).hypotheticalPlatformShareMinor).toBeNull();
});
test('editable currency and timing terms are exact, bounded, monotonic and zero is explicit',()=>{
 const values={...spec.defaults,capRateBps:1250,cap_USD:2500,cap_JPY:0,earlyHours:100,lateHours:12,earlyRateBps:1000,middleRateBps:6000,lateRateBps:9000};
 expect(spec.validate(values)).toEqual(values);
 expect(calculate(values,input('USD',40000,100),2)).toMatchObject({feeCapMinor:2500,tier:'early',hypotheticalFeeMinor:250});
 expect(calculate(values,input('USD',40000,12),2)).toMatchObject({tier:'middle',hypotheticalFeeMinor:1500});
 expect(calculate(values,input('USD',40000,11.99),2)).toMatchObject({tier:'late',hypotheticalFeeMinor:2250});
 expect(calculate(values,input('USD',40000,null),2)).toMatchObject({tier:'no_schedule',hypotheticalFeeMinor:0});
 expect(calculate(values,input('JPY',40000,0),2)).toMatchObject({currencyCapMinor:0,feeCapMinor:0,hypotheticalFeeMinor:0});
 expect(calculate({...values,capRateBps:10000,cap_USD:2147483647},input('USD','2147483647',-1))).toMatchObject({feeCapMinor:2147483647,hypotheticalFeeMinor:1932735282});
 expect(()=>calculate({...values,earlyHours:12},input('USD',40000,1))).toThrow();
 expect(()=>calculate({...values,middleRateBps:9999},input('USD',40000,1))).toThrow();
 expect(()=>calculate({...values,cap_USD:-1},input('USD',40000,1))).toThrow();
 expect(()=>calculate(values,input('ZZZ',40000,1))).toThrow();
 expect(()=>calculate(values,input('USD','1e4',1))).toThrow();
 expect(()=>calculate(values,input('USD',40000,Infinity))).toThrow();
});
test('planning snapshots cannot reprice prior accepted bids or change the standing effective-date fence',()=>{
 const accepted={amount:'400',amount_cents:40000,currency_code:'USD',cancellation_policy:{fee_cap_cents:1000}};
 const before=schedule.computeCancellationFee({bid:accepted,hoursBeforeStart:1,nowMs:Date.parse(schedule.EFFECTIVE_AT)-1});
 const after=schedule.computeCancellationFee({bid:accepted,hoursBeforeStart:1,nowMs:Date.parse(schedule.EFFECTIVE_AT)+1});
 const latest=calculate({...spec.defaults,cap_USD:40000,capRateBps:5000},input('USD',40000,1),9);
 expect(latest.hypotheticalFeeMinor).toBe(20000);
 expect(before.feeToPay).toBe(40);expect(after.feeToPay).toBe(1000);
 expect(schedule.computeCancellationFee({bid:accepted,hoursBeforeStart:1,nowMs:Date.parse(schedule.EFFECTIVE_AT)+1})).toEqual(after);
 expect(accepted.cancellation_policy).toEqual({fee_cap_cents:1000});
 expect(latest.actualFeeMinor).toBeNull();
});

test('reviewed planning changes cannot load into operational price lookup even with release gate enabled',async()=>{
 const policies=require('../pricing/operationalPolicies'),saved=process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED;
 const db={query:jest.fn().mockRejectedValue(new Error('no DB read is needed for planning-only'))};
 try{
  process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED='true';
  expect(await policies.loadOperationalPolicy(db,'job_cancellation')).toEqual({key:'job_cancellation',version:0,source:'legacy',values:spec.defaults});
  expect(db.query).not.toHaveBeenCalled();
 }finally{if(saved===undefined)delete process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED;else process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED=saved;}
});
