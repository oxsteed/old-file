const test=require('node:test');const assert=require('node:assert/strict');const http=require('node:http');const fs=require('node:fs');const path=require('node:path');const{build}=require('esbuild');const{chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
const catalogs=Object.fromEntries(['en','fr','ar'].map(lang=>[lang,{translation:JSON.parse(fs.readFileSync(path.join(root,`src/locales/${lang}.json`)))}]));
test('job details: viewer actions, asynchronous guards, dialogs, keyboard gallery, and responsive themes', {timeout:180_000},async()=>{
  const mocks={
    '../context/AuthContext':`import React from 'react';export const AuthContext=React.createContext({});export const useAuth=()=>React.useContext(AuthContext);`,
    '../api/tokenValidator':`export const withTokenValidation=async callback=>callback();`,
    '../api/axios':`export default {get:async(path,options={})=>{
      const config=window.fixtureConfig;window.calls.push({method:'get',path,userId:config.user?.id});
      if(/^\\/jobs\\/[^/]+$/.test(path)){await window.holdResponse('Job',config,path.split('/').at(-1));if(config.jobError)throw new Error('Synthetic job failure');return {data:{...window.baseJob,...config.job,id:path.split('/').at(-1)}};}
      if(path.startsWith('/shared-carts/material-orders/')){if(config.materialError)throw new Error('Synthetic materials read failure');return {data:{materials:config.materials||[]}};}
      if(path.startsWith('/bids/job/')){await window.holdResponse('Bid',config,path.split('/').at(-1));if(config.bidError)throw new Error('Synthetic bid failure');return {data:config.bids||[]};}
      if(path.endsWith('/eligibility'))return {data:{eligible:config.reviewEligible===true}};
      if(path.startsWith('/helper-quotes/negotiations/jobs/'))return {data:{quotes:[],counters:[],customer:String(config.user?.id)==='1',currency_code:'USD',job_revision:1,open:true}};
      if(path.startsWith('/helpers/me/work-records/'))return {data:{work:{version:0,handover:'',aftercare:''},updates:[],writable:false}};
      if(/^\\/helpers\\/me\\/jobs\\/[^/]+\\/support$/.test(path))return {data:{tickets:[]}};
      if(/^\\/jobs\\/[^/]+\\/reschedule-proposals$/.test(path))return {data:{proposals:[]}};
      if(/^\\/jobs\\/[^/]+\\/change-requests$/.test(path))return {data:{changeRequests:[]}};
      if(path.startsWith('/helpers/me/suitability/'))return {data:{can_bid_now:true,schedule:'unknown',requirements:[],required_skills:[],advisory:true}};
      if(path.startsWith('/helpers/me/portfolio-requests/'))return {data:{requests:[],customer:String(config.user?.id)==='1',can_request:false}};
      if(path==='/support/agent/me')return {data:{data:[]}};
      if(path==='/helper-settings/policies'){if(config.policyError)throw new Error('Synthetic policy failure');return {data:{data:{custom_enabled:true}}};}
      return {data:{data:null}};
    },post:async(path,body)=>{window.calls.push({method:'post',path,body});const c=window.fixtureConfig;
      await window.holdResponse('Post',c);if(c.postError)throw new Error('Synthetic write failure');
      if(path==='/bids')c.bids=[{...body,id:'new-bid',helper_id:c.user.id,helper_name:'Synthetic Bidder',status:'pending'}];
      if(path==='/jobs/assign')c.job={...c.job,status:'accepted'};
      if(path.endsWith('/start'))c.job={...c.job,status:'in_progress'};
      if(path.endsWith('/complete'))c.job={...c.job,status:'completed'};
      if(path.endsWith('/cancel'))c.job={...c.job,status:'cancelled'};
      return {data:{data:{id:'synthetic-record'}}};
    }};`,
    '../utils/analytics':`export const analytics={bidPlaced:()=>{}};`,
    '../api/uploads':`export const uploadAppAsset=async()=>({url:'synthetic'});export const uploadProfilePhoto=async()=>({url:'synthetic'});`,
    '../components/PageMeta':`export default()=>null;`,
    '../components/PreferredHelperBanner':`export default()=>null;`,
    '../components/CancellationStats':`export default()=>null;`,
    '../components/UserReputationCard':`export default()=>null;`,
    '../components/ReportModal':`export default()=>null;`,
    '../components/JobMaterialsPanel':`export default()=>null;`,
    '../hooks/useSocket':`export const useSocket=()=>({socket:null});`,
    '../api/businesses':`export const redeemVortexToken=async()=>({});export const listManagedBusinesses=async()=>[];export const requestJobRefund=async()=>({});export const listJobRefundRequests=async()=>[];`,
    '../api/vortex':`export const previewVortexCode=async()=>({});export const redeemVortexCode=async()=>({});`,
    './PrefetchLink':`export {Link as default} from 'react-router-dom';`,
    './BusinessSwitcher':`export default()=>null;`,
    './LanguageSelector':`export default()=>null;`, './ThemeToggle':`export default()=>null;`, './OxSteedNetworkSwitcher':`export default()=>null;`,
  };
  const bundle=await build({stdin:{contents:`import React from 'react';import{createRoot}from'react-dom/client';import{BrowserRouter,Routes,Route,useNavigate}from'react-router-dom';import{QueryClient,QueryClientProvider}from'@tanstack/react-query';import{createInstance}from'i18next';import{I18nextProvider}from'react-i18next';import{AuthContext}from'../context/AuthContext';import{CookieConsentProvider}from'./src/context/CookieConsentContext.tsx';import JobDetailPage from './src/pages/JobDetailPage.jsx';
    const i18n=createInstance();await i18n.init({lng:'en',fallbackLng:'en',resources:${JSON.stringify(catalogs)},interpolation:{escapeValue:false}});
    window.baseJob={title:'Kitchen sink repair',description:'Repair the kitchen sink and inspect the drain. '+ 'Detailed scope with safe wrapping. '.repeat(8),category_name:'Plumbing – general',status:'published',client_id:'1',client_name:'Synthetic Customer',assigned_helper_id:'2',helper_name:'Synthetic Helper',location_city:'Springfield',location_state:'Ohio',urgency:'flexible',job_type:'one_time',created_at:'2026-10-12T12:00:00Z',expires_at:new Date(Date.now()+30*864e5).toISOString().slice(0,10),scheduled_date:'2026-10-15',scheduled_time:'10:00',currency_code:'USD',settlement_currency:'USD',budget_type:'fixed',budget_min:1100,budget_max:1100,requirements:[{type:'license',detail:{licenseType:'Ohio plumbing license'}},{type:'insurance',detail:{minCoverage:'1m'}}],required_skills:[{id:1,name:'Plumbing'},{id:2,name:'Sink repairs'}],media_urls:['/image.svg','/sample.mp3','/image2.svg','/sample.mp4'],bid_count:0};
    window.responseGates=[];
    window.holdResponse=(kind,config,jobId=config.jobId)=>{
      if(!config['hold'+kind]||jobId!==config.jobId)return Promise.resolve();
      const existing=window.responseGates.find(gate=>gate.kind===kind&&gate.config===config);if(existing)return existing.promise;
      let release;const promise=new Promise(resolve=>{release=resolve;});window.responseGates.push({kind,jobId,config,promise,release});return promise;
    };
    window.releaseResponse=(kind,jobId)=>{const index=window.responseGates.findIndex(gate=>gate.kind===kind&&gate.jobId===jobId);if(index<0)throw new Error('Missing response gate: '+kind+' '+jobId);const gate=window.responseGates.splice(index,1)[0];gate.config['hold'+kind]=false;gate.release();};
    window.calls=[];window.revision=0;window.fixtureConfig={user:null,jobId:'initial'};
    function Harness(){const[config,setConfig]=React.useState(window.fixtureConfig);const navigate=useNavigate();window.configure=async options=>{const next={...options,jobId:options.jobId||'qa-'+(++window.revision)};window.fixtureConfig=next;await i18n.changeLanguage(next.language||'en');localStorage.setItem('oxs:language',next.language||'en');document.documentElement.dir=next.language==='ar'?'rtl':'ltr';document.documentElement.dataset.theme=next.theme||'dark';document.documentElement.classList.toggle('dark',next.theme!=='light');setConfig(next);navigate('/jobs/'+next.jobId);await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);return next.jobId;};
      return <AuthContext.Provider value={{user:config.user,canApplyToJobs:config.canApply!==false,needsOnboarding:!!config.needsOnboarding,isHelper:config.user?.role==='helper',logout:()=>{}}}><Routes><Route path='/jobs/:id' element={<JobDetailPage/>}/><Route path='*' element={<p>Destination fixture</p>}/></Routes></AuthContext.Provider>;
    }createRoot(document.getElementById('root')).render(<QueryClientProvider client={new QueryClient()}><BrowserRouter><I18nextProvider i18n={i18n}><CookieConsentProvider><Harness/></CookieConsentProvider></I18nextProvider></BrowserRouter></QueryClientProvider>);`,resolveDir:root,loader:'jsx'},bundle:true,write:false,format:'esm',jsx:'automatic',loader:{'.css':'empty'},define:{'import.meta.env':'{}'},plugins:[{name:'job-fixture',setup(plugin){plugin.onResolve({filter:/.*/},args=>(args.path.endsWith('/api/axios')||(args.path==='./axios'&&args.importer.endsWith('/api/marketplaceApi.js')))?{path:'../api/axios',namespace:'fixture'}:mocks[args.path]?{path:args.path,namespace:'fixture'}:undefined);plugin.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:mocks[args.path],loader:'jsx',resolveDir:root}));}}]});
  const css='*{box-sizing:border-box}body{margin:0}button{font:inherit}'+fs.readFileSync(path.join(root,'src/index.css'),'utf8').replace(/^@(?:import|config).*$/gm,'')+['components/Navbar.css','components/HelperWorkPanel.css','styles/JobDetailPage.css','components/quick/QuickCompose.css','components/Footer.css','components/JobCancellationConfirmation.css','components/HelperCancellationConfirmation.css'].map(file=>fs.readFileSync(path.join(root,'src',file),'utf8')).join('\n')+`.fixed{position:fixed;inset:0;z-index:100;background:var(--color-surface);overflow:auto;padding:24px}.fixed button{min-height:44px;margin:8px;padding:8px}.ox-navbar .ox-nav-desktop{display:none}.jdp-next-step{scroll-margin-top:100px}`;
  const server=http.createServer((req,res)=>{
    if(req.url==='/app.js'){res.setHeader('Content-Type','application/javascript');res.end(bundle.outputFiles[0].contents);}
    else if(req.url==='/style.css'){res.setHeader('Content-Type','text/css');res.end(css);}
    else if(req.url.endsWith('.svg')){res.setHeader('Content-Type','image/svg+xml');res.end(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="300" height="200" fill="#1d4ed8"/><text x="30" y="100" fill="white">Synthetic job photo</text></svg>`);}
    else if(req.url.endsWith('.mp3')||req.url.endsWith('.mp4')){res.writeHead(204);res.end();}
    else res.end('<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let browser;
  try{
    browser=await chromium.launch({headless:true,channel:'chrome'});const page=await browser.newPage();page.setDefaultTimeout(12000);const errors=[];page.on('pageerror',error=>{errors.push(error.message);console.error('Browser error:',error.message);});
    console.log('Fixture bundle ready');await page.goto(`http://127.0.0.1:${server.address().port}/jobs/initial`, {timeout:30000});await page.waitForFunction(()=>window.configure);
    const owner={id:1,role:'customer',default_mode:'customer'},helper={id:2,role:'helper',default_mode:'helper'};
    const bid={id:'bid-one',helper_id:'2',helper_name:'Synthetic Helper',amount:900,amount_cents:90000,currency_code:'USD',eta_hours:3,status:'pending',message:'Synthetic proposal',created_at:'2026-10-12',updated_at:'2026-10-12T12:00:00.000Z'};
    async function configure(config){
      if(process.env.JOB_DETAIL_DEBUG)console.log('Configure',config);
      const jobId=await page.evaluate(config=>window.configure(config),config);
      // An existing summary can belong to the previous route while React is
      // committing navigation. Wait for this job's loaded page, not just any
      // summary; leave bid loading independent for the race/eligibility tests.
      await page.waitForFunction(id=>document.querySelector('.jdp-id')?.textContent===`JOB-${id.slice(0,8).toUpperCase()}`&&!!document.querySelector('.jdp-summary'),jobId);
    }
    async function waitForResponse(kind,jobId){
      await page.waitForFunction(([kind,jobId])=>window.responseGates.some(gate=>gate.kind===kind&&gate.jobId===jobId),[kind,jobId]);
    }
    async function releaseResponse(kind,jobId){
      await waitForResponse(kind,jobId);
      await page.evaluate(async([kind,jobId])=>{window.releaseResponse(kind,jobId);await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);},[kind,jobId]);
    }
    for(const language of ['en','fr','ar'])for(const theme of ['light','dark'])for(const viewer of ['owner','helper','guest']){
      await configure({user:viewer==='owner'?owner:viewer==='helper'?helper:null,language,theme,bids:viewer==='owner'?[bid]:[],job:{bid_count:viewer==='owner'?1:0,title:'Kitchen sink: '+ 'a long service title '.repeat(4)}});
      if(viewer!=='guest')await page.waitForFunction(()=>!document.querySelector('section[aria-busy="true"]'));
      for(const width of [320,390,768,1360,1600]){
        await page.setViewportSize({width,height:900});await page.evaluate(()=>scrollTo(0,0));
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,`overflow ${viewer} ${language} ${theme} ${width}`);
        await page.waitForFunction(()=>['.jdp-summary','.jdp-next-step','.jdp-main','.jdp-supporting'].every(selector=>document.querySelector(selector)));
        const geometry=await page.evaluate(()=>{const rect=selector=>{const r=document.querySelector(selector).getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,bottom:r.bottom};};return{summary:rect('.jdp-summary'),action:rect('.jdp-next-step'),main:rect('.jdp-main'),details:rect('.jdp-supporting'),short:[...document.querySelectorAll('.jdp-page button,.jdp-page a')].filter(node=>node.getBoundingClientRect().height<44).map(node=>node.textContent)}});
        assert.deepEqual(geometry.short,[],`touch targets ${viewer} ${width}`);
        if(width<=768){assert.ok(geometry.action.y>=geometry.summary.bottom);assert.ok(geometry.main.y>=geometry.action.bottom);assert.ok(geometry.details.y>=geometry.main.bottom);}
        else{assert.ok(geometry.summary.width>geometry.main.width);assert.ok(geometry.action.width<geometry.main.width);assert.equal(Math.round(geometry.action.y),Math.round(geometry.main.y));}
        assert.equal(await page.locator('.jdp-summary .jdp-meta-strip dt').count(),3);assert.equal(await page.locator('.jdp-supporting dt').count(),3);
        if(process.env.JOB_DETAIL_SCREENSHOT_DIR&&viewer==='owner'&&[390,1600].includes(width)){fs.mkdirSync(process.env.JOB_DETAIL_SCREENSHOT_DIR,{recursive:true});await page.screenshot({path:path.join(process.env.JOB_DETAIL_SCREENSHOT_DIR,`${viewer}-${language}-${theme}-${width}.png`),fullPage:true});}
      }
    }
    // Keep the real approved-materials panel mounted: exercise its successful
    // list, payer-only order link and failed-read retry with physical touch
    // targets. No request should escape the synthetic HTTP fixture.
    await page.setViewportSize({width:320,height:900});
    const material={id:'approved-material-1',payerRole:'customer',orderId:'42',status:'processing',ordered:3,fulfilled:1,delayed:true};
    await configure({user:owner,materials:[material],materialError:true});
    const materials=page.getByRole('region',{name:'Approved materials'});
    const materialRetry=materials.getByRole('button',{name:'Retry',exact:true});
    await materialRetry.waitFor();
    assert.ok((await materialRetry.boundingBox()).height>=44,'materials retry touch target');
    await page.evaluate(()=>window.fixtureConfig.materialError=false);
    await materialRetry.click();
    const materialOrder=materials.getByRole('link',{name:'View order',exact:false});
    await materialOrder.waitFor();
    assert.equal(await materialOrder.getAttribute('href'),'/marketplace/orders/42');
    assert.ok((await materialOrder.boundingBox()).height>=44,'materials order touch target');
    assert.match(await materials.textContent(),/Units still to fulfill: 2/);
    assert.match(await materials.textContent(),/Supplier delay reported/);
    await configure({user:helper,materials:[{...material,orderId:null}]});
    await materials.waitFor();assert.equal(await materials.locator('a').count(),0,'nonpayer receives no order link');
    await configure({user:null,materials:[material]});
    assert.equal(await materials.count(),0,'guest cannot see approved materials');
    await page.setViewportSize({width:1360,height:900});
    await configure({user:owner,bids:[bid],job:{bid_count:12}});assert.match(await page.locator('.jdp-supporting').textContent(),/October 15, 2026/);await page.getByRole('button',{name:'Review bids',exact:true}).click();
    assert.equal(await page.locator('h2:focus').textContent(),'Bids');assert.match(await page.locator('.jdp-main').textContent(),/Showing 1 of 12 bids/);
    assert.equal(await page.locator('.jdp-main section[aria-labelledby$="-bids"]').getAttribute('aria-labelledby'),await page.locator('h2:focus').getAttribute('id'));
    await page.locator('.jdp-btn-accept').click();await page.getByRole('heading',{name:'Choose Payment Method',exact:true}).waitFor();
    await page.locator('.fixed button').last().click();await page.waitForFunction(()=>window.calls.some(c=>c.path==='/jobs/assign'));
    assert.deepEqual(await page.evaluate(()=>window.calls.find(c=>c.path==='/jobs/assign').body),{bid_id:'bid-one',payment_method:'off_platform',expected_bid_amount_cents:90000,expected_bid_currency:'USD',expected_bid_updated_at:'2026-10-12T12:00:00.000Z'});
    await configure({user:owner,bids:[],job:{bid_count:0}});await page.getByRole('button',{name:'Find helpers',exact:true}).click();await page.waitForURL('**/helpers?requiredSkillIds=1%2C2');
    await configure({user:owner,bids:[],job:{required_skills:'{}'}});await page.getByRole('button',{name:'Find helpers',exact:true}).click();await page.waitForURL('**/helpers');
    await configure({user:helper,jobId:'loading-bids',bids:[],holdBid:true});assert.equal(await page.locator('.jdp-bid-form').count(),0);await releaseResponse('Bid','loading-bids');await page.getByRole('button',{name:'Place a bid',exact:true}).click();assert.equal(await page.locator('h2:focus').textContent(),'Submit Your Bid');
    const form=page.locator('.jdp-bid-form');await form.getByLabel('Your price',{exact:true}).fill('850');await form.getByLabel('Estimated Hours',{exact:true}).fill('4');await form.locator('textarea').fill('Synthetic bid response');await form.locator('button[type="submit"]').click();await page.getByRole('button',{name:'Manage bid',exact:true}).waitFor();assert.equal(await form.count(),0);
    const payload=await page.evaluate(()=>window.calls.find(c=>c.path==='/bids'&&c.method==='post').body);assert.equal(payload.amount,850);assert.equal(payload.estimated_hours,4);assert.equal(payload.message,'Synthetic bid response');
    await configure({user:helper,bids:[bid],job:{bid_count:30}});await page.getByRole('button',{name:'Manage bid',exact:true}).waitFor();await page.locator('.jdp-main h2',{hasText:/^Your bid$/}).first().waitFor();assert.equal(await page.locator('.jdp-count').count(),0);await page.getByRole('button',{name:'Manage bid',exact:true}).click();await page.waitForURL('**/my-bids');
    await configure({user:helper,bids:[],needsOnboarding:true,canApply:false});await page.getByRole('button',{name:'Complete Profile',exact:true}).click();await page.waitForURL('**/dashboard');
    await configure({user:helper,bidError:true});await page.getByRole('button',{name:'Retry bid check',exact:true}).waitFor();assert.equal(await page.locator('.jdp-bid-form').count(),0);await page.evaluate(()=>window.fixtureConfig.bidError=false);await page.getByRole('button',{name:'Retry bid check',exact:true}).click();await page.locator('.jdp-bid-form').waitFor();
    // Failed writes retain the bid form for correction/retry and never claim success.
    await configure({user:helper,bids:[],postError:true});await page.locator('.jdp-bid-form').waitFor();await page.locator('.jdp-bid-form input[type=number]').first().fill('800');await page.locator('.jdp-bid-form input[type=number]').last().fill('2');await page.locator('.jdp-bid-form textarea').fill('Synthetic failed proposal');await page.locator('.jdp-bid-submit').click();await page.locator('.jdp-bid-error').waitFor();assert.equal(await page.locator('.jdp-bid-form').count(),1);assert.equal(await page.getByRole('button',{name:'Manage bid',exact:true}).count(),0);
    await configure({user:helper,bids:[{malformed:true}]});await page.getByRole('button',{name:'Retry bid check',exact:true}).waitFor();assert.equal(await page.locator('.jdp-bid-form').count(),0);
    await configure({user:owner,bids:[bid],policyError:true});await page.locator('.jdp-btn-accept').click();await page.getByRole('heading',{name:'Choose Payment Method',exact:true}).waitFor();await page.locator('.fixed button').first().click();assert.equal(await page.getByRole('heading',{name:'Choose Payment Method',exact:true}).count(),0);
    await configure({user:owner,bids:[{...bid,amount:12.65,amount_cents:1265,currency_code:'EUR'}],job:{currency_code:'EUR',settlement_currency:'EUR'}});
    await page.locator('.jdp-bid-amount').getByText('€12.65',{exact:true}).waitFor();
    await page.locator('.jdp-btn-accept').click({timeout:20000});
    await page.getByRole('status').filter({hasText:'€12.65'}).waitFor();
    await page.getByRole('button',{name:'Cancel',exact:true}).click();
    const accepted={...bid,status:'accepted',payment_method:'off_platform'};
    await configure({user:helper,bids:[accepted],job:{status:'accepted'}});await page.getByRole('button',{name:'▶ Start Job',exact:true}).click();await page.getByRole('button',{name:'Open Messages',exact:true}).waitFor();await page.getByRole('button',{name:'Open Messages',exact:true}).click();await page.waitForURL('**/helper/messages');
    await configure({user:owner,bids:[accepted],job:{status:'in_progress'}});await page.getByRole('button',{name:'Mark as Complete',exact:true}).click();await page.waitForFunction(()=>window.calls.some(c=>c.path.endsWith('/complete')));
    await configure({user:owner,bids:[accepted],job:{status:'accepted'}});await page.getByRole('button',{name:/Record direct payment/i}).click();await page.locator('form select').waitFor();await page.locator('form:has(select) button[type="submit"]').click();await page.waitForFunction(()=>window.calls.some(c=>c.path==='/main-app/payment-requests'));
    const payment=await page.evaluate(()=>window.calls.find(c=>c.path==='/main-app/payment-requests').body);assert.equal(payment.amountCents,90000);assert.equal(payment.sourceType,'job');assert.equal(payment.payerId,'1');assert.equal(payment.payeeId,'2');
    await configure({user:owner,bids:[{...accepted,currency_code:'JPY',amount_cents:1200,amount:1200}],job:{status:'accepted',currency_code:'JPY',settlement_currency:'JPY'}});
    const priorPaymentCount=await page.evaluate(()=>window.calls.filter(c=>c.path==='/main-app/payment-requests'&&c.method==='post').length);
    await page.getByRole('button',{name:/Record direct payment/i}).click();
    await page.locator('form select').waitFor();await page.locator('form:has(select) button[type="submit"]').click();
    await page.waitForFunction(count=>window.calls.filter(c=>c.path==='/main-app/payment-requests'&&c.method==='post').length===count+1,priorPaymentCount);
    const yenPayment=await page.evaluate(count=>window.calls.filter(c=>c.path==='/main-app/payment-requests'&&c.method==='post')[count].body,priorPaymentCount);
    assert.equal(yenPayment.amountCents,1200);assert.equal(yenPayment.currencyCode,'JPY');

    for(const user of [owner,helper]){await configure({user,bids:[accepted],job:{status:'accepted'}});await page.locator('.jdp-secondary-action button').first().click();const panel=page.locator(user===owner?'.jcc-panel':'.hcc-panel');await panel.waitFor();const submit=panel.locator(user===owner?'.jcc-btn-cancel':'.hcc-btn-cancel');assert.equal(await submit.isDisabled(),true);await panel.locator('input[type="checkbox"]').check();await submit.click();await panel.waitFor({state:'detached'});}
    await configure({user:owner,bids:[]});await page.locator('.jdp-secondary-action button.jdp-btn-danger').click();await page.getByRole('dialog').waitFor();await page.keyboard.press('Escape');await page.getByRole('dialog').waitFor({state:'detached'});assert.equal(await page.locator('.jdp-secondary-action button.jdp-btn-danger').evaluate(node=>node===document.activeElement),true);await page.locator('.jdp-secondary-action button.jdp-btn-danger').click();await page.locator('.jdp-modal textarea').fill('Synthetic cancellation reason');await page.locator('.jdp-modal .jdp-btn-danger').click();await page.locator('.jdp-modal').waitFor({state:'detached'});assert.ok(await page.evaluate(()=>window.calls.some(c=>c.body?.reason==='Synthetic cancellation reason')));
    for(const user of [owner,helper])for(const status of ['completed','closed']){await configure({user,bids:[accepted],job:{status},reviewEligible:true});await page.getByRole('button',{name:'Leave a Review',exact:true}).click();await page.getByRole('dialog').waitFor();await page.keyboard.press('Escape');await page.getByRole('dialog').waitFor({state:'detached'});}
    const beforeGuest=await page.evaluate(()=>window.calls.filter(c=>c.path.startsWith('/bids/job/')).length);await configure({user:null,job:{client_id:undefined,assigned_helper_id:undefined}});assert.equal(await page.locator('.jdp-secondary-action').count(),0);assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.path.startsWith('/bids/job/')).length),beforeGuest);const jobPath=new URL(page.url()).pathname;await page.getByRole('button',{name:'Sign in to bid',exact:true}).click();await page.waitForURL('**/login?next=*');assert.equal(new URL(page.url()).searchParams.get('next'),jobPath);
    // Old account/job replies must never replace the newly selected job or bid state.
    await configure({user:owner,jobId:'old-job',bids:[{...bid,message:'OLD PRIVATE BID'}],holdBid:true});await waitForResponse('Bid','old-job');await configure({user:{id:9,role:'helper'},jobId:'new-job',bids:[],job:{title:'New account job'}});await page.locator('.jdp-bid-form').waitFor();await releaseResponse('Bid','old-job');assert.ok(!(await page.locator('.jdp-page').textContent()).includes('OLD PRIVATE BID'));
    await page.evaluate(options=>window.configure(options),{user:owner,jobId:'late-job',holdJob:true,job:{title:'OLD PRIVATE JOB'}});await waitForResponse('Job','late-job');await page.evaluate(()=>window.configure({user:{id:9,role:'helper'},jobId:'latest-job',job:{title:'Latest account job'}}));await page.getByRole('heading',{name:'Latest account job',exact:true}).waitFor();await releaseResponse('Job','late-job');assert.equal(await page.locator('h1').textContent(),'Latest account job');
    // A completed write from an unmounted account must not launch a guest bid request.
    await configure({user:helper,jobId:'posting-bid',bids:[],holdPost:true});await page.locator('.jdp-bid-form').waitFor();await page.locator('.jdp-bid-form input[type=number]').first().fill('500');await page.locator('.jdp-bid-form input[type=number]').last().fill('2');await page.locator('.jdp-bid-form textarea').fill('Synthetic account change');await page.locator('.jdp-bid-submit').click();
    await waitForResponse('Post','posting-bid');const guestRequestStart=await page.evaluate(()=>window.calls.length);await configure({user:null});await releaseResponse('Post','posting-bid');assert.equal(await page.evaluate(start=>window.calls.slice(start).filter(call=>call.path.startsWith('/bids/job/')).length,guestRequestStart),0);
    await configure({user:owner,job:{media_urls:['/sample.m4v','/sample.3gp','/sample.3g2','/image.svg']}});
    assert.equal(await page.locator('video[controls]').count(),3);
    assert.equal(await page.locator('.jdp-media-thumb').count(),1);
    assert.deepEqual(await page.locator('.jdp-video-media a[download]').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('href'))),['/sample.m4v','/sample.3gp','/sample.3g2']);
    // Gallery keeps image-only arrow order across audio/video, traps focus, and returns it.
    await configure({user:owner});const thumb=page.locator('.jdp-media-thumb').first();await thumb.focus();await page.keyboard.press('Enter');const viewer=page.getByRole('dialog',{name:'Job images'});await viewer.waitFor();assert.match(await viewer.locator('img').getAttribute('src'),/image.svg/);await page.keyboard.press('ArrowRight');assert.match(await viewer.locator('img').getAttribute('src'),/image2.svg/);await page.keyboard.press('ArrowLeft');await page.keyboard.press('Shift+Tab');assert.equal(await page.getByRole('button',{name:'Next image'}).evaluate(node=>node===document.activeElement),true);await page.keyboard.press('Tab');assert.equal(await page.getByRole('button',{name:'Close',exact:true}).evaluate(node=>node===document.activeElement),true);await page.keyboard.press('Escape');await viewer.waitFor({state:'detached'});assert.equal(await thumb.evaluate(node=>node===document.activeElement),true);assert.equal(await page.locator('audio[controls],video[controls]').count(),2);assert.equal(await thumb.locator('img').evaluate(node=>getComputedStyle(node).objectFit),'contain');
    await configure({user:owner,language:'ar'});await page.locator('.jdp-media-thumb').first().click();await page.keyboard.press('ArrowLeft');assert.match(await page.getByRole('dialog').locator('img').getAttribute('src'),/image2.svg/);await page.keyboard.press('Escape');
    for(const [budget_type,budget_min,budget_max,expected]of [['fixed',100,100,'$100'],['range',100,200,'$100 – $200'],['hourly',50,null,'$50/hr'],['open',null,null,'Open to bids'],['fixed',null,75,'$75']]){await configure({user:owner,job:{budget_type,budget_min,budget_max}});assert.equal(await page.locator('.jdp-budget-value').textContent(),expected);}
    for(const status of ['matched','negotiating']){await configure({user:helper,bids:[],job:{status}});await page.locator('.jdp-bid-form').waitFor();}
    // Item 23 honesty: a published posting past expires_at is expired
    // everywhere, so the owner gets Repost, never Review bids or Accept.
    await configure({user:owner,bids:[bid],job:{bid_count:1,expires_at:new Date(Date.now()-864e5).toISOString().slice(0,10)}});
    assert.equal(await page.locator('.jdp-status').textContent(),'Posting expired');
    assert.equal(await page.getByRole('button',{name:'Review bids',exact:true}).count(),0);
    assert.equal(await page.locator('.jdp-btn-accept').count(),0);
    await page.getByRole('link',{name:'Repost job',exact:true}).waitFor();
    for(const status of ['draft','cancelled','unknown']){await configure({user:helper,job:{status,created_at:null,expires_at:'bad',required_skills:'{}',requirements:'{}',media_urls:'{}'}});assert.equal(await page.locator('.jdp-bid-form').count(),0);assert.ok(!(await page.locator('.jdp-status').textContent()).includes('Accepting'));if(status==='unknown')assert.equal(await page.locator('.jdp-status').textContent(),'Status unavailable');}
    await page.evaluate(options=>window.configure(options),{user:owner,jobId:'failed-job',jobError:true,holdJob:true});await page.getByText('Loading job details…',{exact:true}).waitFor();assert.equal(await page.locator('.ox-navbar,.site-footer').count(),2);await releaseResponse('Job','failed-job');await page.getByRole('heading',{name:'Job details couldn’t be loaded'}).waitFor();assert.equal(await page.locator('.ox-navbar,.site-footer').count(),2);await page.evaluate(()=>window.fixtureConfig.jobError=false);await page.getByRole('button',{name:'Retry',exact:true}).click();await page.locator('.jdp-summary').waitFor();
    assert.deepEqual(errors,[]);console.log('Verified 90 viewport/theme/language/viewer combinations and action, dialog, race, and gallery scenarios using synthetic APIs.');
  }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
});
