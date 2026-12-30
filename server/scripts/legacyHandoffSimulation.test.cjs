'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {compareSyntheticOrderDemand: demand,compareSyntheticMerchantNet: net}=require('../staging/wms/legacyHandoffSimulation');
const U=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
function order(){
 const lines=['11','12'].map(lineId=>({lineId,variantId:U(5),quantity:'2'}));
 const allocations=lines.map(line=>({...line,custodyId:U(1),warehouseId:1,policyVersion:3,country:'HT',eligibleUnits:'4'}));
 return {orderId:'81',sellerBusinessId:2,businessCountry:'HT',lines,allocations};
}
test('synthetic demand counts a shared site/variant once across multiple order lines',()=>{
 const x=order(),r=demand(x);
 assert.equal(r.status,'synthetic_quantities_matched');
 assert.equal(r.verifiedStock,false);assert.equal(r.verifiedFunding,false);assert.equal(r.canAllocate,false);assert.equal(r.canDispatch,false);
 assert.equal(r.syntheticOnly,true);
 assert.equal(Object.isFrozen(r.allocations[0]),true);
 const changed=x.allocations.map(a=>({...a,eligibleUnits:'3'}));
 assert.throws(()=>demand({...x,allocations:changed}),{code:'wms_stock_evidence'});
});
test('synthetic order arithmetic accepts split sites only for exact line variant and scope',()=>{
 const x=order();x.lines=[{lineId:'11',variantId:U(5),quantity:'4'}];
 x.allocations=[{...x.allocations[0],quantity:'2',eligibleUnits:'2'}, {...x.allocations[0],custodyId:U(2),warehouseId:2,quantity:'2',eligibleUnits:'2'}];
 assert.equal(demand(x).allocations.length,2);
 for(const patch of [{quantity:'3'},{variantId:U(6)},{country:'US'},{lineId:'12'},{custodyId:U(1)},{warehouseId:0},{policyVersion:0}]){
  assert.throws(()=>demand({...x,allocations:[x.allocations[0],{...x.allocations[1],...patch}]}));
 }
});
test('rejects duplicate, ambiguous, excess and untrusted numeric quantity shapes',()=>{
 const x=order(),a=x.allocations;
 for(const patch of [{eligibleUnits:'5'},{policyVersion:4},{warehouseId:2},{lineId:'11'},{quantity:'0'},{quantity:2},{quantity:'9223372036854775808'},{eligibleUnits:'-1'}]){
  assert.throws(()=>demand({...x,allocations:[a[0],{...a[1],...patch}]}));
 }
 assert.throws(()=>demand({...x,allocationAuthorized:true}));
 assert.throws(()=>demand({...x,allocations:Array(1001).fill(a[0])}));
 assert.throws(()=>demand({...x,allocations:a.slice(0,1)}),{code:'wms_assignment_incomplete'});
});
function settlement(){return {currency:'USD',orderStatus:'completed',chargeStatus:'succeeded',fulfillmentStatus:'delivered',settlementStatus:'posted',grossMinor:'10000',taxMinor:'1000',platformFeeMinor:'500',transportFeeMinor:'250',storageFeeMinor:'0',refundMinor:'750',expectedSellerNetMinor:'7500',postedSellerNetMinor:'7500'};}
test('even all matching hypothetical amounts never prove settlement or payment',()=>{
 const r=net(settlement());
 assert.deepEqual(r,{currency:'USD',hypotheticalSellerNetMinor:'7500',amountsMatch:true,syntheticOnly:true,verifiedFunding:false,verifiedFulfillment:false,verifiedAccounting:false,reconciled:false,canPostSettlement:false,issues:[]});
});
test('minor-unit arithmetic is exact and mismatched lifecycle remains unverified',()=>{
 const s=settlement();
 const r=net({...s,fulfillmentStatus:'packed',postedSellerNetMinor:'7000'});
 assert.deepEqual(r.issues,['fulfillment_unconfirmed','posted_net_mismatch']);assert.equal(r.amountsMatch,false);
 const big=net({...s,grossMinor:'9007199254740993',taxMinor:'1',platformFeeMinor:'0',transportFeeMinor:'0',storageFeeMinor:'0',refundMinor:'0',expectedSellerNetMinor:'9007199254740992',postedSellerNetMinor:'9007199254740992'});
 assert.equal(big.hypotheticalSellerNetMinor,'9007199254740992');
 assert.throws(()=>net({...s,grossMinor:'1'}),{code:'wms_settlement_amount'});
 assert.throws(()=>net({...s,expectedSellerNetMinor:7500}));
 assert.throws(()=>net({...s,currency:'HTG'}),{code:'checkout_currency_unsupported'});
 assert.throws(()=>net({...s,verifiedAccounting:true}));
});
