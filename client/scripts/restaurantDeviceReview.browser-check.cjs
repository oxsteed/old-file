// Real device-review/printer components, actual scoped CSS and legacy locale
// catalogs. Every data read/write is synthetic. The browser cannot reach live APIs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const locales = Object.fromEntries(['en','ar','fr'].map(lang => [lang, require(`../src/locales/${lang}.json`)]));
const captures = process.env.DEVICE_REVIEW_ARTIFACT_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'device-review-acceptance-'));
const entry = `import React from 'react';
import {createRoot} from 'react-dom/client';
import Offline from './src/pages/food/RestaurantOfflineCardQueue.jsx';
import Printer from './src/pages/food/PrinterSettingsPanel.jsx';
import './src/styles/FoodPages.css';
import './src/styles/FoodExperience.css';
const locales=${JSON.stringify(locales)};
const root=createRoot(document.getElementById('root'));
window.render=(lang='en',kind='offline',restaurantId=7)=>{
  window.lang=lang;
  window.t=(key,options={})=>{
    const value=key.split('.').reduce((v,k)=>v?.[k],locales[lang]);
    let out=typeof value==='string'?value:typeof options==='string'?options:options?.defaultValue||key;
    for(const [k,v] of Object.entries(typeof options==='object'&&options?options:{}))out=out.replaceAll('{{'+k+'}}',String(v));
    return out;
  };
  const restaurant={id:restaurantId,currency_code:'USD',display_name:'Fixture Kitchen',locations:[{id:5,name:'Front counter',is_primary:true},{id:6,name:'Pickup counter'}]};
  root.render(<main key={lang+'-'+kind+'-'+restaurantId} className="food-experience food-experience--operator"><div className="fd-page">{kind==='offline'?<Offline restaurant={restaurant}/>:<Printer t={window.t} restaurant={restaurant}/>}</div></main>);
};window.render();`;
const mocks = {
  '../../api/axios': `export default {get:(url,opts)=>window.request('get',url,opts),put:(url,body)=>window.request('put',url,body),post:(url,body)=>window.request('post',url,body)};`,
  'react-i18next': `export const useTranslation=()=>({t:window.t,i18n:{language:window.lang,resolvedLanguage:window.lang}});`,
  'react-hot-toast': `export default {success:(message)=>window.toasts.push({type:'success',message}),error:(message)=>window.toasts.push({type:'error',message})};`,
};
const fixtureScript = `
window.queueMode='pending';window.printerMode='good';window.calls=[];window.toasts=[];window.readWaiters=[];window.actionWaiters=[];
const payments=[
  {offline_id:'pay-jpy',amount_cents:1200,currency_code:'JPY',status:'requires_reconciliation',review_reasons:['over_transaction_limit'],food_order_id:11,collected_at:'2026-12-26T10:10:00Z'},
  {offline_id:'pay-unknown',amount_cents:500,currency_code:null,status:'requires_reconciliation',review_reasons:['order_not_found'],food_order_id:12,collected_at:'2026-12-26T10:12:00Z'}
];
const permits=[{id:'permit-kwd',amount_cents:1234,currency_code:'KWD',status:'issued',food_order_id:13,expires_at:'2026-12-26T10:00:00Z'},{id:'pay-jpy',amount_cents:1200,currency_code:'JPY'}];
window.request=async(method,url,body)=>{
  window.calls.push({method,url,body});
  if(method==='get'&&url.endsWith('/pos/offline-card/open')){
    if(window.queueMode==='pending')await new Promise(r=>window.readWaiters.push(r));
    if(window.queueMode==='error')throw Error('synthetic queue outage');
    return {data:window.queueMode==='empty'?{payments:[],permits:[]}:{payments,permits}};
  }
  if(method==='post'&&url.endsWith('/resolve')){
    await new Promise(r=>window.actionWaiters.push(r));window.queueMode='empty';return {data:{resolved:true}};
  }
  if(method==='get'&&url.endsWith('/printer-settings')){
    if(window.printerMode==='error')throw Error('synthetic read error');
    const loc=body.params.locationId;
    return {data:{settings:{locationId:loc,enabled:true,host:loc==='5'?'192.0.2.5':'192.0.2.6',port:9100,drawerKickOnCash:true}}};
  }
  if(method==='put'&&url.endsWith('/printer-settings'))return {data:{settings:{...body}}};
  if(method==='post'&&url.endsWith('/printer-test')){await new Promise(r=>window.actionWaiters.push(r));return {data:{queued:true}};}
  if(method==='post'&&url.endsWith('/print-allergen-labels'))return {data:{queued:true}};
  throw Error('Unexpected synthetic request: '+method+' '+url);
};`;

