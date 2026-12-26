// Actual Discover route component and compiled app CSS. Authentication,
// backend responses and external map rendering are synthetic; no live API,
// geolocation service, publication, alert email or external writes.
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const os=require('node:os');
const http=require('node:http');
const {build}=require('esbuild');
const postcss=require('postcss');
const tailwind=require('@tailwindcss/postcss');
const {chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
const screenshots=process.env.DISCOVER_SCREENSHOTS||fs.mkdtempSync(path.join(os.tmpdir(),'oxsteed-discover-'));
const en=require('../src/locales/en.json');
const ar=require('../src/locales/ar.json');

const fixture=`
import React,{useState,useEffect} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter, Routes, Route, useNavigate,useLocation} from 'react-router-dom';
import Discover from './src/pages/DiscoverPage.jsx'; // Vite resolves extensionless App/Media imports to this file, unlike esbuild's default TSX precedence.
import {advanceAuthEpoch} from './src/api/authSessionEpoch';
import {setCachedHiddenPagePatterns} from './src/utils/pageVisibilityMatch';
function Navigation(){
  const navigate=useNavigate(),location=useLocation();
  useEffect(()=>{window.navigateFixture=navigate;window.fixtureLocation=location.pathname+location.search;},[navigate,location]);
  return null;
}
function App(){
  const [actor,setActor]=useState(window.initialActor);
  const [preview,setPreview]=useState(null);
  const sectors={customer_jobs:{allowed:true,visible:true},helper:{allowed:actor!=='restricted',visible:actor!=='restricted'},business_owner:{allowed:true,visible:true},tool_rental:{allowed:true,visible:true},product_marketplace:{allowed:true,visible:true}};
  window.fixtureUser=actor?{id:actor,role:actor==='admin'?'admin':'customer'}:null;
  window.fixtureProjection={status:actor?'ready':'unauthenticated',flags:{accessProjection:true},access:actor?{personal:actor==='helper' ? ['customer','helper.offer_services']:['customer'],organizations:[]}:null};
  window.fixtureFeatures={loading:false,features:{},sectors,sectorRoutes:[],routes:[],previewAs:preview};
  window.switchActor=id=>{advanceAuthEpoch();setActor(id);};
  window.switchPreview=setPreview;
  window.fixtureHide=patterns=>setCachedHiddenPagePatterns(patterns);
  useEffect(()=>setCachedHiddenPagePatterns([]),[]);
  return <MemoryRouter initialEntries={[window.initialRoute]}><Navigation/><Routes>
    <Route path="/discover" element={<Discover/>}/><Route path="*" element={<p>Fixture destination</p>}/>
  </Routes></MemoryRouter>;
}
createRoot(document.getElementById('root')).render(<App/>);`;

const mocks={
  'react-i18next':'export const useTranslation=()=>({t:window.t,i18n:{resolvedLanguage:document.documentElement.lang}});',
  '../context/AuthContext':'export const useAuth=()=>({user:window.fixtureUser,initialized:true});',
  '../hooks/useAccessProjection':'export default ()=>window.fixtureProjection;',
  '../components/featureAccess/FeatureAccessContext':'export const useFeatureAccess=()=>window.fixtureFeatures;',
  '../components/PageShell':'export default ({children})=><main>{children}</main>;',
  '../components/PageMeta':'export default ()=>null;',
  '../api/axios':'export default {get:(url,config)=>window.mockApi("GET",url,config?.params),post:(url,body)=>window.mockApi("POST",url,body),delete:url=>window.mockApi("DELETE",url)};',
  '../components/AwsLocationMap':`import {useEffect} from 'react';
    export default function Map({places,center,radiusMiles}) {
      useEffect(()=>{window.mapMounts++;window.lastMap={places,center,radiusMiles};},[places,center,radiusMiles]);
      return <div className="aws-location-map aws-location-map-disabled" data-testid="map-fixture">{places.map(place=><a key={place.href} href={place.href}>{place.display_name} · {place.linkLabel}</a>)}</div>;
    }`,
};
const row=(id,overrides={})=>({id:String(id),type:'helper',title:'Repair helper '+id,subtitle:'Fixture helper available for repairs and maintenance',url:'/helpers/'+id,meta:'Miami, FL',lat:25.75,lng:-80.2,distanceMiles:3.2,rating:4.7,reviewCount:3,verified:true,backgroundChecked:true,availableToday:true,matchReasons:['skill'],freshnessKey:'today',primaryAction:'view',...overrides});
const popular=[
  row('popular-helper',{title:'Popular fixture helper'}),
  row('popular-job',{type:'job',title:'Popular fixture job',url:'/jobs/public/91',verified:false,backgroundChecked:false,availableToday:false,rating:null,reviewCount:null,subtitle:'Fixture public job',primaryAction:'bid'}),
  row('popular-tool',{type:'tool',title:'Popular fixture tool',url:'/tool-rentals?openTool=7',lat:null,lng:null,verified:false,backgroundChecked:false,availableToday:false,rating:null,reviewCount:null,subtitle:'Fixture tool for rent',priceHint:'$15/day',related:[{type:'helper',title:'Related fixture helper',url:'/helpers/related'}]}),
];
const repairRows=[
  row(1,{title:'Repair specialist — '+'longunbrokenname'.repeat(8)}),
  row(2,{type:'job',title:'Repair job',url:'/jobs/public/2',verified:false,backgroundChecked:false,availableToday:false,rating:null,reviewCount:null,subtitle:'Fixture public job',primaryAction:'bid',lat:0,lng:0}),
  row(3,{type:'tool',title:'Repair rental',url:'/tool-rentals?openTool=3',lat:null,lng:null,verified:false,backgroundChecked:false,availableToday:false,rating:null,reviewCount:null,subtitle:'Fixture tool rental',priceHint:'$15/day',primaryAction:'rent',related:[{type:'helper',title:'Related repair helper',url:'/helpers/related'}]}),
  row(4,{type:'business',title:'Repair business',url:'/b/repair-business',lat:91,lng:10,verified:false,backgroundChecked:false,availableToday:false,rating:null,reviewCount:null,subtitle:'Fixture local business'}),
];
const alert={id:'saved1',query:'electrician',radius_miles:200,lat:51.5,lng:-0.12};
const stateScript=`
window.calls=[];window.failures={};window.deferred={};window.mapMounts=0;
window.popular=${JSON.stringify(popular)};
window.repairRows=${JSON.stringify(repairRows)};
window.alerts={customer:[${JSON.stringify(alert)}],helper:[{id:'saved2',query:'carpentry',radius_miles:25,lat:null,lng:null}],admin:[]};
window.t=(key,options={})=>{
  const value=key.split('.').reduce((node,part)=>node?.[part],window.catalog) || key;
  return typeof value==='string'?value.replace(/{{\\s*([\\w.]+)\\s*}}/g,(_,name)=>String(options[name]??'')):key;
};
window.mockApi=async(method,url,payload)=>{
  const actor=window.fixtureUser?.id??null;
  const preview=window.fixtureFeatures.previewAs;
  const scope=method+':'+url+':'+(payload?.q??'')+':'+(payload?.offset??'');
  window.calls.push({method,url,payload,actor,preview});
  if(window.failures[scope]>0){window.failures[scope]--;throw Error('Fixture failure');}
  if(window.deferred[scope]===true)await new Promise(resolve=>window.deferred[scope]=resolve);
  if(method==='GET'&&url==='/discover/alerts')return {data:{alerts:structuredClone(window.alerts[actor]||[])}};
  if(method==='POST'&&url==='/discover/alerts'){
    if(!actor)throw Error('guest mutation');
    const newAlert={id:'new-'+actor,query:payload.query,radius_miles:payload.radius_miles,lat:payload.lat,lng:payload.lng};
    window.alerts[actor]=[newAlert,...(window.alerts[actor]||[])];return {data:{alert:newAlert}};
  }
  if(method==='DELETE'&&url.startsWith('/discover/alerts/')){
    window.alerts[actor]=(window.alerts[actor]||[]).filter(row=>row.id!==url.split('/').at(-1));return {data:{ok:true}};
  }
  if(method==='GET'&&(url==='/discover'||url==='/discover/popular')){
    let data;
    if(url.endsWith('/popular'))data=window.popular;
    else if(payload.q==='alpha'||payload.q==='beta')data=[{...window.repairRows[0],id:payload.q,title:payload.q+' result'}];
    else if(payload.q==='many')data=Array.from({length:21},(_,index)=>({...window.repairRows[0],id:String(index+1),title:'Many listing '+(index+1),url:'/helpers/'+(index+1)}));
    else if(payload.q==='missing'||payload.q==='helper dashboard')data=[];
    else if(payload.q==='electrician')data=[{...window.repairRows[0],id:'electrician',title:'Electrician fixture'}];
    else data=window.repairRows;
    if(payload.type)data=data.filter(row=>row.type===payload.type);
    if(actor==='restricted')data=data.filter(row=>row.type!=='helper');
    if(preview==='guest')data=data.filter(row=>row.type!=='business');
    if(url.endsWith('/popular'))return {data:{results:data,radiusMiles:payload.radius}};
    const offset=payload.offset||0,limit=payload.limit||20;
    let resultPage=data.slice(offset,offset+limit);
    // A changing result set may repeat an earlier item or duplicate a
    // later row in one response. The UI must not duplicate cards.
    if(payload.q==='many'&&offset===20)resultPage=[data[0],...resultPage,...resultPage];
    return {data:{results:resultPage,total:data.length,expandedTerms:['repair'],offset,limit,hasMore:offset+limit<data.length}};
  }
  throw Error('Unexpected API '+method+' '+url);
};`;
let server,browser,origin;
test.before(async()=>{
  fs.mkdirSync(screenshots,{recursive:true});
  const bundle=await build({stdin:{resolveDir:root,contents:fixture,loader:'jsx'},bundle:true,write:false,outfile:'app.js',jsx:'automatic',loader:{'.svg':'dataurl','.png':'dataurl','.webp':'dataurl'},plugins:[{
    name:'discover-fixture',setup(builder){
      builder.onResolve({filter:/.*/},({path:target})=>Object.hasOwn(mocks,target)?{path:target,namespace:'fixture'}:undefined);
      builder.onLoad({namespace:'fixture',filter:/.*/},({path:target})=>({contents:mocks[target],loader:'jsx',resolveDir:root}));
    },
  }]});
  const script=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text;
  const css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
  const index=path.join(root,'src/index.css');
  const base=(await postcss([tailwind({base:root})]).process(fs.readFileSync(index,'utf8'),{from:index})).css;
  server=http.createServer((req,res)=>{
    const url=new URL(req.url,'http://localhost');
    if(url.pathname==='/app.js'){res.setHeader('Content-Type','text/javascript');return res.end(script);}
    if(url.pathname==='/app.css'){res.setHeader('Content-Type','text/css');return res.end(base+'\n'+css);}
    if(url.pathname.startsWith('/api/')){res.statusCode=500;return res.end('Unexpected real API');}
    const lang=url.searchParams.get('_lang')==='ar'?'ar':'en';
    const theme=url.searchParams.get('_dark')==='1'?'dark':'light';
    const actor=url.searchParams.get('_actor')||'guest';
    const big=url.searchParams.get('_big')==='1';
    const catalog=lang==='ar'?ar:en;
    // Full locale for the real palette index; served by loopback, not an
    // oversized browser route.fulfill payload.
    for(const key of ['_lang','_dark','_actor','_big'])url.searchParams.delete(key);
    const initialRoute=url.pathname+url.search;
    res.setHeader('Content-Type','text/html; charset=utf-8');
    res.end(`<!doctype html><html lang="${lang}" dir="${lang==='ar'?'rtl':'ltr'}" data-theme="${theme}" class="${theme}" style="font-size:${big?'20px':'16px'}"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script>window.initialActor=${JSON.stringify(actor==='guest'?null:actor)};window.initialRoute=${JSON.stringify(initialRoute)};window.catalog=${JSON.stringify(catalog).replace(/</g,'\\u003c')};${stateScript}</script><script src="/app.js"></script></body></html>`);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  origin='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch({channel:'chrome',headless:true});
  console.log('Screenshots:',screenshots);
});
test.after(async()=>{await browser?.close();await new Promise(resolve=>server?.close(resolve));});

async function pageFor(t,{route='/discover',actor='guest',lang='en',width=390,dark=false,big=false}={}){
  const context=await browser.newContext({viewport:{width,height:900},geolocation:{latitude:25.7,longitude:-80.2},permissions:['geolocation']});
  const page=await context.newPage();page.setDefaultTimeout(12000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>route.request().url().startsWith(origin)&&!route.request().url().includes('/api/')?route.continue():route.abort());
  t.after(async()=>{assert.deepEqual(errors,[]);await context.close();});
  const url=new URL(origin+route);url.searchParams.set('_lang',lang);url.searchParams.set('_actor',actor);url.searchParams.set('_dark',dark?'1':'0');url.searchParams.set('_big',big?'1':'0');
  await page.goto(url.href);
  await page.waitForFunction(()=>typeof window.navigateFixture==='function');
  return page;
}
const keys=en.discover;
const search=async(page,q,location)=>{
  await page.getByRole('searchbox',{name:keys.searchLabel,exact:true}).fill(q);
  if(location!==undefined)await page.getByRole('textbox',{name:keys.locationLabel,exact:true}).fill(location);
  await page.getByRole('button',{name:keys.searchButton,exact:true}).click();
};
const calls=page=>page.evaluate(()=>window.calls);
const latest=async(page,url)=>[...(await calls(page))].reverse().find(call=>call.method==='GET'&&call.url===url);
async function noOverflow(page){
  const size=await page.evaluate(()=>({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));
  assert.ok(size.scroll<=size.width+1,JSON.stringify(size));
}

test('blank route popular, real keyword/location/type search, explicit geo radius and lazy valid map pins', {timeout:60_000},async t=>{
  const page=await pageFor(t,{width:1280});
  await page.getByRole('heading',{name:keys.popularListings,exact:true}).waitFor();
  await page.getByRole('heading',{name:'Popular fixture helper',exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.mapMounts),0);
  await page.getByRole('searchbox',{name:keys.searchLabel}).fill('repair');
  await page.getByRole('textbox',{name:keys.locationLabel}).fill('Miami, FL');
  await page.getByRole('button',{name:keys.typeBusiness,exact:true}).click();
  await page.getByRole('heading',{name:'Repair business',exact:true}).waitFor();
  assert.deepEqual((await latest(page,'/discover')).payload,{q:'repair',radius:60,type:'business',location:'Miami, FL',limit:20,offset:0});
  assert.equal(await page.getByRole('heading',{name:'Repair rental',exact:true}).count(),0);
  await page.getByRole('button',{name:keys.useLocation,exact:true}).click();
  await page.getByRole('button',{name:keys.clearLocation,exact:true}).waitFor();
  await page.getByLabel(keys.searchRadius,{exact:true}).selectOption('25');
  await page.getByRole('button',{name:keys.allListings,exact:true}).click();
  await page.getByRole('heading',{name:'Repair rental',exact:true}).waitFor();
  assert.deepEqual((await latest(page,'/discover')).payload,{q:'repair',radius:25,lat:'25.7',lng:'-80.2',limit:20,offset:0});
  assert.equal(await page.evaluate(()=>window.mapMounts),0);
  await page.getByRole('button',{name:keys.showMap,exact:true}).click();
  await page.getByTestId('map-fixture').waitFor();
  const map=await page.evaluate(()=>window.lastMap);
  assert.equal(map.places.length,1);
  assert.deepEqual(map.center,[25.7,-80.2]);assert.equal(map.radiusMiles,25);
  assert.equal(map.places[0].href,'/helpers/1');assert.equal(map.places[0].linkLabel,keys.actionView);
  const mappedDistance=keys.distanceAway.replace('{{miles}}','3.2');
  assert.equal(await page.getByText(mappedDistance,{exact:true}).count(),1,'only valid coordinate row has measured distance');
  await page.getByRole('button',{name:keys.hideMap,exact:true}).click();
  await noOverflow(page);
  await page.screenshot({path:path.join(screenshots,'desktop-search.png'),fullPage:true});
  await page.getByRole('textbox',{name:keys.locationLabel}).fill('Orlando');
  await page.getByRole('button',{name:keys.searchButton,exact:true}).click();
  await page.waitForFunction(()=>window.fixtureLocation.includes('location=Orlando')&&window.calls.some(call=>call.url==='/discover'&&call.payload?.location==='Orlando'));
  await page.getByRole('heading',{name:'Repair business',exact:true}).waitFor();
  const typed=(await latest(page,'/discover')).payload;
  assert.equal(typed.location,'Orlando');assert.equal('lat' in typed,false);assert.equal('lng' in typed,false);
});

test('late query cannot overwrite current data; pagination locks, preserves rows and retries exact offset', {timeout:60_000},async t=>{
  const page=await pageFor(t);
  await page.getByRole('heading',{name:'Popular fixture helper',exact:true}).waitFor();
  await page.evaluate(()=>window.deferred['GET:/discover:alpha:0']=true);
  await search(page,'alpha');
  await page.waitForFunction(()=>typeof window.deferred['GET:/discover:alpha:0']==='function');
  await search(page,'beta');
  await page.getByRole('heading',{name:'beta result',exact:true}).waitFor();
  await page.evaluate(()=>window.deferred['GET:/discover:alpha:0']());
  assert.equal(await page.getByRole('heading',{name:'alpha result',exact:true}).count(),0);
  await search(page,'many');
  await page.getByRole('heading',{name:'Many listing 20',exact:true}).waitFor();
  assert.equal(await page.locator('.discover-listing-card').count(),20);
  await page.evaluate(()=>window.failures['GET:/discover:many:20']=1);
  await page.getByRole('button',{name:keys.loadMore,exact:true}).click();
  await page.getByText(keys.moreFailed,{exact:true}).waitFor();
  assert.equal(await page.locator('.discover-listing-card').count(),20);
  await page.evaluate(()=>window.deferred['GET:/discover:many:20']=true);
  await page.getByRole('button',{name:en.common.retry,exact:true}).click();
  await page.waitForFunction(()=>typeof window.deferred['GET:/discover:many:20']==='function');
  assert.equal(await page.getByRole('button',{name:en.common.loading,exact:true}).isDisabled(),true);
  await page.evaluate(()=>window.deferred['GET:/discover:many:20']());
  await page.getByRole('heading',{name:'Many listing 21',exact:true}).waitFor();
  assert.equal(await page.locator('.discover-listing-card').count(),21);
  const pages=(await calls(page)).filter(call=>call.url==='/discover'&&call.payload.q==='many').map(call=>call.payload.offset);
  assert.deepEqual(pages,[0,20,20]);
});

test('saved alert opens its exact stored coordinates/radius, saves explicit broad keyword scope and stays account-bound', {timeout:60_000},async t=>{
  const page=await pageFor(t,{actor:'customer',route:'/discover?q=repair&type=tool&location=Miami'});
  await page.getByText(keys.alertScopeNote,{exact:true}).waitFor();
  await page.getByRole('link',{name:'electrician',exact:true}).click();
  await page.getByRole('heading',{name:'Electrician fixture',exact:true}).waitFor();
  assert.deepEqual((await latest(page,'/discover')).payload,{q:'electrician',radius:150,lat:'51.5',lng:'-0.12',limit:20,offset:0});
  await page.getByLabel(keys.alertRadius,{exact:true}).selectOption('75');
  await page.getByRole('button',{name:keys.saveAlertBtn,exact:true}).click();
  await page.getByText(keys.alertSaved,{exact:true}).waitFor();
  const post=(await calls(page)).find(call=>call.method==='POST');
  assert.deepEqual(post.payload,{query:'electrician',radius_miles:75,lat:51.5,lng:-0.12});
  // Active alert list is only current-auth actor. A delayed old actor
  // response cannot render any old keyword after account switch.
  await page.evaluate(()=>{window.deferred['GET:/discover/alerts::']=true;window.navigateFixture('/discover?q=repair');});
  await page.waitForFunction(()=>typeof window.deferred['GET:/discover/alerts::']==='function');
  await page.evaluate(()=>window.switchActor('helper'));
  await page.getByRole('link',{name:'carpentry',exact:true}).waitFor();
  await page.evaluate(()=>window.deferred['GET:/discover/alerts::']());
  assert.equal(await page.getByRole('link',{name:'electrician',exact:true}).count(),0);
  await page.getByRole('button',{name:en.common.remove,exact:true}).click();
  await page.getByText(keys.alertRemoved,{exact:true}).waitFor();
  assert.equal((await calls(page)).find(call=>call.method==='DELETE').url,'/discover/alerts/saved2');
  await page.evaluate(()=>window.switchActor(null));
  await page.getByRole('link',{name:en.nav.signIn,exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:keys.saveAlertBtn,exact:true}).count(),0);
  assert.equal((await calls(page)).filter(call=>call.url==='/discover/alerts'&&!call.actor).length,0);
});

test('invalid link does not widen, popular and search errors not empty, alerts read independently, pages projection preserved', {timeout:60_000},async t=>{
  const page=await pageFor(t,{actor:'customer',route:'/discover?lat=0&lng=0&q=repair'});
  await page.getByText(keys.invalidLocation,{exact:true}).waitFor();
  assert.equal((await calls(page)).filter(call=>call.url==='/discover'||call.url==='/discover/popular').length,0);
  assert.equal(await page.getByRole('button',{name:keys.searchButton,exact:true}).isDisabled(),true);
  await page.getByRole('button',{name:keys.clearLocation,exact:true}).click();
  await page.evaluate(()=>window.failures['GET:/discover:repair:0']=1);
  await page.getByRole('button',{name:keys.searchButton,exact:true}).click();
  await page.getByText(keys.loadError,{exact:true}).waitFor();
  assert.equal(await page.getByText(keys.noResults,{exact:true}).count(),0);
  await page.getByRole('button',{name:en.common.retry,exact:true}).click();
  await page.getByRole('heading',{name:'Repair rental',exact:true}).waitFor();
  await page.evaluate(()=>{window.failures['GET:/discover/popular::']=1;window.failures['GET:/discover/alerts::']=1;window.navigateFixture('/discover?radius=25&location=Miami&type=job');});
  await page.getByText(keys.popularError,{exact:true}).waitFor();
  await page.getByText(keys.alertsLoadFailed,{exact:true}).waitFor();
  assert.equal(await page.getByText(keys.popularEmpty,{exact:true}).count(),0);
  const retries=page.getByRole('button',{name:en.common.retry,exact:true});
  await retries.first().click();
  await page.getByRole('heading',{name:'Popular fixture job',exact:true}).waitFor();
  assert.equal((await latest(page,'/discover/popular')).payload.radius,25);
  await page.getByRole('button',{name:en.common.retry,exact:true}).click();
  await page.getByRole('link',{name:'electrician',exact:true}).waitFor();
  await page.getByRole('button',{name:keys.typeProduct,exact:true}).click();
  await page.getByText(keys.productPopularEmpty,{exact:true}).waitFor();
  await page.evaluate(()=>window.navigateFixture('/discover?q=helper+dashboard'));
  await page.getByText(keys.noResults,{exact:true}).waitFor();
  assert.equal(await page.locator('.discover-pages a[href="/helper-dashboard"]').count(),0);
  await page.evaluate(()=>window.switchActor('helper'));
  await page.locator('.discover-pages a[href="/helper-dashboard"]').waitFor();
  await page.evaluate(()=>window.switchActor('restricted'));
  await page.getByText(keys.noResults,{exact:true}).waitFor();
  assert.equal(await page.locator('.discover-pages a[href="/helper-dashboard"]').count(),0);
});

test('hidden related helper links and audience changes do not carry the old results', {timeout:60_000},async t=>{
  const page=await pageFor(t,{actor:'customer',route:'/discover?q=repair'});
  await page.getByRole('link',{name:'Related repair helper',exact:true}).waitFor();
  await page.evaluate(()=>window.fixtureHide([{pattern:'/helpers/related',scope:'exact'}]));
  await page.getByRole('heading',{name:'Repair rental',exact:true}).waitFor();
  assert.equal(await page.getByRole('link',{name:'Related repair helper',exact:true}).count(),0);
  await page.evaluate(()=>window.fixtureHide([]));
  await page.getByRole('link',{name:'Related repair helper',exact:true}).waitFor();
  await page.evaluate(()=>window.switchActor('restricted'));
  await page.getByRole('heading',{name:'Repair rental',exact:true}).waitFor();
  assert.equal(await page.locator('.discover-listing-card a[href="/helpers/1"]').count(),0);
  assert.equal(await page.getByRole('link',{name:'Related repair helper',exact:true}).count(),0);
  await page.evaluate(()=>window.switchActor('admin'));
  await page.getByRole('heading',{name:'Repair business',exact:true}).waitFor();
  await page.evaluate(()=>window.switchPreview('guest'));
  await page.getByRole('heading',{name:'Repair business',exact:true}).waitFor({state:'hidden'});
  await page.getByRole('heading',{name:'Repair rental',exact:true}).waitFor();
  assert.equal((await latest(page,'/discover')).preview,'guest');
});

test('private-mode storage cannot turn a successful search into an error; recent keywords not shared between actors', {timeout:60_000},async t=>{
  const page=await pageFor(t,{actor:'customer'});
  await page.getByRole('heading',{name:'Popular fixture helper',exact:true}).waitFor();
  await page.evaluate(()=>{Storage.prototype.setItem=function(){throw Error('storage disabled');};});
  await search(page,'beta');
  await page.getByRole('heading',{name:'beta result',exact:true}).waitFor();
  assert.equal(await page.getByText(keys.loadError,{exact:true}).count(),0);
  // A separate browser context below uses normal storage.
  const other=await pageFor(t,{actor:'customer'});
  await other.getByRole('heading',{name:'Popular fixture helper',exact:true}).waitFor();
  await search(other,'alpha');
  await other.getByRole('heading',{name:'alpha result',exact:true}).waitFor();
  await other.evaluate(()=>window.navigateFixture('/discover'));
  await other.getByRole('link',{name:'alpha',exact:true}).waitFor();
  await other.evaluate(()=>window.switchActor('helper'));
  await other.getByRole('link',{name:'carpentry',exact:true}).waitFor();
  assert.equal(await other.getByRole('link',{name:'alpha',exact:true}).count(),0);
});

test('Arabic RTL dark enlarged text responsive 320/390/1280 and meaningful keyboard filter', {timeout:120_000},async t=>{
  for(const width of [320,390,1280]){
    const page=await pageFor(t,{actor:'customer',lang:'ar',width,dark:true,big:true,route:'/discover?q=repair&lat=25.7&lng=-80.2&radius=25'});
    await page.getByRole('heading',{name:'Repair job',exact:true}).waitFor();
    await noOverflow(page);
    // Natural-width type chips may wrap between words, not split short
    // Arabic labels in a forced two-column cell.
    assert.ok(await page.locator('.discover-filter-list').evaluate(node=>getComputedStyle(node).display==='flex'));
    const splitWords=await page.locator('.discover-filter-list button').evaluateAll(buttons=>buttons.filter(button=>!button.textContent.trim().includes(' ')&&button.getBoundingClientRect().height>Math.max(44,parseFloat(getComputedStyle(button).fontSize)*1.8+20)).map(button=>button.textContent));
    assert.deepEqual(splitWords,[]);
    const short=await page.locator('.discover-experience button:visible,.discover-experience input:visible,.discover-experience select:visible,.discover-experience a:visible').evaluateAll(nodes=>nodes.filter(node=>node.getBoundingClientRect().height<43.5).map(node=>[node.tagName,node.textContent,node.getBoundingClientRect().height]));
    assert.deepEqual(short,[]);
    await page.screenshot({path:path.join(screenshots,`arabic-${width}-loaded.png`),fullPage:true});
    await page.getByRole('button',{name:ar.discover.typeTool,exact:true}).focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(()=>window.fixtureLocation.includes('type=tool'));
    await page.getByRole('heading',{name:'Repair job',exact:true}).waitFor({state:'hidden'});
    await page.getByRole('heading',{name:'Repair rental',exact:true}).waitFor();
    await noOverflow(page);
    await page.evaluate(()=>window.navigateFixture('/discover?q=missing'));
    await page.getByText(ar.discover.noResults,{exact:true}).waitFor();
    await noOverflow(page);
    await page.screenshot({path:path.join(screenshots,`arabic-${width}-empty.png`),fullPage:true});
  }
});
