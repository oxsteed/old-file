const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const {build} = require('esbuild');
const {chromium} = require('playwright-core');
const root = path.resolve(__dirname, '..');

test('download status strings match legacy and common namespaces in all five supported locales',()=>{
  for (const lang of ['en','es','fr','ht','ar']) {
    const legacy = JSON.parse(fs.readFileSync(path.join(root,'src/locales',lang+'.json'))).privacyDataDownload;
    const common = JSON.parse(fs.readFileSync(path.join(root,'src/i18n/locales',lang,'common.json'))).privacyDataDownload;
    assert.deepEqual(common,legacy,lang);
    assert.ok(legacy.downloadFailed && legacy.downloadStartedBody,lang);
  }
});

test('single-use privacy download is scoped to actual actor, link, session and mounted route; errors honest',{timeout:90000},async()=>{
  const resources = Object.fromEntries(['en','fr'].map(lang=>{
    const catalog = JSON.parse(fs.readFileSync(path.join(root,'src/locales',lang+'.json')));
    return [lang,{translation:{privacyDataDownload:catalog.privacyDataDownload,common:catalog.common},common:{sessionRecovery:catalog.sessionRecovery,actions:catalog.actions}}];
  }));
  const mocks = {
    '../api/axios':`export default {get(path,config){return new Promise((resolve,reject)=>window.fixture.requests.push({path,token:config.params.token,signal:config.signal,resolve,reject}));}}`,
    '../components/Footer':'export default()=> <footer>Footer fixture</footer>',
    '../hooks/useAuth':`import React from'react';export const AuthContext=React.createContext(null);export const useAuth=()=>React.useContext(AuthContext);`,
    'react-hot-toast':`export default {success:(text)=>window.fixture.toasts.push(text)};`,
  };
  const output=await build({stdin:{contents:`import React from'react';import{createRoot}from'react-dom/client';import{BrowserRouter,Routes,Route,useNavigate}from'react-router-dom';import{createInstance}from'i18next';import{I18nextProvider}from'react-i18next';import{AuthContext}from'./src/hooks/useAuth';import{advanceAuthEpoch}from'./src/api/authSessionEpoch';import PrivacyDataDownloadPage from'./src/pages/PrivacyDataDownloadPage';
    const i18n=createInstance();await i18n.init({lng:'en',fallbackLng:'en',resources:${JSON.stringify(resources)}});
    window.fixture={requests:[],clicks:[],created:[],revoked:[],toasts:[],advanceAuthEpoch,setLanguage:(lang)=>i18n.changeLanguage(lang)};
    URL.createObjectURL=(blob)=>{window.fixture.created.push({type:blob.type,size:blob.size});return 'blob:synthetic-'+window.fixture.created.length;};
    URL.revokeObjectURL=(url)=>window.fixture.revoked.push(url);
    HTMLAnchorElement.prototype.click=function(){if(this.download){window.fixture.clicks.push(this.download);}else throw new Error('Unexpected synthetic anchor click');};
    function App(){const [auth,setAuth]=React.useState({initialized:false,user:null});const navigate=useNavigate();window.fixture.setAuth=setAuth;window.fixture.navigate=navigate;return <AuthContext.Provider value={auth}><Routes><Route path="/privacy/data-download" element={<PrivacyDataDownloadPage/>}/><Route path="/login" element={<h1>Login fixture</h1>}/><Route path="/elsewhere" element={<h1>Another page</h1>}/></Routes></AuthContext.Provider>;}
    createRoot(document.getElementById('root')).render(<React.StrictMode><BrowserRouter><I18nextProvider i18n={i18n}><App/></I18nextProvider></BrowserRouter></React.StrictMode>);`,resolveDir:root,loader:'jsx'},bundle:true,format:'esm',jsx:'automatic',write:false,loader:{'.css':'empty'},plugins:[{name:'mocks',setup(p){
      p.onResolve({filter:/.*/},a=>['./src/hooks/useAuth','../context/AuthContext'].includes(a.path)?{path:'../hooks/useAuth',namespace:'mock'}:mocks[a.path]?{path:a.path,namespace:'mock'}:undefined);
      p.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));
    }}]});
  const server=http.createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('Content-Type','application/javascript');res.end(output.outputFiles[0].contents);}else{res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>');}});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
  const link=(request,token)=>`/privacy/data-download?request=${request}&token=${token.repeat(64)}`;
  try{
    browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage();page.setDefaultTimeout(15000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.route('https://**/*',r=>r.abort());const url='http://127.0.0.1:'+server.address().port;
    const counts=()=>page.evaluate(()=>({requests:window.fixture.requests.length,clicks:window.fixture.clicks.length,toasts:window.fixture.toasts.length,created:window.fixture.created.length}));
    const auth=(user)=>page.evaluate(user=>window.fixture.setAuth({initialized:true,user:user?{id:user}:null}),user);
    const nav=(url)=>page.evaluate(url=>window.fixture.navigate(url),url);
    const waitRequests=async(n)=>page.waitForFunction(n=>window.fixture.requests.length===n,n);
    const success=(index,contentType='application/json',disposition='attachment; filename="synthetic.json"')=>page.evaluate(({index,contentType,disposition})=>window.fixture.requests[index].resolve({data:new Blob(['{"synthetic":true}'],{type:contentType}),headers:{'content-type':contentType,'content-disposition':disposition}}),{index,contentType,disposition});
    const failure=(index,code)=>page.evaluate(({index,code})=>window.fixture.requests[index].reject({response:{data:new Blob([JSON.stringify({code,error:'Untrusted synthetic detail'})],{type:'application/json'})}}),{index,code});
    await page.goto(url+link('1','a'));await page.waitForFunction(()=>window.fixture?.setAuth);
    assert.deepEqual(await counts(),{requests:0,clicks:0,toasts:0,created:0});
    await page.evaluate(()=>window.fixture.setAuth({initialized:true,verificationUnavailable:true,user:null,refreshUser:async()=>{window.fixture.recoveryRetried=true;}}));await page.getByRole('heading',{name:resources.en.common.sessionRecovery.title}).waitFor();await page.getByRole('button',{name:resources.en.common.sessionRecovery.retry}).click();await page.waitForFunction(()=>window.fixture.recoveryRetried);assert.equal((await counts()).requests,0);
    await auth(null);await page.waitForURL(u=>u.pathname==='/login');
    assert.equal(new URL(page.url()).searchParams.get('next'),link('1','a'));
    await page.evaluate(next=>{window.fixture.setAuth({initialized:true,user:{id:'actor-a'}});window.fixture.navigate(next);},link('1','a'));await waitRequests(1);
    assert.equal(await page.evaluate(()=>window.fixture.requests[0].signal.aborted),false);
    await page.evaluate(async()=>{await window.fixture.setLanguage('fr');window.fixture.setAuth({initialized:true,user:{id:'actor-a',name:'Refreshed'}});});
    assert.equal((await counts()).requests,1);
    // Switch actor/link while first successful export is pending. Mock
    // deliberately ignores AbortSignal, proving callback guard independently.
    await page.evaluate(next=>{window.fixture.setAuth({initialized:true,user:{id:'actor-b'}});window.fixture.navigate(next);},link('2','b'));
    await waitRequests(2);assert.equal(await page.evaluate(()=>window.fixture.requests[0].signal.aborted),true);
    await success(0);assert.deepEqual(await counts(),{requests:2,clicks:0,toasts:0,created:0});
    await page.evaluate(()=>window.fixture.setLanguage('en'));await success(1);await page.getByRole('heading',{name:'Download started'}).waitFor();
    assert.deepEqual(await page.evaluate(()=>window.fixture.clicks),['oxsteed-privacy-data-2.json']);assert.equal((await counts()).toasts,1);
    await page.waitForFunction(()=>window.fixture.revoked.length===1);
    // A new request immediately replaces prior success.
    await nav(link('3','c'));await waitRequests(3);assert.equal(await page.getByRole('heading',{name:'Download started'}).count(),0);
    await failure(2,'ccpa_export_already_downloaded');await page.getByRole('alert').filter({hasText:/expired or was already used/}).waitFor();
    await nav(link('0003','c'));await page.getByRole('alert').filter({hasText:/could not be completed/i}).waitFor();assert.equal((await counts()).requests,3);
    // Session transport epoch changes before AuthContext necessarily renders.
    await nav(link('4','d'));await waitRequests(4);await page.evaluate(()=>window.fixture.advanceAuthEpoch());await success(3);
    await page.getByRole('alert').filter({hasText:/could not be completed/i}).waitFor();assert.equal((await counts()).clicks,1);
    // Session identity loss prevents a delayed file click, and a same-ID
    // re-entry to this mounted route cannot auto repeat an ambiguous claim.
    await nav(link('5','e'));await waitRequests(5);await auth(null);await page.waitForURL(u=>u.pathname==='/login');await success(4);
    assert.equal((await counts()).clicks,1);
    await page.evaluate(next=>{window.fixture.setAuth({initialized:true,user:{id:'actor-b'}});window.fixture.navigate(next);},link('6','f'));await waitRequests(6);await nav('/elsewhere');await page.getByText('Another page').waitFor();await success(5);
    assert.equal((await counts()).clicks,1);
    // Reproduce invalid/expired and unexpected responses without reading
    // export data or storing real tokens. Server message is never shown.
    await nav(link('7','1'));await waitRequests(7);await failure(6,'ccpa_export_token_invalid');await page.getByRole('alert').filter({hasText:/is invalid/}).waitFor();
    await nav(link('8','2'));await waitRequests(8);await failure(7,'ccpa_export_expired');await page.getByRole('alert').filter({hasText:/expired or was already used/}).waitFor();
    await nav(link('9','3'));await waitRequests(9);await failure(8,'ccpa_export_unavailable');await page.getByRole('alert').filter({hasText:/could not be completed/i}).waitFor();
    await nav(link('10','4'));await waitRequests(10);await success(9,'text/html','');await page.getByRole('alert').filter({hasText:/could not be completed/i}).waitFor();
    await nav(link('9223372036854775808','5'));await page.getByRole('alert').filter({hasText:/is invalid/}).waitFor();
    await nav(link('11','z'));await page.getByRole('alert').filter({hasText:/is invalid/}).waitFor();assert.equal((await counts()).requests,10);
    await nav(link('9223372036854775807','a'));await waitRequests(11);await success(10,'application/json','');await page.getByRole('heading',{name:'Download started'}).waitFor();
    assert.deepEqual(await page.evaluate(()=>window.fixture.clicks),['oxsteed-privacy-data-2.json','oxsteed-privacy-data-9223372036854775807.json']);
    assert.deepEqual(errors,[]);
  }finally{await browser?.close();await new Promise(r=>server.close(r));}
});
