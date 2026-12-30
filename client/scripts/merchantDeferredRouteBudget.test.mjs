// Hosted post-build acceptance: run after the exact Vite production build.
// The manifest's static imports are distinct from interaction dynamicImports.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {gzipSync} from 'node:zlib';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const dist=path.join(root,'dist');
const merchant='src/pages/food/FoodMerchantPage.jsx';
const warehouse='src/admin/pages/logistics/WarehouseOpsDashboard.jsx';
const optional=[
 'src/pages/food/RestaurantMenuManager.jsx',
 'src/pages/food/RestaurantFinanceWorkspace.jsx',
 'src/pages/food/RestaurantMyShiftPanel.jsx',
 'src/components/businessHub/StaffScheduler.jsx',
 'src/pages/food/DisplayFleetPanel.jsx',
 'src/pages/food/RestaurantTrainingPanels.jsx',
 'src/pages/food/RestaurantReportsPanel.jsx',
];
function staticKeys(manifest,entry){
 const seen=new Set();
 function visit(k){if(seen.has(k))return;assert.ok(manifest[k],k+' missing manifest entry');seen.add(k);for(const i of manifest[k].imports||[])visit(i);}
 visit(entry);return seen;
}
function assets(manifest,keys){
 return new Set([...keys].flatMap(k=>[manifest[k].file,...manifest[k].css||[]]));
}
function measures(files){
 let rawJs=0,gzipJs=0,rawCss=0,gzipCss=0;
 for(const name of files){
  if(!/\.(?:js|css)$/.test(name))continue;
  const data=fs.readFileSync(path.join(dist,name));const bytes=gzipSync(data).length;
  if(name.endsWith('.js')){rawJs+=data.length;gzipJs+=bytes;}
  else{rawCss+=data.length;gzipCss+=bytes;}
 }
 return {rawJs,gzipJs,rawCss,gzipCss};
}
test('merchant authorization and offline review remain at existing active-tab boundaries',()=>{
 const source=fs.readFileSync(path.join(root,merchant),'utf8');
 for(const name of ['RestaurantMenuManager','RestaurantFinanceWorkspace','RestaurantMyShiftPanel','StaffScheduler','DisplayFleetPanel','TrainingPanel','ReportsPanel']){
  assert.doesNotMatch(source,new RegExp('^import (?:\\{ )?'+name+'(?: \\})? from','m'));
  assert.match(source,new RegExp('const '+name+' = lazyWithRetry'));
 }
 assert.match(source,/availableTabs\.includes\(requestedTabKey\)/);
 assert.match(source,/effectiveTab === 'schedule' && canManageRestaurant && selected\.business_id/);
 assert.match(source,/effectiveTab === 'payouts'/);
 assert.match(source,/canManageRestaurant && <RestaurantOfflineCardQueue/);
 assert.match(source,/function VisitedOperation\(\{ active, children \}\)[\s\S]*?return active \|\| visited \? children : null/);
 assert.match(source,/<Suspense fallback=\{<PageLoadingState \/>\}>\{children\}<\/Suspense>/);
 assert.match(source,/<VisitedOperation active=\{active === 'training'\}><DeferredMerchantPanel><TrainingPanel/);
 assert.match(source,/<VisitedOperation active=\{active === 'reports'\}><DeferredMerchantPanel><ReportsPanel/);
 const w=fs.readFileSync(path.join(root,warehouse),'utf8');
 assert.match(w,/const WarehouseCustody=lazy\(\(\)=>import\('\.\/WarehouseCustody'\)\)/);
 assert.match(w,/caps\.status==='ready'&&caps\.data===true&&[\s\S]*?<WarehouseCustody scope=\{scope\} viewerId=\{user\?\.id\}/);
});
test('production manifest excludes optional merchant and warehouse chunks until the authorized interaction',()=>{
 const manifest=JSON.parse(fs.readFileSync(path.join(dist,'.vite/manifest.json'),'utf8'));
 const main=assets(manifest,staticKeys(manifest,'index.html'));
 const merchantKeys=staticKeys(manifest,merchant);
 for(const key of optional){
  assert.ok(manifest[key],key+' must exist as a dynamically importable entry');
  assert.ok(!merchantKeys.has(key),key+' was pulled into the initial merchant dependency graph');
  assert.ok((manifest[merchant].dynamicImports||[]).includes(key),key+' is not a merchant dynamic entry');
 }
 const wKeys=staticKeys(manifest,warehouse),custody='src/admin/pages/logistics/WarehouseCustody.jsx';
 assert.ok(manifest[custody]);
 assert.ok(!wKeys.has(custody),'read-only warehouse entry contains scanner/custody code');
 assert.ok((manifest[warehouse].dynamicImports||[]).includes(custody));
 const wAssets=assets(manifest,wKeys);
 assert.ok(![...wAssets].some(name=>/JsBarcode-/.test(name)),'barcode library remains eager in read-only warehouse dashboard');
 const delta=(files)=>new Set([...files].filter(f=>!main.has(f)));
 const merchantWeight=measures(delta(assets(manifest,merchantKeys)));
 const warehouseWeight=measures(delta(wAssets));
 console.log('Deferred route JS/CSS incremental bytes',JSON.stringify({merchant:merchantWeight,warehouse:warehouseWeight}));
 // Exact prior 71bf50bb hosted artifact: merchant incremental JS 1002.9
 // KiB raw (251.3 KiB gzip), warehouse 133.1 KiB raw. Enforce meaningful
 // raw-JS reduction without claiming every optional module or asset is
 // absent from every other route. Gzip is reported separately.
 // #1647 exact first cut was 693.35 KiB raw. Require an additional
 // meaningful reduction with the two retained Operations tools deferred.
 assert.ok(merchantWeight.rawJs<=665*1024,'merchant initial incremental JS did not shrink below 665 KiB');
 assert.ok(warehouseWeight.rawJs<=100*1024,'read-only warehouse JS did not shrink below 100 KiB');
});
