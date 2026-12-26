const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const http=require('node:http');
const {build}=require('esbuild');
const {chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
const credit=require('../src/i18n/locales/en/credit.json');
const labels=credit.statements.auditRequests;

test('audit queue and invitation distinguish error, request status, verification and acceptance', {timeout:120000}, async()=>{
  const apiMock=`
    export default {
      get: async (url,opts)=>{window.calls.push({method:'get',url,opts});if(window.failed)throw {response:{data:{error:{message:'Synthetic outage'}}}};return {data:{requests:[{id:11,title:'Synthetic audit',auditType:'financial',status:'in_review',createdAt:'2026-12-25',approvedCount:1,evidenceCount:3},{id:12,title:'Unknown audit state',auditType:'other',status:'unknown_state',createdAt:'2026-12-25'}]}}},
      post:async(url,body)=>{window.calls.push({method:'post',url,body});if(url.endsWith('/verify'))return {data:{invitationId:'synthetic-invite',expiresAt:'2030-01-01T10:00:00Z'}};if(url.endsWith('/accept')){if(window.acceptFails)throw {response:{status:401,data:{error:{message:'Synthetic sign-in required'}}}};return {data:{}}};return {data:{request:{id:99}}}}
    };
  `;
  const mocks={
    '../../api/axios':apiMock,
    '../../components/Navbar':'export default ()=> <nav aria-label="global navigation" />;',
    '../../components/Footer':'export default ()=> <footer />;',
    '../../components/PageMeta':'export default ()=>null;',
    '../../components/statements/AuditRequestDetail':'export default ({requestId})=><p>Opened synthetic detail {requestId}</p>;',
  };
  const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`
    import React from 'react';import {createRoot} from 'react-dom/client';import {MemoryRouter} from 'react-router-dom';import {createInstance} from 'i18next';import {I18nextProvider} from 'react-i18next';
    import AuditRequests from './src/pages/food/AuditRequestsPage';import AcceptAudit from './src/pages/food/AcceptAuditInvitationPage';
    const i18n=createInstance();await i18n.init({lng:'en',fallbackLng:'en',defaultNS:'credit',resources:{en:{credit:${JSON.stringify(credit)}}},interpolation:{escapeValue:false}});
    const root=createRoot(document.getElementById('root'));window.calls=[];window.failed=true;window.acceptFails=true;let id=0;
    window.render=(invite)=>root.render(<I18nextProvider i18n={i18n}><MemoryRouter key={++id} initialEntries={['/audit?id=synthetic-invite']}>{invite?<AcceptAudit/>:<AuditRequests/>}</MemoryRouter></I18nextProvider>);window.render(false);
  `},bundle:true,write:false,jsx:'automatic',format:'esm',loader:{'.css':'empty'},plugins:[{name:'audit-fixture',setup(p){
    p.onResolve({filter:/.*/},a=>Object.hasOwn(mocks,a.path)?{path:a.path,namespace:'fixture'}:undefined);
    p.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));
  }}]});
  const css=['src/styles/FoodExperience.css','src/styles/FoodFinanceExperience.css','src/pages/food/AuditFinanceExperience.css'].map(f=>fs.readFileSync(path.join(root,f),'utf8')).join('\n');
  const server=http.createServer((req,res)=>{
    if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle.outputFiles[0].contents);}
    else{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0;padding:12px}${css}</style><div id="root"></div><script type="module" src="/app.js"></script>`);}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  try{
    browser=await chromium.launch({headless:true,channel:'chrome'});
    const page=await browser.newPage({viewport:{width:390,height:844}});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    const origin=`http://127.0.0.1:${server.address().port}/`;await page.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());
    await page.goto(origin);
    await page.getByRole('alert').filter({hasText:'Synthetic outage'}).waitFor();
    assert.equal(await page.getByText(labels.noRequests,{exact:true}).isVisible(),false);
    await page.evaluate(()=>window.failed=false);
    await page.getByRole('button',{name:labels.retry,exact:true}).click();
    await page.getByText('Synthetic audit',{exact:true}).waitFor();
    assert.equal(await page.getByText(labels.statusInReview,{exact:true}).count(),1);
    assert.equal(await page.getByText('unknown_state',{exact:true}).count(),1);
    await page.getByLabel(labels.titleLabel).fill('Synthetic new audit');
    await page.getByLabel(labels.scopeLabel).fill('Fixture only');
    await page.getByRole('button',{name:labels.create,exact:true}).click();
    await page.getByText('Opened synthetic detail 99').waitFor();
    const create=await page.evaluate(()=>window.calls.find(x=>x.method==='post'));
    assert.deepEqual(create,{method:'post',url:'/audit-requests',body:{title:'Synthetic new audit',auditType:'financial',scope:'Fixture only',auditorEmail:undefined}});
    await page.evaluate(()=>window.render(true));
    await page.getByLabel(labels.inviteAcceptEmailLabel).fill('synthetic@example.test');
    await page.getByLabel(labels.inviteAcceptCodeLabel).fill('123456');
    await page.getByRole('button',{name:labels.inviteAcceptVerify,exact:true}).click();
    await page.getByRole('button',{name:labels.inviteAcceptAccept,exact:true}).waitFor();
    await page.getByRole('button',{name:labels.inviteAcceptAccept,exact:true}).click();
    await page.getByRole('alert').filter({hasText:'Synthetic sign-in required'}).waitFor();
    await page.evaluate(()=>window.acceptFails=false);
    await page.getByRole('button',{name:labels.inviteAcceptAccept,exact:true}).click();
    await page.getByRole('link',{name:labels.inviteAcceptViewRequests,exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.url.endsWith('/accept')).length),2);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    assert.deepEqual(errors,[]);
  }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
});
