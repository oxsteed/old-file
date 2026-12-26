// Read-only admin page/queue fixtures and simulated scoped funding challenge.
// No real records, admin credentials, network requests, or money movements.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { build } = require('esbuild');
const postcss = require('postcss');
const tailwind = require('@tailwindcss/postcss');
const { chromium } = require('playwright-core');
const root = path.resolve(__dirname, '..');
const entry=`
import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter,Routes,Route} from 'react-router-dom';
import Raise from './src/pages/lender/LenderRaisePage';
import Raises from './src/pages/lender/LenderRaisesPage';
import Dashboard from './src/pages/lender/LenderDashboardPage';
import Invite from './src/pages/lender/LenderInvitePage';
import Oversight from './src/admin/pages/LenderOversight';
function Demo(){const [user,setUser]=useState(window.fixtureUser);window.changeUser=id=>{window.fixtureUser={id,role:'admin'};setUser(window.fixtureUser);};return <Routes><Route path="/lender/raises/:id" element={<Raise/>}/><Route path="/lender/raises" element={<Raises/>}/><Route path="/lender/dashboard" element={<Dashboard/>}/><Route path="/lender/invite" element={<Invite/>}/><Route path="/admin" element={<Oversight/>}/></Routes>;}
createRoot(document.getElementById('root')).render(<BrowserRouter><Demo/></BrowserRouter>);
`;
const api=`
const response=data=>({data});
const raise=id=>({id,title:'Fixture raise '+id,goal_cents:'1000000',funded_cents:'100000',reserved_cents:'20000',annual_rate_bps:800,term_months:12,minimum_slice_cents:100,status:'open',deadline_at:'2099-01-01'});
export default {
 async get(url,options){
 window.requests.push({method:'GET',url,options});const actor=window.fixtureUser.id,mode=window.modes[url];if(mode==='fail')throw Error('mock failure');if(mode==='delay')await new Promise(r=>window.pending[url]=r);
 if(url==='/lender/raises')return response({raises:[raise('r1')]});
 if(url.startsWith('/lender/raises/')){const r=raise(url.split('/').pop());if(location.search.includes('scopeTest'))r.title+=' '+actor;return response({raise:r});}
 if(url==='/lender/dashboard')return response({profile:{status:'active'},positions:[{commitment_id:'c1',raise_id:'r1',raise_title:'Fixture investment',amount_cents:'100000',status:'active'}],withdrawals:[],taxStatements:[],nextPayout:null,activeBalanceCents:100000});
 if(url.startsWith('/lender/tax-statements/'))return response({statement:{tax_year:Number(url.split('/').pop()),total_interest_cents:0,total_principal_returned_cents:0}});
 if(url==='/lender/agreement')return response({agreement:{version:'fixture-version',documentHash:'fixture-hash'}});
 if(url==='/admin/lender/oversight')return response({raiseSummary:[{status:'open',count:1,goal_cents:'9007199254740993123',funded_cents:'9007199254740993120',reserved_cents:'0'}],lenderCounts:{active:1,pending:0,suspended:0,total:1},inviteQueue:[{id:'own',email:'own@example.test',created_by:'admin-1',expires_at:'2099-01-01'},{id:'other',email:'other@example.test',created_by:'admin-2',expires_at:'2099-01-01'}],raiseOpenQueue:[{id:'r2',title:'Other raise',goal_cents:'100000',open_requested_by:'admin-2'}],proofFundingQueue:[],duePayoutQueue:[],payoutQueue:[],withdrawalQueue:[]});
 if(url==='/admin/lender/lenders')return response(window.modes.directory==='malformed'?{}:{lenders:[]});
 if(url==='/admin/lender/audit')return response({events:[]});
 if(url==='/admin/lender/payout-sweep-failures')return response({failures:[],requesterConfigured:false});
 throw Error('unexpected GET '+url);
 },
 async post(url,body,options){
 window.requests.push({method:'POST',url,body,options});
 if(url.endsWith('/fund')){if(window.failFundOnce){window.failFundOnce=false;throw Error('unknown outcome');}const status=location.search.includes('terminalReplay')?'active':location.search.includes('awaitingProof')?'awaiting_proof_review':location.search.includes('processingReplay')?'pending_payment':location.search.includes('failedResume')?'failed':'reserved';return response({commitment:{id:'c2',raise_id:url.split('/')[3],amount_cents:body.amountCents,payout_interval_months:body.payoutIntervalMonths,payment_method:body.paymentMethod,status},payment:location.search.includes('failedResume')?{clientSecret:'SYNTHETIC-PI-SECRET'}:null});}
 if(url==='/lender/withdrawals')return response({withdrawal:{id:'w1',commitment_id:body.commitmentId,amount_cents:body.amountCents,kind:body.kind}});
 if(url==='/lender-invitations/verify')return response({proof:'SYNTHETIC-PROOF',email:body.email});
 if(url==='/lender-invitations/accept')return response({});
 if(url==='/lender/agreement')return response({});
 if(url==='/admin/lender/raises')return response({raise:{id:'draft-r',status:'draft'}});
 if(url==='/admin/lender/invites/other/approve-send')return response({sent:true});
 return response({});
 }
};`;
const mockTranslation = `const t=(key,options={})=>{const value=window.catalog?.[key]??key.split('.').reduce((x,k)=>x?.[k],window.catalog||{}); return typeof value==='string' ? value.replace(/\\{\\{?(\\w+)\\}\\}?/g,(_,k)=>options[k]??'') : (options.defaultValue??key);};export const useTranslation=()=>({t,i18n:{resolvedLanguage:document.documentElement.lang,language:document.documentElement.lang,dir:()=>document.documentElement.dir}});export default {t};`;
const auth='export const useAuth=()=>({user:window.fixtureUser,loading:false});';
const grant='export const useHasGrant=scope=>({allowed:scope==="review_lender_participation"||window.allowGrant,loading:false});';
const projection='export default function useAccessProjection(){return location.search.includes("deny")?{status:"ready",access:{personal:[]}}:{status:"ready",access:{lender:{enabled:true},personal:["lender.participate"]}};}';
const mocks={
 'react-i18next':mockTranslation,'../../../../i18n':mockTranslation,
 '../../hooks/useAuth':auth,'../../../../hooks/useAuth':auth,
 '../lib/GrantGuard':grant,'../../hooks/useAccessProjection':projection,
 './axios':api,'../../api/axios':api,
 '../../components/PageShell':'export default function PageShell({children}){return children;}',
 '../NotFoundPage':'export default function NotFoundPage(){return <p>Fixture not found</p>;}',
 '../../components/lender/LenderStripePayment':'export default function StripePayment(){return <p>Fixture Stripe</p>;}',
 '../../components/lender/LenderProofUpload':'export default function Proof({commitmentId}){return <p>Fixture proof {commitmentId}</p>;}',
 '../../components/SectionLoadError':'export default function ErrorState({onRetry}){return <button onClick={onRetry}>Fixture read failed</button>;}',
 '../../../../lib/adminApi':api,
 '../../../adminRouteManifest':'export const adminRoute=key=>({path:"/fixture/"+key});',
 '@stripe/stripe-js':'export const loadStripe=async()=>null;',
};
async function fixture() {
  const bundle=await build({stdin:{contents:entry,loader:'jsx',resolveDir:root},bundle:true,write:false,outfile:'app.js',jsx:'automatic',plugins:[{name:'isolated-credit-admin',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'mock'}:undefined);b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
  const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text, css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
  // Compile the same Tailwind design tokens/utilities used by the app, but
  // limit content discovery to super-admin source for this isolated fixture.
  const indexPath=path.join(root,'src/index.css');
  const index=fs.readFileSync(indexPath,'utf8').replace('@import "tailwindcss";', '@import "tailwindcss" source(none);\n@source "./admin/pages";\n@source "./pages/lender";\n@source "./components/lender";');
  const themes=(await postcss([tailwind({base:root,optimize:false})]).process(index,{from:indexPath})).css;
  const browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:390,height:844},acceptDownloads:true});
  const errors=[],unexpected=[];page.setDefaultTimeout(9000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
    const u=new URL(route.request().url());
    if(u.hostname!=='localhost'){unexpected.push(u.href);return route.abort();}
    if(u.pathname==='/app.js')return route.fulfill({contentType:'text/javascript',body:js});
    const theme=u.searchParams.get('theme')||'light',dir=u.searchParams.get('dir')||'ltr';
    const lang=u.searchParams.get('lang')||'en';
    const locale=JSON.parse(fs.readFileSync(path.join(root,'src/locales',`${lang}.json`),'utf8'));
    const credit=JSON.parse(fs.readFileSync(path.join(root,'src/i18n/locales',lang,'credit.json'),'utf8'));
    const catalog=u.searchParams.has('visual')?{...credit,lender:locale.lender,statementOps:locale.statementOps}:{};
    return route.fulfill({contentType:'text/html; charset=utf-8',body:`<!doctype html><html lang="${lang}" dir="${dir}" class="${theme==='dark'?'dark':''}" data-theme="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${themes}*{box-sizing:border-box}body{margin:0;font-family:var(--font-body)}${css}</style></head><body><div id="root"></div><script>window.catalog=${JSON.stringify(catalog).replace(/</g,'\\u003c')};window.requests=[];window.pendingLedger={};window.ledgerModes={};window.failOverview=${u.searchParams.has('fail')};window.failAudit=${u.searchParams.has('fail')};window.allowGrant=${u.searchParams.has('grant')};window.fixtureUser={id:"admin-1",role:${JSON.stringify(u.searchParams.has("super")?"super_admin":"admin")}};window.modes={};if(location.search.includes("fail"))window.modes["/lender/raises"]="fail";if(location.search.includes("scopeTest"))window.modes["/lender/raises/r1"]="delay";if(location.search.includes("malformed"))window.modes.directory="malformed";window.pending={};window.disabledRail=${u.searchParams.has("disabledRail")};window.frozenRail=${u.searchParams.has("frozenRail")};if(${u.searchParams.has("fail")})window.modes[${JSON.stringify(u.searchParams.get("fail"))}]="fail";</script><script src="/app.js"></script></body></html>`});
  });
  return {browser,page,errors,unexpected};
}

