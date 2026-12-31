// Actual /careers/me component, real API wrappers, synthetic per-account server.
// All HTTP blocked outside the loopback asset server; never perform live writes.
const test=require('node:test'), assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {build}=require('esbuild'),postcss=require('postcss'),tailwind=require('@tailwindcss/postcss'),{chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
const entry=`
import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter,Routes,Route,useNavigate} from 'react-router-dom';
import Page from './src/pages/MyCareerApplicationsPage';
import {advanceAuthEpoch} from './src/api/authSessionEpoch';
function Demo(){const [,render]=useState(0);const nav=useNavigate();window.go=nav;window.changeUser=id=>{advanceAuthEpoch();window.fixtureUser={id,role:'customer'};render(v=>v+1);};return <Routes><Route path="/careers/me" element={<Page/>}/><Route path="*" element={<p>Destination</p>}/></Routes>}
createRoot(document.getElementById('root')).render(<BrowserRouter><Demo/></BrowserRouter>);`;
const api=`
const response=data=>({data});
const app=(actor)=>({id:71,opening_id:11,business_id:555,employer_name:'Fixture '+actor+' employer',title:'Fixture '+actor+' job',stage:window.withdrawn?'withdrawn':'interview',created_at:'2026-11-01T08:00:00Z',interviews:[],offers:window.withdrawn?[]:[{id:81,title:'Fixture job offer',status:'pending',pay_cents:10029,pay_period:'hourly',currency_code:'USD',expires_at:'2099-01-01T08:00:00Z'}],timeline:[{to_stage:'received',created_at:'2026-11-01'}]});
const saved={opening_id:12,title:'Fixture saved role',employer_name:'Fixture employer',compensation_min:10,compensation_max:20,currency_code:'USD',compensation_period:'hourly',saved_at:'2026-11-01',opening_status:'open'};
const profile=actor=>({profile:{headline:'Fixture '+actor+' profile',desired_roles:['Developer'],skill_codes:['coding'],desired_employment:['full_time'],availability:[],postal_code:'10001',postal_country:'US',place_name:'New York',open_to_work:true,has_resume:false},facts:[{id:1,fact_type:'id_verified',fact_value:true}],disputes:[],mutes:[]});
export default {
 async get(url,options){
 const actor=window.fixtureUser.id;window.requests.push({method:'GET',url,actor});
 const count=window.empty||window.withdrawn?0:(window.offerCount??1);
 if(window.modes[url]==='fail')throw Error('fixture failure');if(window.modes[url]==='delay')await new Promise(r=>window.pending[url]=r);
 if(url==='/careers/me/applications/offer-count')return response({count});
 if(url==='/careers/me/applications')return response({applications:window.empty?[]:[app(actor)]});
 if(url==='/careers/me/invitations')return response({invitations:window.empty?[]:[{id:61,business_id:555,employer_name:'Fixture invitation',opening_title:'Fixture invited role',opening_id:13,status:window.declined?'declined':'sent',reason_code:'skills_match',expires_at:'2099-01-01'}]});
 if(url==='/careers/me/tracker')return response({saved:window.archived||window.empty?[]:[saved],archived:window.archived?[saved]:[],applied:window.empty?[]:[{id:71,unread_messages:1,open_proposals:0}]});
 if(url==='/careers/me/alerts')return response({alerts:window.empty?[]:[{id:45,name:'Fixture alert',frequency:'daily',criteria:{q:'developer'},paused:false}]});
 if(url==='/careers/me/profile')return response(profile(actor));
 if(url==='/careers/me/jobs-for-you')return response({openings:[],needs_postal_code:false});
 if(url==='/careers/me/work-summary')return response({summary:null});
 if(url==='/careers/me/applications/71/eeo')return response({offered:false});
 if(url==='/careers/me/applications/71/messages'){
  const rows=Array.from({length:51+(window.newMessages||0)},(_,i)=>({id:i+1,body:i===50?'Fixture message':'Fixture history '+(i+1),side:'employer',sender_label:'Fixture employer',created_at:'2026-11-01'}));
  return response({messages: rows.filter(m=>!options?.params?.before||m.id<Number(options.params.before)).slice(-50)});
 }
 if(url==='/careers/me/applications/71/proposals')return response({proposals:[]});
 if(url==='/careers/me/growth')return response({credentials:[],expiring:[],in_demand_near_you:[]});
 if(url==='/careers/me/profile/structured')return response({work:[{id:5,title:'Fixture role',employer_name:'Fixture business',start_month:'2025-01',is_current:true}],education:[],licenses:[]});
 if(url==='/careers/me/follows')return response({follows:[]});
 if(url==='/careers/me/preferences')return response({preferences:{show_online_status:true,sms_available:false}});
 if(url==='/careers/me/screener-defaults')return response({defaults:{}});
 if(url==='/careers/me/referrals')return response({referrals:{enabled:false}});
 if(url==='/careers/me/profile/access-log')return response({entries:[{created_at:'2026-11-01',business_name:'Fixture business',context:'application',fact_types:['id_verified']}]});
 if(url==='/careers/me/background-checks')return response({checks:[]});
 throw Error('unexpected GET '+url);
 },
 async post(url,body){window.requests.push({method:'POST',url,actor:window.fixtureUser.id,body});
 if(url==='/careers/me/applications/71/withdraw'){window.withdrawn=true;return response({application:{id:71,stage:'withdrawn'}})}
 if(url==='/careers/me/invitations/61/decline'){window.declined=true;return response({invitation:{id:61,status:'declined'}})}
 throw Error('unexpected POST '+url);
 },
 async patch(url,body){window.requests.push({method:'PATCH',url,actor:window.fixtureUser.id,body});if(url==='/careers/me/saved-jobs/12'){window.archived=body.status==='archived';return response({saved:true})}if(url==='/careers/me/profile'){const data=profile(window.fixtureUser.id);data.profile.postal_country=body.country_code;return response(data)}throw Error('unexpected PATCH '+url)}
};`;
const translation=`const t=(key,o={})=>{const lookup=k=>k.split('.').reduce((v,k)=>v?.[k],window.catalog); const value=lookup(key)??(o.count!==undefined?lookup(key+'_'+new Intl.PluralRules(document.documentElement.lang).select(o.count))??lookup(key+'_other'):undefined);return typeof value==='string'?value.replace(/\\{\\{(\\w+)\\}\\}/g,(_,k)=>o[k]??''):(o.defaultValue??key);};export const useTranslation=()=>({t,i18n:{language:document.documentElement.lang,resolvedLanguage:document.documentElement.lang,exists:()=>true,dir:()=>document.documentElement.dir}});export default {t};export const initReactI18next={type:'3rdParty',init(){}};`;
const mocks={'react-i18next':translation,'../context/AuthContext':'export const useAuth=()=>({user:window.fixtureUser});','./axios':api,'../../../api/axios':api,
'../components/PageShell':'export default function PageShell({children}){return <main>{children}</main>;}','../components/PageMeta':'export default function PageMeta(){return null;}','../../../hooks/useSocket':`const socket={on:(evt,fn)=>{window.socketFns[evt]=fn},off:(evt,fn)=>{if(window.socketFns[evt]===fn)delete window.socketFns[evt]}};export const useSocket=()=>({socket});`,
'../hooks/useLiveRefresh':'export default function useLiveRefresh(cb){window.liveRefresh=cb;}'};
async function fixture(){
 const bundle=await build({stdin:{contents:entry,loader:'jsx',resolveDir:root},bundle:true,write:false,outfile:'app.js',jsx:'automatic',define:{'import.meta.env':'{}'},plugins:[{name:'fixture',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'fix'}:undefined);b.onLoad({filter:/.*/,namespace:'fix'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
 const indexPath=path.join(root,'src/index.css'),index=fs.readFileSync(indexPath,'utf8').replace('@import "tailwindcss";','@import "tailwindcss" source(none);\n@source "./pages/MyCareerApplicationsPage.jsx";\n@source "./components/careers";\n@source "./components/AccessibleModal.jsx";');
 const theme=(await postcss([tailwind({base:root,optimize:false})]).process(index,{from:indexPath})).css;
 const server=http.createServer((req,res)=>{
  const u=new URL(req.url,'http://localhost');
  if(u.pathname==='/app.js'){res.setHeader('Content-Type','text/javascript');return res.end(js);}
  if(u.pathname==='/style.css'){res.setHeader('Content-Type','text/css');return res.end(theme+'*{box-sizing:border-box}body{margin:0;font-family:var(--font-body)}'+css);}
  if(u.pathname==='/catalog.js'){const lang=u.searchParams.get('lang')||'en';const all=JSON.parse(fs.readFileSync(path.join(root,'src/locales',lang+'.json'),'utf8'));res.setHeader('Content-Type','text/javascript');return res.end('window.catalog='+JSON.stringify({careers:all.careers,common:all.common})+';');}
  const lang=u.searchParams.get('lang')||'en',dark=u.searchParams.has('dark'),dir=lang==='ar'?'rtl':'ltr';
  res.setHeader('Content-Type','text/html;charset=utf-8');res.end('<!doctype html><html lang="'+lang+'" dir="'+dir+'" class="'+(dark?'dark':'')+'" data-theme="'+(dark?'dark':'light')+'"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script>window.catalog={};window.socketFns={};window.fixtureUser={id:"A",role:"customer"};window.requests=[];window.pending={};window.modes={};window.empty='+u.searchParams.has('empty')+';'+(u.searchParams.has('fail')?'window.modes['+JSON.stringify(u.searchParams.get('fail'))+']="fail";':'')+'</script>'+(u.searchParams.has('visual')?'<script src="/catalog.js?lang='+lang+'"></script>':'')+'<script src="/app.js"></script></body></html>');
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({channel:'chrome',headless:true}),page=await browser.newPage({viewport:{width:390,height:844}}),errors=[],unexpected=[];
 page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(12000);await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():(unexpected.push(r.request().url()),r.abort()));
 return {page,browser,server,origin,errors,unexpected};
}
test('My Careers actual entry route: single current reads, tab controls, exact scoped mutations and accessible responsive loaded states',{timeout:180000},async()=>{
 const f=await fixture(),{page,origin}=f,goto=q=>page.goto(origin+'/careers/me'+q),toggle=id=>page.getByRole('tab',{name:new RegExp('careers.my.tabs.'+id)}).click(),writes=()=>page.evaluate(()=>window.requests.filter(r=>r.method!=='GET'));
 try{
  await goto('');await page.getByText('Fixture A job',{exact:true}).waitFor();
  const initial=await page.evaluate(()=>window.requests);for(const url of ['applications','applications/offer-count','tracker','invitations','alerts','profile','jobs-for-you'])assert.equal(initial.filter(r=>r.url==='/careers/me/'+url).length,1);
  // The authoritative total is independent of the application page. A slow
  // previous response must not overwrite a newer live refresh.
  const badge=page.locator('#mc-panel-applications .ox-careers-badge');
  await page.evaluate(()=>{window.offerCount=7;window.liveRefresh()});
  await page.waitForFunction(()=>document.querySelector('#mc-panel-applications .ox-careers-badge')?.textContent==='7');
  await page.evaluate(()=>{window.offerCount=8;window.modes['/careers/me/applications/offer-count']='delay';window.liveRefresh()});
  await page.waitForFunction(()=>typeof window.pending['/careers/me/applications/offer-count']==='function');
  await page.evaluate(()=>{window.offerCount=9;delete window.modes['/careers/me/applications/offer-count'];window.liveRefresh()});
  await page.waitForFunction(()=>document.querySelector('#mc-panel-applications .ox-careers-badge')?.textContent==='9');
  await page.evaluate(async()=>{window.pending['/careers/me/applications/offer-count']();await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame)});
  assert.equal(await badge.textContent(),'9');
  await page.getByRole('tab').first().focus();await page.keyboard.press('ArrowRight');await page.waitForURL('**/*tab=saved');await page.locator('#mc-panel-saved[aria-selected=true]').waitFor();await page.locator('#mc-panel-saved').focus();await page.keyboard.press('ArrowLeft');await page.waitForURL('**/*tab=applications');
  await page.getByRole('button',{name:'careers.mk.messages.open (1)'}).click();await page.getByText('Fixture message',{exact:true}).waitFor();
  await page.getByRole('button',{name:'careers.mk.messages.loadEarlier'}).click();
  await page.getByText('Fixture history 1',{exact:true}).waitFor();
  for(let n=1;n<=2;n++){
    await page.evaluate(n=>{window.newMessages=n;window.socketFns['careers:message']({applicationId:71});},n);
    await page.getByText('Fixture history '+(51+n),{exact:true}).waitFor();
    assert.equal(await page.getByText('Fixture history 1',{exact:true}).count(),1);
  }
  assert.equal(await page.locator('[data-career-message-id]').count(),53);
  await page.getByRole('button',{name:'careers.withdraw',exact:true}).click();await page.getByRole('dialog').waitFor();assert.equal((await writes()).length,0);
  await page.keyboard.press('Escape');await page.getByRole('dialog').waitFor({state:'hidden'});assert.equal((await writes()).length,0);assert.equal(await page.evaluate(()=>document.activeElement.textContent),'careers.withdraw');
  await page.getByRole('button',{name:'careers.withdraw',exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:'careers.withdraw',exact:true}).click();await page.getByText('careers.stage.withdrawn',{exact:true}).first().waitFor();assert.equal((await writes())[0].url,'/careers/me/applications/71/withdraw');assert.equal(await page.locator('#mc-panel-applications .ox-careers-badge').count(),0);
  await toggle('saved');await page.getByText('Fixture saved role').waitFor();await page.getByRole('button',{name:'careers.mk.tracker.archive',exact:true}).click();await page.locator('details summary').waitFor();assert.equal(await page.locator('#mc-panel-saved .ox-careers-badge').count(),0);assert.deepEqual((await writes())[1].body,{status:'archived'});
  await toggle('invitations');await page.getByText('Fixture invited role').waitFor();await page.getByRole('button',{name:'careers.invitations.decline',exact:true}).click();await page.getByText('careers.invitations.status.declined').waitFor();assert.equal(await page.locator('#mc-panel-invitations .ox-careers-badge').count(),0);
  await page.getByRole('button',{name:'careers.my.uploadResume',exact:true}).click();await page.getByRole('button',{name:'careers.profile.resumeUpload',exact:true}).waitFor();assert.equal(await page.evaluate(()=>document.activeElement.textContent),'careers.profile.resumeUpload');
  await toggle('privacy');await page.getByText('Fixture business',{exact:true}).waitFor();assert.equal(await page.getByText('careers.privacy.noDisputes',{exact:true}).count(),1);
  await toggle('applications');await page.getByText('Fixture A job',{exact:true}).waitFor();await page.evaluate(()=>{window.modes['/careers/me/applications']='delay';window.changeUser('B')});await page.waitForFunction(()=>typeof window.pending['/careers/me/applications']==='function');assert.equal(await page.getByText('Fixture A job',{exact:true}).count(),0);
  await page.evaluate(()=>{const release=window.pending['/careers/me/applications'];delete window.modes['/careers/me/applications'];window.changeUser('C');release()});await page.getByText('Fixture C job',{exact:true}).waitFor();assert.equal(await page.getByText('Fixture B job',{exact:true}).count(),0);
  await goto('?fail=/careers/me/profile');await page.getByRole('alert').first().waitFor();assert.equal(await page.locator('.ox-careers-ring-progress').count(),0);await toggle('privacy');assert.equal(await page.getByText('careers.privacy.noDisputes',{exact:true}).count(),0);
  await goto('?empty');await page.getByText('careers.my.empty.noApplicationsTitle').waitFor();assert.equal(await page.getByText('careers.my.stats.applicationsValueNone').count(),1);
  // The selected region label is localized, but the value and profile
  // request retain the canonical ISO-2 code even in an RTL locale.
  await goto('?visual&lang=en&tab=profile');await page.locator('#p-country').waitFor();
  assert.equal(await page.locator('#p-country').inputValue(),'US');
  assert.equal(await page.locator('#p-country option:checked').textContent(),'United States');
  await goto('?visual&lang=ar&tab=profile');await page.locator('#p-country').waitFor();
  assert.equal(await page.locator('#p-country').inputValue(),'US');
  assert.equal(await page.locator('#p-country option:checked').textContent(),'الولايات المتحدة');
  await page.locator('#p-country').selectOption('CA');
  assert.equal(await page.locator('#p-country option:checked').textContent(),'كندا');
  await page.locator('form button[type=submit]').click();
  await page.waitForFunction(()=>window.requests.some(r=>r.method==='PATCH'&&r.url==='/careers/me/profile'));
  const profileWrite=(await writes()).find(r=>r.url==='/careers/me/profile');
  assert.equal(profileWrite.body.country_code,'CA');assert.equal(profileWrite.body.profile_locale,'ar');
  const tabs=['applications','saved','invitations','jobs','profile','resume','alerts','privacy'];
  for(const [width,lang,dark] of [[1180,'en',false],[390,'en',true],[320,'ar',true]]){
   await page.setViewportSize({width,height:900});
   for(const tab of tabs){
    await goto('?visual&lang='+lang+(dark?'&dark':'')+'&tab='+tab);await page.getByRole('tabpanel').waitFor();
    const expected={applications:'Fixture A job',saved:'Fixture saved role',invitations:'Fixture invited role',profile:'Fixture A profile',resume:'Fixture role',alerts:'Fixture alert',privacy:'Fixture business'};
    if(tab==='profile')await page.locator('#p-headline').waitFor();else if(expected[tab])await page.getByText(expected[tab],{exact:tab!=='resume'}).first().waitFor();else await page.waitForFunction(()=>!document.querySelector('.ox-careers-notice.error'));
    await page.evaluate(()=>document.documentElement.style.fontSize='20px');await page.waitForTimeout(100);
    const w=await page.evaluate(()=>({doc:document.documentElement.scrollWidth,viewport:innerWidth}));
    await page.waitForFunction(()=>{const list=document.querySelector('[role=tablist]').getBoundingClientRect(),tab=document.querySelector('[role=tab][aria-selected=true]').getBoundingClientRect();return tab.left>=list.left-1 && tab.right<=list.right+1;}).catch(async err=>{console.error(width,lang,tab,await page.evaluate(()=>{const list=document.querySelector('[role=tablist]'),tab=document.querySelector('[role=tab][aria-selected=true]');return {list:list.getBoundingClientRect().toJSON(),tab:tab.getBoundingClientRect().toJSON(),scroll:list.scrollLeft,sw:list.scrollWidth};}));throw err;});
    assert.ok(await page.locator('[role=tab][aria-selected=true]').evaluate(el=>el.getBoundingClientRect().height>=44));assert.ok(w.doc<=w.viewport,tab+' overflow '+JSON.stringify(w)+' '+lang);
    if(tab==='applications' && lang==='en') { assert.ok(await page.getByText('1 verified record',{exact:true}).isVisible()); assert.ok(await page.getByText('Pay: $100.29 per hour',{exact:true}).isVisible()); }
    if(['applications','profile','resume','privacy'].includes(tab))await page.screenshot({path:'/tmp/my-careers-'+tab+'-'+width+'-'+lang+'.png',fullPage:true});
   }
  }
  assert.deepEqual(f.errors,[]);assert.deepEqual(f.unexpected,[]);
 }finally{await f.browser.close();await new Promise(r=>f.server.close(r));}
});
