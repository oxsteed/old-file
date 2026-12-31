const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
test('newer live quote read wins; recovery clears first error; four named comparison controls enforce three limit',{timeout:60000},async()=>{
 const mocks={
 'react-i18next':`export const useTranslation=()=>({t:(key,params={})=>key==='myQuotes.selectForComparisonNamed'?'Select '+params.name+' '+params.id:key,i18n:{language:'en'}})`,
 '../hooks/useAuth':'export const useAuth=()=>({user:{id:"fixture"}})',
 '../hooks/useLiveRefresh':'export default function useLiveRefresh(cb){window.live=cb}',
 '../api/axios':`export default {get:()=>new Promise((resolve,reject)=>window.pending.push({resolve,reject}))};`,
 '../components/Navbar':'export default()=>null;',
 '../components/Footer':'export default()=>null;',
 '../components/PageMeta':'export default()=>null;',
 '../components/SectionLoadError':'export default()=> <div role="alert">Fixture error</div>;',
 '../components/PageLoadingState':'export default()=> <div>Loading fixture</div>;',
 };
 const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`
  import React from 'react';import {createRoot} from 'react-dom/client';import {MemoryRouter} from 'react-router-dom';
  import Page from './src/pages/MyQuotesPage';createRoot(document.getElementById('root')).render(<MemoryRouter><Page/></MemoryRouter>);`},
 bundle:true,write:false,outfile:'app.js',jsx:'automatic',define:{'import.meta.env':'{}'},plugins:[{name:'mocks',setup(p){p.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'fixture'}:undefined);p.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
 const page=await browser.newPage();page.setDefaultTimeout(8000);
 await page.route('http://quotes.test/**',route=>{
 if(new URL(route.request().url()).pathname==='/app.js')return route.fulfill({contentType:'text/javascript',body:bundle.outputFiles.find(f=>f.path.endsWith('.js')).text});
 return route.fulfill({contentType:'text/html',body:`<html><body><div id="root"></div><script>window.pending=[];window.rows=status=>Array.from({length:4},(_,i)=>({id:i+1,service_category:'Fixture '+(i+1),status,service_location:'Fixture address',created_at:'2026-12-01'}));</script><script src="/app.js"></script></body></html>`});
 });
 await page.goto('http://quotes.test');await page.waitForFunction(()=>window.pending.length===1);
 await page.evaluate(()=>{void window.live();});await page.waitForFunction(()=>window.pending.length===2);
 await page.evaluate(()=>window.pending[1].resolve({data:{requests:window.rows('accepted')}}));
 await page.getByText('myQuotes.statusAccepted',{exact:true}).first().waitFor();
 await page.evaluate(()=>window.pending[0].resolve({data:{requests:window.rows('new')}}));
 assert.equal(await page.getByText('myQuotes.statusNew',{exact:true}).count(),0);
 const checks=page.getByRole('checkbox');
 assert.equal(await checks.count(),4);
 for(let i=0;i<3;i++){await page.getByRole('checkbox',{name:'Select Fixture '+(4-i)+' '+(4-i)}).focus();await page.keyboard.press('Space');}
 assert.equal(await page.getByRole('checkbox',{name:'Select Fixture 1 1'}).isDisabled(),true);
 await page.getByRole('checkbox',{name:'Select Fixture 4 4'}).focus();await page.keyboard.press('Space');
 assert.equal(await page.getByRole('checkbox',{name:'Select Fixture 1 1'}).isEnabled(),true);
 await page.reload();await page.waitForFunction(()=>window.pending.length===1);
 await page.evaluate(()=>window.pending[0].reject(Error('Fixture unavailable')));await page.getByRole('alert').waitFor();
 await page.evaluate(()=>{void window.live();});await page.waitForFunction(()=>window.pending.length===2);
 await page.evaluate(()=>window.pending[1].resolve({data:{requests:window.rows('accepted')}}));
 await page.getByText('myQuotes.statusAccepted',{exact:true}).first().waitFor();assert.equal(await page.getByRole('alert').count(),0);
 }finally{await browser.close();}
});
