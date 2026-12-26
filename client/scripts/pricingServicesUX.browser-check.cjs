// Actual /pricing React page + PageShell, local synthetic network and real
// pricing-registry engine with isolated synthetic scoped rules. No provider,
// production DB, transaction, stored quote snapshot, or authentication.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {build}=require('esbuild'),postcss=require('postcss'),tailwind=require('@tailwindcss/postcss'),{chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..'),registry=require('../../server/pricing/pricingRegistry.js');
const at='2027-01-01T00:00:00Z';
const base=registry.SEED_RULES.find(r=>r.channel==='job');
const scopedRules=[...registry.SEED_RULES,{...base,country:'HT',currency:'JPY',version:7,rateBps:800,minMinorUsd:12,maxMinorUsd:50}];
const actualRegistry=registry.publicRegistry(scopedRules,at);
const entry=`
import React from 'react';import {createRoot} from 'react-dom/client';import {BrowserRouter,Routes,Route}from'react-router-dom';import Page from './src/pages/PricingPage';
createRoot(document.getElementById('root')).render(<BrowserRouter><Routes><Route path="/pricing" element={<Page/>}/></Routes></BrowserRouter>);
`;
const api=`
const wait=ms=>new Promise(r=>setTimeout(r,ms));const send=async(url,body,signal)=>{const response=await fetch('/api'+url,{method:body?'POST':'GET',headers:{'content-type':'application/json'},body:body?JSON.stringify(body):undefined,signal});if(!response.ok)throw Error('Synthetic failure');return {data:await response.json()};};
export default {get:(url,options)=>send(url,null,options?.signal),post:async(url,body,options)=>{const result=await send(url,body,undefined);if(body.amountMinor===12345)await wait(800);return result;}};
`;
const translation=`const resolve=(obj,parts)=>{if(!obj)return undefined;if(!parts.length)return obj;return obj[parts.join('.')]??resolve(obj[parts[0]],parts.slice(1));};const t=(k,o={})=>{const key=k.replace(/^common:/,'');const val=resolve(window.catalog,key.split('.'))??resolve(window.commonCatalog,key.split('.'));return typeof val==='string'?val.replace(/\\{\\{(\\w+)\\}\\}/g,(_,n)=>o[n]??''):(o.defaultValue??key);};export const useTranslation=()=>({t,i18n:{language:document.documentElement.lang,resolvedLanguage:document.documentElement.lang,dir:()=>document.documentElement.dir}});`;
const mocks={'react-i18next':translation,'../api/axios':api,'./Navbar':'export default function Nav(){return <nav aria-label="Fixture navbar"/>}','./Footer':'export default function Footer(){return <footer aria-label="Fixture footer"/>}','../components/PageMeta':'export default function Meta(){return null}'};
async function fixture(){
 const bundle=await build({stdin:{contents:entry,loader:'jsx',resolveDir:root},bundle:true,write:false,outfile:'app.js',jsx:'automatic',define:{'import.meta.env':'{}'},plugins:[{name:'pricing-fixture',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'fixture'}:undefined);b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
 const indexPath=path.join(root,'src/index.css'),index=fs.readFileSync(indexPath,'utf8').replace('@import "tailwindcss";','@import "tailwindcss" source(none);\n@source "./pages/PricingPage.jsx";\n@source "./components/PageShell.jsx";');
 const theme=(await postcss([tailwind({base:root,optimize:false})]).process(index,{from:indexPath})).css;
 const requests=[],controls={registryMode:'ready',quoteMode:'ready',delay:0};
 const server=http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost');
  function json(data,status=200){res.statusCode=status;res.setHeader('Content-Type','application/json');res.end(JSON.stringify(data));}
  if(url.pathname==='/api/pricing'){
   requests.push({path:url.pathname});
   const mode=controls.registryMode;
   if(mode==='slow')await new Promise(r=>setTimeout(r,650));
   if(mode==='error')return json({error:'unavailable'},503);
   if(mode==='malformed')return json({rules:[{channel:'job'}]});
   if(mode==='empty')return json({...actualRegistry,rules:[]});
   return json(actualRegistry);
  }
  if(url.pathname==='/api/pricing/quote'){
   let body='';for await(const chunk of req)body+=chunk;const input=JSON.parse(body);requests.push({path:url.pathname,input});
   const mode=controls.quoteMode;
   if(controls.delay)await new Promise(r=>setTimeout(r,controls.delay));
   if(mode==='error')return json({error:'unavailable'},503);
   if(mode==='malformed')return json({feeMinor:0});
   const quote=registry.quote({...input,rules:scopedRules,at});
   const rule=registry.findRule(scopedRules,{...input,at});
   const bounds=input.currency==='USD'||rule.currency===input.currency;
   const minimum=rule.feeType==='commission'&&bounds?rule.minMinorUsd:null;
   const maximum=rule.feeType==='commission'&&bounds?rule.maxMinorUsd:null;
   const result={...quote,minimumFeeMinor:minimum,minimumFeeCurrency:minimum!==null?input.currency:null,maximumFeeMinor:maximum,maximumFeeCurrency:maximum!==null?input.currency:null};
   return json(mode==='wrongCurrency'?{...result,currency:input.currency==='USD'?'JPY':'USD'}:result);
  }
  if(url.pathname==='/app.js'){res.setHeader('Content-Type','text/javascript');return res.end(js);}
  if(url.pathname==='/style.css'){res.setHeader('Content-Type','text/css');return res.end(theme+'*{box-sizing:border-box}body{margin:0;font-family:var(--font-body)}'+css);}
  if(url.pathname==='/catalog.js'){res.setHeader('Content-Type','text/javascript');const lang=url.searchParams.get('lang')||'en';return res.end('window.catalog='+fs.readFileSync(path.join(root,'src/locales',lang+'.json'),'utf8')+';window.commonCatalog='+fs.readFileSync(path.join(root,'src/i18n/locales',lang,'common.json'),'utf8')+';');}
  const lang=url.searchParams.get('lang')||'en',dark=url.searchParams.has('dark'),dir=lang==='ar'?'rtl':'ltr';
  res.setHeader('Content-Type','text/html; charset=utf-8');
  res.end('<!doctype html><html lang="'+lang+'" dir="'+dir+'" class="'+(dark?'dark':'')+'" data-theme="'+(dark?'dark':'light')+'" style="font-size:'+(url.searchParams.has('large')?'20':'16')+'px"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script src="/catalog.js?lang='+lang+'"></script><script src="/app.js"></script></body></html>');
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({channel:'chrome',headless:true}),page=await browser.newPage({viewport:{width:1280,height:900}}),errors=[],unexpected=[];
 page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(12000);
 await page.route('**/*',r=>r.request().url().startsWith(origin+'/')||r.request().url().startsWith('data:')?r.continue():(unexpected.push(r.request().url()),r.abort()));
 return{page,browser,server,origin,errors,unexpected,controls,requests};
}
const dir='/tmp/pricing-services-acceptance';fs.mkdirSync(dir,{recursive:true});
const close=async f=>{await f.browser.close();f.server.closeAllConnections();await new Promise(r=>f.server.close(r));};
const result=page=>page.locator('.pricing-page__result');
test('actual pricing page: current scope, exact minor inputs, bound denominations, stale/invalid quote guard and band disclosure',{timeout:180000},async()=>{
 const f=await fixture(),{page,origin,requests,controls}=f;
 try{
  await page.goto(origin+'/pricing');
  await page.locator('.pricing-page__card').first().waitFor();
  await result(page).getByText('$100.00',{exact:true}).waitFor();
  assert.equal(await page.locator('main').count(),1);
  assert.equal(await page.locator('h1').count(),1);
  assert.ok(await page.locator('.pricing-page__card').filter({hasText:'Helper job'}).getByText('$1.00',{exact:true}).count());
  assert.ok(await page.locator('.pricing-page__card').filter({hasText:'Helper job'}).getByText('15%',{exact:true}).count());
  await page.screenshot({path:dir+'/desktop-loaded.png',fullPage:true});
  await page.locator('#pricing-amount').fill('123.45');
  await page.waitForTimeout(300);
  await page.locator('#pricing-calc-currency').selectOption('JPY');
  assert.equal(await result(page).locator('dl').count(),0,'invalid precision instantly clears stale result');
  assert.equal(await page.locator('#pricing-currency').inputValue(),'JPY','both scope selectors sync');
  await page.locator('#pricing-amount').fill('100');
  await result(page).getByText('¥100',{exact:true}).waitFor();
  assert.equal(await page.locator('.pricing-page__card').filter({hasText:'Helper job'}).getByText('Minimum fee',{exact:true}).count(),0,'global USD min not applied in JPY');
  await page.locator('#pricing-country').selectOption('HT');
  assert.equal(await page.locator('#pricing-calc-country').inputValue(),'HT');
  const job=page.locator('.pricing-page__card').filter({hasText:'Helper job'});
  await job.getByText('¥12',{exact:true}).waitFor();await job.getByText('¥50',{exact:true}).waitFor();
  await result(page).getByText('¥12',{exact:true}).first().waitFor();
  assert.ok(requests.some(r=>r.input?.amountMinor===100&&r.input.currency==='JPY'&&r.input.country==='HT'));
  await page.getByRole('button',{name:'Verify',exact:true}).click();
  await page.getByText('This flat price is published in USD only.',{exact:true}).first().waitFor();
  await page.getByRole('button',{name:'Stations',exact:true}).click();
  await page.locator('.pricing-page__card').getByRole('button',{name:'Estimate fee'}).click();
  assert.equal(await page.evaluate(()=>document.activeElement.id),'pricing-calculator');
  await result(page).getByText('Credit submitted',{exact:true}).waitFor();
  await result(page).getByText('Cash received (at maximum spread)',{exact:true}).waitFor();
  await result(page).getByText('Cash-out uses the published maximum spread here. The station quotes its actual spread before confirmation.',{exact:true}).waitFor();
  await page.locator('#pricing-calc-currency').selectOption('KWD');
  await page.locator('#pricing-amount').fill('1.234');
  await result(page).getByText(/KWD\s+1\.234/).waitFor();
  assert.ok(requests.some(r=>r.input?.amountMinor===1234&&r.input.currency==='KWD'));
  const count=requests.length;await page.locator('#pricing-amount').fill('1.2345');await page.waitForTimeout(350);
  assert.equal(requests.length,count);assert.equal(await result(page).locator('dl').count(),0);
  controls.quoteMode='wrongCurrency';await page.locator('#pricing-amount').fill('2');
  await result(page).getByRole('alert').waitFor();assert.equal(await result(page).locator('dl').count(),0);
  controls.quoteMode='ready';await result(page).getByRole('button',{name:'Retry'}).click();await result(page).locator('dl').waitFor();
  controls.quoteMode='malformed';await page.locator('#pricing-payment').selectOption('cash');await result(page).getByRole('alert').waitFor();
  controls.quoteMode='error';await result(page).getByRole('button',{name:'Retry'}).click();await result(page).getByRole('alert').waitFor();
  controls.quoteMode='ready';await result(page).getByRole('button',{name:'Retry'}).click();await result(page).locator('dl').waitFor();
  assert.deepEqual(f.errors,[]);assert.deepEqual(f.unexpected,[]);
 }finally{await close(f);}
});
test('real pricing layout, independent errors and confirmed empty at mobile, Arabic RTL 20px and desktop dark',{timeout:180000},async()=>{
 const f=await fixture(),{page,origin,controls}=f;
 try{
  controls.registryMode='slow';controls.delay=400;await page.goto(origin+'/pricing');
  await page.locator('.pricing-page__grid[aria-busy=true]').waitFor();await page.screenshot({path:dir+'/loading.png',fullPage:true});
  await page.locator('.pricing-page__card').first().waitFor();await result(page).locator('dl').waitFor();
  controls.registryMode='error';await page.reload();await page.getByText('Pricing could not load. Please try again.',{exact:true}).waitFor();await result(page).locator('dl').waitFor();
  await page.screenshot({path:dir+'/registry-error.png',fullPage:true});
  controls.registryMode='malformed';await page.locator('section[aria-labelledby=pricing-rates]').getByRole('button',{name:'Retry'}).click();await page.getByText('Pricing could not load. Please try again.',{exact:true}).waitFor();
  controls.registryMode='empty';await page.locator('section[aria-labelledby=pricing-rates]').getByRole('button',{name:'Retry'}).click();await page.getByText('No public price is listed for this audience and selection.').waitFor();
  await page.screenshot({path:dir+'/empty.png',fullPage:true});
  controls.registryMode='ready';controls.delay=0;
  for(const [w,lang,dark,large] of [[1280,'en',true,false],[390,'en',false,false],[320,'ar',true,true]]){
   await page.setViewportSize({width:w,height:900});
   await page.goto(origin+'/pricing?lang='+lang+(dark?'&dark':'')+(large?'&large':''));
   await page.locator('.pricing-page__card').first().waitFor();await result(page).locator('dl').waitFor();
   assert.equal(await page.locator('main').count(),1);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`${lang} ${w}: overflow`);
   const tiny=await page.locator('.pricing-page :is(button,input,select)').evaluateAll(els=>els.filter(e=>{const r=e.getBoundingClientRect();return r.width&&r.height&&(r.width<43.5||r.height<43.5);}).map(e=>({text:e.textContent,rect:e.getBoundingClientRect().toJSON()})));
   assert.deepEqual(tiny,[],`${lang} ${w} touch targets`);
   await page.screenshot({path:dir+`/loaded-${lang}-${w}.png`,fullPage:true});
   await page.locator('.pricing-page__calc').scrollIntoViewIfNeeded();
   await page.screenshot({path:dir+`/calculator-${lang}-${w}.png`});
  }
  await page.locator('#pricing-calc-currency').selectOption('KWD');await page.locator('#pricing-amount').fill('١٢٫٣٤٥');await result(page).locator('dl').waitFor();
  assert.ok(f.requests.some(r=>r.input?.amountMinor===12345&&r.input.currency==='KWD'));
  assert.deepEqual(f.errors,[]);assert.deepEqual(f.unexpected,[]);
 }finally{await close(f);}
});
