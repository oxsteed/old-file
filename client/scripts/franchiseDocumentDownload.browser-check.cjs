// Actual applicant/HQ document controls + shared download helper. Only synthetic loopback data.
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),path=require('node:path'),fs=require('node:fs');
const {build}=require('esbuild'),{chromium}=require('playwright-core');const root=path.resolve(__dirname,'..');
const A='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';
const entry=`
import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {MemoryRouter} from 'react-router-dom';
import {AuthContext} from './src/context/AuthContext';import {advanceAuthEpoch} from './src/api/authSessionEpoch';
import Applicant from './src/pages/FranchiseApplicationDetail';import HQ from './src/admin/pages/super/FranchiseHQPage';
function App(){const [id,setId]=useState('${A}'),[account,setAccount]=useState(1),[hq,setHQ]=useState(false);
 window.switchCase=()=>setId('${B}');window.switchActor=()=>{advanceAuthEpoch();setAccount(x=>x+1)};window.switchHQ=()=>setHQ(true);
 return <AuthContext.Provider value={{user:{id:'fixture-'+account,role:hq?'super_admin':'customer'},loading:false}}><MemoryRouter>{hq?<HQ/>:<Applicant applicationId={id}/>}</MemoryRouter></AuthContext.Provider>;
}createRoot(document.getElementById('root')).render(<App/>);
`;
const api=`
const ids=['${A}','${B}'];
const apps=ids.map((id,i)=>({id,first_name:'Fixture',last_name:'Owner',desired_brand_name:'Territory '+(i?'Beta':'Alpha'),desired_country:'US',desired_region:'OH',desired_city:'Columbus',status:'screening',is_operator:false,agreement_status:'draft',training_status:'not_started',launch_readiness_status:'not_ready',capital_currency:'USD',checklist_total:0,checklist_completed:0}));
const detail=id=>({application:apps.find(a=>a.id===id),checklist:[],activity:[],notes:[],interviews:[],documents:[{id:'doc-'+id,file_name:'fixture.pdf',category:'identity',created_at:'2026-12-01',status:'pending',download_unavailable:false,download_authenticated:!window.legacy}],document_categories:[],territory_areas:[],locations:[]});
export default {interceptors:{response:{use(){},eject(){}},request:{use(){},eject(){}}},defaults:{headers:{common:{}}},async get(url,options={}){
 window.requests.push({url,params:options.params,responseType:options.responseType});
 if(url.endsWith('/download-url')){
   if(options.params?.content===1){if(window.hold)await new Promise(r=>window.release=r);return {data:new Blob([new Uint8Array(12)],{type:'application/pdf'})};}
   return {data:window.legacy?{download_url:'https://synthetic.invalid/signed'}:{download_url:null,download_authenticated:true,file_name:'fixture.pdf',size_bytes:12}};
 }
 if(url.startsWith('/franchise/applications?'))return {data:{data:apps,pagination:{page:1,limit:50,total:2,pages:1}}};
 const m=url.match(/franchise\\/(?:my-)?applications\\/([a-f0-9-]+)$/);if(m)return {data:detail(m[1])};
 return {data:[]};
 } };`;
