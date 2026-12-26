// Actual public Login, Join, FooterJoinModal, AuthNavbar/brand and support
// clearance hook, with synthetic auth/registration/membership/network edges.
// No real credentials, signing, OTP delivery, account or code redemption.
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const os=require('node:os');
const http=require('node:http');
const {build}=require('esbuild');
const postcss=require('postcss');
const tailwind=require('@tailwindcss/postcss');
const {chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
const screenshots=process.env.AUTH_SCREENSHOTS||fs.mkdtempSync(path.join(os.tmpdir(),'oxsteed-auth-account-'));
const en=require('../src/locales/en.json');
const ar=require('../src/locales/ar.json');
const fixture=`
import React,{useState,useEffect} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter,Routes,Route,useNavigate,useLocation} from 'react-router-dom';
import Login from './src/pages/Login.jsx';
import Join from './src/pages/JoinPage.jsx';
import TeamModal from './src/components/FooterJoinModal.jsx';
import SupportLauncher from './src/components/SupportLauncher.jsx';
import {consumeJoinTeamAfterLogin} from './src/utils/joinTeam';
import {advanceAuthEpoch} from './src/api/authSessionEpoch';
import './src/styles/PwaExperience.css';
function Nav(){
  const navigate=useNavigate(),location=useLocation();
  useEffect(()=>{window.fixtureNavigate=navigate;window.fixtureLocation=location.pathname+location.search;},[navigate,location]);
  return null;
}
function Footer(){
  const [open,setOpen]=useState(false),[token,setToken]=useState('');
  const user=window.fixtureUser;
  useEffect(()=>{
    if(!user)return;
    const pending=sessionStorage.getItem('oxs:vortexToken');
    if(pending&&/^[a-f0-9]{64}$/i.test(pending)){sessionStorage.removeItem('oxs:vortexToken');setToken(pending);setOpen(true);}
    if(consumeJoinTeamAfterLogin())setOpen(true);
  },[user?.id]);
  return <footer className="fixture-footer"><button id="team-trigger" type="button" onClick={()=>setOpen(true)}>Join with code</button>
    {open&&<TeamModal initialToken={token} onClose={()=>{setOpen(false);setToken('');}}/>}</footer>;
}
window.FixtureFooter=Footer;
function App(){
  const [user,setUser]=useState(window.initialUser);
  window.fixtureUser=user;
  window.setFixtureUser=value=>{advanceAuthEpoch();setUser(value);};
  return <MemoryRouter initialEntries={[window.initialRoute]}><Nav/><Routes>
    <Route path="/login" element={<Login/>}/><Route path="/join" element={<Join/>}/>
    <Route path="/embedded-login" element={<div role="dialog" aria-modal="true"><Login embedded returnTo="/dashboard"/></div>}/>
    <Route path="/embedded-join" element={<div role="dialog" aria-modal="true" aria-labelledby="media-link-title"><h1 id="media-link-title">Join</h1><Join embedded embeddedSearch="?goal=helper"/></div>}/>
    <Route path="*" element={<><main><h1>Fixture workspace</h1></main><Footer/></>}/>
  </Routes><SupportLauncher className="fixed end-4 z-40 rounded-full bg-solid-green px-4 py-3 text-on-solid">Contact support</SupportLauncher></MemoryRouter>;
}
createRoot(document.getElementById('root')).render(<App/>);`;
const mocks={
  'react-i18next':'export const useTranslation=(ns)=>({t:(key,args)=>window.t(key,args,ns),i18n:{language:document.documentElement.lang,resolvedLanguage:document.documentElement.lang}});',
  '../hooks/useAuth':'export const useAuth=()=>window.auth;',
  '../context/AuthContext':'export const useAuth=()=>window.auth;',
  '../context/LanguageContext':'export const useLanguage=()=>({language:document.documentElement.lang,availableLanguages:[{code:"en",name:"English",nativeName:"English",flag:"🇺🇸"},{code:"ar",name:"Arabic",nativeName:"العربية",flag:"🇸🇦"}],setLanguage:()=>{},setPreferredLanguage:()=>{}});',
  '../context/ThemeContext':'export const useTheme=()=>({isDark:document.documentElement.classList.contains("dark"),toggleTheme:()=>{}});',
  '../components/Footer':'export default function Footer(){const Component=window.FixtureFooter;return <Component/>;}',
  '../components/PageMeta':'export default ()=>null;',
  '../hooks/useCapabilities':'export const useCapabilities=()=>({loading:false});',
  '../api/auth':'export const persistSessionPayload=()=>{};',
  '../api/axios':'export default {get:(url,config)=>window.apiGet(url,config),post:(url,payload)=>window.apiPost(url,payload)};',
  '../api/accessControl':'export const fetchAccessAreas=async()=>({invited:[]});',
  '../../api/access':'export const accessAPI={getPolicy:async()=>({policy:{form:{fields:[]}}})};',
  '../api/geo':'export const suggestLocation=async()=>[];',
  '../api/businesses':'export const listMyInvitations=async()=>window.apiGet("invitations").then(r=>r.data);export const acceptInvitation=id=>window.apiPost("invite-accept",{id});export const declineInvitation=id=>window.apiPost("invite-decline",{id});export const redeemVortexToken=token=>window.apiPost("token-redeem",{token}).then(r=>r.data);',
  '../api/vortex':'export const previewVortexCode=code=>window.apiPost("code-preview",{code}).then(r=>r.data);export const redeemVortexCode=code=>window.apiPost("code-redeem",{code}).then(r=>r.data);',
  '../api/twoFactor':'export const userPasskeyAPI={authenticationOptions:email=>window.apiPost("passkey-options",{email}),verifyAuthentication:(token,response,agreement)=>window.apiPost("passkey-verify",{token,response,...agreement})};',
  '@simplewebauthn/browser':'export const startAuthentication=async()=>window.passkeyCeremony();',
  'react-hot-toast':'export default Object.assign(()=>{}, {success:()=>{},error:()=>{}});',
};
const stateScript=`
window.calls=[];window.held={};window.fail={};window.loginMode='mfa';window.passkeyMode='mfa';
const person={id:'fixture-account',email_verified:true,role:'customer'};
window.auth={get user(){return window.fixtureUser;},setUser:user=>window.setFixtureUser(user),
 login:async payload=>{window.calls.push({url:'password',payload});await wait('password');if(window.loginMode==='mfa')return {requiresTwoFactor:true,mfaToken:'fixture-mfa'};window.setFixtureUser(person);return {user:person};},
 completeTwoFactor:async payload=>{window.calls.push({url:'mfa',payload});await wait('mfa');window.setFixtureUser(person);return {user:person};}
};
async function wait(key){
 if(window.fail[key]){const f=window.fail[key];delete window.fail[key];throw {response:f};}
 if(window.held[key]===true)await new Promise(resolve=>window.held[key]=resolve);
}
window.passkeyCeremony=async()=>{if(window.cancelPasskey){window.cancelPasskey=false;throw new DOMException('Canceled','NotAllowedError');}await wait('ceremony');return {id:'fixture-passkey-response'};};
window.apiGet=async(url,config)=>{window.calls.push({url,config});await wait(url);if(url==='invitations')return {data:[]};return {data:{}};};
window.apiPost=async(url,payload)=>{
 window.calls.push({url,payload});await wait(url);
 const expiry=new Date(Date.now()+1800000).toISOString();
 const otpExpiry=new Date(Date.now()+900000).toISOString();
 if(url==='passkey-options')return {data:{token:'fixture-passkey-challenge',options:{}}};
 if(url==='passkey-verify')return window.passkeyMode==='mfa'?{data:{requiresTwoFactor:true,mfaToken:'fixture-passkey-mfa'}}:{data:{user:person}};
 if(url==='/auth/register/resume')return {data:{token:'fixture-resume-token',otpSent:true,draft:{firstName:'Resumed',lastName:'Customer',phone:'5550100000',country:'US',addressLine1:'1 Fixture St',city:'Fixture',state:'FL',zipCode:'12345',signupIntent:'find_help',ageConfirmed:true},registrationExpiresAt:expiry,otpExpiresAt:otpExpiry,resendAvailableAt:new Date(Date.now()+60000).toISOString()}};
 if(url==='/auth/register/start')return {data:{token:'fixture-start-token',registrationExpiresAt:expiry}};
 if(url==='/auth/register/accept-terms'||url==='/auth/register/resend-otp')return {data:{registrationExpiresAt:expiry,otpExpiresAt:otpExpiry,resendAvailableAt:new Date(Date.now()+60000).toISOString()}};
 if(url==='/auth/register/verify-otp')return {data:{user:person}};
 if(url==='code-preview')return {data:{business_id:7,business_name:'Fixture team',role:'employee',requires_approval:true}};
 if(url==='code-redeem')return {data:{status:'pending',business_name:'Fixture team'}};
 if(url==='token-redeem')return {data:{business_name:'Fixture legacy team',role:'employee'}};
 return {data:{}};
};
window.t=(key,options={},ns)=>{
 const get=x=>key.split('.').reduce((n,k)=>n?.[k],x);
 const raw=(ns==='common'?get(window.common):undefined)||get(window.catalog)||options.defaultValue||key;
 return typeof raw==='string'?raw.replace(/{{\\s*([\\w.]+)\\s*}}/g,(_,name)=>String(options[name]??'')):key;
};`;
let server,browser,origin;
test.before(async()=>{
  fs.mkdirSync(screenshots,{recursive:true});
  const bundle=await build({stdin:{resolveDir:root,contents:fixture,loader:'jsx'},bundle:true,write:false,outfile:'app.js',jsx:'automatic',define:{'import.meta.env':'{}'},loader:{'.svg':'dataurl','.png':'dataurl','.webp':'dataurl'},plugins:[{
    name:'auth-experience-fixture',setup(builder){
      builder.onResolve({filter:/.*/},({path:p})=>Object.hasOwn(mocks,p)?{path:p,namespace:'fixture'}:undefined);
      builder.onLoad({filter:/.*/,namespace:'fixture'},({path:p})=>({contents:mocks[p],loader:'jsx',resolveDir:root}));
    },
  }]});
  const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
  const index=path.join(root,'src/index.css');
  const base=(await postcss([tailwind({base:root})]).process(fs.readFileSync(index,'utf8'),{from:index})).css;
  server=http.createServer((req,res)=>{
    const url=new URL(req.url,'http://localhost');
    if(url.pathname==='/app.js'){res.setHeader('Content-Type','text/javascript');return res.end(js);}
    if(url.pathname==='/app.css'){res.setHeader('Content-Type','text/css');return res.end(base+'\n'+css+'\n.fixture-footer{padding:24px;text-align:center}.fixture-footer button{min-height:44px}');}
    if(url.pathname.startsWith('/api/')){res.statusCode=500;return res.end('Unexpected API');}
    const lang=url.searchParams.get('_lang')==='ar'?'ar':'en';
    const dark=url.searchParams.get('_dark')==='1';
    const big=url.searchParams.get('_big')==='1';
    const actor=url.searchParams.get('_actor');
    ['_lang','_dark','_big','_actor'].forEach(key=>url.searchParams.delete(key));
    const catalog=lang==='ar'?ar:en;
    const common=require(path.join(root,'src/i18n/locales',lang,'common.json'));
    res.setHeader('Content-Type','text/html; charset=utf-8');
    res.end(`<!doctype html><html lang="${lang}" dir="${lang==='ar'?'rtl':'ltr'}" class="${dark?'dark':'light'}" data-theme="${dark?'dark':'light'}" style="font-size:${big?'20px':'16px'}"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script>window.initialRoute=${JSON.stringify(url.pathname+url.search)};window.initialUser=${JSON.stringify(actor?{id:actor,email_verified:true,role:'customer'}:null)};window.catalog=${JSON.stringify(catalog).replace(/</g,'\\u003c')};window.common=${JSON.stringify(common).replace(/</g,'\\u003c')};${stateScript}</script><script src="/app.js"></script></body></html>`);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));origin='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch({channel:'chrome',headless:true});
  console.log('Screenshots:',screenshots);
});
test.after(async()=>{await browser?.close();if(server)await new Promise(resolve=>server.close(resolve));});
async function pageFor(t,{route='/login',width=390,lang='en',dark=false,big=false,actor}={}){
  const context=await browser.newContext({viewport:{width,height:844}});
  const page=await context.newPage();page.setDefaultTimeout(10000);
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>route.request().url().startsWith(origin)&&!route.request().url().includes('/api/')?route.continue():route.abort());
  t.after(async()=>{assert.deepEqual(errors,[]);await context.close();});
  const url=new URL(origin+route);url.searchParams.set('_lang',lang);url.searchParams.set('_dark',dark?'1':'0');url.searchParams.set('_big',big?'1':'0');if(actor)url.searchParams.set('_actor',actor);
  await page.goto(url.href);await page.waitForFunction(()=>typeof window.fixtureNavigate==='function');return page;
}
const calls=page=>page.evaluate(()=>window.calls);
async function credentials(page){
  await page.locator('#email').fill('fixture@example.invalid');
  await page.locator('#password').fill('Fixture-password-1');
  await page.locator('#signature-name').fill('Fixture Person');
  await page.locator('#terms-agree').check();
}
async function fillSignup(page){
  for(const [id,value] of Object.entries({firstName:'Fixture',lastName:'Person',email:'old@example.invalid',phone:'9375550100',addressLine1:'123 Fixture St',city:'Springfield',zipCode:'45502',password:'Fixture1'}))await page.locator('#'+id).fill(value);
  await page.locator('#country').selectOption('US');await page.locator('#state').selectOption('OH');await page.locator('#zipCode').fill('45502');
  await page.locator('#ageConfirmed').check();await page.locator('#termsAccepted').check();
}
async function noOverflow(page,selector){
  const sizes=await page.locator(selector).evaluate(element=>({width:element.clientWidth,scroll:element.scrollWidth}));
  assert.ok(sizes.scroll<=sizes.width+1,JSON.stringify(sizes));
}

