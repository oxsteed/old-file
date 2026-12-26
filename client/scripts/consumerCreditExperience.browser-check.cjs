const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');
const root = path.resolve(__dirname,'..');

test('restaurant wallet scopes cannot leak across switches; partner totals stay per currency; native modal is keyboard safe', async () => {
  const mockedFood = `
    import { formatCreditMinorUnits } from './src/lib/creditCurrency';
    export const formatFoodMoney = formatCreditMinorUnits;
    const wait = ms => new Promise(r=>setTimeout(r,ms));
    const rows = [{restaurantId:'A',restaurantName:'Bistro Alpha',currencyCode:'USD',balanceCents:10000,reservedCents:1200,status:'active'}, {restaurantId:'B',restaurantName:'Bistro Beta',currencyCode:'JPY',balanceCents:2500,status:'active'}, {restaurantId:'C',restaurantName:'Bistro Gamma',currencyCode:'KWD',balanceCents:1000,status:'active'}];
    export const listMyFoodRestaurantWallets = async()=>rows;
    export const getMyFoodRestaurantWallet = async id=>{await wait(id==='B'? (window.failB?3000:1000):80); if(id==='B' && window.failB) throw Error('fixture'); return {...rows.find(x=>x.restaurantId===id),transactions:[]};};
    export const getFoodRestaurant = async id=>({restaurant:{display_name:rows.find(x=>x.restaurantId===id).restaurantName,currency_code:rows.find(x=>x.restaurantId===id).currencyCode}});
    export const getRestaurantTopupEligibility = async()=>({eligibility:{status:'approved'},loadOptions:{card:true,manual:true}});
    export const listFoodWalletCreditRequests = async()=>[];
    export const listFoodWalletHolds = async()=>[];
    export const listFoodWalletTransfers = async()=>[];
    export const getFoodRestaurantOxsteedCreditLedger = async()=>({ledger:{ledgerCode:'LDG',status:'active',currencyCode:'USD',payableAccount:{balanceCents:12500},reserveAccount:{balanceCents:300},totalFundedCents:13500}});
    export const listFoodRestaurantOxsteedCreditTransactions = async()=>({transactions:[],pagination:{hasMore:false}});
    export const listFoodRestaurantOxsteedCreditSettlements = async()=>({settlements:[{id:'a',netCents:1234,currencyCode:'USD',status:'pending'},{id:'b',netCents:1234,currencyCode:'JPY',status:'approved'},{id:'c',netCents:1234,currencyCode:'KWD',status:'pending'}],pagination:{hasMore:true}});
    const guarded = async()=>{window.writes++;throw Error('forbidden fixture write');};
    export const cancelFoodWalletCreditRequest=guarded,cancelFoodWalletPaymentSession=guarded,createFoodWalletCreditDispute=guarded,createFoodWalletPaymentSession=guarded,createRestaurantTopupIntent=guarded,getRestaurantTopup=guarded,issueRestaurantTopupStepupChallenge=guarded,releaseFoodWalletHold=guarded,requestFoodWalletCredit=guarded,transferFoodWalletCredit=guarded,uploadFoodWalletLoadProof=guarded,downloadFoodRestaurantOxsteedCreditReport=guarded;
  `;
  const mocks = {
    '../../api/food': mockedFood,
    '../../components/Navbar':'export default ()=>null;',
    '../../components/Footer':'export default ()=>null;',
    '../../components/PageMeta':'export default ()=>null;',
    './foodShared':'export const apiErrorMessage=(e,f)=>f;',
    '../../utils/pwaInstall':'export const notifyMoneyMoment=()=>{};',
    '@stripe/stripe-js':'export const loadStripe=()=>null;',
    '@stripe/react-stripe-js':'export const CardElement=()=>null,Elements=({children})=>children,useElements=()=>null,useStripe=()=>null;',
    'react-hot-toast':'export default {success(){},error(){}};',
    'react-i18next':`const t=(key,o={})=>{let v=key.split('.').reduce((a,b)=>a?.[b],window.catalog);return String(v??o.defaultValue??key).replace(/{{(.*?)}}/g,(_,x)=>o[x.trim()]??'');};export const useTranslation=()=>({t,i18n:{language:'en'}});`,
  };
  const bundle=await build({
    stdin:{resolveDir:root,loader:'jsx',contents:`import React from 'react';import {createRoot} from 'react-dom/client';import {BrowserRouter} from 'react-router-dom';import RestaurantCredit from './src/pages/food/RestaurantCreditPage'; import Partner from './src/pages/food/OxsteedCreditPartnerManager';import Wallets from './src/pages/food/WalletRestaurantWallets';createRoot(document.getElementById('root')).render(<BrowserRouter>{location.pathname==='/partner'?<Partner restaurant={{id:'A',currency_code:'USD'}}/>:location.pathname==='/wallet-list'?<Wallets/>:<RestaurantCredit/>}</BrowserRouter>);`},
    bundle:true,write:false,format:'esm',jsx:'automatic',plugins:[{name:'fixture',setup(builder){builder.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'fixture'}:undefined);builder.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));builder.onLoad({filter:/\.css$/},()=>({contents:'',loader:'js'}));}}]
  });
  const css=['src/index.css','src/components/TenantIdentity.css','src/pages/food/RestaurantCreditPage.css','src/pages/food/OxsteedCreditPage.css','src/styles/FoodExperience.css','src/styles/FoodFinanceExperience.css','src/pages/food/ConsumerCreditExperience.css'].map(f=>fs.readFileSync(path.join(root,f),'utf8')).join('\n');
  const catalog=JSON.parse(fs.readFileSync(path.join(root,'src/i18n/locales/en/credit.json')));
  const server=http.createServer((req,res)=>{
    if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle.outputFiles[0].contents);return;}
    res.setHeader('Content-Type','text/html');res.end(`<html data-theme="light"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body><div id="root"></div><script>window.catalog=${JSON.stringify(catalog)};window.writes=0;</script><script type="module" src="/app.js"></script></body></html>`);
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  let browser;
  try{
    browser=await chromium.launch({channel:'chrome',headless:true});
    const page=await browser.newPage({viewport:{width:390,height:844}});
    const base='http://127.0.0.1:'+server.address().port;
    await page.goto(base+'/restaurant-credit?restaurantId=A');
    await page.locator('.credit-balance-heading').getByText('$88.00').waitFor();
    await page.locator('.credit-actions button').first().click();
    await page.locator('dialog[open]').waitFor();
    assert.equal(await page.locator('dialog[open] .credit-modal-close').evaluate(el=>document.activeElement===el),true);
    await page.keyboard.press('Escape');
    await page.locator('dialog').waitFor({state:'detached'});
    await page.evaluate(()=>window.failB=true);
    await page.locator('.credit-hero-actions select').selectOption('B');
    await page.locator('.credit-loading').waitFor();
    assert.equal(await page.locator('.credit-actions').count(),0);
    await page.getByRole('alert').waitFor();
    assert.equal(await page.locator('.credit-balance-heading').count(),0);
    await page.evaluate(()=>window.failB=false);
    await page.locator('.credit-hero-actions select').selectOption('C');
    await page.locator('.credit-hero-actions select').selectOption('B');
    await page.locator('.credit-hero-actions select').selectOption('A');
    await page.locator('.credit-balance-heading').getByText('$88.00').waitFor();
    await page.waitForTimeout(1200);
    assert.equal(await page.locator('.credit-balance-heading').getByText('$88.00').count(),1);
    assert.equal(await page.evaluate(()=>window.writes),0);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await page.screenshot({path:'/tmp/credit-restaurant-mobile.png',fullPage:true});
    await page.goto(base+'/partner');
    await page.locator('.fd-ox-credit-summary').first().getByText('$12.34 USD',{exact:true}).waitFor();
    assert.match(await page.locator('.fd-ox-credit-summary').first().innerText(),/JPY/);
    assert.match(await page.locator('.fd-ox-credit-summary').first().innerText(),/KWD/);
    assert.equal(await page.evaluate(()=>window.writes),0);
    await page.goto(base+'/wallet-list');
    await page.getByText('$88.00 USD',{exact:true}).waitFor();
    assert.match(await page.locator('.cc-restaurant-wallet-list').innerText(),/JPY/);
    assert.match(await page.locator('.cc-restaurant-wallet-list').innerText(),/KWD/);
    assert.equal(await page.evaluate(()=>window.writes),0);
  } finally { await browser?.close();await new Promise(r=>server.close(r)); }
});
