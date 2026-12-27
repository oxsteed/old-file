// Actual customer support page components, with only authentication,
// translation and network edges mocked. No real orders or case writes.
const assert = require('node:assert/strict');
const test = require('node:test');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const http = require('node:http');
const { build } = require('esbuild');
const postcss = require('postcss');
const tailwind = require('@tailwindcss/postcss');
const { chromium } = require('playwright-core');
const root = path.resolve(__dirname, '..');
const directory = process.env.SUPPORT_ACCEPTANCE_SCREENSHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'oxsteed-customer-support-'));
const actor = 'fixture-customer';
const otherActor = 'fixture-other';
const orders = [
  { id: 77, restaurant_id: 5, restaurant_name: 'Harbor Kitchen', created_at: '2026-12-10T12:00:00Z', customer_id: actor },
  { id: 78, restaurant_id: 8, restaurant_name: 'Garden Table — ' + 'longrestaurantname'.repeat(8), created_at: '2026-12-12T12:00:00Z', customer_id: actor },
];
const records = [
  { id: 9001, customer_user_id: actor, order_id: 77, restaurant_id: 5, restaurant_name: 'Harbor Kitchen', public_case_number: 'RS-9001', issue_type: 'missing_item', title: 'missing item', description: 'Synthetic missing side', status: 'resolution_offered', final_resolution: 'replacement_item', resolution_amount_cents: 500, currency_code: 'JPY', priority: 'normal', created_at: '2026-12-15T00:00:00Z' },
  { id: 9002, customer_user_id: actor, order_id: 78, restaurant_id: 8, restaurant_name: 'Garden Table', public_case_number: 'RS-9002', issue_type: 'payment_problem', title: 'Payment help', description: 'Synthetic payment question', status: 'resolved', priority: 'high', created_at: '2026-12-14T00:00:00Z' },
];
const fixture = `
import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Routes, Route, useNavigate } from 'react-router-dom';
import Cases from './src/pages/RestaurantSupportCases';
import Detail from './src/pages/RestaurantSupportCasePage';
import {advanceAuthEpoch} from './src/api/authSessionEpoch';
function Navigation() {
  const navigate = useNavigate();
  useEffect(() => { window.fixtureNavigate = navigate; }, [navigate]);
  return null;
}
function App() {
  const [user,setUser] = useState({ id: window.actor });
  useEffect(() => { window.switchUser = (id) => { advanceAuthEpoch(); window.actor=id; setUser({id}); }; }, []);
  window.fixtureUser = user;
  return <MemoryRouter initialEntries={[location.pathname+location.search]}><Navigation/><Routes>
    <Route path="/restaurants/support/cases" element={<Cases/>}/>
    <Route path="/restaurants/support/cases/:caseId" element={<Detail/>}/>
    <Route path="/orders" element={<h1>Orders route</h1>}/>
    <Route path="/food/orders/:id" element={<h1>Order route</h1>}/>
  </Routes></MemoryRouter>;
}
createRoot(document.getElementById('root')).render(<App/>);`;
const mocks = {
  'react-i18next': 'export const useTranslation = () => ({t:window.t,i18n:{resolvedLanguage:document.documentElement.lang}});',
  '../hooks/useAuth': 'export const useAuth = () => ({user:window.fixtureUser});',
  '../api/axios': 'export default {get:(url,config) => window.apiGet(url,config), post:(url,body,config) => window.apiPost(url,body,config)};',
  '../api/food': 'export const listMyFoodOrders=(params)=>window.apiGet("/food/my/orders",{params}).then(r=>r.data); export const getFoodOrder=id=>window.apiGet("/food/orders/"+id).then(r=>r.data.order);',
  '../components/PageMeta': 'export default () => null;',
};
const stateScript = `
window.actor = ${JSON.stringify(actor)};
window.orders = ${JSON.stringify(orders)};
window.records = ${JSON.stringify(records)};
window.posts=[];window.reads=[];window.failures={};window.deferred={};window.foreignReplay=false;window.attachmentFixtures={};window.savedAttachments=[];
const realCreateObjectURL=URL.createObjectURL.bind(URL);
URL.createObjectURL=blob=>{window.lastAttachmentBlob=blob;return realCreateObjectURL(blob);};
const realClick=HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click=function(){if(this.href.startsWith('blob:')){window.savedAttachments.push({name:this.download,size:window.lastAttachmentBlob.size});return;}return realClick.call(this);};
window.t = (key, options={}) => {
  const value=key.split('.').reduce((node,part)=>node?.[part],window.catalog) || key;
  return typeof value==='string'?value.replace(/{{\\s*([\\w.]+)\\s*}}/g,(_,name)=>String(options[name]??'')):key;
};
const respond = async (url) => {
  if (window.failures[url]>0) { window.failures[url]--; throw new Error('Synthetic read failure'); }
  if (window.deferred[url]) await new Promise(resolve=>window.deferred[url]=resolve);
};
window.apiGet=async(url,config={})=>{
  const actorAtRead=window.actor;
  window.reads.push({url,params:config.params,actor:actorAtRead,responseType:config.responseType});
  await respond(url);
  if(url==='/food/my/orders') return {data:{orders:window.orders.filter(o=>o.customer_id===actorAtRead),total:window.orders.length}};
  if(url==='/food/orders/79') return {data:{order:{id:79,restaurant_id:11,restaurant_name:'Older Cafe',customer_id:actorAtRead,created_at:'2025-10-01T12:00:00Z'}}};
  if(url==='/food/orders/80') return {data:{order:{id:80,restaurant_id:11,restaurant_name:'Staff only order',customer_id:'different-customer'}}};
  if(url==='/restaurants/support/cases/my'){
    const rows=window.records.filter(r=>r.customer_user_id===actorAtRead);
    return {data:{cases:rows,total:rows.length}};
  }
  const download=url.match(/\\/restaurants\\/support\\/cases\\/(\\d+)\\/attachments\\/(\\d+)\\/download$/);
  if(download){
    const record=window.records.find(r=>r.id===Number(download[1])&&r.customer_user_id===actorAtRead);
    if(!record||config.responseType!=='blob')throw Error('Invalid download');
    const attachment=(window.attachmentFixtures[download[1]]||[]).find(a=>a.id===Number(download[2])&&a.download_authenticated);
    if(!attachment)throw Error('Attachment unavailable');
    return {data:new Blob([new Uint8Array(attachment.file_size)],{type:'application/octet-stream'})};
  }
  const match=url.match(/\\/restaurants\\/support\\/cases\\/(\\d+)$/);
  if(match){
    const record=window.records.find(r=>r.id===Number(match[1])&&r.customer_user_id===actorAtRead);
    if(!record) throw Error('Not found');
    return {data:{case:record,messages:[{id:1,sender_type:'customer',message:record.description,created_at:record.created_at}],attachments:window.attachmentFixtures[match[1]]||[],events:[]}};
  }
  throw Error('Unexpected GET '+url);
};
window.apiPost=async(url,body,config={})=>{
  const actorAtWrite=window.actor;
  window.posts.push({url,body:body instanceof FormData?{attachment:true}:body,headers:config.headers,actor:actorAtWrite});
  await respond(url);
  if(url==='/restaurants/support/cases'){
    const record={id:9010,customer_user_id:window.foreignReplay?'different-customer':actorAtWrite,order_id:body.orderId??null,restaurant_id:body.restaurantId??11,issue_type:body.issueType,description:body.description,requested_resolution:body.requestedResolution??null,status:'new'};
    return {data:{case:record}};
  }
  if(/\\/(accept-resolution|reopen)$/.test(url)){
    const id=Number(url.split('/').at(-2));
    const record=window.records.find(r=>r.id===id&&r.customer_user_id===actorAtWrite);
    if(!record) throw Error('Not found');
    record.status=url.endsWith('/reopen')?'reopened':'resolved';
    return {data:{case:record}};
  }
  if(/\\/(messages|attachments)$/.test(url)) return {data:{}};
  throw Error('Unexpected POST '+url);
};`;
const catalog = lang => {
  const all=require(path.join(root,'src/locales',lang+'.json'));
  return Object.fromEntries(['restaurantSupport','support','orders','common','tenantIdentity'].filter(k=>all[k]).map(k=>[k,all[k]]));
};
let server,browser,url;
test.before(async () => {
  fs.mkdirSync(directory,{recursive:true});
  const bundle=await build({
    stdin:{resolveDir:root,loader:'jsx',contents:fixture},bundle:true,write:false,outfile:'app.js',jsx:'automatic',
    loader:{'.svg':'dataurl','.png':'dataurl','.webp':'dataurl'},
    plugins:[{name:'customer-support-fixtures',setup(builder){
      builder.onResolve({filter:/.*/},({path:target})=>Object.hasOwn(mocks,target)?{path:target,namespace:'fixture'}:undefined);
      builder.onLoad({filter:/.*/,namespace:'fixture'},({path:target})=>({contents:mocks[target],loader:'jsx',resolveDir:root}));
    }}],
  });
  const script=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text;
  const css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
  const index=path.join(root,'src/index.css');
  const base=(await postcss([tailwind({base:root})]).process(fs.readFileSync(index,'utf8'),{from:index})).css;
  server=http.createServer((req,res)=>{
    const target=new URL(req.url,'http://localhost');
    if(target.pathname==='/app.js'){res.setHeader('Content-Type','text/javascript');return res.end(script);}
    if(target.pathname==='/app.css'){res.setHeader('Content-Type','text/css');return res.end(base+'\n'+css);}
    if(target.pathname.startsWith('/api/')){res.statusCode=500;return res.end('Unexpected real API');}
    const lang=target.searchParams.get('lang')==='ar'?'ar':'en';
    const mode=target.searchParams.get('theme')==='dark'?'dark':'light';
    const size=target.searchParams.get('large')?'20px':'16px';
    res.setHeader('Content-Type','text/html; charset=utf-8');
    res.end(`<!doctype html><html lang="${lang}" dir="${lang==='ar'?'rtl':'ltr'}" data-theme="${mode}" class="${mode}" style="font-size:${size}"><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script>window.catalog=${JSON.stringify(catalog(lang)).replace(/</g,'\\u003c')};${stateScript}</script><script src="/app.js"></script></body></html>`);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  url='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch({channel:'chrome',headless:true});
  console.log('Screenshots:',directory);
});
test.after(async()=>{await browser?.close();await new Promise(resolve=>server?.close(resolve));});
async function pageFor(t,{width=390,lang='en',theme='light',large=false,route='/restaurants/support/cases'}={}){
  const page=await browser.newPage({viewport:{width,height:844}});
  const errors=[];
  page.setDefaultTimeout(8000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>route.request().url().startsWith(url)&&!route.request().url().includes('/api/')?route.continue():route.abort());
  t.after(async()=>{assert.deepEqual(errors,[]);await page.close();});
  const target=new URL(url+route);target.searchParams.set('lang',lang);target.searchParams.set('theme',theme);if(large)target.searchParams.set('large','1');
  await page.goto(target.href);
  await page.waitForFunction(()=>typeof window.fixtureNavigate==='function');
  return page;
}
async function noOverflow(page){
  const sizes=await page.evaluate(()=>({viewport:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));
  assert.ok(sizes.scroll<=sizes.viewport+1,JSON.stringify(sizes));
}
const en=catalog('en').restaurantSupport;
async function selectOrder(page,id='77'){
  await page.getByRole('radio',{name:en.subject_order,exact:true}).check();
  await page.getByLabel(en.recentOrders,{exact:true}).selectOption(id);
}
async function fillIssue(page,text){
  await page.getByLabel(en.issueType,{exact:true}).selectOption('missing_item');
  await page.getByLabel(en.requestedResolution,{exact:true}).selectOption('replacement_item');
  await page.getByLabel(en.description,{exact:true}).fill(text);
}
async function posts(page){return page.evaluate(()=>window.posts);}

test('normal order choice, precise pairing and stable create retry, then a new draft', {timeout:60_000},async t=>{
  const page=await pageFor(t,{width:1280});
  await selectOrder(page,'78');
  await fillIssue(page,'Synthetic missing item');
  await page.evaluate(()=>window.failures['/restaurants/support/cases']=1);
  await page.getByRole('button',{name:en.create,exact:true}).click();
  await page.getByText(en.createFailed,{exact:true}).waitFor();
  await page.getByRole('button',{name:en.create,exact:true}).click();
  await page.getByText(en.viewCase,{exact:true}).waitFor();
  const writes=await posts(page);
  assert.equal(writes.length,2);
  assert.deepEqual(writes[0].body,{orderId:78,restaurantId:8,issueType:'missing_item',requestedResolution:'replacement_item',description:'Synthetic missing item'});
  assert.equal(writes[0].headers['Idempotency-Key'],writes[1].headers['Idempotency-Key']);
  await fillIssue(page,'Different synthetic issue');
  await page.getByRole('button',{name:en.create,exact:true}).click();
  await page.waitForFunction(()=>window.posts.length===3);
  assert.notEqual((await posts(page))[2].headers['Idempotency-Key'],writes[0].headers['Idempotency-Key']);
  await page.getByText(en.viewCase,{exact:true}).waitFor();
  await noOverflow(page);await page.screenshot({path:path.join(directory,'desktop-list.png'),fullPage:true});
});

test('older order-only deep link verifies exact personal order; mismatched restaurant and staff order fail closed', {timeout:60_000},async t=>{
  const page=await pageFor(t,{route:'/restaurants/support/cases?orderId=79'});
  await page.getByText(/Older Cafe.*79/).last().waitFor();
  await fillIssue(page,'Older order');
  await page.getByRole('button',{name:en.create,exact:true}).click();
  await page.getByText(en.viewCase,{exact:true}).waitFor();
  assert.deepEqual((await posts(page))[0].body,{orderId:79,restaurantId:11,issueType:'missing_item',requestedResolution:'replacement_item',description:'Older order'});
  await page.evaluate(()=>window.fixtureNavigate('/restaurants/support/cases?orderId=77&restaurantId=8'));
  await page.getByText(en.linkUnavailable,{exact:true}).waitFor();
  await fillIssue(page,'Wrong pair');
  assert.equal(await page.getByRole('button',{name:en.create,exact:true}).isDisabled(),true);
  await page.evaluate(()=>window.fixtureNavigate('/restaurants/support/cases?orderId=80'));
  await page.getByText(en.linkUnavailable,{exact:true}).waitFor();
  assert.equal(await page.getByText(/Staff only order/).count(),0);
  assert.equal(await page.getByRole('button',{name:en.create,exact:true}).isDisabled(),true);
  assert.equal((await posts(page)).length,1);
});

test('manual general restaurant and order-only fallback, errors independent of list, deep-link draft reset', {timeout:60_000},async t=>{
  const page=await pageFor(t);
  await page.locator('.restaurant-support-record').first().waitFor();
  await page.evaluate(()=>{
    window.failures['/food/my/orders']=1;window.failures['/restaurants/support/cases/my']=1;
    window.fixtureNavigate('/restaurants/support/cases?restaurantId=12');
  });
  await page.getByText(en.ordersFailed,{exact:true}).waitFor();
  await page.getByText(en.loadFailed,{exact:true}).waitFor();
  assert.equal(await page.locator('.restaurant-support-record').count(),0);
  assert.equal(await page.getByText(en.empty,{exact:true}).count(),0);
  await page.getByRole('button',{name:catalog('en').common.retry,exact:true}).first().click();
  await page.getByLabel(en.recentRestaurants,{exact:true}).waitFor();
  await page.getByRole('button',{name:catalog('en').common.retry,exact:true}).last().click();
  await page.locator('.restaurant-support-record').first().waitFor();
  await fillIssue(page,'General restaurant');
  await page.getByRole('button',{name:en.create,exact:true}).click();
  await page.getByText(en.viewCase,{exact:true}).waitFor();
  assert.deepEqual((await posts(page))[0].body,{restaurantId:12,issueType:'missing_item',requestedResolution:'replacement_item',description:'General restaurant'});
  await page.getByRole('radio',{name:en.subject_order,exact:true}).check();
  await page.getByRole('button',{name:en.enterReference,exact:true}).click();
  await page.getByLabel(en.orderId,{exact:true}).fill('79');
  await fillIssue(page,'Manual order');
  await page.getByRole('button',{name:en.create,exact:true}).click();
  await page.getByText(en.viewCase,{exact:true}).waitFor();
  assert.deepEqual((await posts(page))[1].body,{orderId:79,issueType:'missing_item',requestedResolution:'replacement_item',description:'Manual order'});
  await page.getByLabel(en.description,{exact:true}).fill('Draft belongs here');
  await page.evaluate(()=>window.fixtureNavigate('/restaurants/support/cases?restaurantId=5'));
  await page.getByLabel(en.description,{exact:true}).waitFor();
  assert.equal(await page.getByLabel(en.description,{exact:true}).inputValue(),'');
});

test('detail reply idempotency and stale route/account isolation; no old attachment after navigation', {timeout:60_000},async t=>{
  const page=await pageFor(t,{route:'/restaurants/support/cases/9001',width:390});
  const support=catalog('en').support;
  await page.getByRole('heading',{name:en.labels.issue.missing_item,exact:true}).waitFor();
  assert.equal(await page.getByText(en.labels.status.resolution_offered,{exact:true}).count(),2);
  assert.match(await page.locator('.restaurant-support-panel').filter({hasText:en.caseActions}).innerText(),/500/);
  await page.getByLabel(support.replyPlaceholder,{exact:true}).fill('Synthetic reply');
  await page.evaluate(()=>window.failures['/restaurants/support/cases/9001/messages']=1);
  await page.getByRole('button',{name:support.saveUpdate,exact:true}).click();
  await page.getByText(support.replyError,{exact:true}).first().waitFor();
  await page.getByRole('button',{name:catalog('en').common.retry,exact:true}).click();
  await page.waitForFunction(()=>window.posts.length===2);
  await page.getByLabel(support.replyPlaceholder,{exact:true}).waitFor();
  const writes=await posts(page);assert.equal(writes[0].body.clientMessageId,writes[1].body.clientMessageId);
  await page.getByLabel(support.replyPlaceholder,{exact:true}).fill('Pending old reply');
  await page.locator('input[type=file]').setInputFiles({name:'proof.pdf',mimeType:'application/pdf',buffer:Buffer.from('synthetic')});
  await page.evaluate(()=>window.deferred['/restaurants/support/cases/9001/messages']=true);
  await page.getByRole('button',{name:support.saveUpdate,exact:true}).click();
  await page.waitForFunction(()=>typeof window.deferred['/restaurants/support/cases/9001/messages']==='function');
  await page.evaluate(()=>window.fixtureNavigate('/restaurants/support/cases/9002'));
  await page.getByRole('heading',{name:'Payment help',exact:true}).waitFor();
  await page.evaluate(()=>window.deferred['/restaurants/support/cases/9001/messages']());
  assert.equal(await page.getByLabel(support.replyPlaceholder,{exact:true}).inputValue(),'');
  await page.waitForTimeout(150);
  assert.equal((await posts(page)).filter(p=>p.url.endsWith('/attachments')).length,0);
  assert.equal(await page.getByText('Synthetic missing side',{exact:true}).count(),0);
  // Reopen keeps the exact current authorized case route.
  await page.getByRole('button',{name:en.reopen,exact:true}).click();
  await page.getByText(en.reopened,{exact:true}).waitFor();
  assert.equal((await posts(page)).at(-1).url,'/restaurants/support/cases/9002/reopen');
  assert.equal(await page.getByRole('button',{name:en.reopen,exact:true}).count(),0);
  // Scope switch to an account with no access: no old action or details.
  await page.evaluate(id=>window.switchUser(id),otherActor);
  await page.getByRole('heading',{name:support.caseUnavailable,exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:en.reopen,exact:true}).count(),0);
});

test('foreign replay is not shown as success; pending create and delayed detail cannot cross scope', {timeout:60_000},async t=>{
  const page=await pageFor(t);
  await selectOrder(page,'77');
  await fillIssue(page,'Synthetic retry scope');
  await page.evaluate(()=>window.foreignReplay=true);
  await page.getByRole('button',{name:en.create,exact:true}).click();
  await page.getByText(en.createFailed,{exact:true}).waitFor();
  assert.equal(await page.getByText(en.viewCase,{exact:true}).count(),0);
  await page.evaluate(()=>{
    window.foreignReplay=false;
    window.deferred['/restaurants/support/cases']=true;
  });
  await page.getByRole('button',{name:en.create,exact:true}).click();
  await page.waitForFunction(()=>typeof window.deferred['/restaurants/support/cases']==='function');
  await page.evaluate(()=>window.fixtureNavigate('/restaurants/support/cases?restaurantId=5'));
  await page.getByLabel(en.description,{exact:true}).waitFor();
  await page.evaluate(()=>window.deferred['/restaurants/support/cases']());
  await page.waitForTimeout(150);
  assert.equal(await page.getByText(en.viewCase,{exact:true}).count(),0);
  assert.equal(await page.getByLabel(en.description,{exact:true}).inputValue(),'');
  const prior=await posts(page);assert.equal(prior[0].headers['Idempotency-Key'],prior[1].headers['Idempotency-Key']);
  // A delayed response for the first case cannot replace the second.
  await page.evaluate(()=>{
    window.deferred['/restaurants/support/cases/9001']=true;
    window.fixtureNavigate('/restaurants/support/cases/9001');
  });
  await page.waitForFunction(()=>typeof window.deferred['/restaurants/support/cases/9001']==='function');
  await page.evaluate(()=>window.fixtureNavigate('/restaurants/support/cases/9002'));
  await page.getByRole('heading',{name:'Payment help',exact:true}).waitFor();
  await page.evaluate(()=>window.deferred['/restaurants/support/cases/9001']());
  await page.waitForTimeout(150);
  assert.equal(await page.getByRole('heading',{name:'Payment help',exact:true}).count(),1);
  assert.equal(await page.getByText('Synthetic missing side',{exact:true}).count(),0);
  assert.equal(await page.getByRole('button',{name:en.acceptResolution,exact:true}).count(),0);
});

test('Arabic RTL loaded and empty layouts at 320/390 with 20px text, desktop detail, keyboard and 44px controls', {timeout:120_000},async t=>{
  for(const width of [320,390,1280]){
    const page=await pageFor(t,{width,lang:'ar',theme:'dark',large:true});
    const ar=catalog('ar').restaurantSupport;
    await page.getByRole('radio',{name:ar.subject_order,exact:true}).check();
    await page.getByLabel(ar.recentOrders,{exact:true}).selectOption('78');
    await page.getByLabel(ar.description,{exact:true}).fill('رسالة اختبار');
    await page.locator('.restaurant-support-record').first().waitFor();
    await noOverflow(page);
    const short=await page.locator('button:visible,select:visible,textarea:visible,.restaurant-support-record:visible,.restaurant-support-choice label:visible').evaluateAll(nodes=>nodes.filter(n=>n.getBoundingClientRect().height<43.5).map(n=>[n.tagName,n.textContent,n.getBoundingClientRect().height]));
    assert.deepEqual(short,[]);
    assert.equal(await page.getByText('missing_item',{exact:true}).count(),0);
    await page.screenshot({path:path.join(directory,`arabic-${width}-list.png`),fullPage:true});
    await page.locator('.restaurant-support-record').first().focus();
    await page.keyboard.press('Enter');
    await page.getByRole('heading',{name:ar.labels.issue.missing_item,exact:true}).waitFor();
    await noOverflow(page);
    await page.screenshot({path:path.join(directory,`arabic-${width}-detail.png`),fullPage:true});
    assert.equal(await page.getByText(ar.labels.resolution.replacement_item,{exact:false}).count()>0,true);
    await page.evaluate(()=>{window.switchUser('empty-customer');window.fixtureNavigate('/restaurants/support/cases');});
    await page.getByText(ar.empty,{exact:true}).waitFor();
    await noOverflow(page);
    await page.screenshot({path:path.join(directory,`arabic-${width}-empty.png`),fullPage:true});
  }
});


test('staged authenticated attachment download exact current case, legacy link unchanged, stale user result ignored', {timeout:60_000},async t=>{
  const page=await pageFor(t,{route:'/restaurants/support/cases'});
  await page.evaluate(()=>{
    window.attachmentFixtures['9001']=[
      {id:9,case_id:9001,file_name:'private-proof.pdf',file_size:12,file_url:null,download_authenticated:true,attachment_type:'proof'},
      {id:10,case_id:9001,file_name:'legacy-proof.pdf',file_url:'https://example.invalid/signed-fixture',attachment_type:'receipt'},
      {id:11,case_id:9001,file_name:'unavailable.pdf',file_url:null,download_authenticated:false,attachment_type:'document'}
    ];
    window.fixtureNavigate('/restaurants/support/cases/9001');
  });
  const common=catalog('en').common;
  await page.getByText('private-proof.pdf',{exact:true}).waitFor();
  assert.equal(await page.getByRole('link',{name:common.open,exact:true}).getAttribute('href'),'https://example.invalid/signed-fixture');
  await page.getByRole('button',{name:catalog('en').support.escalation.downloadAttachment,exact:true}).click();
  await page.waitForFunction(()=>window.savedAttachments.length===1);
  assert.deepEqual(await page.evaluate(()=>window.savedAttachments),[{name:'private-proof.pdf',size:12}]);
  const path='/restaurants/support/cases/9001/attachments/9/download';
  assert.deepEqual(await page.evaluate(path=>window.reads.filter(r=>r.url===path).map(r=>[r.responseType,r.actor]),path),[['blob',actor]]);
  await page.evaluate(path=>{window.deferred[path]=true;},path);
  await page.getByRole('button',{name:catalog('en').support.escalation.downloadAttachment,exact:true}).click();
  await page.waitForFunction(path=>typeof window.deferred[path]==='function',path);
  await page.evaluate(path=>{window.switchUser('different-user');window.deferred[path]();},path);
  await page.waitForFunction(()=>window.fixtureUser.id==='different-user');
  assert.equal(await page.evaluate(()=>window.savedAttachments.length),1);
});
