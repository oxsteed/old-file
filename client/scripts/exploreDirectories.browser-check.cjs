const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {build}=require('esbuild'),{chromium}=require('playwright-core'),postcss=require('postcss'),tailwind=require('@tailwindcss/postcss');
test('canonical jobs and helpers directory: append, stale scope, failed retry, mobile accessible drawer and actual currency',{timeout:180000},async()=>{
 const root=path.resolve(__dirname,'..'),outdir='/tmp/ox-explore-directory-fixture';
 const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`
 import React from 'react';import{createRoot}from'react-dom/client';import{BrowserRouter,Routes,Route}from'react-router-dom';import i18n from'i18next';import{I18nextProvider}from'react-i18next';import Jobs from './src/pages/JobListPage';import Helpers from './src/pages/HelpersDirectoryPage';import {AuthContext} from './src/context/AuthContext';import{setNavigationAccount}from './src/utils/navigationMemory';import{advanceAuthEpoch}from './src/api/authSessionEpoch';
 const lang=new URLSearchParams(location.search).get('lang')||'en';document.documentElement.lang=lang;document.documentElement.dir=lang==='ar'?'rtl':'ltr';document.documentElement.dataset.theme=lang==='ar'?'dark':'light';document.documentElement.classList.toggle('dark', lang==='ar');document.documentElement.classList.toggle('light',lang!=='ar');
 function Fixture(){ const[user,setUser]=React.useState(null);window.setFixtureIdentity=(id)=>{advanceAuthEpoch();setNavigationAccount(id);setUser(id?{id,role:'customer',country:'US'}:null)};return <AuthContext.Provider value={{user,hasHelperAccess:false}}><BrowserRouter><Routes><Route path="/jobs" element={<Jobs/>}/><Route path="/helpers" element={<Helpers/>}/></Routes></BrowserRouter></AuthContext.Provider> }
 fetch('/lang/'+lang+'.json').then(r=>r.json()).then(translation=>i18n.init({lng:lang,resources:{[lang]:{translation}},interpolation:{escapeValue:false}})).then(()=>createRoot(document.getElementById('root')).render(<I18nextProvider i18n={i18n}><Fixture/></I18nextProvider>));
 `},bundle:true,write:false,format:'esm',splitting:true,outdir,entryNames:'main',jsx:'automatic',loader:{'.css':'css','.js':'jsx','.svg':'dataurl','.png':'dataurl','.webp':'dataurl'},define:{'import.meta.env':'{}'},plugins:[{name:'directory-fixture',setup(p){
 const mocks={Navbar:'export default()=>null;',Footer:'export default()=>null;',PageMeta:'export default()=>null;',PageShell:'export default ({children})=><div>{children}</div>;',AuthContext:'import {createContext,useContext} from "react";export const AuthContext=createContext({user:null,hasHelperAccess:false});export const useAuth=()=>useContext(AuthContext);',useAuth:'export const useAuth=()=>({user:null,hasHelperAccess:false});export default useAuth;',axios:'export default {get:(url,config)=>window.requestFixture(url,config),post:()=>Promise.reject(Error("No live writes")),delete:()=>Promise.reject(Error("No live writes"))};',HelperDiscoverySettings:'export const DISCOVERY_CHANGED_EVENT="fixture";',HelperOnboardingChecklist:'export default()=>null;'};
 p.onResolve({filter:/\/(Navbar|Footer|PageMeta|PageShell|AuthContext|axios|HelperDiscoverySettings|HelperOnboardingChecklist)$/},args=>({path:path.basename(args.path),namespace:'fixture'}));
 p.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:mocks[args.path],loader:'jsx',resolveDir:root}));
 }}]});
 const css=(await postcss([tailwind({base:root,optimize:false})]).process(fs.readFileSync(path.join(root,'src/index.css'),'utf8').replace('@import "tailwindcss";','@import "tailwindcss" source(none);\n@source "./pages/JobListPage.jsx";\n@source "./pages/HelpersDirectoryPage.tsx";\n@source "./components/helperDirectory";\n@source "./components/jobDirectory";\n@source "./components/explore";\n@source "./components/SaveSearchButton.jsx";'),{from:path.join(root,'src/index.css')})).css;
 const files=new Map(bundle.outputFiles.map(f=>['/'+path.relative(outdir,f.path),f.contents]));
 const server=http.createServer((req,res)=>{const p=new URL(req.url,'http://localhost').pathname;if(files.has(p)){res.writeHead(200,{'Content-Type':p.endsWith('.css')?'text/css':'text/javascript'});return res.end(files.get(p))}if(p==='/theme.css'){res.writeHead(200,{'Content-Type':'text/css'});return res.end(css)}if(/^\/lang\/(ar|en)\.json$/.test(p)){res.writeHead(200,{'Content-Type':'application/json'});return res.end(fs.readFileSync(path.join(root,'src/locales',path.basename(p))))}if(['/jobs','/helpers'].includes(p)){res.writeHead(200,{'Content-Type':'text/html'});return res.end('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/main.css"><div id="root"></div><script type="module" src="/main.js"></script>')}res.writeHead(404);res.end()});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;let browser;
 try{
 browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage({viewport:{width:1280,height:960}});page.setDefaultTimeout(10000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>{
  window.calls=[];window.failNext=false;
  window.requestFixture=async(url,config)=>{const u=new URL(url,'http://fixture');const q=config?.params||Object.fromEntries(u.searchParams);window.calls.push({path:u.pathname,q});const p=Number(q.page||1);const query=q.query||q.q||'';
   if(query==='Delayed')await new Promise(r=>setTimeout(r,1000));
   if(query==='Read failure')throw Error('fixture read failure');
   if(window.failNext&&p===2){window.failNext=false;throw Error('fixture failure')}
   if(u.pathname==='/jobs')return {data:{jobs:[{id:'job-'+query+'-'+p,title:'Fixture Job '+(query||p),description:'Synthetic job',category_name:'Cleaning',status:'published',currency_code:p===1?'JPY':'KWD',budget_min_cents:p===1?1250:1234,budget_max_cents:p===1?1250:1234,is_urgent:p===2,created_at:new Date().toISOString(),bid_count:0,location_city:'Fixture City'}],total:24,limit:12,page:p}};
   if(u.pathname==='/helpers')return {data:{helpers:[{id:'helper-'+query+'-'+p,businessName:'Fixture Helper '+(query||p),ownerName:'Fixture Owner',avatar:'',rating:4.5,reviewCount:5,jobsCompleted:2,verified:true,backgroundChecked:false,categories:['Cleaning'],skills:[],licenses:[],insurance:[],topServices:[{name:'Synthetic service',price:1,priceExact:'1.234',currencyCode:'KWD',priceUnit:'hour'}],startingPrice:1,startingPriceExact:'1.234',startingPriceExactUnit:'hour',currencyCode:'KWD',startingPriceUnit:'flat',responseTime:'1h',responseMinutes:60,city:'Fixture City',state:'CA',shortBio:'Synthetic provider',availableToday:true}],businesses:[],total:18,page:p}};
   if(u.pathname==='/life/saved-helpers')return {data:{saved_helpers:[]}};
   return {data:[]};
  }
 });
 await page.goto(origin+'/jobs');await page.getByText('Fixture Job 1',{exact:true}).waitFor();assert.match(await page.locator('article').first().innerText(),/¥|JPY/);
 await page.evaluate(()=>window.failNext=true);await page.getByRole('button',{name:'Show more jobs'}).click();await page.getByRole('button',{name:'Retry'}).waitFor();assert.equal(await page.getByText('Fixture Job 1',{exact:true}).count(),1);
 await page.getByRole('button',{name:'Retry'}).click();await page.getByText('Fixture Job 2',{exact:true}).waitFor();assert.equal(await page.getByText('Fixture Job 1',{exact:true}).count(),1); assert.match(await page.locator('article').last().innerText(),/1\.234/);
 await page.getByRole('switch',{name:'Urgent only'}).click();await page.getByText('No matching jobs on the loaded pages. Load more to continue searching.').waitFor();await page.getByRole('button',{name:'Show more jobs'}).click();await page.getByText('Fixture Job 2',{exact:true}).waitFor();
 const search=page.getByRole('combobox',{name:'Search jobs'});await search.fill('Delayed');await page.waitForFunction(()=>window.calls.some(x=>x.q.q==='Delayed'));await search.fill('Current');await page.getByRole('switch',{name:'Urgent only'}).click();await page.getByText('Fixture Job Current',{exact:true}).waitFor();await page.waitForTimeout(1100);assert.equal(await page.getByText('Fixture Job Delayed',{exact:true}).count(),0);
 await page.evaluate(()=>window.setFixtureIdentity('synthetic-A'));await page.getByText('Fixture Job Current',{exact:true}).waitFor();
 await search.fill('Delayed');await page.waitForFunction(()=>window.calls.filter(x=>x.q.q==='Delayed').length>=2);await page.evaluate(()=>window.setFixtureIdentity('synthetic-B'));await search.fill('Identity B');await page.getByText('Fixture Job Identity B',{exact:true}).waitFor();await page.waitForTimeout(1100);assert.equal(await page.getByText('Fixture Job Delayed',{exact:true}).count(),0);
 await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:'/tmp/explore-jobs-desktop.png'});
 await search.fill('');await page.locator('.ox-directory-categories').getByRole('button',{name:'Cleaning',exact:true}).click();await page.waitForFunction(()=>window.calls.some(x=>x.path==='/jobs'&&x.q.category==='Cleaning'&&!x.q.q));
 await page.goto(origin+'/helpers');await page.getByText('Fixture Helper 1',{exact:true}).waitFor();assert.match(await page.locator('article').first().innerText(),/1\.234/);
 const save=page.locator('article').first().getByRole('button',{name:'Save',exact:true});await save.click();
 const note=page.getByRole('dialog',{name:'Save Fixture Helper 1'});await note.waitFor();
 await note.getByRole('textbox').fill('Synthetic private note');await page.keyboard.press('Shift+Tab');
 assert.equal(await page.evaluate(()=>!!document.activeElement.closest('[role=dialog]')),true,'note dialog traps keyboard');
 await page.keyboard.press('Escape');await note.waitFor({state:'detached'});
 assert.equal(await save.evaluate(el=>el===document.activeElement),true,'note dialog restores trigger focus');

 await page.getByRole('button',{name:/load more/i}).click();await page.getByText('Fixture Helper 2',{exact:true}).waitFor();assert.equal(await page.getByText('Fixture Helper 1',{exact:true}).count(),1);
 await page.getByRole('textbox',{name:'City or state'}).fill('Fixture City');await page.waitForFunction(()=>window.calls.some(x=>x.path==='/helpers'&&x.q.location==='Fixture City'));await page.getByText('Fixture Helper 1',{exact:true}).waitFor();
 await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:'/tmp/explore-helpers-desktop.png'});
 await page.locator('.ox-directory-categories').getByRole('button',{name:'Cleaning',exact:true}).click();await page.waitForFunction(()=>window.calls.some(x=>x.path==='/helpers'&&x.q.categories==='Cleaning'));
 const helperSearch=page.getByRole('combobox',{name:'Search helpers'});await helperSearch.fill('Delayed');await page.waitForFunction(()=>window.calls.some(x=>x.path==='/helpers'&&x.q.query==='Delayed'));await helperSearch.fill('Current');await page.getByText('Fixture Helper Current',{exact:true}).waitFor();await page.waitForTimeout(1100);assert.equal(await page.getByText('Fixture Helper Delayed',{exact:true}).count(),0);
 await helperSearch.fill('Read failure');await page.locator('.ox-directory-error[role=alert]').waitFor();assert.equal(await page.locator('article').count(),0);
 await helperSearch.fill('');await page.getByText('Fixture Helper 1',{exact:true}).waitFor();
 for(const kind of ['helpers','jobs'])for(const width of [320,390]){
   await page.setViewportSize({width,height:900});await page.goto(origin+'/'+kind+'?lang=ar');await page.locator('article').first().waitFor();await page.evaluate(()=>document.documentElement.style.fontSize='20px');
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,kind+' horizontal overflow '+width);
   const trigger=page.locator('.ox-directory-mobile-tools > button');await trigger.click();await page.getByRole('dialog').waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   await page.keyboard.press('Shift+Tab');assert.equal(await page.evaluate(()=>!!document.activeElement.closest('[role=dialog]')),true);
   await page.keyboard.press('Escape');await page.getByRole('dialog').waitFor({state:'detached'});assert.equal(await trigger.evaluate(el=>el===document.activeElement),true);
   await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:'/tmp/explore-'+kind+'-ar-dark-'+width+'.png'});
 }
 assert.deepEqual(errors,[]);
 }finally{if(browser)await browser.close();await new Promise(r=>server.close(r))}
});