test('password consent and signature, real TOTP affordance and eight-character backup recovery, safe return path', {timeout:60_000},async t=>{
  const page=await pageFor(t,{route:'/login?next=%2Fworkspace'});
  await page.locator('#email').fill('fixture@example.invalid');
  await page.locator('#password').fill('Fixture-password-1');
  assert.equal(await page.getByRole('button',{name:en.login.signIn,exact:true}).isDisabled(),true);
  await page.locator('#signature-name').fill('Fixture Person');
  const popupPromise=page.waitForEvent('popup');
  await page.getByRole('link',{name:en.login.termsLink,exact:true}).click();
  const popup=await popupPromise;await popup.close();
  assert.equal(await page.locator('#terms-agree').isChecked(),false);
  await page.locator('#terms-agree').check();
  await page.locator('#remember-me').check();
  await page.getByRole('button',{name:en.login.signIn,exact:true}).click();
  const input=page.locator('#two-factor-code');await input.waitFor();
  assert.equal(await input.getAttribute('maxlength'),'6');assert.equal(await input.getAttribute('inputmode'),'numeric');
  await input.fill('١٢٣٤٥٦');
  assert.equal(await input.inputValue(),'123456');
  await page.evaluate(()=>window.fail.mfa={status:401,data:{error:'Invalid 2FA code'}});
  await page.getByRole('button',{name:en.login.twoFactorSubmit,exact:true}).click();
  await page.getByText(en.login.twoFactorInvalid,{exact:true}).waitFor();
  await page.getByRole('button',{name:en.login.backupCode,exact:true}).click();
  assert.equal(await input.getAttribute('maxlength'),'8');assert.equal(await input.getAttribute('inputmode'),'text');
  await input.fill('A1B2C3D4');
  await page.getByRole('button',{name:en.login.twoFactorSubmit,exact:true}).click();
  await page.waitForFunction(()=>window.fixtureLocation==='/workspace');
  const records=await calls(page);
  assert.deepEqual(records[0].payload,{email:'fixture@example.invalid',password:'Fixture-password-1',termsAgreed:true,agreementName:'Fixture Person',rememberMe:true});
  assert.deepEqual(records.filter(call=>call.url==='mfa').map(call=>call.payload),[
    {mfaToken:'fixture-mfa',token:'123456',isBackupCode:false},{mfaToken:'fixture-mfa',token:'A1B2C3D4',isBackupCode:true},
  ]);
});

