const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');

test('catalog filters real rows, preserves editor state and fails closed for scoped or failed reads', async () => {
  const root = path.resolve(__dirname, '..');
  const resources = Object.fromEntries(['en', 'ar'].map(lang => [lang, require(`../src/locales/${lang}.json`)]));
  const mocks = {
    '../../api/food': `export const getManagedFoodMenu=async()=>{if(window.failRead)throw Error('fixture');return {canEditBrandMenu:!window.readOnly,menu:[{id:1,name:'Main dishes',items:[{id:11,name:'Fixture chicken',category_id:1,price_cents:1200,is_available:true,publication_status:'published',modifierGroups:[{id:77,name:'Side choice',options:[{name:'Rice'}]}]},{id:12,name:'Fixture plantains',category_id:1,price_cents:500,is_available:false,publication_status:'draft'}]},{id:2,name:'Drinks',items:[{id:13,name:'Fixture juice',category_id:2,price_cents:400,is_available:true,publication_status:'published'}]}]}};export const formatFoodMoney=(amount,currency)=>new Intl.NumberFormat('en',{style:'currency',currency}).format(amount/100);
    export const createFoodCategory=async()=>{},createFoodMenuItem=async()=>({id:99}),createFoodModifierGroup=async()=>{},deleteFoodCategory=async()=>{},deleteFoodModifierGroup=async()=>{},duplicateFoodMenuItem=async()=>{},updateFoodCategory=async()=>{},updateFoodMenuItem=async(_id,item,payload)=>window.writes.push({item,payload}),updateFoodModifierGroup=async()=>{},uploadFoodAsset=async()=>({});`,
    '../../api/restaurants': 'export const listMenuFoodCosts=async()=>({food_costs:[]});',
    './foodShared': 'export const apiErrorMessage=(_error,fallback)=>fallback;',
    '../../components/quick/QuickMenuImport': 'export default ()=>null;',
    '../../components/writing/WritingAssistant': 'export default ()=>null;',
    'react-hot-toast': 'export default {error(){},success(){}};',
    'react-i18next': 'export const useTranslation=()=>({t:window.translate});'
  };
  const out = await build({ stdin:{resolveDir:root,loader:'jsx',contents:`import React from 'react';import{createRoot}from'react-dom/client';import{MemoryRouter}from'react-router-dom';import Manager from './src/pages/food/RestaurantMenuManager';
  let resources=${JSON.stringify(resources)},rev=0;window.writes=[];const root=createRoot(document.getElementById('root'));window.render=(lang='en')=>{window.translate=(key,defaultValue,args={})=>{let value=key.split('.').reduce((o,k)=>o?.[k],resources[lang]);if(typeof defaultValue==='object'){args=defaultValue;defaultValue=key}return Object.entries(args).reduce((s,[k,v])=>s.replaceAll('{{'+k+'}}',String(v)),typeof value==='string'?value:defaultValue||key)};root.render(<MemoryRouter><div className="food-experience food-experience--operator"><Manager key={++rev} restaurant={{id:3,currency_code:'USD'}} t={window.translate}/></div></MemoryRouter>)};window.render();`},bundle:true,write:false,jsx:'automatic',loader:{'.css':'empty'},plugins:[{name:'catalog-fixtures',setup(p){p.onResolve({filter:/.*/},a=>Object.hasOwn(mocks,a.path)?{path:a.path,namespace:'fixture'}:undefined);p.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'jsx'}));}}]});
  const css=['src/styles/FoodPages.css','src/styles/FoodExperience.css','src/pages/food/RestaurantCatalog.css'].map(file=>fs.readFileSync(path.join(root,file),'utf8')).join('\n');
  const server=http.createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(out.outputFiles[0].contents)}else{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0;padding:8px}button,input,select{font:inherit}input,select{max-width:100%}${css}</style><div id="root"></div><script type="module" src="/app.js"></script>`)}});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  let browser;
  try{
    browser=await chromium.launch({channel:'chrome',headless:true});
    const page=await browser.newPage({viewport:{width:1280,height:900}}), errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.getByText('Fixture chicken',{exact:true}).waitFor();
    assert.equal(await page.locator('.fd-menu-owner-item').count(),3);
    const search=page.getByRole('searchbox',{name:resources.en.food.inv.searchItems});
    await search.fill('plantains');
    assert.equal(await page.locator('.fd-menu-owner-item').count(),1);
    await search.fill('');
    await page.getByLabel(resources.en.food.merchant.statusLabel,{exact:true}).selectOption('draft');
    assert.equal(await page.locator('.fd-menu-owner-item').count(),1);
    await page.getByLabel(resources.en.food.merchant.statusLabel,{exact:true}).selectOption('');
    await page.getByLabel(resources.en.food.storeMenu.availability,{exact:true}).selectOption('soldOut');
    assert.equal(await page.locator('.fd-menu-owner-item').count(),1);
    await page.getByLabel(resources.en.food.storeMenu.availability,{exact:true}).selectOption('');
    await page.getByRole('button',{name:resources.en.food.inv.tab_modifiers,exact:true}).click();
    assert.equal(await page.locator('.fd-menu-owner-item').count(),1);
    await page.getByText(/Side choice/).waitFor();
    await page.getByRole('button',{name:resources.en.food.inv.kpi_items,exact:true}).click();
    const row=page.locator('.fd-menu-owner-item').filter({hasText:'Fixture chicken'});
    await row.getByRole('button',{name:resources.en.food.common.edit || "Edit",exact:true}).click();
    const dialog=page.getByRole('dialog');
    await dialog.waitFor();
    assert.equal(await page.locator('#menu-item-name').inputValue(),'Fixture chicken');
    await page.locator('#menu-item-name').fill('Unsaved fixture');
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'detached'});
    await row.getByRole('button',{name:resources.en.food.common.edit || "Edit",exact:true}).click();
    assert.equal(await page.locator('#menu-item-name').inputValue(),'Fixture chicken');
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(()=>window.writes.length),0,'closing never writes');
    await page.evaluate(()=>{document.documentElement.dir='rtl';window.render('ar')});
    await page.getByText('Fixture chicken',{exact:true}).waitFor();
    await page.setViewportSize({width:390,height:850});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
    await page.evaluate(()=>{window.readOnly=true;window.render('en')});
    await page.getByText('Fixture chicken',{exact:true}).waitFor();
    assert.equal(await page.locator('.fd-menu-owner-select input').count(),0);
    assert.equal(await page.locator('.fd-menu-owner-actions').count(),0);
    await page.evaluate(()=>{window.readOnly=false;window.failRead=true;window.render('en')});
    await page.getByRole('alert').waitFor();
    assert.equal(await page.locator('.fd-menu-manager-empty').count(),0,'failed load is not empty');
    assert.deepEqual(errors,[]);
  }finally{if(browser)await browser.close();await new Promise(r=>server.close(r));}
});
