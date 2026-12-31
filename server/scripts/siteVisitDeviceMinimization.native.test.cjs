'use strict';
// Synthetic only: exact service source with injected isolated DB and source
// gate, no production environment, credentials, provider or target DSN.
const test=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),os=require('node:os'),crypto=require('node:crypto'),vm=require('node:vm');
const bin=process.env.SITE_VISIT_DEVICE_NATIVE_PG_BIN;
const serviceSrc=fs.readFileSync(path.join(__dirname,'../services/siteVisitService.js'),'utf8');
const controllerSrc=fs.readFileSync(path.join(__dirname,'../controllers/siteVisitController.js'),'utf8');
const privacySrc=fs.readFileSync(path.join(__dirname,'../services/privacyActivityData.js'),'utf8');
const activation=require('../security/siteVisitDeviceMinimizationActivation');
const privacySelect=privacySrc.match(/`(SELECT visited_at,path,referrer,country_code,region_name,city,device_type FROM site_visits WHERE user_id=\$1 ORDER BY visited_at) LIMIT \$\{EXPORT_ROW_CAP \+ 1\}`/)[1]+' LIMIT 101';
function moduleFor(src,includes){
 const m={exports:{}};
 const context={module:m,exports:m.exports,require(name){a(Object.hasOwn(includes,name),name);return includes[name];},process:Object.freeze({env:Object.freeze({IP_HASH_SALT:'synthetic-fixture-salt'})}),URL};
 vm.runInNewContext(src,context);return m.exports;
}
const fixtureLogger={warn(){},error(){}};
const req=(ua,dnt)=>({headers:{'user-agent':ua,'cf-ipcountry':'HT','cf-ipcity':'Fixture city','cf-region':'Fixture region',...(dnt?{dnt:'1'}:{})},ip:'203.0.113.7'});
const U='00000000-0000-4000-8000-000000000001';
test('literal OFF, actual service classifies same before nulling candidate raw UA; no env/request overrides',async()=>{
 a.deepEqual(activation,{omitRawUserAgent:false});
 const calls=[];const db={query:async(sql,params)=>{calls.push({sql,params});return {rows:[{id:'synthetic'}]};}};
 const old=moduleFor(serviceSrc,{'crypto':crypto,'../db':db,'../utils/logger':fixtureLogger,'../security/siteVisitDeviceMinimizationActivation':activation});
 const next=moduleFor(serviceSrc,{'crypto':crypto,'../db':db,'../utils/logger':fixtureLogger,'../security/siteVisitDeviceMinimizationActivation':{omitRawUserAgent:true}});
 for(const ua of ['Mobile synthetic','Googlebot/2.1','iPad synthetic','Desktop synthetic','']){
  const input={path:'/pricing?secret=fixture',referrer:'https://example.invalid/page?secret=fixture',req:req(ua),userId:U};
  a.equal(await old.recordVisit(input),'synthetic');a.equal(await next.recordVisit(input),'synthetic');
  const legacy=calls.at(-2),candidate=calls.at(-1);a.equal(legacy.sql,candidate.sql);a.equal(legacy.params[6],ua);a.equal(candidate.params[6],null);
  a.deepEqual(Array.from(candidate.params),Array.from(legacy.params).map((value,i)=>i===6?null:value));
  a(!candidate.params.includes(ua)||ua==='');a(!candidate.params.includes(input.req.ip));
 }
 const before=calls.length;a.equal(await next.recordVisit({path:'/',req:req('synthetic',true),userId:U}),null);a.equal(calls.length,before);
});
test('native actual writer and admin list/summary/privacy export parity; raw UA absent in candidate rows, no historical write', {skip:!bin,timeout:120000},async()=>{
 a(path.isAbsolute(bin));const {Pool}=require(process.env.SITE_VISIT_DEVICE_PG_MODULE||'pg');
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'visitua-'))),data=path.join(root,'d'),socket=path.join(root,'s'),port=crypto.randomInt(54000,59000);
 fs.mkdirSync(socket,{mode:0o700});const clean={PATH:'/usr/bin:/bin',LC_ALL:'C',LANG:'C',HOME:root};
 const run=(prog,args)=>cp.execFileSync(path.join(bin,prog),args,{env:clean,encoding:'utf8',timeout:60000,stdio:['ignore','pipe','pipe']});
 let started=false,pool;
 try{
  run('initdb',['-D',data,'-U','fixture_admin','-A','trust','--no-locale']);
  run('pg_ctl',['-D',data,'-l',path.join(root,'log'),'-o',`-h '' -k ${socket} -p ${port} -c shared_buffers=16MB -c max_connections=10`,'-w','start']);started=true;
  pool=new Pool({host:socket,port,user:'fixture_admin',database:'postgres',max:1});
  await pool.query('CREATE TABLE users(id uuid PRIMARY KEY,display_name text,email text,deleted_at timestamptz); INSERT INTO users(id,display_name,email) VALUES(\''+U+'\',\'Synthetic user\',\'fixture@example.invalid\')');
  await pool.query(fs.readFileSync(path.join(__dirname,'../migrations/613_site_visits.sql'),'utf8'));
  const userContactRead=require('../security/userContactRead');
  const make=gate=>{
   const service=moduleFor(serviceSrc,{'crypto':crypto,'../db':pool,'../utils/logger':fixtureLogger,'../security/siteVisitDeviceMinimizationActivation':gate});
   const controller=moduleFor(controllerSrc,{'../security/userContactRead':userContactRead,'../db':pool,'../services/siteVisitService':service,'../utils/logger':fixtureLogger});
   return {service,controller};
  };
  const old=make(activation),next=make({omitRawUserAgent:true});
  const samples=['Mobile synthetic browser','Googlebot/2.1','iPad synthetic','Desktop synthetic'];
  const baseline=[];const ids=[];
  for(const mode of [old,next]){
   for(let i=0;i<samples.length;i++){
    const id=await mode.service.recordVisit({path:'/pricing',referrer:'https://example.invalid/home?q=fixture',req:req(samples[i]),userId:U});
    a(id);ids.push(id);await pool.query("UPDATE site_visits SET visited_at='2026-01-01T12:00:00Z'::timestamptz+($1::int*interval '1 minute') WHERE id=$2",[i,id]);
   }
   const r=()=>({status(n){this.code=n;return this;},json(x){this.data=x;return this;}});
   const list=r(),summary=r();
   // Exact list+summary filter controller, no raw user agent returned.
   await mode.controller.listVisits({query:{from:'2026-01-01',to:'2026-01-02',includeBots:'true'}},list);
   await mode.controller.getSummary({query:{from:'2026-01-01',to:'2026-01-02',includeBots:'true'}},summary);
   a.equal(list.data?.visits?.length,samples.length);a.equal(summary.data?.totals?.visits,samples.length);
   a.equal(summary.data.totals.unique_visitors,1);
   const filtered=r(),nonBots=r();
   await mode.controller.listVisits({query:{from:'2026-01-01',to:'2026-01-02',country:'HT',device:'mobile'}},filtered);
   await mode.controller.getSummary({query:{from:'2026-01-01',to:'2026-01-02'}},nonBots);
   a.equal(filtered.data?.visits?.length,1);a.equal(nonBots.data?.totals?.visits,3);
   const priv=(await pool.query(privacySelect,[U])).rows;
   const raw=(await pool.query('SELECT user_agent,device_type,is_bot,ip_hash FROM site_visits ORDER BY visited_at')).rows;
   baseline.push({list:list.data.visits.map(({id,...x})=>x),summary:summary.data,filtered:filtered.data.visits.map(({id,...x})=>x),nonBots:nonBots.data,priv,raw});
   // Use independent synthetic copies for parity; preserve old rows in a
   // temporary table exclusively to prove no stage sweep alters history.
   if(mode===old){await pool.query('CREATE TEMP TABLE legacy_fixture AS SELECT * FROM site_visits');await pool.query('DELETE FROM site_visits');}
  }
  const [legacy,candidate]=baseline;
  const norm=x=>JSON.parse(JSON.stringify(x));
  a.deepEqual(norm(candidate.list),norm(legacy.list));a.deepEqual(norm(candidate.summary),norm(legacy.summary));a.deepEqual(norm(candidate.priv),norm(legacy.priv));a.deepEqual(norm(candidate.filtered),norm(legacy.filtered));a.deepEqual(norm(candidate.nonBots),norm(legacy.nonBots));
  a.deepEqual(candidate.raw,legacy.raw.map(x=>({...x,user_agent:null})));
  a.equal((await pool.query('SELECT count(*)::int n FROM legacy_fixture WHERE user_agent IS NOT NULL')).rows[0].n,samples.length);
  a.equal((await pool.query('SELECT count(*)::int n FROM site_visits WHERE user_agent IS NOT NULL')).rows[0].n,0);
  // Actual candidate writer with preexisting historical raw-UA rows present:
  // prove row equality and counts, not simply a copy in another table.
  await pool.query('INSERT INTO site_visits SELECT * FROM legacy_fixture');
  const historical=(await pool.query('SELECT * FROM site_visits WHERE id IN (SELECT id FROM legacy_fixture) ORDER BY id')).rows;
  a.equal(historical.length,samples.length);
  a(await next.service.recordVisit({path:'/pricing',req:req('New mobile synthetic'),userId:U}));
  a.deepEqual((await pool.query('SELECT * FROM site_visits WHERE id IN (SELECT id FROM legacy_fixture) ORDER BY id')).rows,historical);
  a.equal((await pool.query('SELECT count(*)::int n FROM site_visits WHERE user_agent IS NOT NULL')).rows[0].n,samples.length);
 }finally{if(pool)await pool.end();if(started)try{run('pg_ctl',['-D',data,'-m','immediate','-w','stop']);}catch{}fs.rmSync(root,{recursive:true,force:true});}
});
