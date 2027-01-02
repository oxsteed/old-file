const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
test('support case journey preserves scoped threads, receipts, and operator access',{timeout:180000},async()=>{
 const catalogs={};for(const lang of ['en','ar'])catalogs[lang]=JSON.parse(fs.readFileSync(path.join(root,'src/locales',lang+'.json')));
 const mocks={
  i18n:`import i18next from 'i18next';export const LANGUAGES=[{code:'en'},{code:'ar'}];export const detectInitialLanguage=()=> 'en';export const ensureLanguageLoaded=async()=>{};export const ensureLegalContentLoaded=async()=>{};const i18n=i18next.createInstance();export const i18nReady=i18n.init({initImmediate:false,lng:window.lang,fallbackLng:'en',resources:{en:{translation:window.catalogs.en,common:window.catalogs.en},ar:{translation:window.catalogs.ar,common:window.catalogs.ar}},interpolation:{escapeValue:false}});export default i18n;`,
  navbar:`export default function Navbar(){return <header>Fixture navigation</header>}`,
  footer:`export default function Footer(){return <footer>Fixture footer</footer>}`,
  shell:`export default function PageShell({children}){return <><header>Fixture navigation</header>{children}<footer>Fixture footer</footer></>}`,
  socket:`export const io=()=>({on(){},off(){},emit(){},disconnect(){},connected:false});export default io;`,
 };
 const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`
 import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {BrowserRouter,Routes,Route,useNavigate} from 'react-router-dom';import {I18nextProvider} from 'react-i18next';import {HelmetProvider} from 'react-helmet-async';import {QueryClient,QueryClientProvider} from '@tanstack/react-query';import {AuthContext} from './src/context/AuthContext';import {LanguageContext} from './src/context/LanguageContext';import {ThemeContext} from './src/context/ThemeContext';import {advanceAuthEpoch} from './src/api/authSessionEpoch';import i18n,{i18nReady,LANGUAGES} from './src/i18n';import Hub from './src/pages/SupportHubPage';import Cases from './src/pages/SupportMyCasesPage';import Case from './src/pages/SupportCaseDetailPage';import Guest from './src/pages/SupportGuestCasePage';import Portal from './src/pages/SupportAgentPortalPage';import Workspace from './src/pages/SupportAgentWorkspacePage';
 const queryClient=new QueryClient({defaultOptions:{queries:{retry:false}}});
 function Routing(){window.navigate=useNavigate();return <Routes><Route path="/support" element={<Hub/>}/><Route path="/support/cases" element={<Cases/>}/><Route path="/support/cases/:caseId" element={<Case/>}/><Route path="/support/guest/cases/:caseId" element={<Guest/>}/><Route path="/support/agent" element={<Portal/>}/><Route path="/support/agent/workspace" element={<Workspace/>}/><Route path="*" element={<h1>Destination</h1>}/></Routes>}
 function App(){const [user,setUser]=useState(window.actor);window.switchActor=u=>{advanceAuthEpoch();setUser(u);};return <HelmetProvider><QueryClientProvider client={queryClient}><I18nextProvider i18n={i18n}><AuthContext.Provider value={{user,loading:false,initialized:true,isOnboardingComplete:true,hasHelperAccess:false,refreshUser:async()=>{}}}><LanguageContext.Provider value={{language:window.lang,availableLanguages:LANGUAGES}}><ThemeContext.Provider value={{isDark:window.lang==='ar'}}><BrowserRouter><Routing/></BrowserRouter></ThemeContext.Provider></LanguageContext.Provider></AuthContext.Provider></I18nextProvider></QueryClientProvider></HelmetProvider>}
 i18nReady.then(()=>createRoot(document.getElementById('root')).render(<App/>));
 `},bundle:true,write:false,outdir:'fixture',jsx:'automatic',loader:{'.css':'css','.svg':'dataurl','.png':'dataurl','.webp':'dataurl','.jpg':'dataurl','.woff':'dataurl','.woff2':'dataurl'},define:{'import.meta.env':'{}'},plugins:[{name:'fixture-boundaries',setup(p){
  for(const [pattern,name] of [[/(?:^|\/)i18n$/,'i18n'],[/(?:^|\/)Navbar(?:\.jsx)?$/,'navbar'],[/(?:^|\/)Footer(?:\.jsx)?$/,'footer'],[/(?:^|\/)PageShell(?:\.jsx)?$/,'shell'],[/^socket\.io-client$/,'socket']])p.onResolve({filter:pattern},()=>({path:name,namespace:'fixture'}));
  p.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));
 }}]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')),css=bundle.outputFiles.find(f=>f.path.endsWith('.css'));
 const base=await require('postcss')([require('@tailwindcss/postcss')({base:root,optimize:false})]).process(fs.readFileSync(path.join(root,'src/index.css'),'utf8'),{from:path.join(root,'src/index.css')});
 const actor={id:'fixture-account-a',role:'user',first_name:'Synthetic',last_name:'Customer',email:'fixture@example.invalid'};
 const server=http.createServer((req,res)=>{
  const u=new URL(req.url,'http://localhost');
  if(u.pathname==='/app.js'){res.setHeader('Content-Type','text/javascript');return res.end(js.contents);}
  if(u.pathname==='/app.css'){res.setHeader('Content-Type','text/css');return res.end(css?.contents||'');}
  if(u.pathname==='/base.css'){res.setHeader('Content-Type','text/css');return res.end(base.css);}
  if(u.pathname.startsWith('/api/')){res.writeHead(503);return res.end('{}');}
  const lang=u.searchParams.get('lang')==='ar'?'ar':'en',usr=u.searchParams.get('guest')==='1'?null:actor;
  res.setHeader('Content-Type','text/html; charset=utf-8');return res.end(`<!doctype html><html lang="${lang}" dir="${lang==='ar'?'rtl':'ltr'}" class="${lang==='ar'?'dark':''}" data-theme="${lang==='ar'?'dark':'light'}"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/app.css"><div id="root"></div><script>window.lang=${JSON.stringify(lang)};window.actor=${JSON.stringify(usr)};window.catalogs=${JSON.stringify(catalogs).replace(/</g,'\\u003c')};</script><script src="/app.js"></script></html>`);
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 let browser;
 try{
  browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage({viewport:{width:1280,height:900}});page.setDefaultTimeout(12000);
  const writes=[],errors=[];let listError=false,areaError=false,replyError=false,requestError=false,portalDegraded=false;let deniedQueueRelease;const deniedQueueGate=new Promise(resolve=>{deniedQueueRelease=resolve;});
  const replyDue='2027-01-01T22:00:00.000Z',resolutionDue='2027-01-02T22:00:00.000Z';
  let caseStatus='open',firstReplyAt='2026-12-20T12:00:00.000Z',messages=[{id:'m1',sender_name:'Synthetic Support',content:'Private first case message',is_from_admin:true,created_at:'2026-12-20T12:00:00Z'}];
  const caseRow=(id='case-a',status=caseStatus)=>({id,case_number:id==='case-a'?100:200,subject:id==='case-a'?'First private case':'Second case',status,created_at:'2026-12-20T12:00:00Z',sla_first_response_target:replyDue,sla_resolution_target:resolutionDue,first_response_at:firstReplyAt});
  const employment={agent_id:'agent-a',business_id:41,employer_label:'Fixture business',employer_kind:'business',status:'active',role:'agent',is_available:false,max_concurrent_chats:0};
  const opportunity={business_id:42,business_name:'Fixture opportunity',business_type:'service',hiring_title:'Support agent',hiring_description:'A fixture opening',conversation_count_30d:0,active_agents_count:0,remote_allowed:true,support_signal:'published_hiring_profile'};
  const operatorRows=[{id:'op-a',subject:'Operator case A',customer_name:'Synthetic A',customer_email:'a@example.invalid',status:'open',channel:'web_chat',business_id:41,agent_user_id:null,agent_id:null,case_number:900,sla_due_at:replyDue,sla_first_response_target:replyDue,sla_resolution_target:resolutionDue,priority:'normal'},{id:'op-b',subject:'Operator case B',customer_name:'Synthetic B',customer_email:'b@example.invalid',status:'open',channel:'web_chat',business_id:41,agent_user_id:actor.id,agent_id:'agent-a',priority:'normal'}];
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.stack)});
  await page.route('**/*',async route=>{
    const req=route.request(),u=new URL(req.url());if(u.origin!==origin)return route.abort();if(!u.pathname.startsWith('/api/'))return route.continue();
    const p=u.pathname.slice(4),method=req.method(),ok=json=>route.fulfill({json}),bad=(status=503)=>route.fulfill({status,json:{error:'fixture'}}),body=()=>{try{return req.postDataJSON()}catch{return null}};
    if(method!=='GET'){writes.push({method,path:p,body:body()});}
    if(p==='/support/areas')return areaError?bad():ok({areas:[{id:'money_credit',staffed:true,fallbackStaffed:false,openQueue:0,medianWaitMinutes:0,slaHours:{normal:1.5},firstReplyMinutes:{normal:90}},{id:'safety',staffed:false,fallbackStaffed:true,openQueue:2,medianWaitMinutes:0,slaHours:{high:2},firstReplyMinutes:{high:120}}]});
    if(p==='/support/my-cases')return listError?bad():ok({cases:[caseRow()]});
    if(p==='/support/request'&&method==='POST')return requestError?bad():ok({case_id:'case-a',case_number:100});
    if(p==='/support/my-cases/case-a'&&method==='GET')return ok({case:caseRow(),messages});
    if(p==='/support/my-cases/case-b'&&method==='GET'){await new Promise(r=>setTimeout(r,500));return bad(404);}
    if(p==='/support/my-cases/case-a/reply') {
      if(replyError)return bad();
      messages=[...messages,{id:'m2',sender_name:'Synthetic Customer',content:body().content,is_from_admin:false}];return ok({message:messages.at(-1)});
    }
    if(p==='/support/my-cases/case-a/resolve'){caseStatus='resolved';return ok({case:caseRow()});}
    if(p==='/support/my-cases/case-a/reopen'){caseStatus='open';firstReplyAt=null;return ok({case:caseRow()});}
    if(p==='/support/guest/cases/case-a'&&method==='GET')return u.searchParams.get('t')==='fixture-valid'?ok({case:caseRow(),messages}):bad(404);
    if(p==='/support/agent/me')return ok({data:portalDegraded?[]:[employment],degraded:portalDegraded});
    if(p==='/support/agent/opportunities')return ok({data:portalDegraded?[]:[opportunity],degraded:portalDegraded});
    if(p==='/support/agent/applications'||p==='/support/hiring/my-businesses')return ok({data:[],degraded:portalDegraded});
    if(p==='/support/conversations'){if(u.searchParams.get('business_id')==='42'){await deniedQueueGate;return bad(403);}return ok({conversations:operatorRows});}
    if(p==='/support/conversations/op-a/claim'&&method==='POST'){Object.assign(operatorRows[0],{agent_id:'agent-a',agent_user_id:actor.id,status:'in_progress'});return ok({success:true});}
    if(p==='/support/conversations/op-a/message'&&method==='POST'){Object.assign(operatorRows[0],{first_response_at:'2026-12-31T12:00:00.000Z'});return ok({success:true});}
    if(p==='/support/conversations/op-a')return ok({data:{...operatorRows[0],messages:[{id:'op-m1',content:'Operator-only first thread',message_type:'text',created_at:'2026-12-20T12:00:00Z'}]}});
    if(p==='/support/conversations/op-b'){await new Promise(r=>setTimeout(r,400));return bad(403);}
    if(p.includes('/mark-all-read'))return ok({success:true});
    if(p.includes('/customer-360'))return ok({data:null});
    if(p.includes('/lifecycle')||p.includes('/channel-deliveries')||p.includes('/escalations/')||p.includes('/work/exceptions'))return ok({data:[]});
    if(p==='/support/follow-up-reminders')return ok({reminders:[]});
    if(p==='/support/channel-capabilities')return ok({data:{}});
    if(p.includes('/templates')||p.includes('/kb/'))return ok({data:[]});
    return bad();
  });
  const goto=async pathname=>{await page.goto(origin+pathname);await page.locator('main,.ox-support-agent').first().waitFor();};
  const noOverflow=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'no horizontal overflow');
  // Hub distinguishes list/availability errors, keeps intake accessible.
  listError=true;areaError=true;await goto('/support?area=not-a-real-area');await page.getByText(catalogs.en.support.hub.areasUnavailable,{exact:true}).waitFor();assert.equal(await page.locator('#support-hub-area').inputValue(),'money_credit');assert.equal(await page.getByText(catalogs.en.support.hub.casesEmpty,{exact:true}).count(),0);
  await page.screenshot({path:'/tmp/support-hub-error.png',fullPage:true});
  await page.locator('#support-hub-message').fill('Fixture case request');requestError=true;await page.getByRole('button',{name:catalogs.en.support.hub.send,exact:true}).click();await page.getByText(catalogs.en.support.hub.sendFailed,{exact:true}).waitFor();
  requestError=false;await page.getByRole('button',{name:catalogs.en.support.hub.send,exact:true}).click();await page.getByRole('link',{name:catalogs.en.support.hub.viewCase,exact:true}).waitFor();const intake=writes.filter(w=>w.path==='/support/request');assert.equal(intake.length,2);assert.deepEqual(intake[0].body,intake[1].body);assert.equal(intake[0].body.area,'money_credit');assert.equal(intake[0].body.email,actor.email);
  listError=false;areaError=false;await goto('/support/cases');await page.getByText('First private case',{exact:true}).waitFor();
  listError=true;await page.evaluate(u=>window.switchActor(u),{...actor,id:'fixture-account-b',email:'b@example.invalid'});await page.getByText(catalogs.en.support.hub.casesError,{exact:true}).waitFor();assert.equal(await page.getByText('First private case',{exact:true}).count(),0);listError=false;
  await goto('/support/cases');await page.getByText('First private case',{exact:true}).waitFor();await page.screenshot({path:'/tmp/support-my-cases.png',fullPage:true});
  await page.getByText('First private case',{exact:true}).click();await page.getByText('Private first case message',{exact:true}).waitFor();
  await page.locator('[data-sla-obligation="resolution"]').waitFor();assert.equal(await page.locator('[data-sla-obligation="resolution"] time').getAttribute('datetime'),resolutionDue);assert.equal(await page.locator('[data-sla-obligation="firstResponse"]').count(),0);
  await page.getByLabel(catalogs.en.support.hub.replyLabel).fill('Fixture reply');replyError=true;await page.getByRole('button',{name:catalogs.en.support.hub.sendReply,exact:true}).click();await page.getByText(catalogs.en.support.hub.replyFailed,{exact:true}).waitFor();
  replyError=false;await page.getByRole('button',{name:catalogs.en.support.hub.sendReply,exact:true}).click();await page.locator('.ox-support-message').getByText('Fixture reply',{exact:true}).waitFor();const replies=writes.filter(w=>w.path.endsWith('/reply'));assert.equal(replies.length,2);assert.deepEqual(replies[0].body,replies[1].body);
  const statusButton=page.getByRole('button',{name:/Open/}).first();await statusButton.click();await page.getByRole('menuitem').waitFor();await page.keyboard.press('Escape');assert.equal(await page.getByRole('menuitem').count(),0);
  await statusButton.click();await page.getByRole('menuitem',{name:catalogs.en.support.hub.markResolved}).click();await page.getByText(catalogs.en.support.hub.caseClosedNote,{exact:true}).waitFor();assert.equal(await page.locator('[data-sla-obligation]').count(),0);await page.getByRole('button',{name:catalogs.en.support.hub.statusResolved,exact:false}).click();await page.getByRole('menuitem',{name:catalogs.en.support.hub.reopenCase}).click();await page.getByLabel(catalogs.en.support.hub.replyLabel).waitFor();await page.locator('[data-sla-obligation="firstResponse"] time').waitFor();assert.equal(await page.locator('[data-sla-obligation="firstResponse"] time').getAttribute('datetime'),replyDue);
  await page.getByLabel(catalogs.en.support.hub.replyLabel).fill('Unsent private draft');await page.evaluate(()=>window.navigate('/support/cases/case-b'));await page.getByText(catalogs.en.support.hub.caseNotFound,{exact:true}).waitFor();assert.equal(await page.getByText('Private first case message').count(),0);assert.equal(await page.getByLabel(catalogs.en.support.hub.replyLabel).count(),0);
  await goto('/support/guest/cases/case-a?t=fixture-valid&guest=1');await page.getByText('Private first case message',{exact:true}).waitFor();await page.evaluate(()=>window.navigate('/support/guest/cases/case-a?t=invalid'));await page.getByText(catalogs.en.support.hub.guestLinkInvalid,{exact:true}).waitFor();assert.equal(await page.getByText('Private first case message').count(),0);
  await goto('/support?guest=1');await page.getByText(catalogs.en.support.hub.slaTargetMinutes.replace('{{minutes}}','90'),{exact:true}).waitFor();
  await page.locator('#support-hub-area').selectOption('safety');await page.getByText(catalogs.en.support.hub.slaTarget.replace('{{hours}}','2'),{exact:true}).waitFor();
  await page.locator('#support-hub-area').selectOption('money_credit');await page.locator('#support-hub-name').fill('Fixture Guest');await page.locator('#support-hub-email').fill('fixture-guest@example.invalid');await page.locator('#support-hub-message').fill('Fixture guest request');await page.getByRole('button',{name:catalogs.en.support.hub.send,exact:true}).click();await page.getByText(/Check fixture-guest@example.invalid for your case link/).waitFor();assert.equal(await page.getByRole('link',{name:catalogs.en.support.hub.viewCase,exact:true}).count(),0);
  await goto('/support/agent');await page.getByText('Fixture business',{exact:true}).waitFor();await page.getByText('Fixture opportunity',{exact:true}).waitFor();await page.screenshot({path:'/tmp/support-agent-portal.png',fullPage:true});await page.getByRole('button',{name:catalogs.en.supportAgentPortal.applyNow,exact:true}).click();await page.getByRole('dialog').waitFor();await page.keyboard.press('Escape');await page.getByRole('dialog').waitFor({state:'hidden'});
  portalDegraded=true;await page.reload();await page.getByRole('alert').first().waitFor();assert.equal(await page.getByText('Fixture business',{exact:true}).count(),0);assert.ok(await page.getByRole('button',{name:catalogs.en.supportAgentPortal.goOnline,exact:true}).isDisabled());portalDegraded=false;
  await goto('/support/agent/workspace?business=41');await page.getByText('Operator-only first thread',{exact:true}).waitFor();
  await page.locator('[data-sla-obligation="claim"]').waitFor();await page.locator('[data-sla-obligation="firstResponse"]').waitFor();
  await page.getByRole('button',{name:catalogs.en.support.workspace.claim,exact:true}).click();
  await page.locator('[data-sla-obligation="claim"]').waitFor({state:'detached'});await page.locator('[data-sla-obligation="firstResponse"]').waitFor();
  const replyInput=page.getByPlaceholder(catalogs.en.support.workspace.replyPlaceholder,{exact:true});
  await replyInput.fill('Synthetic public reply');
  await page.getByRole('button',{name:catalogs.en.common.send,exact:true}).click();
  await page.locator('[data-sla-obligation="firstResponse"]').waitFor({state:'detached'});await page.locator('[data-sla-obligation="resolution"]').waitFor();
  assert.equal(await page.locator('[data-sla-obligation="resolution"] time').getAttribute('datetime'),resolutionDue);await page.screenshot({path:'/tmp/support-agent-workspace.png',fullPage:true});
  await page.getByText('Operator case B',{exact:true}).first().click();await page.getByRole('alert').first().waitFor();assert.equal(await page.getByText('Operator-only first thread',{exact:true}).count(),0);
  // The previous detail error is already visible, so waiting for any alert
  // can finish before React Router commits the new business scope. Prove
  // the exact denied business request, hide prior rows while it is pending,
  // then release the 403 and wait for the queue-specific error.
  const deniedScope=url=>{const u=new URL(url);return u.pathname==='/api/support/conversations'&&u.searchParams.get('business_id')==='42';};
  const scopedRequest=page.waitForRequest(req=>req.method()==='GET'&&deniedScope(req.url()));
  await page.evaluate(()=>window.navigate('/support/agent/workspace?business=42'));
  try{
   await scopedRequest;await page.waitForURL(url=>url.searchParams.get('business')==='42');
   assert.equal(await page.getByText('Operator case A',{exact:true}).count(),0);
   assert.equal(await page.getByText('Operator case B',{exact:true}).count(),0);
   assert.equal(await page.getByText('Operator-only first thread',{exact:true}).count(),0);
   const deniedResponse=page.waitForResponse(res=>deniedScope(res.url())&&res.status()===403);
   deniedQueueRelease();await deniedResponse;
   await page.getByText(catalogs.en.support.workspace.queueUnavailable,{exact:true}).waitFor();
   assert.equal(await page.getByText('Operator case A',{exact:true}).count(),0);
   assert.equal(await page.getByText('Operator case B',{exact:true}).count(),0);
   assert.equal(await page.getByText('Operator-only first thread',{exact:true}).count(),0);
  }finally{deniedQueueRelease();}
  for(const [url,file] of [['/support?lang=ar','hub'],['/support/cases?lang=ar','cases'],['/support/guest/cases/case-a?t=fixture-valid&guest=1&lang=ar','guest'],['/support/agent?lang=ar','agent'],['/support/agent/workspace?business=41&lang=ar','workspace']]){
   await page.setViewportSize({width:390,height:850});await goto(url);await page.addStyleTag({content:'html{font-size:20px!important}'});if(file==='workspace'){await page.getByText('Operator-only first thread',{exact:true}).waitFor();assert.ok(await page.locator('.ox-support-composer-tools > *').evaluateAll(nodes=>nodes.every(e=>e.getBoundingClientRect().width>=44&&e.getBoundingClientRect().height>=44&&e.scrollWidth<=e.clientWidth+2&&e.getBoundingClientRect().height<100)));}await noOverflow();await page.screenshot({path:'/tmp/support-'+file+'-ar-390.png',fullPage:true});
  }
  await page.setViewportSize({width:320,height:850});await goto('/support?guest=1&lang=ar');await page.addStyleTag({content:'html{font-size:20px!important}'});await noOverflow();await page.screenshot({path:'/tmp/support-guest-intake-ar-320.png',fullPage:true});
  assert.deepEqual(errors,[]);assert.deepEqual(writes.filter(w=>w.path.includes('/claim')||w.path==='/support/apply').map(w=>w.path),['/support/conversations/op-a/claim']);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
});
