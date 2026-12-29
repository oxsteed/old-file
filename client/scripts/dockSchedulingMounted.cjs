'use strict';
// Opt-in, socket-only acceptance. The isolated Express app supplies the
// real dock router with an injected viewer and a restricted synthetic role.
const {build}=require('esbuild');
const path=require('node:path');
const fs=require('node:fs');
const assert=require('node:assert/strict');
const root=path.join(__dirname,'..');

async function compile() {
  const bundle=await build({
    stdin:{resolveDir:root,loader:'jsx',contents:`
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import i18n from 'i18next';
      import {initReactI18next} from 'react-i18next';
      import DockScheduling from './src/pages/logistics/DockScheduling';
      const lang=document.documentElement.lang;
      i18n.use(initReactI18next).init({lng:lang,resources:{[lang]:{translation:window.messages}},interpolation:{escapeValue:false}});
      createRoot(document.getElementById('root')).render(<DockScheduling mode={window.surface} initialDay={window.day}/>);
    `},
    bundle:true,write:false,jsx:'automatic',outdir:'fixture',nodePaths:(process.env.NODE_PATH||'').split(path.delimiter).filter(Boolean),
    plugins:[{name:'synthetic',setup(b){
      b.onResolve({filter:/\/(AuthContext|api\/axios)$/},args=>({path:args.path,namespace:'mock'}));
      b.onLoad({filter:/.*/,namespace:'mock'},args=>({resolveDir:root,contents:args.path.endsWith('AuthContext')
        ? 'export const useAuth=()=>({user:window.viewer})'
        : 'import axios from "axios"; export default axios.create({baseURL:"/api"});'}));
    }}],
  });
  return {js:bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,
    css:fs.readFileSync(path.join(root,'src/index.css'),'utf8')+'\n'+bundle.outputFiles.find(f=>f.path.endsWith('.css')).text};
}
module.exports=async function mounted({app,one,staff,day,setViewer}) {
  const {chromium}=require('playwright-core');
  const {js,css}=await compile();
  const messages={};
  for (const lang of ['en','ar']) messages[lang]={logistics:require('../src/locales/'+lang+'.json').logistics};
  app.get('/fixture.js',(req,res)=>res.type('js').send(js));
  app.get('/fixture',(req,res)=>{
    const lang=req.query.lang==='ar'?'ar':'en', mode=req.query.mode==='operator'?'operator':'carrier';
    const viewer=mode==='operator'?{id:staff.actor.userId,role:'employee',logistics_role:'warehouse_operator'}:
      {id:one.actor.userId,role:'customer',logistics_role:'business_buyer'};
    setViewer(viewer);
    const data=JSON.stringify({messages:messages[lang],viewer,day,surface:mode}).replace(/</g,'\\u003c');
    res.type('html').send(`<!doctype html><html lang="${lang}" dir="${lang==='ar'?'rtl':'ltr'}" class="${lang==='ar'?'dark':''}">
      <head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}
      body{font-family:system-ui;padding:12px;margin:0}</style></head>
      <body><main id="root"></main><script>Object.assign(window,${data})</script><script type="module" src="/fixture.js"></script></body></html>`);
  });
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
  let browser,unblock;
  try {
    const origin='http://127.0.0.1:'+server.address().port;
    browser=await chromium.launch({headless:true,...(process.env.DOCK_CHROME_PATH?
      {executablePath:process.env.DOCK_CHROME_PATH}:{channel:'chrome'})});
    const page=await browser.newPage();
    await page.clock.install();
    page.setDefaultTimeout(15000);
    const errors=[], attempts=[];
    let fail=true,failFloor=true,floorReads=0;
    const wait=new Promise(resolve=>{unblock=resolve;});
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',async route=>{
      const url=route.request().url();
      if (!url.startsWith(origin+'/')) return route.abort();
      if (url.endsWith('/board') && fail) {
        fail=false;
        await wait;
        return route.fulfill({status:503,json:{code:'fixture'}});
      }
      if (url.endsWith('/floor')) {
        floorReads++;
        if (failFloor) { failFloor=false;return route.fulfill({status:503,json:{code:'fixture'}}); }
      }
      if (url.endsWith('/commands')) {
        attempts.push(route.request().postDataJSON());
        if (attempts.length===1) {
          assert.equal((await route.fetch()).status(),201);
          return route.abort('failed');
        }
      }
      return route.continue();
    });
    const area=page.locator('.dy-room');
    const field=name=>area.locator('[name="'+name+'"]');
    const click=label=>area.getByRole('button',{name:label,exact:true}).click();
    const open=async(mode,lang,width)=>{
      await page.setViewportSize({width,height:900});
      await page.goto(origin+'/fixture?mode='+mode+'&lang='+lang);
      await field('grant').selectOption(mode==='operator'?staff.grant:one.grant);
    };
    const layout=async(name,dir)=>{
      const result=await area.evaluate(el=>({
        dir:document.dir,overflow:document.documentElement.scrollWidth-innerWidth,
        bad:[...el.querySelectorAll('input,select,button,summary')].filter(n=>n.checkVisibility()).filter(n=>{
          const r=n.getBoundingClientRect();
          return r.width<44 || r.height<44 || r.left< -1 || r.right>innerWidth+1 ||
            (n.matches('input,select')?!n.labels.length:!n.innerText.trim());
        }).map(n=>n.outerHTML.slice(0,90)),
      }));
      assert.equal(result.dir,dir);
      assert.deepEqual(result.bad,[]);
      assert.ok(result.overflow<=1);
      assert.doesNotMatch(await area.innerText(),/logistics\.|undefined|NaN/);
      if (process.env.WMS_SCREENSHOTS) await area.screenshot({path:path.join(process.env.WMS_SCREENSHOTS,name+'.png')});
    };
    const ar=messages.ar.logistics.dock,en=messages.en.logistics.dock;
    await open('carrier','ar',320);
    await area.getByRole('status').waitFor();
    unblock();
    await area.getByRole('alert').getByRole('button').press('Enter');
    await area.getByText(ar.empty,{exact:true}).waitFor();
    assert.equal(await area.getByRole('button',{name:ar.floorEnter,exact:true}).count(),0);
    await click(ar.new);
    await field('load').selectOption('LIGHT');
    await field('start').selectOption({index:1});
    await field('door').selectOption('A');
    await layout('dock-mobile-book','rtl');
    await click(ar.book);
    await click(messages.ar.logistics.custody.retry);
    await area.getByRole('article').waitFor();
    assert.deepEqual(attempts[0],attempts[1]);
    assert.equal(attempts.length,2);
    await open('operator','en',1366);
    await area.getByRole('article').waitFor();
    await layout('dock-desktop-calendar','ltr');
    await click(en.reassign);
    await field('start').selectOption({index:1});
    await field('door').selectOption('B');
    await click(en.reassign);
    await area.getByText(en.saved,{exact:true}).waitFor();
    await area.locator('summary').click();
    await layout('dock-desktop-setup','ltr');
    await open('carrier','ar',320);
    await click(ar.reschedule);
    await field('start').selectOption({index:2});
    await field('door').selectOption('C');
    await click(ar.reschedule);
    await area.getByRole('article').waitFor();
    await click(ar.cancel);
    await click(ar.confirm);
    await area.getByText(ar.empty,{exact:true}).waitFor();
    await open('operator','ar',320);
    await area.locator('summary').click();
    await layout('dock-mobile-setup','rtl');
    await click(ar.floorEnter);
    await area.getByRole('alert').getByRole('button').click();
    await area.getByRole('heading',{name:ar.floorTitle}).waitFor();
    await area.getByText(ar.floorMetricsUnavailable,{exact:true}).waitFor();
    assert.equal(await area.getByRole('button',{name:ar.reassign,exact:true}).count(),0);
    const floor=area.locator('.dy-floor');
    assert.doesNotMatch(await floor.innerText(),/Carrier One|Other carrier|HEAVY/);
    await layout('dock-mobile-floor','rtl');
    const reads=floorReads;
    const manualResponse=page.waitForResponse(response=>response.url().endsWith('/floor')&&response.status()===200);
    await click(messages.ar.logistics.custody.refresh);
    await manualResponse;
    await area.locator('[aria-busy="false"] .dy-floor').waitFor();
    assert.equal(floorReads,reads+1);
    // A background refresh uses the same actual restricted endpoint. A
    // failure must hide the existing board instead of treating it as empty.
    failFloor=true;
    const autoResponse=page.waitForResponse(response=>response.url().endsWith('/floor')&&response.status()===503);
    await page.clock.fastForward(31000);
    await autoResponse;
    await area.getByRole('alert').getByRole('button').waitFor();
    assert.equal(await floor.count(),0);
    assert.equal(floorReads,reads+2);
    await area.getByRole('alert').getByRole('button').click();
    await area.getByRole('heading',{name:ar.floorTitle}).waitFor();
    assert.equal(await field('grant').count(),0);
    const beforeExit=floorReads;
    await click(ar.floorExit);
    await area.locator('summary').waitFor();
    await page.clock.fastForward(31000);
    assert.equal(floorReads,beforeExit);
    await open('operator','en',1366);
    await click(en.floorEnter);
    await area.getByRole('heading',{name:en.floorTitle}).waitFor();
    await layout('dock-desktop-floor','ltr');
    assert.deepEqual(errors,[]);
  } finally {
    unblock?.();
    await browser?.close();
    await new Promise(resolve=>server.close(resolve));
  }
};
module.exports.compile=compile;
