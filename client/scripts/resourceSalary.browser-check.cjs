// Run with Chrome: node --test scripts/resourceSalary.browser-check.cjs
// Entire salary API is mocked; never sends a report.
const test = require('node:test');
const path = require('node:path');
const {build} = require('esbuild');
const {chromium} = require('playwright-core');
const http = require('node:http');
const assert = require('node:assert/strict');
const root=path.resolve(__dirname, '..');
const mocks = {
  'react-i18next': `const t=(key,o)=>(o?.count != null ? key+':'+o.count : key); export const useTranslation=()=>({t,i18n:{language:'en', exists:()=>true}})`,
  'react-hot-toast': `const toast={success:(m)=>window.calls.push({name:'toast',args:m}),error:(m)=>window.calls.push({name:'errorToast',args:m})};export default toast;`,
  '../components/PageMeta':'export default ()=>null;',
  '../components/PageShell':'export default ({children})=>children;',
  '../context/AuthContext': 'export const useAuth=()=>({user:window.signedIn?{id:"u1"}:null});',
  '../api/careers': `const call=(name,args)=>window.calls.push({name,args});
export async function getSalaryInsights(params){call('salary',params);const sample=6;
if(params.title==='unavailable') return {title:params.title,available:false,sample:2,currency_code:params.currency};
if(params.title==='fail') throw new Error('fail');
return {available:true,title:params.title,country:params.country,currency_code:params.currency,sample,from_postings:6,from_reports:0,percentiles:Object.fromEntries(['p10','p25','median','p75','p90'].map((k,i)=>[k,{hourly:20+i,yearly:41600+i*2080}]))}}
export async function listPublicCareerOpenings(params){call('openings',params);return {total:3}}
export async function listCareerEmployers(params){call('employers',params);return {employers:[{slug:'taco-spot',name:'Taco Spot',city:'Pittsburgh',region:'PA'}]}}
export async function submitEmployerSalary(slug,body){call('submit',{slug,body});return {id:1}}`
};
test('salary search, insufficient data and gated report flow', async()=>{
  const b=await build({stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';import {MemoryRouter} from 'react-router-dom';import Page from './src/pages/CareerSalariesPage.jsx';createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={['/careers/salaries']}><Page/></MemoryRouter>);`,resolveDir:root,loader:'jsx'},bundle:true,write:false,jsx:'automatic',loader:{'.css':'empty'},define:{'import.meta.env':'{}'},plugins:[{name:'mock',setup(plugin){plugin.onResolve({filter:/.*/},({path})=>mocks[path]?{path,namespace:'mock'}:undefined);plugin.onLoad({filter:/.*/,namespace:'mock'},({path})=>({contents:mocks[path],loader:'jsx'}))}}]});
  const js=b.outputFiles[0].contents;
  const server=http.createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(js)}else{res.end(`<div id="root"></div><script>window.calls=[];window.signedIn=${req.url.includes('signed')};</script><script src="/app.js"></script>`)}});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  let browser;
  try {
    browser=await chromium.launch({headless:true,channel:'chrome'});
    const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(String(e)));
    const origin='http://127.0.0.1:'+server.address().port;
    await page.goto(origin);
    await page.getByRole('heading',{name:'careers.mk.salaries.findInsights'}).waitFor();
    await page.locator('#sal-title').fill('Welder');
    await page.getByRole('button',{name:'careers.mk.salaries.show'}).click();
    await page.getByText('careers.mk.salaries.needCurrencyOrCountry').waitFor();
    assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.name==='salary').length),0);
    await page.locator('#sal-cur').fill('EUR');
    await page.locator('#sal-region').fill('Bavaria');
    await page.locator('#sal-location').fill('Munich');
    await page.getByRole('button',{name:'careers.mk.salaries.show'}).click();
    await page.getByRole('table').waitFor();
    const args=await page.evaluate(()=>window.calls.find(c=>c.name==='salary').args);
    assert.deepEqual(args,{title:'Welder',country:undefined,region:'Bavaria',currency:'EUR'});
    await page.getByText('careers.mk.salaries.basis:6').waitFor();
    assert.match(await page.getByRole('link',{name:'careers.mk.salaries.viewJobs:3'}).getAttribute('href'),/city=Munich/);
    await page.locator('#sal-title').fill('unavailable');
    await page.getByRole('button',{name:'careers.mk.salaries.show'}).click();
    await page.getByText('careers.mk.salaries.notEnough:2').waitFor();
    assert.equal(await page.getByRole('table').count(),0);
    await page.getByRole('button',{name:'careers.mk.salaries.addPay'}).click();
    assert.match(await page.getByRole('link',{name:'careers.mk.salaries.signInToShare'}).getAttribute('href'),/login\?next=/);
    await page.goto(origin+'/signed');
    await page.getByRole('heading',{name:'careers.mk.salaries.findInsights'}).waitFor();
    await page.locator('#sal-title').fill('Welder');
    await page.locator('#sal-cur').fill('EUR');
    await page.getByRole('button',{name:'careers.mk.salaries.addPay'}).click();
    assert.equal(await page.locator('#sr-title').inputValue(),'Welder');
    assert.equal(await page.locator('#sr-cur').inputValue(),'EUR');
    await page.locator('#sr-employer').fill('Taco');
    await page.getByRole('button',{name:/Taco Spot/}).click();
    assert.equal(await page.locator('#sr-employer').inputValue(),'Taco Spot');
    await page.locator('#sr-amount').fill('31');
    assert.equal(await page.getByRole('button',{name:'careers.mk.salaries.submit'}).isEnabled(),true);
    assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.name==='submit').length),0);
    assert.deepEqual(errors,[]);
  }finally {await browser?.close();server.close()}
});
