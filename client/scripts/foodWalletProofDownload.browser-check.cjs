// Actual merchant manager + actual API wrapper, loopback-only synthetic data.
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),path=require('node:path');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
const entry=`
import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
import Manager from './src/pages/food/RestaurantCreditManager';
import {advanceAuthEpoch} from './src/api/authSessionEpoch';
function App(){const [id,setId]=useState(7),[actor,setActor]=useState(1);window.switchTenant=()=>setId(8);window.switchActor=()=>{advanceAuthEpoch();setActor(x=>x+1);};return <Manager key={actor} restaurant={{id,display_name:'Fixture restaurant',currency_code:'USD'}}/>;}
createRoot(document.getElementById('root')).render(<App/>);
`;
const api=`export default {async get(url,options={}){
 window.requests.push({url,params:options.params,responseType:options.responseType});
 if(url==='/food/merchant/credit-approval')return {data:{restaurants:[]}};
 if(url.endsWith('topup-eligibility'))return {data:{eligibility:{status:'not_applied'}}};
 const m=url.match(/restaurants\\/(\\d+)\\/customer-wallet-load-requests/);
 if(m&&url.endsWith('/proof')){
  if(options.params?.content===1){if(window.hold)await new Promise(resolve=>window.release=resolve);return {data:new Blob([new Uint8Array(12)],{type:'application/pdf'})};}
  return {data:window.legacy?{url:'https://synthetic.invalid/signed'}:{url:null,downloadAuthenticated:true,fileName:'receipt.pdf',sizeBytes:12}};
 }
 if(m)return {data:{loadRequests:[{id:m[1]==='7'?9:10,restaurantId:m[1],proofUploadId:'synthetic',customerName:m[1]==='7'?'Fixture A':'Fixture B',amountCents:1234,currencyCode:'USD',status:'pending',metadata:{}}]}};
 throw Error('Unexpected fixture route '+url);
}};`;
const mocks={'react-i18next':'export const useTranslation=()=>({t:k=>k,i18n:{language:"en"}});','react-hot-toast':'export default {success(){},error(e){window.errors.push(String(e));}};','./axios':api,
 './RestaurantCreditReservePanel':'export default ()=>null','./RestaurantCreditExposurePanel':'export default ()=>null','./RestaurantCreditFundingPanel':'export default ()=>null'};
test('actual merchant receipt action: legacy URL, authenticated Blob, stale account and tenant responses ignored',{timeout:120000},async()=>{
 const bundle=await build({stdin:{contents:entry,resolveDir:root,loader:'jsx'},bundle:true,write:false,jsx:'automatic',loader:{'.css':'empty','.svg':'dataurl'},define:{'import.meta.env':'{}'},
 plugins:[{name:'fixture',setup(build){build.onResolve({filter:/.*/},args=>Object.hasOwn(mocks,args.path)?{path:args.path,namespace:'fixture'}:undefined);build.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:mocks[args.path],loader:'js',resolveDir:root}));}}]});
 const server=http.createServer((req,res)=>{
 if(req.url==='/bundle.js'){res.setHeader('Content-Type','application/javascript');return res.end(bundle.outputFiles[0].contents);}
 res.setHeader('Content-Type','text/html');res.end(`<div id="root"></div><script>
 window.requests=[];window.saves=[];window.opens=[];window.errors=[];
 window.open=url=>window.opens.push(url);
 const create=URL.createObjectURL.bind(URL);URL.createObjectURL=blob=>{window.lastBlob=blob;return create(blob)};
 const click=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){if(this.href.startsWith('blob:')){window.saves.push({filename:this.download,size:window.lastBlob.size});return}return click.call(this);};
 </script><script src="/bundle.js"></script>`);
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;let browser;
 try{
  browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage();
  const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());await page.goto(origin);
  const button=page.getByRole('button',{name:'food.creditCenter.manager.viewReceipt',exact:true});await button.waitFor();
  await page.evaluate(()=>window.legacy=true);await button.click();await page.waitForFunction(()=>window.opens.length===1);
  assert.deepEqual(await page.evaluate(()=>window.opens),['https://synthetic.invalid/signed']);
  await page.evaluate(()=>window.legacy=false);await button.click();await page.waitForFunction(()=>window.saves.length===1);
  assert.deepEqual(await page.evaluate(()=>window.saves[0]),{filename:'receipt.pdf',size:12});
  assert.ok(await page.evaluate(()=>window.requests.some(r=>r.url==='/food/restaurants/7/customer-wallet-load-requests/9/proof'&&r.params?.content===1&&r.responseType==='blob')));
  await page.evaluate(()=>window.hold=true);await button.click();await page.waitForFunction(()=>typeof window.release==='function');
  await page.evaluate(()=>{window.switchActor();window.hold=false;window.release();window.release=null;});
  await page.waitForTimeout(100);assert.equal(await page.evaluate(()=>window.saves.length),1);
  await page.evaluate(()=>window.hold=true);await button.click();await page.waitForFunction(()=>typeof window.release==='function');
  await page.evaluate(()=>window.switchTenant());await page.getByText('Fixture B',{exact:true}).waitFor();
  await page.evaluate(()=>{window.hold=false;window.release();window.release=null;});await page.waitForTimeout(100);
  assert.equal(await page.evaluate(()=>window.saves.length),1);
  await button.click();await page.waitForFunction(()=>window.saves.length===2);
  assert.ok(await page.evaluate(()=>window.requests.some(r=>r.url==='/food/restaurants/8/customer-wallet-load-requests/10/proof'&&r.params?.content===1)));
  assert.deepEqual(errors,[]);assert.deepEqual(await page.evaluate(()=>window.errors),[]);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
});
