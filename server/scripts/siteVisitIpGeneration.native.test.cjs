'use strict';
// Isolated source fixture only; no real keys, IPs, provider, target DSN or production.
const test=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),os=require('node:os'),crypto=require('node:crypto'),vm=require('node:vm');
const bin=process.env.SITE_VISIT_IP_NATIVE_PG_BIN;
const h=require('../staging/site-visit-ip/versionedVisitorHash');
const source=fs.readFileSync(path.join(__dirname,'../services/siteVisitService.js'),'utf8');
const controller=fs.readFileSync(path.join(__dirname,'../controllers/siteVisitController.js'),'utf8');
const fixtures=Object.freeze({generation:'stage-a',keyHex:'a1'.repeat(32)});
const next=Object.freeze({generation:'stage-b',keyHex:'b2'.repeat(32)});
function syntheticOldService(db){
 const module={exports:{}};
 vm.runInNewContext(source,{module,exports:module.exports,process:{env:{}},URL,
  require(name){switch(name){case 'crypto':return crypto;case '../db':return db;case '../utils/logger':return {warn(){}};case '../security/siteVisitDeviceMinimizationActivation':return {omitRawUserAgent:false};default:throw Error('unexpected source dependency');}}});
 return module.exports;
}
test('actual legacy writer unchanged, DNT skip, new writer/report gates always refuse',async()=>{
 a.deepEqual(h.ACTIVATION,{writes:false,reporting:false,historicalRetirement:false});
 a.throws(()=>h.projectRuntimeSiteVisitIpHash('203.0.113.7',{...fixtures,approved:true}),/unavailable/);
 a.throws(()=>h.projectRuntimeSiteVisitUniqueReport({approved:true}),/unavailable/);
 a(!source.includes('staging/site-visit-ip'));a(!controller.includes('staging/site-visit-ip'));
 const calls=[];const old=syntheticOldService({query:async(sql,params)=>{calls.push(params);return {rows:[{id:'test'}]};}});
 const ip='203.0.113.7';
 a.equal(old.hashIp(ip),crypto.createHash('sha256').update('oxsteed-site-visits-v1:'+ip).digest('hex'));
 a.equal(old.hashIp(null),'unknown');
 await old.recordVisit({path:'/',req:{ip,headers:{dnt:'1'}}});a.equal(calls.length,0);
 a.equal(await old.recordVisit({path:'/',req:{ip,headers:{}}}),'test');a.equal(calls[0][2],old.hashIp(ip));
 const digest=h.projectSyntheticSiteVisitIpHash(ip,fixtures);
 a.equal(digest,h.projectSyntheticSiteVisitIpHash(ip,fixtures));a(!digest.includes(ip));a(!digest.includes(fixtures.keyHex));
 a.notEqual(digest,old.hashIp(ip));a.notEqual(digest,h.projectSyntheticSiteVisitIpHash(ip,next));
 // New key with the same declared generation must still separate; same key
 // with different declared generation separates too.
 const group=x=>x.split('.').slice(0,3).join('.');
 a.notEqual(group(digest),group(h.projectSyntheticSiteVisitIpHash(ip,{...fixtures,keyHex:next.keyHex})));
 a.notEqual(group(digest),group(h.projectSyntheticSiteVisitIpHash(ip,{...fixtures,generation:next.generation})));
 a.equal(group(digest),group(h.projectSyntheticSiteVisitIpHash('2001:db8::1',fixtures)));
 a.notEqual(digest,h.projectSyntheticSiteVisitIpHash('2001:db8::1',fixtures));
 a.match(h.projectSyntheticSiteVisitIpHash(null,fixtures),/[.]unknown$/);
 for(const cfg of [null,{}, {...fixtures,keyHex:'short'}, {...fixtures,keyHex:'0'.repeat(64)}, {...fixtures,generation:'../bad'}, {...fixtures,approved:true}]){
  a.throws(()=>h.projectSyntheticSiteVisitIpHash(ip,cfg),/unavailable/);
 }
 a.throws(()=>h.projectSyntheticSiteVisitIpHash('invalid',fixtures),/unavailable/);
 a.deepEqual(h.summarizeSyntheticGroups([]),{visits:0,unique_visitors:0,unique_visitors_comparable:true,unique_visitor_generations:[],unique_visitors_kind:'pseudonymous-estimate'});
});
test('native exact legacy and separate new generation grouping; no false cross-generation distinct count, no row rewrite', {skip:!bin,timeout:120000},async()=>{
 a(path.isAbsolute(bin));const {Pool}=require(process.env.SITE_VISIT_IP_PG_MODULE||'pg');
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'visitip-'))),data=path.join(root,'d'),socket=path.join(root,'s'),port=crypto.randomInt(54000,59000);
 fs.mkdirSync(socket,{mode:0o700});const clean={PATH:'/usr/bin:/bin',LC_ALL:'C',LANG:'C',HOME:root};
 const run=(prog,args)=>cp.execFileSync(path.join(bin,prog),args,{env:clean,encoding:'utf8',timeout:60000,stdio:['ignore','pipe','pipe']});
 let started=false,pool;
 try{
  run('initdb',['-D',data,'-U','fixture_admin','-A','trust','--no-locale']);
  run('pg_ctl',['-D',data,'-l',path.join(root,'log'),'-o',`-h '' -k ${socket} -p ${port} -c shared_buffers=16MB -c max_connections=10`,'-w','start']);started=true;
  pool=new Pool({host:socket,port,user:'fixture_admin',database:'postgres',max:1});
  await pool.query('CREATE TABLE users(id uuid PRIMARY KEY)');
  await pool.query(fs.readFileSync(path.join(__dirname,'../migrations/613_site_visits.sql'),'utf8'));
  const old=syntheticOldService({query(){throw Error('not an active writer');}});
  const ip='203.0.113.7',other='203.0.113.8';
  const legacy=[old.hashIp(ip),old.hashIp(ip),old.hashIp(other),old.hashIp(null)];
  const insert=async (hash,date,country='HT')=>pool.query('INSERT INTO site_visits(path,ip_hash,visited_at,country_code) VALUES($1,$2,$3,$4)',['/fixture',hash,date,country]);
  for(const value of legacy)await insert(value,'2026-01-01T12:00:00Z');
  const historical=(await pool.query('SELECT * FROM site_visits ORDER BY id')).rows;
  const groupRows=async(from,to)=>(await pool.query(h.syntheticGroupingSql,[from,to])).rows;
  const total=rows=>h.summarizeSyntheticGroups(rows.filter(r=>r.all_countries===1));
  let groups=await groupRows('2026-01-01','2026-01-02');
  a.equal(total(groups).unique_visitors,3);a.equal(total(groups).visits,4);
  a.equal(total(groups).unique_visitors,(await pool.query('SELECT count(DISTINCT ip_hash)::int n FROM site_visits')).rows[0].n);
  const candidate=[ip,ip,other,null].map(x=>h.projectSyntheticSiteVisitIpHash(x,fixtures));
  for(const value of candidate)await insert(value,'2026-01-02T12:00:00Z','HT');
  await insert(h.projectSyntheticSiteVisitIpHash(ip,next),'2026-01-03T12:00:00Z','US');
  await insert(h.projectSyntheticSiteVisitIpHash(ip,{...fixtures,keyHex:next.keyHex}),'2026-01-03T12:01:00Z','HT');
  groups=await groupRows('2026-01-01','2026-01-04');const report=total(groups);
  a.equal(report.visits,10);a.equal(report.unique_visitors,null);a.equal(report.unique_visitors_comparable,false);
  a.deepEqual(report.unique_visitor_generations.map(x=>x.unique_visitors).sort((a,b)=>a-b),[1,1,3,3]);
  a.equal(h.summarizeSyntheticGroups(groups.filter(r=>r.all_countries===0&&r.country_code==='US')).unique_visitors,1);
  a.equal(h.summarizeSyntheticGroups(groups.filter(r=>r.all_countries===0&&r.country_code==='HT')).unique_visitors,null);
  a.equal(total(await groupRows('2026-01-02','2026-01-03')).unique_visitors,3);
  a.equal((await pool.query('SELECT count(DISTINCT ip_hash)::int n FROM site_visits')).rows[0].n,8);
  await insert('sv1.malformed.unknown','2026-01-04T12:00:00Z');
  const invalid=total(await groupRows('2026-01-04','2026-01-05'));a.equal(invalid.unique_visitors,null);a.equal(invalid.unique_visitor_generations[0].generation,'invalid');
  a.deepEqual((await pool.query("SELECT * FROM site_visits WHERE visited_at='2026-01-01T12:00:00Z' ORDER BY id")).rows,historical);
  const text=JSON.stringify(report);for(const x of [...legacy,...candidate,fixtures.keyHex,next.keyHex,ip,other])a(!text.includes(x)||x==='unknown');
 }finally{if(pool)await pool.end();if(started)try{run('pg_ctl',['-D',data,'-m','immediate','-w','stop']);}catch{}fs.rmSync(root,{recursive:true,force:true});}
});
