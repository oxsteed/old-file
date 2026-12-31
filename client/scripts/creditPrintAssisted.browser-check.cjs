'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),path=require('node:path');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
const fixture=`
import React from 'react';import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router-dom';
import Assisted from './src/components/credit/PrintedCreditAssisted';
import './src/components/credit/PrintedCredit.css';
window.role='operator';window.language='en';window.changed=0;
const root=createRoot(document.getElementById('root'));
window.switchRole=(role,language='en')=>{window.role=role;window.language=language;root.render(<MemoryRouter><div dir={language==='ar'?'rtl':'ltr'}><Assisted key={role+language} initial={role==='operator'?'station':'holder'} onEditionChanged={()=>window.changed++}/></div></MemoryRouter>);};
window.switchRole('operator');`;
const api=`
const session={id:'assist-one',purpose:'lost_card',stationId:'s1',stationName:'Fixture Station',role:'operator',state:'pending',expiresAt:'2099-01-01T12:00:00Z'};
let state='pending';window.calls=[];
export default {
get:async()=>({data:{enabled:true,stations:window.role==='operator'?[{id:'s1',name:'Fixture Station'}]:[],
  sessions:window.role==='operator'?[session]:state==='pending'?[]:[{...session,role:'holder',state}],
  editions:window.role==='operator'?[]:[{id:'old',station_id:'s1',state:'active',last4:'0123',version:1}].filter(()=>state!=='retired')}}),
post:async(url,body)=>{window.calls.push({url,body:{...body,currentPassword:body.currentPassword?'present':undefined,totpCode:body.totpCode?'present':undefined}});
if(url.endsWith('/start'))return {data:{session,code:'01234567-89ABCDEF-01234567-89ABCDEF'}};
if(url.endsWith('/review'))return {data:{review:{id:'assist-one',station:'Fixture Station',purpose:'lost_card',expiresAt:session.expiresAt}}};
if(url.endsWith('/claim')){state='claimed';return {data:{session:{...session,role:'holder',state}}};}
if(url.endsWith('/retire-lost')){state='retired';return {data:{session:{...session,role:'holder',state}}};}
throw Error('unexpected request');}}
`;
const stubs={
 '../../api/axios':api,
 '../../hooks/useAuth':`export function useAuth(){return {user:{id:window.role},logout:async()=>window.switchRole('anonymous')}}`,
 'react-i18next':`export const useTranslation=()=>({i18n:{language:window.language}});`,
};
test('mounted Station invite, private holder review/explicit lost revoke, narrow and RTL', {timeout:45000},async()=>{
 const bundle=await build({stdin:{contents:fixture,resolveDir:root,loader:'jsx'},bundle:true,write:false,outfile:'bundle.js',jsx:'automatic',
 plugins:[{name:'synthetic-credit-assist',setup(b){b.onResolve({filter:/.*/},args=>Object.hasOwn(stubs,args.path)?{path:args.path,namespace:'fixture'}:undefined);b.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:stubs[args.path],loader:'jsx',resolveDir:root}));}}],
 nodePaths:process.env.NODE_PATH?.split(path.delimiter)||[]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).contents;
 const css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).contents;
 const server=http.createServer((req,res)=>{if(req.url==='/bundle.js'){res.setHeader('Content-Type','application/javascript');return res.end(js);}if(req.url==='/bundle.css'){res.setHeader('Content-Type','text/css');return res.end(css);}res.setHeader('Content-Type','text/html');res.end('<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/bundle.css"><div id="root"></div><script src="/bundle.js"></script>');});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+server.address().port;
 let browser;
 try{
  const executablePath=process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
  browser=await chromium.launch(executablePath?{executablePath,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']}:{channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:390,height:844}});page.setDefaultTimeout(8000);
  await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
  await page.goto(origin);
  await page.getByLabel('Purpose',{exact:true}).selectOption('lost_card');
  await page.getByLabel('Your current password (if set)',{exact:true}).fill('operator-fixture');
  await page.getByRole('button',{name:'Create invitation',exact:true}).click();
  await page.getByText('01234567-89ABCDEF-01234567-89ABCDEF',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Revoke my lost edition',exact:true}).count(),0);
  assert.equal(await page.getByLabel('Your current password (if set)',{exact:true}).inputValue(),'');
  await page.evaluate(()=>window.switchRole('holder'));
  await page.getByLabel('Assistance invitation code',{exact:true}).fill('01234567-89ABCDEF-01234567-89ABCDEF');
  await page.getByRole('button',{name:'Review invitation',exact:true}).click();
  await page.getByText('Fixture Station',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Accept assistance',exact:true}).click();
  assert.deepEqual(await page.evaluate(()=>window.calls.map(x=>x.url.split('/').at(-1))),['start','review']);
  await page.locator('input[name="consent"]').check();
  await page.getByLabel('Your current password (if set)',{exact:true}).fill('holder-fixture');
  await page.getByRole('button',{name:'Accept assistance',exact:true}).click();
  await page.getByLabel('Printed edition',{exact:true}).selectOption('old');
  await page.getByRole('button',{name:'Revoke my lost edition',exact:true}).click();
  assert.deepEqual(await page.evaluate(()=>window.calls.map(x=>x.url.split('/').at(-1))),['start','review','claim']);
  await page.locator('input[name="confirmLost"]').check();
  await page.getByLabel('Your current password (if set)',{exact:true}).fill('holder-fixture');
  await page.getByRole('button',{name:'Revoke my lost edition',exact:true}).click();
  await page.getByText('Lost edition revoked',{exact:false}).waitFor();
  assert.equal(await page.evaluate(()=>window.changed),1);
  const calls=await page.evaluate(()=>window.calls);
  assert.equal(calls.at(-1).body.editionId,'old');assert.equal(calls.at(-1).body.confirmLost,true);
  await page.evaluate(()=>window.switchRole('operator','ar'));
  await page.getByText('البطاقات المطبوعة بمساعدة المحطة',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  assert.equal(await page.locator('button').evaluateAll(xs=>xs.every(b=>b.getBoundingClientRect().left>=0&&b.getBoundingClientRect().right<=390)),true);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
});
