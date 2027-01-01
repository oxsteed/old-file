'use strict';
const {collectFulfillment,collectRefunds}=require('../services/attention/adapters/marketplaceAttention');
const business={id:4,business_name:'Synthetic merchant'};
const base={role:'manager',permissions:new Set(['products.view','products.manage']),locationIds:null,userId:'11111111-1111-1111-1111-111111111111',now:new Date('2027-01-01T12:00:00Z'),tableExists:async()=>true};
test('retail tasks have stable exact source identifiers, no invented deadlines and exclude awaiting buyers',async()=>{
 const pool={query:jest.fn(async(sql,params)=>{
  expect(params).toEqual([4,base.userId]);expect(sql).toContain("bm.status='active'");expect(sql).toContain('access_valid_until');expect(sql).toContain('s.seller_business_id=$1');expect(sql).toContain('NOT EXISTS(SELECT 1 FROM marketplace_transaction_refunds');
  return {rows:[
    {id:1,order_id:10,fulfillment_state:'awaiting_acceptance'},
    {id:2,order_id:11,fulfillment_state:'accepted',unallocated:true},
    {id:3,order_id:12,fulfillment_state:'shipping',unallocated:false},
    {id:4,order_id:13,fulfillment_state:'shipping',explicit_delay:true}
  ]};
 })};
 const {items}=await collectFulfillment(business,{...base,pool});
 expect(items.map(i=>[i.sourceId,i.reason,i.deadlineAt,i.urgency,i.taskDestination.params])).toEqual([
  ['1','attention.reasons.marketplaceAcceptance',null,'normal',{marketplaceOrder:10}],
  ['2','attention.reasons.marketplaceDispatch',null,'normal',{marketplaceOrder:11}],
  ['4','attention.reasons.marketplaceReportedDelay',null,'high',{marketplaceOrder:13}]
 ]);
});
test('physical return and original merchant evidence remain separate unresolved matters',async()=>{
 const pool={query:jest.fn(async(sql,params)=>{
  expect(params).toEqual([4,base.userId]);
  if(sql.includes('FROM order_return_requests')){
    expect(sql).toContain("r.status IN ('requested','return_shipped')");
    expect(sql).toContain('i.suborder_id IS DISTINCT FROM s.id');
    return {rows:[{id:'return',order_id:10,status:'return_shipped'}]};
  }
  expect(sql).toContain('e.payee_id=$2');expect(sql).toContain('e.merchant_attested_at IS NULL');expect(sql).toContain("r.status='pending'");
  return {rows:[{refund_id:20,order_id:11}]};
 })};
 const {items}=await collectRefunds(business,{...base,pool});
 expect(items.map(i=>[i.id,i.taskDestination.params,i.deadlineAt])).toEqual([
  ['refunds_disputes:marketplace_return:return',{marketplaceReturn:'return'},null],
  ['refunds_disputes:marketplace_manual_refund:20',{marketplaceOrder:11},null]
 ]);
});
test('store-restricted, view-only or non-manager actors get no retail action records',async()=>{
 const pool={query:jest.fn()};
 for(const ctx of [{...base,locationIds:[8]},{...base,permissions:new Set(['products.view'])},{...base,role:'employee'}]){
  expect((await collectFulfillment(business,{...ctx,pool})).items).toEqual([]);
  expect((await collectRefunds(business,{...ctx,pool})).items).toEqual([]);
 }
 expect(pool.query).not.toHaveBeenCalled();
});
