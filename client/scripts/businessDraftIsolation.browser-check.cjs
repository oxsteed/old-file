const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
test('business creation: account drafts, quota failure and success despite deletion failure',{timeout:90000},async()=>{
 const root=path.resolve(__dirname,'..');
 const mocks={
  'react-i18next':`const t=(key,fallback)=>typeof fallback==='string'?fallback:key; export const useTranslation=()=>({t});`,
  '../CountrySelect':`export default()=>null`,'../PostalCodeInput':`export default()=>null`,'../RegionInput':`export default()=>null`,
  '../../lib/countries':`export const getDefaultCurrency=()=> 'USD';`,
  '../../api/axios':`export default {post:async()=>({}),get:async()=>({})}`,
  '../../api/businesses':`export const listBusinessCategories=async()=>({categories:[{id:'services',title:'Service category',subtypes:['Service subtype']}],operatingModels:[]}); export async function createBusinessWithSetup(payload,key){window.created.push({payload,key});return {business:{id:'new-business'}};}`,
 };
 const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`
 import React from 'react';import {createRoot} from 'react-dom/client';
 import Wizard from './src/components/businessHub/BusinessCreationWizard';
 const root=createRoot(document.getElementById('root'));window.created=[];window.success=[];
 const originalSet=Storage.prototype.setItem,originalRemove=Storage.prototype.removeItem;
 Storage.prototype.setItem=function(...args){if(window.failWrite)throw Error('quota');return originalSet.apply(this,args)};
 Storage.prototype.removeItem=function(...args){if(window.failRemove)throw Error('denied');return originalRemove.apply(this,args)};
 // Fixture-only owner marker on the same React commit as the actual
 // Wizard. Keep the Wizard instance unkeyed here: its own owner boundary
 // must isolate drafts, rather than a fixture-imposed remount.
 window.show=ownerId=>root.render(<div data-fixture-owner={ownerId}><Wizard ownerId={ownerId} initialKind='service' onCancel={()=>root.render(null)} onCreated={result=>{window.success.push(result);root.render(null)}}/></div>);
 window.show('owner-A');`},bundle:true,write:false,format:'esm',jsx:'automatic',loader:{'.css':'empty'},define:{'import.meta.env':'{}'},plugins:[{name:'mock',setup(p){p.onResolve({filter:/.*/},a=>Object.hasOwn(mocks,a.path)?{path:a.path,namespace:'mock'}:undefined);p.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try {
  const page=await browser.newPage(); const errors=[];page.on('pageerror',err=>errors.push(err.message));
  await page.route('http://127.0.0.1/**',r=>new URL(r.request().url()).pathname==='/fixture.js'?r.fulfill({contentType:'text/javascript',body:bundle.outputFiles[0].text}):r.fulfill({contentType:'text/html',body:'<div id="root"></div><script type="module" src="/fixture.js"></script>'}));
  await page.goto('http://127.0.0.1/');
  const owner=ownerId=>page.locator(`[data-fixture-owner="${ownerId}"]`);
  const showOwner=async ownerId=>{
   await page.evaluate(id=>window.show(id),ownerId);
   await owner(ownerId).waitFor();
   return owner(ownerId);
  };
  const enterIdentity=async()=>{await page.getByRole('button',{name:'Service category'}).click();await page.locator('select').selectOption('Service subtype');await page.getByRole('button',{name:'Continue'}).click();};
  const storedDraft=ownerId=>page.evaluate(id=>JSON.parse(localStorage.getItem('oxs:business-creation:v3:'+encodeURIComponent(id))),ownerId);
  await enterIdentity();await page.getByLabel('Business name *').fill('Synthetic A');
  await page.getByLabel('Phone').fill('5550100');
  // React's persist effect is asynchronous; prove actual storage committed
  // before switching, and wait for the new owner's React commit, not the
  // already-visible identity inputs belonging to the previous owner.
  await page.waitForFunction(()=>{
   const draft=JSON.parse(localStorage.getItem('oxs:business-creation:v3:owner-A'))?.draft;
   return draft?.step===2&&draft.business_name==='Synthetic A'&&draft.phone==='5550100';
  });
  const aSaved=await storedDraft('owner-A');
  await showOwner('owner-B');await enterIdentity();
  assert.equal(await owner('owner-B').getByLabel('Business name *').inputValue(),'');
  assert.equal(await owner('owner-B').getByLabel('Phone').inputValue(),'');
  await page.waitForFunction(()=>{
   const draft=JSON.parse(localStorage.getItem('oxs:business-creation:v3:owner-B'))?.draft;
   return draft?.step===2&&draft.business_name===''&&draft.phone==='';
  });
  const bSaved=await storedDraft('owner-B');
  assert.notEqual(bSaved.draft.idempotencyKey,aSaved.draft.idempotencyKey);
  assert.deepEqual(await storedDraft('owner-A'),aSaved);
  const restored=await showOwner('owner-A');
  await restored.getByLabel('Business name *').waitFor();
  assert.equal(await restored.getByLabel('Business name *').inputValue(),'Synthetic A');
  assert.equal(await restored.getByLabel('Phone').inputValue(),'5550100');
  await page.evaluate(()=>{window.failWrite=true;});await showOwner('owner-C');await enterIdentity();
  await page.getByLabel('Business name *').fill('Synthetic C');
  await page.getByLabel('City *').fill('Synthetic city');
  await page.getByRole('status').getByText('pwaExperience.storageFailed').waitFor();
  await page.getByRole('button',{name:'Continue'}).click();
  await page.evaluate(()=>{window.failWrite=false;window.failRemove=true;});
  await page.getByRole('button',{name:'Create private business'}).click();
  await page.waitForFunction(()=>window.success.length===1);
  const created=await page.evaluate(()=>window.created);assert.equal(created.length,1);assert.equal(created[0].payload.business_name,'Synthetic C');
  await owner('owner-C').waitFor({state:'detached'});
  await showOwner('owner-C');await enterIdentity();
  assert.equal(await page.getByLabel('Business name *').inputValue(),'');
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
