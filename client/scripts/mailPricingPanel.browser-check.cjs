'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),http=require('node:http');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
test('real Mail pricing panel submits exact reviewed USD/HTG draft, and actor epoch change blocks stale step-up writes',async()=>{
 const current={base_minor_usd:300,per_km_minor_usd:12,per_kg_minor_usd:150,urgent_multiplier_bps:15000,handling_fee_minor_usd:75,insurance_rate_bps:300,storage_free_days:7,storage_fee_per_day_minor_usd:50,storage_hold_days:30};
 const pilotDefaults={letter_minor_htg:5000,local_base_minor_htg:15000,additional_kg_minor_htg:7500,intercity_from_minor_htg:25000,home_min_minor_htg:15000,home_max_minor_htg:25000,express_min_bps:2500,express_max_bps:5000,holding_free_days:7,holding_daily_minor_htg:2000,holding_cap_minor_htg:null,forward_markup_min_bps:1000,forward_markup_max_bps:1500,forward_flat_minor_usd:null};
 const mocks={
 '../../../../api/axios':`export default {get:async()=>({data:{data:window.fixture}}),post:async(url,body,config)=>{window.writes.push({url,body,config});if(window.writes.length===2)await new Promise(resolve=>{window.completePost=resolve;});return {data:{data:{id:'fixture'}}}}}`,
 '../../../../context/AuthContext':"export const useAuth=()=>({user:{id:'maker',role:'super_admin'}})",
 '../../../lib/adminActionStepup':"export const collectAdminActionStepup=()=>new Promise(resolve=>{window.completeStep=()=>resolve({stepupChallengeId:'fixture',stepupCode:'synthetic'});})"
 };
 const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`import React from 'react';import{createRoot}from'react-dom/client';import{BrowserRouter}from'react-router-dom';import i18n from'i18next';import{initReactI18next}from'react-i18next';import Panel from './src/admin/pages/super/pricing/MailPricingPanel.jsx';import{advanceAuthEpoch}from'./src/api/authSessionEpoch';window.switchActor=()=>advanceAuthEpoch();i18n.use(initReactI18next).init({lng:'en',resources:{en:{translation:{}}}}).then(()=>createRoot(document.getElementById('root')).render(<BrowserRouter><Panel/></BrowserRouter>));`},bundle:true,write:false,format:'esm',jsx:'automatic',plugins:[{name:'fixture',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'fixture'}:undefined);b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
 const fixture={current,pilotDefaults,baseline:'a'.repeat(64),latestApprovedVersion:null,records:[],delivery:[],forwarding:[]};
 const server=http.createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');return res.end(bundle.outputFiles[0].contents);}res.setHeader('Content-Type','text/html;charset=utf-8');res.end(`<html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script>window.fixture=${JSON.stringify(fixture)};window.writes=[]</script><script type="module" src="/app.js"></script></html>`);});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 try{
  browser=await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']}:{channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:390,height:844}}),origin='http://127.0.0.1:'+server.address().port;page.setDefaultTimeout(10000);await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());await page.goto(origin+'/');
  const panel=page.getByRole('region',{name:'Mail pricing'}),create=panel.getByRole('button',{name:'Create review draft'});
  await create.waitFor();assert.equal(await create.isDisabled(),true);
  await panel.getByRole('textbox',{name:'Weight per kg (USD minor units)'}).fill('175');
  await panel.getByRole('checkbox').check();await create.click();await page.waitForFunction(()=>typeof window.completeStep==='function');await page.evaluate(()=>window.completeStep());
  await page.waitForFunction(()=>window.writes.length===1);
  const shared=(await page.evaluate(()=>window.writes))[0];assert.equal(shared.url,'/pricing/admin/mail-rates/drafts');assert.deepEqual(shared.body.values,{...current,per_kg_minor_usd:175});assert.equal(shared.body.baseline,'a'.repeat(64));assert.equal(typeof shared.config._authEpoch,'number');
  await panel.getByRole('combobox',{name:'Review type'}).selectOption('haiti_pilot');
  await panel.getByText(/recommendations are not live tariffs/).waitFor();
  assert.equal(await panel.getByRole('textbox',{name:'Sealed letter (HTG minor units)'}).inputValue(),'5000');
  await panel.getByRole('textbox',{name:'Additional kg (HTG minor units)'}).fill('8000');await panel.getByRole('combobox',{name:'Forwarding approach'}).selectOption('flat');await panel.getByRole('textbox',{name:'Alternative forwarding flat fee (USD minor units)'}).fill('250');await panel.getByRole('checkbox').check();await page.evaluate(()=>window.completeStep=null);await create.click();await page.waitForFunction(()=>typeof window.completeStep==='function');await page.evaluate(()=>window.completeStep());await page.waitForFunction(()=>window.writes.length===2);
  const pilot=(await page.evaluate(()=>window.writes))[1];assert.equal(pilot.body.kind,'haiti_pilot');assert.equal(pilot.body.baseline,null);assert.equal(pilot.body.values.additional_kg_minor_htg,8000);assert.equal(pilot.body.values.holding_cap_minor_htg,null);assert.equal(pilot.body.values.forward_markup_min_bps,null);assert.equal(pilot.body.values.forward_markup_max_bps,null);assert.equal(pilot.body.values.forward_flat_minor_usd,250);
  // A captured POST is not an acknowledged save. Hold the second response
  // until the real panel proves it is busy and still has the submitted
  // confirmation, then await the post-save read/reset before re-confirming.
  const confirm=panel.getByRole('checkbox');
  await page.waitForFunction(()=>typeof window.completePost==='function');
  assert.equal(await confirm.isChecked(),true);assert.equal(await confirm.isDisabled(),true);assert.equal(await create.isDisabled(),true);
  await page.evaluate(()=>window.completePost());
  await panel.getByRole('status').filter({hasText:'Review saved'}).waitFor();
  await page.waitForFunction(()=>{const checkbox=document.querySelector('section[aria-label="Mail pricing"] input[type="checkbox"]');return Boolean(checkbox&&!checkbox.disabled&&!checkbox.checked);});
  assert.equal(await confirm.isChecked(),false);assert.equal(await create.isDisabled(),true);
  await confirm.check();await page.evaluate(()=>window.completeStep=null);await create.click();await page.waitForFunction(()=>typeof window.completeStep==='function');await page.evaluate(()=>{window.switchActor();window.completeStep();});await page.waitForTimeout(150);assert.equal(await page.evaluate(()=>window.writes.length),2);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
});
