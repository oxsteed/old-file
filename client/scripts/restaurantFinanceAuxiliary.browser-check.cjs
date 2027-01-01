const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');
const root = path.resolve(__dirname, '..');
const catalogs = Object.fromEntries(['en','ar'].map(l=>[l,{
  translation:JSON.parse(fs.readFileSync(path.join(root,`src/locales/${l}.json`))),
  common:JSON.parse(fs.readFileSync(path.join(root,`src/i18n/locales/${l}/common.json`))),
  credit:JSON.parse(fs.readFileSync(path.join(root,`src/i18n/locales/${l}/credit.json`)))
}]));
const apiNames = {
  restaurants: ['listAccountingIntegrations','listAccountingExports','saveAccountingIntegration','connectAccountingProvider','queueAccountingJournal','reconcileAccountingExport'],
  food: ['formatFoodMoney','getCreditFundingPath','createCreditFundingQuote','submitCreditFundingProof','uploadFoodAsset'],
  oxsteedCredit: ['listLocationReconciliationLocations','getLocationReconciliationSummary','listLocationReconciliationExceptions','addLocationReconciliationAnnotation','getLocationReconciliationPeriodClose','recordLocationReconciliationPeriodClose','downloadLocationReconciliationExport','getLocationReconciliationChecklist','downloadLocationReconciliationCloseoutPackage']
};
const reads = new Set(['listAccountingIntegrations','listAccountingExports','getCreditFundingPath','listLocationReconciliationLocations','getLocationReconciliationSummary','listLocationReconciliationExceptions','getLocationReconciliationPeriodClose','getLocationReconciliationChecklist']);
const mockApi = (name) => `
function reply(name,args){window.calls.push({name,args});if(name==='submitCreditFundingProof'&&window.allowSyntheticProof){window.proofAttempts=(window.proofAttempts||0)+1;return window.proofAttempts===1?Promise.reject(new Error('Synthetic uncertain submission')):Promise.resolve({id:1});}if(!window.reads.includes(name))throw new Error('Mutation forbidden in read-only fixture: '+name);let key=name;const loc=args[1]?.locationId;if(loc && Object.hasOwn(window.fx,name+':'+loc))key=name+':'+loc;const v=window.fx[key];if(v?.error)return Promise.reject(Object.assign(new Error('synthetic read error'),{response:{status:v.status||503,data:{code:v.error}}}));return Promise.resolve(v);}
` + apiNames[name].map(n=> n==='formatFoodMoney'
  ? 'export const formatFoodMoney=(amount,currency)=>new Intl.NumberFormat("en",{style:"currency",currency}).format(amount/100);'
  : `export const ${n}=(...args)=>reply('${n}',args);`).join('\n');