test('offline card queue renders recorded JPY/KWD amounts, handles unknown currency and pending/error without risky actions; printer actions and scoped settings remain mobile-accessible', {timeout:120000}, async()=>{
  const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:entry},bundle:true,write:false,outfile:'app.js',jsx:'automatic',plugins:[{name:'device-review-mocks',setup(b){b.onResolve({filter:/.*/},({path:target})=>Object.hasOwn(mocks,target)?{path:target,namespace:'fixture'}:undefined);b.onLoad({filter:/.*/,namespace:'fixture'},({path:target})=>({contents:mocks[target],loader:'jsx',resolveDir:root}));}}]});
  const script=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text;
  const css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
  const globals=fs.readFileSync(path.join(root,'src/index.css'),'utf8').replace(/^@(?:import|config).*$/gm,'');
  const html=`<!doctype html><html lang="en" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${globals}\n*{box-sizing:border-box}body{margin:0}button,input,select{font:inherit}\n${css}</style></head><body><div id="root"></div><script>${fixtureScript}</script><script src="/app.js"></script></body></html>`;
  const browser=await chromium.launch({channel:'chrome',headless:true});
  fs.mkdirSync(captures,{recursive:true});
  try{
    const page=await browser.newPage({viewport:{width:390,height:850}});const errors=[],unexpected=[];page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>{const url=new URL(route.request().url());if(url.origin!=='http://device-review.test'||!['/','/app.js'].includes(url.pathname)){unexpected.push(url.origin+url.pathname);return route.abort();}return route.fulfill(url.pathname==='/app.js'?{contentType:'text/javascript',body:script}:{contentType:'text/html',body:html});});
    await page.goto('http://device-review.test/');
    await page.getByRole('status').getByText(locales.en.food.common.loading,{exact:true}).waitFor();
    await page.evaluate(()=>{window.queueMode='good';window.readWaiters.splice(0).forEach(r=>r())});
    const queue=page.locator('.fd-pos-offline-review');
    const jpy=queue.locator('.fd-card').filter({hasText:'Order #11'}),kwd=queue.locator('.fd-card').filter({hasText:'Order #13'}),unknown=queue.locator('.fd-card').filter({hasText:'Order #12'});
    await jpy.waitFor();assert.equal(await queue.locator('.fd-card').count(),3);
    assert.equal(await jpy.locator('strong').textContent(),new Intl.NumberFormat('en',{style:'currency',currency:'JPY'}).format(1200));
    assert.equal(await kwd.locator('strong').textContent(),new Intl.NumberFormat('en',{style:'currency',currency:'KWD'}).format(1.234));
    assert.match(await unknown.locator('strong').textContent(),/500 minor units; currency not recorded/);
    assert.equal(await unknown.getByRole('button').first().isDisabled(),true);
    const responsive=async(kind)=>{
      for(const [width,lang,theme,size] of [[1280,'en','light',16],[390,'en','light',16],[320,'ar','dark',20],[390,'fr','dark',20]]){
        await page.setViewportSize({width,height:900});
        await page.evaluate(({kind,lang,theme,size})=>{document.documentElement.lang=lang;document.documentElement.dir=lang==='ar'?'rtl':'ltr';document.documentElement.className=theme==='dark'?'dark':'';document.documentElement.dataset.theme=theme;document.documentElement.style.fontSize=size+'px';window.render(lang,kind);},{kind,lang,theme,size});
        const panel=page.locator(kind==='offline'?'.fd-pos-offline-review':'.fd-pos-printer');
        await panel.locator(kind==='offline'?'.fd-card':'.fd-field').first().waitFor();
        if(kind==='offline')await panel.locator('.fd-card').nth(2).waitFor();
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,`${kind} ${width} ${lang} ${theme} overflows`);
        const sizes=await panel.locator('input:not([type=hidden]),select,button').evaluateAll(es=>es.filter(e=>e.getClientRects().length).map(e=>({label:e.getAttribute('aria-label')||e.textContent,w:e.getBoundingClientRect().width,h:e.getBoundingClientRect().height})));
        assert.deepEqual(sizes.filter(v=>v.w<43.5||v.h<43.5),[],`${kind} ${width} ${lang} touch targets`);
        await page.screenshot({path:path.join(captures,`${kind}-${width}-${lang}-${theme}-${size}.png`),fullPage:true});
      }
      await page.evaluate(kind=>{document.documentElement.lang='en';document.documentElement.dir='ltr';document.documentElement.className='';document.documentElement.dataset.theme='light';document.documentElement.style.fontSize='16px';window.render('en',kind)},kind);
    };
    await responsive('offline');
    await jpy.waitFor();
    await jpy.getByRole('button',{name:locales.en.food.offlineCard.accept}).click();
    assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.method==='post').length),0);
    await jpy.getByRole('textbox').fill('Synthetic reviewed');await jpy.getByRole('button',{name:locales.en.food.offlineCard.accept}).click();
    await page.waitForFunction(()=>window.actionWaiters.length===1);assert.equal(await kwd.getByRole('button').first().isDisabled(),true);
    assert.deepEqual(await page.evaluate(()=>window.calls.find(c=>c.method==='post')),{method:'post',url:'/restaurants/7/pos/offline-card/pay-jpy/resolve',body:{action:'accept',note:'Synthetic reviewed'}});
    await page.evaluate(()=>window.actionWaiters.splice(0).forEach(r=>r()));await queue.waitFor({state:'detached'});
    await page.evaluate(()=>{window.queueMode='error';window.render('en','offline',8)});await queue.getByRole('alert').waitFor();
    await page.evaluate(()=>{window.queueMode='good'});await queue.getByRole('button',{name:locales.en.food.common.retry}).click();await queue.locator('.fd-card').nth(2).waitFor();

    await page.evaluate(()=>window.render('en','printer'));
    const printer=page.locator('.fd-pos-printer');
    await printer.getByLabel(locales.en.printer.hostLabel).waitFor();
    await responsive('printer');
    await printer.getByLabel(locales.en.printer.locationLabel).selectOption('6');
    await printer.getByLabel(locales.en.printer.hostLabel).waitFor();
    assert.equal(await printer.getByLabel(locales.en.printer.hostLabel).inputValue(),'192.0.2.6');
    await printer.getByRole('button',{name:locales.en.printer.printTest,exact:true}).click();
    await page.waitForFunction(()=>window.actionWaiters.length===1);
    assert.equal(await printer.getByRole('button',{name:locales.en.printer.save,exact:true}).isDisabled(),true);
    assert.equal(await printer.getByLabel(locales.en.printer.locationLabel).isDisabled(),true);
    await page.evaluate(()=>window.actionWaiters.splice(0).forEach(r=>r()));
    await printer.getByRole('status').getByText(locales.en.printer.testQueued,{exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>window.calls.find(c=>c.url.endsWith('/printer-test')).body),{locationId:'6'});
    await page.screenshot({path:path.join(captures,'printer-queued.png'),fullPage:true});
    await page.evaluate(()=>{window.printerMode='error';window.render('en','printer',8)});await printer.getByRole('alert').waitFor();
    assert.equal(await printer.getByRole('button',{name:locales.en.printer.save,exact:true}).isDisabled(),true);
    assert.equal(await printer.getByRole('button',{name:locales.en.printer.printTest,exact:true}).isDisabled(),true);
    await page.evaluate(()=>{window.printerMode='good'});await printer.getByRole('button',{name:locales.en.food.common.retry}).click();await printer.getByLabel(locales.en.printer.hostLabel).waitFor();assert.equal(await printer.getByRole('button',{name:locales.en.printer.save,exact:true}).isEnabled(),true);
    assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);console.log('Device-review visual captures:',captures);
  }finally{await browser.close();}
});
