// Real routed statement and credit receipt components; global chrome and
// unrelated annotation panels stubbed. No production requests or downloads.
const test=require('node:test');const assert=require('node:assert/strict');
const path=require('node:path');const fs=require('node:fs');const os=require('node:os');
const {build}=require('esbuild');const {chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
const catalogs=Object.fromEntries(['en','ar','fr'].map(l=>[l,{credit:require(`../src/i18n/locales/${l}/credit.json`),statements:require(`../src/i18n/locales/${l}/statements.json`)}]));
const captures=process.env.STATEMENT_DETAIL_ARTIFACT_DIR||fs.mkdtempSync(path.join(os.tmpdir(),'statement-detail-acceptance-'));
const fixture=`import React from 'react';import {createRoot} from 'react-dom/client';import {BrowserRouter,Routes,Route,useNavigate} from 'react-router-dom';
import i18n from 'i18next';import {initReactI18next} from 'react-i18next';
import Accessible from './src/pages/food/StatementAccessibleView';import Entry from './src/pages/food/StatementTransactionView';import Receipt from './src/pages/food/OxsteedCreditTransactionPage';
function Host(){window.navigate=useNavigate();return <Routes><Route path="/statements/:documentId/accessible" element={<Accessible/>}/><Route path="/statements/:documentId/entries/:entryId" element={<Entry/>}/><Route path="/oxsteed-credit/transactions/:transactionId" element={<Receipt/>}/></Routes>}
i18n.use(initReactI18next).init({lng:'en',fallbackLng:'en',resources:window.catalogs,interpolation:{escapeValue:false}}).then(()=>{window.i18n=i18n;createRoot(document.getElementById('root')).render(<BrowserRouter><Host/></BrowserRouter>)});`;
const mocks={
  '../../context/AuthContext':`import {useState,useEffect}from'react';import{advanceAuthEpoch}from'./src/api/authSessionEpoch';export function useAuth(){const[user,set]=useState(window.fixtureViewer||{id:'synthetic-owner'});useEffect(()=>{window.switchReceiptActor=next=>{advanceAuthEpoch();window.fixtureViewer=next;set(next);};},[]);return{user};}`,
  '../../components/Navbar':'export default ()=>null;', '../../components/Footer':'export default ()=>null;', '../../components/PageMeta':'export default ()=>null;',
  '../../components/statements/EntryNotes':'export default ()=>null;', '../../components/statements/EntryAnnotations':'export default ()=>null;',
  '../../api/axios':'export default {get:(...args)=>window.fixtureCall("csv",args)};',
  '../../api/creditStatements':`export const getStatementHtml=(...args)=>window.fixtureCall('html',args),downloadStatementRendition=(...args)=>window.fixtureCall('pdf',args),downloadCreditStatement=(...args)=>window.fixtureCall('csv',args);`,
  '../../api/statementInvestigation':`export const getStatementEntry=(...args)=>window.fixtureCall('entry',args),createStatementCase=(...args)=>window.fixtureCall('report',args);`,
  '../../api/oxsteedCredit':`export const getOxsteedCreditTransaction=(...args)=>window.fixtureCall('receipt',args), listOxsteedCreditDisputes=async()=>[];`,
  '../../api/statementCases':`export const getSupportTicket=async()=>null,replyToSupportTicket=async()=>null,listDisputeMessages=async()=>({messages:[...window.disputeMessages.values()]}),postDisputeMessage=async(id,payload)=>{window.disputeCalls.push({id,payload});if(!window.disputeMessages.has(payload.idempotencyKey)){window.disputeMessages.set(payload.idempotencyKey,{id:'synthetic-reply',message:payload.message,senderRole:'customer',createdAt:'2026-12-25'});throw Error('synthetic acknowledgement lost');}return {replayed:true};};`,
  'react-hot-toast':'export default {error:()=>{}};',
};
const api=`window.calls=[];window.pending=[];window.disputeMessages=new Map();window.disputeCalls=[];window.prints=0;window.print=()=>window.prints++;
window.fixtureCall=(kind,args)=>{window.calls.push({kind,args});return new Promise((resolve,reject)=>window.pending.push({kind,args,resolve,reject,actor:window.fixtureViewer?.id}));};
window.respond=(kind,id,mode='success')=>{const i=window.pending.findIndex(p=>p.kind===kind&&p.args[0]===id);if(i<0)throw Error('Missing pending '+kind+' '+id);const p=window.pending.splice(i,1)[0];if(mode==='error'){p.reject(new Error('Synthetic unavailable'));return;}if(kind==='html'){p.resolve('<html><body><h1>'+id+'-'+p.args[1]+'</h1></body></html>');return;}if(kind==='pdf'){p.resolve({data:new Blob(['%PDF-synthetic'],{type:'application/pdf'}),headers:{'content-type':'application/pdf'}});return;}if(kind==='csv'){p.resolve({data:new Blob(['sample'],{type:'text/csv'}),headers:{'content-type':'text/csv'}});return;}if(kind==='entry'){p.resolve({documentId:id,product:'restaurant',period:{from:'2026-12-01',to:'2026-12-25'},currencyCode:'JPY',statement:{postedAt:'2026-12-25T10:00:00Z',type:'purchase',description:'Fixture entry '+p.args[1],debitCents:1200,creditCents:0,balanceAfterCents:2499,currencyCode:'JPY',caseSupport:'credit_disputes',journalId:'a-long-journal-reference-12345678901234567890',journalEntryId:p.args[1]},live:{status:'posted'},related:{status:'unavailable'},cases:id==='doc-entry-e'?[{caseId:'case-e',status:'open',openedAt:'2026-12-25'}]:[]});return;}if(kind==='receipt'){p.resolve({id,description:'Fixture receipt '+id+(p.actor?' '+p.actor:''),amountCents:1234,balanceAfterCents:id==='receipt-b'?null:5000,direction:'debit',transactionType:'purchase',currencyCode:p.args[1].currencyCode,postedAt:'2026-12-25T10:00:00Z',referenceId:'receipt-reference-abcdefghijklmnopqrstuvwxyz'});return;}if(kind==='report'){p.resolve({replayed:false});return;}};`;

test('accessible renditions cancel old documents and languages; entry drafts and receipts cannot leak across route scope', {timeout:120000},async()=>{
  const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:fixture},bundle:true,write:false,outfile:'app.js',jsx:'automatic',plugins:[{name:'statement-scope',setup(b){b.onResolve({filter:/.*/},a=>Object.hasOwn(mocks,a.path==='../../hooks/useAuth'?'../../context/AuthContext':a.path)?{path:a.path==='../../hooks/useAuth'?'../../context/AuthContext':a.path,namespace:'fixture'}:undefined);b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
  const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
  const globals=fs.readFileSync(path.join(root,'src/index.css'),'utf8').replace(/^@(?:import|config).*$/gm,'');
  const html=`<!doctype html><html lang="en" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${globals}\n*{box-sizing:border-box}body{margin:0}button,input,select,textarea{font:inherit}${css}</style></head><body><div id="root"></div><script>window.catalogs=${JSON.stringify(catalogs).replace(/</g,'\\u003c')};${api}</script><script src="/app.js"></script></body></html>`;
  const browser=await chromium.launch({...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'}),headless:true});fs.mkdirSync(captures,{recursive:true});
  try{
    const page=await browser.newPage({viewport:{width:1280,height:900},acceptDownloads:true});let downloads=0;const errors=[],unexpected=[];page.on('pageerror',e=>errors.push(e.message));page.on('download',()=>downloads++);
    await page.route('**/*',route=>{const url=new URL(route.request().url());if(url.origin!=='http://statement-review.test'){unexpected.push(url.origin+url.pathname);return route.abort();}return route.fulfill(url.pathname==='/app.js'?{contentType:'text/javascript',body:js}:{contentType:'text/html',body:html});});
    const base='http://statement-review.test';
    const accessible=(id,query='product=restaurant&restaurantId=7&from=2026-12-01&to=2026-12-25&currencyCode=JPY')=>`/statements/${id}/accessible?${query}`;
    await page.goto(base+accessible('doc-a'));const p=page.locator('.statement-accessible-page');await p.waitFor();
    const respond=async(kind,id,mode='success')=>{await page.waitForFunction(({kind,id})=>window.pending.some(p=>p.kind===kind&&p.args[0]===id),{kind,id});await page.evaluate(({kind,id,mode})=>window.respond(kind,id,mode),{kind,id,mode});};
    const navigate=async url=>page.evaluate(url=>window.navigate(url),url);
    const variants=async(name,locator)=>{for(const [width,lang,theme,size] of [[1280,'en','light',16],[390,'en','light',16],[320,'ar','dark',20],[390,'fr','dark',20]]){await page.setViewportSize({width,height:900});await page.evaluate(async({lang,theme,size})=>{document.documentElement.lang=lang;document.documentElement.dir=lang==='ar'?'rtl':'ltr';document.documentElement.className=theme==='dark'?'dark':'';document.documentElement.dataset.theme=theme;document.documentElement.style.fontSize=size+'px';await window.i18n.changeLanguage(lang);},{lang,theme,size});await locator.waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,`${name} ${width} ${lang} overflows`);await page.screenshot({path:path.join(captures,`${name}-${width}-${lang}-${theme}-${size}.png`),fullPage:true});}await page.evaluate(async()=>{document.documentElement.lang='en';document.documentElement.dir='ltr';document.documentElement.className='';document.documentElement.dataset.theme='light';document.documentElement.style.fontSize='16px';await window.i18n.changeLanguage('en')});};
    await variants('statement-accessible',p);
    await p.locator('#sa-html-title').locator('..').getByRole('button').click();await page.waitForFunction(()=>window.pending.some(p=>p.kind==='html'));
    await p.locator('input[value="ar"]').check();await respond('html','doc-a');assert.equal(await p.locator('iframe').count(),0);
    await p.locator('#sa-html-title').locator('..').getByRole('button').click();await respond('html','doc-a');await p.frameLocator('iframe').getByRole('heading',{name:'doc-a-ar'}).waitFor();
    await p.locator('#sa-pdf-title').locator('..').getByRole('button').click();await page.waitForFunction(()=>window.pending.some(p=>p.kind==='pdf'));
    await navigate(accessible('doc-b'));await p.waitFor();assert.equal(await p.locator('iframe').count(),0);await respond('pdf','doc-a');assert.equal(downloads,0);
    await p.locator('#sa-html-title').locator('..').getByRole('button').click();await respond('html','doc-b');await p.frameLocator('iframe').getByRole('heading',{name:'doc-b-en'}).waitFor();
    await navigate(accessible('doc-b','product=restaurant&restaurantId=7&from=2026-12-01&to=2026-12-25&currencyCode=JPY&version=amendment'));await p.locator('#sa-csv-title').locator('..').getByRole('button').waitFor();assert.equal(await p.locator('#sa-csv-title').locator('..').getByRole('button').isDisabled(),true);assert.equal(await p.locator('iframe').count(),0);

    await navigate('/statements/doc-entry-a/entries/entry-a');await page.locator('.stv-page .stv-state[role=status]').waitFor();await navigate('/statements/doc-entry-b/entries/entry-b');await respond('entry','doc-entry-b');await page.getByText('Fixture entry entry-b',{exact:true}).waitFor();await respond('entry','doc-entry-a');assert.equal(await page.getByText('Fixture entry entry-a',{exact:true}).count(),0);
    const entry=page.locator('.stv-page');assert.match(await entry.locator('.stv-amount').innerText(),/1,200/);
    await variants('statement-entry',entry.getByText('Fixture entry entry-b',{exact:true}));
    await entry.getByRole('button',{name:catalogs.en.credit.statementInvestigation.reportIssue,exact:true}).click();await entry.locator('textarea').fill('Only this entry');
    await navigate('/statements/doc-entry-c/entries/entry-c');await respond('entry','doc-entry-c');await page.getByText('Fixture entry entry-c',{exact:true}).waitFor();assert.equal(await entry.locator('textarea').count(),0);await entry.getByRole('button',{name:catalogs.en.credit.statementInvestigation.reportIssue,exact:true}).click();assert.equal(await entry.locator('textarea').inputValue(),'');
    await navigate('/statements/doc-entry-d/entries/entry-d');await respond('entry','doc-entry-d','error');await entry.getByRole('alert').waitFor();assert.equal(await entry.getByText('Fixture entry entry-c',{exact:true}).count(),0);
    await entry.getByRole('button',{name:catalogs.en.credit.statementInvestigation.retry,exact:true}).click();await respond('entry','doc-entry-d');await entry.getByText('Fixture entry entry-d',{exact:true}).waitFor();

    await navigate('/statements/doc-entry-e/entries/entry-e'); await respond('entry','doc-entry-e');
    const openCase = entry.getByRole('button',{name:catalogs.en.credit.statementInvestigation.viewRelated,exact:true});
    await openCase.click();
    const followup=entry.locator('.stc-followup');await followup.locator('textarea').first().fill('Synthetic evidence message');
    await followup.locator('form button[type="submit"]').click();await followup.getByRole('alert').waitFor();
    await openCase.click();await openCase.click();
    assert.equal(await followup.locator('textarea').first().inputValue(),'Synthetic evidence message');
    await followup.locator('form button[type="submit"]').click();
    await page.waitForFunction(()=>window.disputeCalls.length===2);
    const proof=await page.evaluate(()=>({calls:window.disputeCalls,messages:window.disputeMessages.size}));
    assert.equal(proof.messages,1);assert.equal(proof.calls[0].id,'case-e');assert.equal(proof.calls[0].payload.idempotencyKey,proof.calls[1].payload.idempotencyKey);

    await navigate('/oxsteed-credit/transactions/receipt-a?currency=JPY');const receipt=page.locator('.cc-transaction');await receipt.waitFor();const print=receipt.locator('.ox-credit-print-button');assert.equal(await print.isDisabled(),true);
    await navigate('/oxsteed-credit/transactions/receipt-b?currency=KWD');await respond('receipt','receipt-b');await receipt.getByText('Fixture receipt receipt-b',{exact:true}).waitFor();assert.match(await receipt.locator('.ox-credit-receipt-top strong').innerText(),/-.*1\.234/);assert.equal(await receipt.locator('.ox-credit-receipt-top strong bdi').getAttribute('dir'),'ltr');assert.ok((await receipt.locator('.ox-credit-receipt-grid').innerText()).includes('—'),'unrecorded balance must not become zero');await respond('receipt','receipt-a');assert.equal(await receipt.getByText('Fixture receipt receipt-a',{exact:true}).count(),0);
    await variants('credit-receipt',receipt.getByText('Fixture receipt receipt-b',{exact:true}));
    await print.click();assert.equal(await page.evaluate(()=>window.prints),1);
    await navigate('/oxsteed-credit/transactions/receipt-c?currency=USD');assert.equal(await print.isDisabled(),true);await respond('receipt','receipt-c','error');await receipt.getByRole('alert').waitFor();assert.equal(await print.isDisabled(),true);assert.equal(await receipt.locator('.ox-credit-receipt-card').count(),0);
    await navigate('/oxsteed-credit/transactions/receipt-shared?currency=USD');
    await page.waitForFunction(()=>window.pending.some(p=>p.kind==='receipt'&&p.args[0]==='receipt-shared'));
    await page.evaluate(()=>window.switchReceiptActor({id:'successor',role:'customer'}));
    await page.waitForFunction(()=>window.pending.some(p=>p.kind==='receipt'&&p.actor==='successor'));
    // Old response is delivered first, despite the same transaction path.
    await respond('receipt','receipt-shared');
    assert.equal(await receipt.getByText('Fixture receipt receipt-shared',{exact:true}).count(),0);
    assert.equal(await print.isDisabled(),true);
    await respond('receipt','receipt-shared');
    await receipt.getByText('Fixture receipt receipt-shared successor',{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.kind==='report').length),0);assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);console.log('Statement detail captures:',captures);
  }finally{await browser.close();}
});
