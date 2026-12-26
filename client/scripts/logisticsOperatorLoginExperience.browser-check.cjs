const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const {build}=require('esbuild');
const {chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
const catalog=Object.fromEntries(['en','ar'].map(l=>[l,JSON.parse(fs.readFileSync(path.join(root,`src/locales/${l}.json`)))]));
test('operator login role-bound MFA, redirects, recovery, keyboard and layouts',{timeout:120000},async()=>{
 const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`
  import React from'react';import{createRoot}from'react-dom/client';import{MemoryRouter,Routes,Route,useNavigate,useLocation}from'react-router-dom';import i18n from'i18next';import{initReactI18next}from'react-i18next';
  import Login from './src/pages/logistics/LogisticsOperatorLoginPage';
  const resources=Object.fromEntries(Object.entries(window.catalog).map(([lang,translation])=>[lang,{translation,common:translation}]));
  i18n.use(initReactI18next).init({lng:'en',resources,interpolation:{escapeValue:false}});window.i18n=i18n;
  function Landing(){const l=useLocation();return <div data-testid="landing">{l.pathname+l.search+l.hash}</div>}
  function App(){const [,version]=React.useState(0);window.updateAuth=()=>version(v=>v+1);window.nav=useNavigate();return <Routes><Route path="/logistics/login" element={<Login/>}/><Route path="/logistics/operations/login" element={<Login/>}/><Route path="/logistics/compliance-workspace/login" element={<Login/>}/><Route path="/logistics/admin-control/login" element={<Login/>}/><Route path="*" element={<Landing/>}/></Routes>}
  const root=createRoot(document.getElementById('root'));window.render=(path,key)=>root.render(<MemoryRouter key={key} initialEntries={[path]}><App/></MemoryRouter>);
 `},bundle:true,write:false,jsx:'automatic',format:'esm',outdir:'fixture',loader:{'.css':'css'},define:{'import.meta.env':'{}'},plugins:[{name:'fixture',setup(b){
 const authMock=`export const useAuth=()=>({user:window.user,loading:window.fx.authLoading,verificationUnavailable:window.fx.unavailable,login:payload=>window.fixtureApi('/auth/login',payload).then(r=>{if(!r.data.requiresTwoFactor){window.user=r.data.user;window.updateAuth();}return r.data;}),setUser:user=>{window.user=user;window.updateAuth();},refreshUser:()=>{window.fx.unavailable=false;window.updateAuth();}});`;
 const mocks={'../../api/auth':`export default {post:(...args)=>window.fixtureApi(...args)};export const clearStoredSession=()=>{window.cleared++;};export const persistSessionPayload=data=>{window.persisted.push(data.user);};`,'../../hooks/useAuth':authMock,'../context/AuthContext':authMock};
 b.onResolve({filter:/.*/},a=>Object.hasOwn(mocks,a.path)?{path:a.path,namespace:'fixture'}:undefined);
 b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));
 }}]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
 const base=fs.readFileSync(path.join(root,'src/index.css'),'utf8');
 const server=http.createServer((req,res)=>{if(req.url==='/fixture.js'){res.setHeader('content-type','text/javascript');return res.end(js);}
 res.setHeader('content-type','text/html;charset=utf-8');res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${base}\n${css}\nhtml{font-family:Arial,sans-serif}body{margin:0}*{box-sizing:border-box}</style><div id="root"></div><script>window.catalog=${JSON.stringify(catalog)};window.user=null;window.calls=[];window.persisted=[];window.cleared=0;window.fx={};</script><script type="module" src="/fixture.js"></script>`);});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage({viewport:{width:1440,height:900}});const baseURL=`http://127.0.0.1:${server.address().port}`;
 await page.route('**/*',route=>route.request().url().startsWith(baseURL+'/')?route.continue():route.abort());page.setDefaultTimeout(8000);
 const errors=[];page.on('pageerror',e=>errors.push(e.message));let serial=0;
 const t=k=>k.split('.').reduce((o,key)=>o?.[key],catalog.en);
 const tx=k=>t('logistics.operatorLogin.'+k);
 const ops={id:'fixture-employee',role:'employee',logistics_role:'warehouse_operator',internal_access_route:'operations',email:'synthetic@example.invalid'};
 const compliance={id:'fixture-reviewer',role:'employee',logistics_role:'compliance_reviewer',internal_access_route:'compliance',email:'synthetic@example.invalid'};
 const admin={id:'fixture-admin',role:'admin',email:'synthetic@example.invalid'};
 try{
  await page.goto(baseURL);await page.waitForFunction(()=>window.render);
  await page.evaluate(({ops,compliance,admin})=>{
   window.fx={ops,compliance,admin};
   const err=(status,data)=>Object.assign(Error('Synthetic error'),{response:{status,data}});
   window.fixtureApi=async(url,payload)=>{
    window.calls.push({url,payload});const f=window.fx;await new Promise(r=>setTimeout(r,140));
    if(url==='/auth/internal-access/verify'){
      if(f.lock){throw err(423,{lockedUntil:new Date(Date.now()+60000).toISOString(),error:'ACCOUNT_LOCKED'});}
      if(f.expiringLock){f.expiringLock=false;throw err(423,{lockedUntil:new Date(Date.now()+1500).toISOString()});}
      if(f.failIdentity)throw err(401,{attemptsLeft:3,error:'Invalid internal access credentials.'});
      f.route=payload.route;
      const identity=f.route==='compliance'?compliance:ops;
      return {data:{internalAccessToken:'synthetic-gate-token',user:{...identity,email_masked:'s***@example.invalid',internal_name:'fixture-id'}}};
    }
    if(url==='/auth/internal-access/login'){
      if(f.failPassword)throw err(401,{error:'Synthetic wrong password'});
      if(f.noMfa)return {data:{success:true,user:f.route==='compliance'?compliance:ops}};
      return {data:{requiresTwoFactor:true,mfaToken:'synthetic-mfa-token'}};
    }
    if(url==='/auth/login/2fa'){
      if(f.failMfa)throw err(401,{error:'Synthetic wrong code'});
      return {data:{success:true,user:f.wrongRole?compliance:(f.route==='compliance'?compliance:ops)}};
    }
    if(url==='/auth/internal-access/recovery/request'){
      if(f.failRecovery)throw err(500,{error:'Synthetic recovery failure'});
      return {data:{success:true}};
    }
    if(url==='/auth/login')return {data:{success:true,user:f.adminWrong?{role:'customer',id:'fixture-customer'}:admin,requiresTwoFactorSetup:!!f.setup}};
    throw Error('Unexpected endpoint '+url);
   };
  },{ops,compliance,admin});
  async function show(path,fx={},user=null){await page.evaluate(({path,serial,fx,user})=>{window.fx={...window.fx,...fx};window.user=user;window.calls=[];window.persisted=[];window.cleared=0;window.render(path,serial);},{path,serial:++serial,fx,user});}
  const loginPath=(mode,next)=>'/logistics/login?mode='+mode+(next?'&next='+encodeURIComponent(next):'');
  async function identity(){await page.getByLabel(tx('labels.internalName'),{exact:true}).fill(' fixture-id ');await page.getByLabel(tx('labels.securityKey'),{exact:true}).fill('synthetic-key');await page.getByLabel(tx('labels.securityKey'),{exact:true}).press('Enter');}
  async function pass(){await page.getByLabel(tx('labels.password'),{exact:true}).fill('synthetic-password');await page.getByRole('button',{name:tx('signIn'),exact:true}).click();}
  async function mfa(code='123456'){await page.getByLabel(tx('labels.twoFaCode'),{exact:true}).fill(code);await page.getByRole('button',{name:tx('verify'),exact:true}).click();}
  async function at(path){await page.getByTestId('landing').waitFor();assert.equal(await page.getByTestId('landing').innerText(),path);}
  async function mobile(name,dark=true,lang='ar'){
   await page.setViewportSize({width:390,height:844});
   await page.evaluate(async({dark,lang})=>{document.documentElement.className=dark?'dark':'';document.documentElement.dir=lang==='ar'?'rtl':'ltr';document.documentElement.lang=lang;await window.i18n.changeLanguage(lang);},{dark,lang});
   await page.waitForTimeout(200);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,name);
   assert.equal(await page.evaluate(()=>Array.from(document.querySelectorAll('.lx-operator-login input:not([type=hidden]),.lx-operator-login button,.lx-operator-login a')).filter(el=>el.getBoundingClientRect().height>0&&(el.getBoundingClientRect().height<43||el.getBoundingClientRect().width<43)).length),0,name+' touch');
   await page.screenshot({path:`/tmp/logistics-operator-login-${name}.png`,fullPage:true});
   await page.evaluate(async()=>{document.documentElement.className='';document.documentElement.dir='ltr';document.documentElement.lang='en';await window.i18n.changeLanguage('en');});await page.setViewportSize({width:1440,height:900});
  }
  await show(loginPath('operations','/delivery/operations'),{authLoading:true});
  await page.getByRole('status').waitFor();assert.equal(await page.getByLabel(tx('labels.securityKey'),{exact:true}).count(),0);
  await page.evaluate(()=>{window.fx.authLoading=false;window.updateAuth();});await page.getByLabel(tx('labels.internalName'),{exact:true}).waitFor();
  await page.screenshot({path:'/tmp/logistics-operator-login-desktop.png',fullPage:true});
  await mobile('identity-dark-rtl');
  await page.evaluate(()=>window.fx.failIdentity=true);await identity();await page.getByRole('alert').waitFor();assert.equal(await page.getByLabel(tx('labels.securityKey'),{exact:true}).inputValue(),'synthetic-key');
  await page.evaluate(()=>window.fx.failIdentity=false);await identity();
  await page.getByLabel(tx('labels.password'),{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>document.activeElement?.id),'operator-step-heading');
  assert.deepEqual(await page.evaluate(()=>window.calls.filter(c=>c.url==='/auth/internal-access/verify').at(-1).payload),{route:'operations',internal_name:'fixture-id',security_key:'synthetic-key'});
  assert.equal(await page.getByLabel(tx('labels.securityKey'),{exact:true}).count(),0);
  assert.equal(await page.getByLabel(tx('labels.password'),{exact:true}).getAttribute('autocomplete'),'current-password');
  await page.getByLabel(tx('labels.password'),{exact:true}).fill('synthetic-password');await page.getByRole('button',{name:t('login.showPassword')}).click();assert.equal(await page.getByLabel(tx('labels.password'),{exact:true}).getAttribute('type'),'text');await page.getByRole('button',{name:t('login.hidePassword')}).click();
  await page.evaluate(()=>window.fx.failPassword=true);await pass();await page.getByRole('alert').waitFor();assert.equal(await page.getByLabel(tx('labels.password'),{exact:true}).inputValue(),'synthetic-password');await page.evaluate(()=>window.fx.failPassword=false);await pass();await page.getByLabel(tx('labels.twoFaCode'),{exact:true}).waitFor();
  const otp=page.getByLabel(tx('labels.twoFaCode'),{exact:true});assert.equal(await otp.getAttribute('inputmode'),'numeric');assert.equal(await otp.getAttribute('autocomplete'),'one-time-code');await mobile('mfa-dark-rtl');
  await page.evaluate(()=>window.fx.failMfa=true);await mfa();await page.getByRole('alert').waitFor();await page.evaluate(()=>window.fx.failMfa=false);
  await page.getByRole('button',{name:t('logisticsOperatorExperience.useBackup')}).click();assert.equal(await otp.getAttribute('inputmode'),'text');
  await mfa('fixture8');await at('/delivery/operations');
  assert.deepEqual(await page.evaluate(()=>window.calls.at(-1).payload),{mfaToken:'synthetic-mfa-token',token:'fixture8',isBackupCode:true});assert.deepEqual(await page.evaluate(()=>window.persisted),[ops]);
  await show(loginPath('operations','/logistics/operations/warehouse'),{wrongRole:true});
  await identity();await pass();await mfa();await page.getByRole('alert').waitFor();assert.equal(await page.getByRole('alert').innerText(),tx('errors.operatorPrivilegesRequired'));assert.equal(await page.evaluate(()=>window.cleared),1);assert.equal(await page.evaluate(()=>window.persisted.length),0);
  await show(loginPath('compliance','/logistics/compliance-workspace/review?fixture=1#review'),{wrongRole:false});await identity();await pass();await mfa();await at('/logistics/compliance-workspace/review?fixture=1#review');assert.deepEqual(await page.evaluate(()=>window.persisted),[compliance]);
  await show(loginPath('operations','/delivery/operations/tracking/17'),{},ops);await at('/delivery/operations/tracking/17');assert.equal(await page.evaluate(()=>window.calls.length),0);
  for(const unsafe of ['https://example.invalid','//example.invalid','/logistics/../login','/logistics/%2e%2e/delivery/operations','/logistics/login?mode=compliance','/logistics/operations/login','/delivery/operations/../other','/logistics/%2f%2fexample.invalid']){
   await show(loginPath('operations',unsafe),{},ops);await at('/logistics/operations');
  }
  await show(loginPath('compliance','/delivery/operations'),{},compliance);await at('/logistics/compliance-workspace');
  await show(loginPath('operations','/logistics/operations'),{lock:true});
  await identity();await page.getByRole('button',{name:tx('locked'),exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:tx('locked'),exact:true}).isDisabled(),true);
  await page.getByRole('button',{name:tx('requestRecoveryEmail'),exact:true}).click();await page.getByLabel(tx('recoveryPrompt'),{exact:true}).fill('recovery@example.invalid');
  await page.evaluate(()=>window.fx.failRecovery=true);await page.locator('#operator-recovery-form').getByRole('button',{name:tx('requestRecoveryEmail')}).click();await page.locator('#operator-recovery-form').getByRole('alert').waitFor();assert.equal(await page.getByLabel(tx('recoveryPrompt'),{exact:true}).inputValue(),'recovery@example.invalid');
  await page.evaluate(()=>window.fx.failRecovery=false);await page.locator('#operator-recovery-form').getByRole('button',{name:tx('requestRecoveryEmail')}).click();await page.locator('#operator-recovery-form').getByRole('status').waitFor();assert.deepEqual(await page.evaluate(()=>window.calls.at(-1).payload),{email:'recovery@example.invalid',internal_name:'fixture-id'});await mobile('recovery-light-ltr',false,'en');
  await show(loginPath('operations','/logistics/operations'),{lock:false,expiringLock:true});
  await identity();await page.getByRole('button',{name:tx('locked'),exact:true}).waitFor();await page.getByRole('button',{name:tx('continue'),exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:tx('continue'),exact:true}).isEnabled(),true);
  await show(loginPath('admin_control','/logistics/admin-control'),{setup:true,adminWrong:false});await page.getByLabel(tx('labels.email'),{exact:true}).fill('SYNTHETIC@example.invalid');await mobile('admin-light-ltr',false,'en');await pass();await at('/admin/2fa-setup');assert.deepEqual(await page.evaluate(()=>window.calls.at(-1).payload),{email:'synthetic@example.invalid',password:'synthetic-password'});
  await show(loginPath('admin_control','/logistics/admin-control'),{setup:false,adminWrong:true});await page.getByLabel(tx('labels.email'),{exact:true}).fill('synthetic@example.invalid');await pass();await page.getByRole('alert').waitFor();assert.equal(await page.getByRole('alert').innerText(),tx('errors.operatorPrivilegesRequired'));
  await show(loginPath('operations','/logistics/operations'),{unavailable:true});await page.getByRole('status').waitFor();assert.equal(await page.getByLabel(tx('labels.securityKey'),{exact:true}).count(),0);await page.locator('.ox-loading-state__retry').click();await page.getByLabel(tx('labels.securityKey'),{exact:true}).waitFor();
  await show('/logistics/compliance-workspace/login',{},compliance);await at('/logistics/compliance-workspace');
  assert.deepEqual(errors,[]);
 }catch(err){await page.screenshot({path:'/tmp/logistics-operator-login-failure.png',fullPage:true});throw err;}finally{await browser.close();server.closeAllConnections?.();await new Promise(r=>server.close(r));}
});