test('passkey and password cannot race; leaving a held passkey ceremony does not verify stale challenge; embedded login contract remains', {timeout:60_000},async t=>{
  const page=await pageFor(t,{route:'/embedded-login'});
  await credentials(page);
  assert.equal(await page.locator('.media-auth-content .auth-brand-panel').isVisible(),false);
  await page.evaluate(()=>window.held.ceremony=true);
  await page.getByRole('button',{name:en.login.signInWithPasskey,exact:true}).click();
  await page.waitForFunction(()=>typeof window.held.ceremony==='function');
  assert.equal(await page.getByRole('button',{name:en.login.signIn,exact:true}).isDisabled(),true);
  assert.equal(await page.locator('#email').isDisabled(),true);
  await page.evaluate(()=>window.fixtureNavigate('/join'));
  await page.locator('#firstName').waitFor();
  await page.evaluate(()=>window.held.ceremony());
  assert.equal((await calls(page)).filter(call=>call.url==='passkey-verify'||call.url==='password').length,0);
  await page.evaluate(()=>window.fixtureNavigate('/login'));
  await credentials(page);
  await page.getByRole('button',{name:en.login.signInWithPasskey,exact:true}).click();
  await page.locator('#two-factor-code').waitFor();
  const verify=(await calls(page)).find(call=>call.url==='passkey-verify');
  assert.deepEqual(verify.payload,{token:'fixture-passkey-challenge',response:{id:'fixture-passkey-response'},termsAgreed:true,agreementName:'Fixture Person'});
  await page.getByRole('button',{name:en.login.twoFactorBack,exact:true}).click();
  assert.equal(await page.locator('#password').inputValue(),'');
  assert.equal(await page.locator('#two-factor-code').count(),0);
});

