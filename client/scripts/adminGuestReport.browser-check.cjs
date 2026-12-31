const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const {build} = require('esbuild');
const {chromium} = require('playwright-core');

test('guest report detail never opens transcript until an authorized investigator explicitly supplies a logged reason', {timeout: 90000}, async ()=>{
  const root=path.resolve(__dirname,'..');
  const en=require('../src/locales/en.json');
  const resources={adminReports:en.adminReports,superConversations:en.superConversations,adminOpsAudit:en.adminOpsAudit};
  const fixture={
    '../../hooks/useAuth':"export const useAuth=()=>({user:{id:window.role,role:window.role}});",
    '../../i18n':"export default {language:'en',t:(key)=>key};",
    '../../lib/adminApi':`export default {get:async(url,config={})=>{
      window.calls.push({url,headers:config.headers||{},params:config.params||{}});
      if(url.includes('/admin/super/guest-inquiries/'))return {data:{guest_inquiry:{message:'Synthetic original',guest_email:'private-not-rendered@example.invalid'},messages:[{id:1,sender_type:'guest',created_at:'2026-01-01T00:00:00Z',content:'Synthetic reported message'}],messages_total:51,messages_page:config.params.page||2,messages_limit:50,proof_of_payments:[{description:'private-artifact-not-rendered'}]}};
      return {data:{report:{id:'fixture-report',target_type:'guest_inquiry',target_id:'00000000-0000-4000-8000-000000000001',reason:'harassment',description:'Fixture description',status:window.reportStatus||'pending',created_at:'2026-01-01T00:00:00Z'}}};
    },put:async(url,body)=>{window.calls.push({url,body});window.reportStatus='dismissed';return {data:{}}}};`,
    '../hooks/useDestructiveConfirm':"export default ()=>({confirmDestructive:async()=>true,dialog:null});",
    'react-i18next':"export const useTranslation=()=>({t:window.translate});",
  };
  const bundle=await build({
    stdin:{resolveDir:root,loader:'jsx',contents:`import React from 'react';import{createRoot}from'react-dom/client';import{MemoryRouter,Routes,Route}from'react-router-dom';import Report from './src/admin/pages/ReportDetailPage';
    const catalog=${JSON.stringify(resources)};window.calls=[];window.translate=(key,args={})=>Object.entries(args).reduce((v,[k,x])=>v.replaceAll('{{'+k+'}}',String(x)),key.split('.').reduce((o,k)=>o?.[k],catalog)||args?.defaultValue||key);
    const root=createRoot(document.getElementById('root'));let rev=0;window.render=(role)=>{window.role=role;root.render(<MemoryRouter key={++rev} initialEntries={['/report/fixture']}><Routes><Route path='/report/:id' element={<Report/>}/></Routes></MemoryRouter>)};window.render('admin');`},
    bundle:true,write:false,jsx:'automatic',loader:{'.css':'empty'},define:{'import.meta.env':'{}'},
    plugins:[{name:'guest-report-fixtures',setup(p){p.onResolve({filter:/.*/},a=>Object.hasOwn(fixture,a.path)?{path:a.path,namespace:'fixture'}:undefined);p.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:fixture[a.path],loader:'jsx'}));}}],
  });
  const server=http.createServer((req,res)=>{
    if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle.outputFiles[0].contents);}
    else{res.setHeader('Content-Type','text/html');res.end('<!doctype html><div id="root"></div><script type="module" src="/app.js"></script>');}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  try{
    browser=await chromium.launch({channel:'chrome',headless:true});
    const page=await browser.newPage(),errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.getByText('Fixture description').waitFor();
    assert.equal(await page.getByRole('button',{name:'Open with audit'}).count(),0);
    assert.equal(await page.getByRole('button',{name:'Warn',exact:true}).count(),0);
    assert.equal(await page.getByRole('button',{name:'Remove',exact:true}).count(),0);
    assert.equal(await page.evaluate(()=>window.calls.some(c=>c.url.includes('/guest-inquiries/'))),false);
    await page.evaluate(()=>window.render('super_admin'));
    const open=page.getByRole('button',{name:'Open with audit'});
    await open.waitFor();
    assert.equal(await open.isDisabled(),true);
    assert.equal(await page.evaluate(()=>window.calls.some(c=>c.url.includes('/guest-inquiries/'))),false);
    await page.getByLabel('Why do you need access? (min 10 characters)').fill('Reviewed synthetic report');
    await open.click();
    await page.getByText('Synthetic reported message',{exact:true}).waitFor();
    assert.equal(await page.getByText('private-not-rendered@example.invalid').count(),0);
    assert.equal(await page.getByText('private-artifact-not-rendered').count(),0);
    assert.deepEqual(await page.evaluate(()=>window.calls.find(c=>c.url.includes('/guest-inquiries/'))),{
      url:'/admin/super/guest-inquiries/00000000-0000-4000-8000-000000000001',
      headers:{'x-break-glass-reason':'Reviewed synthetic report'},params:{limit:50}
    });
    await page.getByRole('button',{name:'Previous'}).click();
    assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.url.includes('/guest-inquiries/')).at(-1).params.page),1);
    await page.evaluate(()=>{window.reportStatus='escalated';window.render('super_admin')});
    // The pending report also has a button named Dismiss Report. Wait
    // specifically for the escalated closure form, not the previous view
    // that may still be mounted while React commits the fixture change.
    const closure=page.locator('form').filter({has:page.locator('#guest-report-closure-reason')});
    const dismiss=closure.getByRole('button',{name:'Dismiss Report',exact:true});
    await closure.waitFor();
    assert.equal(await dismiss.isDisabled(),true);
    assert.equal(await closure.getByLabel('Admin Notes',{exact:true}).isDisabled(),true);
    await page.getByLabel('Why do you need access? (min 10 characters)').fill('Investigate escalated guest case');
    await page.getByRole('button',{name:'Open with audit'}).click();
    await page.getByText('Synthetic reported message',{exact:true}).waitFor();
    await page.getByLabel('Admin Notes',{exact:true}).fill('Reviewed evidence and resolved safety concerns');
    assert.equal(await dismiss.isEnabled(),true);
    await dismiss.click();
    await page.waitForFunction(()=>window.calls.some(c=>c.body?.action==='dismiss'));
    assert.deepEqual(await page.evaluate(()=>window.calls.find(c=>c.body?.action==='dismiss').body),{action:'dismiss',action_taken:'Reviewed evidence and resolved safety concerns'});
    assert.deepEqual(errors,[]);
  }finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
});
