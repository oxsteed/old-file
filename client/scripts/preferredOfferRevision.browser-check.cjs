const test=require('node:test');
const assert=require('node:assert/strict');
const {build}=require('esbuild');
const {chromium}=require('playwright-core');
const path=require('node:path');
const root=path.resolve(__dirname,'..');

test('preferred job deep link and dashboard use reviewed job, do not act on expired offers',{timeout:60000},async()=>{
 const mocks={
  '../hooks/useAuth':'export const useAuth=()=>({user:{id:"fixture-helper"}})',
  'react-i18next':'export const useTranslation=()=>({t:key=>key})',
  '../api/axios':`export default {
    get:async()=>({data:{offers:window.offers}}),
    post:async(path,body)=>{window.calls.push({path,body});return {data:{status:'accepted'}};}
  }`,
  'react-hot-toast':'export default {success(){},error(){}}',
 };
 const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`
 import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {MemoryRouter} from 'react-router-dom';
 import PreferredHelperBanner from './src/components/PreferredHelperBanner';import HelperOffersCard from './src/components/HelperOffersCard';
 function Fixture(){const [job,setJob]=useState(window.job); window.change=setJob;return <MemoryRouter>
  <main id="detail"><PreferredHelperBanner job={job} onChanged={()=>{}}/></main>
  <main id="offers"><HelperOffersCard/></main>
 </MemoryRouter>};createRoot(document.getElementById('root')).render(<Fixture/>);`},
  bundle:true,write:false,outfile:'app.js',jsx:'automatic',plugins:[{name:'offer-fixture',setup(p){p.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'fixture'}:undefined);p.onLoad({namespace:'fixture',filter:/.*/},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
 const browser=await chromium.launch({headless:true,channel:'chrome'});
 try{
  const page=await browser.newPage();page.setDefaultTimeout(7000);
  await page.route('http://offer.test/**',route=>{
   if(new URL(route.request().url()).pathname==='/app.js')return route.fulfill({contentType:'text/javascript',body:bundle.outputFiles[0].text});
   return route.fulfill({contentType:'text/html',body:`<html><body><div id="root"></div><script>
   window.job={id:'job-1',from_planned_need:true,is_preferred_helper:true,preferred_offer_id:'need-1',preferred_offer_status:'pending',preferred_hold_until:new Date(Date.now()+3600000).toISOString()};
   window.offers=[{id:'need-expired',title:'Expired fixture',published_job_id:'job-expired',expires_at:new Date(Date.now()-1000).toISOString(),customer_first_name:'Fixture',customer_last_initial:'C'}, {id:'need-2',title:'Live fixture',published_job_id:'job-2',expires_at:new Date(Date.now()+3600000).toISOString(),customer_first_name:'Fixture',customer_last_initial:'C'}];window.calls=[];
   </script><script src="/app.js"></script></body></html>`});
  });
  await page.goto('http://offer.test');
  const detail=page.locator('#detail'),offers=page.locator('#offers');
  await detail.getByText('preferredHelper.preferredTitle').waitFor();
  await detail.getByRole('button',{name:'helperOffers.accept'}).click();
  await detail.getByText('preferredHelper.availabilityConfirmed').waitFor();
  assert.deepEqual(await page.evaluate(()=>window.calls[0]),{path:'/planned-needs/need-1/helper/accept',body:{jobId:'job-1'}});
  await page.evaluate(()=>window.change({...window.job,is_preferred_helper:false,preferred_offer_id:null,preferred_offer_status:null}));
  await detail.getByText('preferredHelper.reservedTemporarily').waitFor();
  assert.equal(await detail.getByRole('button').count(),0);
  const buttons=offers.getByRole('button',{name:'helperOffers.accept'});
  await buttons.first().waitFor();
  assert.equal(await buttons.first().isDisabled(),true);
  assert.equal(await buttons.last().isEnabled(),true);
  await buttons.last().click();
  await page.waitForFunction(()=>window.calls.length===2);
  assert.deepEqual(await page.evaluate(()=>window.calls[1]),{path:'/planned-needs/need-2/helper/accept',body:{jobId:'job-2'}});
 }finally{await browser.close();}
});
