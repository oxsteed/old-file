// Actual signature link/button, synthetic loopback only (no real signatures).
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),path=require('node:path');
const {build}=require('esbuild'),{chromium}=require('playwright-core'),root=path.resolve(__dirname,'..');
test('SOP strict PNG download ignores stale restaurant/ack/account/role and never falls back to legacy URL',{timeout:60000},async()=>{
 const entry=`import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import Signature from './src/pages/food/SopSignatureDownload';import {advanceAuthEpoch} from './src/api/authSessionEpoch';
 function App(){const [id,setId]=useState('1'),[restaurant,setRestaurant]=useState('21'),[manager,setManager]=useState(true),[actor,setActor]=useState(1),[mode,setMode]=useState('legacy');
 window.select=()=>setId('2');window.switchRestaurant=()=>setRestaurant('22');window.revoke=()=>setManager(false);window.changeActor=()=>{advanceAuthEpoch();setActor(x=>x+1);};window.strict=()=>setMode('strict');window.unavailable=()=>setMode('unavailable');
 const ack={id,restaurant_id:restaurant,is_mine:true,signature_url:'https://synthetic.invalid/signed',...(mode==='legacy'?{}:{signature_authenticated:mode==='strict'})};
 return <div data-scope={id+':'+restaurant+':'+manager+':'+actor}><Signature key={actor} restaurantId={restaurant} ack={ack} isManager={manager} t={k=>k}/></div>}createRoot(document.getElementById('root')).render(<App/>);`;
 const mock=`export default {async get(url,options){window.requests.push({url,responseType:options.responseType});if(window.hold)await new Promise(r=>window.release=r);return {data:new Blob([new Uint8Array(12)],{type:window.bad?'text/html':'image/png'})};}};`;
 const bundle=await build({stdin:{contents:entry,resolveDir:root,loader:'jsx'},bundle:true,write:false,plugins:[{name:'fixture',setup(b){b.onResolve({filter:/^\.\.\/\.\.\/api\/axios$/},()=>({path:'api',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:mock,loader:'js'}));}}]});
 const server=http.createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('Content-Type','application/javascript');return res.end(bundle.outputFiles[0].contents);}res.setHeader('Content-Type','text/html');res.end('<div id="root"></div><script>window.requests=[];window.saves=[];const create=URL.createObjectURL.bind(URL);URL.createObjectURL=b=>{window.lastBlob=b;return create(b);};HTMLAnchorElement.prototype.click=function(){window.saves.push({file:this.download,size:window.lastBlob.size});};</script><script src="/app.js"></script>');});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;let browser;
 try{browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage({viewport:{width:390,height:844}});await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());await page.goto(origin);
 const name='restaurants.ops.shared.signedVersion',link=page.getByRole('link',{name}),button=page.getByRole('button',{name});await link.waitFor();assert.equal(await link.getAttribute('href'),'https://synthetic.invalid/signed');
 await page.evaluate(()=>window.strict());await button.click();await page.waitForFunction(()=>window.saves.length===1);assert.equal(await link.count(),0);
 assert.deepEqual(await page.evaluate(()=>window.saves[0]),{file:'sop-signature.png',size:12});assert.deepEqual(await page.evaluate(()=>window.requests[0]),{url:'/restaurants/21/sop-acknowledgements/1/signature',responseType:'blob'});
 for(const change of ['select','switchRestaurant','changeActor','revoke']){
  await page.evaluate(()=>{window.hold=true;window.release=null;});await button.click();await page.waitForFunction(()=>typeof window.release==='function');
  const before=await page.locator('[data-scope]').getAttribute('data-scope');await page.evaluate(change=>window[change](),change);await page.waitForFunction(before=>document.querySelector('[data-scope]').dataset.scope!==before,before);await page.evaluate(()=>{window.hold=false;window.release();});await page.waitForTimeout(150);assert.equal(await page.evaluate(()=>window.saves.length),1);
 }
 await page.evaluate(()=>window.bad=true);await button.click();await page.getByRole('alert').waitFor();assert.equal(await page.evaluate(()=>window.saves.length),1);
 await page.evaluate(()=>window.unavailable());await button.waitFor({state:'detached'});assert.equal(await link.count(),0);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
});
