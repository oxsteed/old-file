// Employee-only pay, tips and training behavior with synthetic API responses.
// No live network, payroll, document upload, signature, or money mutation.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const captures = fs.mkdtempSync(path.join(os.tmpdir(), 'oxsteed-personal-workforce-'));
const catalogs = Object.fromEntries(['en', 'ar'].map((language) => [
  language, JSON.parse(fs.readFileSync(path.join(root, 'src/locales', `${language}.json`), 'utf8')),
]));
const fixture = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import MyPay from './src/pages/food/RestaurantMyPayPanel';
import MyTips from './src/pages/food/RestaurantMyTipsPanel';
import { TrainingPanel } from './src/pages/food/RestaurantTrainingPanels';
import './src/pages/food/RestaurantEmployeePortalPage.css';
import './src/styles/FoodPages.css';
const restaurant = { id: 2, display_name:'Demo Kitchen', currency_code:'JPY', effective_role:'employee', permissions:[] };
const owner = {...restaurant, effective_role:'owner', permissions:['*']};
const route = location.pathname;
createRoot(document.getElementById('root')).render(
 route === '/pay' ? <MyPay restaurant={restaurant} /> :
 route === '/tips' ? <MyTips restaurant={restaurant} /> :
 <TrainingPanel t={window.t} restaurant={route === '/staff' ? restaurant : owner}
   isManager={route === '/manager'} />
);
`;
const apiNames = [
  'getMyPay', 'getMyPayStub', 'listMyPayStubs', 'declareMyCashTip', 'getMyTips',
  'listTrainingModules', 'createTrainingModule', 'updateTrainingModule', 'deleteTrainingModule',
  'listRestaurantStaff', 'assignTrainingModule', 'listTrainingAssignments', 'startTrainingAssignment',
  'listTrainingCompletions', 'listTrainingAutoAssignRules', 'createTrainingAutoAssignRule',
  'deleteTrainingAutoAssignRule', 'listSops', 'listStaffDocumentPage', 'listSopAcknowledgementPage',
  'uploadStaffDocument', 'verifyStaffDocument', 'deleteStaffDocument', 'downloadStaffDocument', 'acknowledgeSop',
];
const mocks = {
  'react-i18next': 'export const useTranslation=()=>({t:window.t,i18n:{language:window.language}});',
  'react-hot-toast': 'export default { success:()=>{}, error:()=>{} };',
  // Strict SOP download imports the authenticated API client directly. Mock
  // that boundary too; this fixture must never initialize a real Vite API client.
  '../../api/axios': 'export default {get:(...args)=>window.request("getSopSignature",args)};',
  '../../api/restaurants': apiNames.map((name) => `export const ${name}=(...args)=>window.request('${name}',args);`).join('\n'),
  '../../api/restaurantsOffline': 'export const submitTrainingQuizOffline=(...args)=>window.request("submitTrainingQuizOffline",args);',
  './restaurantOperationsContext': `export const permits=(restaurant,code)=>restaurant.effective_role==='owner'||restaurant.permissions.includes('*')||restaurant.permissions.includes(code);
    export const storeInstant=()=>null;`,
};
const index = fs.readFileSync(path.join(root, 'src/index.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const themes = [
  index.match(/:root\s*\{[^}]*\}/)?.[0],
  index.match(/html:not\(\.dark\),\s*\[data-theme="light"\]\s*\{[^}]*\}/)?.[0],
].join('\n');
assert.ok(themes.includes('--font-body:'));

const setup = `
window.calls=[];
window.request=async(name,args)=>{
 window.calls.push({name,args});
 const period={from_date:'2026-10-01',to_date:'2026-10-31'};
 const line={regular_hours:10,overtime_hours:0,doubletime_hours:0,regular_wages_cents:12345,
   overtime_wages_cents:0,doubletime_wages_cents:0,meal_break_premium_cents:0,
   predictability_premium_cents:0,gross_tips_cents:0,tip_out_cents:0,tip_in_cents:0,
   net_tips_cents:0,total_pay_cents:12345};
 if (name==='getMyPay') return {...period,currency:'JPY',
   employee:{...line,hours:10,tips_by_currency:{BHD:{net_tips_cents:1234}}},
   transparency:{hourly_wage_cents:null,unknowns:['rate_missing']}};
 if (name==='listMyPayStubs') return [{pay_run_id:12,period_from:'2026-09-01',period_to:'2026-09-30',
   status:'finalized',total_pay_cents:5678},{pay_run_id:13,period_from:'2026-08-01',period_to:'2026-08-31',status:'paid',total_pay_cents:900}];
 if (name==='getMyPayStub') {
   const id=args[1];
   return {pay_run:{id,status:id===12?'finalized':'paid',period_from:'2026-09-01',period_to:'2026-09-30',
     totals:id===12?{currency:'BHD'}:{}},line:{...line,total_pay_cents:id===12?5678:900}};
 }
 if (name==='getMyTips') return {...period,currencies:[
   {currency:'JPY',gross_tips_cents:1234,tip_out_cents:0,tip_in_cents:0,net_tips_cents:1234},
   {currency:'BHD',gross_tips_cents:5678,tip_out_cents:0,tip_in_cents:0,net_tips_cents:5678}
 ],cash_tips:[
   {id:1,business_date:'2026-10-10',currency_code:'BHD',amount_cents:1234,status:'pending'},
   {id:2,business_date:'2026-10-11',currency_code:null,amount_cents:50,status:'confirmed'}
 ]};
 if (name==='listTrainingAssignments') return [
   {id:7,module_id:8,module_title:'Synthetic lesson',status:'assigned',attempts_used:0,max_attempts:3,is_mine:true},
   {id:9,module_id:9,module_title:'Coworker only lesson',status:'assigned',is_mine:false}
 ];
 if (name==='startTrainingAssignment') return {id:7,module_id:8,current_attempt_id:'00000000-0000-4000-8000-000000000007',module:{id:8,title:'Synthetic lesson',
   content:'Wash hands.',current_version:2,questions:[{id:1,question:'Question?',options:['Option A','Option B']}]}};
 if (name==='submitTrainingQuizOffline') return {queued:true};
 if (name==='listStaffDocumentPage') return {documents:[{id:1,title:'Own certificate',doc_type:'certificate_food_handler',
   verification_status:'verified',restaurant_id:'2',download_authenticated:true,size_bytes:'17',original_filename:'fixture.pdf'}],hasMore:false};
 if (name==='downloadStaffDocument') return new Blob(['synthetic-payload'],{type:'application/octet-stream'});
 if (name==='listSopAcknowledgementPage') return {acknowledgements:[{id:1,sop_title:'Own acknowledgement',sop_version:1,
   is_mine:true,is_current:true}],hasMore:false};
 if (name==='listSops'||name==='listTrainingModules'||name==='listTrainingCompletions'||name==='listRestaurantStaff') return [];
 throw Error('Unexpected fixture API: '+name);
};
`;

test('personal workforce preserves currency and scope, and training uses its own assignment version', { timeout: 60_000 }, async () => {
  const bundle = await build({
    stdin: { resolveDir: root, loader: 'jsx', contents: fixture }, bundle: true,
    write: false, outfile: 'app.js', jsx: 'automatic', loader: { '.svg': 'dataurl', '.png': 'dataurl' },
    plugins: [{ name: 'workforce-fixture', setup(builder) {
      builder.onResolve({ filter: /.*/ }, ({ path: target }) =>
        Object.hasOwn(mocks, target) ? { path: target, namespace: 'fixture' } : undefined);
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path: target }) =>
        ({ contents: mocks[target], loader: 'jsx', resolveDir: root }));
    } }],
  });
  const js = bundle.outputFiles.find((file) => file.path.endsWith('.js')).text;
  const css = bundle.outputFiles.find((file) => file.path.endsWith('.css')).text;
  const browser = await chromium.launch({ headless: true, channel: 'chrome' });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const errors = [], unexpected = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.hostname !== 'workforce.test' || url.pathname.startsWith('/api/')) {
        unexpected.push(url.pathname);
        return route.abort();
      }
      if (url.pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: js });
      const language = url.searchParams.get('language') === 'ar' ? 'ar' : 'en';
      const dark = url.searchParams.get('theme') === 'dark';
      const catalog = JSON.stringify(catalogs[language]).replace(/</g, '\\u003c');
      return route.fulfill({ contentType: 'text/html', body: `<!doctype html>
        <html lang="${language}" dir="${language === 'ar' ? 'rtl' : 'ltr'}" class="${dark ? 'dark' : ''}">
        <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
        <style>${themes}*{box-sizing:border-box}body{margin:0;padding:14px;font-family:var(--font-body);background:var(--color-bg);color:var(--color-text)}${css}</style>
        <div id="root"></div><script>window.language='${language}';const catalog=${catalog};
        window.t=(key,options={})=>(key.split('.').reduce((v,p)=>v?.[p],catalog)||options.defaultValue||key).replace(/{{([A-Za-z0-9_]+)}}/g,(match,name)=>options[name]??match);
        ${setup}</script><script src="/app.js"></script></html>` });
    });
    await page.goto('http://workforce.test/pay');
    await page.locator('.ep-finance-hero strong').first().waitFor();
    assert.equal(await page.locator('.ep-finance-hero strong').first().innerText(), new Intl.NumberFormat('en',{style:'currency',currency:'JPY'}).format(12345));
    assert.match(await page.locator('.ep-pay-stubs').innerText(), /5,678 minor units; currency not recorded/);
    await page.getByRole('button', { name: 'View stub', exact: true }).first().click();
    await page.locator('.ep-pay-stub-detail .ep-finance-hero strong').waitFor();
    assert.equal(await page.locator('.ep-pay-stub-detail .ep-finance-hero strong').innerText(),
      new Intl.NumberFormat('en',{style:'currency',currency:'BHD'}).format(5.678));
    await page.getByRole('button', { name: 'View stub', exact: true }).nth(1).click();
    await page.locator('.ep-pay-stub-detail .ep-finance-hero strong').waitFor();
    assert.match(await page.locator('.ep-pay-stub-detail .ep-finance-hero strong').innerText(), /900 minor units; currency not recorded/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth+1), false);
    await page.screenshot({path:path.join(captures,'pay-mobile.png'),fullPage:true});

    await page.goto('http://workforce.test/tips');
    await page.locator('.ep-tip-bucket').first().waitFor();
    assert.equal(await page.locator('.ep-tip-bucket .ep-finance-hero strong').first().innerText(),
      new Intl.NumberFormat('en',{style:'currency',currency:'JPY'}).format(1234));
    assert.equal(await page.locator('.ep-tip-bucket .ep-finance-hero strong').nth(1).innerText(),
      new Intl.NumberFormat('en',{style:'currency',currency:'BHD'}).format(5.678));
    assert.match(await page.locator('.ep-tip-declaration').first().innerText(), /Pending/);
    assert.match(await page.locator('.ep-tip-declaration').nth(1).innerText(), /50 minor units; currency not recorded/);
    await page.screenshot({path:path.join(captures,'tips-mobile.png'),fullPage:true});
    await page.goto('http://workforce.test/tips?language=ar&theme=dark');
    await page.locator('.ep-tip-bucket').first().waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth+1), false);
    await page.screenshot({path:path.join(captures,'tips-rtl-dark.png'),fullPage:true});

    // A manager in the personal employee portal gets only own assignments and
    // never requests authoring, coworker staff documents, or signatures.
    await page.goto('http://workforce.test/personal');
    await page.getByText('Synthetic lesson',{exact:true}).waitFor();
    assert.equal(await page.getByText('Coworker only lesson',{exact:true}).count(),0);
    assert.deepEqual(await page.evaluate(() => window.calls),[
      {name:'listTrainingAssignments',args:[2,{mine:'1'}]},
    ]);
    await page.getByRole('button',{name:'Start',exact:true}).click();
    await page.getByText('Wash hands.',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Take quiz',exact:true}).click();
    await page.getByRole('radio',{name:'Option A',exact:true}).check();
    assert.equal(await page.locator('progress').getAttribute('value'),'1');
    await page.getByRole('button',{name:'Submit quiz',exact:true}).click();
    await page.getByText('Saved offline. Will sync when back online.',{exact:true}).waitFor();
    const submission = await page.evaluate(() => window.calls.find((call) => call.name==='submitTrainingQuizOffline'));
    assert.deepEqual(submission.args,[2,7,{answers:[0],moduleVersion:2,attemptId:'00000000-0000-4000-8000-000000000007'}]);
    await page.getByRole('button',{name:'Done',exact:true}).click();
    await page.getByText('Synthetic lesson',{exact:true}).waitFor();
    await page.screenshot({path:path.join(captures,'training-mobile.png'),fullPage:true});

    // Ordinary staff keep their own compliance document and acknowledgement routes.
    await page.goto('http://workforce.test/staff');
    await page.getByText('Own certificate',{exact:true}).waitFor();
    assert.match(await page.locator('.training-compliance').innerText(),/Own acknowledgement/);
    const encryptedDownload = page.waitForEvent('download');
    await page.getByRole('button',{name:'Download',exact:true}).click();
    const downloaded = await encryptedDownload;
    assert.equal(downloaded.suggestedFilename(),'fixture.pdf');
    assert.equal(fs.readFileSync(await downloaded.path(),'utf8'),'synthetic-payload');
    await downloaded.delete();
    assert.deepEqual(await page.evaluate(() => window.calls.find(call=>call.name==='downloadStaffDocument').args.slice(0,2)),[2,1]);
    assert.equal(await page.locator('.training-compliance a[href*="storage"]').count(),0);
    assert.equal(await page.evaluate(() => window.calls.some(call=>call.name==='getSopSignature')),false);

    assert.equal(await page.evaluate(() => window.calls.some((call) => call.name==='listTrainingCompletions'||call.name==='listRestaurantStaff')),false);

    // Explicit manager context plus existing permissions still enables the
    // separate manager training tools.
    await page.goto('http://workforce.test/manager');
    await page.getByRole('button',{name:'New module',exact:true}).first().waitFor();
    await page.waitForFunction(() => window.calls.some((call) => call.name==='listTrainingCompletions'));
    assert.equal(await page.evaluate(() => window.calls.some((call) => call.name==='listTrainingModules')),true);
    assert.deepEqual(errors,[]);
    assert.deepEqual(unexpected,[]);
    console.log('Synthetic workforce screenshots:', captures);
  } finally {
    await browser.close();
  }
});
