const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const en = JSON.parse(fs.readFileSync(path.join(root, 'src/locales/en.json'), 'utf8'));
const catalog = { food: en.food, restaurantDiscounts: en.restaurantDiscounts, restaurantDiscountCurrency: en.restaurantDiscountCurrency, common: en.common };

test('merchant promotion, discount and tax forms fail closed when a read fails and preserve scoped request payloads', { timeout: 120000 }, async () => {
  const mocks = {
    '../../api/food': `
      const read = async (rows) => {
        if (window.failed) throw Error('Synthetic read failure');
        return rows;
      };
      export const formatFoodMoney = (amount,currency='USD') => {const nf=new Intl.NumberFormat('en',{style:'currency',currency});return nf.format(amount/10**nf.resolvedOptions().maximumFractionDigits);};
      export const listMerchantFoodPromotions = async id => {window.reads.push(['promo',id]);return read(window.promoRows||[]);};
      export const listTaxRules = async (id,opts) => {window.reads.push(['tax',id,opts]);return read([]);};
      export const createFoodPromotion = async (id,body) => {window.writes.push(['promo',id,body]);};
      export const createTaxRule = async (id,body) => {window.writes.push(['tax',id,body]);};
      export const updateFoodPromotion = async()=>{throw Error('Unexpected update');};
      export const updateTaxRule = async()=>{throw Error('Unexpected update');};
      export const deleteTaxRule = async()=>{throw Error('Unexpected deletion');};
    `,
    '../../api/axios': `
      export default {
        get: async url=>{window.reads.push(['discount',url]);if(window.failed)throw Error('Synthetic read failure');return {data:{discountDefinitions:window.discountRows||[]}};},
        post: async (url,body)=>{window.writes.push(['discount',url,body]);return {data:{}};},
        patch: async(url,body)=>{window.writes.push(['patch',url,body]);return {data:{}};}
      };
    `,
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
      window.t=(key,arg)=>{const value=key.split('.').reduce((obj,k)=>obj?.[k],catalog)|| (typeof arg==='string'?arg:key);return arg&&typeof arg==='object'?Object.entries(arg).reduce((text,[k,v])=>text.replaceAll('{{'+k+'}}',String(v)),value):value;};
      window.reads=[];window.writes=[];window.toastErrors=[];window.failed=true;
      let serial=0;
      const restaurant={id:3,currency_code:'USD',effective_role:'owner'};
      window.render=(kind,custom={})=>{const Page={promo:Promo,discount:Discount,tax:Tax}[kind];root.render(<div className="food-experience food-experience--operator"><Page key={++serial} restaurant={{...restaurant,...custom}} locationId={7} t={window.t}/></div>);};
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
      if(scenario.kind==='discount') assert.equal(await page.getByRole('button',{name:en.restaurantDiscounts.saveThreshold,exact:true}).isDisabled(),true);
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
    // Exercise the actual shared currency parser (not a mocked converter).
    const fixtures=[
      {currency:'USD',value:'12.34',minor:1234,max:'1.25',maxMinor:125,min:'0.29',minMinor:29,threshold:'45.67',thresholdMinor:4567,invalid:'1.005'},
      {currency:'JPY',value:'1234',minor:1234,max:'125',maxMinor:125,min:'29',minMinor:29,threshold:'4567',thresholdMinor:4567,invalid:'1.5'},
      {currency:'KWD',value:'1.005',minor:1005,max:'0.125',maxMinor:125,min:'0.029',minMinor:29,threshold:'4.567',thresholdMinor:4567,invalid:'1.0005'}
    ];
    async function show(kind,fixture,extra={}) {
      await page.evaluate(({kind,fixture,extra})=>{
        window.failed=false;window.writes=[];window.toastErrors=[];window.reads=[];
        window.promoRows=[{id:8,code:'FIX',title:'Fixture stored',discount_cents:fixture.minor,is_active:true}];
        window.discountRows=[{id:9,code:'FIX',name:'Fixture stored',kind:'fixed',value:fixture.minor,is_active:true}];
        window.render(kind,{currency_code:fixture.currency,settings:{posApprovalPolicy:{discountAboveCents:fixture.thresholdMinor}},...extra});
      },{kind,fixture,extra});
      await page.waitForFunction(kind=>window.reads.some(row=>row[0]===kind),kind);
      await page.getByText('Fixture stored',{exact:false}).waitFor();
      await page.locator('button[type=submit]').waitFor();
      await page.waitForFunction(()=>!document.querySelector('button[type=submit]').disabled);
    }
    async function assertNoWrite(action){
      const before=await page.evaluate(()=>window.writes.length);
      await action();await page.waitForTimeout(50);
      assert.equal(await page.evaluate(()=>window.writes.length),before);
    }
    async function forceSubmit(){await page.locator('form').evaluate(el=>el.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));}
    for(const fx of fixtures){
      const display=new Intl.NumberFormat('en',{style:'currency',currency:fx.currency}).format(fx.minor/10**new Intl.NumberFormat('en',{style:'currency',currency:fx.currency}).resolvedOptions().maximumFractionDigits);
      await show('promo',fx);
      assert.ok((await page.locator('.fd-setup-steps').innerText()).includes(display),fx.currency+' promo display');
      await page.locator('#fd-promo-code').fill('CURRENCY');
      await page.locator('#fd-promo-title').fill('Currency fixture');
      await page.locator('#fd-promo-type').selectOption('fixed');
      assert.ok((await page.locator('label[for=fd-promo-amt]').innerText()).includes(fx.currency));
      assert.ok((await page.locator('label[for=fd-promo-min]').innerText()).includes(fx.currency));
      await page.locator('#fd-promo-amt').fill(fx.invalid);
      await assertNoWrite(forceSubmit);
      await page.locator('#fd-promo-amt').fill('9007199254740992');
      await assertNoWrite(forceSubmit);
      await page.locator('#fd-promo-amt').fill(fx.value);
      await page.locator('#fd-promo-min').fill('12.5');
      await assertNoWrite(forceSubmit);
      await page.locator('#fd-promo-min').fill('5000001');await assertNoWrite(forceSubmit);
      await page.locator('#fd-promo-min').fill('125');
      await page.locator('button[type=submit]').click();
      await page.waitForFunction(()=>window.writes.length===1);
      let payload=await page.evaluate(()=>window.writes[0][2]);
      assert.equal(payload.discountCents,fx.minor);assert.equal(payload.minSubtotalCents,125);
      assert.equal(Object.hasOwn(payload,'discountPercent'),false);
      // Percentage maintains its independent value; minimum remains integer minor units.
      await page.locator('#fd-promo-code').fill('PERCENT');
      await page.locator('#fd-promo-title').fill('Percent fixture');
      await page.locator('#fd-promo-type').selectOption('percent');
      await page.locator('#fd-promo-pct').fill('10');
      await page.locator('#fd-promo-min').fill('0');
      await page.locator('button[type=submit]').click();await page.waitForFunction(()=>window.writes.length===2);
      payload=await page.evaluate(()=>window.writes[1][2]);
      assert.equal(payload.discountPercent,10);assert.equal(payload.minSubtotalCents,0);assert.equal(Object.hasOwn(payload,'discountCents'),false);
      await show('discount',fx);
      assert.ok((await page.locator('.fd-list').innerText()).includes(display),fx.currency+' POS display');
      assert.equal(await page.locator('#fd-disc-threshold').inputValue(),fx.threshold);
      await page.locator('#fd-disc-code').fill('CURRENCY');
      await page.locator('#fd-disc-name').fill('Currency fixture');
      await page.locator('#fd-disc-kind').selectOption('fixed');
      await page.locator('#fd-disc-value').fill(fx.invalid);
      await assertNoWrite(forceSubmit);
      await page.locator('#fd-disc-value').fill(fx.value);
      await page.locator('#fd-disc-max').fill(fx.invalid);await assertNoWrite(forceSubmit);
      await page.locator('#fd-disc-max').fill('9007199254740992');await assertNoWrite(forceSubmit);
      await page.locator('#fd-disc-max').fill(fx.max);
      await page.locator('#fd-disc-min').fill(fx.invalid);await assertNoWrite(forceSubmit);
      await page.locator('#fd-disc-min').fill(fx.min);
      await page.locator('#fd-disc-approval').check();
      await page.locator('button[type=submit]').click();await page.waitForFunction(()=>window.writes.length===1);
      let request=await page.evaluate(()=>window.writes[0]);
      assert.deepEqual(request,['discount','/restaurants/3/pos/discount-definitions',{code:'CURRENCY',name:'Currency fixture',kind:'fixed',value:fx.minor,max_discount_cents:fx.maxMinor,min_subtotal_cents:fx.minMinor,requires_approval:true}]);
      await page.locator('#fd-disc-code').fill('PERCENT');await page.locator('#fd-disc-name').fill('Percent fixture');await page.locator('#fd-disc-value').fill('10.4');await page.locator('#fd-disc-max').fill('0');
      await page.locator('button[type=submit]').click();await page.waitForFunction(()=>window.writes.length===2);
      request=await page.evaluate(()=>window.writes[1]);
      assert.deepEqual(request[2],{code:'PERCENT',name:'Percent fixture',kind:'percent',value:10,max_discount_cents:0,min_subtotal_cents:0,requires_approval:false});
      const save=page.getByRole('button',{name:en.restaurantDiscounts.saveThreshold,exact:true});
      await page.locator('#fd-disc-threshold').fill(fx.invalid);await assertNoWrite(()=>save.click());
      await page.locator('#fd-disc-threshold').fill(fx.value);
      await save.click();await page.waitForFunction(()=>window.writes.length===3);
      assert.deepEqual(await page.evaluate(()=>window.writes[2]),['patch','/restaurants/3/publishing',{settings:{posApprovalPolicy:{discountAboveCents:fx.minor}}}]);
      await page.locator('#fd-disc-threshold').fill('0');await save.click();await page.waitForFunction(()=>window.writes.length===4);
      assert.equal(await page.evaluate(()=>window.writes[3][2].settings.posApprovalPolicy.discountAboveCents),0);
      await page.locator('#fd-disc-threshold').fill('');await save.click();await page.waitForFunction(()=>window.writes.length===5);
      assert.equal(await page.evaluate(()=>window.writes[4][2].settings.posApprovalPolicy.discountAboveCents),null);
      await show('discount',fx,{effective_role:'manager'});
      assert.equal(await page.locator('#fd-disc-threshold').isDisabled(),true);
      assert.equal(await save.count(),0);
    }
    for(const kind of ['promo','discount']){
      await page.evaluate(kind=>{window.failed=false;window.writes=[];window.toastErrors=[];window.render(kind,{currency_code:null})},kind);
      await page.getByText(en.restaurantDiscountCurrency.unavailable,{exact:true}).waitFor();
      assert.equal(await page.locator('button[type=submit]').isDisabled(),true);await assertNoWrite(forceSubmit);
      if(kind==='discount')assert.equal(await page.getByRole('button',{name:en.restaurantDiscounts.saveThreshold,exact:true}).isDisabled(),true);
    }
    // Malformed list reads cannot be mistaken for an empty, writable surface.
    for(const kind of ['promo','discount']){
      await page.evaluate(kind=>{window.failed=false;window.writes=[];window.toastErrors=[];window.reads=[];window.promoRows={};window.discountRows={};window.render(kind)},kind);
      await page.waitForFunction(kind=>window.reads.some(row=>row[0]===kind),kind);
      await page.getByRole('alert').waitFor();
      assert.equal(await page.locator('button[type=submit]').isDisabled(),true);
      await assertNoWrite(forceSubmit);
    }
    await show('discount',fixtures[0],{settings:{posApprovalPolicy:{discountAboveCents:'not-a-number'}}});
    assert.equal(await page.locator('#fd-disc-threshold').isDisabled(),true);
    assert.equal(await page.getByRole('button',{name:en.restaurantDiscounts.saveThreshold,exact:true}).isDisabled(),true);
    assert.deepEqual(errors,[]);
    assert.deepEqual(await page.evaluate(()=>window.toastErrors),[]);
  } finally { await browser?.close(); server.closeAllConnections?.(); await new Promise(resolve=>server.close(resolve)); }
});
