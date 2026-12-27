// Actual reviewer DecisionPanel and API wrapper, loopback-only synthetic fixture.
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),path=require('node:path');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
const entry=`
import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {DecisionPanel} from './src/admin/pages/AccessRequestsQueue';
import {advanceAuthEpoch} from './src/api/authSessionEpoch';
function App(){
 const [id,setId]=useState(9),[account,setAccount]=useState(1);
 window.switchCase=()=>{setId(10);};
 window.switchAccount=()=>{advanceAuthEpoch();setAccount(a=>a+1);};
 const data={request:{id,version:1,status:'submitted',capability:'helper.offer_services',applicant:{id:'synthetic'},reviewerActions:[]},
 attachments:[{id:5,fileName:'fixture.pdf',sizeBytes:12,canDownload:id!==10,canRestrict:false}]};
 return <DecisionPanel key={account+':'+id} data={data} t={k=>k} locale="en"/>;
}
createRoot(document.getElementById('root')).render(<App/>);
`;
const api=`export default {async get(url,options={}){
 window.requests.push({url,params:options.params,responseType:options.responseType});
 if(options.params?.content===1){
   if(window.hold)await new Promise(resolve=>window.release=resolve);
   return {data:new Blob([new Uint8Array(12)],{type:'application/pdf'})};
 }
 if(url.endsWith('/download'))return {data:window.legacy?{downloadUrl:'https://synthetic.invalid/signed'}:{downloadUrl:null,downloadAuthenticated:true,fileName:'fixture.pdf',sizeBytes:12}};
 throw Error('Unexpected fixture route '+url);
}};`;
const mocks={'react-i18next':'export const useTranslation=()=>({t:k=>k,i18n:{language:"en"}});','react-hot-toast':'export default {success(){},error(e){window.errors.push(String(e));}};','./axios':api};
test('reviewer legacy and authenticated attachment download; stale account/case and restricted control', {timeout:120000},async()=>{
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
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 let browser;
 try{
  browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage();
  const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());await page.goto(origin);
  const download=page.getByRole('button',{name:'progressiveAccess.admin.attachments.download',exact:true});
  await download.waitFor();await page.evaluate(()=>window.legacy=true);await download.click();await page.waitForFunction(()=>window.opens.length===1);
  assert.deepEqual(await page.evaluate(()=>window.opens),['https://synthetic.invalid/signed']);
  await page.evaluate(()=>window.legacy=false);await download.click();await page.waitForFunction(()=>window.saves.length===1);
  assert.deepEqual(await page.evaluate(()=>window.saves[0]),{filename:'fixture.pdf',size:12});
  assert.ok(await page.evaluate(()=>window.requests.some(r=>r.url==='/admin/access-requests/9/attachments/5/download'&&r.params?.content===1&&r.responseType==='blob')));
  await page.evaluate(()=>window.hold=true);await download.click();await page.waitForFunction(()=>typeof window.release==='function');
  await page.evaluate(()=>{window.switchAccount();window.hold=false;window.release();window.release=null;});
  await page.waitForTimeout(150);assert.equal(await page.evaluate(()=>window.saves.length),1);
  await page.evaluate(()=>window.hold=true);await download.click();await page.waitForFunction(()=>typeof window.release==='function');
  await page.evaluate(()=>window.switchCase());
  const restricted=page.getByRole('button',{name:'progressiveAccess.admin.attachments.restrictedDownload',exact:true});await restricted.waitFor();assert.equal(await restricted.isDisabled(),true);
  await page.evaluate(()=>{window.hold=false;window.release();window.release=null;});
  await page.waitForTimeout(150);assert.equal(await page.evaluate(()=>window.saves.length),1);
  assert.deepEqual(errors,[]);assert.deepEqual(await page.evaluate(()=>window.errors),[]);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
});
