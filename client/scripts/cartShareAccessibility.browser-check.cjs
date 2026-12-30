const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
test('cart share stays reachable across core locales, returns focus, and does not claim denied clipboard write',{timeout:90000},async()=>{
 const root=path.resolve(__dirname,'..');
 const locales=Object.fromEntries(['en','es','fr','ht','ar'].map(l=>[l,{translation:JSON.parse(fs.readFileSync(path.join(root,'src/locales',l+'.json')))}]));
 const mocks={
  '../hooks/useShoppingCart':`export default ()=>({cart:{name:'Synthetic cart',currency:'USD'},items:[{id:1,product_name:'Synthetic product',quantity:2,unit_price_cents:100}],loading:false,isItemPending:()=>false,calculateTotals:()=>({subtotal:200}),shareCart:async()=>({shareUrl:'https://example.invalid/share/synthetic',sharedCartId:'synthetic'}),updateCart:async()=>{},updateItem:async()=>{},removeItem:async()=>{}});`,
  '../api/marketplaceApi':`export const shareApi={};`, '../components/PageMeta':`export default()=>null;`, '../components/PageLoadingState':`export default()=>null;`,
  'sonner':`export const toast={success:m=>window.copyNotices.push({kind:'success',m}),error:m=>window.copyNotices.push({kind:'error',m})};`,
 };
 const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`import React from 'react';import{createRoot}from'react-dom/client';import{MemoryRouter}from'react-router-dom';import{createInstance}from'i18next';import{I18nextProvider}from'react-i18next';import Cart from './src/pages/ShoppingCartPage';
 const i=createInstance();await i.init({lng:'en',fallbackLng:'en',resources:${JSON.stringify(locales)}});window.changeLang=l=>i.changeLanguage(l); window.copyNotices=[];Object.defineProperty(navigator,'clipboard',{value:{writeText:async()=>{throw Error('denied')}}});createRoot(document.getElementById('root')).render(<I18nextProvider i18n={i}><MemoryRouter><Cart/></MemoryRouter></I18nextProvider>);`},bundle:true,write:false,format:'esm',jsx:'automatic',loader:{'.css':'empty'},define:{'import.meta.env':'{}'},plugins:[{name:'cart-fixture',setup(p){p.onResolve({filter:/.*/},a=>Object.hasOwn(mocks,a.path)?{path:a.path,namespace:'mock'}:undefined);p.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
 const css=fs.readFileSync(path.join(root,'src/styles/ShoppingCartPage.css'),'utf8');
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try {
 const page=await browser.newPage(); const errors=[];page.on('pageerror',err=>errors.push(err.message));
 await page.route('http://127.0.0.1/**',r=>new URL(r.request().url()).pathname==='/fixture.js'?r.fulfill({contentType:'text/javascript',body:bundle.outputFiles[0].text}):r.fulfill({contentType:'text/html',body:`<meta name="viewport" content="width=device-width"><style>body{margin:0}*{box-sizing:border-box}${css}</style><div id="root"></div><script type="module" src="/fixture.js"></script>`}));
 await page.goto('http://127.0.0.1/'); await page.waitForFunction(()=>typeof window.changeLang==='function');
 await page.getByText('Synthetic product',{exact:true}).waitFor();
 for(const [lang,resources] of Object.entries(locales)){
  await page.evaluate(l=>{document.documentElement.dir=l==='ar'?'rtl':'ltr';return window.changeLang(l);},lang);
  const tr=resources.translation;
  const share=page.getByRole('button',{name:tr.marketplace.shareCart,exact:true});
  await share.click();const dialog=page.getByRole('dialog');await dialog.waitFor();
  for(const width of [320,360,390]){
   await page.setViewportSize({width,height:300});const metrics=await dialog.evaluate(d=>{const panel=d.getBoundingClientRect(),children=[...d.querySelectorAll('button,input')];return children.map(c=>{const b=c.getBoundingClientRect();return b.left>=panel.left-1&&b.right<=panel.right+1})});assert.ok(metrics.every(Boolean),lang+' '+width);
  }
  await dialog.getByRole('button',{name:tr.common.copy,exact:true}).click();
  assert.equal(await page.evaluate(()=>window.copyNotices.at(-1).kind),'error');
  assert.equal(await dialog.locator('input').evaluate(i=>i.selectionEnd===i.value.length && i.selectionStart===0),true);
  await page.keyboard.press('Escape');await dialog.waitFor({state:'detached'});assert.equal(await share.evaluate(el=>el===document.activeElement),true);
 }
 assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
