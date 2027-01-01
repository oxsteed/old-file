'use strict';
// Disposable PG16 and exact projection/role SQL. Authority routines are
// extracted from actual migrations; operational relationships below are
// synthetic rows in matching column shapes, deliberately corruptible to
// test this reader's fail-closed behavior. No actual stock/payment/provider.
process.env.NODE_ENV='test';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net'),Module=require('node:module');
const {randomUUID:id,randomBytes}=require('node:crypto'),{execFileSync}=require('node:child_process'),{Client,Pool}=require('pg');
const root=fs.realpathSync(path.join(__dirname,'..')),txfile=path.join(root,'utils/transaction.js'),servicefile=path.join(root,'services/hubRecallService.js');
const original=Module._load,logger={debug(){},info(){},warn(){},error(){}};
Module._load=function(request,parent,...rest){if(parent?.filename===txfile&&request==='./logger')return logger;return original.call(this,request,parent,...rest);};
let svc;try{svc=require(servicefile);}finally{Module._load=original;}
assert.equal(svc.RECALL_IMPACT_ACTIVE,false);
const command=(name,args)=>execFileSync(path.join(process.env.PG16_BIN_DIR,name),args,{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:30000});
async function freePort(){const s=net.createServer();await new Promise((r,j)=>{s.once('error',j);s.listen(0,'127.0.0.1',r);});const p=s.address().port;await new Promise(r=>s.close(r));return p;}
async function main(){
 assert(path.isAbsolute(process.env.PG16_BIN_DIR||''));assert.match(command('postgres',['--version']),/PostgreSQL\) 16\./);
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ox-recall-impact-native.')),data=path.join(dir,'data'),pwfile=path.join(dir,'pw'),port=await freePort();
 fs.chmodSync(dir,0o700);const pw=randomBytes(32).toString('hex'),rolePw=randomBytes(32).toString('hex');fs.writeFileSync(pwfile,pw+'\n',{mode:0o600});
 let started=false,stopped=false,pool,httpServer;const clients=[];
 async function login(user,password,database='postgres'){
  const c=new Client({host:'127.0.0.1',port,user,password,database,ssl:false,connectionTimeoutMillis:3000,query_timeout:10000});await c.connect();clients.push(c);return c;
 }
 try{
  command('initdb',['-D',data,'--username=fixture_owner','--auth=scram-sha-256','--pwfile='+pwfile,'--no-locale','--encoding=UTF8']);fs.unlinkSync(pwfile);
  started=true;command('pg_ctl',['-D',data,'-l',path.join(dir,'log'),'-o',`-h 127.0.0.1 -p ${port} -k ${dir} -c shared_buffers=16MB -c max_connections=10 -c jit=off`,'-w','start']);
  const admin=await login('fixture_owner',pw);await admin.query('CREATE DATABASE synthetic_recall_impact');
  await admin.query(`CREATE ROLE oxsteed_hub_operator LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD '${rolePw}'`);
  const db=await login('fixture_owner',pw,'synthetic_recall_impact');
  const sql=f=>fs.readFileSync(path.join(root,f),'utf8');
  await db.query(`
   REVOKE CREATE ON SCHEMA public FROM PUBLIC;
   CREATE TABLE users(id uuid PRIMARY KEY,country text,is_active boolean NOT NULL DEFAULT true,deleted_at timestamptz,is_banned boolean DEFAULT false,is_restricted boolean DEFAULT false,is_suspended boolean DEFAULT false);
   CREATE TABLE businesses(id integer PRIMARY KEY,user_id uuid,is_active boolean NOT NULL DEFAULT true,deleted_at timestamptz);
   CREATE TABLE warehouses(id integer PRIMARY KEY,country char(2),is_active boolean NOT NULL DEFAULT true);
   CREATE TABLE wms_tenants(id uuid PRIMARY KEY,operator_business_id integer,active boolean NOT NULL DEFAULT true);
   CREATE TABLE wms_clients(id uuid PRIMARY KEY,business_id integer,owner_kind text,active boolean NOT NULL DEFAULT true);
   CREATE TABLE wms_custodies(id uuid PRIMARY KEY,tenant_id uuid,client_id uuid,warehouse_id integer,active boolean NOT NULL DEFAULT true);
   CREATE TABLE wms_assignments(custody_id uuid,user_id uuid,can_review boolean NOT NULL,PRIMARY KEY(custody_id,user_id));
   CREATE TABLE hub_ops_sites(custody_id uuid PRIMARY KEY,enabled boolean,approved_at timestamptz);
   CREATE TABLE wms_custody_items(id uuid PRIMARY KEY,custody_id uuid,track_lot boolean,track_serial boolean);
   CREATE TABLE wms_lpns(id uuid PRIMARY KEY,custody_id uuid,receipt_kind text,assembly_plan_id uuid,receipt_id uuid);
   CREATE TABLE wms_receipt_lines(id uuid PRIMARY KEY,custody_id uuid,sku_id uuid,lpn_id uuid,lot text,serial text,assembly_plan_id uuid,book_delta bigint,operation_id uuid,kind text,tenant_id uuid,client_id uuid,warehouse_id integer);
   CREATE TABLE wms_assembly_outputs(plan_id uuid PRIMARY KEY,custody_id uuid,lpn_id uuid,operation_id uuid);
   CREATE TABLE wms_assembly_quality_seals(plan_id uuid PRIMARY KEY,custody_id uuid,passed boolean);
   CREATE TABLE wms_assembly_quality_releases(plan_id uuid PRIMARY KEY,custody_id uuid,lpn_id uuid,operation_id uuid);
   CREATE TABLE wms_movements(id uuid PRIMARY KEY,seq bigserial,custody_id uuid,lpn_id uuid,kind text,task_id uuid,dispatch_line uuid,line_id uuid,command_id uuid,reserve_delta bigint DEFAULT 0,reservation_id uuid,ship_units bigint);
   CREATE TABLE wms_line_balances(line_id uuid,custody_id uuid,lpn_id uuid,sku_id uuid,lot text,on_hand bigint,reserved bigint,picked bigint,available bigint,bucket text,position_event uuid);
   CREATE TABLE wms_inventory_ledger(custody_id uuid,line_id uuid,lpn_id uuid,kind text,book_delta bigint);
   CREATE TABLE wms_pick_tasks(id uuid PRIMARY KEY,custody_id uuid,wave_id uuid,order_id uuid,order_line uuid,receipt_line uuid,lpn_id uuid);
   CREATE TABLE wms_out_lines(id uuid PRIMARY KEY,custody_id uuid,order_id uuid,sku_id uuid,units bigint,lot text,serial text);
   CREATE TABLE wms_out_status(id uuid,custody_id uuid,state text,line_count integer,package_code text);
   CREATE TABLE wms_out_steps(order_id uuid,custody_id uuid,phase text,command_id uuid);
   CREATE TABLE wms_commerce_order_holds(order_id uuid PRIMARY KEY,custody_id uuid,request_id uuid,business_product_id uuid,sku_id uuid,variant_id uuid,lot text,serial text,offer_id uuid,units bigint);
   CREATE TABLE hub_marketplace_orders(id uuid PRIMARY KEY,wms_order_id uuid,custody_id uuid,seller_business_id integer,buyer_user_id uuid,currency_code char(3),marketplace_product_id uuid,offer_id uuid,quantity integer,state text,shipment_id uuid,return_shipment_id uuid,station_id uuid,package_code text);
   CREATE TABLE hub_marketplace_listings(marketplace_product_id uuid PRIMARY KEY,custody_id uuid,business_product_id uuid,offer_id uuid,plan_id uuid,lot text);
   CREATE TABLE wms_commerce_bindings(business_product_id uuid PRIMARY KEY,custody_id uuid,sku_id uuid,variant_id uuid);
   CREATE TABLE hub_commerce_sites(custody_id uuid PRIMARY KEY,origin_station_id uuid);
   CREATE TABLE logistics_shipments(id uuid PRIMARY KEY,hub_marketplace_order_id uuid,sender_user_id uuid,recipient_user_id uuid,origin_station_id uuid,dest_station_id uuid,service_type text,currency char(3),payment_mode text,status text,driver_user_id uuid,arrived_dest_at timestamptz,delivered_at timestamptz,recipient_name text,recipient_phone text,pickup_code_hash text);
   CREATE TABLE logistics_custody_events(id uuid PRIMARY KEY,shipment_id uuid,event_type text,station_id uuid,actor_user_id uuid,created_at timestamptz,note text);
   CREATE FUNCTION public.wms_lock_portal(uuid,uuid,text) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
   REVOKE ALL ON FUNCTION public.wms_lock_portal(uuid,uuid,text) FROM PUBLIC;
  `);
  const floor=sql('migrations/20261229031100_wms_floor_flows.sql'),hub=sql('migrations/20261231193017_hub_operations_authority.sql');
  const wmsLock=floor.match(/CREATE FUNCTION wms_lock_scope[\s\S]*?END \$\$;/)?.[0],siteLock=hub.match(/CREATE FUNCTION hub_ops_lock_site[\s\S]*?END \$\$;/)?.[0];
  assert(wmsLock&&siteLock);await db.query(wmsLock);await db.query(siteLock);
  await db.query('REVOKE ALL ON FUNCTION public.wms_lock_scope(uuid,text,uuid),public.hub_ops_lock_site(uuid,uuid,text) FROM PUBLIC');
  await db.query(sql('staging/wms/hub-recall-impact.sql'));await db.query(sql('staging/wms/hub-recall-impact-role.sql'));
  await db.query('GRANT USAGE ON SCHEMA public TO oxsteed_hub_operator');
  pool=new Pool({host:'127.0.0.1',port,user:'oxsteed_hub_operator',password:rolePw,database:'synthetic_recall_impact',ssl:false,max:4});
  const role=(await pool.query('SELECT current_user role,session_user login,(SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname=current_user) privileged')).rows[0];
  assert.deepEqual(role,{role:'oxsteed_hub_operator',login:'oxsteed_hub_operator',privileged:false});
  const ownerRole=(await db.query("SELECT rolcanlogin,rolsuper,rolbypassrls,rolinherit,(SELECT count(*)::int FROM pg_auth_members WHERE member=r.oid OR roleid=r.oid) memberships,has_schema_privilege(r.oid,'public','CREATE') create_schema FROM pg_roles r WHERE rolname='oxsteed_hub_recall_owner'")).rows[0];
  assert.deepEqual(ownerRole,{rolcanlogin:false,rolsuper:false,rolbypassrls:false,rolinherit:false,memberships:0,create_schema:false});
  await assert.rejects(pool.query('SELECT recipient_phone FROM logistics_shipments'),e=>e.code==='42501');
  await assert.rejects(pool.query('SELECT * FROM wms_inventory_ledger'),e=>e.code==='42501');
  await assert.rejects(pool.query('UPDATE wms_assignments SET can_review=true WHERE false'),e=>e.code==='42501');
  assert.equal((await db.query("SELECT count(*)::int n FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relkind IN('r','v','p') AND has_any_column_privilege('oxsteed_hub_recall_owner',c.oid,'UPDATE,INSERT,REFERENCES')")).rows[0].n,0);
  const actor=id(),unreviewed=id(),otherActor=id(),merchant=id(),buyer=id(),driver=id(),clerk=id(),
   site=id(),foreignSite=id(),tenant=id(),otherTenant=id(),client=id(),otherClient=id(),sku=id(),otherSku=id(),plan=id(),otherPlan=id(),lpn=id(),line=id(),made=id(),released=id(),otherLpn=id(),otherLine=id();
  const origin=id(),dest=id(),order=id(),activeOrder=id(),declaredOrder=id(),hubOrder=id(),pendingHub=id(),product=id(),businessProduct=id(),offer=id(),variant=id(),shipment=id(),wave=id(),task=id(),activeTask=id(),outLine=id(),activeLine=id(),shipCommand=id();
  await db.query("INSERT INTO users(id,country) SELECT unnest($1::uuid[]),'HT'",[[actor,unreviewed,otherActor,merchant,buyer,driver,clerk]]);
  await db.query("INSERT INTO businesses(id,user_id) VALUES(1,$1),(2,$2),(3,$3),(4,$3)",[clerk,merchant,otherActor]);
  await db.query("INSERT INTO warehouses(id,country) VALUES(1,'HT'),(2,'HT')");
  await db.query('INSERT INTO wms_tenants(id,operator_business_id) VALUES($1,1),($2,3)',[tenant,otherTenant]);
  await db.query("INSERT INTO wms_clients(id,business_id,owner_kind) VALUES($1,2,'merchant'),($2,4,'merchant')",[client,otherClient]);
  await db.query('INSERT INTO wms_custodies(id,tenant_id,client_id,warehouse_id) VALUES($1,$2,$3,1),($4,$5,$6,2)',[site,tenant,client,foreignSite,otherTenant,otherClient]);
  await db.query('INSERT INTO wms_assignments VALUES($1,$2,true),($1,$3,false),($4,$5,true)',[site,actor,unreviewed,foreignSite,otherActor]);
  await db.query('INSERT INTO hub_ops_sites VALUES($1,true,NOW()),($2,true,NOW())',[site,foreignSite]);
  await db.query('INSERT INTO wms_custody_items VALUES($1,$2,true,false),($3,$4,true,false)',[sku,site,otherSku,foreignSite]);
  await db.query("INSERT INTO wms_lpns VALUES($1,$2,'assembly_output',$3,$4),($5,$6,'assembly_output',$7,$8)",[lpn,site,plan,made,otherLpn,foreignSite,otherPlan,id()]);
  await db.query("INSERT INTO wms_receipt_lines VALUES($1,$2,$3,$4,'LOT-A',NULL,$5,10,$6,'assembly_output',$7,$8,1),($9,$10,$11,$12,'LOT-A',NULL,$13,99,$14,'assembly_output',$15,$16,2)",[line,site,sku,lpn,plan,made,tenant,client,otherLine,foreignSite,otherSku,otherLpn,otherPlan,id(),otherTenant,otherClient]);
  await db.query('INSERT INTO wms_assembly_outputs VALUES($1,$2,$3,$4);',[plan,site,lpn,made]);
  await db.query('INSERT INTO wms_assembly_quality_seals VALUES($1,$2,true)',[plan,site]);
  await db.query('INSERT INTO wms_assembly_quality_releases VALUES($1,$2,$3,$4)',[plan,site,lpn,released]);
  await db.query("INSERT INTO wms_movements(id,custody_id,lpn_id,kind) VALUES($1,$2,$3,'assembly_output'),($4,$2,$3,'assembly_qa_release')",[made,site,lpn,released]);
  await db.query("INSERT INTO wms_inventory_ledger VALUES($1,$2,$3,'assembly_output',10),($1,$2,$3,'ship',-4)",[site,line,lpn]);
  await db.query("INSERT INTO wms_line_balances VALUES($1,$2,$3,$4,'LOT-A',6,2,0,4,'stock',$5)",[line,site,lpn,sku,released]);
  await db.query("INSERT INTO wms_out_status VALUES($1,$2,'shipped',1,'PKG-A'),($3,$2,'allocated',1,NULL),($4,$2,'new',1,NULL)",[order,site,activeOrder,declaredOrder]);
  await db.query("INSERT INTO wms_out_lines VALUES($1,$2,$3,$4,4,'LOT-A',NULL),($5,$2,$6,$4,2,'LOT-A',NULL),($7,$2,$8,$4,1,'LOT-A',NULL)",[outLine,site,order,sku,activeLine,activeOrder,id(),declaredOrder]);
  await db.query('INSERT INTO wms_pick_tasks VALUES($1,$2,$3,$4,$5,$6,$7),($8,$2,$9,$10,$11,$6,$7)',[task,site,wave,order,outLine,line,lpn,activeTask,id(),activeOrder,activeLine]);
  const activeWave=(await db.query('SELECT wave_id FROM wms_pick_tasks WHERE id=$1',[activeTask])).rows[0].wave_id;
  await db.query("INSERT INTO wms_movements(id,custody_id,lpn_id,kind,task_id,dispatch_line,line_id,command_id,reserve_delta) VALUES($1,$2,$3,'reserve',$1,$4,$4,$5,4),($6,$2,$3,'reserve',$6,$4,$4,$7,2)",[task,site,lpn,line,wave,activeTask,activeWave]);
  for(const kind of ['pick','pack','stage'])await db.query('INSERT INTO wms_movements(id,custody_id,lpn_id,kind,task_id,dispatch_line,command_id) VALUES($1,$2,$3,$4,$5,$6,$7)',[id(),site,lpn,kind,task,line,id()]);
  await db.query("INSERT INTO wms_movements(id,custody_id,lpn_id,kind,task_id,dispatch_line,line_id,command_id,reserve_delta,reservation_id) VALUES($1,$2,$3,'unreserve',$4,$5,$5,$6,-4,$4)",[id(),site,lpn,task,line,shipCommand]);
  const shipEvent=id();await db.query("INSERT INTO wms_movements(id,custody_id,lpn_id,kind,task_id,dispatch_line,command_id,ship_units) VALUES($1,$2,$3,'ship',$4,$5,$6,4)",[shipEvent,site,lpn,task,line,shipCommand]);
  await db.query("INSERT INTO wms_out_steps VALUES($1,$2,'shipped',$3)",[order,site,shipCommand]);
  await db.query('INSERT INTO wms_commerce_bindings VALUES($1,$2,$3,$4)',[businessProduct,site,sku,variant]);
  await db.query("INSERT INTO hub_marketplace_listings VALUES($1,$2,$3,$4,$5,'LOT-A')",[product,site,businessProduct,offer,plan]);
  await db.query("INSERT INTO hub_marketplace_orders VALUES($1,$2,$3,2,$4,'HTG',$5,$6,4,'collected',$7,NULL,$8,'PKG-A'),($9,NULL,$3,2,$4,'HTG',$5,$6,2,'requested',NULL,NULL,$8,NULL)",[hubOrder,order,site,buyer,product,offer,shipment,dest,pendingHub]);
  await db.query("INSERT INTO wms_commerce_order_holds VALUES($1,$2,$3,$4,$5,$6,'LOT-A',NULL,$7,4)",[order,site,hubOrder,businessProduct,sku,variant,offer]);
  await db.query('INSERT INTO hub_commerce_sites VALUES($1,$2)',[site,origin]);
  await db.query("INSERT INTO logistics_shipments VALUES($1,$2,$3,$4,$5,$6,'station_station','HTG','credit_escrow','delivered',$7,NOW(),NOW(),'SYNTHETIC SECRET CUSTOMER','SYNTHETIC PRIVATE PHONE','SYNTHETIC PIN HASH')",[shipment,hubOrder,merchant,buyer,origin,dest,driver]);
  for(const [i,k,st,who] of [[1,'intake',origin,clerk],[2,'driver_accepted',origin,driver],[3,'dispatched',origin,driver],[4,'handoff_pending',dest,driver],[5,'arrived_dest',dest,clerk],[6,'delivered',dest,clerk]])
   await db.query("INSERT INTO logistics_custody_events VALUES($1,$2,$3,$4,$5,NOW()+make_interval(secs=>$6),'SYNTHETIC PRIVATE NOTE')",[id(),shipment,k,st,who,i]);
  const a=userId=>({userId,country:'HT'}),input={skuId:sku,lot:'LOT-A'};
  let impact=(who=actor,where=site,v=input)=>svc.testOnly.readImpact(pool,a(who),where,v);
  assert.throws(()=>svc.impact(pool,a(actor),site,input),e=>e.code==='hub_recall_pending');
  if(process.argv.includes('--mounted')){
   // Actual existing Hub Express router and literal-OFF service first,
   // then exact local source compiled ON inside this fixture process only.
   const express=require('express'),routefile=path.join(root,'routes/hubOperations.js'),pass=(_q,_s,next)=>next();
   let selected=svc;const mountLoad=Module._load;
   Module._load=function(request,parent,...rest){
    if(parent?.filename===routefile){
     if(request==='../middleware/auth')return {requireAuth:(req,_res,next)=>{req.user={id:req.get('x-fixture-actor')};next();}};
     if(request==='../middleware/rejectImpersonated')return {rejectImpersonated:pass};
     if(request==='../middleware/requireLogisticsAccess')return {requireLogisticsCapability:()=>pass,requireCountryOnFile:()=>(req,_res,next)=>{req.buyerCountry='HT';next();}};
     if(request==='../middleware/rateLimiter')return {strictLimiter:pass,authenticatedReadLimiter:pass};
     if(request==='../services/hubOperationsGate')return {requireHubOperations:pass};
     if(request==='../services/hubOperationsService')return {};
     if(request==='../services/hubRecallService')return {impact:(...args)=>selected.impact(...args)};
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
   httpServer=app.listen(0,'127.0.0.1');await new Promise((r,j)=>{httpServer.once('listening',r);httpServer.once('error',j);});
   const base='http://127.0.0.1:'+httpServer.address().port+'/hub/';
   const call=async(who,where,v,mode='operator')=>{
    const r=await fetch(base+mode+'/'+where+'/recall-impact',{method:'POST',headers:{'content-type':'application/json','x-fixture-actor':who},body:JSON.stringify(v)});
    if(r.status===404&&mode==='merchant')throw Object.assign(new Error('Synthetic route absent'),{status:404});
    const body=await r.json();if(!r.ok)throw Object.assign(new Error('Synthetic route refused'),{status:r.status,code:body.code});return body.data;
   };
   await assert.rejects(call(actor,site,input),e=>e.code==='hub_recall_pending'&&e.status===503);
   await assert.rejects(call(actor,site,input,'merchant'),e=>e.status===404);
   const src=fs.readFileSync(servicefile,'utf8'),literal='const RECALL_IMPACT_ACTIVE=false;';
   assert.equal(src.split(literal).length,2);
   const fixture=new Module(servicefile,module);fixture.filename=servicefile;fixture.paths=module.paths;
   fixture._compile(src.replace(literal,'const RECALL_IMPACT_ACTIVE=true;'),servicefile);selected=fixture.exports;
   impact=(who=actor,where=site,v=input)=>call(who,where,v);
  }
  await assert.rejects(impact(otherActor),e=>e.code==='hub_scope');
  await assert.rejects(impact(unreviewed),e=>e.code==='hub_scope');
  await assert.rejects(impact(actor,foreignSite),e=>e.code==='hub_scope');
  await assert.rejects(impact(actor,site,{skuId:otherSku,lot:'LOT-A'}),e=>e.code==='hub_scope');
  await assert.rejects(impact(actor,site,{skuId:sku,lot:'lot-a'}),e=>e.code==='hub_recall_lot');
  const before=await impact();
  assert.deepEqual(before.inventory,{producedUnits:'10',onHandUnits:'6',reservedUnits:'2',availableUnits:'4',shippedUnits:'4',bucket:'stock',otherBookChanges:0,untracedDeltaUnits:'0'});
  assert.equal(before.orders.length,4);assert.equal(before.orders.find(o=>o.hubOrderId===hubOrder).custodyEvidence,'verified_prefix');
  assert.equal(before.orders.find(o=>o.hubOrderId===pendingHub).wmsOrderId,null);
  assert.equal(before.orders.find(o=>o.wmsOrderId===activeOrder).activeReservedUnits,'2');
  assert.equal(before.physicalHoldObserved,false);assert.equal(before.contactReviewRequired,true);assert.equal(before.contactAuthorized,false);assert.equal(before.closureAllowed,false);
  for(const secret of [merchant,buyer,driver,clerk,foreignSite,otherSku,'SYNTHETIC SECRET CUSTOMER','SYNTHETIC PRIVATE PHONE','SYNTHETIC PIN HASH','SYNTHETIC PRIVATE NOTE','PKG-A'])assert(!JSON.stringify(before).includes(secret));
  // Current scope and review locks stay held during this caller transaction,
  // but parcel status is a point-in-time snapshot and not a closure promise.
  const observation=await pool.connect();
  try{
   await observation.query('BEGIN');
   const snapshot=(await observation.query('SELECT public.hub_recall_impact($1,$2,$3,$4) data',[site,actor,sku,'LOT-A'])).rows[0].data;
   await db.query('BEGIN');
   await assert.rejects(db.query('SELECT id FROM wms_custodies WHERE id=$1 FOR UPDATE NOWAIT',[site]),e=>e.code==='55P03');await db.query('ROLLBACK');
   await db.query('BEGIN');await assert.rejects(db.query('SELECT user_id FROM wms_assignments WHERE custody_id=$1 AND user_id=$2 FOR UPDATE NOWAIT',[site,actor]),e=>e.code==='55P03');await db.query('ROLLBACK');
   await db.query("UPDATE logistics_shipments SET status='exception' WHERE id=$1",[shipment]);
   assert.equal(snapshot.orders.find(o=>o.hubOrderId===hubOrder).custodyEvidence,'verified_prefix');
   await observation.query('COMMIT');
  }finally{observation.release();}
  assert.equal((await impact()).orders.find(o=>o.hubOrderId===hubOrder).custodyEvidence,'review_required');
  await db.query("UPDATE logistics_shipments SET status='delivered' WHERE id=$1",[shipment]);
  const extraEvent=id();await db.query("INSERT INTO logistics_custody_events VALUES($1,$2,'delivered',$3,$4,NOW()+interval '10s','synthetic duplicate')",[extraEvent,shipment,dest,clerk]);
  const duplicate=await impact();assert.equal(duplicate.orders.find(o=>o.hubOrderId===hubOrder).custodyEvidence,'review_required');assert(duplicate.blockers.includes('custody_or_return_review'));assert.equal(duplicate.closureAllowed,false);
  await db.query('DELETE FROM logistics_custody_events WHERE id=$1',[extraEvent]);
  await db.query('UPDATE logistics_shipments SET dest_station_id=$2 WHERE id=$1',[shipment,origin]);
  await assert.rejects(impact(),e=>e.code==='hub_recall_evidence');await db.query('UPDATE logistics_shipments SET dest_station_id=$2 WHERE id=$1',[shipment,dest]);
  await db.query('UPDATE wms_movements SET ship_units=3 WHERE id=$1',[shipEvent]);
  await assert.rejects(impact(),e=>e.code==='hub_recall_evidence');await db.query('UPDATE wms_movements SET ship_units=4 WHERE id=$1',[shipEvent]);
  await db.query('UPDATE wms_assembly_quality_seals SET passed=false WHERE plan_id=$1',[plan]);await assert.rejects(impact(),e=>e.code==='hub_recall_evidence');await db.query('UPDATE wms_assembly_quality_seals SET passed=true WHERE plan_id=$1',[plan]);
  const ambiguous=id();await db.query("INSERT INTO wms_receipt_lines VALUES($1,$2,$3,$4,'LOT-A',NULL,$5,1,$6,'assembly_output',$7,$8,1)",[ambiguous,site,sku,lpn,plan,made,tenant,client]);
  await assert.rejects(impact(),e=>e.code==='hub_recall_evidence');await db.query('DELETE FROM wms_receipt_lines WHERE id=$1',[ambiguous]);
  // Existing physical hold observation is not a recall closure: cancel the
  // open reservation in synthetic evidence and place remaining lot in QA.
  await db.query("INSERT INTO wms_movements(id,custody_id,lpn_id,kind,task_id,dispatch_line,line_id,command_id,reserve_delta,reservation_id) VALUES($1,$2,$3,'unreserve',$4,$5,$5,$6,-2,$4)",[id(),site,lpn,activeTask,line,id()]);
  await db.query("UPDATE wms_out_status SET state='cancelled' WHERE id=ANY($1::uuid[])",[[activeOrder,declaredOrder]]);
  await db.query("UPDATE hub_marketplace_orders SET state='cancelled' WHERE id=$1",[pendingHub]);
  const held=id();await db.query("INSERT INTO wms_movements(id,custody_id,lpn_id,kind) VALUES($1,$2,$3,'hold')",[held,site,lpn]);
  await db.query("UPDATE wms_line_balances SET reserved=0,available=0,bucket='quarantine',position_event=$2 WHERE line_id=$1",[line,held]);
  const containment=await impact();assert.equal(containment.physicalHoldObserved,true);assert.equal(containment.contactReviewRequired,true);assert.equal(containment.closureAllowed,false);
  await db.query("INSERT INTO wms_inventory_ledger VALUES($1,$2,$3,'assembly_issue',-1)",[site,line,lpn]);
  await db.query('UPDATE wms_line_balances SET on_hand=5 WHERE line_id=$1',[line]);
  const lineage=await impact();assert(lineage.blockers.includes('downstream_or_adjusted_lineage_review'));assert.equal(lineage.closureAllowed,false);
  const {rows:[state]}=await db.query('SELECT count(*)::int events FROM wms_movements');assert(state.events>0);
  const priorCount=state.events;await impact();assert.equal((await db.query('SELECT count(*)::int events FROM wms_movements')).rows[0].events,priorCount);
  console.log('PASS W07 native restricted exact lot projection: actual custody/assignment locks, one released output, stock/hold/shipped/order/parcel evidence, foreign/ambiguous/tamper/duplicate denial, no contact or closure/stock mutation');
 }finally{
  if(httpServer)await new Promise(r=>httpServer.close(r));if(pool)await pool.end().catch(()=>{});
  for(const c of clients.reverse())await c.end().catch(()=>{});
  if(started){try{command('pg_ctl',['-D',data,'-m','fast','-w','stop']);stopped=true;}catch{process.exitCode=1;}}
  if(!started||stopped)fs.rmSync(dir,{recursive:true,force:true});
 }
}
main().catch(e=>{console.error('Synthetic recall impact failed:',e.code||e.name,e.message);process.exitCode=1;});