const mocks={
 './axios':api,
 '../api/axios':api,
 '../../../api/axios':api,
 'react-i18next':'export const useTranslation=()=>({t:k=>k,i18n:{language:"en",exists:()=>false}});',
 'react-hot-toast':'export default {success(){},error(){}};',
};
// Real page controls and API guard; exclude unrelated heavy child journeys.
const children=new Set(fs.readdirSync(path.join(root,'src/pages')).filter(n=>/^Franchise.*\.jsx$/.test(n)&&!['FranchiseApplicationDetail.jsx','FranchiseExperience.jsx'].includes(n)).map(n=>n.slice(0,-4)));
test('actual applicant and HQ document buttons: strict Blob, legacy URL, new-account and changed-application cancellation',{timeout:120000},async()=>{
 const bundle=await build({stdin:{contents:entry,resolveDir:root,loader:'jsx'},bundle:true,write:false,jsx:'automatic',loader:{'.css':'empty','.svg':'dataurl','.png':'dataurl','.webp':'dataurl'},define:{'import.meta.env':'{}'},plugins:[{name:'fixture',setup(b){
  b.onResolve({filter:/.*/},a=>{
   if(Object.hasOwn(mocks,a.path))return {path:a.path,namespace:'fixture'};
   if(/^(\.\.\/)+i18n$/.test(a.path))return{path:'i18n',namespace:'fixture'};
   if(children.has(path.basename(a.path))&&/Franchise/.test(a.importer))return{path:'child',namespace:'fixture'};
  });
  b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:a.path==='i18n'?'export default {t:k=>k,language:"en"};export const LANGUAGES=[];export const detectInitialLanguage=()=>"en";export const ensureLanguageLoaded=async()=>{};':a.path==='child'?'export default ()=>null;':mocks[a.path],loader:'js',resolveDir:root}));
 }}]});
 const server=http.createServer((req,res)=>{
  if(req.url==='/bundle.js'){res.setHeader('Content-Type','application/javascript');return res.end(bundle.outputFiles[0].contents);}
  res.setHeader('Content-Type','text/html');res.end(`<div id="root"></div><script>
 window.requests=[];window.saves=[];window.opens=[];window.legacy=true;
 window.open=()=>({location:{set href(value){window.opens.push(value)}},close(){}});
 const create=URL.createObjectURL.bind(URL);URL.createObjectURL=blob=>{window.lastBlob=blob;return create(blob)};
 const click=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){if(this.href.startsWith('blob:')){window.saves.push({filename:this.download,size:window.lastBlob.size});return}return click.call(this);};
 </script><script src="/bundle.js"></script>`);
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;let browser;
 try{
  browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage();
  const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error(e.stack);});await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());await page.goto(origin);
  page.setDefaultTimeout(12000);
  const applicant=page.getByRole('button',{name:'dashboards.franchise.docDownload',exact:true});await applicant.waitFor();await applicant.click();await page.waitForFunction(()=>window.opens.length===1);
  assert.deepEqual(await page.evaluate(()=>window.opens),['https://synthetic.invalid/signed']);
  await page.evaluate(()=>window.legacy=false);await applicant.click();await page.waitForFunction(()=>window.saves.length===1);
  assert.deepEqual(await page.evaluate(()=>window.saves[0]),{filename:'fixture.pdf',size:12});
  await page.evaluate(()=>window.hold=true);await applicant.click();await page.waitForFunction(()=>typeof window.release==='function');
  await page.evaluate(()=>{window.switchActor();window.hold=false;window.release();window.release=null;});await page.waitForTimeout(100);
  assert.equal(await page.evaluate(()=>window.saves.length),1);
  await page.evaluate(()=>window.switchHQ());
  const hq=page.getByRole('button',{name:'adminFranchiseDownloadDocument',exact:true});await hq.waitFor();await hq.click();await page.waitForFunction(()=>window.saves.length===2);
  assert.ok(await page.evaluate(()=>window.requests.some(r=>r.url.includes('/franchise/applications/')&&r.params?.content===1&&r.responseType==='blob')));
  await page.evaluate(()=>window.hold=true);await hq.click();await page.waitForFunction(()=>typeof window.release==='function');
  await page.locator('.frhq-queue-list button').filter({hasText:'Territory Beta'}).first().click();
  await page.waitForFunction(id=>window.requests.some(r=>r.url==='/franchise/applications/'+id),B);
  await page.evaluate(()=>{window.hold=false;window.release();window.release=null;});await page.waitForTimeout(100);
  assert.equal(await page.evaluate(()=>window.saves.length),2);
  await hq.click();await page.waitForFunction(()=>window.saves.length===3);
  assert.ok(await page.evaluate(id=>window.requests.some(r=>r.url.includes('/franchise/applications/'+id+'/documents/')&&r.params?.content===1),B));
  assert.deepEqual(errors,[]);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
});