test('resume uses entered verified email with server DTO missing email/password, locks concurrent signup and preserves exact OTP path', {timeout:60_000},async t=>{
  const page=await pageFor(t,{route:'/join'});
  await fillSignup(page);
  await page.getByRole('button',{name:en.signupUpgrade.resumeTitle,exact:true}).click();
  await page.locator('#resumeEmail').fill('RESUMED@example.invalid');
  await page.locator('#resumeCode').fill('١٢٣٤٥٦');
  await page.evaluate(()=>window.held['/auth/register/resume']=true);
  await page.getByRole('button',{name:en.signupUpgrade.resumeSubmit,exact:true}).click();
  await page.waitForFunction(()=>typeof window.held['/auth/register/resume']==='function');
  assert.equal(await page.locator('#firstName').isDisabled(),true);
  assert.equal(await page.locator('.signup-card form').first().locator('button[type=submit]').isDisabled(),true);
  assert.equal((await calls(page)).filter(call=>call.url==='/auth/register/start').length,0);
  await page.evaluate(()=>window.held['/auth/register/resume']());
  await page.locator('#signup-otp-help').waitFor();
  assert.match(await page.locator('#signup-otp-help').innerText(),/resumed@example\.invalid/);
  await page.locator('[autocomplete=one-time-code]').fill('١٢٣٤٥٦');
  await page.waitForFunction(()=>window.fixtureLocation==='/dashboard');
  const requests=await calls(page);
  assert.deepEqual(requests.find(call=>call.url==='/auth/register/resume').payload,{email:'resumed@example.invalid',otp:'123456'});
  assert.deepEqual(requests.find(call=>call.url==='/auth/register/verify-otp').payload,{token:'fixture-resume-token',otp:'123456',email:'resumed@example.invalid'});
  assert.equal(await page.evaluate(()=>sessionStorage.getItem('oxsteed:join-draft:v1')),null);
});

