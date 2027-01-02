const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {build}=require('esbuild');
const {chromium}=require('playwright-core');
const postcss=require('postcss'),tailwind=require('@tailwindcss/postcss');

test('Team secondary UI: authorized catalog, denial, launch-gated reads, local one-time code and scope invalidation',{timeout:150000},async()=>{
 const root=path.resolve(__dirname,'..'),outdir='/tmp/ox-bh-team-secondary-fixture';
 const hub=fs.readFileSync(path.join(root,'src/pages/BusinessHubPage.jsx'),'utf8');
 assert.ok(hub.includes("showVortexAccess={LAUNCH_VISIBILITY.businessHubVortexAccess}"));
 assert.ok(hub.includes('canEditPermissions='));
 assert.ok(hub.includes('permissionsMember && teamReady'));
 const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`
 import React,{useState,useEffect,Suspense}from'react';import{createRoot}from'react-dom/client';import{BrowserRouter}from'react-router-dom';import i18n from'i18next';import{I18nextProvider,useTranslation}from'react-i18next';import{Toaster}from'react-hot-toast';
 import useBusinessTeamController from './src/hooks/useBusinessTeamController';import Team from './src/components/businessHub/operations/BusinessTeamWorkspace';import MemberEditor from './src/components/businessHub/MemberPermissionsEditor';import './src/styles/BusinessHubPage.css';
 const lang=new URLSearchParams(location.search).get('lang')||'en';document.documentElement.lang=lang;document.documentElement.dir=lang==='ar'?'rtl':'ltr';document.documentElement.dataset.theme=lang==='ar'?'dark':'light';document.documentElement.classList.toggle('dark',lang==='ar');window.fixtureLaunchEnabled=false;
 function Fixture(){const{t}=useTranslation();const[bizId,setBiz]=useState(4),[role,setRole]=useState('owner'),[launch,setLaunch]=useState(false);window.fixtureBusiness=setBiz;window.fixtureRole=setRole;window.fixtureLaunch=value=>{window.fixtureLaunchEnabled=value;setLaunch(value)};const scope=JSON.stringify([bizId,role]);const h=useBusinessTeamController({bizId,workspaceScopeKey:scope,t,form:{},setSaving:()=>{},setFormErr:()=>{},closeModal:()=>{}});useEffect(()=>{h.loadTeam()},[scope,launch]);
 return <main className="bh-page">{!h.teamReady?<section className="fixture-team-unready"><p role="status">Team not ready</p><button type="button" onClick={h.loadTeam}>Fixture retry</button></section>:<Team key={scope} members={h.scopedMembers} rosterScope={h.rosterScope} currentRole={role} canInvite={['owner','manager'].includes(role)} canRemove={['owner','manager'].includes(role)} canAssignRoles={['owner','manager'].includes(role)} invitations={h.invitations} managedBiz={h.managedBiz} vortexTokens={h.vortexTokens} tokenForm={h.tokenForm} accessCodes={h.accessCodes} accessCodeForm={h.accessCodeForm} onTokenFormChange={patch=>h.setTokenForm(f=>({...f,...patch}))} onAccessCodeFormChange={patch=>h.setAccessCodeForm(f=>({...f,...patch}))} onGenerateToken={h.handleGenerateToken} generatingToken={h.generatingToken} onCreateAccessCode={h.handleCreateAccessCode} generatingAccessCode={h.generatingAccessCode} onRevokeToken={h.handleRevokeToken} onRevokeAccessCode={h.handleRevokeAccessCode} onRotateAccessCode={h.handleRotateAccessCode} showVortexAccess={launch} onInvite={()=>{}} businessId={bizId} onRevoke={()=>{}} onResend={()=>{}} onExpireInvite={()=>{}} onApprove={h.handleApproveMember} onDeny={h.handleDenyMember} onChangeRole={()=>{}} isOwner={role==='owner'} canEditPermissions={['owner','manager'].includes(role)} onEditPermissions={h.setPermissionsMember} showOnceCode={h.showOnceCode} onDismissShowOnceCode={()=>h.setShowOnceCode(null)} teamSectionErrors={h.teamSectionErrors} onRetryTeam={h.loadTeam}/>}{h.permissionsMember&&h.teamReady&&['owner','manager'].includes(role)&&h.scopedMembers.some(m=>m.id===h.permissionsMember.id&&m.status==='active')&&<MemberEditor key={scope+':'+h.permissionsMember.id} businessId={bizId} member={h.scopedMembers.find(m=>m.id===h.permissionsMember.id)} onClose={()=>h.setPermissionsMember(null)} onSaved={()=>{h.setPermissionsMember(null);h.loadTeam()}}/>}<Toaster/></main>}
 fetch('/lang/'+lang+'.json').then(r=>r.json()).then(resources=>i18n.init({lng:lang,resources:{[lang]:resources},interpolation:{escapeValue:false}})).then(()=>createRoot(document.getElementById('root')).render(<I18nextProvider i18n={i18n}><BrowserRouter><Fixture/></BrowserRouter></I18nextProvider>));
 `},bundle:true,write:false,jsx:'automatic',format:'esm',outdir,entryNames:'main',loader:{'.css':'css','.js':'jsx','.svg':'dataurl','.png':'dataurl','.webp':'dataurl','.woff2':'dataurl'},define:{'import.meta.env':'{}'},
 plugins:[{name:'fixture-api-only',setup(p){
   p.onResolve({filter:/\/axios$/},()=>({path:'axios',namespace:'fixture'}));
   p.onResolve({filter:/\/useAuth$/},()=>({path:'auth',namespace:'fixture'}));
   p.onResolve({filter:/\/useAccessProjection$/},()=>({path:'projection',namespace:'fixture'}));
   p.onResolve({filter:/\/launchScope$/},()=>({path:'launch',namespace:'fixture'}));
   p.onResolve({filter:/^(\.\.\/)+i18n$/},()=>({path:'i18n',namespace:'fixture'}));
   const mocks={auth:`export const useAuth=()=>({user:{id:'fixture-owner'}});`,projection:`export const ACCESS_CHANGED_EVENT='oxsteed:access-changed';`,launch:`export const LAUNCH_VISIBILITY={get businessHubVortexAccess(){return window.fixtureLaunchEnabled===true}};`,i18n:`import i18n from'i18next';export default i18n;`,axios:`
   async function request(method,path,body,config={}){const u=new URL('/api'+path,location.origin);for(const [k,v]of Object.entries(config.params||{}))if(v!==undefined)u.searchParams.set(k,v);const res=await fetch(u,{method,signal:config.signal,headers:{'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});const data=await res.json();if(!res.ok){const e=new Error('fixture error');e.response={data,status:res.status};throw e;}return {data};}
   export default {get:(p,c)=>request('GET',p,undefined,c),post:(p,b,c)=>request('POST',p,b,c),put:(p,b,c)=>request('PUT',p,b,c),patch:(p,b,c)=>request('PATCH',p,b,c),delete:(p,c)=>request('DELETE',p,c?.data,c)};
   `};
   p.onLoad({filter:/.*/,namespace:'fixture'},a=>({loader:'jsx',resolveDir:root,contents:mocks[a.path]}));
 }}]});
 const theme=(await postcss([tailwind({base:root,optimize:false})]).process(fs.readFileSync(path.join(root,'src/index.css'),'utf8').replace('@import "tailwindcss";','@import "tailwindcss" source(none);\n@source "./components/businessHub/**/*.jsx";\n@source "./components/SectionLoadError.jsx";'),{from:path.join(root,'src/index.css')})).css;
 const files=new Map(bundle.outputFiles.map(f=>['/'+path.relative(outdir,f.path),f.contents]));
 const server=http.createServer((req,res)=>{
  const p=new URL(req.url,'http://localhost').pathname;
  if(files.has(p)){res.writeHead(200,{'Content-Type':p.endsWith('.css')?'text/css':'text/javascript'});return res.end(files.get(p));}
  if(p==='/theme.css'){res.writeHead(200,{'Content-Type':'text/css'});return res.end(theme);}
  if(/^\/lang\/(en|ar)\.json$/.test(p)){const lang=path.basename(p,'.json');res.writeHead(200,{'Content-Type':'application/json'});return res.end(JSON.stringify({translation:JSON.parse(fs.readFileSync(path.join(root,'src/locales',lang+'.json'))),common:JSON.parse(fs.readFileSync(path.join(root,'src/i18n/locales',lang,'common.json'))),attention:JSON.parse(fs.readFileSync(path.join(root,'src/i18n/locales',lang,'attention.json')))}));}
  if(p==='/'){res.writeHead(200,{'Content-Type':'text/html'});return res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/main.css"><div id="root"></div><script type="module" src="/main.js"></script>');}
  res.writeHead(404);res.end();
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;let browser;
 try{
  browser=await chromium.launch({channel:'chrome',headless:true});
  for(const [lang,width] of [['en',1150],['ar',320]]){
   const page=await browser.newPage({viewport:{width,height:900}}),errors=[],writes=[],calls=[];
   const copy=require('../src/locales/'+lang+'.json'),permissions=copy.businessHub.permissionsEditor,roleCopy=copy.businessRoleTemplates;
   page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(13000);
   let catalog='error',codes='malformed',denied=false,removePending=false,delayCode=false,templateRevoked=false;
   const members=[{id:8,role:'representative',status:'active',first_name:'Fixture',last_name:'Member',member_email:'fixture@example.invalid',overrides:[{permission_code:'invoices.view',effect:'deny',reason:'Existing fixture'},{permission_code:'retained.fixture',effect:'allow'}]},{id:9,role:'employee',status:'pending',via_access_code:true,member_id:'fixture-pending',first_name:'Pending',last_name:'Fixture'}];
   const permissionCatalog={roles:[{code:'representative',permissions:['messages.view_assigned']}],permissions:[{code:'messages.view_assigned',description:'Fixture default'},{code:'invoices.view',description:'Fixture optional'},{code:'statements.view'}]};
   await page.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url()),p=url.pathname,m=request.method();
    if(url.origin!==origin)return route.abort();if(!p.startsWith('/api/'))return route.continue();calls.push({p,m});
    const json=(data,status=200)=>route.fulfill({status,json:data});
    if(m!=='GET'){
      const body=request.postDataJSON();writes.push({p,m,body});
      if(p.endsWith('/memberships/8/overrides'))return denied?json({code:'cannot_grant_above_level'},403):json({data:{}});
      if(p.endsWith('/memberships/9/deny')){removePending=true;return json({data:{}});}
      if(p.endsWith('/access-codes')&&m==='POST'){
        if(delayCode)await new Promise(r=>setTimeout(r,600));
        return json({data:{code:delayCode?'OLD-SCOPE-FIXTURE-NOT-REAL':'FIXTURE-ONLY-NOT-A-REAL-CODE',label:'Fixture label',role:'employee'}});
      }
      return json({error:'Unexpected synthetic write'},403);
    }
    if(p.endsWith('/memberships'))return json({scope:'all',data:removePending?members.slice(0,1):members});
    if(p.endsWith('/businesses/invitations'))return json({invitations:[]});
    if(p.endsWith('/businesses/managed'))return json({businesses:[]});
    if(p.endsWith('/team/job-roles'))return json({job_roles:[]});
    if(p.endsWith('/members/offboarding'))return json({records:[]});
    if(p.endsWith('/team/catalog'))return catalog==='error'?json({},503):catalog==='malformed'?json({data:{roles:[],permissions:[]}}):json({data:permissionCatalog});
    if(p.endsWith('/access-codes'))return codes==='malformed'?json({}):json({data:[{id:22,role:'employee',is_active:true,requires_approval:true,uses:0,label:'Masked fixture code'}]});
    if(p.endsWith('/vortex-tokens'))return json({tokens:[]});
    if(p.endsWith('/team/role-templates'))return templateRevoked?json({},403):json({templates:[{id:'fixture-template',name:'Fixture role',role:'representative',overrides:[],version:1}],members:[{id:8,role:'representative',first_name:'Fixture',last_name:'Member'}],history:[],catalog:{permissions:[{code:'invoices.view'}]}});
    if(p.includes('/team/role-templates/')&&p.includes('/preview/'))return json({before_role:'representative',after_role:'representative',added:[],removed:['invoices.view'],after:['messages.view_assigned'],confirmation:'fixture-preview-token'});
    return json({error:'Unknown fixture read'},404);
   });
   await page.goto(origin+'/?lang='+lang);await page.waitForFunction(()=>typeof window.fixtureLaunch==='function');
   const team=page.locator('.bh-team'),rolePanel=page.locator('.bh-role-templates'),dialog=page.getByRole('dialog');
   const measure=async(el,label)=>{const b=await el.evaluate(root=>({page:document.documentElement.scrollWidth,w:innerWidth,controls:[...root.querySelectorAll('button,select,input:not([type=checkbox])')].map(x=>{const r=x.getBoundingClientRect();return {w:r.width,h:r.height,text:x.textContent||x.getAttribute('aria-label')};})}));assert.ok(b.page<=b.w,`${label} overflow ${b.page}/${b.w}`);assert.ok(b.controls.every(c=>c.w>=44&&c.h>=44),`${label} controls ${JSON.stringify(b.controls.filter(c=>c.w<44||c.h<44))}`);};
   const roleDisclosure=team.locator('details.bh-team-tools').filter({has:rolePanel});
   const openDisclosure=async disclosure=>{await disclosure.waitFor({state:'visible'});if(!await disclosure.evaluate(el=>el.open))await disclosure.locator(':scope > summary').click();};
   await team.waitFor();await rolePanel.waitFor({state:'attached'});assert.equal(await rolePanel.isVisible(),false);await openDisclosure(roleDisclosure);await rolePanel.waitFor();await measure(rolePanel,'role templates '+lang);assert.equal(calls.some(c=>/access-codes|vortex-tokens/.test(c.p)),false);
   assert.equal(await team.locator('.bh-vortex-method-new').count(),0);
   await rolePanel.getByLabel(roleCopy.select,{exact:true}).selectOption('fixture-template');
   await rolePanel.getByLabel(roleCopy.member,{exact:true}).selectOption('8');await rolePanel.getByRole('button',{name:roleCopy.preview,exact:true}).click();await rolePanel.getByRole('heading',{name:roleCopy.removed,exact:true}).waitFor();
   assert.equal(await rolePanel.getByRole('button',{name:roleCopy.apply,exact:true}).isDisabled(),true);
   await team.locator('[data-track="ui.83b215c0c9.106"]').click();await dialog.waitFor();await dialog.getByRole('alert').waitFor();
   assert.equal(await dialog.getByRole('button',{name:permissions.save,exact:true}).isDisabled(),true);
   catalog='malformed';await Promise.all([page.waitForResponse(r=>r.url().endsWith('/team/catalog')),dialog.getByRole('alert').getByRole('button').click()]);await dialog.getByRole('alert').waitFor();
   catalog='normal';await dialog.getByRole('alert').getByRole('button').click();
   const choice=dialog.getByLabel('invoices.view',{exact:true});await choice.waitFor();
   assert.equal(await choice.inputValue(),'deny');await choice.selectOption('allow');await measure(dialog,'member permissions '+lang);
   await page.keyboard.press('Escape');const discard=page.getByRole('alertdialog');await discard.waitFor();await discard.getByRole('button').first().click();await discard.waitFor({state:'detached'});
   denied=true;await dialog.getByRole('button',{name:permissions.save,exact:true}).click();
   await dialog.getByText(permissions.errorAboveLevel,{exact:true}).waitFor();
   assert.equal(await dialog.getByRole('button',{name:permissions.save,exact:true}).isDisabled(),true);
   assert.deepEqual(writes.at(-1).body,{overrides:[{permission_code:'invoices.view',effect:'allow',reason:'Existing fixture'},{permission_code:'retained.fixture',effect:'allow'}]});
   denied=false;await dialog.getByRole('button',{name:copy.common.retry,exact:true}).click();await choice.waitFor();
   await dialog.getByRole('button',{name:permissions.save,exact:true}).click();await dialog.waitFor({state:'detached'});
   await team.waitFor();
   // Read-only presentation when role not granted; owner-only templates hidden.
   await page.evaluate(()=>window.fixtureRole('representative'));await team.waitFor();await rolePanel.waitFor({state:'detached'});assert.equal(await team.locator('[data-track="ui.83b215c0c9.106"]').count(),0);
   await page.evaluate(()=>window.fixtureRole('owner'));await rolePanel.waitFor({state:'attached'});await openDisclosure(roleDisclosure);await rolePanel.waitFor();
   // Enable only inside this synthetic harness; real launch constant untouched.
   await page.evaluate(()=>window.fixtureLaunch(true));const access=team.locator('.bh-vortex-method-new');await access.waitFor();assert.equal(await access.evaluate(el=>el.open),false);await openDisclosure(access);await access.getByRole('alert').waitFor();
   assert.equal(await access.locator('[data-track="ui.83b215c0c9.68"]').count(),0);
   codes='normal';await access.getByRole('alert').getByRole('button').click();
   await team.waitFor();await openDisclosure(access);
   await access.getByText('Masked fixture code',{exact:true}).waitFor();assert.equal(await access.locator('[data-track="ui.83b215c0c9.69"]').count(),0);
   await measure(access,'access code '+lang);
   await access.locator('[data-track="ui.83b215c0c9.68"]').click();await dialog.getByText('FIXTURE-ONLY-NOT-A-REAL-CODE',{exact:true}).waitFor();
   await page.keyboard.press('Escape');await dialog.waitFor({state:'detached'});assert.equal(await team.getByText('FIXTURE-ONLY-NOT-A-REAL-CODE',{exact:true}).count(),0);
   assert.equal(writes.at(-1).p,'/api/businesses/4/access-codes');assert.deepEqual(writes.at(-1).body,{role:'employee',label:null,requires_approval:true});
   // Existing approval/deny controls appear only in launched fixture and retain confirmation.
   page.once('dialog',d=>d.accept());await team.locator('[data-track="ui.83b215c0c9.80"]').click();await team.getByText('Pending Fixture',{exact:true}).waitFor({state:'detached'});
   assert.ok(writes.some(w=>w.p.endsWith('/memberships/9/deny')));
   await team.waitFor();await openDisclosure(access);
   // Late synthetic response must not surface in a replacement workspace.
   delayCode=true;await Promise.all([page.waitForRequest(r=>r.url().endsWith('/businesses/4/access-codes')&&r.method()==='POST'),access.locator('[data-track="ui.83b215c0c9.68"]').click()]);
   await page.evaluate(()=>window.fixtureBusiness(5));await team.waitFor();await page.waitForTimeout(750);
   assert.equal(await page.getByText('OLD-SCOPE-FIXTURE-NOT-REAL',{exact:true}).count(),0);
   // Revocation invalidates controls instead of allowing stale saved previews/permissions.
   templateRevoked=true;await page.evaluate(()=>window.dispatchEvent(new Event('oxsteed:access-changed')));await page.locator('.fixture-team-unready').waitFor();assert.equal(await team.count(),0);
   assert.deepEqual(errors,[]);assert.ok(writes.every(w=>/\/memberships\/8\/overrides$|\/memberships\/9\/deny$|\/access-codes$/.test(w.p)));
   await page.close();
  }
 }finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
});
