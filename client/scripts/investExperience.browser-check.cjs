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
const {verifyLayout}=require('./uxAcceptanceVisual.cjs');
const root = path.resolve(__dirname, '..');
const entry=`
import React from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter, Routes, Route,useNavigate} from 'react-router-dom';
import Directory from './src/pages/invest/InvestDirectoryPage';
import Opportunity from './src/pages/invest/InvestOpportunityPage';
import Apply from './src/pages/invest/InvestApplicationPage';
import Commit from './src/pages/invest/InvestCommitPage';
import My from './src/pages/invest/InvestMyInvestmentsPage';
import Raise from './src/pages/invest/InvestEntityRaisePage';
import Raises from './src/pages/invest/InvestEntityRaisesPage';
import Manage from './src/pages/invest/InvestEntityManagePage';
import Edit from './src/pages/invest/InvestEntityRaiseEditPage';
import {advanceAuthEpoch} from './src/api/authSessionEpoch';
window.advanceEpoch=advanceAuthEpoch;
function Demo(){const navigate=useNavigate();window.navigate=navigate;return <Routes>
<Route path="/invest" element={<Directory/>}/><Route path="/invest/opportunities/:id" element={<Opportunity/>}/><Route path="/invest/opportunities/:id/commit" element={<Commit/>}/><Route path="/invest/apply" element={<Apply/>}/><Route path="/invest/my-investments" element={<My/>}/><Route path="/invest/entity/raise" element={<Raise/>}/><Route path="/invest/entity/raises" element={<Raises/>}/><Route path="/invest/entity/raises/:id" element={<Manage/>}/><Route path="/invest/entity/raises/:id/edit" element={<Edit/>}/></Routes>;}
createRoot(document.getElementById('root')).render(<BrowserRouter><Demo/></BrowserRouter>);
`;
const api=`
const A='00000000-0000-4000-8000-000000000001', B='00000000-0000-4000-8000-000000000002', V='00000000-0000-4000-8000-000000000003', OLD='00000000-0000-4000-8000-000000000004', APP='00000000-0000-4000-8000-000000000005', COM='00000000-0000-4000-8000-000000000006';
const res=data=>({data});
const opp=(id=A,status='published')=>({id,businessId:11,title:id===A?'Fixture raise A':'Fixture raise B',purpose:'Synthetic purpose',targetCents:123456,minimumCents:0,deadlineAt:'2099-12-01T18:30:00Z',currentAgreementVersionId:V,valuationRule:'Fixture terms',useOfProceeds:'Fixture supplies',details:{ownership:{test:'data'},risks:'Fixture risk'},status,expectedVersion:7,reservedCents:100,completedCents:0});
const version=(id=V,opportunityId=A)=>({id,opportunityId,versionNumber:id===V?2:1,contentHash:'f'.repeat(64),...(window.legalBody?{body:'Synthetic controlling terms for testing only.',acceptanceVersionBound:true}:{})});
const app=(opportunityId=A)=>({id:APP,userId:'fixture-user',opportunityId,status:window.appDraft?'draft':'approved',identityVerified:!window.appDraft,authorityVerified:!window.appDraft,agreementVersionId:V,agreementAcceptedAt:window.appDraft?null:'2026-12-01T00:00:00Z',eligibility:{}});
const details=(id,status)=>({opportunity:opp(id,status),documents:[],answers:[{key:'what',provenance:'entity_provided',data:{purpose:'Fixture purpose'}}],funding:{targetCents:123456,reservedCents:100,completedCents:0},verification:{status:'not_verified',noteCode:'not_verified',verifiedItems:[]}});
const me=()=>({pending:[],completed:[{id:COM,opportunityId:A,opportunityTitle:'Completed fixture',amountCents:1200,currencyCode:'JPY',status:'completed'}],positions:[{id:'position-1',commitmentId:COM,opportunityId:A,opportunityTitle:'Completed fixture',amountCents:1200,currencyCode:'JPY',status:'active'}],cancelled:[],applications:[app()],updates:[],distributions:[{id:'distribution-1',opportunityTitle:'KWD fixture',amountCents:1005,currencyCode:'KWD',status:'credited'},{id:'distribution-2',opportunityTitle:'Unknown fixture',amountCents:1005,currencyCode:null,status:'credited'}],agreements:[],amendments:[],reconfirmationRequired:[],support:[],suspended:false,restrictedRead:false,eligibleCreditCents:100000});
const getId=url=>url.split('/')[3];
export default {
 async get(url,options){
  window.requests.push({method:'GET',url,options});
  if(window.modes[url]==='delay')await new Promise(r=>window.pending[url]=r);
  if(window.modes[url]==='fail')throw Error('Synthetic read failure');
  if(url==='/invest/opportunities')return res({opportunities:[opp(A,options?.params?.scope==='mine'?'draft':'published')]});
  if(url==='/invest/applications')return res({applications:window.noApp?[]:[app()]});
  if(url==='/invest/me')return res(me());
  if(url.endsWith('/agreement-versions'))return res({agreementVersions:[version(V,getId(url)),version(OLD,getId(url))]});
  if(url.endsWith('/documents'))return res({documents:[]});
  if(url.endsWith('/questions'))return res({questions:[]});
  if(url.endsWith('/updates'))return res({updates:[]});
  if(url.endsWith('/amendments'))return res({amendments:[]});
  if(url.endsWith('/preview'))return res({...details(getId(url),'draft'),preview:true});
  if(url.startsWith('/invest/opportunities/'))return res(details(getId(url),window.draftRaise?'draft':'published'));
  throw Error('Unexpected GET '+url);
 },
 async post(url,body,options){
  window.requests.push({method:'POST',url,body,options});
  if(url.endsWith('/commitments')){if(window.failCommit){window.failCommit=false;throw Error('Synthetic uncertain response');}return res({commitment:{id:COM,opportunityId:A,applicationId:APP,amountCents:body.amountCents,currencyCode:'USD',agreementVersionId:V,status:'reserved',creditReferenceRate:1,agreementVersionNumber:2},review:{agreementVersion:version()},replayed:true});}
  if(url.endsWith('/accept-agreement'))return res({application:{...app(),agreementAcceptedAt:'2026-12-25T00:00:00Z'}});
  if(url==='/invest/opportunities' && window.failCreate)throw Error('Synthetic unknown draft result');
  if(url==='/invest/opportunities')return res({opportunity:{...opp(A,'draft'),businessId:body.businessId,targetCents:body.targetCents,minimumCents:body.minimumCents,currentAgreementVersionId:null,title:body.title}});
  if(url.endsWith('/agreement-versions'))return res({agreementVersion:{...version(),becameCurrent:true}});
  if(url.endsWith('/submit-for-review'))return res({opportunity:opp(A,'submitted'),published:false});
  if(url==='/invest/applications'){if(window.failApplication){window.failApplication=false;throw Error('Synthetic unknown application result');}return res({application:app()});}
  if(url==='/invest/support-requests')return res({ticket:{id:'fixture-ticket'}});
  throw Error('Unexpected POST '+url);
 },
 async patch(url,body){window.requests.push({method:'PATCH',url,body});return res({application:{...app(),eligibility:body.eligibility}})},
 async put(url,body){window.requests.push({method:'PUT',url,body});return res({opportunity:{...opp(A,'draft'),...body,expectedVersion:8}})}
};`;
const mockTranslation=`const t=(key,options={})=>{const value=key.split('.').reduce((x,k)=>x?.[k],window.catalog||{});return typeof value==='string'?value.replace(/\\{\\{?(\\w+)\\}\\}?/g,(_,k)=>options[k]??''):key};export const useTranslation=()=>({t,i18n:{resolvedLanguage:document.documentElement.lang,language:document.documentElement.lang}});export default {t};`;
const mocks={
'react-i18next':mockTranslation,
'./axios':api,
'../../hooks/useAuth':`export const useAuth=()=>({user:{id:'fixture-user'},loading:false});`,
'../../hooks/useAccessProjection':`const projection={access:{invest:{investEnabled:true,investCommitmentsEnabled:!window.gateOff},personal:['investor.participate']},status:'ready'};export default ()=>projection;`,
'../../components/PageShell':`export default function Shell({children}){return <div>{children}</div>}`,
'../../components/EmptyState':`export default function Empty({title,copy}){return <div><p>{title}</p><p>{copy}</p></div>}`,
'../../api/businesses':`export const listBusinesses=async()=>[{id:11,business_name:'Owned entity'}];export const listManagedBusinesses=async()=>[{id:12,business_name:'Managed entity',role:'manager'},{id:13,business_name:'Staff entity',role:'employee'}];`,
};
async function fixture() {
  const bundle=await build({stdin:{contents:entry,loader:'jsx',resolveDir:root},bundle:true,write:false,outfile:'app.js',jsx:'automatic',plugins:[{name:'isolated-credit-admin',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'mock'}:undefined);b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
  const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text, css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
  // Compile the same Tailwind design tokens/utilities used by the app, but
  // limit content discovery to super-admin source for this isolated fixture.
  const indexPath=path.join(root,'src/index.css');
  const index=fs.readFileSync(indexPath,'utf8').replace('@import "tailwindcss";', '@import "tailwindcss" source(none);\n@source "./pages/invest";');
  const themes=(await postcss([tailwind({base:root,optimize:false})]).process(index,{from:indexPath})).css;
  const browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:390,height:844}});
  const errors=[],unexpected=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
    const u=new URL(route.request().url());
    if(u.hostname!=='localhost'){unexpected.push(u.href);return route.abort();}
    if(u.pathname==='/app.js')return route.fulfill({contentType:'text/javascript',body:js});
    const theme=u.searchParams.get('theme')||'light',dir=u.searchParams.get('dir')||'ltr';
    const lang=u.searchParams.get('lang')||'en';
    const locale=JSON.parse(fs.readFileSync(path.join(root,'src/locales',`${lang}.json`),'utf8'));
    const credit=JSON.parse(fs.readFileSync(path.join(root,'src/i18n/locales',lang,'credit.json'),'utf8'));
    const catalog=u.searchParams.has('visual')?locale:{};
    return route.fulfill({contentType:'text/html; charset=utf-8',body:`<!doctype html><html lang="${lang}" dir="${dir}" class="${theme==='dark'?'dark':''}" data-theme="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${themes}*{box-sizing:border-box}body{margin:0;font-family:var(--font-body)}${css}</style></head><body><div id="root"></div><script>window.catalog=${JSON.stringify(catalog).replace(/</g,'\\u003c')};window.requests=[];window.pendingLedger={};window.ledgerModes={};window.failOverview=${u.searchParams.has('fail')};window.failAudit=${u.searchParams.has('fail')};window.allowGrant=${u.searchParams.has('grant')};window.fixtureUser={id:"admin-1",role:${JSON.stringify(u.searchParams.has("super")?"super_admin":"admin")}};window.modes={};window.pending={};window.appDraft=${u.searchParams.has("appDraft")};window.legalBody=${u.searchParams.has("legalBody")};window.draftRaise=${u.searchParams.has("draftRaise")};window.noApp=${u.searchParams.has("noApp")};window.failCommit=false;window.gateOff=${u.searchParams.has("gateOff")};if(${u.searchParams.has("fail")})window.modes[${JSON.stringify(u.searchParams.get("fail"))}]="fail";</script><script src="/app.js"></script></body></html>`});
  });
  return {browser,page,errors,unexpected};
}

