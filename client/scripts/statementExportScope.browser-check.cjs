// Isolated export scope regression; all requests are synthetic, no real files
// or account records are downloaded.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const catalog = require('../src/i18n/locales/en/credit.json');
const fixture = `
import React,{useState} from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import ExportPanel from './src/pages/food/StatementExportPanel';
import './src/pages/food/StatementArchivePage.css';
function Page() {
 const [accounts,setAccounts] = useState([
   {accountId:'restaurant-a',restaurantId:1,name:'Demo Kitchen',currencyCode:'JPY'},
   {accountId:'restaurant-b',restaurantId:2,name:'Other authorized restaurant',currencyCode:'KWD'},
   {accountId:'restaurant-c',restaurantId:3,name:'Currency not supplied'},
 ]);
 window.replaceAccounts=setAccounts;
 return <main className="statement-archive-page food-experience food-experience--finance statement-finance-page">
   <ExportPanel product="restaurant" accounts={accounts} />
 </main>;
}
createRoot(document.getElementById('root')).render(<BrowserRouter><Page/></BrowserRouter>);
`;
const mocks = {
  'react-i18next': 'export const useTranslation=()=>({t:window.t,i18n:{resolvedLanguage:"en"}});',
  '../../api/statementExports': `const blocked=()=>{throw Error('unexpected financial operation')};
    export const requestStatementExport=(input,key)=>{window.requests.push({kind:'single',input,key});return Promise.resolve({id:'synthetic-job',state:'failed'});};
    export const getStatementExport=async()=>({id:'synthetic-job',state:'failed'});
    export const requestBulkStatementExport=(items,key)=>{window.requests.push({kind:'bulk',items,key});return Promise.resolve({jobs:[]});};
    export const cancelStatementExport=blocked,retryStatementExport=blocked,getStatementExportManifest=blocked,
      downloadStatementExportFile=blocked,downloadBulkStatementPackage=blocked,downloadAccountingExport=blocked;
    export const listStatementExports=async()=>({items:[]});
  `,
  './axios': 'export default { get:()=>{throw Error("Unexpected network call")} };',
};
const indexCss = fs.readFileSync(path.join(root,'src/index.css'),'utf8').replace(/\/\*[\s\S]*?\*\//g,'');
const themes = [
  indexCss.match(/:root\s*\{[^}]*\}/)?.[0],
  indexCss.match(/html:not\(\.dark\),\s*\[data-theme="light"\]\s*\{[^}]*\}/)?.[0],
].join('\n');

test('statement export preserves known account currency and fails closed on stale or unknown bulk scopes', {timeout:180_000}, async () => {
  const bundle=await build({
    stdin:{resolveDir:root,loader:'jsx',contents:fixture},bundle:true,write:false,outfile:'app.js',jsx:'automatic',
    plugins:[{name:'export-scope-mocks',setup(builder){
      builder.onResolve({filter:/.*/},args=>mocks[args.path]?{path:args.path,namespace:'fixture'}:undefined);
      builder.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:mocks[args.path],loader:'jsx',resolveDir:root}));
    }}],
  });
  const script=bundle.outputFiles.find(file=>file.path.endsWith('.js')).text;
  const css=bundle.outputFiles.find(file=>file.path.endsWith('.css')).text;
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try {
    const page=await browser.newPage({viewport:{width:390,height:844}});
    page.setDefaultTimeout(30_000);
    const errors=[],unexpected=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.hostname!=='localhost'||url.pathname.startsWith('/api/')){unexpected.push(url.pathname);return route.abort();}
      return url.pathname==='/app.js'?route.fulfill({contentType:'text/javascript',body:script}):route.fulfill({
        contentType:'text/html',body:`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
        <style>${themes}*{box-sizing:border-box}body{margin:0;font-family:var(--font-body)}${css}</style></head>
        <body><div id="root"></div><script>window.requests=[];const catalog=${JSON.stringify(catalog).replace(/</g,'\\u003c')};
        window.t=(key,options={})=>(key.split('.').reduce((v,p)=>v?.[p],catalog)||options.defaultValue||key).replace(/{{([A-Za-z0-9_]+)}}/g,(match,name)=>options[name]??match);
        </script><script src="/app.js"></script></body></html>`});
    });
    await page.goto('http://localhost/');
    const account=page.locator('#export-account'),currency=page.locator('#export-currency');
    const submit=page.locator('.statement-finance-export-filters button[type=submit]');
    await account.waitFor();
    assert.equal(await currency.inputValue(),'JPY');
    assert.equal(await currency.getAttribute('readonly')!==null,true);
    await account.selectOption('restaurant-b');
    assert.equal(await currency.inputValue(),'KWD');
    assert.equal(await currency.getAttribute('readonly')!==null,true);
    await page.evaluate(()=>window.replaceAccounts([{accountId:'restaurant-a',restaurantId:1,name:'Demo Kitchen',currencyCode:'JPY'}]));
    await page.waitForFunction(() => document.querySelector('#export-account')?.value === '');
    assert.equal(await account.inputValue(),'');
    assert.equal(await submit.isDisabled(),true);
    assert.equal(await page.evaluate(()=>window.requests.length),0);

    // A formerly selected currency must not be borrowed by another account.
    await page.evaluate(()=>window.replaceAccounts([
      {accountId:'restaurant-a',restaurantId:1,name:'Demo Kitchen',currencyCode:'JPY'},
      {accountId:'restaurant-c',restaurantId:3,name:'Currency not supplied'},
    ]));
    await account.selectOption('restaurant-c');
    assert.equal(await currency.inputValue(),'');
    assert.equal(await submit.isDisabled(),true);
    await currency.fill('USD');
    assert.equal(await submit.isEnabled(),true);
    const bulk=catalog.statements.bulkExport;
    await page.getByRole('button',{name:bulk.title,exact:true}).click();
    await page.getByRole('checkbox',{name:'Currency not supplied',exact:true}).check();
    assert.equal(await page.getByRole('button',{name:bulk.startBulk,exact:true}).isDisabled(),true);
    assert.equal(await page.evaluate(()=>window.requests.length),0);

    await page.getByRole('checkbox',{name:'Demo Kitchen · JPY',exact:true}).check();
    await page.evaluate(()=>window.replaceAccounts([{accountId:'restaurant-a',restaurantId:1,name:'Demo Kitchen',currencyCode:'JPY'}]));
    await page.getByRole('checkbox',{name:'Currency not supplied',exact:true}).waitFor({state:'detached'});
    assert.equal(await page.getByRole('button',{name:bulk.startBulk,exact:true}).isDisabled(),true);
    assert.equal(await page.evaluate(()=>window.requests.length),0);

    await account.selectOption('restaurant-a');
    assert.equal(await currency.inputValue(),'JPY');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
    await submit.click();
    await page.waitForFunction(()=>window.requests.length===1);
    const [request]=await page.evaluate(()=>window.requests);
    assert.equal(request.kind,'single');
    assert.equal(request.input.product,'restaurant');
    assert.equal(request.input.restaurantId,1);
    assert.equal(request.input.currencyCode,'JPY');
    assert.equal(request.input.format,'csv');
    assert.ok(request.key);
    assert.deepEqual(errors,[]);
    assert.deepEqual(unexpected,[]);
  } finally {await browser.close();}
});
