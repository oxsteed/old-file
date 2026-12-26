const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const http=require('node:http');
const {build}=require('esbuild');
const {chromium}=require('playwright-core');

test('merchant support current restaurant/case scope and exact reply retry',{timeout:90000},async()=>{
 const root=path.resolve(__dirname,'..');
 const bundle=await build({
 stdin:{resolveDir:root,loader:'jsx',contents:`
 import React,{useState} from 'react';import{createRoot}from'react-dom/client';import{BrowserRouter,Routes,Route,useNavigate}from'react-router-dom';import i18n from'i18next';import{I18nextProvider}from'react-i18next';import{AuthContext}from'./src/context/AuthContext';import Support from './src/pages/RestaurantMerchantSupport';
 function Probe(){window.navigateFixture=useNavigate();return null}
 function Fixture(){const [user,setUser]=useState({id:'synthetic-owner',role:'customer'});window.setFixtureUser=setUser;return <AuthContext.Provider value={{user,loading:false}}><BrowserRouter><Probe/><Routes><Route path="/restaurants/merchant/support" element={<Support/>}/><Route path="/restaurants/merchant/support/cases/:caseId" element={<Support/>}/></Routes></BrowserRouter></AuthContext.Provider>}
 const lang=new URLSearchParams(location.search).get('lang')||'en';document.documentElement.lang=lang;document.documentElement.dir=lang==='ar'?'rtl':'ltr';document.documentElement.dataset.theme=lang==='ar'?'dark':'light';document.documentElement.classList.toggle('dark',lang==='ar');
 fetch('/lang/'+lang+'.json').then(r=>r.json()).then(legacy=>i18n.init({lng:lang,resources:{[lang]:{translation:legacy}},interpolation:{escapeValue:false}})).then(()=>createRoot(document.getElementById('root')).render(<I18nextProvider i18n={i18n}><Fixture/></I18nextProvider>));
 `},bundle:true,write:false,jsx:'automatic',outdir:'/tmp/merchant-support-scope-fixture',loader:{'.css':'css','.svg':'dataurl'},define:{'import.meta.env':'{}'},plugins:[{name:'scope-fixture',setup(p){
 const mocks={AuthContext:`import{createContext,useContext}from'react';export const AuthContext=createContext(null);export const useAuth=()=>useContext(AuthContext);`,PageMeta:`export default()=>null;`,axios:`export default {get:(url,config)=>window.requestFixture('GET',url,null,config),post:(url,body,config)=>window.requestFixture('POST',url,body,config)};`,food:`export const listMyFoodRestaurants=()=>window.listFixtureRestaurants();`};
 p.onResolve({filter:/\/(AuthContext|PageMeta|axios|food)$/},args=>args.path==='axios'?null:{path:path.basename(args.path),namespace:'fixture'});
 p.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:mocks[path.basename(args.path)],loader:'jsx',resolveDir:root}));
 }}]});
 const server=http.createServer((req,res)=>{const p=new URL(req.url,'http://localhost').pathname;if(p==='/fixture.js'||p==='/fixture.css'){const ext=p.endsWith('js')?'.js':'.css';res.writeHead(200,{'Content-Type':ext==='.js'?'text/javascript':'text/css'});return res.end(bundle.outputFiles.find(f=>f.path.endsWith(ext)).contents)}
 if(/^\/lang\/(en|ar)\.json$/.test(p)){res.writeHead(200,{'Content-Type':'application/json'});return res.end(fs.readFileSync(path.join(root,'src/locales',path.basename(p))))}
 if(p.startsWith('/restaurants/merchant/support')){res.writeHead(200,{'Content-Type':'text/html'});return res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><style>body{margin:0;font-family:system-ui;background:#f8f8f4;color:#17243b}html.dark body{background:#101827;color:#fff}button,select,input,textarea{font-family:inherit}</style><div id="root"></div><script defer src="/fixture.js"></script>')}
 res.writeHead(404);res.end()});
 await new Promise((r,j)=>{server.once('error',j);server.listen(0,'127.0.0.1',r)});const origin='http://127.0.0.1:'+server.address().port;let browser;
 try{
 browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage({viewport:{width:1280,height:920}});page.setDefaultTimeout(10000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>{
  window.fixtureCalls=[];window.delayListA=false;window.delayCaseA=false;window.failListB=false;window.failCaseB=false;window.failReply=false;window.badDetail=false;window.failRestaurants=false;
  const restaurants=[{id:3,display_name:'Fixture Tenant A'},{id:4,display_name:'Fixture Tenant B'}];window.listFixtureRestaurants=async()=>{if(window.failRestaurants)throw Error('Synthetic failure');return restaurants};
  const row=(restaurant,id)=>({id,restaurant_id:restaurant,public_case_number:'CASE-'+id,title:'Tenant '+(restaurant===3?'A':'B')+' case',description:'Private '+(restaurant===3?'A':'B')+' description',status:'awaiting_restaurant',owner_type:'restaurant',currency_code:restaurant===3?'KWD':'JPY',customer_email:restaurant===3?'a@example.test':'b@example.test'});
  window.requestFixture=async(method,url,body,config)=>{
   window.fixtureCalls.push({method,url,body,key:config?.headers?.['Idempotency-Key'],params:config?.params});
   const match=url.match(/^\/restaurants\/(\d+)\/support\/cases(?:\/(\d+))?(?:\/(.*))?$/);if(!match)throw Error('Unexpected route '+url);
   const restaurant=Number(match[1]),id=Number(match[2]),action=match[3];
   if(method==='GET'&&!id){if(restaurant===3&&window.delayListA)await new Promise(r=>setTimeout(r,450));if(restaurant===4&&window.failListB)throw Error('Fixture list failed');return {data:{cases:[row(restaurant,restaurant===3?5:6)],total:1}}}
   if(method==='GET'&&id){if(restaurant===3&&window.delayCaseA)await new Promise(r=>setTimeout(r,450));if(restaurant===4&&window.failCaseB)throw Error('Fixture detail failed');return {data:{case:window.badDetail?row(3,5):row(restaurant,id),messages:[{id:1,sender_type:'customer',message:'Message tenant '+restaurant}],attachments:[],events:[]}}}
   if(method==='POST'){if(window.failReply)throw Error('Fixture reply failed');return {data:{case:row(restaurant,id)}}}
   throw Error('Unexpected method')
  }
 });
 await page.goto(origin+'/restaurants/merchant/support?restaurantId=3');await page.getByText('CASE-5 · Tenant A case').waitFor();
 await page.evaluate(()=>{window.delayListA=true;window.navigateFixture('/restaurants/merchant/support?restaurantId=3&status=open')});
 // Force a delayed A request via a real filter change, then rapidly select B.
 await page.getByRole('combobox',{name:'All statuses'}).selectOption('awaiting_restaurant');await page.waitForFunction(()=>window.fixtureCalls.some(x=>x.url==='/restaurants/3/support/cases'&&x.params?.status==='awaiting_restaurant'));
 await page.getByRole('combobox',{name:'Restaurant'}).selectOption('4');await page.getByText('CASE-6 · Tenant B case').waitFor();
 await page.waitForTimeout(500);assert.equal(await page.getByText('CASE-5 · Tenant A case').count(),0,'Late A list must not render under B');
 await page.locator('.restaurant-support-record').click();await page.getByText('CASE-6 · Tenant B case').waitFor();
 await page.evaluate(()=>{window.delayCaseA=true;window.navigateFixture('/restaurants/merchant/support/cases/5?restaurantId=3')});
 await page.waitForFunction(()=>window.fixtureCalls.some(x=>x.url==='/restaurants/3/support/cases/5'));
 await page.evaluate(()=>window.navigateFixture('/restaurants/merchant/support/cases/6?restaurantId=4'));
 await page.getByText('CASE-6 · Tenant B case').waitFor();await page.waitForTimeout(500);assert.equal(await page.getByText('Private A description').count(),0,'Late A detail must not render under B');
 await page.evaluate(()=>{window.failCaseB=true;window.navigateFixture('/restaurants/merchant/support/cases/7?restaurantId=4')});
 await page.getByRole('alert').filter({hasText:'Failed to load support cases.'}).waitFor();assert.equal(await page.getByRole('button',{name:'Resolve case',exact:true}).count(),0);assert.equal(await page.getByText('Private B description').count(),0);
 await page.evaluate(()=>{window.failCaseB=false;window.navigateFixture('/restaurants/merchant/support/cases/6?restaurantId=4')});await page.getByText('CASE-6 · Tenant B case').waitFor();
 const reply=page.getByRole('textbox',{name:'Respond to the customer'});await reply.fill('Retain fixture draft');
 await page.evaluate(()=>window.failReply=true);await page.getByRole('button',{name:'Send response',exact:true}).click();await page.getByText('That action failed.').waitFor();assert.equal(await reply.inputValue(),'Retain fixture draft');
 await page.evaluate(()=>window.failReply=false);await page.getByRole('button',{name:'Send response',exact:true}).click();await page.waitForFunction(()=>window.fixtureCalls.filter(x=>x.method==='POST').length===2);
 const posts=await page.evaluate(()=>window.fixtureCalls.filter(x=>x.method==='POST'));assert.equal(posts[0].url,'/restaurants/4/support/cases/6/respond');assert.deepEqual(posts[0].body,{message:'Retain fixture draft'});assert.ok(posts[0].key);assert.equal(posts[0].key,posts[1].key,'Same failed response retry reuses key');
 await page.evaluate(()=>window.navigateFixture('/restaurants/merchant/support?restaurantId=999'));await page.getByRole('alert').first().waitFor();assert.equal(await page.evaluate(()=>window.fixtureCalls.some(x=>x.url.includes('/restaurants/999/'))),false);
 assert.deepEqual(errors,[]);
 }finally{if(browser)await browser.close();await new Promise(r=>server.close(r))}
});
