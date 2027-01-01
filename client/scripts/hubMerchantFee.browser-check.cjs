'use strict';
// Actual mounted merchant fee UI. Synthetic UI/API contract; no account,
// provider calls, real fees, or funding. Native ledger proof is separate.
const {test}=require('node:test'),assert=require('node:assert/strict');
const {warehouseFixture}=require('./logisticsWarehouseSourcing.browser-check.cjs');
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const site=id(601),proposal=id(602),product=id(603),offer=id(604),digest='a'.repeat(64);
const root='/logistics/hub-fees/merchant/'+site,postingStatus='pending_signed_reversal_and_settlement';
const ok=data=>({data:{data}});
async function close(f){await f.browser.close();f.server.closeAllConnections();await new Promise(r=>f.server.close(r));}
async function openLedger(f){
 await f.page.goto(f.base+'/logistics/warehousing');await f.page.locator('#warehouse-views-hubOperations').click();
 const hub=f.page.locator('.hub-trial');await hub.getByRole('button',{name:'Statement',exact:true}).click();return hub;
}
function baseReads(path){
 if(path==='/logistics/hub-operations/onboarding')return ok({businesses:[],warehouses:[],requests:[]});
 if(path==='/logistics/hub-commerce/orders'||path==='/logistics/hub-commerce/groups')return ok([]);
 if(path==='/logistics/hub-operations/merchant')return ok({sites:[{id:site,business_name:'Synthetic merchant',warehouse_name:'Synthetic Hub'}]});
 if(path==='/logistics/hub-operations/merchant/'+site)return ok({site,mode:'merchant',currency:'HTG',rentals:[],stock:[],items:[],recipes:[],batches:[],inbound:[],rates:[],jobs:[],grants:{}});
 if(path==='/logistics/hub-finance/statements/'+site)return ok({currency:'HTG',totals:{grossMinor:'0',netSaleEarningsMinor:'0',taxLiabilityMinor:'0',profitMinor:null},sales:[],rentals:[],batches:[],blockers:[],partnerBalances:[]});
 return null;
}
test('merchant fee proposal hidden with default flag, exact hypothetical preview and acknowledgment remain fee-free',{timeout:90000},async()=>{
 let f=await warehouseFixture({hub:true}),calls=[];f.page.setDefaultTimeout(12000);
 try{
  await f.page.exposeFunction('hubRequest',async(method,path)=>{calls.push([method,path]);const common=baseReads(path);if(common)return common;throw Error('Unexpected default request '+path);});
  const h=await openLedger(f);await h.getByRole('region',{name:'Hub financial statement'}).waitFor();assert.equal(await h.getByText('Hub merchant fee proposals',{exact:true}).count(),0);
  assert.equal(calls.some(c=>c[1].includes('/hub-fees')),false);assert.deepEqual(f.errors,[]);assert.deepEqual(f.unexpected,[]);
 }finally{await close(f);}
 f=await warehouseFixture({hub:true,feePreview:true});f.page.setDefaultTimeout(12000);calls=[];let decision='offered',previews=[],proofStatus='zero_for_linked_records';
 const p=()=>({id:proposal,custodyId:site,revision:1,rateBps:333,currency:'HTG',basis:'item_subtotal_excluding_tax_shipping',rounding:'floor_minor',taxTreatment:'proposed_rate_includes_applicable_fee_tax',postingStatus,actualFeeMinor:'0',digest,decision,isCurrent:true});
 try{
  await f.page.exposeFunction('hubRequest',async(method,path,body,actor)=>{
   calls.push([method,path,body,actor]);const common=baseReads(path);if(common)return common;
   if(method==='GET'&&path===root)return ok({reconciliation:{scope:'hub_order_and_purchase_references_only',status:proofStatus,activationAllowed:false,orderCount:'1',attemptCount:'1',linkedJournalCount:proofStatus==='requires_review'?'1':'0',postedFeeHtgMinor:proofStatus==='requires_review'?'35':'0'},proposals:[p()],previews,products:[{id:product,offerId:offer,name:'Synthetic product',unitMinor:'500'}],postingStatus,configuredFeeMinor:'0'});
   if(method==='POST'&&path===root+'/proposals/'+proposal+'/previews'){
    assert.equal(actor,'initial');assert.equal(body.digest,digest);assert.equal(body.productId,product);assert.equal(body.offerId,offer);assert.equal(body.quantity,3);assert.ok(body.requestId);
    const v={id:body.requestId,proposalId:proposal,productId:product,offerId:offer,quantity:3,unitMinor:'500',subtotalMinor:'1500',buyerTaxMinor:'0',proposedFeeMinor:'49',actualFeeMinor:'0',currency:'HTG',postingStatus};previews.push(v);return ok(v);
   }
   if(method==='POST'&&path.includes('/refund-preview')){
    assert.equal(path,root+'/previews/'+previews[0].id+'/refund-preview');assert.equal(actor,'initial');
    assert.equal(body.refunds[0].merchandiseMinor,'750');assert.equal(Object.hasOwn(body,'rateBps'),false);
    return ok({previewId:previews[0].id,currency:'HTG',mode:'simulation_only',activationAllowed:false,actualFeeMinor:'0',feeTaxAllocation:null,proposedFeeMinor:'49',proposedFeeReversalMinor:'24',proposedNetFeeMinor:'25',periods:[{period:body.salePeriod,feeDebitMinor:'49',feeCreditMinor:'24',signedFeeMinor:'25'}]});
   }
   if(method==='POST'&&path===root+'/proposals/'+proposal+'/decision'){
    assert.equal(actor,'initial');assert.deepEqual(body,{decision:'accepted_preview_only',digest,confirmed:true});decision='accepted_preview_only';return ok(p());
   }
   throw Error('Unexpected fee request '+path);
  });
  const h=await openLedger(f);const details=h.locator('details').filter({has:f.page.getByText('Hub merchant fee proposals',{exact:true})});await details.locator('summary').click();
  const panel=h.getByRole('region',{name:'Hub merchant fee proposals'});await panel.getByText('Preview only. No fee is charged or authorized.',{exact:false}).waitFor();
  await panel.getByText('No fee entries found in linked records.',{exact:true}).waitFor();
  await panel.locator('select').selectOption(product);await panel.getByLabel('Quantity',{exact:true}).fill('3');
  await panel.getByRole('button',{name:'Calculate hypothetical fee'}).click();await panel.getByText('HTG 0.49',{exact:true}).waitFor();
  const actual=panel.getByText('Actual fee charged',{exact:true}).locator('..').locator('dd');assert.equal(await actual.innerText(),'HTG 0.00');
  await panel.locator('summary').filter({hasText:'Hypothetical refund and fee calculator'}).click();
  await panel.locator('input[name="currentmerchandiseMinor"]').fill('750');
  await panel.getByRole('button',{name:'Calculate simulation'}).click();
  await panel.getByText('Hypothetical cumulative fee reversal',{exact:true}).waitFor();
  assert.equal(await panel.getByText('Hypothetical cumulative fee reversal',{exact:true}).locator('..').locator('dd').innerText(),'HTG 0.24');
  const ack=panel.getByRole('button',{name:'Acknowledge proposal only'});
  await ack.click();assert.equal(calls.filter(c=>c[0]==='POST').length,2);
  proofStatus='requires_review';
  await panel.getByLabel('I confirm this proposal decision; this is not a fee payment authorization.').check();await ack.click();
  await panel.getByText('Acknowledged, preview only',{exact:true}).waitFor();
  await panel.getByText('Review required: unexpected fee evidence.',{exact:true}).waitFor();
  assert.equal(await panel.getByText('Posted fees linked (HTG)',{exact:true}).locator('..').locator('dd').innerText(),'HTG 0.35');assert.equal(await ack.count(),0);
  assert.equal(await panel.getByRole('button',{name:/^Pay|^Authorize|^Charge/}).count(),0);
  assert.deepEqual(calls.filter(c=>c[0]==='POST').map(c=>c[1]),[root+'/proposals/'+proposal+'/previews',root+'/previews/'+previews[0].id+'/refund-preview',root+'/proposals/'+proposal+'/decision']);
  assert.ok(await f.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert.deepEqual(f.errors,[]);assert.deepEqual(f.unexpected,[]);
 }catch(e){console.error('Fee fixture diagnostic',await f.page.locator('body').innerText().catch(()=>''),f.errors,calls.map(c=>[c[0],c[1]]));throw e;}finally{await close(f);}
});

test('central Marketplace pricing uses editable recommendations, exact proposal scope and stale-epoch fence',{timeout:90000},async()=>{
 const f=await warehouseFixture({hub:true,feePreview:true}),calls=[];let proposals=[],delayResolve=null,delayed=false;
 try{
  await f.page.exposeFunction('hubRequest',async(method,path,body,actor)=>{
   calls.push([method,path,body,actor]);
   if(method==='GET'&&path==='/logistics/hub-fees/admin')return ok({postingStatus,configuredFeeMinor:'0',sites:[{custodyId:site,businessName:'Synthetic merchant',warehouseName:'Synthetic Hub',proposals,reconciliation:{scope:'hub_order_and_purchase_references_only',status:'no_orders',activationAllowed:false,orderCount:'0',attemptCount:'0',linkedJournalCount:'0',postedFeeHtgMinor:'0'}}]});
   if(method==='POST'&&path==='/logistics/hub-fees/admin/'+site+'/simulate'){
    assert.equal(actor,'synthetic-admin');assert.equal(body.rateBps,425);assert.equal(body.merchandiseMinor,'10000');assert.equal(body.refunds[0].merchandiseMinor,'1000');
    if(delayed)await new Promise(r=>{delayResolve=r;});
    return ok({currency:'HTG',mode:'simulation_only',activationAllowed:false,actualFeeMinor:'0',feeTaxAllocation:null,proposedFeeMinor:'425',proposedFeeReversalMinor:'42',proposedNetFeeMinor:'383',periods:[{period:body.salePeriod,feeDebitMinor:'425',feeCreditMinor:'42',signedFeeMinor:'383'}]});
   }
   if(method==='POST'&&path==='/logistics/hub-fees/admin/'+site+'/proposals'){
    assert.equal(actor,'synthetic-admin');assert.equal(body.rateBps,425);assert.equal(body.confirmed,true);assert.equal(body.taxTreatment,'proposed_rate_includes_applicable_fee_tax');
    const p={id:body.requestId,revision:1,rateBps:425,decision:'offered',actualFeeMinor:'0',postingStatus,digest,isCurrent:true};proposals=[p];return ok(p);
   }
   throw Error('unexpected pricing '+method+' '+path);
  });
  await f.page.goto(f.base+'/pricing-marketplace');await f.page.evaluate(()=>window.setUser('synthetic-admin','super_admin'));
  const panel=f.page.getByRole('region',{name:'Review fee proposals'});await panel.getByText('Synthetic merchant · Synthetic Hub',{exact:true}).waitFor();
  const input=panel.getByLabel('Proposed rate (basis points)');assert.equal(await input.inputValue(),'');
  await panel.getByRole('button',{name:'Recommended self-service · 3%'}).click();assert.equal(await input.inputValue(),'300');
  const confirm=panel.getByLabel('I confirm the displayed draft terms; this does not authorize charging fees.');await confirm.check();
  await panel.getByRole('button',{name:'Recommended managed fulfillment · 5%'}).click();assert.equal(await input.inputValue(),'500');assert.equal(await confirm.isChecked(),false);
  await input.fill('425');await panel.locator('summary').filter({hasText:'Hypothetical refund and fee calculator'}).click();
  await panel.locator('input[name="currentmerchandiseMinor"]').fill('1000');
  await panel.getByRole('button',{name:'Calculate simulation'}).click();
  await panel.getByText('Hypothetical cumulative fee reversal',{exact:true}).waitFor();
  assert.equal(await panel.getByText('Hypothetical cumulative fee reversal',{exact:true}).locator('..').locator('dd').innerText(),'HTG 0.42');
  await confirm.check();await panel.getByLabel('I confirm this independent administrative decision.').check();await panel.getByRole('button',{name:'Offer proposal only'}).click();
  await panel.getByText('Offered',{exact:true}).waitFor();
  // Fresh form after receipt; a stale in-flight simulation may not display
  // under a new session, and an old proposal form may not send another write.
  await panel.getByLabel('Proposed rate (basis points)').fill('425');await panel.locator('summary').filter({hasText:'Hypothetical refund and fee calculator'}).click();
  await panel.locator('input[name="currentmerchandiseMinor"]').fill('1000');delayed=true;await panel.getByRole('button',{name:'Calculate simulation'}).click();
  await f.page.waitForFunction(()=>true);for(let i=0;i<100&&!delayResolve;i++)await new Promise(r=>setTimeout(r,20));assert.ok(delayResolve);
  await f.page.evaluate(()=>window.bumpAuthEpoch());delayResolve();await new Promise(r=>setTimeout(r,100));
  assert.equal(await panel.getByText('Hypothetical cumulative fee reversal',{exact:true}).count(),0);
  await panel.getByLabel('I confirm the displayed draft terms; this does not authorize charging fees.').check();await panel.getByLabel('I confirm this independent administrative decision.').check();
  await panel.getByRole('button',{name:'Offer proposal only'}).click();
  assert.equal(calls.filter(x=>x[1].endsWith('/proposals')).length,1);
  assert.deepEqual(f.errors,[]);assert.deepEqual(f.unexpected,[]);
 }finally{if(delayResolve)delayResolve();await close(f);}
});
