import assert from 'node:assert/strict';
import test from 'node:test';
import {businessHubFinanceAccess,invoiceActions} from './businessHubFinanceAccess.js';
test('read and write grants reflect exact effective permissions, not role defaults',()=>{
  assert.deepEqual(businessHubFinanceAccess('owner',[]),{invoiceRead:true,invoiceWrite:true,creditRevenueRead:true,creditFundingRead:true,creditFundingWrite:true});
  for(const code of ['invoices.view','payments.view','payouts.view']){
    const result=businessHubFinanceAccess('representative',[code]);
    assert.equal(result.invoiceRead,true);assert.equal(result.invoiceWrite,false);
    assert.equal(result.creditFundingRead,false);
  }
  assert.equal(businessHubFinanceAccess('manager',['invoices.view','invoices.create']).invoiceWrite,true);
  assert.equal(businessHubFinanceAccess('manager',['invoices.create']).invoiceWrite,false);
  assert.equal(businessHubFinanceAccess('manager',['credit.view']).creditFundingRead,true);
  assert.equal(businessHubFinanceAccess('manager',['credit.view']).creditFundingWrite,false);
  assert.equal(businessHubFinanceAccess('manager',['credit.view','credit.manage']).creditFundingWrite,true);
  assert.equal(businessHubFinanceAccess('manager',['credit.manage']).creditFundingWrite,false);
  assert.equal(businessHubFinanceAccess('representative',['credit.view','credit.manage']).creditFundingWrite,false);
  assert.equal(businessHubFinanceAccess('owner',[],false).invoiceWrite,false);
});
test('invoice row actions preserve existing launched state-specific workflow restrictions',()=>{
  assert.deepEqual(invoiceActions({status:'draft',sent_at:null},true),{edit:true,send:true,pay:true,remove:true,link:true,unlink:true});
  assert.equal(invoiceActions({status:'draft',sent_at:'retained'},true).remove,false);
  assert.equal(invoiceActions({status:'draft'},true).remove,false);
  for(const status of ['sent','partial','overdue']){
    const a=invoiceActions({status},true);assert.equal(a.edit,true);assert.equal(a.pay,true);assert.equal(a.send,false);assert.equal(a.remove,false);
  }
  assert.deepEqual(invoiceActions({status:'paid'},true),{edit:false,send:false,pay:false,remove:false,link:true,unlink:true});
  for(const input of [{status:'cancelled'},{status:'unknown'}])assert.equal(Object.values(invoiceActions(input,true)).some(Boolean),false);
  assert.equal(Object.values(invoiceActions({status:'draft',sent_at:null},false)).some(Boolean),false);
});
