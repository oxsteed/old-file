const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const {build}=require('esbuild');
const {chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
const en=require('../src/locales/en.json');
const keys=['adminWalletIntegrity','adminRestaurantSupport','adminRestaurantSupportCase','adminRestaurantMediaFlags','adminOpsAudit','adminConfirmDialog','adminRsd','common'];
const catalog=Object.fromEntries(keys.map(key=>[key,en[key]]));
const labels=en.adminWalletIntegrity, support=en.adminRestaurantSupportCase, media=en.adminRestaurantMediaFlags;

test('admin restaurant integrity and support use exact scope, actual currency, confirmation and pending-approval semantics', {timeout:120000}, async()=>{
  const apiMock=`
    const wait = ms => new Promise(r=>setTimeout(r,ms));
    export default {
      get:async(url,opts={})=>{
        window.calls.push({method:'get',url,params:opts.params});
        if(url.includes('/reconciliation')){
          if(url.includes('/4/'))throw {response:{status:403,data:{error:'Synthetic location forbidden'}}};
          if(url.includes('/5/'))await wait(350);
          return {data:{restaurant:{id:url.split('/restaurants/')[1].split('/')[0],name:'Synthetic scope'},accounts:{balances:[{currencyCode:'JPY',totalAccounts:1,activeAccounts:1,totalBalanceCents:125},{currencyCode:'KWD',totalAccounts:2,activeAccounts:2,totalBalanceCents:1005}]},ledger:{movements:[{currencyCode:'USD',entryType:'credit',count:1,amountCents:290}]},reconciliation:{variances:[{currencyCode:'KWD',balanced:false,debitVarianceCents:1005,refundVarianceCents:0}]}}};
        }
        if(url.includes('/integrity'))return {data:{customer:{id:'fixture-customer',email:'synthetic@example.test'},audit:{valid:false,issueCodes:['fixture']},locked:true}};
        if(url.includes('/support/cases/')){
          const id=url.split('/').at(-1);if(id==='8')await wait(100);return {data:{case:{id:Number(id),public_case_number:'SYN-'+id,title:'Synthetic case '+id,restaurant_id:3,status:'investigating',owner_type:'oxsteed'},messages:[],events:[]}};
        }
        if(url.includes('/support/cases'))return {data:{cases:[{id:7,title:'Synthetic case 7',restaurant_id:3,status:'new',owner_type:'oxsteed'}],total:1}};
        if(url.includes('/restaurant-media/flags')){
          if(opts.params?.restaurantId==='4')throw {response:{status:403,data:{error:'Synthetic scope forbidden'}}};
          return {data:{flags:[{id:81,restaurant_name:'Synthetic Kitchen',restaurant_id:3,status:'open',reason:'Fixture',media_status:'visible',media_id:99}],total:1}};
        }
        throw Error('Unexpected read: '+url);
      },
      post:async(url,body)=>{window.calls.push({method:'post',url,body});if(url.endsWith('/approve-resolution'))return {status:202,data:{code:'money_movement_pending_approval'}};throw Error('Unexpected synthetic write: '+url);}
    };
  `;
  const mocks={
    '../../lib/adminApi':apiMock,
    '../lib/adminActionStepup':`export const collectAdminActionStepup=async(_api,url,_t,body)=>{window.calls.push({method:'challenge',url,body});return {stepupChallengeId:'synthetic-challenge',stepupCode:'000000'};};`,
    '../lib/formatters':`export const adminDateTime=v=>v||'—';`,
  };
  const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`
    import React,{useEffect} from 'react';import{createRoot}from'react-dom/client';import{MemoryRouter,Routes,Route,useNavigate}from'react-router-dom';import{createInstance}from'i18next';import{I18nextProvider}from'react-i18next';
    import Integrity from './src/admin/pages/RestaurantWalletIntegrity';import Case from './src/admin/pages/RestaurantSupportCase';import Queue from './src/admin/pages/RestaurantSupport';import Media from './src/admin/pages/RestaurantMediaFlags';
    const i18n=createInstance();await i18n.init({lng:'en',fallbackLng:'en',resources:{en:{translation:${JSON.stringify(catalog)}}},interpolation:{escapeValue:false}});
    function Probe(){const nav=useNavigate();useEffect(()=>{window.navigate=nav},[nav]);return null}
    window.calls=[];createRoot(document.getElementById('root')).render(<I18nextProvider i18n={i18n}><MemoryRouter initialEntries={['/wallet']}>
      <Probe/><Routes><Route path="/wallet" element={<Integrity/>}/><Route path="/admin/restaurants/support" element={<Queue/>}/><Route path="/admin/restaurants/support/cases/:caseId" element={<Case/>}/><Route path="/media" element={<Media/>}/></Routes></MemoryRouter></I18nextProvider>);
  `},bundle:true,write:false,jsx:'automatic',format:'esm',loader:{'.css':'empty'},plugins:[{name:'admin-fixture',setup(p){
    p.onResolve({filter:/.*/},a=>Object.hasOwn(mocks,a.path)?{path:a.path,namespace:'fixture'}:undefined);
    p.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'js',resolveDir:root}));
  }}]});
  const css=['src/styles/FoodExperience.css','src/styles/AdminRestaurantExperience.css','src/admin/pages/RestaurantAdminOperations.css'].map(file=>fs.readFileSync(path.join(root,file),'utf8')).join('\n');
  const server=http.createServer((req,res)=>{
    if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle.outputFiles[0].contents);}
    else{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0;padding:12px}${css}</style><div id="root"></div><script type="module" src="/app.js"></script>`);}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  try{
    browser=await chromium.launch({headless:true,channel:'chrome'});
    const page=await browser.newPage({viewport:{width:390,height:844}});
    const errors=[];page.on('pageerror',err=>errors.push(err.message));
    const origin=`http://127.0.0.1:${server.address().port}/`;
    await page.route('**/*',route=>route.request().url().startsWith(origin)?route.continue():route.abort());
    await page.goto(origin);
    const restaurant=page.getByLabel(labels.restaurantIdPlaceholder,{exact:true});
    await restaurant.fill('3');
    await page.getByRole('button',{name:labels.runReconciliation,exact:true}).click();
    await page.getByText(/¥125|JPY\s*125/).first().waitFor();
    await page.getByText(/KWD\s*1\.005/).first().waitFor();
    await page.getByText('$2.90',{exact:true}).waitFor();
    // A different restaurant cannot inherit another restaurant's balances,
    // even when the new request fails.
    await restaurant.fill('4');
    assert.equal(await page.getByText('$2.90',{exact:true}).isVisible(),false);
    await page.getByRole('button',{name:labels.runReconciliation,exact:true}).click();
    await page.getByText('Synthetic location forbidden',{exact:true}).waitFor();
    assert.equal(await page.getByText('$2.90',{exact:true}).isVisible(),false);
    // Delayed prior scope is ignored as well.
    await restaurant.fill('5');
    await page.getByRole('button',{name:labels.runReconciliation,exact:true}).click();
    await restaurant.fill('4');
    await page.getByRole('button',{name:labels.runReconciliation,exact:true}).click();
    await page.waitForTimeout(450);
    assert.equal(await page.getByText('$2.90',{exact:true}).isVisible(),false);
    await restaurant.fill('3');
    await page.getByLabel(labels.customerIdPlaceholder,{exact:true}).fill('fixture-customer');
    await page.getByRole('button',{name:labels.runIntegrity,exact:true}).click();
    await page.getByRole('dialog').waitFor();
    assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.url.endsWith('/integrity')).length),0);
    await page.getByRole('dialog').getByRole('button',{name:labels.runIntegrity,exact:true}).click();
    await page.getByText(labels.locked,{exact:false}).waitFor();
    assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.url.endsWith('/integrity')).length),1);

    await page.evaluate(()=>window.navigate('/admin/restaurants/support/cases/7'));
    await page.getByText(/Synthetic case 7/).waitFor();
    await page.getByLabel(support.approvePlaceholder,{exact:true}).selectOption('partial_refund');
    await page.getByLabel(support.amountPlaceholder,{exact:true}).fill('1005');
    await page.getByRole('button',{name:support.approve,exact:true}).click();
    await page.getByRole('dialog').waitFor();
    await page.evaluate(()=>window.navigate('/admin/restaurants/support/cases/8'));
    await page.getByText(/Synthetic case 8/).waitFor();
    assert.equal(await page.getByRole('dialog').count(),0);
    assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.method==='post'||c.method==='challenge').length),0);
    await page.getByLabel(support.approvePlaceholder,{exact:true}).selectOption('partial_refund');
    await page.getByLabel(support.amountPlaceholder,{exact:true}).fill('1005');
    await page.getByRole('button',{name:support.approve,exact:true}).click();
    await page.getByRole('dialog').getByRole('button',{name:support.approve,exact:true}).click();
    await page.getByText(support.resolutionQueued,{exact:true}).waitFor();
    const actions=await page.evaluate(()=>window.calls.filter(c=>c.method==='post'||c.method==='challenge'));
    assert.deepEqual(actions,[
      {method:'challenge',url:'/admin/restaurants/support/cases/8/stepup-challenges/approve-resolution',body:{resolution:'partial_refund',amountCents:1005}},
      {method:'post',url:'/admin/restaurants/support/cases/8/approve-resolution',body:{resolution:'partial_refund',amountCents:1005,stepupChallengeId:'synthetic-challenge',stepupCode:'000000'}}
    ]);
    await page.evaluate(()=>window.navigate('/media'));
    await page.getByText('Synthetic Kitchen',{exact:true}).waitFor();
    await page.getByRole('button',{name:media.dismiss,exact:true}).click();
    await page.getByRole('dialog').waitFor();
    await page.getByRole('dialog').getByRole('button',{name:en.common.cancel,exact:true}).click();
    await page.getByLabel(media.restaurantIdPlaceholder,{exact:true}).fill('4');
    await page.getByText('Synthetic scope forbidden',{exact:true}).waitFor();
    assert.equal(await page.getByText('Synthetic Kitchen',{exact:true}).isVisible(),false);
    assert.equal(await page.getByRole('button',{name:media.dismiss,exact:true}).count(),0);
    assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.method==='post').length),1);
    assert.deepEqual(errors,[]);
  }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
});
