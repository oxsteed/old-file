'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),path=require('node:path');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
const fixture=`
import React from 'react';import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router-dom';import MailAssisted from './src/pages/oxsteed-mail/MailAssisted';
window.role='operator';const root=createRoot(document.getElementById('root'));
window.switchRole=role=>{window.role=role;root.render(<MemoryRouter><MailAssisted key={role}/></MemoryRouter>);};
window.switchRole('operator');`;
const api=`
const session={id:'session-a',purpose:'pickup',role:'operator',status:'pending',expiresAt:'2099-01-01T12:00:00Z'};
let pending=false;window.calls=[];
export default {
get:async()=>({data:{enabled:true,stations:window.role==='operator'?[{id:'station-1',name:'Fixture Station'}]:[],sessions:window.role==='operator'?[session]:pending?[{...session,role:'recipient',status:'claimed'}]:[]}}),
post:async(url,body)=>{window.calls.push({url,body:{...body,currentPassword:body.currentPassword?'present':undefined}});if(url.endsWith('/sessions'))return {data:{session,claimCode:'01234567-89ABCDEF-01234567-89ABCDEF'}};
if(url.endsWith('/review'))return {data:{review:{id:'session-a',stationName:'Fixture Station',purpose:'pickup',expiresAt:session.expiresAt}}};
if(url.endsWith('/claim')){pending=true;return {data:{session:{...session,role:'recipient',status:'claimed'}}};}
if(url.endsWith('/pickup-code'))return {data:{pickupCode:'654321',trackingCode:'OXL-0123456789'}};
throw Error('unexpected request');}}
`;
const stubs={
 '../../api/axios':api,
 '../../context/AuthContext':`export function useAuth(){return {user:{id:window.role},logout:async()=>window.switchRole('anonymous')}}`,
 '../../components/SectionLoadError':`export default function ErrorView(){return null}`,
 'react-i18next':`export const useTranslation=()=>({t:(k,a)=>k.replace('oxsteedMailAssisted.','')+(a?.station?' '+a.station:'')});`,
};
test('mounted operator invite and recipient review/consent, private PIN and account scope',{timeout:45000},async()=>{
 const result=await build({stdin:{contents:fixture,resolveDir:root,loader:'jsx'},bundle:true,write:false,outfile:'bundle.js',jsx:'automatic',
 plugins:[{name:'synthetic-assistance-only',setup(b){b.onResolve({filter:/.*/},args=>Object.hasOwn(stubs,args.path)?{path:args.path,namespace:'fixture'}:undefined);b.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:stubs[args.path],loader:'jsx',resolveDir:root}));}}],
 nodePaths:process.env.NODE_PATH?.split(path.delimiter)||[]});
 const server=http.createServer((req,res)=>{if(req.url==='/bundle.js'){res.setHeader('Content-Type','application/javascript');return res.end(result.outputFiles[0].contents);}res.setHeader('Content-Type','text/html');res.end('<div id="root"></div><script src="/bundle.js"></script>');});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 let browser;
 try{
  const executablePath=process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
  browser=await chromium.launch(executablePath?{executablePath,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']}:{channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:390,height:844}});
  await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
  page.on('pageerror',e=>console.log('mount error',e.message));page.setDefaultTimeout(8000);await page.goto(origin);await page.getByLabel('purpose',{exact:true}).selectOption('pickup');
  await page.getByLabel('trackingCode',{exact:true}).fill('OXL-0123456789');await page.getByRole('button',{name:'start',exact:true}).click();
  await page.getByText('01234567-89ABCDEF-01234567-89ABCDEF',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'issuePin',exact:true}).count(),0);
  await page.getByRole('button',{name:'hideCode',exact:true}).click();
  await page.evaluate(()=>window.switchRole('recipient'));
  // Both roles render claimCode. Wait for the recipient's empty session
  // list before typing so the pending React remount cannot discard the code.
  await page.getByText('noSessions',{exact:true}).waitFor();
  assert.equal(await page.getByLabel('purpose',{exact:true}).count(),0);
  await page.getByLabel('claimCode',{exact:true}).fill('01234567-89ABCDEF-01234567-89ABCDEF');
  await page.getByRole('button',{name:'review',exact:true}).click();
  await page.getByText('reviewInvitation Fixture Station',{exact:true}).waitFor();
  assert(await page.getByRole('button',{name:'claim',exact:true}).isDisabled());
  await page.getByLabel('consent',{exact:true}).check();await page.getByLabel('password',{exact:true}).fill('synthetic-private-password');
  await page.getByRole('button',{name:'claim',exact:true}).click();
  await page.getByRole('button',{name:'issuePin',exact:true}).click();
  await page.getByText('654321',{exact:true}).waitFor();
  const calls=await page.evaluate(()=>window.calls);assert.deepEqual(calls.map(c=>c.url.split('/').at(-1)),['sessions','review','claim','pickup-code']);
  assert.equal(calls[2].body.reviewId,'session-a');assert.equal(calls[2].body.consent,true);
  assert.equal(await page.getByLabel('password',{exact:true}).count(),0);
  await page.evaluate(()=>window.switchRole('operator'));await page.getByLabel('purpose',{exact:true}).waitFor();
  assert.equal(await page.getByText('654321',{exact:true}).count(),0);
  assert.equal(await page.getByRole('button',{name:'issuePin',exact:true}).count(),0);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
});
