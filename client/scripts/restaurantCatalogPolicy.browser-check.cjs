const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const en = JSON.parse(fs.readFileSync(path.join(root, 'src/locales/en.json'), 'utf8'));
const catalog = { food: en.food, restaurantDiscounts: en.restaurantDiscounts, common: en.common };

test('merchant promotion, discount and tax forms fail closed when a read fails and preserve scoped request payloads', { timeout: 60000 }, async () => {
  const mocks = {
    '../../api/food': `
      const read = async (rows) => {
        if (window.failed) throw Error('Synthetic read failure');
        return rows;
      };
      export const formatFoodMoney = (amount,currency='USD') => new Intl.NumberFormat('en',{style:'currency',currency}).format(amount/100);
      export const listMerchantFoodPromotions = async id => {window.reads.push(['promo',id]);return read([]);};
      export const listTaxRules = async (id,opts) => {window.reads.push(['tax',id,opts]);return read([]);};
      export const createFoodPromotion = async (id,body) => {window.writes.push(['promo',id,body]);};
      export const createTaxRule = async (id,body) => {window.writes.push(['tax',id,body]);};
      export const updateFoodPromotion = async()=>{throw Error('Unexpected update');};
      export const updateTaxRule = async()=>{throw Error('Unexpected update');};
      export const deleteTaxRule = async()=>{throw Error('Unexpected deletion');};
    `,
    '../../api/axios': `
      export default {
        get: async url=>{window.reads.push(['discount',url]);if(window.failed)throw Error('Synthetic read failure');return {data:{discountDefinitions:[]}};},
        post: async (url,body)=>{window.writes.push(['discount',url,body]);return {data:{}};},
        patch: async()=>{throw Error('Unexpected patch');}
      };
    `,
    './foodShared': 'export const apiErrorMessage=(_e, fallback)=>fallback;',
    'react-hot-toast': 'export default {success:()=>{},error:message=>window.toastErrors.push(message)};',
    'react-i18next': 'export const useTranslation=()=>({t:window.t});',
  };
  const bundle = await build({
    stdin: { resolveDir: root, loader: 'jsx', contents: `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import Promo from './src/pages/food/FoodPromotionsPanel';
      import Discount from './src/pages/food/RestaurantDiscountsPanel';
      import Tax from './src/pages/food/TaxRulesPanel';
      const catalog=${JSON.stringify(catalog)};
      const root=createRoot(document.getElementById('root'));
      window.t=(key,arg)=>key.split('.').reduce((obj,k)=>obj?.[k],catalog)|| (typeof arg==='string'?arg:key);
      window.reads=[];window.writes=[];window.toastErrors=[];window.failed=true;
      let serial=0;
      const restaurant={id:3,currency_code:'USD',effective_role:'owner'};
      window.render=(kind)=>{const Page={promo:Promo,discount:Discount,tax:Tax}[kind];root.render(<div className="food-experience food-experience--operator"><Page key={++serial} restaurant={restaurant} locationId={7} t={window.t}/></div>);};
      window.render('promo');
    ` },
    bundle: true, write: false, jsx: 'automatic', loader: { '.css': 'empty' },
    plugins: [{ name: 'catalog-policy-mocks', setup(plugin) {
      plugin.onResolve({ filter: /.*/ }, ({ path: target }) => Object.hasOwn(mocks, target) ? { path: target, namespace: 'fixture' } : undefined);
      plugin.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path: target }) => ({ contents: mocks[target], loader: 'js' }));
    } }],
  });
  const css = ['FoodPages.css','FoodExperience.css','FoodOperatorExperience.css'].map(file => fs.readFileSync(path.join(root,'src/styles',file),'utf8')).join('\n') + fs.readFileSync(path.join(root,'src/pages/food/RestaurantCatalog.css'),'utf8');
  const server = http.createServer((req,res) => {
    if (req.url === '/app.js') { res.setHeader('Content-Type','text/javascript'); res.end(bundle.outputFiles[0].contents); }
    else { res.setHeader('Content-Type','text/html; charset=utf-8'); res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0;padding:8px}input,select{max-width:100%}${css}</style><div id="root"></div><script src="/app.js"></script>`); }
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  let browser;
  try {
    browser = await chromium.launch({headless:true,channel:'chrome'});
    const page = await browser.newPage({viewport:{width:390,height:844}});
    const errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    await page.route('**/*',route=>route.request().url().startsWith(`http://127.0.0.1:${server.address().port}/`)?route.continue():route.abort());
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    const scenarios = [
      {kind:'promo',empty:en.food.catalog.emptyPromotions,fill:async()=>{
        await page.locator('#fd-promo-code').fill('SYNTH10');
        await page.locator('#fd-promo-title').fill('Fixture only');
      }},
      {kind:'discount',fill:async()=>{
        await page.locator('#fd-disc-code').fill('SYNTH10');
        await page.locator('#fd-disc-name').fill('Fixture only');
        await page.locator('#fd-disc-value').fill('10');
      }},
      {kind:'tax',empty:en.food.catalog.emptyTaxRules,fill:async()=>{
        await page.locator('#fd-taxrule-name').fill('Fixture only');
        await page.locator('#fd-taxrule-rate').fill('8.25');
      }},
    ];
    for (const scenario of scenarios) {
      await page.evaluate(kind=>{window.failed=true;window.render(kind)},scenario.kind);
      await page.getByRole('alert').waitFor();
      await scenario.fill();
      assert.equal(await page.locator('button[type=submit]').isDisabled(),true);
      if (scenario.empty) assert.equal(await page.getByText(scenario.empty,{exact:true}).isVisible(),false);
      await page.evaluate(()=>window.failed=false);
      await page.getByRole('button',{name:en.common.retry,exact:true}).click();
      await page.getByRole('alert').waitFor({state:'detached'});
      if (scenario.empty) await page.getByText(scenario.empty,{exact:true}).waitFor();
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,scenario.kind);
      await page.locator('button[type=submit]').click();
      await page.waitForFunction(kind=>window.writes.some(row=>row[0]===kind),scenario.kind);
    }
    const writes = await page.evaluate(()=>window.writes);
    assert.equal(writes.length,3);
    assert.deepEqual(writes[0],['promo',3,{code:'SYNTH10',title:'Fixture only',description:undefined,validUntil:undefined,maxUses:undefined,minSubtotalCents:0,discountPercent:10}]);
    assert.deepEqual(writes[1],['discount','/restaurants/3/pos/discount-definitions',{code:'SYNTH10',name:'Fixture only',kind:'percent',value:10,max_discount_cents:null,min_subtotal_cents:0,requires_approval:false}]);
    assert.deepEqual(writes[2],['tax',3,{name:'Fixture only',rateBps:825,appliesTo:'items',taxCategory:null,locationId:7}]);
    assert.deepEqual(errors,[]);
    assert.deepEqual(await page.evaluate(()=>window.toastErrors),[]);
  } finally { await browser?.close(); await new Promise(resolve=>server.close(resolve)); }
});
