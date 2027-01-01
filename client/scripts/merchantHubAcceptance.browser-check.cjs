const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');

test('merchant HQ, brand HQ, locations and store ops use current scope, honest reads and accessible layout', {timeout: 120000}, async () => {
  const root = path.resolve(__dirname,'..');
  const output = await build({
    stdin:{resolveDir:root,loader:'jsx',contents:`
      import React from 'react';import {createRoot} from 'react-dom/client';
      import i18n from 'i18next';import {I18nextProvider} from 'react-i18next';import {MemoryRouter} from 'react-router-dom';
      import {AuthContext} from './src/context/AuthContext';
      import HQ from './src/pages/food/RestaurantHQPanel';import Brand from './src/pages/food/BrandHQPanel';
      import Locations from './src/pages/food/FoodLocationsPanel';import Access from './src/pages/food/RestaurantLocationAccessPanel';
      import {ChecklistsPanel,SopsPanel,InventoryPanel,TemperatureLogsPanel} from './src/pages/food/RestaurantOpsPanels';
      import './src/index.css';import './src/styles/FoodPages.css';import './src/styles/FoodExperience.css';import './src/styles/FoodOperatorExperience.css';
      const p=new URLSearchParams(location.search),lang=p.get('lang')||'en';
      document.documentElement.lang=lang;document.documentElement.dir=lang==='ar'?'rtl':'ltr';document.documentElement.classList.toggle('dark',lang==='ar');
      if(p.get('text')==='20')document.documentElement.style.fontSize='20px';
      const root=createRoot(document.getElementById('root'));
      Promise.all([fetch('/i18n/'+lang+'.json').then(r=>r.json()),fetch('/common/'+lang+'.json').then(r=>r.json())]).then(([translation,common])=>i18n.init({lng:lang,resources:{[lang]:{translation,common}},interpolation:{escapeValue:false}})).then(()=>{
        const components={hq:HQ,brand:Brand,locations:Locations,access:Access,checklists:ChecklistsPanel,sops:SopsPanel,inventory:InventoryPanel,temperature:TemperatureLogsPanel};
        window.render=(view=p.get('view')||'hq',rid=1,role='owner')=>{
          const C=components[view];const restaurant={id:rid,display_name:'Fixture Restaurant '+rid,timezone:'UTC',effective_role:role,permissions:role==='owner'?['*']:['settings.view','payroll.view']};
          root.render(<I18nextProvider i18n={i18n}><AuthContext.Provider value={{user:{id:'42',role:'helper'}}}><MemoryRouter><div className="food-experience food-experience--operator" style={{padding:'12px'}}><C key={view} t={i18n.t.bind(i18n)} restaurant={restaurant}/></div></MemoryRouter></AuthContext.Provider></I18nextProvider>);
        };window.render();
      });
    `},
    bundle:true,write:false,jsx:'automatic',outdir:'/tmp/merchant-hub-fixture',loader:{'.css':'css','.svg':'dataurl','.png':'dataurl','.webp':'dataurl','.woff2':'dataurl'},define:{'import.meta.env':'{}'},plugins:[{name:'fixture-locale-bootstrap',setup(builder){
      builder.onResolve({filter:/^(\.\.\/)+i18n$/},()=>({path:'bootstrap',namespace:'fixture'}));
      // Keep the actual application theme tokens and CSS; Vite's Tailwind directives are the only fixture-only omission.
      builder.onLoad({filter:/[\/]src[\/]index\.css$/},({path:filename})=>({loader:'css',resolveDir:path.dirname(filename),contents:fs.readFileSync(filename,'utf8').replace(/@import "tailwindcss";|@config "[^"]+";/g,'')}));
      builder.onLoad({filter:/^bootstrap$/,namespace:'fixture'},()=>({resolveDir:root,contents:"import i18n from 'i18next';export default i18n;export const LANGUAGES=[];export const detectInitialLanguage=()=>document.documentElement.lang||'en';export const ensureLanguageLoaded=async()=>{};"}));
    }}]
  });
  const server=http.createServer((request,response)=>{
    const pathname=new URL(request.url,'http://localhost').pathname;
    if(pathname==='/fixture.js'||pathname==='/fixture.css'){
      const ext=pathname.slice(-3)==='.js'?'.js':'.css';response.writeHead(200,{'Content-Type':ext==='.js'?'text/javascript':'text/css'});return response.end(output.outputFiles.find(f=>f.path.endsWith(ext)).contents);
    }
    const m=pathname.match(/^\/(i18n|common)\/(en|ar)\.json$/);
    if(m){response.writeHead(200,{'Content-Type':'application/json'});return response.end(fs.readFileSync(m[1]==='i18n'?path.join(root,'src/locales',m[2]+'.json'):path.join(root,'src/i18n/locales',m[2],'common.json')));}
    if(pathname==='/'){response.writeHead(200,{'Content-Type':'text/html'});return response.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><style>body{margin:0}.dark{color-scheme:dark}</style><div id="root"></div><script defer src="/fixture.js"></script>');}
    response.writeHead(404);response.end();
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});const origin='http://127.0.0.1:'+server.address().port;
  const stores=[{id:11,name:'Fixture Store Alpha',display_name:'Fixture Store Alpha',status:'active',timezone:'UTC',is_primary:true,health:{openFindings:0},sales:[{netCollectedCents:0,currencyCode:'JPY',orderCount:0}]},{id:12,name:'Fixture Store Beta',status:'active',timezone:'UTC',is_primary:false,health:{openFindings:2},sales:[{netCollectedCents:12345,currencyCode:'KWD',orderCount:1}]}];
  const brands=[{id:101,name:'Fixture Brand One'},{id:102,name:'Fixture Brand Two'}];
  const reads=[],writes=[];let failHQ=false,failLocations=false,failAccess=false,failOps=false,failBrand=false,holdBrand=false,releaseBrand,scopedBrand=false,mappingMode='missing',assignedMapping=false;
  let accessAssignments=[{membership_id:301,location_id:11,status:'active',role_override:null}];
  const policy={reportingCurrency:'KWD',rateSource:'stored',rateDateMode:'period_end'};
  let browser;
  try{
    browser=await chromium.launch({channel:'chrome',headless:true});
    const page=await browser.newPage({viewport:{width:1280,height:880}});page.setDefaultTimeout(15000);
    page.on('pageerror',err=>console.error('fixture:',err.message));
    await page.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url());if(url.origin!==origin)return route.abort();if(!url.pathname.startsWith('/api/'))return route.continue();
      const method=req.method(),p=url.pathname.slice(4);if(method==='GET')reads.push({p,params:Object.fromEntries(url.searchParams)});else writes.push({p,method,payload:req.postDataJSON()});
      const ok=json=>route.fulfill({json}),bad=()=>route.fulfill({status:503,json:{error:'Fixture unavailable'}});
      if(p==='/restaurant-brands')return ok({brands});
      if(p.startsWith('/restaurant-brands/')){
        const [, ,brandId,...parts]=p.split('/'),rest=parts.join('/'),id=Number(brandId);const first=id===101;
        const restaurants=[{id:first?1:3,displayName:first?'Fixture Brand Source One':'Fixture Brand Source Two',currencyCode:'JPY',stores:[stores[0]],regions:[]},{id:first?2:4,displayName:first?'Fixture Brand Target One':'Fixture Brand Target Two',currencyCode:'KWD',stores:[stores[1]],regions:[]}];
        if(holdBrand&&first&&rest==='overview')await new Promise(resolve=>{releaseBrand=resolve;});
        if(failBrand&&!first&&rest==='overview')return bad();
        if(rest==='overview')return ok({brand:{id,name:brands.find(b=>b.id===id).name},restaurants});
        if(rest==='store-comparison')return ok({scope:{totalsScoped:scopedBrand},ranked:[{...stores[0],restaurantId:restaurants[0].id,restaurantName:restaurants[0].displayName,sales:[{currencyCode:'JPY',netCollectedCents:123,orderCount:1},{currencyCode:'KWD',netCollectedCents:4567,orderCount:2}]},{id:999,name:'Out of scope store',restaurantId:restaurants[0].id,sales:[]}],converted:{reportingCurrency:'USD',convertedTotalCents:scopedBrand?12345:999999}});
        if(rest==='compliance')return ok({scope:{totalsScoped:scopedBrand},checklistRuns:scopedBrand?0:999,trainingAssignments:0,overdueTraining:0,openFindings:0,stores:[]});
        if(rest==='fx-policy')return ok({policy});if(rest==='fx-rates')return ok({rates:[]});if(rest==='pay-runs')return bad();if(rest==='pay-runs/consolidations')return ok({consolidations:[]});if(rest==='menu/rollouts')return ok({rollouts:[]});
        if(rest==='franchise-report')return scopedBrand?ok({scope:{totalsScoped:true},view:'hq',reportingCurrency:'KWD',totals:{salesConvertedCents:12345,royaltyConvertedCents:0,marketingFeeConvertedCents:0,initialFeesConvertedCents:0},stores:[{restaurantId:restaurants[0].id,restaurantName:restaurants[0].displayName,locationId:11,locationName:'Fixture Store Alpha',currencyCode:'JPY',noAgreement:false,agreement:{royaltyBps:500,marketingFeeBps:100},sales:[{currencyCode:'JPY',netCollectedCents:321},{currencyCode:'KWD',netCollectedCents:2345}],royalty:[{currencyCode:'JPY',royaltyCents:12,marketingCents:0},{currencyCode:'KWD',royaltyCents:123,marketingCents:0}]}]}):bad();
        if(rest==='franchise-mappings'&&method==='GET'){
          const scopedLocation={restaurantId:restaurants[0].id,locationId:11,locationName:'Fixture Store Alpha',restaurantName:restaurants[0].displayName};
          const readonlyLocation={restaurantId:restaurants[1].id,locationId:12,locationName:'Fixture Store Beta',restaurantName:restaurants[1].displayName};
          const writableAgreement={agreementId:'fixture-agreement',territoryCity:'Fixture Territory',royaltyBps:500};
          const readonlyAgreement={agreementId:'readonly-agreement',territoryCity:'Readonly Territory',royaltyBps:400};
          const scope={locationsScoped:true,...(mappingMode==='valid'?{writableLocationIds:[11],writableAgreementIds:['fixture-agreement']}:mappingMode==='empty'?{writableLocationIds:[],writableAgreementIds:[]}:mappingMode==='agreementEmpty'?{writableLocationIds:[11],writableAgreementIds:[]}:{})};
          return ok(scopedBrand?{scope,mappings:[{...readonlyLocation,agreement:readonlyAgreement},...(assignedMapping?[{...scopedLocation,agreement:writableAgreement}]:[])],unmappedStores:assignedMapping?[]:[scopedLocation],agreements:[writableAgreement,readonlyAgreement]}:{mappings:[],unmappedStores:[],agreements:[]});
        }
        if(rest==='franchise-mappings'&&method==='POST'){assignedMapping=true;return ok({mapping:{locationId:11,agreementId:'fixture-agreement'}});}
        if(rest==='franchise-mappings/11'&&method==='DELETE'){assignedMapping=false;return ok({locationId:11,removed:true});}
        if(method==='POST'&&rest==='menu/publish')return ok({synced:1,failed:0});
        return bad();
      }
      if(p.match(/^\/restaurants\/\d+\/hq\/rollup$/))return failHQ?bad():ok({stores:p.includes('/2/')?[{...stores[0],name:'Fixture Separate Tenant'}]:stores,converted:null});
      if(p.endsWith('/hq/labor-rollup'))return ok({stores:[{location_id:11,display_name:'Fixture Store Alpha',labor_cost_cents:99999,currency:null,total_hours:null,scheduled_hours:0}],totals:null});
      if(p.endsWith('/hq/regions'))return ok({regions:[]});
      if(p.endsWith('/hq/fx-policy'))return ok({policy});
      if(p.endsWith('/hq/fx-rates'))return ok({rates:[]});
      if(p.endsWith('/hq/labor-policies'))return ok({policies:[]});
      if(p.endsWith('/pay-runs'))return bad();if(p.endsWith('/labor-borrows'))return ok({borrows:[]});if(p.endsWith('/shared-roster'))return ok({staff:[]});
      if(p.endsWith('/hq/menu/preview')&&method==='POST')return ok({revision:'fixture-revision',changes:[]});
      if(p.endsWith('/hq/menu/publish')&&method==='POST')return ok({published:true});
      if(p.match(/^\/food\/restaurants\/\d+\/locations$/))return failLocations?bad():ok({locations:stores.map(s=>({...s,address_country:'US',address_city:'Fixture City',operating_hours:{}}))});
      if(p.endsWith('/location-access'))return failAccess?bad():ok({locations:stores,members:[{membership_id:301,member_id:'17',email:'fixture@example.test',role:'employee'}],assignments:accessAssignments});
      if(p.endsWith('/location-access/301')&&method==='DELETE'){const body=req.postDataJSON();if(body?.scope!=='all'||body.confirm!==true)return route.fulfill({status:409,json:{code:'all_store_confirmation_required'}});accessAssignments=[];return ok({cleared:2,scope:'all'});}
      if(p.endsWith('/location-access/301')&&method==='PUT'){const body=req.postDataJSON();accessAssignments=body.locationIds.map(location_id=>({membership_id:301,location_id,status:'active',role_override:body.roleOverride}));return ok({assignments:accessAssignments});}
      if(p.endsWith('/operations/stores'))return ok({stores,brandAccess:true});
      if(p.endsWith('/checklists'))return failOps?bad():ok({checklists:[{id:81,name:'Fixture checklist',is_active:true,checklist_type:'opening',tasks:[{id:1,label:'Fixture task',is_active:true}]}]});
      if(p.endsWith('/checklist-runs'))return ok({runs:[]});
      if(p.endsWith('/checklists/81/runs')&&method==='POST')return ok({run:{id:86,checklist_id:81,items:[{id:87,label:'Fixture task',is_done:false}],status:'in_progress'}});
      if(p.endsWith('/sops'))return failOps?bad():ok({sops:[{id:82,title:'Fixture procedure',body:'Fixture instructions',category:'general'}]});
      if(p.endsWith('/inventory/items'))return failOps?bad():ok({items:[{id:83,name:'Fixture ingredient',quantity:0,unit:'kg',category:'general',is_low:true}]});
      if(p.endsWith('/inventory/areas'))return ok({areas:[{id:84,name:'Fixture freezer',temperature_min_c:-20,temperature_max_c:-5}]});
      if(p.endsWith('/temperature-logs')&&method==='GET')return failOps?bad():ok({logs:[],summary:{readings:0,breaches:0,areas_logged:0}});
      if(p.endsWith('/temperature-logs')&&method==='POST')return ok({log:{id:85},breach:true});
      if(p.endsWith('/audits/corrective-actions'))return bad();
      return bad();
    });
    const open=async(view,lang='en',text='16')=>{await page.goto(origin+'/?view='+view+'&lang='+lang+'&text='+text);await page.locator('.food-experience').waitFor();};
    const viewportCheck=async(view,width,screenshot)=>{
      await page.setViewportSize({width,height:900});await page.evaluate(()=>window.scrollTo(0,0));
      const sizes=await page.evaluate(()=>({scroll:document.documentElement.scrollWidth,width:document.documentElement.clientWidth,short:[...document.querySelectorAll('.food-experience button')].filter(el=>el.getClientRects().length&&el.getBoundingClientRect().height<43.5).map(el=>[el.textContent,el.getBoundingClientRect().height])}));
      assert.ok(sizes.scroll<=sizes.width,view+' overflow '+JSON.stringify(sizes));assert.equal(sizes.short.length,0,view+' short controls '+JSON.stringify(sizes.short));
      if(process.env.MERCHANT_SCREENSHOTS&&screenshot)await page.screenshot({path:'/tmp/merchant-hub-'+view+'-'+width+'.png'});
    };
    await open('hq');await page.getByRole('heading',{name:'Fixture Store Alpha'}).waitFor();await viewportCheck('hq-desktop',1280,true);
    assert.equal(await page.getByText(/\$999\.99/).count(),0);
    assert.ok(await page.getByRole('alert').count()>=1);
    failHQ=true;await page.getByRole('button',{name:/Refresh|Retry/i}).first().click();await page.getByRole('alert').first().waitFor();assert.equal(await page.getByRole('heading',{name:'Fixture Store Alpha'}).count(),0);failHQ=false;
    holdBrand=true;await open('brand');await page.locator('#brand-hq-brand').waitFor();
    for(let n=0; n<1500&&!releaseBrand;n++)await new Promise(resolve=>setTimeout(resolve,10));
    assert.equal(typeof releaseBrand,'function');
    await page.locator('#brand-hq-brand').selectOption('102');
    await page.getByText('Fixture Brand Source Two',{exact:true}).first().waitFor();
    const lateBrand=page.waitForResponse(response=>new URL(response.url()).pathname.endsWith('/101/overview'));
    holdBrand=false;releaseBrand();await lateBrand;
    assert.equal(await page.getByText('Fixture Brand Source One',{exact:true}).count(),0);
    await page.locator('#brand-hq-brand').selectOption('101');await page.getByText('Fixture Brand Source One',{exact:true}).first().waitFor();
    assert.equal(await page.getByText('Out of scope store',{exact:true}).count(),0);
    assert.equal(await page.getByText(/9,999\.99/).count(),0);
    await viewportCheck('brand-desktop',1280,true);
    await page.locator('#brand-hq-brand').selectOption('102');await page.getByText('Fixture Brand Source Two',{exact:true}).first().waitFor();assert.equal(await page.getByText('Fixture Brand Source One',{exact:true}).count(),0);
    const price=page.locator('#brand-hq-price');await price.fill('1.234');await page.locator('input[type=checkbox]').first().check();
    const publish=page.getByRole('button',{name:/Publish/i}).first();
    await publish.click();assert.equal(writes.length,0);await price.fill('123');await publish.click();
    await page.waitForFunction(()=>document.querySelector('#brand-hq-price')!==null);
    const pub=writes.find(w=>w.p.endsWith('/menu/publish'));assert.ok(pub);assert.equal(pub.payload.priceCents,123);assert.equal(pub.payload.sourceRestaurantId,3);assert.deepEqual(pub.payload.targetRestaurantIds,[4]);
    scopedBrand=true;mappingMode='missing';
    await open('brand');await page.getByText(/123\.45/).first().waitFor();await page.getByText(/KWD\s*2\.345/).waitFor();
    const mappingWrites=()=>writes.filter(w=>w.p.includes('/franchise-mappings'));
    const readOnlyMapping=page.getByText(/Readonly Territory/).first();
    await readOnlyMapping.waitFor();
    for(const mode of ['missing','empty']){
      mappingMode=mode;await open('brand');await readOnlyMapping.waitFor();
      assert.equal(await page.getByRole('combobox',{name:/agreement/i}).count(),0,mode+' must not expose write choices');
      assert.equal(await page.getByRole('button',{name:'Assign',exact:true}).count(),0);
      assert.equal(await page.getByRole('button',{name:'Remove',exact:true}).count(),0);
      assert.equal(mappingWrites().length,0);
    }
    mappingMode='valid';await open('brand');await readOnlyMapping.waitFor();
    const agreementSelect=page.getByRole('combobox',{name:/agreement/i});
    const assignButton=page.getByRole('button',{name:'Assign',exact:true});
    assert.equal(await agreementSelect.count(),1);
    assert.equal(await agreementSelect.locator('option[value="readonly-agreement"]').count(),0);
    assert.equal(await page.getByRole('button',{name:'Remove',exact:true}).count(),0);
    // A developer-tools-created option cannot grant mutation authority.
    await agreementSelect.evaluate(select=>{
      const forged=document.createElement('option');forged.value='readonly-agreement';forged.textContent='Forged agreement';select.append(forged);
      select.value='readonly-agreement';select.dispatchEvent(new Event('change',{bubbles:true}));
    });
    assert.equal(await assignButton.isDisabled(),true);
    await assignButton.evaluate(button=>button.dispatchEvent(new MouseEvent('click',{bubbles:true})));
    assert.equal(mappingWrites().length,0);
    await agreementSelect.selectOption('fixture-agreement');
    await assignButton.click();
    await page.getByRole('button',{name:'Remove',exact:true}).waitFor();
    assert.deepEqual(mappingWrites()[0].payload,{locationId:11,agreementId:'fixture-agreement'});
    assert.equal(await page.getByRole('button',{name:'Remove',exact:true}).count(),1,'readable foreign mapping must not gain remove control');
    // Removal is independently location-authorized; a writable mapped
    // location stays removable even when the agreement-choice array is empty.
    mappingMode='agreementEmpty';await open('brand');await page.getByRole('button',{name:'Remove',exact:true}).waitFor();
    assert.equal(await page.getByRole('combobox',{name:/agreement/i}).count(),0);
    assert.equal(await page.getByRole('button',{name:'Remove',exact:true}).count(),1);
    await page.getByRole('button',{name:'Remove',exact:true}).click();
    await page.getByText('Stores without an agreement',{exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Remove',exact:true}).count(),0);
    assert.equal(mappingWrites().length,2);
    assert.equal(mappingWrites()[1].method,'DELETE');
    assert.ok(mappingWrites()[1].p.endsWith('/franchise-mappings/11'));
    scopedBrand=false;
    await open('locations');await page.getByText('Fixture Store Alpha',{exact:true}).first().waitFor();await viewportCheck('locations-desktop',1280,true);
    failLocations=true;await open('locations');await page.getByRole('alert').waitFor();assert.equal(await page.locator('#fd-loc-name').count(),0);failLocations=false;
    await open('access');await page.locator('#fd-location-access-member').waitFor();await viewportCheck('access-desktop',1280,true);
    const storeAlpha=page.getByRole('checkbox',{name:'Fixture Store Alpha',exact:true});
    const storeBeta=page.getByRole('checkbox',{name:'Fixture Store Beta',exact:true});
    // Initial assignment is only Alpha; verify the real form selection.
    await page.waitForFunction(()=>[...document.querySelectorAll('label')].some(l=>l.textContent.trim()==='Fixture Store Alpha'&&l.querySelector('input[type=checkbox]')?.checked));
    assert.equal(await storeBeta.isChecked(),false);
    await storeBeta.check();assert.equal(await storeBeta.isChecked(),true);
    const accessPath='/restaurants/1/location-access/301';
    const accessWritesBefore=writes.filter(w=>w.p===accessPath&&w.method==='PUT').length;
    // The select already exists before save. Observe the exact scoped PUT
    // and post-success reload, not mere render presence, before asserting.
    const [accessResponse,accessReload]=await Promise.all([
      page.waitForResponse(response=>response.request().method()==='PUT'&&new URL(response.url()).origin===origin&&new URL(response.url()).pathname==='/api'+accessPath),
      page.waitForResponse(response=>response.request().method()==='GET'&&new URL(response.url()).origin===origin&&new URL(response.url()).pathname==='/api/restaurants/1/location-access'),
      page.getByRole('button',{name:'Save store access'}).click(),
    ]);
    assert.equal(accessResponse.status(),200);assert.equal(accessReload.status(),200);
    const accessWrites=writes.filter(w=>w.p===accessPath&&w.method==='PUT');
    assert.equal(accessWrites.length,accessWritesBefore+1);
    assert.deepEqual(accessWrites.at(-1).payload,{locationIds:[11,12],roleOverride:null});
    await page.waitForFunction(()=>['Fixture Store Alpha','Fixture Store Beta'].every(name=>[...document.querySelectorAll('label')].some(l=>l.textContent.trim()===name&&l.querySelector('input[type=checkbox]')?.checked)));
    assert.equal(await storeAlpha.isChecked(),true);assert.equal(await storeBeta.isChecked(),true);
    const clearWritesBefore=writes.filter(w=>w.p.endsWith('/location-access/301')&&w.method==='DELETE').length;
    await page.getByRole('button',{name:'Allow all stores',exact:true}).click();
    const grantDialog=page.getByRole('dialog',{name:'Allow all stores',exact:true});await grantDialog.waitFor();
    assert.match(await grantDialog.innerText(),/fixture@example.test/);
    assert.equal(writes.filter(w=>w.p.endsWith('/location-access/301')&&w.method==='DELETE').length,clearWritesBefore);
    await grantDialog.getByRole('button',{name:'Cancel',exact:true}).click();await grantDialog.waitFor({state:'detached'});
    assert.equal(writes.filter(w=>w.p.endsWith('/location-access/301')&&w.method==='DELETE').length,clearWritesBefore);
    await page.getByRole('button',{name:'Allow all stores',exact:true}).click();await grantDialog.getByRole('button',{name:'Allow all stores',exact:true}).click();
    await grantDialog.waitFor({state:'detached'});
    const clearWrites=writes.filter(w=>w.p.endsWith('/location-access/301')&&w.method==='DELETE');
    assert.equal(clearWrites.length,clearWritesBefore+1);assert.deepEqual(clearWrites.at(-1).payload,{scope:'all',confirm:true,expectedLocationIds:[11,12]});
    await page.waitForFunction(()=>['Fixture Store Alpha','Fixture Store Beta'].every(name=>[...document.querySelectorAll('label')].some(l=>l.textContent.trim()===name&&!l.querySelector('input[type=checkbox]')?.checked)));

    failAccess=true;await open('access');await page.getByRole('alert').waitFor();assert.equal(await page.getByRole('button',{name:'Save store access'}).count(),0);failAccess=false;
    await page.evaluate(()=>window.render('access',1,'employee'));await page.locator('#fd-location-access-member').waitFor();assert.equal(await page.getByRole('button',{name:'Save store access'}).count(),0);
    await open('checklists');await page.getByText('Fixture checklist',{exact:true}).waitFor();await viewportCheck('checklists-desktop',1280,true);assert.ok(reads.filter(r=>r.p.endsWith('/checklist-runs')).every(r=>r.params.locationId==='11'||r.params.locationId==='12'));await page.locator('select').first().selectOption('12');await page.getByText('Fixture checklist',{exact:true}).waitFor();await page.getByRole('button',{name:'Start',exact:true}).click();await page.getByRole('dialog').waitFor();assert.equal(writes.find(w=>w.p.endsWith('/checklists/81/runs')).payload.locationId,12);assert.ok(writes.find(w=>w.p.endsWith('/checklists/81/runs')).payload.idempotencyKey);
    await open('sops');await page.getByText('Fixture procedure',{exact:true}).waitFor();await viewportCheck('sops-desktop',1280,true);await open('inventory');await page.getByText('Fixture ingredient',{exact:true}).waitFor();await viewportCheck('inventory-desktop',1280,true);await page.getByText('0 kg',{exact:true}).waitFor();
    await open('temperature');await page.locator('#tl-area').waitFor();await viewportCheck('temperature-desktop',1280,true);assert.ok(reads.filter(r=>r.p.endsWith('/temperature-logs')).every(r=>r.params.locationId&&r.params.from===r.params.to&&r.params.date===r.params.from));
    await page.locator('#tl-area').selectOption('84');await page.locator('#tl-reading').fill('0');
    // The input already exists before submit. Observe the exact POST response,
    // then the reset after successful completion; a render-presence wait can
    // finish before the intercepted request reaches writes.
    const temperatureWritesBefore=writes.filter(w=>w.p==='/restaurants/1/temperature-logs'&&w.method==='POST').length;
    const [temperatureResponse]=await Promise.all([
      page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).origin===origin&&new URL(response.url()).pathname==='/api/restaurants/1/temperature-logs'),
      page.getByRole('button',{name:'Record reading'}).click(),
    ]);
    assert.equal(temperatureResponse.status(),200);
    await page.locator('#tl-reading').waitFor({state:'visible'});
    await page.waitForFunction(()=>document.querySelector('#tl-reading')?.value==='');
    const temperatureWrites=writes.filter(w=>w.p==='/restaurants/1/temperature-logs'&&w.method==='POST');
    assert.equal(temperatureWrites.length,temperatureWritesBefore+1);
    const temp=temperatureWrites.at(-1);assert.ok(temp);assert.equal(temp.payload.readingCelsius,0);assert.equal(temp.payload.locationId,'11');assert.match(temp.payload.businessDate,/^\d{4}-\d{2}-\d{2}$/);
    failOps=true;await open('checklists');await page.getByRole('alert').waitFor();assert.equal(await page.getByText('Fixture checklist',{exact:true}).count(),0);await open('sops');await page.getByRole('alert').waitFor();assert.equal(await page.getByText('Fixture procedure',{exact:true}).count(),0);await open('inventory');await page.getByRole('alert').waitFor();assert.equal(await page.getByText('Fixture ingredient',{exact:true}).count(),0);await open('temperature');await page.getByRole('alert').waitFor();assert.equal(await page.locator('#tl-area').count(),0);failOps=false;

    const ready={hq:'.fd-ops-checklist-card',brand:'#brand-hq-source',locations:'#fd-loc-name',access:'#fd-location-access-member',checklists:'.fd-ops-checklist-card',sops:'.fd-ops-sop-card',inventory:'.fd-ops-inventory-row',temperature:'#tl-area'};
    for(const [view,selector] of Object.entries(ready)){
      await open(view,'ar','20');await page.locator(selector).first().waitFor();
      assert.equal(await page.locator('html').getAttribute('dir'),'rtl');
      await viewportCheck(view+'-ar-dark',390,true);await viewportCheck(view+'-ar-dark',320,true);
    }
  }finally{if(browser)await browser.close();server.closeAllConnections?.();await new Promise(resolve=>server.close(resolve));}
});
