// Actual worker profile/employer application components + actual careers
// API wrappers. Only loopback fixture, no real login/download/storage/API.
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),path=require('node:path');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
const entry=`
import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router-dom';
import ProfileTab from './src/components/careers/worker/ProfileTab';
import ApplicationDetail from './src/components/careers/employer/ApplicationDetail';
import {advanceAuthEpoch} from './src/api/authSessionEpoch';
const read={data:{profile:{headline:'Fixture Profile',has_resume:true,desired_roles:[],skill_codes:[],languages:[],availability:[]},facts:[],disputes:[],mutes:[]},loading:false,error:null,reload(){},setData(){}};
function App(){
 const [state,setState]=useState({type:'worker',id:9,identity:'A'});
 window.switchAccount=()=>{advanceAuthEpoch();setState(s=>({...s,identity:s.identity==='A'?'B':'A'}));};
 window.switchApp=id=>setState(s=>({...s,type:'employer',id}));
 window.switchMode=type=>setState(s=>({...s,type}));
 return <MemoryRouter>{state.type==='worker'?<ProfileTab key={state.identity} read={read}/>:<ApplicationDetail key={state.identity} applicationId={state.id} opening={{id:7}}/>}</MemoryRouter>;
}
createRoot(document.getElementById('root')).render(<App/>);
`;
const api=`
export default {async get(url,options={}){
 window.requests.push({url,responseType:options.responseType});
 if(window.hold===url)await new Promise(resolve=>window.release=resolve);
 if(url==='/careers/me/profile/resume'||/applications\\/\\d+\\/resume$/.test(url)){
   if(window.legacy)return {data:{url:'https://synthetic.invalid/signed',expires_in:300}};
   return {data:{url:null,download_authenticated:true,size_bytes:12,filename:'Fixture.pdf'}};
 }
 if(url.endsWith('/resume/download'))return {data:new Blob([new Uint8Array(12)],{type:'application/octet-stream'})};
 const match=url.match(/applications\\/(\\d+)$/);
 if(match)return {data:{application:{id:Number(match[1]),opening_id:Number(match[1])===12?8:7,stage:Number(match[1])===11?'received':'offer',identity_hidden:Number(match[1])===11,has_resume:true,
  verified_label:'verified',first_name:'Fixture',last_name:'Applicant',created_at:'2026-12-01',offers:[],interviews:[],shared_facts:[],employer_facts:[],checklist:[]}}};
 throw Error('Unexpected fixture route '+url);
}};
`;
const mocks={
 'react-i18next':`export const useTranslation=()=>({t:k=>k,i18n:{language:'en',exists:()=>false}});`,
 'react-hot-toast':`export default {success(){},error(e){window.errors.push(String(e));}};`,
 './axios':api,
 '../../CountrySelect':'export default ()=>null;',
 './EmployerOnboarding':'export default ()=>null;',
 '../marketplace/EmployerApplicationExtras':'export default ()=>null;',
};
test('actual worker and employer résumé actions: authenticated Blob, legacy URL, no stale account/application download, identity hidden', {timeout:120000},async()=>{
 const bundle=await build({stdin:{contents:entry,resolveDir:root,loader:'jsx'},bundle:true,write:false,jsx:'automatic',loader:{'.css':'empty','.svg':'dataurl'},define:{'import.meta.env':'{}'},
 plugins:[{name:'fixture',setup(build){build.onResolve({filter:/.*/},args=>Object.hasOwn(mocks,args.path)?{path:args.path,namespace:'fixture'}:undefined);build.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:mocks[args.path],loader:'js',resolveDir:root}));}}]});
 const server=http.createServer((req,res)=>{
  if(req.url==='/bundle.js'){res.setHeader('Content-Type','application/javascript');return res.end(bundle.outputFiles[0].contents);}
  res.setHeader('Content-Type','text/html');res.end(`<div id="root"></div><script>
 window.requests=[];window.saves=[];window.opens=[];window.errors=[];
 window.open=(url)=>{window.opens.push(url);};
 const create=URL.createObjectURL.bind(URL);URL.createObjectURL=blob=>{window.lastBlob=blob;return create(blob);};
 const click=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){if(this.href.startsWith('blob:')){window.saves.push({filename:this.download,size:window.lastBlob.size});return;}return click.call(this);};
 </script><script src="/bundle.js"></script>`);
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 let browser;
 try{
  browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage();
  const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());await page.goto(origin);
  const own=page.getByRole('button',{name:'careers.profile.resumeDownload',exact:true});
  await own.waitFor();
  await page.evaluate(()=>window.legacy=true);await own.click();await page.waitForFunction(()=>window.opens.length===1);
  assert.deepEqual(await page.evaluate(()=>window.opens),['https://synthetic.invalid/signed']);
  await page.evaluate(()=>window.legacy=false);await own.click();await page.waitForFunction(()=>window.saves.length===1);
  assert.deepEqual(await page.evaluate(()=>window.saves[0]),{filename:'Fixture.pdf',size:12});
  assert.ok(await page.evaluate(()=>window.requests.some(r=>r.url==='/careers/me/profile/resume/download'&&r.responseType==='blob')));
  await page.evaluate(()=>window.hold='/careers/me/profile/resume/download');await own.click();await page.waitForFunction(()=>typeof window.release==='function');
  await page.evaluate(()=>{window.switchAccount();window.hold=null;window.release();window.release=null;});
  await page.waitForTimeout(150);
  assert.equal(await page.evaluate(()=>window.saves.length),1);
  await page.evaluate(()=>window.switchApp(9));
  const emp=page.getByRole('button',{name:'careers.employer.openResume',exact:true});await emp.waitFor();await emp.click();
  await page.waitForFunction(()=>window.saves.length===2);
  assert.ok(await page.evaluate(()=>window.requests.some(r=>r.url==='/careers/employer/applications/9/resume/download'&&r.responseType==='blob')));
  await page.evaluate(()=>window.hold='/careers/employer/applications/9/resume/download');await emp.click();await page.waitForFunction(()=>typeof window.release==='function');
  await page.evaluate(()=>window.switchApp(11));await page.getByText('careers.employer.identityHidden',{exact:false}).waitFor();
  await page.evaluate(()=>{window.hold=null;window.release();window.release=null;});
  await page.waitForTimeout(150);
  assert.equal(await page.evaluate(()=>window.saves.length),2);assert.equal(await emp.count(),0);
  // A card from a different opening is not usable in this workspace.
  await page.evaluate(()=>window.switchApp(12));
  await page.waitForFunction(()=>window.requests.some(r=>r.url==='/careers/employer/applications/12'));
  await page.waitForTimeout(100);assert.equal(await emp.count(),0);
  assert.equal(await page.evaluate(()=>window.requests.some(r=>r.url.includes('/applications/12/resume'))),false);
  assert.deepEqual(errors,[]);
  assert.deepEqual(await page.evaluate(()=>window.errors),[]);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
});