test('signup entry change invalidates prior token/consent and a held start cannot send terms to old scope', {timeout:60_000},async t=>{
  const page=await pageFor(t,{route:'/join?goal=helper&ref=first'});
  await fillSignup(page);
  await page.evaluate(()=>window.held['/auth/register/start']=true);
  await page.locator('.signup-card form button[type=submit]').click();
  await page.waitForFunction(()=>typeof window.held['/auth/register/start']==='function');
  await page.evaluate(()=>window.fixtureNavigate('/join?goal=business-owner&ref=second'));
  await page.waitForFunction(()=>window.fixtureLocation.includes('business-owner'));
  await page.locator('#firstName').waitFor();
  await page.evaluate(()=>window.held['/auth/register/start']());
  assert.equal(await page.locator('#termsAccepted').isChecked(),false);
  assert.equal(await page.locator('#ageConfirmed').isChecked(),false);
  assert.equal(await page.locator('#password').inputValue(),'');
  assert.equal(await page.locator('#signup-otp-help').count(),0);
  assert.equal((await calls(page)).filter(call=>call.url==='/auth/register/accept-terms').length,0);
});

test('guest short code resumes through existing post-login flag; only explicit preview and confirm redeem; pending status, focus trap and token flow', {timeout:60_000},async t=>{
  const page=await pageFor(t,{route:'/'});
  await page.locator('#team-trigger').click();
  const dialog=page.getByRole('dialog',{name:en.footer.vortexTitle,exact:true});
  await dialog.waitFor();
  await dialog.getByRole('textbox',{name:en.footer.vortexTabCode,exact:true}).fill('VRTX-ABCDE-FGHIJ');
  await dialog.getByRole('button',{name:en.footer.vortexContinueToLogin,exact:true}).click();
  await page.locator('#email').waitFor();
  assert.equal(await page.evaluate(()=>sessionStorage.getItem('oxs:openJoinTeam')),'1');
  assert.equal(await page.evaluate(()=>sessionStorage.getItem('oxs:vortexToken')),null);
  await page.evaluate(()=>window.loginMode='success');
  await credentials(page);
  await page.evaluate(()=>window.fail.password={status:401,data:{error:'Invalid credentials'}});
  await page.getByRole('button',{name:en.login.signIn,exact:true}).click();
  await page.getByText(en.login.invalidCredentials,{exact:true}).waitFor();
  assert.equal(await page.locator('#team-trigger').count(),1);
  assert.equal(await page.evaluate(()=>sessionStorage.getItem('oxs:openJoinTeam')),'1');
  await page.getByRole('button',{name:en.login.signIn,exact:true}).click();
  await dialog.waitFor();
  assert.equal(await dialog.getByRole('textbox',{name:en.footer.vortexTabCode,exact:true}).inputValue(),'VRTX-ABCDE-FGHIJ');
  assert.equal(await page.evaluate(()=>sessionStorage.getItem('oxs:vortexCodeResume:v1')),null);
  assert.equal((await calls(page)).filter(call=>call.url==='code-preview'||call.url==='code-redeem').length,0);
  await dialog.getByRole('button',{name:en.vortex.checkCode,exact:true}).click();
  await dialog.getByText(en.vortex.previewRequiresApproval,{exact:true}).waitFor();
  assert.equal((await calls(page)).filter(call=>call.url==='code-redeem').length,0);
  await dialog.getByRole('button',{name:en.vortex.confirmJoin,exact:true}).click();
  await dialog.getByText(en.footer.vortexCodePending,{exact:true}).waitFor();
  assert.equal((await calls(page)).find(call=>call.url==='code-redeem').payload.code,'VRTX-ABCDE-FGHIJ');
  await dialog.getByRole('button',{name:en.footer.vortexContinue,exact:true}).click();
  await page.locator('#team-trigger').focus();
  await page.keyboard.press('Enter');await dialog.waitFor();
  await dialog.getByRole('tab',{name:en.footer.vortexTabToken,exact:true}).focus();
  await page.keyboard.press('Enter');
  await dialog.getByRole('textbox',{name:en.footer.vortexTabToken,exact:true}).fill('a'.repeat(64));
  await dialog.getByRole('button',{name:en.footer.vortexJoin,exact:true}).focus();
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('aria-label')),en.common.close);
  await page.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  assert.equal(await page.locator('#team-trigger').evaluate(node=>node===document.activeElement),true);
  await page.evaluate(()=>window.setFixtureUser(null));
  await page.locator('#team-trigger').click();
  await dialog.getByRole('tab',{name:en.footer.vortexTabToken,exact:true}).click();
  await dialog.getByRole('textbox',{name:en.footer.vortexTabToken,exact:true}).fill('c'.repeat(64));
  await dialog.getByRole('button',{name:en.footer.vortexContinueToLogin,exact:true}).click();
  await page.locator('#email').waitFor();
  assert.equal(await page.evaluate(()=>sessionStorage.getItem('oxs:vortexToken')),'c'.repeat(64));
  await page.evaluate(()=>window.loginMode='mfa');await credentials(page);
  await page.getByRole('button',{name:en.login.signIn,exact:true}).click();
  await page.locator('#two-factor-code').waitFor();
  assert.equal(await page.locator('#team-trigger').count(),1);
  assert.equal(await page.evaluate(()=>sessionStorage.getItem('oxs:vortexToken')),'c'.repeat(64));
  await page.locator('#two-factor-code').fill('123456');
  await page.getByRole('button',{name:en.login.twoFactorSubmit,exact:true}).click();
  await dialog.waitFor();
  assert.equal(await dialog.getByRole('textbox',{name:en.footer.vortexTabToken,exact:true}).inputValue(),'c'.repeat(64));
  assert.equal(await page.evaluate(()=>sessionStorage.getItem('oxs:vortexToken')),null);
  assert.equal((await calls(page)).filter(call=>call.url==='token-redeem').length,0);
});
test('passkey canceled handoff is preserved, and direct passkey success reopens short code on destination once',{timeout:60_000},async t=>{
  const page=await pageFor(t,{route:'/'});
  await page.locator('#team-trigger').click();
  const dialog=page.getByRole('dialog',{name:en.footer.vortexTitle,exact:true});
  await dialog.getByRole('textbox',{name:en.footer.vortexTabCode,exact:true}).fill('VRTX-HELLO-WORLD');
  await dialog.getByRole('button',{name:en.footer.vortexContinueToLogin,exact:true}).click();
  await credentials(page);
  await page.evaluate(()=>{window.cancelPasskey=true;window.passkeyMode='success';});
  await page.getByRole('button',{name:en.login.signInWithPasskey,exact:true}).click();
  await page.getByText(en.login.passkeyCancelled,{exact:true}).waitFor();
  assert.equal(await page.locator('#team-trigger').count(),1);
  assert.equal(await page.evaluate(()=>sessionStorage.getItem('oxs:openJoinTeam')),'1');
  await page.getByRole('button',{name:en.login.signInWithPasskey,exact:true}).click();
  await dialog.waitFor();
  assert.equal(await dialog.getByRole('textbox',{name:en.footer.vortexTabCode,exact:true}).inputValue(),'VRTX-HELLO-WORLD');
  assert.equal(await page.evaluate(()=>sessionStorage.getItem('oxs:openJoinTeam')),null);
  assert.equal((await calls(page)).filter(call=>call.url==='code-preview'||call.url==='code-redeem').length,0);
});

