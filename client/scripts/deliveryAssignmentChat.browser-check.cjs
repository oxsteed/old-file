const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {build}=require('esbuild');
const {chromium}=require('playwright-core');
const client=path.resolve(__dirname,'..');

test('mounted delivery chat and support handoff remain exact-scoped through retry and reassignment',async()=>{
 const files=await build({stdin:{resolveDir:client,loader:'jsx',contents:`
 import React from 'react';
 import {createRoot} from 'react-dom/client';
 import {MemoryRouter,Routes,Route} from 'react-router-dom';
 import {createInstance} from 'i18next';
 import {I18nextProvider} from 'react-i18next';
 import Chat from './src/components/delivery/DeliveryAssignmentChat';
 import SupportLink from './src/components/delivery/DeliverySupportCaseLink';
 const i18n=createInstance();
 const labels={messages:{title:'Messages',messageInput:'Message input',sendMessage:'Send message',sendFailedRetry:'Could not send; retry',noMessages:'No messages yet',loadFailed:'Could not load',sending:'Sending',loadOlderMessages:'Load older messages'},common:{retry:'Retry',unavailable:'Unavailable',you:'You'},support:{hub:{viewCase:'View case',caseNumber:'Case #{{number}}',statusOpen:'Open'}}};
 i18n.init({lng:'en',resources:{en:{translation:labels}}}).then(()=>createRoot(document.getElementById('root')).render(<I18nextProvider i18n={i18n}><MemoryRouter initialEntries={['/delivery/jobs/7']}><Routes><Route path="/delivery/jobs/7" element={<><Chat jobId={7}/><SupportLink jobId={7} supportCase={{id:'11111111-1111-4111-8111-111111111111',caseNumber:42,status:'open'}}/></>}/><Route path="/support/cases/:id" element={<p>Authorized case destination</p>}/></Routes></MemoryRouter></I18nextProvider>));
 `},bundle:true,write:false,jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'fixture',setup(b){
 b.onResolve({filter:/\/api\/(delivery|authSessionEpoch)$/},args=>({path:args.path.split('/').at(-1),namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},args=>({loader:'js',contents:args.path==='delivery'?`export const getDeliveryAssignmentMessages=(...a)=>window.fixture.read(...a);export const sendDeliveryAssignmentMessage=(...a)=>window.fixture.send(...a);export const deliveryDate=()=> 'Now';`:`export const currentAuthEpoch=()=>1;export const isCurrentAuthEpoch=e=>e===1;`}));
 }}],logLevel:'silent'});
 const browser=await chromium.launch(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']}:{channel:'chrome',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:375,height:667}});
  await page.setContent('<div id="root"></div>');
  await page.evaluate(()=>{
   window.fixture={enabled:false,scope:'11',rows:[],attempts:[],failOnce:true,async read(jobId,params){return {enabled:this.enabled,available:this.enabled,reservationId:this.scope,messages:this.rows,nextBeforeId:null};},async send(jobId,payload){this.attempts.push({jobId,...payload});if(payload.expectedReservationId!==this.scope)throw {response:{status:409}};const existing=this.rows.find(r=>r.clientMessageId===payload.clientMessageId);const message=existing||{id:'msg-one',clientMessageId:payload.clientMessageId,mine:true,content:payload.content,createdAt:'2027-01-01T00:00:00Z'};if(!existing)this.rows.push(message);if(this.failOnce){this.failOnce=false;throw Error('simulated lost response');}return {reservationId:this.scope,message,duplicate:Boolean(existing)};}};
  });
  await page.route('**/*',route=>route.abort());
  await page.addScriptTag({content:files.outputFiles[0].text});
  await page.getByRole('link',{name:/View case/}).waitFor();
  assert.equal(await page.getByRole('region',{name:'Messages'}).count(),0,'disabled capability has no ghost controls');
  await page.evaluate(()=>{fixture.enabled=true;document.dispatchEvent(new Event('visibilitychange'));});
  const field=page.getByRole('textbox',{name:'Message input'});
  await field.waitFor();
  await field.fill('Keep parcel upright');
  await page.getByRole('button',{name:'Send message'}).click();
  await page.getByRole('alert').waitFor();
  assert.equal(await field.inputValue(),'Keep parcel upright');
  await page.getByRole('button',{name:'Retry'}).click();
  await page.waitForFunction(()=>fixture.attempts.length===2);
  await page.waitForFunction(()=>document.querySelector('textarea')?.value==='');
  const attempts=await page.evaluate(()=>fixture.attempts);
  assert.deepEqual(attempts[0],attempts[1]);
  assert.equal(attempts[0].expectedReservationId,'11');
  assert.equal(await page.getByText('Keep parcel upright',{exact:true}).count(),1);
  await field.fill('Private draft for outgoing driver');
  await page.evaluate(()=>{fixture.scope='12';fixture.rows=[];document.dispatchEvent(new Event('visibilitychange'));});
  await page.getByText('No messages yet',{exact:true}).waitFor();
  assert.equal(await field.inputValue(),'','old draft cannot cross an assignment change');
  assert.equal(await page.getByText('Keep parcel upright',{exact:true}).count(),0);
  await field.fill('New assignment message');
  await page.getByRole('button',{name:'Send message'}).click();
  await page.waitForFunction(()=>fixture.attempts.length===3);
  assert.equal(await page.evaluate(()=>fixture.attempts[2].expectedReservationId),'12');
  await page.getByRole('link',{name:/View case/}).click();
  await page.getByText('Authorized case destination').waitFor();
 }finally{await browser.close();}
});
