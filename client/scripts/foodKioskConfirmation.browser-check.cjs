const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');
const root = path.resolve(__dirname,'..');
const en = JSON.parse(fs.readFileSync(path.join(root,'src/locales/en.json'),'utf8'));

test('kiosk receipt preserves real tenant identity, managed credit and single reset', { timeout: 60000 }, async () => {
  const mocks = {
    '../../api/food': `export const formatFoodMoney=(amount,currency='USD')=>new Intl.NumberFormat('en',{style:'currency',currency}).format(amount/100);export const submitFoodOrderReview=async(id,body)=>window.reviews.push({id,body});`,
    './foodShared': `export const FOOD_STATUS_KEYS={ready:'food.status.ready',completed:'food.status.completed'};`,
    './useLiveFoodOrder': `export const useLiveFoodOrder=({initialOrder})=>({order:initialOrder});`,
    'react-i18next': `export const useTranslation=()=>({t:window.t,i18n:{language:'en'}});`,
    'react-hot-toast': `export default {success:()=>{},error:()=>{}};`,
  };
  const bundle = await build({
    stdin: {resolveDir:root,loader:'jsx',contents:`
      import React from 'react';import {createRoot} from 'react-dom/client';
      import Confirmation from './src/pages/food/FoodOrderConfirmation';
      import TenantIdentity,{PoweredByOxSteed} from './src/components/TenantIdentity';
      const catalog=${JSON.stringify({food:en.food,common:en.common,tenantIdentity:en.tenantIdentity,screens:en.screens})};
      window.t=(k,options)=>k.split('.').reduce((obj,part)=>obj?.[part],catalog)||(typeof options==='string'?options:options?.defaultValue||k);
      window.reviews=[];window.resets=0;
      const root=createRoot(document.getElementById('root'));let generation=0;
      window.render=(managed,known,status='ready')=>{
        root.render(<div key={++generation}>{managed&&known&&<TenantIdentity name="Synthetic Kitchen" headingLevel={null}/>}
          <Confirmation restaurantId={3} order={{id:7,status,queue_number:42,restaurant_name:'Synthetic Kitchen',total_cents:1000}} trackingToken="fixture" variant="kiosk" managedShell={managed} managedTenantVisible={known} currency="USD" onDismiss={()=>window.resets++} dismissLabel="Start over"/>
          {managed&&<PoweredByOxSteed/>}</div>);
      };window.render(false,false);
    `},
    bundle:true,write:false,jsx:'automatic',loader:{'.css':'empty','.svg':'dataurl'},plugins:[{name:'receipt-fixture',setup(p){
      p.onResolve({filter:/.*/},a=>Object.hasOwn(mocks,a.path)?{path:a.path,namespace:'fixture'}:undefined);
      p.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'js'}));
    }}],
  });
  const css = ['src/styles/FoodPages.css','src/styles/FoodExperience.css','src/styles/FoodDeviceExperience.css','src/pages/FoodOrderJourney.css','src/components/TenantIdentity.css'].filter(f=>fs.existsSync(path.join(root,f))).map(f=>fs.readFileSync(path.join(root,f),'utf8')).join('\n');
  const server=http.createServer((req,res)=>{
    if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle.outputFiles[0].contents);}
    else{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0}${css}</style><div id="root"></div><script src="/app.js"></script>`);}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  try{
    browser=await chromium.launch({headless:true,channel:'chrome'});
    const page=await browser.newPage({viewport:{width:390,height:844}});
    const errors=[];page.on('pageerror',err=>errors.push(err.message));
    const origin=`http://127.0.0.1:${server.address().port}/`;
    await page.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());
    await page.goto(origin);
    await page.getByText('Synthetic Kitchen',{exact:true}).waitFor();
    await page.getByText('#42',{exact:true}).waitFor();
    // The brand component is shared; ensure standalone and managed modes
    // expose exactly one text endorsement rather than duplication.
    const creditText=page.getByText(/Powered by OxSteed/i);
    assert.equal(await creditText.count(),1);
    await page.getByRole('button',{name:'Start over',exact:true}).focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(()=>window.resets),1);
    await page.getByText('#42',{exact:true}).click();
    assert.equal(await page.evaluate(()=>window.resets),1, 'tapping the receipt number must not accidentally reset the guest session');
    for(const known of [true,false]){
      await page.evaluate(known=>window.render(true,known),known);
      await page.getByText('#42',{exact:true}).waitFor();
      assert.equal(await page.getByText('Synthetic Kitchen',{exact:true}).count(),1);
      assert.equal(await creditText.count(),1);
      await page.waitForFunction(() => {
        const startOver = [...document.querySelectorAll('button')].find(
          (button) => button.textContent?.trim() === 'Start over',
        );
        return startOver && startOver.getBoundingClientRect().height >= 56;
      });
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    }
    assert.deepEqual(errors,[]);
    assert.deepEqual(await page.evaluate(()=>window.reviews),[]);
  }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
});
