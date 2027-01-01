// Mount the real regional admin pricing editor, actual confirmation dialog and money parser.
const test = require('node:test'), assert = require('node:assert/strict'), path = require('node:path'), http = require('node:http');
const { build } = require('esbuild'), { chromium } = require('playwright-core');
const root = path.resolve(__dirname, '..');
const entry = `
import React from 'react'; import {createRoot} from 'react-dom/client'; import Page from './src/admin/pages/super/PricingOverrides';
createRoot(document.getElementById('root')).render(<Page/>);
`;
const en = require('../src/locales/en.json');
const mocks = {
  'react-i18next': `const catalog=${JSON.stringify({superPricingOverrides:en.superPricingOverrides,superFeeConfig:en.superFeeConfig,superPlatformSettings:en.superPlatformSettings,superConversations:en.superConversations,common:en.common})};export const useTranslation=()=>({t:(key,opts={})=>{const v=key.split('.').reduce((o,k)=>o?.[k],catalog);return (typeof v==='string'?v:opts.defaultValue??key).replace(/\\{\\{(\\w+)\\}\\}/g,(_,n)=>opts[n]??'')}});`,
  '../../../hooks/useAuth': "export const useAuth=()=>({user:{id:'admin-fixture',role:'super_admin'}})",
  '../../../lib/adminApi': `const send=async(url,body)=>{const r=await fetch('/api'+url,{method:body?'PUT':'GET',headers:{'content-type':'application/json'},body:body?JSON.stringify(body):undefined});const data=await r.json();if(!r.ok)throw Object.assign(Error(data.error),{response:{data,status:r.status}});return {data};};export default {get:u=>send(u),put:(u,b)=>send(u,b)};`,
  'react-hot-toast': "export default {success:()=>{},error:()=>{}}",
};
test('real admin regional override refuses fractional yen, clears amount on currency change, sends exact reviewed minor and version, preserves error', {timeout:60000}, async()=>{
 const bundle=await build({stdin:{contents:entry,loader:'jsx',resolveDir:root},bundle:true,write:false,outfile:'app.js',jsx:'automatic',define:{'import.meta.env':'{}'},plugins:[{name:'fixture',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'fixture'}:undefined);b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
 let row={id:1,country_code:'JP',currency_code:'JPY',price_cents:'3200',version:'a'.repeat(64),is_active:true,stripe_price_id:null};
 const requests=[];let reject=true;
 const server=http.createServer(async(req,res)=>{
  if(req.url==='/app.js'){res.setHeader('content-type','application/javascript');return res.end(bundle.outputFiles.find(f=>f.path.endsWith('.js')).text);}
  if(req.url==='/api/admin/pricing-overrides'){res.setHeader('content-type','application/json');return res.end(JSON.stringify({overrides:[row]}));}
  if(req.url==='/api/admin/pricing-overrides/comparison'){res.setHeader('content-type','application/json');return res.end(JSON.stringify({by_currency:{}}));}
  if(req.url==='/api/admin/pricing-overrides/JP'){let body='';for await(const c of req)body+=c;const input=JSON.parse(body);requests.push(input);res.setHeader('content-type','application/json');
   if(reject){res.statusCode=409;return res.end(JSON.stringify({error:'Regional price changed; reload before saving'}));}
   row={...row,price_cents:input.price_cents,currency_code:input.currency_code,version:'b'.repeat(64)};
   return res.end(JSON.stringify({success:true,pricing:row}));
  }
  res.setHeader('content-type','text/html');res.end('<!doctype html><html><head><meta name=viewport content="width=device-width"></head><body><div id=root></div><script src="/app.js"></script></body></html>');
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'})});
 try{
  const page=await browser.newPage();await page.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());
  await page.goto(origin);
  await page.getByText('3200',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Edit',exact:true}).click();
  const amount=page.getByRole('textbox',{name:'Price',exact:true});
  await amount.fill('12.1');await page.getByRole('textbox',{name:'Why this change?'}).fill('Updated offer');await page.getByRole('button',{name:'Save',exact:true}).click();
  assert.equal(requests.length,0);assert.equal(await page.getByRole('dialog').count(),0);
  await page.getByRole('combobox',{name:'Currency'}).selectOption('KWD');assert.equal(await amount.inputValue(),'');
  await amount.fill('1.234');await page.getByRole('button',{name:'Save',exact:true}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Save',exact:true}).click();
  await page.getByText('Regional price changed; reload before saving',{exact:true}).waitFor();
  assert.deepEqual(requests,[{price_cents:1234,expectedVersion:'a'.repeat(64),currency_code:'KWD',reason:'Updated offer'}]);
  reject=false;
  await page.getByRole('dialog').getByRole('button',{name:'Save',exact:true}).click();
  await page.getByText('1.234',{exact:true}).waitFor();
  assert.equal(requests.length,2);
 }finally{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
});
