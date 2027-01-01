'use strict';
// Exact WMS physical/floor/outbound DDL and real restricted operator LOGIN.
// Upstream Dock/funding fixtures are intentionally synthetic authority rows;
// no actual provider, credit ledger, real inventory, DSN or live operations.
process.env.NODE_ENV='test';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net'),Module=require('node:module');
const {randomUUID:id,randomBytes}=require('node:crypto'),{execFileSync}=require('node:child_process'),{Client,Pool}=require('pg');
const root=fs.realpathSync(path.join(__dirname,'..'));
const mixedPath=path.join(root,'services/hubMixedReceiving.js'),hubPath=path.join(root,'services/hubOperationsService.js'),receivePath=path.join(root,'services/hubReceiving.js'),floorPath=path.join(root,'services/warehouseCustodyService.js'),txPath=path.join(root,'utils/transaction.js');
const off=require(mixedPath),AppError=require(path.join(root,'utils/appError.js'));
assert.equal(off.MIXED_RECEIPTS_ACTIVE,false);
let source=fs.readFileSync(mixedPath,'utf8');assert.equal(source.split('const MIXED_RECEIPTS_ACTIVE=false;').length,2);
const activeFixture=new Module(mixedPath,module);activeFixture.filename=mixedPath;activeFixture.paths=module.paths;
activeFixture._compile(source.replace('const MIXED_RECEIPTS_ACTIVE=false;','const MIXED_RECEIPTS_ACTIVE=true;'),mixedPath);
const active=activeFixture.exports;
const original=Module._load,logger={debug(){},error(){},info(){},warn(){}};
Module._load=function(request,parent,...rest){
 if(parent?.filename===hubPath){
  if(request==='./hubMixedReceiving')return active;
  if(request.startsWith('../staging/wms/')||request==='./warehouseClient')return {};
 }
 if(parent?.filename===receivePath){
  if(request==='./hubMixedReceiving')return active;
  if(request==='../middleware/errorHandler')return {AppError};
 }
 if(parent?.filename===floorPath&&request==='./warehouseOutbound')return {commands:new Set()};
 if(parent?.filename===txPath&&request==='./logger')return logger;
 return original.call(this,request,parent,...rest);
};
let hub,floor;try{hub=require(hubPath);floor=require(floorPath);}finally{Module._load=original;}
const run=(cmd,args)=>execFileSync(path.join(process.env.PG16_BIN_DIR,cmd),args,{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:30000});
async function freePort(){const s=net.createServer();await new Promise((r,j)=>{s.once('error',j);s.listen(0,'127.0.0.1',r);});const p=s.address().port;await new Promise(r=>s.close(r));return p;}
async function main(){
 assert(path.isAbsolute(process.env.PG16_BIN_DIR||''));assert.match(run('postgres',['--version']),/PostgreSQL\) 16\./);
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ox-mixed-pallet-native.')),data=path.join(dir,'data'),pwfile=path.join(dir,'pw'),port=await freePort();
 fs.chmodSync(dir,0o700);const pw=randomBytes(32).toString('hex'),operatorPw=randomBytes(32).toString('hex');fs.writeFileSync(pwfile,pw+'\n',{mode:0o600});
 let started=false,stopped=false,pool,httpServer;const clients=[];
 async function login(user,password,database='postgres'){
  const c=new Client({host:'127.0.0.1',port,user,password,database,ssl:false,connectionTimeoutMillis:3000,query_timeout:10000});await c.connect();clients.push(c);return c;
 }
 try{
  run('initdb',['-D',data,'--username=fixture_owner','--auth=scram-sha-256','--pwfile='+pwfile,'--no-locale','--encoding=UTF8']);fs.unlinkSync(pwfile);
  started=true;run('pg_ctl',['-D',data,'-l',path.join(dir,'log'),'-o',`-h 127.0.0.1 -p ${port} -k ${dir} -c shared_buffers=16MB -c max_connections=12 -c jit=off`,'-w','start']);
  const admin=await login('fixture_owner',pw);await admin.query('CREATE DATABASE synthetic_hub_mixed');
  await admin.query(`CREATE ROLE oxsteed_hub_operator LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD '${operatorPw}'`);
  const db=await login('fixture_owner',pw,'synthetic_hub_mixed');
  const sql=f=>fs.readFileSync(path.join(root,f),'utf8');
  await db.query(sql('staging/wms/synthetic-base.sql'));
  await db.query("ALTER TABLE users ADD COLUMN is_banned boolean DEFAULT false,ADD COLUMN is_restricted boolean DEFAULT false,ADD COLUMN is_suspended boolean DEFAULT false;REVOKE CREATE ON SCHEMA public FROM PUBLIC");
  for(const file of ['20261229031000_wms_physical_custody.sql','20261229031100_wms_floor_flows.sql','20261229031200_wms_outbound.sql'])await db.query(sql('migrations/'+file));
  // Synthetic upstream authority projection, with live-shape IDs/types.
  // Actual Hub receivingGrant and the staged SQL validate these same joins.
  await db.query(`
   CREATE TABLE public.wms_merchant_scopes(id uuid PRIMARY KEY,tenant_id uuid,client_id uuid,warehouse_id integer,owner_id uuid,country text,business_name text,warehouse_name text);
   CREATE TABLE public.wms_rate_drafts(id uuid PRIMARY KEY,on_hand_lpn_day bigint,receive_lpn bigint,putaway_lpn bigint,pick_unit bigint,pack_order bigint,ship_order bigint);
   CREATE TABLE public.wms_capacity_reservations(id uuid PRIMARY KEY,custody_id uuid,tenant_id uuid,client_id uuid,warehouse_id integer,actor_id uuid,rate_draft_id uuid REFERENCES wms_rate_drafts(id),amount_dummy text,
    units integer,price_minor bigint,currency char(3),resource_kind text,status text,starts_at timestamptz,ends_at timestamptz,UNIQUE(id,custody_id));
   CREATE TABLE public.hub_ops_rental_funding(reservation_id uuid PRIMARY KEY,custody_id uuid,payer_user_id uuid,amount_minor bigint,currency_code char(3),state text);
   CREATE TABLE public.dock_arrivals(appointment_id uuid PRIMARY KEY,placement_id uuid,warehouse_id integer,custody_id uuid,carrier_id uuid);
   CREATE TABLE public.dock_active(appointment_id uuid PRIMARY KEY,event_id uuid,warehouse_id integer,window_id uuid);
   CREATE TABLE public.wms_inbound_windows(id uuid PRIMARY KEY,asn_id uuid,custody_id uuid);
   CREATE TABLE public.dock_invitations(window_id uuid,grant_id uuid,active boolean);
   CREATE TABLE public.dock_scopes(id uuid PRIMARY KEY,mode text,custody_id uuid,warehouse_id integer);
   CREATE FUNCTION public.wms_lock_portal(uuid,uuid,text) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
   REVOKE ALL ON FUNCTION public.wms_lock_portal(uuid,uuid,text) FROM PUBLIC;
  `);
  const hubDdl=sql('migrations/20261231193017_hub_operations_authority.sql');
  for(const table of ['hub_ops_sites','hub_ops_intakes','hub_ops_commands']){
   const fragment=hubDdl.match(new RegExp('CREATE TABLE '+table+' \\([\\s\\S]*?\\);'))?.[0];assert(fragment);await db.query(fragment);
  }
  const lock=hubDdl.match(/CREATE FUNCTION hub_ops_lock_site[\s\S]*?END \$\$;/)?.[0];assert(lock);await db.query(lock);
  await db.query(`REVOKE ALL ON FUNCTION public.hub_ops_lock_site(uuid,uuid,text) FROM PUBLIC;
   CREATE FUNCTION public.hub_ops_receiving_at_dock(site uuid,actor uuid,appointment uuid) RETURNS boolean
   LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
   SELECT public.hub_ops_lock_site(site,actor,'operator') AND EXISTS(SELECT 1 FROM public.dock_arrivals a
     JOIN public.dock_active d ON d.appointment_id=a.appointment_id AND d.event_id=a.placement_id
     WHERE a.custody_id=site AND a.appointment_id=appointment) $$;
   REVOKE ALL ON FUNCTION public.hub_ops_receiving_at_dock(uuid,uuid,uuid) FROM PUBLIC;`);
  await db.query(sql('staging/wms/hub-mixed-receipt.sql'));
  await db.query(sql('staging/wms/hub-mixed-receipt-role.sql'));
  const {rows:[ownerRole]}=await db.query("SELECT rolcanlogin,rolsuper,rolbypassrls,rolinherit,(SELECT count(*)::int FROM pg_auth_members WHERE member=r.oid OR roleid=r.oid) memberships,has_schema_privilege(r.oid,'public','CREATE') schema_create FROM pg_roles r WHERE rolname='oxsteed_hub_mixed_owner'");
  assert.deepEqual(ownerRole,{rolcanlogin:false,rolsuper:false,rolbypassrls:false,rolinherit:false,memberships:0,schema_create:false});
  const {rows:[closure]}=await db.query("SELECT count(*)::int n FROM pg_proc p WHERE pronamespace='public'::regnamespace AND proname LIKE 'hub_mixed_%' AND (proowner<>'oxsteed_hub_mixed_owner'::regrole OR (prosecdef AND has_function_privilege('oxsteed_hub_operator',p.oid,'EXECUTE')))");
  assert.equal(closure.n,0);

  // Actual restricted LOGIN: no table creation, no role membership, no
  // direct owner/actor update, no callable trigger-definer or group rewrite.
  await db.query(`GRANT USAGE ON SCHEMA public TO oxsteed_hub_operator;
   GRANT SELECT ON wms_assignments,wms_custodies,wms_clients,wms_tenants,wms_policies,wms_custody_items,wms_uoms,
    wms_operations,wms_lpns,wms_receipt_lines,wms_lpn_positions,wms_bins,wms_movements,wms_asns,wms_asn_lines,wms_asn_status,wms_reconciliations,wms_line_balances,
    hub_ops_sites,hub_ops_commands,hub_ops_intakes,wms_merchant_scopes,wms_capacity_reservations,wms_rate_drafts,hub_ops_rental_funding,
    dock_arrivals,dock_active,wms_inbound_windows,dock_invitations,dock_scopes TO oxsteed_hub_operator;
   GRANT SELECT(id,country,is_active,deleted_at) ON users TO oxsteed_hub_operator;
   GRANT SELECT(id,business_name,is_active,deleted_at) ON businesses TO oxsteed_hub_operator;
   GRANT SELECT(id,code,name,country,is_active,is_cold_storage) ON warehouses TO oxsteed_hub_operator;
   GRANT INSERT ON wms_operations,wms_lpns,wms_receipt_lines,wms_movements,wms_asns,wms_asn_lines,wms_reconciliations,hub_ops_intakes,hub_ops_commands TO oxsteed_hub_operator;
   GRANT UPDATE(status) ON wms_capacity_reservations TO oxsteed_hub_operator;
   GRANT USAGE ON SEQUENCE wms_movements_seq_seq TO oxsteed_hub_operator;
   GRANT EXECUTE ON FUNCTION wms_lock_scope(uuid,text,uuid),wms_lock_variant(integer,uuid),wms_destinations(uuid,uuid,text,boolean),
      hub_ops_lock_site(uuid,uuid,text),hub_ops_receiving_at_dock(uuid,uuid,uuid) TO oxsteed_hub_operator`);
  pool=new Pool({host:'127.0.0.1',port,user:'oxsteed_hub_operator',password:operatorPw,database:'synthetic_hub_mixed',ssl:false,max:4});
  assert.deepEqual((await pool.query('SELECT current_user role,session_user login,(SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname=current_user) privileged')).rows[0],{role:'oxsteed_hub_operator',login:'oxsteed_hub_operator',privileged:false});
  const staff=id(),reviewer=id(),foreign=id(),merchant=id(),tenant=id(),client=id(),site=id(),zone=id(),receiving=id(),stock=id(),qa=id(),item=id(),sku=id(),variant=id(),product=id();
  await db.query("INSERT INTO users(id,country) SELECT unnest($1::uuid[]),'HT'",[[staff,reviewer,foreign,merchant]]);
  await db.query("INSERT INTO businesses(id,business_name) VALUES(1,'Synthetic operator'),(2,'Synthetic merchant');INSERT INTO warehouses(id,code,name,country) VALUES(1,'HT-1','Synthetic warehouse','HT')");
  await db.query('INSERT INTO wms_tenants(id,operator_business_id) VALUES($1,1)',[tenant]);
  await db.query("INSERT INTO wms_clients(id,tenant_id,owner_kind,business_id) VALUES($1,$2,'merchant',2)",[client,tenant]);
  await db.query('INSERT INTO wms_custodies(id,tenant_id,client_id,warehouse_id) VALUES($1,$2,$3,1)',[site,tenant,client]);
  await db.query('INSERT INTO wms_assignments(custody_id,user_id,can_review) VALUES($1,$2,true),($1,$3,true)',[site,staff,reviewer]);
  await db.query("INSERT INTO wms_policies(custody_id,version,strategy,cold_chain,fast_pick) VALUES($1,1,'FIFO',false,false)",[site]);
  await db.query("INSERT INTO wms_zones(id,custody_id,code) VALUES($1,$2,'Z')",[zone,site]);
  for(const [bid,name,bucket] of [[receiving,'IN','receiving'],[stock,'STOCK','stock'],[qa,'QA','quarantine']])
   await db.query("INSERT INTO wms_bins(id,warehouse_id,custody_id,zone_id,zone_code,aisle,rack,level_code,code,bucket,cold_chain,fast_pick) VALUES($1,1,$2,$3,'Z','A','1','1',$4,$5,false,false)",[bid,site,zone,name,bucket]);
  await db.query("INSERT INTO business_products(id,business_id,name) VALUES($1,2,'Synthetic goods')",[product]);
  await db.query("INSERT INTO business_product_variants(id,product_id,variant_name) VALUES($1,$2,'Fixture')",[variant,product]);
  await db.query('BEGIN');
  await db.query("INSERT INTO wms_items(id,tenant_id,client_id,variant_id,sku,barcode,length_mm,width_mm,height_mm,weight_g,base_uom,track_lot,track_serial,track_expiry) VALUES($1,$2,$3,$4,'V-'||upper(($4::uuid)::text),'FIXTURE',1,1,1,1,'EA',true,false,false)",[item,tenant,client,variant]);
  await db.query("INSERT INTO wms_uoms(tenant_id,client_id,item_id,code,numerator,denominator) VALUES($1,$2,$3,'EA',1,1)",[tenant,client,item]);
  await db.query('INSERT INTO wms_skus(id,custody_id,tenant_id,client_id,warehouse_id,item_id) VALUES($1,$2,$3,$4,1,$5)',[sku,site,tenant,client,item]);await db.query('COMMIT');
  await db.query("INSERT INTO hub_ops_sites(custody_id,enabled,approved_by,approved_at) VALUES($1,true,$2,NOW())",[site,reviewer]);
  await db.query("INSERT INTO wms_merchant_scopes VALUES($1,$2,$3,1,$4,'HT','Synthetic merchant','Synthetic warehouse')",[site,tenant,client,merchant]);
  const rate=id(),pallet=id(),appointment=id(),placement=id(),window=id(),carrier=id();
  await db.query('INSERT INTO wms_rate_drafts VALUES($1,0,0,0,0,0,0)',[rate]);
  await db.query("INSERT INTO wms_capacity_reservations(id,custody_id,tenant_id,client_id,warehouse_id,actor_id,rate_draft_id,units,price_minor,currency,resource_kind,status,starts_at,ends_at) VALUES($1,$2,$3,$4,1,$5,$6,1,100,'HTG','pallet','occupied',NOW()-interval '1 day',NOW()+interval '1 day')",[pallet,site,tenant,client,merchant,rate]);
  await db.query("INSERT INTO hub_ops_rental_funding VALUES($1,$2,$3,100,'HTG','paid')",[pallet,site,merchant]);
  const actor=userId=>({userId,country:'HT'});
  let send=(user,kind,input,requestId=id())=>hub.execute(pool,actor(user),site,{kind,requestId,input});
  if(process.argv.includes('--mounted')){
   // Actual Hub HTTP route, Express and real Hub service/PG transactions.
   // Only upstream auth/capability/gate adapters are synthetic; fixture
   // identities are checked again by real restricted database custody locks.
   const express=require('express'),routefile=path.join(root,'routes/hubOperations.js'),pass=(_req,_res,next)=>next();
   const mountLoad=Module._load;
   Module._load=function(request,parent,...rest){
    if(parent?.filename===routefile){
     if(request==='../middleware/auth')return {requireAuth:(req,_res,next)=>{req.user={id:req.get('x-fixture-actor')};next();}};
     if(request==='../middleware/rejectImpersonated')return {rejectImpersonated:pass};
     if(request==='../middleware/requireLogisticsAccess')return {requireLogisticsCapability:()=>pass,requireCountryOnFile:()=>(req,_res,next)=>{req.buyerCountry='HT';next();}};
     if(request==='../middleware/rateLimiter')return {strictLimiter:pass,authenticatedReadLimiter:pass};
     if(request==='../services/hubOperationsGate')return {requireHubOperations:pass};
     if(request==='../services/hubOperationsService')return hub;
     if(request==='../services/hubOperationsRuntime')return {runtime:()=>pool};
     if(request==='../services/hubOnboarding')return {};
     if(request==='../db')return pool;
     if(request==='../middleware/adminAuth')return {requireAdmin:pass,requirePermission:()=>pass};
     if(request==='../middleware/requireFreshAuth')return {requireFreshAuth:()=>pass};
    }
    return mountLoad.call(this,request,parent,...rest);
   };
   let router;try{router=require(routefile)();}finally{Module._load=mountLoad;}
   const app=express();app.use(express.json());app.use('/hub',router);
   app.use((err,_req,res,_next)=>res.status(err.status||err.statusCode||500).json({code:err.code||'synthetic_error'}));
   httpServer=app.listen(0,'127.0.0.1');await new Promise((resolve,reject)=>{httpServer.once('listening',resolve);httpServer.once('error',reject);});
   const base='http://127.0.0.1:'+httpServer.address().port+'/hub/';
   const post=async(user,mode,kind,input,requestId=id())=>{
    const r=await fetch(base+mode+'/'+site+'/commands',{method:'POST',headers:{'content-type':'application/json','x-fixture-actor':user},body:JSON.stringify({kind,requestId,input})});
    const body=await r.json();if(!r.ok)throw Object.assign(new Error('Synthetic route refused'),{code:body.code,status:r.status});return body.data;
   };
   send=(user,kind,input,requestId=id())=>post(user,'operator',kind,input,requestId);
   await assert.rejects(post(staff,'merchant','receive',{}),e=>e.code==='hub_scope'&&e.status===403);
  }
  const asn=(await send(staff,'asn',{code:'SHORT-MIXED',lines:[{skuId:sku,expected:'10',extra:'0',lot:'LOT-1',expiry:null}]})).id;
  await db.query('INSERT INTO wms_inbound_windows VALUES($1,$2,$3)',[window,asn,site]);
  await db.query('INSERT INTO dock_arrivals VALUES($1,$2,1,$3,$4)',[appointment,placement,site,carrier]);
  await db.query('INSERT INTO dock_active VALUES($1,$2,1,$3)',[appointment,placement,window]);
  await db.query("INSERT INTO dock_scopes VALUES($1,'carrier',$2,1)",[carrier,site]);await db.query('INSERT INTO dock_invitations VALUES($1,$2,true)',[window,carrier]);
  const input={appointmentId:appointment,palletId:pallet,mixedReceipt:{palletCode:'PARENT-1',goodLpn:'GOOD-1',damagedLpn:'DAMAGE-1',goodReference:'GOOD-REF',damagedReference:'DAMAGE-REF',receivingBinId:receiving,quarantineBinId:qa,policyVersion:'1',attested:true,
   line:{skuId:sku,uom:'EA',lot:'LOT-1',expiry:null,received:'8',good:'6',damaged:'2'}}};
  const counts=async()=> (await db.query("SELECT (SELECT count(*)::int FROM hub_ops_mixed_receipts) groups,(SELECT count(*)::int FROM hub_ops_intakes) intakes,(SELECT count(*)::int FROM wms_lpns) lpns,(SELECT count(*)::int FROM hub_ops_commands WHERE kind='receive') commands")).rows[0];
  await assert.rejects(off.receiveMixedIfActive({},input,{}),e=>e.code==='hub_mixed_pending');
  await assert.rejects(send(foreign,'receive',input),e=>e.code==='hub_scope');
  await assert.rejects(send(staff,'receive',{...input,mixedReceipt:{...input.mixedReceipt,line:{...input.mixedReceipt.line,good:'7'}}}),e=>e.code==='hub_mixed_quantity');
  await db.query("UPDATE hub_ops_rental_funding SET state='pending' WHERE reservation_id=$1",[pallet]);
  await assert.rejects(send(staff,'receive',input),e=>e.code==='hub_arrival');
  await db.query("UPDATE hub_ops_rental_funding SET state='paid' WHERE reservation_id=$1",[pallet]);
  await db.query('UPDATE wms_rate_drafts SET receive_lpn=1 WHERE id=$1',[rate]);
  await assert.rejects(send(staff,'receive',input),e=>e.code==='hub_mixed_metered');
  await db.query('UPDATE wms_rate_drafts SET receive_lpn=0 WHERE id=$1',[rate]);
  // Valid receiving and wrong quarantine bin fails after child writes: all
  // WMS events, group and outer idempotency receipt must roll back together.
  await assert.rejects(send(staff,'receive',{...input,mixedReceipt:{...input.mixedReceipt,quarantineBinId:stock}}));
  assert.deepEqual(await counts(),{groups:0,intakes:0,lpns:0,commands:0});
  // Deliberately skip the final quarantine call inside an otherwise valid
  // synthetic command. The actual deferred database constraint rejects
  // COMMIT, independently of ordinary application exception/rollback.
  const broken=await pool.connect(),brokenId=id();
  try{
   await broken.query('BEGIN');
   assert.equal((await broken.query('SELECT hub_ops_lock_site($1,$2,$3) ok',[site,staff,'operator'])).rows[0].ok,true);
   const localPool={async connect(){return {query(sql,args){
    if(sql==='BEGIN')return broken.query('SAVEPOINT fake_inner');
    if(sql==='COMMIT')return broken.query('RELEASE SAVEPOINT fake_inner');
    if(sql==='ROLLBACK')return broken.query('ROLLBACK TO SAVEPOINT fake_inner');
    if(sql==='SET TRANSACTION ISOLATION LEVEL READ COMMITTED')return Promise.resolve();
    return broken.query(sql,args);
   },release(){}};}};
   const s=(await broken.query('SELECT * FROM wms_merchant_scopes WHERE id=$1',[site])).rows[0];
   await active.testOnly.receiveMixed({db:broken,site,s,user:staff,actor:actor(staff),pool:localPool,requestId:brokenId},input,{
     receivingGrant:require(receivePath).receivingGrant,
     floor:{post:(p,a,i,command)=>command.kind==='putaway'?Promise.resolve({operationId:id(),replay:false}):floor.post(p,a,i,command)}
   });
   await broken.query("INSERT INTO hub_ops_commands(request_id,custody_id,actor_id,kind,fingerprint,reference_id,outcome) VALUES($1,$2,$3,'receive',$4,$1,'received')",[brokenId,site,staff,Buffer.alloc(32,1)]);
   await assert.rejects(broken.query('COMMIT'),e=>e.code==='23514');
   await broken.query('ROLLBACK');
  }finally{broken.release();}
  assert.deepEqual(await counts(),{groups:0,intakes:0,lpns:0,commands:0});
  const request=id();
  const concurrent=await Promise.all([send(staff,'receive',input,request),send(staff,'receive',input,request)]);
  assert.equal(concurrent.filter(r=>r.replayed).length,1);assert(concurrent.every(r=>r.id===request));
  assert.deepEqual(await counts(),{groups:1,intakes:2,lpns:2,commands:1});
  await assert.rejects(send(staff,'receive',{...input,mixedReceipt:{...input.mixedReceipt,palletCode:'CHANGED'}},request),e=>e.code==='hub_conflict');
  // Physical group occupancy remains 1; another receipt is refused against
  // one paid pallet even though child cartons are separate.
  await assert.rejects(send(staff,'receive',input),e=>e.code==='hub_arrival');
  const group=(await db.query('SELECT * FROM hub_ops_mixed_receipts WHERE id=$1',[request])).rows[0];
  const balance=async lid=>(await db.query('SELECT lpn_id,bucket,on_hand::text,available::text,bin_id,position_event FROM wms_line_balances WHERE lpn_id=$1',[lid])).rows[0];
  let good=await balance(group.good_lpn_id),damaged=await balance(group.damaged_lpn_id);
  assert.deepEqual([good.bucket,good.on_hand,good.available,damaged.bucket,damaged.on_hand,damaged.available],['receiving','6','0','quarantine','2','0']);
  const directPut={kind:'putaway',requestId:id(),lpnId:good.lpn_id,positionEvent:good.position_event,fromBin:receiving,toBin:stock,reason:'passed'};
  await assert.rejects(floor.post(pool,actor(staff),site,directPut)); // no independent short close
  await assert.rejects(floor.post(pool,actor(reviewer),site,{kind:'release',requestId:id(),lpnId:damaged.lpn_id,positionEvent:damaged.position_event,fromBin:qa,toBin:receiving}));
  const last=(await db.query('SELECT receipt_id FROM wms_lpns WHERE id=$1',[group.damaged_lpn_id])).rows[0].receipt_id;
  await assert.rejects(send(staff,'reconcile',{asnId:asn,lastReceipt:last,outcome:'short'}),e=>e.code==='wms_review');
  await send(reviewer,'reconcile',{asnId:asn,lastReceipt:last,outcome:'short'});
  const asnState=(await db.query('SELECT expected::text,received::text FROM wms_asn_status WHERE asn_id=$1',[asn])).rows[0];
  assert.deepEqual(asnState,{expected:'10',received:'8'});
  await db.query("UPDATE hub_ops_rental_funding SET state='pending' WHERE reservation_id=$1",[pallet]);
  await assert.rejects(floor.post(pool,actor(staff),site,{...directPut,requestId:id()}));
  await db.query("UPDATE hub_ops_rental_funding SET state='paid' WHERE reservation_id=$1",[pallet]);
  await send(staff,'putaway',{lpnId:good.lpn_id,positionEvent:good.position_event,fromBin:receiving,toBin:stock,reason:'passed'});
  good=await balance(group.good_lpn_id);damaged=await balance(group.damaged_lpn_id);
  assert.deepEqual([good.bucket,good.on_hand,good.available,damaged.bucket,damaged.on_hand,damaged.available],['stock','6','6','quarantine','2','0']);
  await assert.rejects(pool.query('DELETE FROM hub_ops_mixed_receipts WHERE id=$1',[request]),e=>e.code==='42501');
  await assert.rejects(pool.query('SELECT public.hub_mixed_funded_pallet($1,$2)',[site,pallet]),e=>e.code==='42501');
  console.log('PASS W03 restricted native Hub mixed pallet: actual WMS migrations and service commands, exact one funded pallet/two dispositions, short independent close, 6 sellable/2 quarantine, replay/concurrent/rollback and denied damaged release, no provider, staged gate OFF');
 }finally{
  if(httpServer)await new Promise(resolve=>httpServer.close(resolve));
  if(pool)await pool.end().catch(()=>{});
  for(const c of clients.reverse())await c.end().catch(()=>{});
  if(started){try{run('pg_ctl',['-D',data,'-m','fast','-w','stop']);stopped=true;}catch{process.exitCode=1;}}
  if(!started||stopped)fs.rmSync(dir,{recursive:true,force:true});
 }
}
main().catch(e=>{console.error('Synthetic Hub mixed receipt failed:',e.code||e.name,e.message);process.exitCode=1;});
