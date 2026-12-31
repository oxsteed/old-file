'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
test('mounted lead pipeline selects an existing customer and appends scoped notes',{timeout:90000},async()=>{
 const root=path.resolve(__dirname,'..'), catalog=JSON.parse(fs.readFileSync(path.join(root,'src/locales/en.json'))),customer='00000000-0000-4000-8000-000000000001';
 const mocks={
  '../../api/axios':`const leadPath='/businesses/7/leads';window.leads=[];window.notes=[];window.calls=[];
    export default {get:async(url)=>{window.calls.push(['get',url]);if(url.endsWith('/clients'))return {data:{data:{clients:[{customer_id:'${customer}',display_name:'Synthetic linked customer'}]}}};if(url===leadPath)return{data:{leads:window.leads,summary:[]}};if(url===leadPath+'/1')return{data:{...window.leads[0],notes:[...window.notes]}};if(url===leadPath+'/2')return{data:{...window.leads[1],notes:[]}};throw Error(url);},
    post:async(url,payload)=>{window.calls.push(['post',url,payload]);if(url===leadPath){window.leads=[{id:1,name:'Synthetic linked customer',customer_id:payload.customer_id,service_interest:payload.service_interest,status:'pending',budget_cents:payload.budget_cents},{id:2,name:'Synthetic other customer',status:'pending'}];return{data:window.leads[0]};}
     if(url===leadPath+'/1/notes'){if(window.holdNote)await new Promise(resolve=>window.finishNote=resolve);window.notes.push({id:window.notes.length+1,note:payload.note});return{data:{notes:[...window.notes]}};}throw Error(url);},
    put:async(url,payload)=>{window.calls.push(['put',url,payload]);window.leads[0]={...window.leads[0],...payload};return{data:window.leads[0]};}};`,
  'react-hot-toast':`export default {success:()=>{},error:message=>window.errorNotices=(window.errorNotices||[]).concat(message)};`,
 };
 const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`import React from'react';import{createRoot}from'react-dom/client';import i18n from'i18next';import{I18nextProvider}from'react-i18next';import{LeadPipeline}from'./src/components/businessHub/LeadPipeline';await i18n.init({lng:'en',resources:{en:{translation:${JSON.stringify(catalog)}}}});createRoot(document.getElementById('root')).render(<I18nextProvider i18n={i18n}><LeadPipeline businessId={7}/></I18nextProvider>);`},bundle:true,write:false,format:'esm',jsx:'automatic',define:{'import.meta.env':'{}'},plugins:[{name:'lead-fixture',setup(p){p.onResolve({filter:/.*/},a=>Object.hasOwn(mocks,a.path)?{path:a.path,namespace:'mock'}:undefined);p.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try {const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('http://127.0.0.1/**',r=>new URL(r.request().url()).pathname==='/app.js'?r.fulfill({contentType:'text/javascript',body:bundle.outputFiles[0].text}):r.fulfill({contentType:'text/html',body:'<div id="root"></div><script type="module" src="/app.js"></script>'}));
 await page.goto('http://127.0.0.1/');
 await page.getByRole('button',{name:catalog.businessHub.leads.addLead,exact:true}).click();
 const selection=page.getByRole('combobox');await selection.selectOption(customer);
 await page.locator('input[type="text"]').fill('Synthetic repair');
 await page.locator('input[type="number"]').fill('12.00');
 await page.getByRole('button',{name:catalog.common.save,exact:true}).click();
 await page.getByText('Synthetic linked customer',{exact:true}).waitFor();
 const created=await page.evaluate(()=>window.calls.find(c=>c[0]==='post'&&c[1]==='/businesses/7/leads')[2]);assert.equal(created.customer_id,customer);assert.equal(created.budget_cents,1200);
 await page.getByText('Synthetic linked customer',{exact:true}).click();
 const section=page.locator('section');await section.locator('textarea').fill('Synthetic first note');await section.getByRole('button',{name:catalog.common.save,exact:true}).click();await section.getByText('Synthetic first note',{exact:true}).waitFor();
 await section.locator('textarea').fill('Synthetic second note');await section.getByRole('button',{name:catalog.common.save,exact:true}).click();await section.getByText('Synthetic second note',{exact:true}).waitFor();
 await page.getByText('Synthetic linked customer',{exact:true}).first().click();await section.waitFor({state:'detached'});await page.getByText('Synthetic linked customer',{exact:true}).click();await section.getByText('Synthetic first note',{exact:true}).waitFor();assert.equal(await section.getByText('Synthetic second note',{exact:true}).count(),1);
 await page.evaluate(()=>window.holdNote=true);
 await section.locator('textarea').fill('Synthetic delayed note');await section.getByRole('button',{name:catalog.common.save,exact:true}).click();
 await page.waitForFunction(()=>typeof window.finishNote==='function');
 await page.getByText('Synthetic other customer',{exact:true}).click();await section.getByText('Synthetic other customer',{exact:true}).waitFor();
 await section.locator('textarea').fill('Unsaved other lead note');await page.evaluate(()=>window.finishNote());
 await page.waitForFunction(()=>window.notes.some(n=>n.note==='Synthetic delayed note'));
 assert.equal(await section.locator('textarea').inputValue(),'Unsaved other lead note');
 assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