test('lender actual journeys: exact amount and illustrative schedule, retries, scoped access, invites and admin grants', {timeout:120000},async()=>{
 const {browser,page,errors,unexpected}=await fixture();
 try{
  await page.goto('http://localhost/lender/raises/r1');
  await page.getByRole('heading',{name:'Fixture raise r1'}).waitFor();
  const amount=page.getByPlaceholder('1000.00');const reserve=page.getByRole('button',{name:'lender.raise.reserveSlice'});
  await amount.fill('-10');assert.equal(await reserve.isDisabled(),true);
  await amount.fill('1.005');assert.equal(await reserve.isDisabled(),true);
  await amount.fill('100.29');await page.getByText('lender.calculator.totalReturned',{exact:true}).waitFor();
  await page.locator('select').selectOption('proof');await reserve.click();
  await page.getByRole('button',{name:'lender.common.cancel',exact:true}).click();
  assert.equal(await page.evaluate(()=>window.requests.filter(x=>x.method==='POST').length),0);
  await page.evaluate(()=>window.failFundOnce=true);await reserve.click();await page.getByRole('button',{name:'lender.raise.confirmReservation'}).click();
  const retry=page.getByRole('button',{name:'lender.raise.retryReservation'});await retry.waitFor();
  assert.equal(await amount.isDisabled(),true);await retry.click();await page.getByText('Fixture proof c2',{exact:true}).waitFor();
  const funds=await page.evaluate(()=>window.requests.filter(x=>x.url.endsWith('/fund')));
  assert.equal(funds.length,2);assert.deepEqual(funds[0].body,{amountCents:10029,payoutIntervalMonths:1,paymentMethod:'proof'});assert.equal(funds[0].options.headers['Idempotency-Key'],funds[1].options.headers['Idempotency-Key']);assert.deepEqual(funds[1].body,funds[0].body);
  // A same-key replay can return an already active proof commitment.
  // A terminal status must not send a second deposit/upload or show a payment.
  await page.goto('http://localhost/lender/raises/r1?terminalReplay');
  await page.getByPlaceholder('1000.00').fill('100.29');await page.locator('select').selectOption('proof');
  await page.evaluate(()=>window.failFundOnce=true);await page.getByRole('button',{name:'lender.raise.reserveSlice'}).click();await page.getByRole('button',{name:'lender.raise.confirmReservation'}).click();
  await page.getByRole('button',{name:'lender.raise.retryReservation'}).click();await page.getByText('lender.raise.fundingResumeUnavailable',{exact:true}).waitFor();
  assert.equal(await page.getByText('Fixture proof c2',{exact:true}).count(),0);assert.equal(await page.getByText('Fixture Stripe',{exact:true}).count(),0);
  const terminal=await page.evaluate(()=>window.requests.filter(x=>x.url.endsWith('/fund')));assert.equal(terminal.length,2);assert.deepEqual(terminal[0].body,terminal[1].body);assert.equal(terminal[0].options.headers['Idempotency-Key'],terminal[1].options.headers['Idempotency-Key']);
  for(const [query,method,canPay] of [['awaitingProof','proof',false],['processingReplay','card',false],['failedResume','ach',true]]){
    await page.goto('http://localhost/lender/raises/r1?'+query);await page.getByPlaceholder('1000.00').fill('100.29');await page.locator('select').selectOption(method);await page.getByRole('button',{name:'lender.raise.reserveSlice'}).click();await page.getByRole('button',{name:'lender.raise.confirmReservation'}).click();
    if(canPay)await page.getByText('Fixture Stripe',{exact:true}).waitFor();
    else{await page.getByText('lender.raise.fundingResumeUnavailable',{exact:true}).waitFor();assert.equal(await page.getByText('Fixture Stripe',{exact:true}).count(),0);}
    assert.equal(await page.getByText('Fixture proof c2',{exact:true}).count(),0);
  }
  await page.goto('http://localhost/lender/raises?deny');await page.getByText('Fixture not found',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.requests.length),0);
  await page.goto('http://localhost/lender/raises?fail');await page.getByText('lender.common.loadFailed',{exact:true}).waitFor();assert.equal(await page.getByText('lender.raises.empty',{exact:true}).count(),0);
  await page.goto('http://localhost/lender/raises/r1?scopeTest');
  await page.waitForFunction(()=>window.pending['/lender/raises/r1']);
  await page.evaluate(()=>{window.modes['/lender/raises/r1']=null;window.changeUser('admin-2');});
  await page.getByRole('heading',{name:'Fixture raise r1 admin-2'}).waitFor();
  await page.evaluate(()=>window.pending['/lender/raises/r1']());await page.waitForTimeout(100);
  assert.equal(await page.getByRole('heading',{name:'Fixture raise r1 admin-1'}).count(),0);
  await page.goto('http://localhost/lender/dashboard');await page.getByText('lender.dashboard.noPayout',{exact:true}).waitFor();
  await page.getByRole('button',{name:'lender.setup.reviewAgreement'}).click();await page.getByText('fixture-hash',{exact:true}).waitFor();
  await page.getByRole('button',{name:'lender.setup.agreementSign'}).click();await page.waitForFunction(()=>window.requests.some(r=>r.method==='POST'&&r.url==='/lender/agreement'));
  assert.deepEqual(await page.evaluate(()=>window.requests.find(r=>r.method==='POST'&&r.url==='/lender/agreement').body),{agreementVersion:'fixture-version',documentHash:'fixture-hash'});
  await page.locator('select').first().selectOption('c1');await page.getByPlaceholder('1000.00').fill('10.005');
  const withdraw=page.getByRole('button',{name:'lender.setup.withdrawalSubmit'});assert.equal(await withdraw.isDisabled(),true);
  await page.getByPlaceholder('1000.00').fill('10.29');await withdraw.click();await page.getByRole('button',{name:'lender.setup.withdrawalConfirm'}).click();
  await page.waitForFunction(()=>window.requests.some(r=>r.method==='POST'&&r.url==='/lender/withdrawals'));
  assert.deepEqual(await page.evaluate(()=>window.requests.find(r=>r.url==='/lender/withdrawals').body),{commitmentId:'c1',kind:'early',amountCents:1029});
  await page.goto('http://localhost/lender/invite?id=fixture-invite');await page.locator('#lender-invite-email').fill('fixture@example.test');await page.locator('#lender-invite-code').fill('123456');await page.getByRole('button',{name:'lender.invite.continue'}).click();
  await page.locator('#lender-invite-otp').fill('654321');await page.locator('#lender-invite-first').fill('Fixture');await page.locator('#lender-invite-last').fill('User');await page.locator('#lender-invite-password').fill('SYNTHETIC-ONLY-123');
  for(const c of await page.locator('input[type=checkbox]').all())await c.check();await page.getByRole('button',{name:'lender.invite.createAccount'}).click();
  await page.getByRole('link',{name:'lender.invite.signIn',exact:true}).waitFor();
  const invitation=await page.evaluate(()=>window.requests.find(r=>r.url==='/lender-invitations/accept').body);assert.equal(invitation.proof,'SYNTHETIC-PROOF');assert.equal(invitation.email,'fixture@example.test');
  await page.goto('http://localhost/admin');await page.getByTestId('lender-oversight').waitFor();
  const own=page.getByRole('button',{name:'lender.admin.ov.approveSend: own@example.test'}),other=page.getByRole('button',{name:'lender.admin.ov.approveSend: other@example.test'});
  assert.equal(await own.isDisabled(),true);assert.equal(await other.isDisabled(),false);
  assert.equal(await page.getByRole('button',{name:'lender.admin.firstApproval: Other raise'}).isDisabled(),true);
  await other.click();await page.getByRole('button',{name:'cancel',exact:true}).click();assert.equal(await page.evaluate(()=>window.requests.filter(r=>r.method==='POST').length),0);
  await other.click();await page.getByRole('button',{name:'confirmAction',exact:true}).click();await page.waitForFunction(()=>window.requests.some(r=>r.url==='/admin/lender/invites/other/approve-send'));
  await page.goto('http://localhost/admin?malformed');await page.getByText('Fixture read failed',{exact:true}).first().waitFor();
  assert.equal(await page.getByText('lender.admin.ov.lendersEmpty',{exact:true}).count(),0);
  await page.goto('http://localhost/admin?grant');await page.getByRole('button',{name:'lender.admin.createRaiseTitle'}).click();
  await page.getByLabel('lender.admin.ov.raiseTitleLabel',{exact:true}).fill('New fixture raise');await page.getByLabel('lender.admin.goalUsdPlaceholder',{exact:true}).fill('1.005');await page.getByLabel('lender.admin.rateBpsPlaceholder',{exact:true}).fill('0');await page.getByLabel('lender.admin.termMonthsPlaceholder',{exact:true}).fill('12');await page.getByRole('button',{name:'lender.admin.createRaiseBtn'}).click();
  await page.getByText('lender.admin.ov.invalidRaise',{exact:true}).waitFor();
  await page.getByLabel('lender.admin.goalUsdPlaceholder',{exact:true}).fill('100.29');await page.getByRole('button',{name:'lender.admin.createRaiseBtn'}).click();await page.getByRole('button',{name:'confirmAction',exact:true}).click();await page.waitForFunction(()=>window.requests.some(r=>r.method==='POST'&&r.url==='/admin/lender/raises'));
  assert.deepEqual(await page.evaluate(()=>window.requests.find(r=>r.method==='POST'&&r.url==='/admin/lender/raises').body),{title:'New fixture raise',goalCents:10029,annualRateBps:0,termMonths:12});
  await page.goto('http://localhost/lender/raises/r1?visual&lang=ar&theme=dark&dir=rtl');await page.getByRole('heading',{name:'Fixture raise r1'}).waitFor();await page.screenshot({path:'/tmp/lender-raise-mobile.png',fullPage:true});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.goto('http://localhost/admin?visual&grant&lang=ar&theme=dark&dir=rtl');await page.getByTestId('lender-oversight').waitFor();await page.screenshot({path:'/tmp/lender-admin-mobile.png',fullPage:true});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.setViewportSize({width:1360,height:900});await page.goto('http://localhost/admin?visual&grant');await page.getByTestId('lender-oversight').waitFor();await page.screenshot({path:'/tmp/lender-admin-desktop.png',fullPage:true});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 }catch(err){console.log('DEBUG',errors,await page.locator('body').innerText().catch(()=>''),await page.evaluate(()=>window.requests.map(({method,url})=>({method,url}))).catch(()=>[]));await page.screenshot({path:'/tmp/lender-fixture-failed.png',fullPage:true}).catch(()=>{});throw err;}finally{await browser.close();}
});
