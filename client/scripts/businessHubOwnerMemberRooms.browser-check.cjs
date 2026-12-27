const test = require('node:test'), assert = require('node:assert/strict'), path = require('node:path'), fs = require('node:fs'), http = require('node:http');
const { build } = require('esbuild'), { chromium } = require('playwright-core');
test('real Owner console and My Work share scoped loading, failure/retry, dialog and mobile surface behavior', {timeout:60000}, async()=>{
  const root=path.resolve(__dirname,'..');
  const en=require('../src/locales/en.json'), ar=require('../src/locales/ar.json');
  const translations=catalog=>({bizG56:catalog.bizG56,common:catalog.common,businessHub:catalog.businessHub,booking:catalog.booking});
  const mocks={
    '../../../api/axios':`
      window.fixture={calls:[],writes:[],launch:'error',inbox:'error',job:'error',board:'valid',delay:null,resolveDelayed:null};
      const fail=status=>Promise.reject(Object.assign(new Error('fixture'),{response:{status}}));
      const api={get(path){const f=window.fixture;f.calls.push(path);
        if(path.endsWith('/owner/launch-readiness')){
          if(f.launch==='error')return fail(503);
          return Promise.resolve({data:{status:'live',progress:{done:1,total:1},verification:[],services:[]}});
        }
        if(path.endsWith('/work/me'))return Promise.resolve({data:{role:'employee',services:[],locations:[],managers:[],permissions:[]}});
        if(path.endsWith('/work/inbox')){
          if(f.inbox==='error')return fail(503);
          if(f.delay===path)return new Promise(resolve=>{f.resolveDelayed=resolve;});
          return Promise.resolve({data:{unread:1,items:[{id:'a',kind:'task',preview:path.includes('/402/')?'Current tenant note':'Prior tenant note',appointment_id:9,created_at:'2026-12-01T12:00:00Z'}]}});
        }
        if(path.endsWith('/work/board'))return Promise.resolve({data:f.board==='malformed'?{}:{lanes:{to_confirm:[],in_progress:[],today:[],upcoming:[],finish_up:[]},requests:[],tasks:[]}});
        if(path.endsWith('/handoff'))return fail(503);
        return fail(403);
      }};
      for(const method of ['post','put','patch','delete'])api[method]=async(path,body)=>{window.fixture.writes.push({method,path,body});throw Error('unexpected write')};
      export default api;`,
    '../../../api/authSessionEpoch':`export const currentAuthEpoch=()=>1;export const isCurrentAuthEpoch=()=>true;`,
    '../../../hooks/useAccessProjection':`export const ACCESS_CHANGED_EVENT='oxsteed:access-changed';`,
    '../../../hooks/useAuth':`export const useAuth=()=>({user:{id:'fixture'}});`,
    '../../../api/bookings':`export const getBookingChecklist=async()=>({items:[]});`,
  };
  const contents=`import React,{useState} from'react';import{createRoot}from'react-dom/client';import{createInstance}from'i18next';import{I18nextProvider}from'react-i18next';import{MemoryRouter}from'react-router-dom';import Owner from './src/components/businessHub/g56/BusinessOwnerConsole';import MyWork from './src/components/businessHub/g56/TeamMemberWork';
  const i18n=createInstance();await i18n.init({lng:'en',resources:{en:{translation:${JSON.stringify(translations(en))}},ar:{translation:${JSON.stringify(translations(ar))}}}});
  function App(){const [mode,setMode]=useState('owner'),[id,setId]=useState(401);window.renderFixture=(m,b)=>{setMode(m);setId(b)};return <main>{mode==='owner'?<Owner businessId={id} role="owner"/>:<MyWork businessId={id} role="employee"/>}</main>}
  window.arabic=async()=>{await i18n.changeLanguage('ar');document.documentElement.dir='rtl';document.documentElement.setAttribute('data-theme','dark')};
  createRoot(document.getElementById('root')).render(<I18nextProvider i18n={i18n}><MemoryRouter><App/></MemoryRouter></I18nextProvider>);`;
  const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents},bundle:true,write:false,format:'esm',jsx:'automatic',loader:{'.css':'empty'},define:{'import.meta.env':'{}'},plugins:[{name:'fixture',setup(p){p.onResolve({filter:/.*/},args=>mocks[args.path]?{path:args.path,namespace:'fixture'}:null);p.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:mocks[args.path],loader:'js'}));}}]});
  const css=['src/styles/BusinessHubPage.css','src/styles/BusinessOperatorAcceptance.css','src/components/businessHub/g56/g56.css'].map(p=>fs.readFileSync(path.join(root,p),'utf8')).join('\n');
  const server=http.createServer((req,res)=>{if(req.url==='/bundle.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle.outputFiles[0].text)}else{res.setHeader('Content-Type','text/html');res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>*{box-sizing:border-box} body{margin:0; font-family: sans-serif}main{padding:8px;max-width:100%}'+css+'</style></head><body><div id="root"></div><script type="module" src="/bundle.js"></script></body></html>')}}).listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  let browser;
  try{
    browser=await chromium.launch({headless:true,channel:'chrome'});
    const page=await browser.newPage({viewport:{width:1280,height:800}});
    page.setDefaultTimeout(6500);
    const errors=[];page.on('pageerror',err=>{errors.push(err.message);console.error('fixture page error',err.message)});
    await page.route('**/*',route=>route.request().url().startsWith('http://127.0.0.1:')?route.continue():route.abort());
    await page.goto('http://127.0.0.1:'+server.address().port);
    const launch=page.locator('.g56-state-panel').filter({has:page.getByRole('heading',{name:en.bizG56.launch.title,exact:true})});
    await launch.getByRole('alert').waitFor();
    await page.evaluate(()=>window.fixture.launch='ready');
    await launch.getByRole('button',{name:en.common.retry}).click();
    await page.getByText(en.bizG56.launch.noServices,{exact:true}).waitFor();
    await page.evaluate(()=>window.renderFixture('work',401));
    const inbox=page.locator('.g56-state-panel').filter({has:page.getByRole('heading',{name:en.bizG56.work.inbox,exact:true})});
    await inbox.getByRole('alert').waitFor();
    await page.evaluate(()=>window.fixture.inbox='ready');
    await inbox.getByRole('button',{name:en.common.retry}).click();
    await page.getByText('Prior tenant note',{exact:false}).waitFor();
    const open=page.getByRole('button',{name:en.bizG56.work.open,exact:true}).first();
    await open.click();
    const dialog=page.getByRole('dialog',{name:en.bizG56.job.title});
    await dialog.getByRole('alert').waitFor();
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'detached'});
    assert.equal(await open.evaluate(el=>el===document.activeElement),true);
    await page.evaluate(()=>{window.fixture.delay='/businesses/402/work/inbox';window.fixture.board='malformed';window.renderFixture('work',402)});
    await page.waitForFunction(()=>typeof window.fixture.resolveDelayed==='function');
    assert.equal(await page.getByText('Prior tenant note',{exact:false}).count(),0);
    await page.evaluate(()=>window.fixture.resolveDelayed({data:{unread:0,items:[]}}));
    await page.getByText(en.bizG56.work.inboxEmpty,{exact:true}).waitFor();
    const boardError=page.locator('.g56-state-panel').filter({has:page.getByRole('heading',{name:en.bizG56.work.board,exact:true})});
    await boardError.getByRole('alert').waitFor();
    await page.evaluate(()=>window.fixture.board='valid');
    await boardError.getByRole('button',{name:en.common.retry,exact:true}).click();
    await page.getByText(en.bizG56.work.requestsEmpty,{exact:true}).waitFor();
    await page.setViewportSize({width:320,height:800});
    await page.evaluate(()=>window.arabic());
    await page.getByRole('heading',{name:ar.bizG56.tabs.myWork,exact:true,level:2}).waitFor();
    await page.evaluate(()=>{window.fixture.delay=null;window.dispatchEvent(new Event('oxsteed:access-changed'))});
    await page.getByText('Current tenant note',{exact:false}).waitFor();
    await page.getByRole('button',{name:ar.bizG56.work.open,exact:true}).first().click();
    const mobileDialog=page.getByRole('dialog',{name:ar.bizG56.job.title});
    await mobileDialog.getByRole('alert').waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.dir),'rtl');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth),true);
    const small=await page.locator('.g56-workspace button:visible').evaluateAll(els=>els.map(el=>({w:el.getBoundingClientRect().width,h:el.getBoundingClientRect().height})).filter(x=>x.w<43.9||x.h<43.9));
    assert.deepEqual(small,[]);
    await page.keyboard.press('Escape');await mobileDialog.waitFor({state:'detached'});
    assert.deepEqual(await page.evaluate(()=>window.fixture.writes),[]);
    assert.deepEqual(errors,[]);
  }finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
});