const A='00000000-0000-4000-8000-000000000001', B='00000000-0000-4000-8000-000000000002', V='00000000-0000-4000-8000-000000000003', APP='00000000-0000-4000-8000-000000000005';
const rootPath='http://localhost/invest';
test('Invest current agreement, exact cents, idempotent confirmation, entity scope, stale navigation and all 9 responsive surfaces', {timeout:120000}, async()=>{
 const {browser,page,errors,unexpected}=await fixture();
 try {
  await page.goto(rootPath+'/apply?opportunityId='+A+'&appDraft');
  await page.getByRole('button',{name:'invest.application.sections.agreement.acceptButton'}).waitFor();
  assert.equal(await page.getByRole('button',{name:'invest.application.sections.agreement.acceptButton'}).isDisabled(),true);
  assert.equal(await page.getByText('invest.common.agreementUnavailable',{exact:true}).count(),1);
  await page.goto(rootPath+'/apply?opportunityId='+A+'&appDraft&legalBody');
  await page.getByText('Synthetic controlling terms for testing only.',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'invest.application.sections.agreement.acceptButton'}).isDisabled(),true);
  await page.getByLabel('invest.common.agreementRead').check();
  await page.getByRole('button',{name:'invest.application.sections.agreement.acceptButton'}).click();
  await page.waitForFunction(()=>window.requests.some(r=>r.url.endsWith('/accept-agreement')));
  const accepted=await page.evaluate(()=>window.requests.find(r=>r.url.endsWith('/accept-agreement')));
  assert.deepEqual(accepted.body,{agreementVersionId:V});
  await page.goto(rootPath+'/apply?opportunityId='+A+'&appDraft&noApp');
  await page.getByRole('button',{name:'invest.application.saveDraft'}).waitFor();
  await page.evaluate(()=>window.failApplication=true);
  await page.getByRole('button',{name:'invest.application.saveDraft'}).click();
  await page.getByRole('alert').waitFor();
  await page.getByRole('button',{name:'invest.application.saveDraft'}).click();
  await page.getByText('invest.application.draftSaved',{exact:true}).waitFor();
  const applications=await page.evaluate(()=>window.requests.filter(r=>r.method==='POST'&&r.url==='/invest/applications'));
  assert.equal(applications.length,2);
  assert.deepEqual(applications[0].body,{opportunityId:A,agreementVersionId:V});
  assert.equal(applications[0].options.headers['Idempotency-Key'],applications[1].options.headers['Idempotency-Key']);
  await page.goto(rootPath+'/opportunities/'+A+'/commit?gateOff');
  await page.getByText('invest.commit.gateOff',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'invest.commit.reviewButton'}).isDisabled(),true);
  assert.equal(await page.getByRole('button',{name:'invest.commit.confirmButton'}).count(),0);
  assert.equal(await page.evaluate(()=>window.requests.filter(r=>r.method==='POST').length),0);
  await page.goto(rootPath+'/opportunities/'+A+'/commit');
  const amount=page.locator('input[inputmode=decimal]');
  await amount.fill('1.005');
  await page.getByLabel('invest.commit.amount.riskAck').check();
  await page.getByRole('button',{name:'invest.commit.reviewButton'}).click();
  await page.getByText('invest.commit.amount.invalid',{exact:true}).waitFor();
  await amount.fill('0.29');
  await page.getByRole('button',{name:'invest.commit.reviewButton'}).click();
  await page.getByRole('button',{name:'invest.commit.confirmButton'}).waitFor();
  assert.match(await page.locator('.invest-section').innerText(),/USD\s+0\.29/);
  await page.evaluate(()=>window.failCommit=true);
  await page.getByRole('button',{name:'invest.commit.confirmButton'}).click();
  await page.getByRole('alert').waitFor();
  await page.getByRole('button',{name:'invest.commit.confirmButton'}).click();
  await page.getByText('invest.commit.receipt.title',{exact:true}).waitFor();
  const commits=await page.evaluate(()=>window.requests.filter(r=>r.method==='POST'&&r.url.endsWith('/commitments')));
  assert.equal(commits.length,2);
  assert.deepEqual(commits[0].body,{applicationId:APP,amountCents:29,agreementVersionId:V,riskAcknowledged:true});
  assert.equal(commits[0].options.headers['Idempotency-Key'],commits[1].options.headers['Idempotency-Key']);
  await page.goto(rootPath+'/my-investments');
  await page.getByText('Completed fixture',{exact:true}).waitFor();
  assert.equal(await page.getByText('Completed fixture',{exact:true}).count(),1);
  assert.match(await page.getByText('KWD fixture',{exact:true}).locator('..').innerText(),/KWD\s+1\.005/);
  assert.match(await page.getByText('Unknown fixture',{exact:true}).locator('..').innerText(),/—/);
  await page.goto(rootPath+'/opportunities/'+A);
  await page.getByRole('heading',{name:'Fixture raise A'}).waitFor();
  await page.evaluate(({A,B})=>{window.modes['/invest/opportunities/'+B]='delay';window.navigate('/invest/opportunities/'+B);},{A,B});
  await page.waitForFunction(B=>window.pending['/invest/opportunities/'+B],B);
  assert.equal(await page.getByRole('heading',{name:'Fixture raise A'}).count(),0);
  await page.evaluate(A=>{window.modes['/invest/opportunities/'+A]='fail';window.navigate('/invest/opportunities/'+A);},A);
  await page.getByRole('alert').waitFor();
  await page.evaluate(B=>window.pending['/invest/opportunities/'+B](),B);
  await page.waitForTimeout(80);
  assert.equal(await page.getByRole('heading',{name:'Fixture raise B'}).count(),0);
  await page.goto(rootPath+'/entity/raise');
  const choices=page.getByLabel('invest.entity.raise.business.label');
  await choices.waitFor();
  assert.equal(await choices.locator('option[value="13"]').count(),0);
  await choices.selectOption('11');
  await page.getByText('invest.entity.raise.authority.label',{exact:true}).click();
  for(const [key,value] of Object.entries({title:'Synthetic new raise',purpose:'Synthetic purpose',target:'123.45',minimum:'0.00',deadline:'2099-12-01',valuation:'Synthetic terms',useOfProceeds:'Synthetic supplies',agreement:'Synthetic agreement'})) await page.getByLabel('invest.entity.raise.form.'+key+'.label').fill(value);
  await page.getByRole('button',{name:'invest.entity.raise.submit'}).click();
  await page.getByRole('button',{name:'invest.entity.raise.submitReview'}).waitFor();
  const create=await page.evaluate(()=>window.requests.find(r=>r.method==='POST'&&r.url==='/invest/opportunities'));
  assert.equal(create.body.targetCents,12345);assert.equal(create.body.minimumCents,0);assert.equal(create.body.businessId,11);
  await page.getByRole('button',{name:'invest.entity.raise.submitReview'}).click();
  await page.getByText('invest.entity.raise.submitted.copy',{exact:true}).waitFor();
  await page.goto(rootPath+'/entity/raise');
  await page.getByLabel('invest.entity.raise.business.label').selectOption('11');
  await page.getByText('invest.entity.raise.authority.label',{exact:true}).click();
  for(const [key,value] of Object.entries({title:'Synthetic new raise',purpose:'Synthetic purpose',target:'123.45',minimum:'0.00',deadline:'2099-12-01',valuation:'Synthetic terms',useOfProceeds:'Synthetic supplies',agreement:'Synthetic agreement'})) await page.getByLabel('invest.entity.raise.form.'+key+'.label').fill(value);
  await page.evaluate(()=>window.failCreate=true);
  await page.getByRole('button',{name:'invest.entity.raise.submit'}).click();
  await page.getByText('invest.common.draftOutcomeUnknown',{exact:false}).waitFor();
  assert.equal(await page.getByRole('button',{name:'invest.entity.raise.submit'}).isDisabled(),true);
  assert.equal(await page.evaluate(()=>window.requests.filter(r=>r.method==='POST'&&r.url==='/invest/opportunities').length),1);
  await page.goto(rootPath+'/entity/raises/'+A+'/edit?draftRaise');
  await page.getByLabel('invest.entity.raise.form.purpose.label').fill('Updated purpose');
  await page.getByRole('button',{name:'invest.entity.edit.save'}).click();
  await page.getByText('invest.entity.edit.saved.title',{exact:true}).waitFor();
  const put=await page.evaluate(()=>window.requests.find(r=>r.method==='PUT'));
  assert.deepEqual(JSON.parse(JSON.stringify(put.body)),{purpose:'Updated purpose',expectedVersion:7});
  for(const [route,params] of [['',''],['/opportunities/'+A,''],['/apply','opportunityId='+A+'&'],['/opportunities/'+A+'/commit',''],['/my-investments',''],['/entity/raise',''],['/entity/raises',''],['/entity/raises/'+A,'draftRaise&'],['/entity/raises/'+A+'/edit','draftRaise&']]){
    await page.goto(rootPath+route+'?'+params+'theme=dark&dir=rtl&lang=ar&visual');
    await page.locator('.invest-experience').waitFor();
    await page.waitForTimeout(120);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,route+' overflow');
    assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('.invest-experience button,.invest-experience a[href],.invest-experience input:not([type=checkbox]),.invest-experience select,.invest-experience textarea')].filter(x=>x.getClientRects().length && x.getBoundingClientRect().height<43.9).map(x=>x.outerHTML)),[],route+' touch targets');
    await page.screenshot({path:'/tmp/invest-experience-'+(route||'directory').replaceAll('/','_')+'-rtl.png'});
  }
  await page.setViewportSize({width:1280,height:900});
  await page.goto(rootPath+'?visual');
  await page.getByText('Fixture raise A',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
  await page.screenshot({path:'/tmp/invest-experience-directory-desktop.png'});
  for(const scenario of [{width:320,height:844,q:'dir=rtl&theme=dark&lang=ar',name:'320-ar',large:true},{width:1360,height:900,q:'dir=ltr&theme=light&lang=en',name:'desktop',large:false}]){
    await page.setViewportSize({width:scenario.width,height:scenario.height});
    await page.goto(rootPath+'/entity/raises?visual&'+scenario.q);
    await page.getByText('Fixture raise A',{exact:true}).first().waitFor();
    await verifyLayout(page,'invest-entity-raises-'+scenario.name,{large:scenario.large});
    assert.equal(await page.evaluate(()=>window.requests.filter(r=>r.method==='POST').length),0);
  }
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 }finally{await browser.close();}
});
