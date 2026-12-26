const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');

const root=path.resolve(__dirname,'..');
const credit=JSON.parse(fs.readFileSync(path.join(root,'src/i18n/locales/en/credit.json'),'utf8'));
const labels=credit.restaurantWallet;

test('storefront credit requests post exact minor units once and reject invalid amounts', {timeout:60000}, async()=>{
  const mockApi=`
    export const getFoodWalletCreditCapacity=async restaurantId=>{window.reads.push(restaurantId);return {at_capacity:false};};
    export const requestFoodWalletCredit=async (restaurantId,payload)=>{window.requests.push({restaurantId,payload});return {id:'synthetic'};};
    export const uploadFoodWalletLoadProof=async()=>{throw Error('No uploads in this synthetic test');};
  `;
  const bundle=await build({
    stdin:{resolveDir:root,loader:'jsx',contents:`
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import {createInstance} from 'i18next';
      import {I18nextProvider} from 'react-i18next';
      import RequestModal from './src/pages/food/RequestCreditModal';
      const i18n=createInstance();
      await i18n.init({lng:'en',fallbackLng:'en',defaultNS:'credit',resources:{en:{credit:${JSON.stringify(credit)}}},interpolation:{escapeValue:false}});
      window.requests=[];window.reads=[];window.errors=[];window.closes=0;window.refreshes=0;let generation=0;
      const root=createRoot(document.getElementById('root'));
      window.render=(currency,restaurantId)=>root.render(<I18nextProvider i18n={i18n}><RequestModal key={++generation} restaurantId={restaurantId} restaurantName="Synthetic Kitchen" currency={currency} onClose={()=>window.closes++} onChanged={async()=>{window.refreshes++}} /></I18nextProvider>);
      window.render('USD',3);
    `},
    bundle:true,write:false,format:'esm',jsx:'automatic',loader:{'.css':'empty'},plugins:[{name:'credit-request-fixture',setup(p){
      p.onResolve({filter:/^\.\.\/\.\.\/api\/food$/},()=>({path:'food',namespace:'fixture'}));
      p.onResolve({filter:/^react-hot-toast$/},()=>({path:'toast',namespace:'fixture'}));
      p.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:a.path==='food'?mockApi:'export default {success:()=>{},error:message=>window.errors.push(message)};',loader:'js'}));
    }}],
  });
  const css=fs.readFileSync(path.join(root,'src/pages/food/RestaurantCreditPage.css'),'utf8');
  const server=http.createServer((req,res)=>{
    if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle.outputFiles[0].contents);}
    else{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}${css}</style><div id="root"></div><script type="module" src="/app.js"></script>`);}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  try{
    browser=await chromium.launch({headless:true,channel:'chrome'});
    const page=await browser.newPage({viewport:{width:390,height:844}});
    const pageErrors=[];page.on('pageerror',e=>pageErrors.push(e.message));
    const origin=`http://127.0.0.1:${server.address().port}/`;
    await page.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());
    await page.goto(origin);
    await page.locator('.credit-money-input input').waitFor();
    const scenarios=[
      {currency:'USD',raw:'10',minor:1000,restaurantId:3},
      {currency:'USD',raw:'0.29',minor:29,restaurantId:3},
      {currency:'JPY',raw:'125',minor:125,restaurantId:4},
      {currency:'KWD',raw:'1.005',minor:1005,restaurantId:5},
      {currency:'USD',raw:'0.001',minor:null,restaurantId:3},
      {currency:'JPY',raw:'10.5',minor:null,restaurantId:4},
      {currency:'KWD',raw:'1.0001',minor:null,restaurantId:5},
      {currency:'USD',raw:'0',minor:null,restaurantId:3},
      {currency:'USD',raw:'abc',minor:null,restaurantId:3},
      {currency:'USD',raw:'90071992547409.92',minor:null,restaurantId:3},
    ];
    let expected=0, invalid=0;
    for(const scenario of scenarios){
      await page.evaluate(({currency,restaurantId})=>window.render(currency,restaurantId),scenario);
      const input=page.locator('.credit-money-input input');
      await input.waitFor();
      await page.getByRole('button',{name:labels.enterConfirmation,exact:true}).click();
      await input.fill(scenario.raw);
      await page.getByPlaceholder(labels.confirmationPlaceholder).fill('SYNTHETIC-REFERENCE-ONLY');
      await page.getByRole('button',{name:labels.sendApproval,exact:true}).click();
      if(scenario.minor===null){
        invalid++;
        await page.waitForFunction(n=>window.errors.length===n,invalid);
        assert.equal(await page.evaluate(()=>window.requests.length),expected);
      }else{
        expected++;
        await page.waitForFunction(n=>window.closes===n,expected);
        const request=await page.evaluate(()=>window.requests.at(-1));
        assert.equal(request.restaurantId,scenario.restaurantId);
        assert.equal(request.payload.amountCents,scenario.minor,`${scenario.currency} ${scenario.raw}`);
        assert.equal(request.payload.paymentReference,'SYNTHETIC-REFERENCE-ONLY');
        assert.equal(request.payload.fundingMethod,'direct_payment');
        assert.ok(request.payload.idempotencyKey);
        assert.equal(await page.evaluate(()=>window.requests.length),expected);
      }
    }
    assert.equal(await page.evaluate(()=>window.refreshes),expected);
    assert.deepEqual(pageErrors,[]);
  }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
});
