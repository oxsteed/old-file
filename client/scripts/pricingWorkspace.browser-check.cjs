'use strict';
// Actual central PricingConfig navigation; each domain panel has its own
// mounted API regression. Here isolated marker panels prove selection and
// actor transitions never mount an inactive private domain or retain its UI.
const {test}=require('node:test'),assert=require('node:assert/strict');
const {build}=require('esbuild'),{chromium}=require('playwright-core'),http=require('node:http'),path=require('node:path');
const root=path.resolve(__dirname,'..');
const tabNames=['General','OxSteed Mail','OxSteed Hub','Marketplace','OxSteed Credit','Pilot proposals','Operational price book','Related controls'];
const names=['GeneralPricingPanel','MailPricingPanel','HubPricingPanel','MarketplacePricingPanel','CreditPricingPanel','PilotPlanningPanel','OperationalPricingPanel','OtherPricingControlsPanel'];
const entry=`
import React from 'react';import {createRoot} from 'react-dom/client';
import PricingConfig from './src/admin/pages/super/PricingConfig.jsx';
import {advanceAuthEpoch} from './src/api/authSessionEpoch.js';
window.fixtureUser={id:'synthetic-admin-a',role:'super_admin'};
window.fixtureLocale='en';window.mounts=[];
function App(){const[,render]=React.useState(0);
 window.setActor=(id,role='super_admin')=>{advanceAuthEpoch();window.fixtureUser={id,role};render(n=>n+1);};
 window.setLocale=(locale)=>{window.fixtureLocale=locale;render(n=>n+1);};
 return <PricingConfig/>;}
createRoot(document.getElementById('root')).render(<App/>);
`;
test('pricing workspace mounts only selected tab, supports RTL keyboard and remounts on admin actor change',{timeout:45000},async()=>{
 const bundle=await build({stdin:{contents:entry,resolveDir:root,loader:'jsx'},bundle:true,write:false,outfile:'bundle.js',jsx:'automatic',plugins:[{name:'pricing-workspace-privacy-fixture',setup(b){
  b.onResolve({filter:/^(react-i18next|\.\.\/\.\.\/\.\.\/hooks\/useAuth|\.\/pricing\/(?:(?:General|Mail|Hub|Marketplace|Credit|Operational)PricingPanel|PilotPlanningPanel|OtherPricingControlsPanel))$/},args=>({path:args.path,namespace:'fixture'}));
  b.onLoad({filter:/.*/,namespace:'fixture'},args=>{
   if(args.path==='react-i18next')return {contents:"export function useTranslation(){return { i18n:{language:window.fixtureLocale,dir:()=>['ar','ur'].includes(window.fixtureLocale)?'rtl':'ltr'} };}",loader:'jsx',resolveDir:root};
   if(args.path.endsWith('/useAuth'))return {contents:"export function useAuth(){return {user:window.fixtureUser,loading:false,verificationUnavailable:false};}",loader:'jsx',resolveDir:root};
   const name=args.path.split('/').at(-1);assert.ok(names.includes(name));
   return {contents:`import React from 'react';export default function Marker(){const [value,setValue]=React.useState(''); React.useEffect(()=>{window.mounts.push('${name}')},[]);return <div data-testid="private-panel"><output>${name}</output><input aria-label="synthetic private draft" value={value} onChange={e=>setValue(e.target.value)}/></div>;}`,loader:'jsx',resolveDir:root};
  });
 }}]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).contents;
 const server=http.createServer((req,res)=>{if(req.url==='/bundle.js'){res.setHeader('Content-Type','application/javascript');return res.end(js);}res.setHeader('Content-Type','text/html');res.end('<meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script src="/bundle.js"></script>');});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 try{
  const executablePath=process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||process.env.CHROME_PATH;
  browser=await chromium.launch(executablePath?{executablePath,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']}:{channel:'chrome',headless:true});
  const origin='http://127.0.0.1:'+server.address().port,page=await browser.newPage({viewport:{width:320,height:740}});
  const unexpected=[];await page.route('**/*',r=>{if(r.request().url().startsWith(origin+'/'))return r.continue();unexpected.push(r.request().url());return r.abort();});
  await page.goto(origin);await page.getByText('GeneralPricingPanel',{exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.mounts),['GeneralPricingPanel']);
  for(let i=1;i<tabNames.length;i++){
   await page.getByRole('tab',{name:tabNames[i],exact:true}).click();await page.getByText(names[i],{exact:true}).waitFor();
   assert.equal(await page.getByTestId('private-panel').count(),1);
   assert.equal(await page.getByRole('tab',{name:tabNames[i],exact:true}).getAttribute('aria-selected'),'true');
  }
  assert.deepEqual(await page.evaluate(()=>window.mounts),names);
  await page.getByRole('textbox',{name:'synthetic private draft'}).fill('old admin private draft');
  await page.evaluate(()=>window.setActor('synthetic-admin-b'));
  await page.getByText('GeneralPricingPanel',{exact:true}).waitFor();
  assert.equal(await page.getByRole('textbox',{name:'synthetic private draft'}).inputValue(),'');
  assert.equal(await page.getByRole('tab',{name:'General',exact:true}).getAttribute('aria-selected'),'true');
  await page.evaluate(()=>window.setLocale('ar'));
  const first=page.getByRole('tab',{name:'عام',exact:true});await first.waitFor();await first.focus();await first.press('ArrowLeft');
  await page.getByText('MailPricingPanel',{exact:true}).waitFor();
  assert.equal(await page.getByRole('tab',{name:'OxSteed Mail',exact:true}).getAttribute('aria-selected'),'true');
  await page.evaluate(()=>window.setActor('synthetic-ordinary-user','admin'));
  await page.getByRole('tablist').waitFor({state:'detached'});assert.equal(await page.getByTestId('private-panel').count(),0);
  assert.deepEqual(unexpected,[]);
 }finally{if(browser)await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
});