test('accounting, funding and location reconciliation: scoped read state, gated controls and mobile RTL', {timeout:120000},async()=>{
  const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`
    import React from 'react';import{createRoot}from'react-dom/client';
    import{MemoryRouter,Routes,Route}from'react-router-dom';
    import i18n from'i18next';import{initReactI18next,useTranslation}from'react-i18next';
    import Accounting from'./src/pages/food/RestaurantAccountingPanel';
    import Funding from'./src/pages/food/RestaurantCreditFundingPanel';
    import Reconcile from'./src/pages/food/LocationReconciliationPage';
    i18n.use(initReactI18next).init({lng:'en',resources:window.catalogs,interpolation:{escapeValue:false}});
    window.i18n=i18n;const root=createRoot(document.getElementById('root'));
    function View({surface,restaurant,approval}){const{t}=useTranslation();return surface==='accounting'?<Accounting restaurant={restaurant} t={t}/>:surface==='funding'?<div className="food-experience food-experience--finance fd-finance"><Funding restaurant={restaurant} approval={approval}/></div>:<MemoryRouter initialEntries={['/restaurants/'+restaurant.id+'/credit-reconciliation']}><Routes><Route path="/restaurants/:restaurantId/credit-reconciliation" element={<Reconcile/>}/></Routes></MemoryRouter>;}
    window.render=(props)=>root.render(<View key={props.key} {...props}/>);
  `},bundle:true,write:false,outdir:'fixture',format:'esm',define:{'import.meta.env':'{}'},loader:{'.css':'css'},plugins:[{name:'fixture',setup(b){
    b.onResolve({filter:/api\/(food|restaurants|oxsteedCredit)$/},a=>({path:a.path.split('/').at(-1),namespace:'api-fixture'}));
    b.onLoad({filter:/.*/,namespace:'api-fixture'},a=>({contents:mockApi(a.path),loader:'js'}));
    // Keep the actual route and content component; app-wide chrome is out of scope.
    b.onResolve({filter:/components\/(PageShell|PageMeta)$/},a=>({path:a.path.split('/').at(-1),namespace:'chrome-fixture'}));
    b.onLoad({filter:/.*/,namespace:'chrome-fixture'},a=>({contents:a.path==='PageShell'?'import React from "react"; export default function Shell({children}){return <main>{children}</main>}':'export default function Meta(){return null}',loader:'jsx',resolveDir:root}));
  }}]});
  const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text;
  const css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
  const baseCss=fs.readFileSync(path.join(root,'src/styles/FoodPages.css'),'utf8');
  const server=http.createServer((req,res)=>{if(req.url==='/fixture.js'){res.setHeader('content-type','text/javascript');return res.end(js);}
    res.end(`<html><head><style>:root{--font-body:Arial,sans-serif;--primary-color:#9a3412;--app-text:#16213e;--muted-text:#465164;--card-bg:#fff;--border-color:#d8d9d8;--soft-bg:#f1f5f9;--color-bg:#f8f8f5;--color-surface:#fff;--color-text:#16213e;--color-text-muted:#465164;--color-border-strong:#d8d9d8;--color-action:#b33e00;--color-action-hover:#9a3412;--color-on-action:white;--tone-primary-bg:#fff0df;--tone-primary-fg:#9a3412}.dark{--primary-color:#fb923c;--app-text:#e2e8f0;--muted-text:#cbd5e1;--card-bg:#162133;--border-color:#475569;--soft-bg:#1e293b;--color-bg:#0b1220;--color-surface:#162133;--color-text:#e2e8f0;--color-text-muted:#cbd5e1;--color-border-strong:#475569;--color-action:#fb923c;--color-action-hover:#fdba74;--color-on-action:#1a110b;--tone-primary-bg:#503714;--tone-primary-fg:#fde68a}html{background:var(--color-bg);color:var(--color-text);font-family:Arial}*{box-sizing:border-box}body{margin:0}#root{padding:16px;max-width:1100px;margin:auto}.space-y-3>*+*,.space-y-4>*+*{margin-block-start:12px}.block{display:block}.w-full{width:100%}.grid{display:grid}.flex{display:flex}.flex-wrap{flex-wrap:wrap}.gap-2,.gap-3{gap:8px}.input{display:block;border:1px solid var(--border-color);border-radius:8px;background:var(--card-bg);color:var(--app-text);padding:8px;width:100%;max-width:100%}.btn-secondary{background:var(--card-bg);color:var(--app-text);border:1px solid var(--border-color);border-radius:8px;padding:8px}.space-y-2{padding-inline-start:1rem}${baseCss}\n${css}</style></head><body><div id="root"></div><script>window.catalogs=${JSON.stringify(catalogs)};window.calls=[];window.fx={};window.reads=${JSON.stringify([...reads])};</script><script type="module" src="/fixture.js"></script></body></html>`);
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r)); const browser=await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']}:{channel:'chrome',headless:true}); const page=await browser.newPage({viewport:{width:1000,height:900}});
  let key=0;
  async function configure(surface,fx,approval={status:'approved',fundingStatus:'pending'}){
    await page.evaluate(({surface,fx,approval,key})=>{window.fx=fx;window.calls=[];window.render({surface,approval,restaurant:{id:62,currency_code:'CAD',display_name:'Synthetic restaurant'},key});},{surface,fx,approval,key:++key});
  }
  async function layout(){
    await page.setViewportSize({width:390,height:900});
    await page.evaluate(async()=>{document.documentElement.className='dark';document.documentElement.dir='rtl';await window.i18n.changeLanguage('ar');});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
    await page.evaluate(async()=>{document.documentElement.className='';document.documentElement.dir='ltr';await window.i18n.changeLanguage('en');});
    await page.setViewportSize({width:1000,height:900});
  }
  const list={listAccountingIntegrations:[{id:1,provider:'quickbooks',status:'configured',externalCompanyId:'fixture-company',accountMapping:{sales:'4000'}}],listAccountingExports:[{id:99,currencyCode:'CAD',status:'sending'}]};
  const manual={getCreditFundingPath:{fundingPath:{method:'manual',currencyCode:'CAD',instructions:{instructions:'Synthetic payment instructions.'}}}};
  const locations=[{id:11,name:'Fixture North',isPrimary:true},{id:22,name:'Fixture South'}];
  const summary={location:{id:11,name:'Fixture North'},currencyCode:'CAD',periodStart:'2026-12-01',periodEnd:'2026-12-20',openingCents:22000,creditsCents:12300,debitsCents:100,closingCents:34200,transactionCount:4,cashOutCount:0,cashOutCents:0,openExceptionCount:0,matchedAdjustmentCount:0,matchedAdjustmentCents:0,platformDifferenceCents:0};
  const recon={listLocationReconciliationLocations:locations,'getLocationReconciliationSummary:11':summary,'getLocationReconciliationSummary:22':{error:'unavailable'},listLocationReconciliationExceptions:{exceptions:[]},getLocationReconciliationPeriodClose:{review:{createdAt:'2026-12-21'}},getLocationReconciliationChecklist:{status:'closed',steps:[]}};
  try{
    await page.goto(`http://127.0.0.1:${server.address().port}`); await page.waitForFunction(()=>window.render);
    await configure('accounting',list);
    await page.getByText('#99 · CAD · Sending',{exact:true}).waitFor();
    assert.equal(await page.getByLabel('Company / tenant ID').inputValue(),'fixture-company');
    assert.equal(await page.getByRole('button',{name:'Check provider records'}).isEnabled(),false);
    assert.equal(await page.getByRole('button',{name:'Connect securely'}).isEnabled(),true);
    await layout();
    await configure('accounting',{listAccountingIntegrations:[],listAccountingExports:[]});
    await page.getByText('No records have been returned yet.').waitFor();
    assert.equal(await page.getByRole('button',{name:'Connect securely'}).isEnabled(),false);
    await configure('accounting',{listAccountingIntegrations:{error:'forbidden',status:403},listAccountingExports:[]});
    await page.getByRole('alert').waitFor(); assert.equal(await page.getByRole('button',{name:'Save configuration'}).count(),0);
    assert.equal(await page.getByText('No records have been returned yet.').isVisible(),false);
    await configure('funding',manual);
    await page.getByText('Synthetic payment instructions.').waitFor(); assert.ok(await page.getByLabel(/Amount you sent.*CAD/).count());
    assert.equal(await page.getByRole('button',{name:'Submit for verification'}).count(),1);
    await page.evaluate(()=>{window.allowSyntheticProof=true;window.proofAttempts=0;});
    await page.getByLabel(/Amount you sent.*CAD/).fill('12.50');
    await page.locator('input[type=file]').setInputFiles({name:'synthetic.jpg',mimeType:'image/jpeg',buffer:Buffer.from('synthetic fixture only')});
    assert.ok(await page.evaluate(()=>!window.calls.some(c=>c.name==='uploadFoodAsset')));
    const submit=page.getByRole('button',{name:'Submit for verification'});
    await submit.click();
    await page.waitForFunction(()=>window.proofAttempts===1);
    await submit.waitFor();await submit.click();
    await page.waitForFunction(()=>window.proofAttempts===2);
    const proofAttempts=await page.evaluate(()=>window.calls.filter(c=>c.name==='submitCreditFundingProof').map(c=>({idempotencyKey:c.args[0].idempotencyKey,file:c.args[0].proofFile?.name,url:c.args[0].proofUrl})));
    assert.equal(proofAttempts.length,2);assert.equal(proofAttempts[0].idempotencyKey,proofAttempts[1].idempotencyKey);
    assert.ok(proofAttempts.every(c=>c.file==='synthetic.jpg'&&!c.url));
    await page.evaluate(()=>{window.allowSyntheticProof=false;});
    await page.getByText('Synthetic payment instructions.').waitFor();
    await layout();
    await configure('funding',{getCreditFundingPath:{fundingPath:{method:'manual',currencyCode:'CAD'}}});
    await page.getByText(/Manual funding is not yet configured/).waitFor(); assert.equal(await page.getByRole('button',{name:'Submit for verification'}).count(),0);
    await configure('funding',{getCreditFundingPath:{error:'unavailable'}});
    await page.getByRole('alert').waitFor(); assert.equal(await page.getByRole('button',{name:'Submit for verification'}).count(),0);
    await configure('funding',manual,{status:'approved',fundingStatus:'funded'});
    await page.waitForFunction(()=>window.calls.some(c=>c.name==='getCreditFundingPath')); assert.equal(await page.getByRole('button',{name:'Submit for verification'}).count(),0);
    await configure('funding',manual,{status:'pending',fundingStatus:'pending'});
    await page.waitForFunction(()=>window.calls.some(c=>c.name==='getCreditFundingPath')); assert.equal(await page.getByRole('button',{name:'Submit for verification'}).count(),0);
    await configure('reconciliation',recon);
    await page.getByText(/Closing:.*342.00/).waitFor(); assert.equal(await page.getByRole('button',{name:'Record period review'}).isEnabled(),false);
    assert.equal(await page.getByText('No differences for this location.').count(),1);
    await layout();
    await page.getByLabel('Location',{exact:true}).selectOption('22');
    await page.getByRole('alert').waitFor();
    assert.equal(await page.getByText(/Closing:.*342.00/).count(),0,'failed South load must not show North amount');
    assert.equal(await page.getByRole('button',{name:'Download CSV'}).count(),0);
    const scopedCalls=await page.evaluate(()=>window.calls.filter(c=>c.name==='getLocationReconciliationSummary'));
    assert.ok(scopedCalls.some(c=>Number(c.args[0])===62&&c.args[1].locationId===11));
    assert.ok(scopedCalls.some(c=>Number(c.args[0])===62&&c.args[1].locationId===22));
    assert.ok(scopedCalls.every(c=>Number(c.args[0])===62&&[11,22].includes(c.args[1].locationId)));
    await page.getByLabel('Location',{exact:true}).selectOption('11'); await page.getByText(/Closing:.*342.00/).waitFor();
    await configure('reconciliation',{listLocationReconciliationLocations:[]});
    await page.getByText('This restaurant has no locations.').waitFor(); assert.equal(await page.getByRole('button',{name:'Download CSV'}).count(),0);
    await configure('reconciliation',{listLocationReconciliationLocations:{error:'forbidden',status:403}});
    await page.getByRole('alert').waitFor(); assert.equal(await page.getByText('This restaurant has no locations.').count(),0);
    assert.equal(await page.getByRole('button',{name:'Download CSV'}).count(),0);
  } finally{await browser.close();server.closeAllConnections?.();await new Promise(r=>server.close(r));}
});
