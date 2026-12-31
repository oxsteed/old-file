'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
test('mounted Business Mail preserves draft-only creation and explicit per-item quote selection on a small screen',async()=>{
 const fixture=`
 const stations=[{id:'st-1',name:'Port-au-Prince'}],code='OXB-123456781234123412341234567890AB';
 let box=null,batches=[];
 const base='/parcels/mail/business/1';
 const quote={totalMinor:125,currency:'USD',mailBox:{station:stations[0],quoteHash:'q1'}};
 export default{
 async get(url){
 if(url==='/parcels/mail/business')return {data:{businesses:[{id:1,business_name:'Fixture company'}]}};
 if(url===base+'/box')return {data:{role:'owner',box,stations,recipients:[{id:'who',name:'Sarah Member'}],inbound:[]}};
 if(url===base+'/batches')return {data:{batches}};
 if(url==='/parcels/mail/box')return {data:{stations}};
 throw Error('unexpected read');
 },
 async put(url,body){window.calls.push({url,body});box={code,revision:1,stationId:body.stationId,recipientUserId:body.recipientUserId,accepted:false};return {data:{box}}},
 async post(url,body){
 window.calls.push({url,body});
 if(url===base+'/batches'){batches=[{id:'batch',kind:body.kind,created_at:new Date().toISOString(),items:body.items.map((draft,i)=>({id:'item'+i,ordinal:i+1,draft}))}];return {data:{id:'batch'}}}
 if(url===base+'/items/item0/quote'){batches[0].items[0].quote=quote;return {data:{quote}}}
 if(url===base+'/submit'){batches[0].items[0].completed_at=new Date().toISOString();batches[0].items[0].tracking_code='TRACK1';return {data:{results:[{id:'item0',status:'submitted'}]}}}
 throw Error('unexpected post');
 }
 };`;
 const mocks={'../../api/axios':fixture,'../../context/AuthContext':"export const useAuth=()=>({user:{id:'owner'}})",'../../components/SectionLoadError':"export default ({onRetry})=><button onClick={onRetry}>Retry</button>"};
 const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`import React from 'react';import {createRoot} from 'react-dom/client';import i18n from 'i18next';import {initReactI18next} from 'react-i18next';import Business from './src/pages/oxsteed-mail/MailBusiness.jsx';i18n.use(initReactI18next).init({resources:window.resources,lng:'en',fallbackLng:'en'}).then(()=>createRoot(document.getElementById('root')).render(<Business/>));`},bundle:true,write:false,format:'esm',jsx:'automatic',plugins:[{name:'fixture',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'fixture'}:undefined);b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));b.onLoad({filter:/\.css$/},()=>({contents:'',loader:'js'}));}}]});
 const en=JSON.parse(fs.readFileSync(path.join(root,'src/locales/en.json'),'utf8'));
 const m=en.mailBusiness||JSON.parse(fs.readFileSync(process.env.MAIL_BUSINESS_TEST_LOCALE,'utf8'));
 const css=fs.readFileSync(path.join(root,'src/pages/oxsteed-mail/MailBusiness.css'),'utf8');
 const server=http.createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');return res.end(bundle.outputFiles[0].contents);}res.setHeader('Content-Type','text/html;charset=utf-8');res.end(`<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body><div id="root"></div><script>window.calls=[];window.resources=${JSON.stringify({en:{translation:{mailBusiness:m,oxsteedParcels:en.oxsteedParcels,common:en.common}}}).replace(/</g,'\\u003c')};</script><script type="module" src="/app.js"></script></body></html>`);});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 try{
 browser=await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']}:{channel:'chrome',headless:true});const page=await browser.newPage({viewport:{width:320,height:720}});page.setDefaultTimeout(10000);
 const origin='http://127.0.0.1:'+server.address().port;await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
 await page.goto(origin);await page.getByRole('heading',{name:m.title}).waitFor();await page.getByLabel(m.business,{exact:true}).selectOption('1');
 await page.getByLabel(m.station,{exact:true}).selectOption('st-1');await page.getByLabel(m.recipient,{exact:true}).selectOption('who');await page.getByRole('button',{name:m.saveAddress}).click();
 await page.getByText(m.pendingRecipient,{exact:false}).waitFor();
 await page.getByLabel(m.destination,{exact:true}).fill('OXB-123456781234123412341234567890AB');
 await page.getByLabel(m.origin,{exact:true}).selectOption('st-1');
 await page.getByLabel(m.weight,{exact:true}).fill('100');
 await page.getByRole('button',{name:m.saveDrafts,exact:true}).click();await page.getByText(m.draftsCreated,{exact:true}).waitFor();
 assert.equal((await page.evaluate(()=>window.calls.filter(c=>c.url.endsWith('/submit')))).length,0);
 await page.getByRole('button',{name:m.quote,exact:true}).click();await page.getByLabel(m.approveItem,{exact:true}).check();
 const submit=page.getByRole('button',{name:m.submitSelected.replace('{{number}}','1'),exact:true});
 assert.equal(await submit.isDisabled(),true);await page.getByLabel(m.attest,{exact:true}).check();await submit.click();
 await page.getByText('TRACK1',{exact:false}).waitFor();
 const call=(await page.evaluate(()=>window.calls.filter(c=>c.url.endsWith('/submit'))))[0];
 assert.deepEqual(call.body.approvals,[{itemId:'item0',confirmed:true,prohibitedAttested:true,totalMinor:125,currency:'USD',quoteHash:'q1'}]);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
});
