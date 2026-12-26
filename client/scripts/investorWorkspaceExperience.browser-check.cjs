// All accounts, invitations, reporting and review writes are mocked in-page.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path');
const {build}=require('esbuild'),postcss=require('postcss'),tailwind=require('@tailwindcss/postcss'),{chromium}=require('playwright-core');
const {verifyLayout}=require('./uxAcceptanceVisual.cjs');
const root=path.resolve(__dirname,'..');
const entry=`
import React from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter,useLocation} from 'react-router-dom';
import Login from './src/pages/InvestorLoginPage';
import Invite from './src/pages/InvestorInvitePage';
import Reports from './src/pages/InvestorDashboardPage';
import Workspace from './src/pages/InvestmentsWorkspacePage';
import Review from './src/admin/pages/InvestReviewQueue';
function App(){const {pathname}=useLocation();return pathname==='/investor/login'?<Login/>:pathname==='/investor/invite'?<Invite/>:pathname==='/investor/dashboard'?<Reports/>:pathname==='/investments'?<Workspace/>:pathname==='/review'?<Review/>:<div>{pathname}</div>;}
createRoot(document.getElementById('root')).render(<BrowserRouter><App/></BrowserRouter>);
`;
const mockAuth=`export function useAuth(){return {user:window.user,async login(body){window.calls.push(['login','auth',body]);return window.mfa?{requiresTwoFactor:true,mfaToken:'fixture-token'}:{user:window.user};},async completeTwoFactor(body){window.calls.push(['mfa','auth',body]);return {user:window.user};}};}`;
const mockApi=`
function record(m,u,b,o){window.calls.push([m,u,b,o]);}
const opp=id=>({opportunity:{id,title:'Synthetic raise '+id,status:'closed',expectedVersion:3,targetCents:10000,minimumCents:0,closingConditionsApprovedAt:'2025-01-01'},funding:{targetCents:10000,reservedCents:10000,completedCents:10000},closingApprovals:[],positions:[{id:'position-1',userId:'fixture-investor',amountCents:10000,currencyCode:'USD',status:'active',commitmentId:'commit-1'}]});
export default {
 async get(u,o){record('get',u,null,o);
  if(u==='/me/access')return {data:window.projection};
  if(u==='/invest/review-queue')return {data:{queues:['applications','proceeds'],applications:[{id:'own',userId:'fixture-user',opportunityTitle:'Own application',status:'submitted',expectedVersion:1},{id:'other',userId:'other-user',opportunityTitle:'Other application',status:'submitted',expectedVersion:7,identityVerified:true,authorityVerified:true,agreementVersionId:'ag-1',agreementAcceptedAt:'2025-01-01'}],proceeds:[{id:'a',opportunityId:'a',opportunityTitle:'Delayed A',amountCents:10000,currencyCode:'USD'},{id:'b',opportunityId:'b',opportunityTitle:'Broken B',amountCents:10000,currencyCode:'USD'},{id:'c',opportunityId:'c',opportunityTitle:'Current C',amountCents:10000,currencyCode:'USD'}]}};
  if(u.startsWith('/invest/opportunities/')){const id=u.split('/').at(-1);if(id==='a')await new Promise(r=>window.resumeA=r);if(id==='b')throw Error('fixture detail failure');return {data:opp(id)};}
  if(u==='/investor/kpis'){const p=o.params.period;if(p==='7d')await new Promise(r=>window.resumeKpi=r);return {data:{kpis:{revenue_cur_cents:p==='7d'?123456:1005,new_users_cur:0,total_users:25,revenue_mtd_cents:500,pending_payouts_cents:0},scope:{type:'platform_wide'},freshness:{state:window.partial?'partial':'current',computedAt:'2025-01-01T00:00:00Z',unavailableSources:window.partial?['platform_ledger']:[]}}};}
  if(u==='/investor/revenue-chart'){if(window.failChart)throw Error('synthetic chart failed');return {data:{chart:[],currency:'USD',...(window.fresh?{freshness:{state:'current',computedAt:'2025-01-01',unavailableSources:[]}}:{})}};}
  if(u==='/investor/franchise')return {data:{pipeline:[],total:0,scope:{type:'platform_wide'}}};
  if(u==='/investor/supply-demand')return {data:{weekly:[],categories:[]}};
  throw Error('unexpected GET '+u);
 },
 async post(u,b,o){record('post',u,b,o);
  if(u==='/investor-invitations/verify')return {data:{email:b.email,proof:'synthetic-proof',verificationExpiresAt:new Date(Date.now()+900000).toISOString()}};
  if(u==='/investor-invitations/accept')return {data:{status:'approved',created:true}};
  if(u.endsWith('/review'))return {data:{status:'approved'}};
  if(u.endsWith('/distributions')){if(window.failDistribution){window.failDistribution=false;throw Error('synthetic unknown result');}return {data:{queued:true,approval:{id:'synthetic-approval',status:'pending'}}};}
  throw Error('Unexpected POST '+u);
 }
};
`;
const mockTranslation=`const t=(key,o={})=>{const x=key.split('.').reduce((a,k)=>a?.[k],window.catalog);return typeof x==='string'?x.replace(/\\{\\{(\\w+)\\}\\}/g,(_,k)=>o[k]??''):key;};export const useTranslation=()=>({t,i18n:{language:document.documentElement.lang,resolvedLanguage:document.documentElement.lang,dir:()=>document.dir}});export default {t};`;
const mocks={'react-i18next':mockTranslation,'../hooks/useAuth':mockAuth,'../../hooks/useAuth':mockAuth,'../hooks/useAccessProjection':`export default ()=>window.projection;`,'../api/axios':mockApi,'../../api/axios':mockApi,'./axios':mockApi,'../components/PageShell':`export default function Shell({children}){return children;}`,'../components/investor/InvestorEvidencePanel':`export default ()=>null;`,'../components/investor/EntityReportingSection':`export default ()=>null;`};
async function fixture(){
 const bundle=await build({stdin:{contents:entry,loader:'jsx',resolveDir:root},bundle:true,write:false,outfile:'app.js',jsx:'automatic',plugins:[{name:'isolated-investor-workspace',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'mock'}:undefined);b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'jsx'}));}}]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
 const indexPath=path.join(root,'src/index.css'),index=fs.readFileSync(indexPath,'utf8').replace('@import "tailwindcss";','@import "tailwindcss" source(none);\n@source "./pages/InvestorLoginPage.jsx";\n@source "./pages/InvestorInvitePage.jsx";\n@source "./pages/InvestorDashboardPage.jsx";\n@source "./pages/InvestmentsWorkspacePage.jsx";\n@source "./admin/pages/InvestReviewQueue.jsx";\n@source "./admin/components/DestructiveConfirmDialog.jsx";');
 const themeCss=(await postcss([tailwind({base:root,optimize:false})]).process(index,{from:indexPath})).css;
 const browser=await chromium.launch({channel:'chrome',headless:true}),page=await browser.newPage({viewport:{width:390,height:844}});
 const errors=[],unexpected=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>{const u=new URL(route.request().url());if(u.hostname!=='localhost'){unexpected.push(u.href);return route.abort();}if(u.pathname==='/app.js')return route.fulfill({contentType:'text/javascript',body:js});if(u.pathname==='/icons/icon.svg')return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#E65100"/></svg>'});const lang=u.searchParams.get('lang')||'en',dark=u.searchParams.has('dark'),catalog=u.searchParams.has('visual')?JSON.parse(fs.readFileSync(path.join(root,'src/locales',lang+'.json'),'utf8')):{};
 const projection={status:'ready',access:{personal:['investor.reporting','investor.participate'],investorAudience:{id:'audience',datasets:['all']}},flags:{investEnabled:true,investCommitmentsEnabled:!u.searchParams.has('gateOff')}};
 return route.fulfill({contentType:'text/html; charset=utf-8',body:`<!doctype html><html lang="${lang}" dir="${lang==='ar'?'rtl':'ltr'}" class="${dark?'dark':''}" data-theme="${dark?'dark':'light'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${themeCss}*{box-sizing:border-box}body{margin:0}${css}</style></head><body><div id="root"></div><script>window.catalog=${JSON.stringify(catalog).replace(/</g,'\\u003c')};window.calls=[];window.user=${JSON.stringify(u.pathname==='/investor/invite'?null:{id:'fixture-user',role:'super_admin',email:'fixture@example.invalid'})};window.projection=${JSON.stringify(projection)};window.mfa=${u.searchParams.has('mfa')};window.partial=${u.searchParams.has('partial')};window.failChart=${u.searchParams.has('failChart')};window.failDistribution=true;window.fresh=${u.searchParams.has('fresh')};</script><script src="/app.js"></script></body></html>`});
 });
 return {browser,page,errors,unexpected};
}
test('investor login MFA, invite proof isolation, reporting freshness and review scopes use only synthetic requests',{timeout:120000},async()=>{
 const {browser,page,errors,unexpected}=await fixture();
 try{
  await page.goto('http://localhost/investor/login?mfa');
  await page.getByLabel('investorLogin.fields.email').fill('fixture@example.invalid');await page.getByLabel('investorLogin.fields.password').fill('synthetic-password');await page.getByLabel('investorLogin.fields.signature').fill('Fixture User');await page.locator('#investor-login-terms').check();await page.getByRole('button',{name:'investorLogin.actions.enterDashboard'}).click();
  await page.getByLabel('login.twoFactorCodeLabel').waitFor();assert.equal(new URL(page.url()).pathname,'/investor/login');assert.equal(await page.locator('#investor-login-password').count(),0);
  await page.getByLabel('login.twoFactorCodeLabel').fill('123456');await page.getByRole('button',{name:'login.twoFactorSubmit'}).click();await page.waitForURL('**/investor/dashboard');assert.deepEqual(await page.evaluate(()=>window.calls.find(x=>x[0]==='mfa')[2]),{mfaToken:'fixture-token',token:'123456',isBackupCode:false});
  await page.goto('http://localhost/investor/invite?id=first');await page.getByLabel('investorInvite.emailLabel').fill('fixture@example.invalid');await page.getByLabel('investorInvite.inviteCodeLabel').fill('12345678');await page.getByRole('button',{name:'investorInvite.continue'}).click();await page.getByLabel('investorInvite.verificationCodeLabel').waitFor();
  const saved=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('oxsteed.investorInvite.pending')));
  await page.getByLabel('investorInvite.verificationCodeLabel').fill('87654321');
  assert.equal(await page.evaluate(()=>JSON.parse(sessionStorage.getItem('oxsteed.investorInvite.pending')).savedAt),saved.savedAt);
  await page.goto('http://localhost/investor/invite?id=second');assert.equal(await page.getByLabel('investorInvite.emailLabel').inputValue(),'');
  await page.goto('http://localhost/investor/invite?id=first');await page.getByLabel('investorInvite.verificationCodeLabel').waitFor();assert.equal(await page.getByLabel('investorInvite.verificationCodeLabel').inputValue(),'87654321');
  await page.goto('http://localhost/investments');const reportLink=page.locator('a[href="/investor/dashboard"]');await reportLink.waitFor();assert.equal(await reportLink.count(),1);
  await page.goto('http://localhost/investor/dashboard');await page.getByText('investorDashboard.freshness.recordsUnverified',{exact:true}).first().waitFor();await page.goto('http://localhost/investor/dashboard?fresh');await page.getByText('investorDashboard.noData',{exact:true}).first().waitFor();await page.goto('http://localhost/investor/dashboard?partial&failChart');await page.getByText('investorDashboard.freshness.partialTitle').waitFor();assert.doesNotMatch(await page.locator('body').innerText(),/USD\s*10\.05/);assert.equal(await page.getByRole('alert').count()>=1,true);
  await page.getByRole('button',{name:'investorDashboard.periods.sevenDays'}).click();await page.waitForFunction(()=>typeof window.resumeKpi==='function');await page.getByRole('button',{name:'investorDashboard.periods.thirtyDays'}).click();await page.getByText('investorDashboard.freshness.partialTitle').waitFor();await page.evaluate(()=>window.resumeKpi());assert.doesNotMatch(await page.locator('body').innerText(),/1,234\.56/);
  await page.goto('http://localhost/review');await page.getByText('Own application',{exact:true}).click();assert.equal(await page.getByRole('button',{name:'invest.review.actions.approve'}).isDisabled(),true);
  await page.getByText('Other application',{exact:true}).click();await page.getByRole('button',{name:'invest.review.actions.approve'}).click();await page.getByRole('alertdialog').waitFor();await page.getByRole('button',{name:'destructiveConfirm.cancel'}).click();assert.equal(await page.evaluate(()=>window.calls.filter(x=>x[0]==='post').length),0);
  await page.getByRole('button',{name:'invest.review.actions.approve'}).click();await page.getByRole('alertdialog').getByRole('button',{name:'invest.review.actions.approve'}).click();await page.waitForFunction(()=>window.calls.some(x=>x[0]==='post'&&x[1].endsWith('/review')));assert.equal(await page.evaluate(()=>window.calls.find(x=>x[0]==='post')[2].expectedVersion),7);
  await page.getByRole('tab',{name:/proceeds/}).click();await page.getByText('Delayed A',{exact:true}).click();await page.waitForFunction(()=>typeof window.resumeA==='function');await page.getByText('Broken B',{exact:true}).click();await page.getByRole('alert').waitFor();await page.evaluate(()=>window.resumeA());assert.equal(await page.getByRole('button',{name:'invest.review.proceeds.release'}).count(),0);
  await page.getByText('Current C',{exact:true}).click();await page.getByRole('button',{name:'invest.review.proceeds.release'}).waitFor();
  const sel=page.getByLabel('invest.review.distributions.position');await sel.selectOption('position-1');await page.getByLabel('invest.review.distributions.amount (USD)').fill('1.005');await page.getByRole('button',{name:'invest.review.distributions.submit'}).click();assert.equal(await page.getByRole('alertdialog').count(),0);
  await page.getByLabel('invest.review.distributions.amount (USD)').fill('0.29');for(let i=0;i<2;i++){await page.getByRole('button',{name:'invest.review.distributions.submit'}).click();await page.getByRole('alertdialog').getByRole('button',{name:'invest.review.distributions.submit'}).click();await page.waitForFunction(n=>window.calls.filter(x=>x[1].endsWith('/distributions')).length===n,i+1);if(i===0)await page.getByRole('alert').first().waitFor();}
  const payouts=await page.evaluate(()=>window.calls.filter(x=>x[1].endsWith('/distributions')));assert.equal(payouts[0][2].amountCents,29);assert.equal(payouts[0][2].currencyCode,'USD');assert.equal(payouts[0][3].headers['Idempotency-Key'],payouts[1][3].headers['Idempotency-Key']);
  for(const route of ['investor/login','investor/invite','investments','investor/dashboard','review']){await page.goto('http://localhost/'+route+'?lang=ar&dark&visual');await page.locator('.investor-experience').first().waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,route);await page.screenshot({path:'/tmp/investor-'+route.replace('/','-')+'-rtl.png'});}
  await page.setViewportSize({width:1280,height:900});
  for(const route of ['investor/login','investor/invite','investments','investor/dashboard','review']){await page.goto('http://localhost/'+route+'?lang=en&visual');await page.locator('.investor-experience').first().waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,route);await page.screenshot({path:'/tmp/investor-'+route.replace('/','-')+'-desktop.png'});}
  await page.setViewportSize({width:320,height:844});
  await page.goto('http://localhost/investments?lang=ar&dark&visual');
  await page.locator('.investor-experience a[href="/investor/dashboard"]').waitFor();
  await verifyLayout(page,'investments-workspace-320-ar',{large:true});
  await page.setViewportSize({width:1360,height:900});
  await page.goto('http://localhost/investments?lang=en&visual');
  await page.locator('.investor-experience a[href="/investor/dashboard"]').waitFor();
  await verifyLayout(page,'investments-workspace-desktop');
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 }finally{await browser.close();}
});
