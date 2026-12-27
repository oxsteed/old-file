const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const {build}=require('esbuild');
const {chromium}=require('playwright-core');
const postcss=require('postcss');
const tailwind=require('@tailwindcss/postcss');
const root=path.resolve(__dirname,'..');

test('erasure verification translations match all twenty legacy and common locale catalogs',()=>{
 const langs=['ar','bn','de','en','es','fr','hi','ht','id','it','ja','ko','pt','ru','sw','th','tr','ur','vi','zh'];
 for(const lang of langs){
  const a=JSON.parse(fs.readFileSync(path.join(root,'src/locales',lang+'.json'))).privacyErasureVerify;
  const b=JSON.parse(fs.readFileSync(path.join(root,'src/i18n/locales',lang,'common.json'))).privacyErasureVerify;
  assert.deepEqual(a,b,lang);assert.equal(Object.keys(a).length,10);assert.ok(a.confirm.includes('{{phrase}}'));
 }
});

test('actual erasure proof form requires explicit current actor, request and reauth; no deletion or stale success',{timeout:90000},async()=>{
 const resources=Object.fromEntries(['en','ar'].map(lang=>{const legacy=JSON.parse(fs.readFileSync(path.join(root,'src/locales',lang+'.json')));return [lang,{translation:{privacyErasureVerify:legacy.privacyErasureVerify,settings:{danger:legacy.settings.danger},privacyDataDownload:legacy.privacyDataDownload,common:legacy.common}}];}));
 const mocks={
  '../api/axios':`export default {post(path,body){return new Promise((resolve,reject)=>window.fixture.requests.push({path,body,resolve,reject}));}}`,
  '../hooks/useAuth':`import React from'react';export const AuthContext=React.createContext(null);export const useAuth=()=>React.useContext(AuthContext);`,
  '../components/PageShell':`export default function Shell({children}){return <main>{children}</main>}`,
  '../components/SessionRecoveryPanel':`export default()=> <div>Session recovery</div>`,
 };
 const code=await build({stdin:{contents:`import React from'react';import{createRoot}from'react-dom/client';import{BrowserRouter,Routes,Route,useNavigate}from'react-router-dom';import{createInstance}from'i18next';import{I18nextProvider}from'react-i18next';import{AuthContext}from'./src/hooks/useAuth';import{advanceAuthEpoch}from'./src/api/authSessionEpoch';import Page from'./src/pages/PrivacyErasureVerifyPage';
 const i18n=createInstance();await i18n.init({lng:'en',fallbackLng:'en',resources:${JSON.stringify(resources)}});
 window.fixture={requests:[],advanceAuthEpoch,setLanguage(lang){document.documentElement.dir=lang==='ar'?'rtl':'ltr';return i18n.changeLanguage(lang)}};
 function App(){const [auth,setAuth]=React.useState({initialized:true,user:{id:'subject'}});window.fixture.setAuth=setAuth;return <AuthContext.Provider value={auth}><Routes><Route path="/privacy/verify-erasure" element={<Page/>}/><Route path="/login" element={<h1>Login fixture</h1>}/></Routes></AuthContext.Provider>}
 createRoot(document.getElementById('root')).render(<React.StrictMode><BrowserRouter><I18nextProvider i18n={i18n}><App/></I18nextProvider></BrowserRouter></React.StrictMode>);`,resolveDir:root,loader:'jsx'},bundle:true,format:'esm',jsx:'automatic',write:false,plugins:[{name:'mocks',setup(p){p.onResolve({filter:/.*/},a=>a.path==='./src/hooks/useAuth'?{path:'../hooks/useAuth',namespace:'mock'}:mocks[a.path]?{path:a.path,namespace:'mock'}:undefined);p.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
 const cssPath=path.join(root,'src/index.css');
 const css=await postcss([tailwind({base:root})]).process(fs.readFileSync(cssPath,'utf8'),{from:cssPath});
 const server=http.createServer((req,res)=>{if(req.url==='/app.css'){res.setHeader('Content-Type','text/css');res.end(css.css);}else if(req.url==='/app.js'){res.setHeader('Content-Type','application/javascript');res.end(code.outputFiles[0].contents);}else{res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>');}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 try{
  browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage({viewport:{width:390,height:844}});const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('https://**/*',r=>r.abort());
  await page.goto('http://127.0.0.1:'+server.address().port+'/privacy/verify-erasure');
  await page.getByRole('heading',{name:'Verify a privacy deletion request'}).waitFor();
  await page.waitForFunction(()=>Array.from(document.querySelectorAll('form input,form button')).every(e=>e.getBoundingClientRect().height>=44));
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
  assert.equal(await page.getByRole('button',{name:'Verify request'}).isEnabled(),false);
  const fill=async(id)=>{const inputs=page.locator('form input');await inputs.nth(0).fill(id);await inputs.nth(1).fill('fixture-password');await inputs.nth(2).fill('123456');await inputs.nth(3).fill('DELETE MY ACCOUNT');};
  await fill('71');await page.getByRole('button',{name:'Verify request'}).click();await page.waitForFunction(()=>window.fixture.requests.length===1);
  const submitted=await page.evaluate(()=>({path:window.fixture.requests[0].path,body:window.fixture.requests[0].body}));assert.deepEqual(submitted,{path:'/legal/ccpa-requests/71/verify-erasure',body:{confirmation:'DELETE MY ACCOUNT',currentPassword:'fixture-password',totpCode:'123456'}});
  assert.equal(await page.locator('button[type=submit]').isEnabled(),false);
  await page.evaluate(()=>{window.fixture.advanceAuthEpoch();window.fixture.setAuth({initialized:true,user:{id:'other'}});window.fixture.requests[0].resolve({data:{success:true,verified:true,requestId:'71'}});});
  await page.waitForFunction(()=>document.querySelector('form input').value==='');
  assert.equal(await page.getByText(/Your identity was verified/).count(),0);assert.equal(await page.locator('input[type=password]').inputValue(),'');
  await fill('72');await page.locator('button[type=submit]').click();await page.waitForFunction(()=>window.fixture.requests.length===2);
  await page.evaluate(()=>window.fixture.requests[1].reject({response:{data:{code:'ccpa_subject_verification_required'}}}));
  await page.getByRole('alert').filter({hasText:'cannot be verified automatically'}).waitFor();assert.equal(await page.locator('input[type=password]').inputValue(),'');
  await fill('72');await page.locator('button[type=submit]').click();await page.waitForFunction(()=>window.fixture.requests.length===3);
  await page.evaluate(()=>window.fixture.requests[2].resolve({data:{success:true,verified:true,requestId:'72'}}));
  await page.getByRole('status').filter({hasText:'Your identity was verified'}).waitFor();assert.equal(await page.locator('form').count(),0);assert.ok((await page.getByRole('status').innerText()).includes('has not been deleted'));
  await page.evaluate(()=>{window.fixture.advanceAuthEpoch();window.fixture.setAuth({initialized:true,user:{id:'subject'}});return window.fixture.setLanguage('ar');});await page.setViewportSize({width:320,height:780});await page.getByRole('heading',{name:'التحقق من طلب حذف البيانات'}).waitFor();
  await page.evaluate(()=>{document.documentElement.classList.add('dark');document.documentElement.style.fontSize='20px';});
  assert.equal(await page.locator('html').getAttribute('dir'),'rtl');assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
  assert.ok(await page.evaluate(()=>Array.from(document.querySelectorAll('form input,form button')).every(e=>e.getBoundingClientRect().height>=44)));assert.deepEqual(errors,[]);
 }finally{if(browser)await browser.close();await new Promise(r=>server.close(r));}
});
