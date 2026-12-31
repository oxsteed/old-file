const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const http = require('node:http');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');

test('mounted POS replay preserves concurrent sales; manager must attest exact closed-drawer correction and receives matched acknowledgement', {timeout:60000}, async () => {
  const root = path.resolve(__dirname,'..');
  const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`
    import React from 'react';
    import {createRoot} from 'react-dom/client';
    import {usePosSync} from './src/pages/food/usePosSync.js';
    import LateCashCorrectionPanel from './src/pages/food/LateCashCorrectionPanel.jsx';
    window.calls=[]; window.holds={}; window.correctionCalls=[];
    window.queue=(id)=>window.sync.queueOfflineCashCheckout({
      method:'cash', orderId:id,orderTotalCents:100,clientOrderId:id,currencyCode:'USD',confirmedTender:true,originalActorId:'00000000-0000-4000-8000-000000000001',paymentPayload:{paymentType:'cash',amountCents:100,idempotencyKey:'pos-payment:'+id,shiftId:1}
    });
    function App(){const sync=usePosSync('1',true);window.sync=sync;return <><p id="count">{sync.offlineCashCount}</p>
      <LateCashCorrectionPanel restaurantId="1" entry={sync.cashEntries[0]} online={true}
        onReview={sync.reviewCashCorrection} onConfirm={sync.confirmCashCorrection}
        review={sync.cashCorrectionReview} result={sync.cashCorrectionResult} busy={sync.cashCorrectionBusy}
        failed={sync.cashCorrectionError} onCancel={sync.cancelCashCorrection}/></>;}
    createRoot(document.getElementById('root')).render(<App/>);
  `},bundle:true,write:false,jsx:'automatic',plugins:[{name:'pos-api-mock',setup(p){
    p.onResolve({filter:/^\.\.\/\.\.\/api\/axios$/},()=>({path:'api',namespace:'mock'}));
    p.onResolve({filter:/^react-i18next$/},()=>({path:'locale',namespace:'mock'}));
    p.onResolve({filter:/^\.\.\/\.\.\/api\/food$/},()=>({path:'money',namespace:'mock'}));
    p.onLoad({filter:/.*/,namespace:'mock'},args=>args.path==='locale'?{loader:'js',contents:`export const useTranslation=()=>({t:(key)=>key});`}:args.path==='money'?{loader:'js',contents:`export const formatFoodMoney=(amount,currency)=>currency+' '+amount;`}:({loader:'js',contents:`
      export default {
        get:async(url)=>url.includes('cash-corrections')?{data:{corrections:window.historyRows||[]}}:{data:{status:'healthy'}},
        post:async(url, body)=>{
          if(url.includes('/payments')){
            const key=body.idempotencyKey;
            window.calls.push(key);
            return new Promise((resolve,reject)=>window.holds[key]={resolve,reject});
          }
          if(url.endsWith('/cash-corrections/hold')){
            if(!window.managerAllowed)throw {response:{status:403}};
            return {data:{hold:{...body,held:true,managerId:'manager'}}};
          }
          if(url.endsWith('/cash-corrections/preview'))return {data:{corrected:false,
            review:{...body,countedCents:300,expectedCents:100,overageCents:200,priorCorrectionsCents:0,remainingOverageCents:200}}};
          if(url.endsWith('/cash-corrections')){
            window.correctionCalls.push(body);
            if(window.badCorrection)return {data:{corrected:true,correction:{...body,orderId:'other',correctionId:'8'}}};
            const correction={...body,correctionId:'8',managerId:'manager',paymentId:'9',createdAt:new Date().toISOString()};
            window.historyRows=[correction];
            return {data:{corrected:true,correction}};
          }
          if(url.endsWith('/cash-receipt'))return {data:window.receipt||{verified:false}};
          return {data:{}};
        }
      }
    `}));
  }}]});
  const server=http.createServer((req,res)=>{
    if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');return res.end(bundle.outputFiles[0].contents);}
    res.end('<div id="root"></div><script src="/app.js"></script>');
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  let browser;
  try {
    browser=await chromium.launch({channel:'chrome',headless:true});
    const ctx=await browser.newContext(), a=await ctx.newPage(), errors=[];
    a.on('pageerror',e=>errors.push(e.message));
    const url=`http://127.0.0.1:${server.address().port}`;
    await a.goto(url);
    await a.waitForFunction(()=>!!window.sync);
    assert.equal(await a.evaluate(()=>window.queue('A')), true);
    await a.evaluate(()=>{void window.sync.retryCash();});
    await a.waitForFunction(()=>!!window.holds['pos-payment:A']);
    assert.equal(await a.evaluate(()=>window.queue('B')),true);
    const b=await ctx.newPage();
    b.on('pageerror',e=>errors.push(e.message));
    await b.goto(url);
    await b.waitForFunction(()=>window.sync?.offlineCashCount===2);
    await b.evaluate(async()=>{await window.sync.retryCash();});
    assert.deepEqual(await b.evaluate(()=>window.calls),[]);
    await a.evaluate(()=>window.holds['pos-payment:A'].resolve({data:{}}));
    await a.waitForFunction(()=>window.sync?.offlineCashCount===1);
    assert.equal(await a.evaluate(()=>window.sync.cashEntries[0].paymentPayload.idempotencyKey),'pos-payment:B');
    // Reload while B is held. Failed replay preserves B for verified proof.
    await a.reload();
    await a.waitForFunction(()=>!!window.holds['pos-payment:B']);
    await a.evaluate(()=>window.holds['pos-payment:B'].reject(new Error('shift closed')));
    await a.waitForFunction(()=>window.sync?.cashEntries[0]?.lastError==='shift closed');
    await a.evaluate(async()=>{window.receipt={verified:false}; await window.sync.verifyCashReceipt(window.sync.cashEntries[0]);});
    assert.equal(await a.evaluate(()=>window.sync.offlineCashCount),1);
    await a.evaluate(async()=>{window.receipt={verified:true,orderId:2,paymentId:3}; await window.sync.verifyCashReceipt(window.sync.cashEntries[0]);});
    await a.waitForFunction(()=>window.sync?.offlineCashCount===0 && window.sync.cashReceipt?.verified===true);
    // A review intent is not proof of cash: no order or tender confirmation means no queue.
    assert.equal(await a.evaluate(()=>window.sync.queueOfflineCashCheckout({method:'cash',paymentPayload:{paymentType:'cash',amountCents:100,idempotencyKey:'pos-payment:legacy',shiftId:1}})),false);
    assert.equal(await a.evaluate(()=>window.queue('C')),true);
    const reviewButton=a.getByRole('button',{name:'food.pos.cashCorrection.review'});
    await reviewButton.click();
    const confirmButton=a.getByRole('button',{name:'food.pos.cashCorrection.confirm'});
    const countCheck=a.getByRole('checkbox',{name:'food.pos.cashCorrection.attestCount'});
    const tenderCheck=a.getByRole('checkbox',{name:'food.pos.cashCorrection.attestTender'});
    await confirmButton.waitFor();
    assert.equal(await confirmButton.isDisabled(),true);
    await countCheck.check();
    assert.equal(await confirmButton.isDisabled(),true);
    await tenderCheck.check();
    assert.equal(await confirmButton.isEnabled(),true);
    await a.evaluate(()=>{window.badCorrection=true;});
    await confirmButton.click();
    await a.getByRole('alert').filter({hasText:'food.pos.cashCorrection.unverified'}).waitFor();
    assert.equal(await a.evaluate(()=>window.sync.offlineCashCount),1);
    await a.evaluate(()=>{window.badCorrection=false;});
    await reviewButton.click();
    await confirmButton.waitFor();
    assert.equal(await confirmButton.isDisabled(),true);
    await countCheck.check();await tenderCheck.check();await confirmButton.click();
    await a.waitForFunction(()=>window.sync.offlineCashCount===0&&window.sync.cashCorrectionResult?.correctionId==='8');
    assert.equal(await a.evaluate(()=>window.correctionCalls.length),2);
    assert.equal(await a.evaluate(()=>window.correctionCalls.every(c=>c.countReviewed===true&&c.cashTenderVerified===true)),true);
    await a.getByRole('button',{name:'food.pos.cashCorrection.history',exact:true}).click();
    await a.locator('summary').filter({hasText:'food.pos.cashCorrection.recorded'}).waitFor();
    // PO5: permanent closed-drawer refusal holds queue until manager-authorized
    // quarantine, then an independent sale proceeds while the first stays visible.
    assert.equal(await a.evaluate(()=>window.queue('D')),true);
    assert.equal(await a.evaluate(()=>window.queue('E')),true);
    await a.evaluate(()=>{void window.sync.retryCash();});
    await a.waitForFunction(()=>!!window.holds['pos-payment:D']);
    await a.evaluate(()=>window.holds['pos-payment:D'].reject({message:'closed',response:{status:409,data:{code:'open_pos_shift_required'}}}));
    await a.waitForFunction(()=>window.sync.cashEntries[0]?.permanentRefusal==='open_pos_shift_required');
    assert.equal(await a.evaluate(()=>window.sync.holdCashForReview(window.sync.cashEntries[0])),false);
    assert.equal(await a.evaluate(()=>window.sync.cashEntries[0]?.hold),undefined);
    assert.equal(await a.evaluate(()=>{window.managerAllowed=true;return window.sync.holdCashForReview(window.sync.cashEntries[0]);}),true);
    await a.waitForFunction(()=>window.sync.cashEntries[0]?.hold?.held===true);
    await a.evaluate(()=>{void window.sync.retryCash();});
    await a.waitForFunction(()=>!!window.holds['pos-payment:E']);
    await a.evaluate(()=>window.holds['pos-payment:E'].resolve({data:{}}));
    await a.waitForFunction(()=>window.sync.offlineCashCount===1&&window.sync.cashEntries[0].paymentPayload.idempotencyKey==='pos-payment:D');
    await a.evaluate(()=>{void window.sync.retryHeldCash(window.sync.cashEntries[0]);});
    await a.waitForFunction(()=>window.calls.filter(k=>k==='pos-payment:D').length===2);
    await a.evaluate(()=>window.holds['pos-payment:D'].resolve({data:{}}));
    await a.waitForFunction(()=>window.sync.offlineCashCount===0);
    assert.deepEqual(errors,[]);
  } finally {
    await browser?.close();await new Promise(r=>server.close(r));
  }
});
