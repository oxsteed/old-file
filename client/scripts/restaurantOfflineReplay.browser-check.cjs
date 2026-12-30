const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const http = require('node:http');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');

test('mounted POS hook retains sale B while sale A is in flight and another tab cannot replay A', {timeout:60000}, async () => {
  const root = path.resolve(__dirname,'..');
  const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`
    import React from 'react';
    import {createRoot} from 'react-dom/client';
    import {usePosSync} from './src/pages/food/usePosSync.js';
    window.calls=[]; window.holds={};
    window.queue=(id)=>window.sync.queueOfflineCashCheckout({
      method:'cash', orderId:id,orderTotalCents:100,paymentPayload:{paymentType:'cash',idempotencyKey:'pos-payment:'+id,shiftId:1}
    });
    function App(){const sync=usePosSync('1',true);window.sync=sync;return <p id="count">{sync.offlineCashCount}</p>;}
    createRoot(document.getElementById('root')).render(<App/>);
  `},bundle:true,write:false,jsx:'automatic',plugins:[{name:'pos-api-mock',setup(p){
    p.onResolve({filter:/^\.\.\/\.\.\/api\/axios$/},()=>({path:'api',namespace:'mock'}));
    p.onLoad({filter:/.*/,namespace:'mock'},()=>({loader:'js',contents:`
      export default {
        get:async()=>({data:{status:'healthy'}}),
        post:async(url, body)=>{
          if(url.includes('/payments')){
            const key=body.idempotencyKey;
            window.calls.push(key);
            return new Promise((resolve,reject)=>window.holds[key]={resolve,reject});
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
    assert.deepEqual(errors,[]);
  } finally {
    await browser?.close();await new Promise(r=>server.close(r));
  }
});