test('changing the signed-in actor invalidates a held team-code preview and cannot redeem the old code',{timeout:60_000},async t=>{
  const page=await pageFor(t,{route:'/',actor:'fixture-first'});
  await page.locator('#team-trigger').click();
  const dialog=page.getByRole('dialog',{name:en.footer.vortexTitle,exact:true});
  await dialog.getByRole('textbox',{name:en.footer.vortexTabCode,exact:true}).fill('VRTX-OLD01-SCOPE');
  await page.evaluate(()=>window.held['code-preview']=true);
  await dialog.getByRole('button',{name:en.vortex.checkCode,exact:true}).click();
  await page.waitForFunction(()=>typeof window.held['code-preview']==='function');
  await page.evaluate(()=>{window.setFixtureUser({id:'fixture-second',email_verified:true,role:'customer'});window.held['code-preview']();});
  await page.waitForFunction(()=>window.fixtureUser?.id==='fixture-second');
  assert.equal(await dialog.getByRole('textbox',{name:en.footer.vortexTabCode,exact:true}).inputValue(),'');
  assert.equal(await dialog.getByRole('button',{name:en.vortex.confirmJoin,exact:true}).count(),0);
  assert.equal((await calls(page)).filter(call=>call.url==='code-redeem').length,0);
});

test('responsive route bodies and modal at 320/390 RTL dark enlarged and desktop light; existing launcher yields to actual login controls', {timeout:120_000},async t=>{
  for(const width of [320,390,1440]){
    const lang=width===1440?'en':'ar',dark=width!==1440,big=width!==1440;
    const page=await pageFor(t,{route:'/login',width,lang,dark,big});
    await page.locator('#email').waitFor();
    assert.equal(await page.locator('main.account-login-layout').count(),1);
    await noOverflow(page,'.account-login-layout');
    const short=await page.locator('.account-login-card button:visible,.account-login-card input:not([type=checkbox]):visible,.account-login-card a:visible,.account-consent-row:visible').evaluateAll(nodes=>nodes.filter(node=>node.getBoundingClientRect().height<43.5).map(node=>[node.tagName,node.textContent,node.getBoundingClientRect().height]));
    assert.deepEqual(short,[]);
    const password=page.locator('#password');
    const assertEyeClearance=async()=>{
      const geometry=await password.evaluate(input=>{
        const wrapper=input.closest('.account-password-wrap'),toggle=wrapper.querySelector('.account-password-toggle');
        const a=input.getBoundingClientRect(),b=toggle.getBoundingClientRect(),style=getComputedStyle(input);
        return {wrapperDirection:getComputedStyle(wrapper).direction,inputDirection:style.direction,
          contentLeft:a.left+parseFloat(style.borderLeftWidth)+parseFloat(style.paddingLeft),
          contentRight:a.right-parseFloat(style.borderRightWidth)-parseFloat(style.paddingRight),
          buttonLeft:b.left,buttonRight:b.right,buttonWidth:b.width};
      });
      assert.equal(geometry.wrapperDirection,lang==='ar'?'rtl':'ltr');
      assert.equal(await password.getAttribute('dir'),'auto');
      assert.ok(geometry.buttonWidth>=44);
      const clearance=lang==='ar'?geometry.contentLeft-geometry.buttonRight:geometry.buttonLeft-geometry.contentRight;
      assert.ok(clearance>=3,JSON.stringify(geometry));
    };
    await assertEyeClearance();
    await page.screenshot({path:path.join(screenshots,`login-${width}.png`),fullPage:true});
    await password.fill('Fixture-1');
    await assertEyeClearance();
    await page.locator('.account-password-toggle').click();
    await assertEyeClearance();
    await password.fill('كلمة المرور');
    await assertEyeClearance();
    await page.locator('.account-password-toggle').click();
    await password.fill('');
    await page.locator('#remember-me').evaluate(node=>node.closest('label').scrollIntoView({block:'end'}));
    await page.waitForTimeout(100);
    const overlap=await page.evaluate(()=>{
      const launcher=document.querySelector('[data-pwa-support-launcher]'),control=document.querySelector('#remember-me').closest('label');
      const a=launcher.getBoundingClientRect(),b=control.getBoundingClientRect();
      const collision=a.right>b.left&&b.right>a.left&&a.bottom>b.top&&b.bottom>a.top;
      return {collision,hidden:getComputedStyle(launcher).visibility==='hidden'};
    });
    assert.ok(!overlap.collision||overlap.hidden,JSON.stringify(overlap));
    await page.evaluate(()=>window.fixtureNavigate('/join'));
    await page.locator('#firstName').waitFor();await noOverflow(page,'.signup-layout');
    await page.screenshot({path:path.join(screenshots,`join-${width}.png`),fullPage:true});
    await page.evaluate(()=>window.fixtureNavigate('/'));
    await page.locator('#team-trigger').click();
    const dialog=page.getByRole('dialog');await dialog.waitFor();
    await noOverflow(page,'.account-team-dialog');
    await page.screenshot({path:path.join(screenshots,`team-${width}.png`),fullPage:true});
    if(width!==1440){
      await page.setViewportSize({width,height:360});
      await page.waitForFunction(()=>document.querySelector('.account-team-overlay').getBoundingClientRect().height<=innerHeight+1);
      const fits=await dialog.evaluate(node=>node.getBoundingClientRect().bottom<=innerHeight+1&&node.scrollHeight>=node.clientHeight);
      assert.equal(fits,true);
    }
  }
});
