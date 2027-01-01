const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');
const root = path.resolve(__dirname, '..');

async function fixture() {
  const api = `
    const record = (action, payload, key) => { window.writes.push({action,payload,key,actor:window.viewer?.id}); };
    export const listOxsteedCreditCards = async () => {const actor=window.viewer?.id,row=window.actorCards?.[actor]||window.cards;window.cardReads.push(actor);if(window.holdRead&&actor==='old'){await new Promise(resolve=>window.releaseRead=resolve);}return row;};
    export const listOxsteedCreditAccounts = async () => [{ currencyCode: 'USD', status: 'active', balanceCents: 12500, availableBalanceCents: 12500 }];
    export const getTopupCurrency = async () => ({ currencyCode: 'USD', country: 'US' });
    export const issueOxsteedCreditVirtualCard = async (payload,key) => {record('issue',payload,key);if(window.holdIssue)await new Promise(resolve=>window.releaseIssue=resolve);return {card:{id:'old-secret',credential:'SYNTHETIC-OLD-CREDENTIAL'}};};
    export const requestOxsteedCreditPhysicalCard = async () => ({});
    export const activateOxsteedCreditCard = async (id,payload,key) => { record('activate',payload,key); return {}; };
    export const freezeOxsteedCreditCard = async () => ({});
    export const unfreezeOxsteedCreditCard = async (id,payload,key) => { record('unfreeze',payload,key); return {}; };
    export const reportOxsteedCreditCardLost = async (id,payload) => { record('report',payload); return {}; };
    export const setOxsteedCreditCardPin = async (id,payload,key) => { record('pin_set',payload,key); return {}; };
    export const issueCreditCardSecurityChallenge = async (id,payload) => { record('challenge',payload); return {challenge:{id:'fixture-grant'}}; };
    export const getCreditCardHistory = async () => ({events:[{id:'1',action:'credit.card.lost',actor:'you',createdAt:'2026-10-05T12:00:00Z'}],pagination:{nextOffset:null}});
    export const markCreditCardFound = async () => { record('found'); return {}; };
    export const requestCreditCardReplacement = async () => ({replacementPending:true});
    export const openOxsteedCreditDispute = async () => { throw Error('Printed feature disabled in card recovery fixture'); };
  `;
  const mocks = {
    'react-i18next': `export const useTranslation=(ns)=>({t:(key,options={})=>{const source=ns==='common'?window.common:ns==='credit'?window.catalog:window.legacy;const value=key.split('.').reduce((o,p)=>o?.[p],source);return typeof value==='string'?value:options.defaultValue||key;},i18n:{language:window.language,resolvedLanguage:window.language,dir:()=>window.language==='ar'?'rtl':'ltr'}});`,
    'react-hot-toast':'export default {success(v){window.notices.push(v)},error(v){window.notices.push(v)}};',
    '../context/AuthContext': `import React,{createContext,useContext,useState}from'react';import{advanceAuthEpoch}from'./src/api/authSessionEpoch';const Context=createContext();export function AuthProvider({children}){const [state,setState]=useState({user:window.viewer});window.viewer=state.user;window.switchSession=(user,unavailable=false)=>{advanceAuthEpoch();setState({user,verificationUnavailable:unavailable,sessionRecovering:unavailable});};return <Context.Provider value={{...state,refreshUser:async()=>window.switchSession(window.recoveryUser)}}>{children}</Context.Provider>;}export const useAuth=()=>useContext(Context);`,
    './PageShell':'export default ({children})=>children;',
    '../api/delivery': 'export const deliveryMoney=(n,l,c)=>new Intl.NumberFormat(l,{style:"currency",currency:c}).format(n/100);',
    '../../api/oxsteedCredit': api,
    // Printed Credit is independently mounted and verified by printedCreditMounted.
    // Exercise the real disabled widget here, without a real auth/HTTP transport.

    '../api/axios': `export default {get:async(path)=>{const actor=window.viewer?.id;window.reads.push({path,actor});if(path==='/oxsteed-credit/printed/')throw Object.assign(Error('Printed Credit disabled'),{response:{status:404}});if(path==='/parcels/mail/capabilities')return{data:{mailEnabled:true,capabilities:[]}};if(path==='/parcels/mail/box')return{data:{enabled:true,box:{code:actor==='old'?'OXB-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA':'OXB-BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',station:{id:'station-a',name:'Fixture Station'},revision:1,available:true},stations:[{id:'station-a',name:'Fixture Station',country_code:'HT'}]}};if(path==='/parcels/stations')return{data:{stations:[]}};if(path==='/parcels/shipments/mine')return{data:{userId:actor,shipments:[]}};if(path==='/parcels/driver/offers')throw{response:{status:403}};throw Error('unexpected fixture read '+path);}};`,
    '../../components/Navbar': 'export default ()=>null;',
    '../../components/Footer': 'export default ()=>null;',
    '../../components/PageMeta': 'export default ()=>null;',
    '../../components/AddressAutocomplete': 'import React from "react";export default ()=> <input/>;',
  };
  const bundle = await build({
    stdin: { resolveDir: root, loader: 'jsx', contents: `import React from 'react';import {createRoot} from 'react-dom/client';
      import {BrowserRouter,Routes,Route,useNavigate,useLocation} from 'react-router-dom';import Cards from './src/pages/food/OxsteedCreditCardsPage.jsx';import Mail from './src/pages/OxsteedParcelsPage.jsx';import Protected from './src/components/ProtectedRoute.jsx';import {AuthProvider} from '../context/AuthContext';
      function Router(){const nav=useNavigate(),loc=useLocation();window.navigate=nav;window.returnPath=loc.state?.from?.pathname;return <Routes><Route path="/cards" element={<Protected><Cards/></Protected>}/><Route path="/oxsteed-credit/cards" element={<Protected><Cards/></Protected>}/><Route path="/parcels/mail" element={<Protected><Mail mailEntry/></Protected>}/><Route path="/login" element={<h1>Fixture sign in</h1>}/><Route path="/verify-email" element={<h1>Fixture email verification</h1>}/><Route path="/verify-identity" element={<h1>Fixture identity verification</h1>}/></Routes>;}
      createRoot(document.getElementById('root')).render(<AuthProvider><BrowserRouter><Router/></BrowserRouter></AuthProvider>);` },
    bundle: true, write: false, format: 'esm', jsx: 'automatic',
    plugins: [{ name: 'fixture', setup(builder) {
      builder.onResolve({filter:/.*/}, args => {const key=['../../hooks/useAuth','../hooks/useAuth','../../context/AuthContext','../context/AuthContext'].includes(args.path)?'../context/AuthContext':args.path==='../../api/axios'?'../api/axios':args.path;return mocks[key]?{path:key,namespace:'fixture'}:undefined;});
      builder.onLoad({filter:/.*/,namespace:'fixture'}, args => ({contents:mocks[args.path],loader:'jsx',resolveDir:root}));
      builder.onLoad({filter:/\.css$/},()=>({contents:'',loader:'js'}));
    }}],
  });
  const server = http.createServer((request,response) => {
    if(request.url === '/app.js') {response.setHeader('Content-Type','text/javascript');response.end(bundle.outputFiles[0].contents);return;}
    const params = new URL(request.url,'http://localhost').searchParams;
    const language = params.get('lang') || 'en';
    const theme = params.get('theme') || 'light';
    const legacy=JSON.parse(fs.readFileSync(path.join(root,'src/locales',language+'.json'),'utf8'));
    const common=JSON.parse(fs.readFileSync(path.join(root,'src/i18n/locales',language,'common.json'),'utf8'));
    const catalog=JSON.parse(fs.readFileSync(path.join(root,'src/i18n/locales',language,'credit.json'),'utf8'));
    const legacyStyles=fs.readFileSync(path.join(root,'src/pages/food/OxsteedCreditPage.css'),'utf8')+'\n'+fs.readFileSync(path.join(root,'src/pages/food/OxsteedCreditCardsPage.css'),'utf8')+'\n'+fs.readFileSync(path.join(root,'src/components/credit/CardSecurity.css'),'utf8');
    const styles=fs.readFileSync(path.join(root,'src/index.css'),'utf8')+'\n'+legacyStyles+'\n'+['src/styles/FoodExperience.css','src/styles/FoodFinanceExperience.css','src/pages/food/ConsumerCreditExperience.css'].map(file => fs.readFileSync(path.join(root,file),'utf8')).join('\n');
    response.setHeader('Content-Type','text/html; charset=utf-8');
    response.end(`<html lang="${language}" data-theme="${theme}" dir="${language==='ar'?'rtl':'ltr'}"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${styles}</style></head><body><div id="root"></div>
      <script>window.language=${JSON.stringify(language)};window.catalog=${JSON.stringify(catalog).replace(/</g,'\\u003c')};window.writes=[];window.cardReads=[];window.reads=[];window.notices=[];window.viewer={id:'fixture-card-user',role:'customer',email_verified:true};window.legacy=${JSON.stringify(legacy).replace(/</g,'\\u003c')};window.common=${JSON.stringify(common).replace(/</g,'\\u003c')};
      window.cards=[{id:'frozen',status:'frozen',freezeOrigin:'customer',cardType:'virtual'},{id:'admin',status:'frozen',freezeOrigin:'admin',cardType:'virtual'},
      {id:'lost',status:'lost',cardType:'virtual',replacementStatus:'pending'},{id:'replacement',status:'pending',cardType:'virtual',replacesCardId:'lost'}];</script>
      <script type="module" src="/app.js"></script></body></html>`);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  try { browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'})}); }
  catch(error) {await new Promise(resolve=>server.close(resolve));throw error;}
  return {browser,base:`http://127.0.0.1:${server.address().port}`,close:async()=>{await browser.close();await new Promise(resolve=>server.close(resolve));}};
}

test('customer card recovery and verification render in five locales, themes, RTL, mobile and reduced motion', async () => {
  const env=await fixture();
  try {
    const page=await env.browser.newPage(); const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.on('dialog',dialog=>dialog.accept());
    for(const language of ['en','es','fr','ht','ar']) for(const theme of ['light','dark']) {
      await page.setViewportSize(theme==='dark'?{width:390,height:844}:{width:1280,height:900});
      await page.emulateMedia({reducedMotion:'reduce'});
      await page.goto(`${env.base}/cards?lang=${language}&theme=${theme}`);
      const t=JSON.parse(fs.readFileSync(path.join(root,'src/i18n/locales',language,'credit.json'),'utf8')).cards;
      const tiles=page.locator('article');await tiles.first().waitFor();
      assert.equal(await tiles.nth(1).getByRole('button',{name:t.unfreeze,exact:true}).isDisabled(),true);
      assert.equal(await tiles.nth(2).getByRole('button',{name:t.unfreeze,exact:true}).count(),0);
      await tiles.nth(2).getByRole('button',{name:t.security.found,exact:true}).click();
      await tiles.nth(2).getByRole('button',{name:t.security.history,exact:true}).click();
      await tiles.nth(2).locator('li strong').getByText(t.security.events.lost,{exact:true}).waitFor();
      const trigger=tiles.first().getByRole('button',{name:t.unfreeze,exact:true});
      await trigger.click();
      const modal=page.getByRole('dialog');await modal.waitFor();
      for(let tab=0;tab<6;tab++) {
        await page.keyboard.press('Tab');
        // Native modal dialogs may yield focus to browser chrome (body), but
        // never to an interactive control on the inert page behind the modal.
        assert.equal(await modal.evaluate(element=>element.contains(document.activeElement) || document.activeElement===document.body),true);
      }
      const box=await modal.boundingBox();
      assert.ok(box.x>=0 && box.x+box.width<=page.viewportSize().width);
      assert.equal(await modal.getByRole('button',{name:t.security.send,exact:true}).count(),1);
      await modal.getByLabel(t.security.password,{exact:true}).fill('synthetic-password');
      await modal.getByRole('button',{name:t.security.send,exact:true}).click();
      await modal.getByLabel(t.security.emailCode,{exact:true}).fill('123456');
      await modal.getByRole('button',{name:t.security.verify,exact:true}).click();
      await modal.waitFor({state:'detached'});
      assert.equal(await trigger.evaluate(element=>element===document.activeElement),true);
      const writes=await page.evaluate(()=>window.writes);
      assert.equal(writes.at(-1).action,'unfreeze');assert.equal(writes.at(-1).payload.stepupCode,'123456');
      assert.ok(writes.at(-1).key);assert.equal(writes.at(-1).payload.password,undefined);
      await tiles.first().getByRole('button',{name:t.security.reportStolen,exact:true}).click();
      assert.equal((await page.evaluate(()=>window.writes)).at(-1).payload.status,'stolen');
      await tiles.nth(3).getByRole('button',{name:t.activate,exact:true}).click();
      await page.getByRole('dialog').waitFor();await page.keyboard.press('Escape');
      await page.getByRole('dialog').waitFor({state:'detached'});
      assert.equal(await page.locator('html').getAttribute('dir'),language==='ar'?'rtl':'ltr');
      assert.deepEqual(errors,[]);
    }
  } finally {await env.close();}
});

test('protected Credit and Mail routes isolate old cards, credentials and private Box codes during account changes and recovery',async()=>{
 const env=await fixture();
 try{
  const page=await env.browser.newPage({viewport:{width:320,height:720}});page.setDefaultTimeout(12000);
  await page.route('**/*',r=>r.request().url().startsWith(env.base+'/')?r.continue():r.abort());
  await page.goto(env.base+'/oxsteed-credit/cards?lang=ar');
  const t=JSON.parse(fs.readFileSync(path.join(root,'src/i18n/locales/ar/credit.json'),'utf8')).cards;
  await page.locator('article').first().waitFor();
  await page.evaluate(()=>{
   window.actorCards={old:[{id:'old-card',nickname:'PRIVATE OLD CARD',status:'active',cardType:'virtual',currencyCode:'USD'}],new:[{id:'new-card',nickname:'CURRENT NEW CARD',status:'active',cardType:'virtual',currencyCode:'USD'}]};
   window.switchSession({id:'old',role:'customer',email_verified:true});
  });
  await page.getByText('PRIVATE OLD CARD',{exact:true}).waitFor();
  await page.evaluate(()=>window.holdIssue=true);
  await page.getByRole('button',{name:t.issueVirtual,exact:true}).click();
  await page.waitForFunction(()=>typeof window.releaseIssue==='function');
  await page.evaluate(()=>window.switchSession({id:'new',role:'customer',email_verified:true}));
  await page.getByText('CURRENT NEW CARD',{exact:true}).waitFor();
  const callsBefore=await page.evaluate(()=>window.cardReads.length);
  await page.evaluate(()=>window.releaseIssue());
  await page.waitForTimeout(100);
  assert.equal(await page.getByText('PRIVATE OLD CARD',{exact:true}).count(),0);
  assert.equal(await page.getByText('SYNTHETIC-OLD-CREDENTIAL',{exact:true}).count(),0);
  assert.equal(await page.evaluate(()=>window.cardReads.length),callsBefore,'late issuance must not reload under successor account');
  assert.equal(await page.evaluate(()=>window.notices.length),0,'old success must not toast in successor session');
  assert.equal(await page.evaluate(()=>window.writes.filter(w=>w.action==='issue').map(w=>w.actor).join(',')),'old');
  await page.evaluate(()=>window.navigate('/parcels/mail'));
  await page.getByText('OXB-BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',{exact:true}).waitFor();
  assert.equal(await page.getByText('CURRENT NEW CARD',{exact:true}).count(),0);
  await page.evaluate(()=>window.switchSession({id:'old',role:'customer',email_verified:true}));
  await page.getByText('OXB-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',{exact:true}).waitFor();
  assert.equal(await page.getByText('OXB-BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',{exact:true}).count(),0);
  await page.evaluate(()=>{window.holdRead=true;window.navigate('/oxsteed-credit/cards');});
  await page.waitForFunction(()=>typeof window.releaseRead==='function');
  await page.evaluate(()=>window.switchSession({id:'new',role:'customer',email_verified:true}));
  await page.getByText('CURRENT NEW CARD',{exact:true}).waitFor();
  await page.evaluate(()=>window.releaseRead());
  await page.waitForTimeout(100);
  assert.equal(await page.getByText('PRIVATE OLD CARD',{exact:true}).count(),0);
  // An unknown session retains the protected route with no private subtree
  // and no reads. A verified guest redirect remains distinct.
  await page.evaluate(()=>{window.recoveryUser={id:'new',role:'customer',email_verified:true};window.switchSession(null,true);});
  await page.locator('#session-recovery-title').waitFor();
  assert.ok(page.url().endsWith('/oxsteed-credit/cards'));
  assert.equal(await page.getByText('CURRENT NEW CARD',{exact:true}).count(),0);
  const recover=await page.evaluate(()=>window.common.sessionRecovery.retry);
  await page.getByRole('button',{name:recover,exact:true}).click();
  await page.getByText('CURRENT NEW CARD',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  await page.evaluate(()=>window.switchSession(null,false));
  await page.getByRole('heading',{name:'Fixture sign in'}).waitFor();
  assert.equal(await page.evaluate(()=>window.returnPath),'/oxsteed-credit/cards');
  assert.equal(await page.getByText('CURRENT NEW CARD',{exact:true}).count(),0);
  assert.equal(await page.evaluate(()=>window.writes.length),1,'no synthetic Mail or recovery financial write');
 }finally{await env.close();}
});
