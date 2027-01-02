'use strict';
// Disposable PostgreSQL 16 proof of exact staged latest-balance replacement
// and unprivileged movement guard. Synthetic projected schema, not full WMS,
// sensor certification, launch authority or production account/stock.
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net'),Module=require('node:module');
const {execFileSync}=require('node:child_process'),{randomBytes}=require('node:crypto'),{Client}=require('pg');
const root=fs.realpathSync(path.join(__dirname,'..')),guard=path.join(root,'services/parcelColdChainContainment.js');
const off=require(guard);assert.equal(off.COLD_CONTAINMENT_ACTIVE,false);
assert.equal(off.blocked({service_type:'cold_chain',cold_chain:true}),false);
const src=fs.readFileSync(guard,'utf8'),active=new Module(guard,module);
assert.equal(src.split('const COLD_CONTAINMENT_ACTIVE=false;').length,2);
active.filename=guard;active.paths=module.paths;active._compile(src.replace('const COLD_CONTAINMENT_ACTIVE=false;','const COLD_CONTAINMENT_ACTIVE=true;'),guard);
const g=active.exports;
for(const row of [{service_type:'cold_chain',cold_chain:false},{service_type:'station_station',cold_chain:true},{service_type:'station_station',cold_chain:null},{service_type:'station_station'},{cold_chain:false},null,{service_type:'cold_chain',cold_chain:true,sensorOk:true,temperatureC:4,insulated:true}])assert.equal(g.blocked(row),true);
assert.equal(g.blocked({service_type:'station_station',cold_chain:false}),false);
assert.equal(g.bookingBlocked({serviceType:'cold_chain',coldChain:false}),true);assert.equal(g.bookingBlocked({serviceType:'station_station',coldChain:true}),true);
assert.equal(g.bookingBlocked({serviceType:'station_station',coldChain:false}),false);
const pre=process.env.PG16_BIN_DIR;
const run=(cmd,args)=>execFileSync(path.join(pre,cmd),args,{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:30000});
async function freePort(){const s=net.createServer();await new Promise((r,j)=>{s.once('error',j);s.listen(0,'127.0.0.1',r);});const p=s.address().port;await new Promise(r=>s.close(r));return p;}
async function main(){
 assert(path.isAbsolute(pre||''));assert.match(run('postgres',['--version']),/PostgreSQL\) 16\./);
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ox-cold-evidence.')),data=path.join(dir,'data'),pwfile=path.join(dir,'pw'),port=await freePort();
 fs.chmodSync(dir,0o700);const pw=randomBytes(32).toString('hex'),rpw=randomBytes(32).toString('hex');fs.writeFileSync(pwfile,pw+'\n',{mode:0o600});
 let started=false,stopped=false;const clients=[];
 async function login(user,password){const c=new Client({host:dir,port,user,password,database:'postgres',ssl:false,connectionTimeoutMillis:3000,query_timeout:10000});await c.connect();clients.push(c);return c;}
 try{
 run('initdb',['-D',data,'--username=fixture_owner','--auth=scram-sha-256','--pwfile='+pwfile,'--no-locale','--encoding=UTF8']);fs.unlinkSync(pwfile);
 started=true;run('pg_ctl',['-D',data,'-l',path.join(dir,'log'),'-o',`-h '' -p ${port} -k ${dir} -c shared_buffers=16MB -c max_connections=6 -c jit=off`,'-w','start']);
 const db=await login('fixture_owner',pw);
 await db.query(`REVOKE CREATE ON SCHEMA public FROM PUBLIC;
 CREATE ROLE fixture_floor LOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT NOCREATEDB NOCREATEROLE PASSWORD '${rpw}';
 CREATE TABLE warehouses(id int PRIMARY KEY,is_cold_storage bool,is_active bool);
 CREATE TABLE wms_lpns(id uuid PRIMARY KEY,custody_id uuid,policy_version int,receipt_id uuid);
 CREATE TABLE wms_policies(custody_id uuid,version int,cold_chain bool,min_c numeric,max_c numeric,stock_zone uuid,require_lot bool,minimum_days int,PRIMARY KEY(custody_id,version));
 CREATE TABLE wms_receipt_lines(custody_id uuid,lpn_id uuid,id uuid PRIMARY KEY,sku_id uuid,lot text,serial text,expires_on date,book_delta bigint);
 CREATE TABLE wms_lpn_positions(custody_id uuid,lpn_id uuid,bin_id uuid,position_event uuid);
 CREATE TABLE wms_bins(id uuid PRIMARY KEY,custody_id uuid,warehouse_id int,bucket text,cold_chain bool,min_c numeric,max_c numeric,fast_pick bool,zone_id uuid);
 CREATE TABLE wms_movements(id uuid PRIMARY KEY,seq bigint,custody_id uuid,lpn_id uuid,kind text,source_bin uuid,destination_bin uuid,line_id uuid,reserve_delta bigint,task_id uuid,adjustment_line uuid,adjustment_delta bigint,ship_units bigint,dispatch_line uuid,assembly_units bigint,assembly_line_id uuid,temperature_c numeric);
 CREATE TABLE hub_quality_disposition_lines(operation_id uuid,line_id uuid,units bigint);
 CREATE TABLE wms_count_status(custody_id uuid,lpn_id uuid,status text);
 GRANT USAGE ON SCHEMA public TO fixture_floor;
 GRANT SELECT ON wms_lpns,wms_policies,wms_bins TO fixture_floor;
 GRANT INSERT ON wms_movements TO fixture_floor;`);
 const ddl=fs.readFileSync(path.join(root,'staging/wms/cold-chain-containment.sql'),'utf8');
 await db.query(ddl);
 await db.query('GRANT SELECT ON wms_line_balances,wms_out_stock TO fixture_floor');
 const f=await login('fixture_floor',rpw);
 assert.deepEqual((await f.query("SELECT session_user login,inet_client_addr() IS NULL local,(SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname=current_user) priv")).rows[0],{login:'fixture_floor',local:true,priv:false});
 const id=i=>'11111111-1111-4111-8111-'+String(i).padStart(12,'0'),site=id(1),other=id(2),cold=id(3),ambient=id(4),unknown=id(5),stock=id(6),qa=id(7),rec=id(8);
 await db.query('INSERT INTO warehouses VALUES(1,true,true)');
 await db.query("INSERT INTO wms_policies VALUES($1,1,true,2,8,NULL,false,NULL),($1,2,false,NULL,NULL,NULL,false,NULL),($1,3,true,NULL,NULL,NULL,false,NULL),($2,1,false,NULL,NULL,NULL,false,NULL)",[site,other]);
 for(const [bin,bucket] of [[stock,'stock'],[qa,'quarantine'],[rec,'receiving']])await db.query('INSERT INTO wms_bins VALUES($1,$2,1,$3,true,2,8,false,NULL)',[bin,site,bucket]);
 for(const [lpn,ver,n] of [[cold,1,10],[ambient,2,20],[unknown,3,30]]){
  await db.query('INSERT INTO wms_lpns VALUES($1,$2,$3,$4)',[lpn,site,ver,id(n)]);
  await db.query('INSERT INTO wms_receipt_lines VALUES($1,$2,$3,$4,NULL,NULL,NULL,10)',[site,lpn,id(n+1),id(80)]);
  await db.query('INSERT INTO wms_lpn_positions VALUES($1,$2,$3,$4)',[site,lpn,stock,id(n)]);
  // Seed exact historical movement before containment proof without
  // weakening the trigger (receiving is allowed, no release implied).
  await db.query("INSERT INTO wms_movements(id,seq,custody_id,lpn_id,kind,destination_bin) VALUES($1,$2,$3,$4,'receive',$5)",[id(n),n,site,lpn,rec]);
 }
 assert.deepEqual((await f.query('SELECT lpn_id,on_hand::int,available::int FROM wms_line_balances ORDER BY lpn_id')).rows,[
  {lpn_id:cold,on_hand:10,available:0},{lpn_id:ambient,on_hand:10,available:10},{lpn_id:unknown,on_hand:10,available:0}]);
 assert.deepEqual((await f.query('SELECT lpn_id FROM wms_out_stock')).rows,[{lpn_id:ambient}]);
 let n=100;
 const move=(lpn,kind,target,temp=null,s=site,delta=null)=>f.query('INSERT INTO wms_movements(id,seq,custody_id,lpn_id,kind,destination_bin,temperature_c,adjustment_delta) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[id(n),n++,s,lpn,kind,target,temp,delta]);
 for(const lpn of [cold,unknown])for(const [kind,target,temp] of [['putaway',stock,4],['release',rec,4],['reserve',stock,null],['pick',stock,4],['pack',stock,4],['stage',stock,4],['ship',stock,4],['transfer',stock,4],['inspect',rec,4],['ship',stock,99],['ship',stock,null],['adjust',stock,4]])await assert.rejects(move(lpn,kind,target,temp,site,kind==='adjust'?1:null),e=>e.constraint==='wms_temperature');
 await assert.rejects(move(cold,'ship',stock,4,other));
 await move(cold,'hold',qa,99);await move(cold,'putaway',qa,99);await move(cold,'unreserve',stock);await move(ambient,'ship',stock);
 await assert.rejects(f.query("UPDATE wms_policies SET cold_chain=false"),e=>e.code==='42501');
 await assert.rejects(f.query('SELECT wms_cold_containment_guard()'),e=>e.code==='42501');
 assert.equal((await f.query('SELECT available::int FROM wms_line_balances WHERE lpn_id=$1',[cold])).rows[0].available,0);
 // Actual service methods with synthetic PostgreSQL row schema and actual
 // transaction boundaries. Unrelated payment/provider dependencies are
 // deliberately inert and any unexpected SQL fails rather than succeeding.
 await db.query(`CREATE TABLE users(id uuid PRIMARY KEY);
 CREATE TABLE logistics_parcel_config(key text PRIMARY KEY,value jsonb);
 CREATE TABLE credit_stations(id uuid PRIMARY KEY,owner_user_id uuid,name text);
 CREATE TABLE logistics_shipments(id uuid PRIMARY KEY,status text,service_type text,cold_chain bool,sender_user_id uuid,recipient_user_id uuid,driver_user_id uuid,origin_station_id uuid,dest_station_id uuid,
 pending_handoff text,pending_handoff_by uuid,pending_handoff_at timestamptz,arrived_dest_at timestamptz,updated_at timestamptz,created_at timestamptz,exception_from_status text,escrow_state text,total_minor bigint DEFAULT 0,
 price_breakdown jsonb DEFAULT '{}',currency text DEFAULT 'HTG',mail_box_id uuid,mail_delivery_route_id uuid,mail_destination_ciphertext text);
 CREATE TABLE logistics_custody_events(shipment_id uuid,event_type text,actor_user_id uuid,actor_role text,station_id uuid,note text);
 GRANT SELECT ON logistics_parcel_config,credit_stations,logistics_shipments TO fixture_floor;
 GRANT UPDATE(status,pending_handoff,pending_handoff_by,pending_handoff_at,arrived_dest_at,updated_at,exception_from_status) ON logistics_shipments TO fixture_floor;
 GRANT INSERT ON logistics_custody_events TO fixture_floor;`);
 // The actual shared shipment loader now joins the Mail recovery relation.
 // Run its exact committed migration in this disposable projected schema;
 // the cold fixture has no Mail records or split command authority.
 await db.query(fs.readFileSync(path.join(root,'migrations/20270101113040_mail_delivery_recovery.sql'),'utf8'));
 await db.query('GRANT SELECT(shipment_id,linehaul_driver_user_id,linehaul_pay_minor,last_mile_pay_minor) ON logistics_mail_driver_splits TO fixture_floor');
 const splitPrivileges=(await f.query("SELECT has_table_privilege(current_user,'logistics_mail_driver_splits','INSERT,UPDATE,DELETE') write, has_column_privilege(current_user,'logistics_mail_driver_splits','shipment_id','SELECT') AND has_column_privilege(current_user,'logistics_mail_driver_splits','linehaul_driver_user_id','SELECT') AND has_column_privilege(current_user,'logistics_mail_driver_splits','linehaul_pay_minor','SELECT') AND has_column_privilege(current_user,'logistics_mail_driver_splits','last_mile_pay_minor','SELECT') readable, has_column_privilege(current_user,'logistics_mail_driver_splits','consented_at','SELECT') extra")).rows[0];
 assert.deepEqual(splitPrivileges,{write:false,readable:true,extra:false});
 const sender=id(201),recipient=id(202),driver=id(203),origin=id(204),dest=id(205),originStation=id(206),destStation=id(207),shipment=id(208),normal=id(209),foreign=id(210);
 await db.query("INSERT INTO credit_stations VALUES($1,$2,'synthetic origin'),($3,$4,'synthetic destination')",[originStation,origin,destStation,dest]);
 await db.query("INSERT INTO logistics_shipments(id,status,service_type,cold_chain,sender_user_id,recipient_user_id,driver_user_id,origin_station_id,dest_station_id,pending_handoff,pending_handoff_by,created_at,escrow_state) VALUES($1,'in_transit','cold_chain',false,$3,$4,$5,$6,$7,'dest_receipt',$5,NOW(),'held'),($2,'in_transit','station_station',false,$3,$4,$5,$6,$7,'dest_receipt',$5,NOW(),'held')",[shipment,normal,sender,recipient,driver,originStation,destStation]);
 const servicePath=path.join(root,'services/oxsteedLogisticsService.js'),source=fs.readFileSync(servicePath,'utf8'),m=new Module(servicePath,module);m.filename=servicePath;m.paths=module.paths;
 const mailPath=path.join(root,'services/oxsteedMailDeliveryService.js'),mailModule=new Module(mailPath,module);mailModule.filename=mailPath;mailModule.paths=module.paths;
 const original=Module._load;
 class AppError extends Error{constructor(message,status,code){super(message);this.status=status;this.code=code;}}
 const withTransaction=async(pool,fn)=>{await f.query('BEGIN');try{const result=await fn(f);await f.query('COMMIT');return result;}catch(e){await f.query('ROLLBACK');throw e;}};
 // Execute the exact current non-Mail helper semantics, with any unrelated
 // Mail SQL, encryption or capability access failing the fixture.
 const denyMail=()=>{throw Error('unexpected Mail operation in cold containment fixture');};
 const plainMailHelpers={};
 for(const key of ['revealDestination','effectiveBooking','windowExpired','canRebook'])plainMailHelpers[key]=(row,...args)=>{
  assert.equal(row.mail_box_id,null);assert.equal(row.mail_delivery_route_id,null);assert.equal(row.mail_destination_ciphertext,null);
  return mailModule.exports[key](row,...args);
 };
 Module._load=function(request,parent,...rest){
  if(parent===mailModule){
   if(request==='crypto')return original.call(this,request,parent,...rest);
   if(request==='../db')return {query:denyMail,connect:denyMail};
   if(request==='../utils/transaction')return {withTransaction:denyMail};
   if(request==='../middleware/errorHandler')return {AppError};
   if(request==='../utils/encryption')return {encrypt:denyMail,decrypt:denyMail};
   if(request==='./oxsteedMailCapabilities')return {requireCapability:denyMail,getCapabilities:denyMail};
   throw Error('unexpected Mail fixture dependency '+request);
  }
  if(parent===m){
   if(request==='../db')return f;
   if(request==='../utils/transaction')return {withTransaction};
   if(request==='../middleware/errorHandler')return {AppError};
   if(request==='./parcelColdChainContainment')return g;
   if(request==='./creditCashbackService'||request==='./oxsteedMailService'||request==='./parcelClaimOutcomeGuard')return {};
   if(request==='./oxsteedMailDeliveryService')return plainMailHelpers;
   if(request==='../utils/currencyPrecision')return {minorUnitDecimals:()=>2};
   if(request==='./stationParcelReleaseFence')return {wrap:(_,fn)=>fn};
  }
  return original.call(this,request,parent,...rest);
 };
 try{mailModule._compile(fs.readFileSync(mailPath,'utf8'),mailPath);m._compile(source,servicePath);}finally{Module._load=original;}
 const svc=m.exports,call=(method,s,user)=>svc[method]({shipmentId:s,userId:user});
 await assert.rejects(svc.quote({serviceType:'cold_chain',coldChain:false}),e=>e.code===g.reason);
 await assert.rejects(call('confirmHandoff',shipment,foreign),e=>e.code==='parcel_forbidden');
 await assert.rejects(call('confirmHandoff',shipment,driver),e=>e.code==='parcel_handoff_self_confirm');
 const arrived=await call('confirmHandoff',shipment,dest);assert.equal(arrived.shipment.status,'exception');
 const held=(await db.query('SELECT status,exception_from_status,pending_handoff,escrow_state,arrived_dest_at FROM logistics_shipments WHERE id=$1',[shipment])).rows[0];
 assert.equal(held.status,'exception');assert.equal(held.exception_from_status,'at_dest_station');assert.equal(held.pending_handoff,null);assert.equal(held.escrow_state,'held');assert(held.arrived_dest_at);
 assert.deepEqual((await db.query('SELECT event_type,note FROM logistics_custody_events WHERE shipment_id=$1 ORDER BY ctid',[shipment])).rows,[{event_type:'arrived_dest',note:null},{event_type:'exception',note:g.reason},{event_type:'handoff_confirmed',note:'dest_receipt'}]);
 await assert.rejects(call('resumeException',shipment,dest),e=>e.code===g.reason);
 await assert.rejects(call('deliver',shipment,dest),e=>e.code===g.reason);
 await assert.rejects(svc.returnShipment({shipmentId:shipment,userId:dest,note:'synthetic reason'}),e=>e.code===g.reason);
 await assert.rejects(call('cancel',shipment,sender),e=>e.code===g.reason);
 assert.equal((await db.query('SELECT count(*)::int n FROM logistics_custody_events WHERE shipment_id=$1',[shipment])).rows[0].n,3);
 const normalArrival=await call('confirmHandoff',normal,dest);assert.equal(normalArrival.shipment.status,'at_dest_station');
 assert.equal((await db.query('SELECT count(*)::int n FROM logistics_mail_driver_splits')).rows[0].n,0);
 console.log('PASS actual parcel service restricted native transaction: unauthorized/self confirmation denied, contradictory cold flag destination physical custody+exception retained atomically, no delivery/resume/return/cancel or settlement, ambient normal');
 console.log('PASS native staged cold containment: real restricted LOGIN, exact latest balance/dispatch view shape, missing/unknown/in-range/out-of-range point readings never clear, wrong custody denied, physical quarantine/unreserve retained, ambient unaffected, no policy rewrite or callable guard');
 }finally{for(const c of clients.reverse())await c.end().catch(()=>{});if(started){try{run('pg_ctl',['-D',data,'-m','fast','-w','stop']);stopped=true;}catch{process.exitCode=1;}}if(!started||stopped)fs.rmSync(dir,{recursive:true,force:true});}
}
main().catch(e=>{console.error(e);process.exitCode=1});
