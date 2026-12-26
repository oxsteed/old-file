// Actual short legal routes, shared consent provider and dialog; synthetic
// API and isolated browser storage only. All non-loopback requests blocked.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {build}=require('esbuild'),postcss=require('postcss'),tailwind=require('@tailwindcss/postcss'),{chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
const domains=['securityPolicyPage','cookiePolicyPage','doNotSellPage','accessibilityPage','legalPage','termsPage','cookieConsent','footer','common','growthInsights'];
const languages=['en','es','fr','ht','ar'];
const resources=Object.fromEntries(languages.map(lang=>{
 const legacy=JSON.parse(fs.readFileSync(path.join(root,'src/locales',lang+'.json')));
 const common=JSON.parse(fs.readFileSync(path.join(root,'src/i18n/locales',lang,'common.json')));
 for(const key of ['securityPolicyPage','cookiePolicyPage','doNotSellPage','accessibilityPage','cookieConsent','legalPage'])assert.deepEqual(legacy[key],common[key],lang+' '+key+' parity');
 return [lang,{translation:Object.fromEntries(domains.map(k=>[k,legacy[k]]))}];
}));
const entry=`
import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter,Routes,Route} from 'react-router-dom';
import {createInstance} from 'i18next';
import {I18nextProvider} from 'react-i18next';
import {advanceAuthEpoch} from './src/api/authSessionEpoch';
import {CookieConsentProvider,useCookieConsentContext} from './src/context/CookieConsentContext';
import CookieConsent from './src/components/CookieConsent';
import Security from './src/pages/security';
import Cookies from './src/pages/cookiepolicy';
import Choices from './src/pages/donotsell';
import Accessibility from './src/pages/accessibility';
import LegalModalHost from './src/components/LegalModalHost';
function Layered(){return <><a id="legal-opener" href="/cookie-policy">Cookie policy reader</a><LegalModalHost/></>;}
const i18n=createInstance();
await i18n.init({lng:document.documentElement.lang||'en',fallbackLng:'en',resources:window.catalog});
function Harness(){const [,render]=useState(0);const consent=useCookieConsentContext();window.consent=consent;
 window.changeUser=id=>{advanceAuthEpoch();window.fixtureUser=id?{id,email:id+'@example.invalid'}:null;render(v=>v+1);};
 return <><button type="button" id="manage" onClick={consent.openSettings}>{i18n.t('footer.manageCookies')}</button><Routes>
 <Route path="/security" element={<Security/>}/><Route path="/cookie-policy" element={<Cookies/>}/>
 <Route path="/do-not-sell" element={<Choices/>}/><Route path="/accessibility" element={<Accessibility/>}/>
 <Route path="/layered" element={<Layered/>}/><Route path="/embedded" element={<div role="dialog" aria-modal="true"><Security embedded/></div>}/>
 </Routes><CookieConsent/></>;
}
createRoot(document.getElementById('root')).render(<BrowserRouter><I18nextProvider i18n={i18n}><CookieConsentProvider><Harness/></CookieConsentProvider></I18nextProvider></BrowserRouter>);
`;
const api=`export default {
 async get(path){const actor=window.fixtureUser?.id??null;window.requests.push({method:'GET',path,actor});if(path==='/activity/config'){
 if(window.delayConfig)await new Promise(r=>window.releaseConfig=r);
 if(window.failConfig)throw Error('synthetic config failure');
 return {data:{sale_share_control:true,policy_version:'fixture-reviewed-version'}};}
 throw Error('unexpected GET '+path);},
 async post(path,body){window.requests.push({method:'POST',path,body,actor:window.fixtureUser?.id??null});
 if(path==='/legal/ccpa-requests'&&window.failRequest)throw Error('synthetic CCPA failure');
 if(path==='/consent/tracking'&&window.failConsent)throw Error('synthetic consent failure');
 if(!['/legal/ccpa-requests','/consent/tracking'].includes(path))throw Error('unexpected POST '+path);
 return {data:{success:true}};}
};`;
const mocks={
 './PageShell':'export default function Shell({children,mainId}){return <main id={mainId||"main-content"} tabIndex={-1}>{children}</main>;}',
 './PageMeta':'export default function Meta(){return null;}',
 '../hooks/useAuth':'export const useAuth=()=>({user:window.fixtureUser,loading:false});',
 '../api/axios':api,
 '../pages/terms':'export default function Stub(){return null;}',
 '../pages/privacy':'export default function Stub(){return null;}',
 '../pages/CreditTermsPage':'export default function Stub(){return null;}',
};
async function fixture(){
 const bundle=await build({stdin:{contents:entry,loader:'jsx',resolveDir:root},bundle:true,write:false,format:'esm',outfile:'app.js',jsx:'automatic',define:{'import.meta.env':'{"VITE_GA_MEASUREMENT_ID":"G-SYNTHETIC","VITE_META_PIXEL_ID":"123456"}'},plugins:[{name:'legal-rights-fixture',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'fixture'}:undefined);b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
 const indexPath=path.join(root,'src/index.css'),index=fs.readFileSync(indexPath,'utf8').replace('@import "tailwindcss";','@import "tailwindcss" source(none);\n@source "./pages/security.tsx";\n@source "./pages/cookiepolicy.tsx";\n@source "./pages/donotsell.tsx";\n@source "./pages/accessibility.tsx";\n@source "./components/CookieConsent.tsx";\n@source "./components/LegalPageLayout.tsx";');
 const theme=(await postcss([tailwind({base:root,optimize:false})]).process(index,{from:indexPath})).css;
 let policy='base',releasePolicy;
 const server=http.createServer((req,res)=>{
  const u=new URL(req.url,'http://localhost');
  if(u.pathname==='/app.js'){res.setHeader('Content-Type','text/javascript');return res.end(js);}
  if(u.pathname==='/style.css'){res.setHeader('Content-Type','text/css');return res.end(theme+'*{box-sizing:border-box}body{margin:0;font-family:var(--font-body)}#manage{min-height:44px}'+css);}
  if(u.pathname==='/catalog.js'){res.setHeader('Content-Type','text/javascript');return res.end('window.catalog='+JSON.stringify(resources)+';');}
  if(u.pathname==='/api/activity/policy'){res.setHeader('Content-Type','application/json');if(policy==='delay') {releasePolicy=()=>res.end(JSON.stringify({effective_at:'2020-01-01T00:00:00Z'}));return;}return res.end(JSON.stringify(policy==='effective'?{effective_at:'2020-01-01T00:00:00Z'}:{}));}
  const lang=u.searchParams.get('lang')||'en',dark=u.searchParams.has('dark'),dir=lang==='ar'?'rtl':'ltr';
  res.setHeader('Content-Type','text/html;charset=utf-8');
  res.end('<!doctype html><html lang="'+lang+'" dir="'+dir+'" class="'+(dark?'dark':'')+'" data-theme="'+(dark?'dark':'light')+'"><head><title>Fixture parent</title><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script>window.requests=[];window.gaCalls=[];window.metaCalls=[];window.gtag=(...args)=>window.gaCalls.push(args);window.fbq=(...args)=>window.metaCalls.push(args);window.fixtureUser='+JSON.stringify(u.searchParams.has('auth')?{id:'A',email:'A@example.invalid'}:null)+';window.failRequest='+u.searchParams.has('fail')+';window.failConsent='+u.searchParams.has('failConsent')+';window.failConfig='+u.searchParams.has('failConfig')+';window.delayConfig='+u.searchParams.has('delayConfig')+';</script><script src="/catalog.js"></script><script type="module" src="/app.js"></script></body></html>');
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({channel:'chrome',headless:true}),page=await browser.newPage({viewport:{width:1180,height:900}}),errors=[],external=[];
 page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(12000);
 await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():(external.push(r.request().url()),r.abort()));
 return {page,browser,server,origin,errors,external,setPolicy:v=>policy=v,release:()=>releasePolicy?.()};
}
const text=(lang,key)=>key.split('.').reduce((v,k)=>v?.[k],resources[lang].translation);
const base='2026-10-13';
const pref=(analytics=false,marketing=false,functional=false,version=base)=>({essential:true,analytics,marketing,functional,version,timestamp:'2026-12-01T00:00:00Z'});
test('legal rights and cookie preferences: scope, policy version, exact claims, keyboard and responsive real components',{timeout:180000},async()=>{
 const f=await fixture(),{page,origin}=f;
 const goto=p=>page.goto(origin+p),ready=()=>page.waitForFunction(()=>window.consent?.policyReady);
 const posts=()=>page.evaluate(()=>window.requests.filter(r=>r.method==='POST'));
 const seed=p=>page.evaluate(value=>localStorage.setItem('oxsteed_cookie_consent',JSON.stringify(value)),p);
 const manage=()=>page.locator('#manage').click();
 const dialog=page.locator('.cookie-consent-settings');
 const submit=()=>page.getByRole('button',{name:text('en','doNotSellPage.submitButton'),exact:true}).click();
 try{
  await goto('/cookie-policy');await ready();await seed(pref(true,true,true));
  f.setPolicy('delay');await goto('/cookie-policy');await page.waitForFunction(()=>window.consent);
  assert.equal(await page.locator('#ga4-script').count(),0);assert.equal(await page.locator('#meta-pixel-init').count(),0);
  await manage();await dialog.waitFor();assert.equal(await dialog.getByRole('checkbox').count(),0);
  await page.waitForTimeout(150);f.release();await ready();await dialog.getByRole('checkbox').first().waitFor();
  assert.equal(await page.locator('#ga4-script').count(),0);assert.equal(await page.locator('#meta-pixel-init').count(),0);
  assert.equal(await page.evaluate(()=>window.consent.preferences),null);
  assert.equal(await page.evaluate(()=>window['ga-disable-G-SYNTHETIC']),true);
  assert.equal(await dialog.getByRole('checkbox').first().isChecked(),false);
  await dialog.getByRole('button',{name:text('en','cookieConsent.acceptAll'),exact:true}).click();await dialog.waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>window.consent.preferences.version),base+':growth-v1');
  assert.equal(await page.locator('#ga4-script').count(),1);
  await manage();await dialog.waitFor();await page.keyboard.press('Shift+Tab');assert.equal(await page.evaluate(()=>document.activeElement.textContent),text('en','cookieConsent.acceptAll'));
  await page.keyboard.press('Tab');assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('aria-label')),'Close');
  // Unsaved changes discarded on close. The opener regains keyboard focus.
  await dialog.getByRole('checkbox').first().uncheck();await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>document.activeElement.id),'manage');assert.equal(await page.evaluate(()=>window.consent.preferences.analytics),true);
  await manage();await dialog.waitFor();assert.equal(await dialog.getByRole('checkbox').first().isChecked(),true);
  await dialog.getByRole('button',{name:text('en','cookieConsent.rejectAll'),exact:true}).click();await dialog.waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>window['ga-disable-G-SYNTHETIC']),true);
  assert.ok(await page.evaluate(()=>window.metaCalls.some(c=>c[0]==='consent'&&c[1]==='revoke')));
  f.setPolicy('base');
  await seed(pref(true,true,true));await goto('/do-not-sell');await ready();
  await page.locator('#dns-email').fill('guest@example.invalid');await page.locator('#dns-notes').fill('Synthetic request');await submit();
  await page.getByText(text('en','doNotSellPage.successTitle'),{exact:true}).waitFor();
  assert.deepEqual(await posts(),[{method:'POST',path:'/legal/ccpa-requests',actor:null,body:{requestType:'opt_out',email:'guest@example.invalid',requestNotes:'Synthetic request'}}]);
  assert.equal(await page.evaluate(()=>window.consent.preferences.marketing),false);assert.equal(await page.evaluate(()=>window.consent.preferences.analytics),true);assert.equal(await page.evaluate(()=>window.consent.preferences.functional),true);
  await goto('/do-not-sell?auth&fail');await ready();assert.equal(await page.locator('#dns-email').inputValue(),'A@example.invalid');await submit();
  await page.getByText(text('en','doNotSellPage.errorFailed'),{exact:true}).waitFor();
  assert.ok(await page.getByText(text('en','doNotSellPage.localOptOutApplied'),{exact:true}).isVisible());assert.ok(await page.getByText(text('en','doNotSellPage.accountOptOutApplied'),{exact:true}).isVisible());
  assert.deepEqual((await posts()).map(r=>r.path),['/consent/tracking','/legal/ccpa-requests']);
  assert.deepEqual((await posts())[0].body,{purpose:'sale_share_optout',granted:true,source:'do_not_sell_page',consent_text_version:'fixture-reviewed-version'});
  await goto('/do-not-sell?auth&failConsent');await ready();await submit();await page.getByText(text('en','doNotSellPage.errorFailed'),{exact:true}).waitFor();
  assert.deepEqual((await posts()).map(r=>r.path),['/consent/tracking']);assert.equal(await page.getByText(text('en','doNotSellPage.accountOptOutApplied'),{exact:true}).count(),0);
  await goto('/do-not-sell?auth&delayConfig');await ready();await submit();await page.waitForFunction(()=>typeof window.releaseConfig==='function');
  await page.evaluate(()=>{window.changeUser('B');window.releaseConfig();});await page.waitForFunction(()=>document.querySelector('#dns-email')?.value==='B@example.invalid');await page.waitForTimeout(100);
  assert.equal((await posts()).length,0);assert.equal(await page.getByText(text('en','doNotSellPage.successTitle'),{exact:true}).count(),0);
  await goto('/embedded');await ready();assert.equal(await page.title(),'Fixture parent');
  // Real site-wide modal captures keyboard at window level. The nested
  // cookie settings must retain focus and Escape only the top dialog.
  await goto('/layered');await ready();await page.locator('#legal-opener').click();
  const legal=page.locator('.legal-modal-dialog');await legal.waitFor();
  const nestedOpener=legal.getByRole('button',{name:text('en','footer.manageCookies'),exact:true});
  await nestedOpener.click();await dialog.waitFor();await page.keyboard.press('Shift+Tab');
  assert.equal(await page.evaluate(()=>document.activeElement.textContent),text('en','cookieConsent.acceptAll'));
  await page.keyboard.press('Tab');assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('aria-label')),'Close');
  await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});assert.equal(await legal.count(),1);
  assert.equal(await page.evaluate(()=>document.activeElement.textContent),text('en','footer.manageCookies'));
  await page.keyboard.press('Escape');await legal.waitFor({state:'detached'});
  await page.waitForFunction(()=>document.activeElement.id==='legal-opener');

  // All short policy routes retain every existing heading and content in
  // each supported locale; loaded mobile/desktop/RTL layouts and dialog.
  const routes={'/security':['securityPolicyPage',7],'/cookie-policy':['cookiePolicyPage',10],'/do-not-sell':['doNotSellPage',5],'/accessibility':['accessibilityPage',4]};
  await seed(pref());for(const lang of languages)for(const [route,[key,count]] of Object.entries(routes)){
   await goto(route+'?lang='+lang);await ready();await page.getByRole('heading',{level:1,name:text(lang,key+'.title'),exact:true}).waitFor();assert.equal(await page.locator('.legal-reading__content > section').count(),count);
   assert.ok(!(await page.locator('.legal-reading').textContent()).includes(key+'.'));
  }
  for(const [width,lang,dark] of [[1180,'en',false],[390,'en',true],[320,'ar',true]]){
   await page.setViewportSize({width,height:900});for(const [route,[key]] of Object.entries(routes)){
    await goto(route+'?lang='+lang+(dark?'&dark':''));await ready();await page.getByRole('heading',{level:1,name:text(lang,key+'.title'),exact:true}).waitFor();await page.evaluate(()=>document.documentElement.style.fontSize='20px');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),route+' overflow '+width+' '+lang);
    if(width<900){await page.locator('.legal-reading__toc-mobile summary').click();const link=page.locator('.legal-reading__toc-mobile nav a').last();assert.ok(await link.evaluate(el=>el.getBoundingClientRect().height>=44));await link.click();assert.ok(page.url().includes('#'));await page.locator('.legal-reading__toc-mobile summary').click();}
    await page.screenshot({path:'/tmp/legal-rights-'+route.slice(1)+'-'+width+'-'+lang+'.png',fullPage:true});
    if(route==='/cookie-policy'){
     await page.locator('.legal-reading__content button').click();await dialog.waitFor();assert.ok(await dialog.evaluate(el=>{const r=el.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight;}));
     assert.ok(await dialog.locator('button').evaluateAll(els=>els.every(e=>{const r=e.getBoundingClientRect();return r.height>=44&&r.top>=0&&r.bottom<=innerHeight;})));
     await page.screenshot({path:'/tmp/legal-rights-manage-'+width+'-'+lang+'.png'});await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
    }
   }
  }
  assert.deepEqual(f.errors,[]);assert.ok(f.external.every(url=>url.startsWith('https://www.googletagmanager.com/')||url.startsWith('https://connect.facebook.net/')));
 }finally{await f.browser.close();await new Promise(r=>f.server.close(r));}
});
