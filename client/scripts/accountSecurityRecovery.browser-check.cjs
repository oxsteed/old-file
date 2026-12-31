const test=require('node:test'), assert=require('node:assert/strict'), http=require('node:http'), path=require('node:path');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
test('account security inventory, same-route confirmation, and access projection recover without stale success',{timeout:90000},async()=>{
const mocks={
 'react-i18next': 'export const useTranslation=()=>({t:k=>k,i18n:{language:"en"}});',
 'react-hot-toast': 'export default {success(){},error(){}};',
 '../../components/Navbar':'export default()=>null', '../../components/Footer':'export default()=>null','../components/Footer':'export default()=>null',
 '../../api/twoFactor': `const fail=()=>Promise.reject(new Error('offline')); export const userPasskeyAPI={listPasskeys:()=>window.fixture.passkeyReady?Promise.resolve({data:{passkeys:[{id:'1',deviceName:'Test key'}]}}):fail()};export const twoFactorAPI={getStatus:()=>window.fixture.mfaReady?Promise.resolve({data:{enabled:true}}):fail()};`,
 '../api/axios': `export default {post:(_p,data)=>new Promise(resolve=>window.fixture.confirmations.push({data,resolve}))};`,
 '../hooks/useAuth': `import React from 'react';export const AuthContext=React.createContext(null);export const useAuth=()=>React.useContext(AuthContext);`,
 '../../api/accessControl': `export const fetchMyFeatureAccess=()=>new Promise((resolve,reject)=>window.fixture.access.push({resolve,reject}));`,
 '../../utils/featureAccess': `export const readPreviewAs=()=>null;export const writePreviewAs=()=>{};`,
};
const out=await build({stdin:{contents:`import React from 'react';import{createRoot}from'react-dom/client';import{MemoryRouter,Routes,Route,useNavigate}from'react-router-dom';
import Passkeys from './src/pages/Settings/PasskeysSection';import MFA from './src/pages/Settings/TwoFactorSetup';import Confirm from './src/pages/ConfirmEmailChangePage';
import{AuthContext}from'./src/hooks/useAuth';import{FeatureAccessProvider,useFeatureAccess}from'./src/components/featureAccess/FeatureAccessContext';
window.fixture={confirmations:[],access:[],passkeyReady:false,mfaReady:false};
function Probe(){const ctx=useFeatureAccess();return <output data-access>{ctx.loading?'loading':JSON.stringify(ctx.features)}</output>}
function App(){const [user,setUser]=React.useState({id:'a',role:'customer'});const nav=useNavigate();window.fixture.switchUser=setUser;window.fixture.nav=nav;
return <AuthContext.Provider value={{initialized:true,user}}><FeatureAccessProvider><Probe/><Routes><Route path="/" element={<><Passkeys/><MFA/></>}/><Route path="/confirm-email-change" element={<Confirm/>}/><Route path="/elsewhere" element={<h1>Elsewhere</h1>}/></Routes></FeatureAccessProvider></AuthContext.Provider>}
createRoot(document.getElementById('root')).render(<MemoryRouter><App/></MemoryRouter>);`,resolveDir:root,loader:'jsx'},bundle:true,format:'esm',jsx:'automatic',write:false,loader:{'.css':'empty'},plugins:[{name:'fixture',setup(p){p.onResolve({filter:/.*/},a=>{const key=['./src/hooks/useAuth','../../hooks/useAuth'].includes(a.path)?'../hooks/useAuth':a.path;return mocks[key]?{path:key,namespace:'mock'}:undefined});p.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
const srv=http.createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('Content-Type','application/javascript');res.end(out.outputFiles[0].contents)}else res.end('<div id="root"></div><script type="module" src="/app.js"></script>')});await new Promise(r=>srv.listen(0,'127.0.0.1',r));let browser;
try{browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage();await page.route('https://**/*',r=>r.abort());await page.goto('http://127.0.0.1:'+srv.address().port);
await page.getByText('sessions.loadFailed').first().waitFor();await page.getByText('twoFactor.failedLoad').waitFor();assert.equal(await page.getByText('twoFactor.notEnabled',{exact:true}).count(),0);
await page.evaluate(()=>{window.fixture.passkeyReady=true;window.fixture.mfaReady=true});await page.getByRole('button',{name:'sessions.retry'}).first().click();await page.getByText('Test key',{exact:true}).waitFor();await page.getByRole('alert').filter({hasText:'twoFactor.failedLoad'}).getByRole('button',{name:'sessions.retry'}).click();
await page.waitForFunction(()=>window.fixture.access.length===1);await page.evaluate(()=>window.fixture.access[0].resolve({features:{a:{allowed:true}}}));await page.waitForFunction(()=>document.querySelector('[data-access]').textContent===JSON.stringify({a:{allowed:true}}));
await page.evaluate(()=>window.fixture.switchUser({id:'b',role:'customer'}));await page.waitForFunction(()=>window.fixture.access.length===2);assert.equal(await page.locator('[data-access]').textContent(),'loading');await page.evaluate(()=>window.fixture.access[1].reject(new Error('offline')));await page.waitForFunction(()=>document.querySelector('[data-access]').textContent==='{}');
await page.evaluate(()=>window.fixture.nav('/confirm-email-change?token=first&type=old'));await page.waitForFunction(()=>window.fixture.confirmations.length===1);await page.evaluate(()=>window.fixture.confirmations[0].resolve({data:{awaiting:'new'}}));await page.getByText('confirmEmailChange.confirmedTitle').waitFor();await page.evaluate(()=>window.fixture.nav('/confirm-email-change?token=second&type=new'));await page.waitForFunction(()=>window.fixture.confirmations.length===2);await page.evaluate(()=>window.fixture.confirmations[1].resolve({data:{emailChanged:true}}));await page.getByText('confirmEmailChange.changedTitle').waitFor();await page.evaluate(()=>window.fixture.nav('/elsewhere'));await page.getByText('Elsewhere').waitFor();await page.waitForTimeout(4200);assert.equal(await page.getByText('Elsewhere').count(),1);
}finally{await browser?.close();await new Promise(r=>srv.close(r));}
});
