const test = require('node:test'), assert = require('node:assert/strict'), path = require('node:path'), fs = require('node:fs'), http = require('node:http');
const { build } = require('esbuild'), { chromium } = require('playwright-core');
test('real Owner console and My Work share scoped loading, failure/retry, dialog and mobile surface behavior', {timeout:60000}, async()=>{
  const root=path.resolve(__dirname,'..');
  const en=require('../src/locales/en.json'), ar=require('../src/locales/ar.json');
  const translations=catalog=>({bizG56:catalog.bizG56,common:catalog.common,businessHub:catalog.businessHub,booking:catalog.booking});
  const mocks={
    '../../../api/axios':`
      window.fixture={calls:[],writes:[],launch:'error',inbox:'error',job:'error',board:'valid',success:false,heat:'ready',day:'ready',preview:'ready',delay:null,resolveDelayed:null};
      const fail=status=>Promise.reject(Object.assign(new Error('fixture'),{response:{status}}));
      const api={get(path){const f=window.fixture;f.calls.push(path);
        const ok=data=>Promise.resolve({data});
        if(f.success){
          const start='2026-12-01T12:00:00Z', member={id:7,name:'Fixture teammate',role:'employee'};
          const appt={id:9,service_name:'Fixture visit',customer_name:'Fixture client',start_time:start,status:'confirmed',staff_name:'Fixture assignee'};
          if(path.endsWith('/owner/open-assignments'))return ok({appointments:[{...appt,reason:'unassigned',eligible:[member]}]});
          if(path.includes('/owner/schedule-heatmap')){
            if(f.heat==='error')return fail(503);
            return ok({timezone:'America/New_York',timezone_set:true,peak:3,cells:[{dow:1,hour:7,booked:path.includes('range=past')?1:3,staffed:2},{dow:1,hour:15,booked:1,staffed:2}]});
          }
          if(path.endsWith('/owner/handoff-timeline'))return ok({events:[]});
          if(path.endsWith('/owner/repeat-customers'))return ok({currency_code:'USD',customers:[{customer_key:'Fixture-c',customer_name:'Fixture repeated client',visits:4,last_visit:start,avg_days_between:12,lifetime_cents:12500,services:['Fixture long service name']}]});
          if(path.endsWith('/owner/service-issues'))return ok({issues:[]});
          if(path.includes('/owner/reports/quote-acceptance'))return ok({currency_code:'USD',acceptance_rate:.5,totals:{sent:2,accepted:1,declined:1,expired:0,waiting:0,internal_declined:0},average_accepted_cents:25000,by_person:[{user_id:7,name:path.includes('period=30d')?'Fixture 30-day quote reviewer':'Fixture 90-day quote reviewer',sent:2,accepted:1,acceptance_rate:.5,accepted_cents:25000}],decline_reasons:[]});
          if(path.includes('/owner/reports/utilization'))return ok({booked_hours:12,scheduled_hours:24,utilization:.5,people:[{user_id:7,name:'Fixture reviewer',scheduled_hours:24,booked_hours:12,visits:2,utilization:.5}]});
          if(path.endsWith('/owner/reports/quality'))return ok({months:[{month:'2026-12',completed:2,avg_rating:4,ratings:2,issue_rate:0,no_show_rate:0,cancel_rate:0}],services:[]});
          if(path.includes('/owner/reports/costs'))return ok({currency_code:'USD',live:{mixed_currency:false,revenue_cents:10000,expense_cents:1000,labor_cents:2000,labor_hours:2,margin_cents:7000,margin_rate:.7,entries_without_rate:0,expenses_by_category:{}},snapshots:[]});
          if(path.endsWith('/owner/reports/recurring'))return ok({currency_code:'USD',mrr_cents:2000,arr_cents:24000,active:1,paused:0,paused_mrr_cents:0,churned_90d:0,churned_mrr_90d_cents:0,churned_unknown_date:0,top_clients:[],upcoming:[]});
          if(path.endsWith('/owner/dispatch'))return ok({confirm_within_hours:24,pending:[appt,{...appt,id:10,service_name:'Fixture second visit'}]});
          if(path.includes('/owner/appointments/')&&path.endsWith('/matches')){
            if(f.preview==='error')return fail(503);
            return ok({appointment:{staff_id:99},candidates:[{user_id:7,name:path.includes('/10/')?'Fixture second candidate':'Fixture first candidate',qualified:true,available:true,conflict:false}]});
          }
          if(path.includes('/owner/work-report'))return ok({appointments:{total:2,byStatus:{confirmed:2}},progressUpdates:{count:0,items:[]},openExceptions:0,stalled:[]});
          if(path.endsWith('/work/board'))return ok({lanes:{to_confirm:[],in_progress:[],today:[appt],upcoming:[],finish_up:[]},requests:[],tasks:[]});
          if(path.includes('/work/day')){
            if(f.day==='error')return fail(503);
            return ok({date:path.includes('date=')?path.split('date=')[1]:'2026-12-01',totals:{load:'normal',booked_minutes:60,shift_minutes:480,open_tasks:0},appointments:[{...appt,service_name:path.includes('date=')?'Fixture selected day visit':'Fixture original day visit'}]});
          }
          if(path.endsWith('/work/end-of-shift'))return ok({unresolved:{in_progress:[],missing_completion:[],required_checklist_open:[],open_tasks:[],open_exceptions:[]},handover_sent:true,review:{notes:'Fixture review'}});
          if(path.endsWith('/work/teammates'))return ok({teammates:[member]});
          if(path.endsWith('/work/coverage'))return ok({my_shifts:[],mine:[],available:[{id:21,shift_date:'2026-12-01',start_time:'09:00',end_time:'13:00',requester_name:'Fixture coverage member'}],awaiting_approval:[]});
          if(path.endsWith('/work/handovers'))return ok({received:[{id:1,from_name:'Fixture handover member',summary:'Fixture read-only handover',open_items:[],acknowledged_at:start}]});
          if(path.endsWith('/work/feedback'))return ok({feedback:[{appointment_id:9,rating:4,service_name:'Fixture feedback visit',start_time:start,feedback_text:'Fixture feedback text'}]});
          if(path.endsWith('/work/booking-feedback'))return ok({feedback:[]});
          if(path.endsWith('/handoff'))return ok({appointment:{...appt,customer_notes:'Fixture handoff detail'},open_exceptions:[],acknowledged_at:start,crew:[],notes:[]});
          if(path.endsWith('/notes'))return ok({notes:[{id:1,content:'Fixture job note',author:'Fixture teammate'}]});
          if(path.endsWith('/checklist'))return ok({items:[{id:1,label:'Fixture check before visit',required:true,done_at:start}]});
          if(path.endsWith('/progress'))return ok({updates:[{id:1,percent:25,note:'Fixture progress update',author_name:'Fixture teammate',created_at:start}]});
          if(path.endsWith('/documents'))return ok({documents:[{id:1,title:'Fixture document title',body:'Fixture document detail'}]});
          if(path.endsWith('/completion'))return ok({can_save_completion:false,required:true,record:{summary:'Fixture completion preview',customer_signoff_name:'Fixture signature field'}});
          if(path.endsWith('/materials'))return ok({materials:[{id:1,name:'Fixture material',quantity:1,unit:'box',source:'job'}]});
          if(path.endsWith('/assignment-history'))return ok({events:[]});
          if(path.endsWith('/work/exceptions'))return ok({kinds:{},raised:[]});
        }
        if(path.endsWith('/owner/launch-readiness')){
          if(f.launch==='error')return fail(503);
          return Promise.resolve({data:{status:'live',progress:{done:1,total:1},verification:[],services:[]}});
        }
        if(path.endsWith('/work/me'))return Promise.resolve({data:{role:'employee',services:[],locations:[],managers:[],permissions:[]}});
        if(path.endsWith('/work/inbox')){
          if(f.inbox==='error')return fail(503);
          if(f.delay===path)return new Promise(resolve=>{f.resolveDelayed=resolve;});
          return Promise.resolve({data:{unread:1,items:[{id:'a',kind:'task',preview:path.includes('/402/')?'Current tenant note':'Prior tenant note',appointment_id:9,created_at:'2026-12-01T12:00:00Z'}]}});
        }
        if(path.endsWith('/work/board'))return Promise.resolve({data:f.board==='malformed'?{}:{lanes:{to_confirm:[],in_progress:[],today:[],upcoming:[],finish_up:[]},requests:[],tasks:[]}});
        if(path.endsWith('/handoff'))return fail(503);
        return fail(403);
      }};
      for(const method of ['post','put','patch','delete'])api[method]=async(path,body)=>{window.fixture.writes.push({method,path,body});throw Error('unexpected write')};
      export default api;`,
    '../../../api/authSessionEpoch':`export const currentAuthEpoch=()=>1;export const isCurrentAuthEpoch=()=>true;`,
    '../../../hooks/useAccessProjection':`export const ACCESS_CHANGED_EVENT='oxsteed:access-changed';`,
    '../../../hooks/useAuth':`export const useAuth=()=>({user:{id:'fixture'}});`,
    '../../../api/bookings':`export const getBookingChecklist=async()=>({items:[]});`,
  };
  const contents=`import React,{useState} from'react';import{createRoot}from'react-dom/client';import{createInstance}from'i18next';import{I18nextProvider}from'react-i18next';import{MemoryRouter}from'react-router-dom';import Owner from './src/components/businessHub/g56/BusinessOwnerConsole';import MyWork from './src/components/businessHub/g56/TeamMemberWork';
  const i18n=createInstance();await i18n.init({lng:'en',resources:{en:{translation:${JSON.stringify(translations(en))}},ar:{translation:${JSON.stringify(translations(ar))}}}});
  function App(){const [mode,setMode]=useState('owner'),[id,setId]=useState(401);window.renderFixture=(m,b)=>{setMode(m);setId(b)};return <main>{mode==='owner'?<Owner businessId={id} role="owner"/>:<MyWork businessId={id} role="employee"/>}</main>}
  window.arabic=async()=>{await i18n.changeLanguage('ar');document.documentElement.dir='rtl';document.documentElement.setAttribute('data-theme','dark')};
  createRoot(document.getElementById('root')).render(<I18nextProvider i18n={i18n}><MemoryRouter><App/></MemoryRouter></I18nextProvider>);`;
  const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents},bundle:true,write:false,format:'esm',jsx:'automatic',loader:{'.css':'empty'},define:{'import.meta.env':'{}'},plugins:[{name:'fixture',setup(p){p.onResolve({filter:/.*/},args=>mocks[args.path]?{path:args.path,namespace:'fixture'}:null);p.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:mocks[args.path],loader:'js'}));}}]});
  const css=['src/styles/BusinessHubPage.css','src/styles/BusinessOperatorAcceptance.css','src/components/businessHub/g56/g56.css'].map(p=>fs.readFileSync(path.join(root,p),'utf8')).join('\n');
  const server=http.createServer((req,res)=>{if(req.url==='/bundle.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle.outputFiles[0].text)}else{res.setHeader('Content-Type','text/html');res.end('<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>*{box-sizing:border-box} body{margin:0; font-family: sans-serif}main{padding:8px;max-width:100%}'+css+'</style></head><body><div id="root"></div><script type="module" src="/bundle.js"></script></body></html>')}}).listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  let browser;
  try{
    browser=await chromium.launch({headless:true,channel:'chrome'});
    const page=await browser.newPage({viewport:{width:1280,height:800}});
    page.setDefaultTimeout(6500);
    const errors=[];page.on('pageerror',err=>{errors.push(err.message);console.error('fixture page error',err.message)});
    await page.route('**/*',route=>route.request().url().startsWith('http://127.0.0.1:')?route.continue():route.abort());
    await page.goto('http://127.0.0.1:'+server.address().port);
    const ownerNav=language=>page.getByRole('navigation',{name:language.bizG56.tabs.ownerConsole});
    const workNav=language=>page.getByRole('navigation',{name:language.bizG56.tabs.myWork});
    async function choose(nav,label){const button=nav.getByRole('button',{name:label,exact:true});await button.waitFor();if(await button.getAttribute('aria-pressed')!=='true')await button.click();assert.equal(await button.getAttribute('aria-pressed'),'true');}
    // Default task-first Operations does not eagerly read launch/reports.
    await ownerNav(en).getByRole('button',{name:en.bizG56.oversight.title,exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.fixture.calls.some(p=>p.endsWith('/owner/launch-readiness'))),false);
    await choose(ownerNav(en),en.bizG56.launch.title);
    const launch=page.locator('.g56-state-panel').filter({has:page.getByRole('heading',{name:en.bizG56.launch.title,exact:true})});
    await launch.getByRole('alert').waitFor();
    await page.evaluate(()=>window.fixture.launch='ready');
    await launch.getByRole('button',{name:en.common.retry}).click();
    await page.getByText(en.bizG56.launch.noServices,{exact:true}).waitFor();
    await page.evaluate(()=>window.renderFixture('work',401));
    await choose(workNav(en),en.bizG56.work.inbox);
    const inbox=page.locator('.g56-state-panel').filter({has:page.getByRole('heading',{name:en.bizG56.work.inbox,exact:true})});
    await inbox.getByRole('alert').waitFor();
    await page.evaluate(()=>window.fixture.inbox='ready');
    await inbox.getByRole('button',{name:en.common.retry}).click();
    await page.getByText('Prior tenant note',{exact:false}).waitFor();
    const open=page.getByRole('button',{name:en.bizG56.work.open,exact:true}).first();
    await open.click();
    const dialog=page.getByRole('dialog',{name:en.bizG56.job.title});
    await dialog.getByRole('alert').waitFor();
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'detached'});
    assert.equal(await open.evaluate(el=>el===document.activeElement),true);
    await page.evaluate(()=>{window.fixture.delay='/businesses/402/work/inbox';window.fixture.board='malformed';window.renderFixture('work',402)});
    await choose(workNav(en),en.bizG56.work.inbox);
    await page.waitForFunction(()=>typeof window.fixture.resolveDelayed==='function');
    assert.equal(await page.getByText('Prior tenant note',{exact:false}).count(),0);
    await page.evaluate(()=>window.fixture.resolveDelayed({data:{unread:0,items:[]}}));
    await page.getByText(en.bizG56.work.inboxEmpty,{exact:true}).waitFor();
    await choose(workNav(en),en.bizG56.work.board);
    const boardError=page.locator('.g56-state-panel').filter({has:page.getByRole('heading',{name:en.bizG56.work.board,exact:true})});
    await boardError.getByRole('alert').waitFor();
    await page.evaluate(()=>window.fixture.board='valid');
    await boardError.getByRole('button',{name:en.common.retry,exact:true}).click();
    await page.getByText(en.bizG56.work.requestsEmpty,{exact:true}).waitFor();
    await page.setViewportSize({width:320,height:800});
    await page.evaluate(()=>window.arabic());
    await page.getByRole('heading',{name:ar.bizG56.tabs.myWork,exact:true,level:2}).waitFor();
    await page.evaluate(()=>{window.fixture.delay=null;window.dispatchEvent(new Event('oxsteed:access-changed'))});
    await choose(workNav(ar),ar.bizG56.work.inbox);
    await page.getByText('Current tenant note',{exact:false}).waitFor();
    await page.getByRole('button',{name:ar.bizG56.work.open,exact:true}).first().click();
    const mobileDialog=page.getByRole('dialog',{name:ar.bizG56.job.title});
    await mobileDialog.getByRole('alert').waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.dir),'rtl');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth),true);
    const small=await page.locator('.g56-workspace button:visible').evaluateAll(els=>els.map(el=>({w:el.getBoundingClientRect().width,h:el.getBoundingClientRect().height})).filter(x=>x.w<43.9||x.h<43.9));
    assert.deepEqual(small,[]);
    await page.keyboard.press('Escape');await mobileDialog.waitFor({state:'detached'});
    // Successful, ordinary read and selection journeys; no POST/PUT/PATCH.
    await page.setViewportSize({width:1280,height:800});
    await page.evaluate(()=>{document.documentElement.dir='ltr';window.fixture.success=true;window.fixture.launch='ready';window.renderFixture('owner',403)});
    const oversight=page.locator('.g56-panel').filter({has:page.getByRole('heading',{name:ar.bizG56.oversight.title,exact:true,level:3})});
    await oversight.getByText('Fixture repeated client',{exact:false}).waitFor();
    const heat=oversight.getByLabel(ar.bizG56.oversight.range,{exact:true});await heat.selectOption('past');
    await oversight.getByRole('cell',{name:ar.bizG56.oversight.cellTitle.replace('{{hour}}','7').replace('{{booked}}','1').replace('{{staffed}}','2'),exact:true}).waitFor();
    await page.evaluate(()=>window.fixture.heat='error');await heat.selectOption('upcoming');
    const heatRegion=oversight.locator('.g56-state-panel').filter({has:page.getByRole('alert')}).first();await heatRegion.getByRole('alert').waitFor();
    await page.evaluate(()=>window.fixture.heat='ready');await heatRegion.getByRole('button',{name:ar.common.retry}).click();
    await oversight.getByRole('cell',{name:ar.bizG56.oversight.cellTitle.replace('{{hour}}','7').replace('{{booked}}','3').replace('{{staffed}}','2'),exact:true}).waitFor();
    await choose(ownerNav(ar),ar.bizG56.reports.title);
    const reports=page.locator('.g56-panel').filter({has:page.getByRole('heading',{name:ar.bizG56.reports.title,exact:true,level:3})});
    await reports.getByText('Fixture 90-day quote reviewer',{exact:true}).waitFor();
    await reports.getByLabel(ar.bizG56.reports.period,{exact:true}).first().selectOption('30d');
    await reports.getByText('Fixture 30-day quote reviewer',{exact:true}).waitFor();
    assert.equal(await reports.getByText('Fixture 90-day quote reviewer',{exact:true}).count(),0);
    await page.setViewportSize({width:320,height:800});await page.evaluate(()=>document.documentElement.dir='rtl');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth),true);
    assert.ok(await reports.locator('.g56-data-table').count()>0);
    assert.equal(await reports.locator('.g56-data-table').first().getAttribute('tabindex'),'0');
    await choose(ownerNav(ar),ar.bizG56.oversight.title);
    const dispatch=page.locator('.g56-panel').filter({has:page.getByRole('heading',{name:ar.bizG56.team.dispatch,exact:true,level:3})});
    const details=dispatch.getByRole('button',{name:ar.bizG56.team.details,exact:true});
    await details.first().click();await dispatch.getByText('Fixture first candidate',{exact:false}).waitFor();
    await dispatch.getByLabel(ar.bizG56.team.docTitle,{exact:true}).fill('Preview draft only');
    await details.nth(1).click();await dispatch.getByText('Fixture second candidate',{exact:false}).waitFor();
    assert.equal(await dispatch.getByLabel(ar.bizG56.team.docTitle,{exact:true}).inputValue(),'');
    assert.equal(await dispatch.getByText('Fixture first candidate',{exact:false}).count(),0);
    assert.equal(await details.nth(1).getAttribute('aria-expanded'),'true');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth),true);
    await page.evaluate(()=>window.renderFixture('work',403));
    await choose(workNav(ar),ar.bizG56.work.board);
    await page.getByText('Fixture original day visit',{exact:false}).waitFor();
    const day=page.locator('.g56-panel').filter({has:page.getByRole('heading',{name:ar.bizG56.work.day,exact:true,level:3})});
    await day.getByLabel(ar.bizG56.work.date,{exact:true}).fill('2026-12-02');
    await day.getByText('Fixture selected day visit',{exact:false}).waitFor();
    assert.equal(await day.getByText('Fixture original day visit',{exact:false}).count(),0);
    await page.evaluate(()=>window.fixture.day='error');
    await day.getByLabel(ar.bizG56.work.date,{exact:true}).fill('2026-12-03');
    await day.getByRole('alert').waitFor();assert.equal(await day.getByLabel(ar.bizG56.work.date,{exact:true}).inputValue(),'2026-12-03');
    await page.evaluate(()=>window.fixture.day='ready');
    await day.getByRole('button',{name:ar.common.retry,exact:true}).click();
    await day.getByText('Fixture selected day visit',{exact:false}).waitFor();
    await choose(workNav(ar),ar.bizG56.sched.coverage);
    await page.getByText('Fixture coverage member',{exact:false}).waitFor();
    await page.getByText('Fixture read-only handover',{exact:false}).waitFor();
    await page.getByText('Fixture feedback text',{exact:false}).waitFor();
    await choose(workNav(ar),ar.bizG56.work.board);
    const board=page.locator('.g56-panel').filter({has:page.getByRole('heading',{name:ar.bizG56.work.board,exact:true,level:3})});
    await board.getByRole('button',{name:ar.bizG56.work.open,exact:true}).first().click();
    const successfulDetail=page.getByRole('dialog',{name:ar.bizG56.job.title});
    await successfulDetail.getByText('Fixture handoff detail',{exact:false}).waitFor();
    await successfulDetail.getByText('Fixture job note',{exact:false}).waitFor();
    await successfulDetail.getByText('Fixture check before visit',{exact:false}).waitFor();
    await successfulDetail.getByText('Fixture progress update',{exact:false}).waitFor();
    await successfulDetail.getByText('Fixture document detail',{exact:false}).waitFor();
    assert.equal(await successfulDetail.getByLabel(ar.bizG56.job.summary,{exact:true}).inputValue(),'Fixture completion preview');
    assert.equal(await successfulDetail.getByRole('button',{name:ar.bizG56.job.saveRecord,exact:true}).isEnabled(),false);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth),true);
    await page.keyboard.press('Escape');await successfulDetail.waitFor({state:'detached'});

    assert.deepEqual(await page.evaluate(()=>window.fixture.writes),[]);
    assert.deepEqual(errors,[]);
  }finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
});
