// Synthetic consulting route fixtures. All API calls are intercepted in the
// module boundary; no tenant data, bookings, payments or external services.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {build}=require('esbuild'),postcss=require('postcss'),tailwind=require('@tailwindcss/postcss');
const {chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
const entry=`
import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter,Routes,Route,useNavigate} from 'react-router-dom';
import Availability from './src/pages/ConsultantAvailabilityPage';
import Contractor from './src/pages/ConsultantContractorDashboard';
import PublicProfile from './src/pages/ConsultantPublicProfilePage';
import Feedback from './src/pages/ConsultingFeedbackPage';
function App(){const [user,setUser]=useState(window.fixtureUser);window.changeUser=id=>{window.fixtureUser={id,role:'consultant',first_name:'Fixture',last_name:id,email:id+'@example.test'};setUser(window.fixtureUser);};const navigate=useNavigate();window.go=navigate;return <Routes><Route path="/consultant-availability" element={<Availability/>}/><Route path="/consulting/contractor-dashboard" element={<Contractor/>}/><Route path="/consultants/:userId" element={<PublicProfile/>}/><Route path="/consulting/feedback/:sessionId/:token" element={<Feedback/>}/></Routes>};
createRoot(document.getElementById('root')).render(<BrowserRouter><App/></BrowserRouter>);
`;
const api=`
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const profile=id=>({user_id:id,first_name:'Fixture',last_name:id,headline:'Business launch specialist',bio:'A practical consultant profile.',specialties:['Business launch','Market coverage'],coverage_countries:['CA','US'],coverage_regions:['Ontario'],languages:['English','French'],years_experience:4,home_city:'Toronto',accepts_new_referrals:true,accepts_virtual_consulting:true,pricingSummary:{minimum_package_price_cents:'123456',currency:'JPY'},portfolio:[{id:'p1',title:'Fixture case study',description:'A project completed with permission.',link_url:'https://example.test/work'}]});
const slots=[{id:'s1',day_of_week:1,start_time:'09:00:00',end_time:'17:00:00',is_active:true}];
const blocked=[{id:'b1',blocked_date:'2099-07-15',reason:'Fixture time off'}];
const call=async(method,url,body)=>{
 const actor=window.fixtureUser.id;window.requests.push({method,url,body,actor});
 if(window.slow===url)await pause(250);
 if(window.fail===url)throw Object.assign(new Error('fixture failure'),{response:{status:500}});
 if(method==='GET'&&url.includes('/contractor/public/')){const id=decodeURIComponent(url.split('/').pop());if(id==='missing')throw Object.assign(Error('not found'),{response:{status:404}});return {data:{profile:profile(id)}}}
 if(method==='GET'&&url.endsWith('/dashboard'))return {data:{profile:{...profile(actor),default_oxsteed_cut_bps:2000,minimum_package_price_cents:123456,minimum_package_price_currency:'JPY',active_referral_limit:12,approval_status:'approved'},summary:{active_referrals:1,consultant_pipeline_cents:'123456',oxsteed_generated_cents:'20000'},referrals:location.search.includes('referral=true')?[{id:'r1',first_name:'Fixture',last_name:'Referral',business_name:'Fixture referral',consultant_assignment_status:'assigned',package_selected:'launch',estimated_consultant_share_cents:1234,estimated_oxsteed_share_cents:200,assigned_oxsteed_cut_bps:2000,consultant_follow_up_at:'2027-07-15T16:30:45.123Z'}]:[],activity:[],payouts:[{id:'pay1',status:'paid',currency_code:'USD',amount_cents:'1234',business_name:'Fixture payout'}],sessionPayouts:[{id:'p1',status:'paid',currency_code:'JPY',consultant_share_cents:'1234',session_title:'Fixture yen session'},{id:'p2',status:'paid',currency_code:'KWD',consultant_share_cents:'1234',session_title:'Fixture dinar session'}],readiness:{ready:true,items:[{key:'profile_complete',met:true}]},pricingSummary:{minimum_package_price_cents:123456,currency:'JPY',effective_oxsteed_cut_bps:2000,default_oxsteed_cut_bps:2000}}};
 if(method==='GET'&&url.endsWith('/attachments'))return {data:{attachments:[]}};
 if(method==='GET'&&url.endsWith('/screen'))return {data:{referral:{id:'r1'},fit:null,conflict:null,messages:[]}};
 if(method==='GET'&&url.endsWith('/inquiry-templates'))return {data:{templates:[]}};
 if(method==='GET'&&url.endsWith('/proposals'))return {data:{proposals:[]}};
 if(method==='POST'&&url.endsWith('/proposals'))return {data:{proposal:{id:'fixture-proposal'}}};
 if(method==='GET'&&url.endsWith('/portfolio'))return {data:{portfolio:[{id:'p1',title:'Fixture portfolio entry',visibility:'public',sort_order:0}]}};
 if(method==='GET'&&url.endsWith('/availability'))return {data:slots};
 if(method==='GET'&&url.endsWith('/blocked-dates'))return {data:blocked};
 if(method==='GET'&&url.endsWith('/next-available'))return {data:[{date:'2099-07-15',availableSlots:['09:00:00']}]};
 if(method==='POST'&&url.endsWith('/availability')){slots[0]={...slots[0],start_time:body.startTime,end_time:body.endTime,is_active:body.isActive};return {data:slots[0]};}
 if(method==='POST'&&url.endsWith('/blocked-dates'))return {data:{id:'b2',blocked_date:body.blockedDate}};
 if(method==='DELETE'&&url.includes('/blocked-dates/'))return {data:{}};
 if(method==='POST'&&url.includes('/consulting/feedback/')){await pause(150);if(window.rejectFeedback)throw Object.assign(Error('invalid'),{response:{status:404}});return {data:{success:true}};}
 if(method==='PATCH'&&url.endsWith('/referrals/r1'))return {data:{success:true}};
 if(method==='PUT'&&url.endsWith('/profile'))return {data:{profile:profile(actor)}};
 throw new Error('Unexpected fixture '+method+' '+url);
};
export default {get:(url)=>call('GET',url),post:(url,b)=>call('POST',url,b),put:(url,b)=>call('PUT',url,b),patch:(url,b)=>call('PATCH',url,b),delete:(url)=>call('DELETE',url)};
`;
const auth='export const useAuth=()=>({user:window.fixtureUser,loading:false});';
const translation=`const t=(key,options={})=>{let result=key.split('.').reduce((o,k)=>o?.[k],window.catalog);if(typeof result!=='string')result=options.defaultValue??key;return result.replace(/\\{\\{?(\\w+)\\}\\}?/g,(_,k)=>String(options[k]??''));};export const useTranslation=()=>({t,i18n:{language:document.documentElement.lang,resolvedLanguage:document.documentElement.lang}});export default {language:document.documentElement.lang,t};`;
const mocks={
 'react-i18next':translation,'i18next':translation,
 '../api/axios':api,'../context/AuthContext':auth,'../hooks/useAuth':auth,
 '../api/scheduling':"import api from '../api/axios';export const schedulingApi={getNextAvailableDates:id=>api.get('/scheduling/consultants/'+id+'/next-available')};",
 '../components/PageShell':'export default function PageShell({children}){return children}',
 '../components/PageMeta':'export default function PageMeta(){return null}',
 '../components/Navbar':'export default function Navbar(){return null}',
 '../components/Footer':'export default function Footer(){return null}',
 '../components/PlatformApprovalBanner':'export default function Banner(){return null}',
 '../components/DashboardQuickLinks':'export const DASHBOARD_QUICK_LINKS={consultant:[]};export default function Links(){return null}',
 '../components/ConsultantSessionsSection':'export default function Sessions(){return null}',
 '../components/ConsultantEngagementsSection':'export default function Engagements(){return null}',
 '../components/ConsultantPracticeSection':'export default function Practice(){return null}',
 '../api/consultantDeliverables':'export const deliverablesApi={startEngagement:async()=>{throw Error("not exercised")}}',
 'react-hot-toast':"export default {error:(m)=>window.toasts.push(m),success:(m)=>window.toasts.push(m)}",
};
async function fixture(){
 const bundle=await build({stdin:{contents:entry,loader:'jsx',resolveDir:root},bundle:true,write:false,outfile:'app.js',jsx:'automatic',plugins:[{name:'fixture',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'mock'}:undefined);b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text, css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
 const indexPath=path.join(root,'src/index.css');
 const index=fs.readFileSync(indexPath,'utf8').replace('@import "tailwindcss";','@import "tailwindcss" source(none);\n@source "./pages/ConsultantAvailabilityPage.jsx";\n@source "./pages/ConsultantContractorDashboard.jsx";');
 const themeCss=(await postcss([tailwind({base:root,optimize:false})]).process(index,{from:indexPath})).css;
 const server=http.createServer((req,res)=>{
  const u=new URL(req.url,'http://127.0.0.1');
  if(u.pathname==='/app.js'){res.setHeader('content-type','text/javascript');return res.end(js)}
  if(u.pathname==='/styles.css'){res.setHeader('content-type','text/css');return res.end(themeCss+'\n'+css)}
  const lang=['en','ar','es','fr','ht'].includes(u.searchParams.get('lang'))?u.searchParams.get('lang'):'en';const theme=u.searchParams.get('theme')==='dark'?'dark':'light';
  if(u.pathname==='/catalog.json'){res.setHeader('content-type','application/json');return res.end(fs.readFileSync(path.join(root,'src/locales',lang+'.json')))}
  res.setHeader('content-type','text/html');
  res.end(`<!doctype html><html lang="${lang}" dir="${lang==='ar'?'rtl':'ltr'}" class="${theme==='dark'?'dark':''}" data-theme="${theme}"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/styles.css"></head><body><div id="root"></div><script>window.fixtureUser={id:'actor-a',role:'consultant',first_name:'Fixture',last_name:'Actor A',email:'actor-a@example.test'};window.requests=[];window.toasts=[];window.fail=${JSON.stringify(u.searchParams.get('fail')||'')};window.slow=${JSON.stringify(u.searchParams.get('slow')||'')};fetch('/catalog.json?lang=${lang}').then(r=>r.json()).then(x=>{window.catalog=x;const script=document.createElement('script');script.src='/app.js';document.body.append(script)});</script></body></html>`);
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({channel:'chrome',headless:true});
 const page=await browser.newPage({viewport:{width:390,height:844},timezoneId:'America/Los_Angeles'});
 const errors=[],unexpected=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(7000);
 await page.route('**/*',route=>{if(route.request().url().startsWith(base))return route.continue();unexpected.push(route.request().url());return route.abort()});
 return {base,server,browser,page,errors,unexpected};
}
test('consultant profile, feedback, availability and contractor dashboard fixture routes', {timeout:240000},async()=>{
 const {base,server,browser,page,errors,unexpected}=await fixture(), token='a'.repeat(64);
 const output='/tmp/consultant-workspace-screens';fs.mkdirSync(output,{recursive:true});
 async function open(route,loaded){await page.goto(base+route);await loaded().waitFor({state:'visible'});}
 async function overflow(){const sizes=await page.evaluate(()=>({inner:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));if(sizes.scroll>sizes.inner+2){const bad=await page.evaluate(()=>[...document.querySelectorAll('body *')].map(e=>({tag:e.tagName,cls:String(e.className),text:e.textContent?.slice(0,80),rect:e.getBoundingClientRect().toJSON()})).filter(x=>x.rect.left< -2||x.rect.right>innerWidth+2).slice(0,30));console.error('overflow',page.url(),bad);await page.screenshot({path:'/tmp/co-overflow.png',fullPage:true});}assert.ok(sizes.scroll<=sizes.inner+2,JSON.stringify(sizes));}
 try{
  await open('/consultants/profile-a',()=>page.getByRole('heading',{name:'Fixture profile-a',exact:true}));
  await page.getByText('Fixture case study',{exact:true}).waitFor();await page.getByText('Wed, Jul 15',{exact:true}).waitFor(); // 2099-07-15 is Wednesday
  await page.evaluate(()=>window.go('/consultants/missing'));await page.getByRole('heading',{name:/not found/i}).waitFor();assert.equal(await page.getByText('Fixture profile-a',{exact:true}).count(),0);
  await open('/consultants/profile-a?fail='+encodeURIComponent('/scheduling/consultants/profile-a/next-available'),()=>page.getByRole('heading',{name:'Fixture profile-a',exact:true}));await page.getByRole('alert').waitFor();assert.equal(await page.getByText('Wed, Jul 15',{exact:true}).count(),0);
  await open('/consulting/feedback/s1/'+token,()=>page.getByRole('button',{name:'Rating: 5 of 5'}));const submit=page.getByRole('button',{name:'Submit feedback'});assert.ok(await submit.isDisabled());
  await page.getByRole('button',{name:'Rating: 5 of 5'}).click();await page.getByLabel('Additional comments (optional)').fill('Fixture note');
  await submit.click();await page.getByRole('heading',{name:'Thank you!'}).waitFor();const sent=await page.evaluate(()=>window.requests.filter(r=>r.method==='POST'));assert.equal(sent.length,1);assert.deepEqual(sent[0].body,{rating:5,feedbackText:'Fixture note',name:'',email:''});
  await page.evaluate(()=>window.go('/consulting/feedback/s2/'+'b'.repeat(64)));await page.getByRole('button',{name:'Submit feedback'}).waitFor();assert.ok(await page.getByRole('button',{name:'Submit feedback'}).isDisabled());
  await open('/consultant-availability',()=>page.getByText('Fixture time off',{exact:true}));await page.getByLabel('Start Time',{exact:false}).fill('11:00');await page.getByLabel('End Time',{exact:false}).fill('10:00');await page.getByRole('button',{name:'Save Availability'}).click();assert.equal(await page.evaluate(()=>window.requests.filter(r=>r.method==='POST').length),0);
  await page.getByLabel('End Time',{exact:false}).fill('16:30');await page.getByRole('button',{name:'Save Availability'}).click();await page.waitForFunction(()=>window.requests.some(r=>r.method==='POST'));const saved=await page.evaluate(()=>window.requests.find(r=>r.method==='POST'));assert.deepEqual(saved.body,{dayOfWeek:1,startTime:'11:00',endTime:'16:30',isActive:true});
  await open('/consultant-availability?fail='+encodeURIComponent('/scheduling/consultants/actor-a/blocked-dates'),()=>page.getByRole('alert'));assert.ok(await page.getByRole('button',{name:/add blocked date/i}).isDisabled());
  await open('/consulting/contractor-dashboard',()=>page.getByText('Fixture portfolio entry',{exact:true}));await page.getByText('Fixture payout',{exact:true}).waitFor();assert.match(await page.locator('body').innerText(),/12\.34/);assert.match(await page.locator('body').innerText(),/1\.234/);
  await page.evaluate(()=>{window.slow='/consulting/contractor/dashboard';window.changeUser('actor-b')});await page.waitForFunction(()=>window.requests.some(r=>r.url.endsWith('/dashboard')&&r.actor==='actor-b'));await page.evaluate(()=>window.changeUser('actor-c'));await page.getByText('actor-c@example.test',{exact:true}).waitFor();await page.waitForTimeout(350);assert.equal(await page.getByText('actor-b@example.test',{exact:true}).count(),0);
  await open('/consulting/contractor-dashboard?referral=true',()=>page.getByRole('heading',{name:'Fixture referral'}));
  const follow=page.locator('input[type=datetime-local]');assert.equal(await follow.inputValue(),'2027-07-15T09:30');
  await page.getByRole('button',{name:'Save update'}).click();await page.waitForFunction(()=>window.requests.some(r=>r.method==='PATCH'));const update=await page.evaluate(()=>window.requests.find(r=>r.method==='PATCH'));assert.equal(update.body.consultant_follow_up_at,'2027-07-15T16:30:45.123Z');
  await page.getByRole('button',{name:'Save update'}).waitFor();await follow.fill('2027-07-16T10:00');await page.getByRole('button',{name:'Save update'}).click();await page.waitForFunction(()=>window.requests.filter(r=>r.method==='PATCH').length===2);const updates=await page.evaluate(()=>window.requests.filter(r=>r.method==='PATCH'));assert.equal(updates[1].body.consultant_follow_up_at,'2027-07-16T17:00:00.000Z');
  await page.getByRole('button',{name:/engagement proposal/i}).click();await page.getByRole('button',{name:'Draft a new proposal version'}).click();
  await page.locator('#r1-proposal-currency').selectOption('JPY');await page.locator('#r1-proposal-price').fill('1.5');await page.getByRole('button',{name:'Save draft'}).click();
  assert.equal(await page.evaluate(()=>window.requests.filter(r=>r.method==='POST'&&r.url.endsWith('/proposals')).length),0);
  await page.locator('#r1-proposal-currency').selectOption('KWD');await page.locator('#r1-proposal-price').fill('1.234');await page.getByRole('button',{name:'Save draft'}).click();await page.waitForFunction(()=>window.requests.some(r=>r.method==='POST'&&r.url.endsWith('/proposals')));
  const proposal=await page.evaluate(()=>window.requests.find(r=>r.method==='POST'&&r.url.endsWith('/proposals')));assert.equal(proposal.body.currency,'KWD');assert.equal(proposal.body.price_cents,1234);
  for(const [route,selector] of [['/consultants/profile-a','.cpp-hero'],['/consulting/feedback/s1/'+token,'.co-rating-buttons'],['/consultant-availability','.co-availability article'],['/consulting/contractor-dashboard','#co-payouts']]){
   for(const [width,lang,theme] of [[320,'ar','dark'],[320,'en','light'],[390,'en','light'],[390,'ar','dark'],[1280,'en','dark'],[1280,'ar','dark']]){
    await page.setViewportSize({width,height:850});await open(route+'?lang='+lang+'&theme='+theme,()=>page.locator(selector).first());await overflow();
    if(width<=390){await page.evaluate(()=>document.documentElement.style.fontSize='20px');await overflow();await page.evaluate(()=>document.documentElement.style.fontSize='');}
    const name=route.split('/')[1]+(route.includes('feedback')?'-feedback':route.includes('contractor')?'-contractor':'');
    await page.screenshot({path:path.join(output,name+'-'+width+'-'+lang+'.png'),fullPage:true});
   }
  }
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 }finally{await browser.close();server.closeAllConnections?.();await new Promise(resolve=>server.close(resolve));}
});
