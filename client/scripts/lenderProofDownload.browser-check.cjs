// Real proof download control, synthetic loopback only.
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),path=require('node:path');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
test('authenticated lender proof saves exact bytes and ignores stale selection, account, or permission',{timeout:60000},async()=>{
 const entry=`import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import Proof from './src/admin/pages/LenderProofDownload';import {advanceAuthEpoch} from './src/api/authSessionEpoch';
 function App(){const [id,setId]=useState('proof-one'),[allowed,setAllowed]=useState(true),[actor,setActor]=useState(1);
 window.select=()=>setId('proof-two');window.revoke=()=>setAllowed(false);window.restore=()=>setAllowed(true);window.changeActor=()=>{advanceAuthEpoch();setActor(x=>x+1);};
 return <div data-scope={id+':'+actor+':'+allowed}><Proof key={id+actor} id={id} allowed={allowed}/></div>;}createRoot(document.getElementById('root')).render(<App/>);`;
 const mocks={'../../api/axios':`export default {async get(url,options){window.requests.push({url,responseType:options.responseType});if(window.hold)await new Promise(r=>window.release=r);return {data:new Blob([new Uint8Array(12)],{type:window.bad?'text/html':'application/pdf'})};}};`,'react-i18next':`export const useTranslation=()=>({t:k=>k});`};
 const bundle=await build({stdin:{contents:entry,resolveDir:root,loader:'jsx'},bundle:true,write:false,plugins:[{name:'mock',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'mock'}:undefined);b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'js'}));}}]});
 const server=http.createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('Content-Type','application/javascript');return res.end(bundle.outputFiles[0].contents);}res.setHeader('Content-Type','text/html');res.end('<div id="root"></div><script>window.requests=[];window.saves=[];const create=URL.createObjectURL.bind(URL);URL.createObjectURL=b=>{window.lastBlob=b;return create(b);};HTMLAnchorElement.prototype.click=function(){window.saves.push({file:this.download,size:window.lastBlob.size});};</script><script src="/app.js"></script>');});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;let browser;
 try{browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage({viewport:{width:390,height:844}});
 await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());await page.goto(origin);const button=page.getByRole('button',{name:'lender.admin.viewProof'});await button.click();await page.waitForFunction(()=>window.saves.length===1);
 assert.deepEqual(await page.evaluate(()=>window.saves[0]),{file:'lender-proof.pdf',size:12});assert.deepEqual(await page.evaluate(()=>window.requests[0]),{url:'/admin/lender/commitments/proof-one/proof',responseType:'blob'});
 for(const change of ['select','changeActor','revoke']){
  await page.evaluate(()=>{window.hold=true;window.release=null;});await button.click();await page.waitForFunction(()=>typeof window.release==='function');
  const before=await page.locator('[data-scope]').getAttribute('data-scope');await page.evaluate(change=>window[change](),change);await page.waitForFunction(before=>document.querySelector('[data-scope]').dataset.scope!==before,before);await page.evaluate(()=>{window.hold=false;window.release();});await page.waitForTimeout(150);assert.equal(await page.evaluate(()=>window.saves.length),1);
  if(change==='revoke'){assert.equal(await button.isDisabled(),true);await page.evaluate(()=>window.restore());}
 }
 await page.evaluate(()=>window.bad=true);await button.click();await page.getByRole('alert').waitFor();assert.equal(await page.evaluate(()=>window.saves.length),1);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
});
