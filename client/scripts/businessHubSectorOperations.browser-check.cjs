const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {build}=require('esbuild');
const {chromium}=require('playwright-core');
const postcss=require('postcss'),tailwind=require('@tailwindcss/postcss');

const sectors={
 beauty:{rows:['intakeRequests','packages','trustRecords','upcomingAppointments'],main:'intakeRequests',field:'desired_service',status:['booked','booking'],mutation:'intakes'},
 continuity:{rows:['intakeRequests','plans','trustRecords','upcomingAppointments'],main:'intakeRequests',field:'primary_goal',status:['scheduled','scheduling'],mutation:'intakes'},
 creative:{rows:['intakeRequests','packages','approvalRecords'],main:'intakeRequests',field:'project_type',status:['proposal_sent','proposal'],mutation:'intakes'},
 professional:{rows:['engagementRequests','packages','complianceRecords'],main:'engagementRequests',field:'service_need',status:['proposal_sent','scoping'],mutation:'intakes'},
 trades:{rows:['diagnostics','recommendations','trustRecords'],main:'diagnostics',field:'title',status:['quoted','estimate'],mutation:'requests'},
 property:{rows:['units','packages','compliance','recentRequests','followUps'],main:'recentRequests',field:'title'}
};

test('All six mounted template operation rooms: scoped read, retry, empty, ordinary action and responsive RTL',{timeout:150000},async()=>{
 const root=path.resolve(__dirname,'..'),outdir='/tmp/ox-bh-sector-components-fixture';
 const hub=fs.readFileSync(path.join(root,'src/pages/BusinessHubPage.jsx'),'utf8');
 for(const room of Object.keys(sectors))assert.ok(hub.includes(`'${room}-ops'`));
 assert.ok(hub.includes('<BusinessSectorOperationsWorkspace'));
 assert.match(hub,/\['property-ops','trades-ops','beauty-ops','creative-ops','professional-ops','continuity-ops'.+!canEditBizProfile/);
 const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`
 import React,{useState,Suspense} from 'react';import{createRoot}from'react-dom/client';import i18n from'i18next';import{I18nextProvider}from'react-i18next';import{Toaster}from'react-hot-toast';
 import BusinessSectorOperationsWorkspace from './src/components/businessHub/operations/BusinessSectorOperationsWorkspace';import './src/styles/BusinessHubPage.css';
 const lang=new URLSearchParams(location.search).get('lang')||'en';document.documentElement.lang=lang;document.documentElement.dir=lang==='ar'?'rtl':'ltr';document.documentElement.dataset.theme=lang==='ar'?'dark':'light';document.documentElement.classList.toggle('dark',lang==='ar');
 function Fixture(){const[room,setRoom]=useState('beauty-ops'),[businessId,setBiz]=useState(4);window.fixtureRoom=setRoom;window.fixtureBusiness=setBiz;return <main className="bh-page"><Suspense fallback={<p>Loading...</p>}><BusinessSectorOperationsWorkspace key={room} room={room} businessId={businessId} scopeKey={'fixture:'+businessId} currency="EUR" onJumpTab={tab=>{window.fixtureJump=tab}}/></Suspense><Toaster position="top-right" toastOptions={{duration:4000}}/></main>}
 fetch('/lang/'+lang+'.json').then(r=>r.json()).then(resources=>i18n.init({lng:lang,resources:{[lang]:resources},interpolation:{escapeValue:false}})).then(()=>createRoot(document.getElementById('root')).render(<I18nextProvider i18n={i18n}><Fixture/></I18nextProvider>));
 `},bundle:true,write:false,jsx:'automatic',format:'esm',outdir,entryNames:'main',loader:{'.css':'css','.js':'jsx','.svg':'dataurl','.png':'dataurl','.webp':'dataurl','.woff2':'dataurl'},define:{'import.meta.env':'{}'},
 plugins:[{name:'fixture-api-only',setup(p){
   p.onResolve({filter:/\/axios$/},()=>({path:'mock-axios',namespace:'fixture'}));
   p.onResolve({filter:/^(\.\.\/)+i18n$/},()=>({path:'i18n',namespace:'fixture'}));
   p.onLoad({filter:/.*/,namespace:'fixture'},a=>({loader:'jsx',resolveDir:root,contents:a.path==='i18n'?`import i18n from'i18next';export default i18n;`:`
   async function request(method,path,body,config={}){const u=new URL('/api'+path,location.origin);for(const [k,v]of Object.entries(config.params||{}))u.searchParams.set(k,v);const res=await fetch(u,{method,signal:config.signal,headers:{'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});const data=await res.json();if(!res.ok){const e=new Error('fixture error');e.response={data,status:res.status};throw e;}return {data};}
   export default {get:(p,c)=>request('GET',p,undefined,c),post:(p,b,c)=>request('POST',p,b,c),put:(p,b,c)=>request('PUT',p,b,c),delete:(p,c)=>request('DELETE',p,undefined,c)};
   `}));
 }}]});
 const theme=(await postcss([tailwind({base:root,optimize:false})]).process(fs.readFileSync(path.join(root,'src/index.css'),'utf8').replace('@import "tailwindcss";','@import "tailwindcss" source(none);\n@source "./components/businessHub/**/*.jsx";\n@source "./components/SectionLoadError.jsx";'),{from:path.join(root,'src/index.css')})).css;
 const files=new Map(bundle.outputFiles.map(f=>['/'+path.relative(outdir,f.path),f.contents]));
 const server=http.createServer((req,res)=>{
  const p=new URL(req.url,'http://localhost').pathname;
  if(files.has(p)){res.writeHead(200,{'Content-Type':p.endsWith('.css')?'text/css':'text/javascript'});return res.end(files.get(p));}
  if(p==='/theme.css'){res.writeHead(200,{'Content-Type':'text/css'});return res.end(theme);}
  if(/^\/lang\/(en|ar)\.json$/.test(p)){const lang=path.basename(p,'.json');res.writeHead(200,{'Content-Type':'application/json'});return res.end(JSON.stringify({translation:JSON.parse(fs.readFileSync(path.join(root,'src/locales',lang+'.json'))),common:JSON.parse(fs.readFileSync(path.join(root,'src/i18n/locales',lang,'common.json'))),attention:JSON.parse(fs.readFileSync(path.join(root,'src/i18n/locales',lang,'attention.json')))}));}
  if(p==='/'){res.writeHead(200,{'Content-Type':'text/html'});return res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/main.css"><div id="root"></div><script type="module" src="/main.js"></script>');}
  res.writeHead(404);res.end();
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;let browser;
 try{
  browser=await chromium.launch({channel:'chrome',headless:true});
  for(const [lang,width] of [['en',1150],['ar',320]]){
   const page=await browser.newPage({viewport:{width,height:900}}),errors=[],writes=[],calls=[];
   page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(12000);
   const mode=Object.fromEntries(Object.keys(sectors).map(s=>[s,'error'])),mutationState=new Map();let propertyFail=true,delay=false,deleteFail=false,packageDeleted=false,createdUnit=null;
   await page.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url()),p=url.pathname,m=request.method();
    if(url.origin!==origin)return route.abort();if(!p.startsWith('/api/'))return route.continue();calls.push({p,m});
    const json=(data,status=200)=>route.fulfill({status,json:data});
    if(p==='/api/maintenance-requests/business/4/properties')return propertyFail?json({error:'Fixture unavailable'},503):json({properties:[{id:9,label:'Canonical fixture property'}]});
    const match=p.match(/^\/api\/(\w+)-operations\/business\/(\d+)(?:\/(.*))?$/);if(!match)return json({error:'Unexpected synthetic route'},404);
    const [,sector,biz,suffix]=match,desc=sectors[sector];if(!desc)return json({},404);
    if(m!=='GET'){
      const body=request.postDataJSON();writes.push({p,m,body});
      if(m==='DELETE'){if(deleteFail)return json({error:'Synthetic delete failure'},503);if(sector==='beauty'&&suffix==='packages/8')packageDeleted=true;return json({});}
      if(sector==='property'&&suffix==='units'&&m==='POST')createdUnit={id:23,...body};
      if(m==='PUT'&&desc.mutation&&suffix===desc.mutation+'/1'){
        mutationState.set(sector+':'+biz,{status:body.status,workflow_stage:body.workflow_stage});
      }
      return json({request:{id:1},unit:{id:23},settings:{}});
    }
    if(delay&&biz==='4')await new Promise(r=>setTimeout(r,450));
    if(mode[sector]==='error')return json({error:'Fixture unavailable'},503);
    const data={metrics:{open_requests:2,open_intakes:2,total_units:2},settings:null,...Object.fromEntries(desc.rows.map(k=>[k,[]]))};
    if(mode[sector]==='malformed'){data.settings={trust_artifacts:'invalid'};return json(data);}
    if(mode[sector]==='normal'){
      data[desc.main]=[{id:1,title:`Fixture ${sector} ${biz}`,[desc.field]:`Fixture ${sector} ${biz}`,focus_area:`Fixture ${sector} ${biz}`,intake_focus:`Fixture ${sector} ${biz}`,status:'new',template_slug:sector,workflow_stage:'intake',urgency:'normal',...mutationState.get(sector+':'+biz)}];
      if(sector==='beauty'){data.packages=packageDeleted?[]:[{id:8,package_name:'Fixture package',package_type:'membership',active:true,price_cents:1200}];data.trustRecords=[{id:18,title:'Fixture trust evidence',record_type:'License',status:'active'}];}
      if(sector==='property'&&createdUnit)data.units=[createdUnit];
    }return json(data);
   });
   await page.goto(origin+'/?lang='+lang);await page.waitForFunction(()=>typeof window.fixtureRoom==='function');
   const panel=page.locator('.bh-sector-room'),alert=page.getByRole('alert').filter({hasText:require('../src/locales/'+lang+'.json').common.sectionLoadFailed});
   for(const [sector,desc] of Object.entries(sectors)){
     await page.evaluate(s=>window.fixtureRoom(s+'-ops'),sector);await alert.waitFor();assert.equal(await panel.count(),0,'failed read is not a blank room');
     mode[sector]='malformed';await Promise.all([page.waitForResponse(r=>r.url().includes('/'+sector+'-operations/business/4')&&r.request().method()==='GET'),alert.getByRole('button').click()]);await alert.waitFor();assert.equal(await panel.count(),0);
     mode[sector]='empty';await alert.getByRole('button').click();await panel.waitFor();assert.ok(await panel.locator('.bh-sector-empty').count()>0);
     assert.ok(await panel.locator('.bh-sector-control').count()>0);
     // Empty state still offers visible form controls; no write on room or retry reads.
     const before=writes.length;
     mode[sector]='normal';await page.evaluate(()=>window.fixtureRoom('not-mounted'));await panel.waitFor({state:'detached'});await page.evaluate(s=>window.fixtureRoom(s+'-ops'),sector);await panel.waitFor();
     await panel.getByText(`Fixture ${sector} 4`,{exact:true}).first().waitFor();
     assert.equal(writes.length,before);
     const bounds=await panel.evaluate(el=>({page:document.documentElement.scrollWidth,w:innerWidth,controls:[...el.querySelectorAll('button,input,select,textarea')].map(x=>{const r=x.getBoundingClientRect();return {w:r.width,h:r.height,label:x.textContent||x.getAttribute('type'),class:x.className};})}));
     assert.ok(bounds.page<=bounds.w,`document overflow: ${sector} ${lang} ${bounds.page}/${bounds.w}`);
     assert.ok(bounds.controls.every(c=>c.h>=44&&c.w>=44),`touch target: ${sector} ${lang} ${JSON.stringify(bounds.controls.filter(c=>c.h<44||c.w<44))}`);
     if(process.env.OXSTEED_SECTOR_SCREENSHOTS){fs.mkdirSync(process.env.OXSTEED_SECTOR_SCREENSHOTS,{recursive:true});await page.screenshot({path:path.join(process.env.OXSTEED_SECTOR_SCREENSHOTS,`sector-${sector}-${lang}-${width}.png`),fullPage:true});}
     if(desc.mutation){
       const writeAt=writes.length;
       // The old row title is visible before the async mutation even starts.
       // Capture the actual response, including a wrong endpoint if clicked,
       // then require the persisted new stage after the real scoped reload.
       const [mutationResponse]=await Promise.all([
        page.waitForResponse(r=>new URL(r.url()).origin===origin&&new URL(r.url()).pathname.startsWith('/api/')&&r.request().method()!=='GET'),
        panel.locator('.bh-sector-row .bh-sector-actions button').first().click(),
       ]);
       assert.equal(mutationResponse.ok(),true);
       const newWrites=writes.slice(writeAt);
       assert.equal(newWrites.length,1);
       const [w]=newWrites;
       assert.equal(w.p,'/api/'+sector+'-operations/business/4/'+desc.mutation+'/1');
       assert.equal(w.m,'PUT');
       assert.equal(new URL(mutationResponse.url()).pathname,w.p);
       assert.equal(mutationResponse.request().method(),w.m);
       assert.deepEqual(w.body,{status:desc.status[0],workflow_stage:desc.status[1]});
       assert.deepEqual(mutationResponse.request().postDataJSON(),w.body);
       const changedRow=panel.locator('.bh-sector-row').filter({has:page.getByText(`Fixture ${sector} 4`,{exact:true})});
       await changedRow.locator('.ox-status-pill').filter({hasText:new RegExp('^'+desc.status[1]+'$')}).waitFor();
       assert.equal(writes.length,writeAt+1);
       if(sector==='beauty'){
        deleteFail=true;const packageRow=panel.locator('.bh-sector-row').filter({hasText:'Fixture package'});await packageRow.locator('button').last().click();
        await packageRow.getByRole('alert').getByText(require('../src/locales/'+lang+'.json').common.failedToDelete,{exact:true}).waitFor();
        assert.equal(await packageRow.locator('button').last().isEnabled(),true,'failed deletion remains retryable without a floating error');
        assert.equal(await packageRow.count(),1);assert.equal(writes.at(-1).m,'DELETE');assert.match(writes.at(-1).p,/beauty-operations\/business\/4\/packages\/8$/);
        const trustRow=panel.locator('.bh-sector-row').filter({hasText:'Fixture trust evidence'});await trustRow.locator('button').last().click();
        await trustRow.getByRole('alert').getByText(require('../src/locales/'+lang+'.json').common.failedToDelete,{exact:true}).waitFor();
        assert.match(writes.at(-1).p,/beauty-operations\/business\/4\/trust-records\/18$/);
        assert.equal(await trustRow.count(),1);assert.equal(await trustRow.locator('button').last().isEnabled(),true);
        deleteFail=false;await packageRow.locator('button').last().click();await panel.waitFor();await packageRow.waitFor({state:'detached'});
        assert.equal(packageDeleted,true);assert.match(writes.at(-1).p,/beauty-operations\/business\/4\/packages\/8$/);
        // Success remains a transient notification; move the pointer outside it
        // as a user would before entering the next room. Do not force any click.
        await page.mouse.move(0,899);await page.getByText(require('../src/locales/'+lang+'.json').businessHub.beautyOps.packageDeleted,{exact:true}).waitFor({state:'hidden'});
       }
     }else{
       await panel.locator('.bh-sector-property-read[role=alert]').waitFor();propertyFail=false;
       await panel.locator('.bh-sector-property-read[role=alert] button').click();
       const picker=panel.locator('select').filter({has:page.locator('option[value="9"]')});await picker.waitFor();
       await picker.selectOption('9');
       assert.equal(await picker.inputValue(),'9');const unitForm=picker.locator('xpath=ancestor::form');
       await unitForm.locator('input').first().fill('Fixture unit');await unitForm.locator('button[type=submit]').click();
       const unit=panel.getByText('Fixture unit',{exact:false}).first();await unit.waitFor();
       const w=writes.at(-1);assert.match(w.p,/property-operations\/business\/4\/units$/);assert.equal(w.body.property_id,'9');assert.equal(w.body.property_label,'Canonical fixture property');assert.equal(w.body.unit_label,'Fixture unit');
     }
   }
   // Tenant-scope switch while an old read is delayed. No old tenant rows can appear.
   mode.beauty='normal';delay=true;await Promise.all([page.waitForRequest(r=>r.url().includes('/beauty-operations/business/4')),page.evaluate(()=>window.fixtureRoom('beauty-ops'))]);
   await page.evaluate(()=>window.fixtureBusiness(5));
   await panel.getByText('Fixture beauty 5',{exact:true}).waitFor();await page.waitForTimeout(550);
   assert.equal(await panel.getByText('Fixture beauty 4',{exact:true}).count(),0);
   assert.deepEqual(errors,[]);await page.close();
  }
 }finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
});
