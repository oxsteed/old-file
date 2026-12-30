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
 window.show=ownerId=>root.render(<Wizard ownerId={ownerId} initialKind='service' onCancel={()=>root.render(null)} onCreated={result=>{window.success.push(result);root.render(null)}}/>);
 window.show('owner-A');`},bundle:true,write:false,format:'esm',jsx:'automatic',loader:{'.css':'empty'},define:{'import.meta.env':'{}'},plugins:[{name:'mock',setup(p){p.onResolve({filter:/.*/},a=>Object.hasOwn(mocks,a.path)?{path:a.path,namespace:'mock'}:undefined);p.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try {
  const page=await browser.newPage(); const errors=[];page.on('pageerror',err=>errors.push(err.message));
  await page.route('http://127.0.0.1/**',r=>new URL(r.request().url()).pathname==='/fixture.js'?r.fulfill({contentType:'text/javascript',body:bundle.outputFiles[0].text}):r.fulfill({contentType:'text/html',body:'<div id="root"></div><script type="module" src="/fixture.js"></script>'}));
  await page.goto('http://127.0.0.1/');
  const enterIdentity=async()=>{await page.getByRole('button',{name:'Service category'}).click();await page.locator('select').selectOption('Service subtype');await page.getByRole('button',{name:'Continue'}).click();};
  await enterIdentity();await page.getByLabel('Business name *').fill('Synthetic A');
  await page.getByLabel('Phone').fill('5550100');
  await page.evaluate(()=>window.show('owner-B'));await enterIdentity();
  assert.equal(await page.getByLabel('Business name *').inputValue(),'');
  assert.equal(await page.getByLabel('Phone').inputValue(),'');
  await page.evaluate(()=>window.show('owner-A'));await page.getByLabel('Business name *').waitFor();assert.equal(await page.getByLabel('Business name *').inputValue(),'Synthetic A');
  await page.evaluate(()=>{window.failWrite=true;window.show('owner-C')});await enterIdentity();
  await page.getByLabel('Business name *').fill('Synthetic C');
  await page.getByLabel('City *').fill('Synthetic city');
  await page.getByRole('status').getByText('pwaExperience.storageFailed').waitFor();
  await page.getByRole('button',{name:'Continue'}).click();
  await page.evaluate(()=>{window.failWrite=false;window.failRemove=true;});
  await page.getByRole('button',{name:'Create private business'}).click();
  await page.waitForFunction(()=>window.success.length===1);
  const created=await page.evaluate(()=>window.created);assert.equal(created.length,1);assert.equal(created[0].payload.business_name,'Synthetic C');
  await page.evaluate(()=>window.show('owner-C'));await enterIdentity();
  assert.equal(await page.getByLabel('Business name *').inputValue(),'');
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
