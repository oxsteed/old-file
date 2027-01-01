'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),{Pool}=require('pg'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto');
const bin=fs.realpathSync(process.env.PG16_BIN_DIR||'');a.match(cp.execFileSync(path.join(bin,'postgres'),['--version'],{encoding:'utf8'}),/^postgres \(PostgreSQL\) 16\./);
a.equal(process.env.NODE_ENV,'test');a.notEqual(process.getuid(),0);
const id=crypto.randomUUID;
test('native restricted original allocation/lot and accepted reverse receipt, exact disposition and independent review without inventory/refund authority',async t=>{
 const root=fs.realpathSync(fs.mkdtempSync('/tmp/ox-return-evidence-')),data=path.join(root,'db'),port=crypto.randomInt(54000,59000);
 fs.chmodSync(root,0o700); const run=(n,args)=>cp.execFileSync(path.join(bin,n),args,{env:{PATH:bin+':/usr/bin:/bin',HOME:root,LC_ALL:'C'},encoding:'utf8',timeout:30000,stdio:['ignore','pipe','pipe']});
 let started=false;const pools=[];t.after(async()=>{await Promise.all(pools.map(p=>p.end()));if(started)run('pg_ctl',['-D',data,'-m','fast','-w','stop']);fs.rmSync(root,{recursive:true,force:true});});
 run('initdb',['-D',data,'-U','synthetic','-A','trust','--no-locale']);started=true;
 run('pg_ctl',['-D',data,'-l',path.join(root,'log'),'-o',`-h '' -k ${root} -p ${port} -c shared_buffers=16MB -c unix_socket_permissions=0700`,'-w','start']);
 const connect=user=>{const p=new Pool({host:root,port,user,database:'postgres',max:2,ssl:false,statement_timeout:5000});pools.push(p);return p;};
 const owner=connect('synthetic'),sql=(q,args)=>owner.query(q,args);
 a.equal((await sql("SELECT current_setting('data_directory') d,inet_server_addr() ip")).rows[0].d,data);
 // Minimal exact column projections: NOT a complete canonical production
 // migration/receipt/dispatch replay. Actual scope lock definitions are
 // extracted verbatim from canonical migration source; other rows are
 // synthetic historical provenance examples and negative tamper fixtures.
 await sql(`
 CREATE TABLE users(id uuid PRIMARY KEY,role text,country text,is_active boolean DEFAULT true,deleted_at timestamptz,is_banned boolean DEFAULT false,is_restricted boolean DEFAULT false,is_suspended boolean DEFAULT false);
 CREATE TABLE businesses(id integer PRIMARY KEY,user_id uuid,is_active boolean DEFAULT true,deleted_at timestamptz);
 CREATE TABLE warehouses(id integer PRIMARY KEY,country text,is_active boolean DEFAULT true);
 CREATE TABLE wms_tenants(id uuid PRIMARY KEY,operator_business_id integer,active boolean DEFAULT true);
 CREATE TABLE wms_clients(id uuid PRIMARY KEY,tenant_id uuid,business_id integer,active boolean DEFAULT true);
 CREATE TABLE wms_custodies(id uuid PRIMARY KEY,tenant_id uuid,client_id uuid,warehouse_id integer,active boolean DEFAULT true);
 CREATE TABLE wms_assignments(custody_id uuid,user_id uuid,can_review boolean,PRIMARY KEY(custody_id,user_id));
 CREATE TABLE hub_ops_sites(custody_id uuid PRIMARY KEY,enabled boolean,approved_at timestamptz);
 CREATE TABLE hub_commerce_sites(custody_id uuid PRIMARY KEY,origin_station_id uuid,enabled boolean,approved_at timestamptz);
 CREATE TABLE credit_stations(id uuid PRIMARY KEY,owner_user_id uuid);
 CREATE TABLE hub_marketplace_orders(id uuid PRIMARY KEY,custody_id uuid,buyer_user_id uuid,seller_business_id integer,marketplace_product_id uuid,offer_id uuid,station_id uuid,quantity integer,unit_minor bigint,tax_minor bigint,total_minor bigint,shipping_minor bigint,currency_code text,state text,wms_order_id uuid,shipment_id uuid,return_shipment_id uuid,canonical_marketplace_order_id bigint,package_code text);
 CREATE TABLE hub_marketplace_disputes(order_id uuid PRIMARY KEY,buyer_user_id uuid,reason_code text,state text,reviewed_by uuid,reviewed_at timestamptz,refund_approved_by uuid);
 CREATE TABLE marketplace_orders(id bigint PRIMARY KEY,hub_marketplace_order_id uuid,customer_id uuid,status text,payment_method text,currency_code text,fulfillment_method text,shipping_cents bigint,subtotal_cents bigint,tax_cents bigint,total_cents bigint);
 CREATE TABLE marketplace_order_items(order_id bigint,product_id uuid,quantity integer,unit_price_cents bigint,total_price_cents bigint);
 CREATE TABLE logistics_shipments(id uuid PRIMARY KEY,hub_marketplace_order_id uuid,hub_marketplace_return_order_id uuid,sender_user_id uuid,recipient_user_id uuid,origin_station_id uuid,dest_station_id uuid,status text,service_type text,payment_mode text,escrow_state text,currency text,declared_value_minor bigint,sender_paid_minor bigint,total_minor bigint,delivered_at timestamptz,arrived_dest_at timestamptz,pending_handoff text,driver_user_id uuid);
 CREATE TABLE logistics_custody_events(id uuid PRIMARY KEY,shipment_id uuid,event_type text,actor_user_id uuid,station_id uuid,created_at timestamptz);
 CREATE TABLE hub_marketplace_listings(marketplace_product_id uuid PRIMARY KEY,custody_id uuid,business_product_id uuid,offer_id uuid,plan_id uuid,lot text);
 CREATE TABLE wms_commerce_order_holds(order_id uuid PRIMARY KEY,custody_id uuid,business_product_id uuid,variant_id uuid,sku_id uuid,offer_id uuid,request_id uuid,units bigint,lot text,serial text);
 CREATE TABLE wms_commerce_bindings(business_product_id uuid PRIMARY KEY,custody_id uuid,sku_id uuid,variant_id uuid);
 CREATE TABLE wms_out_status(id uuid PRIMARY KEY,custody_id uuid,state text,package_code text,line_count integer);
 CREATE TABLE wms_out_lines(id uuid PRIMARY KEY,custody_id uuid,order_id uuid,sku_id uuid,units bigint,lot text,serial text);
 CREATE TABLE wms_out_steps(order_id uuid,custody_id uuid,command_id uuid,phase text,PRIMARY KEY(order_id,phase));
 CREATE TABLE hub_marketplace_dispatch_permits(id uuid PRIMARY KEY,order_id uuid,custody_id uuid,actor_id uuid,action text,fingerprint bytea);
 CREATE TABLE wms_operations(id uuid PRIMARY KEY,custody_id uuid,actor_id uuid,kind text,fingerprint bytea);
 CREATE TABLE wms_assembly_quality_releases(plan_id uuid PRIMARY KEY,custody_id uuid,lpn_id uuid,operation_id uuid);
 CREATE TABLE wms_pick_tasks(id uuid PRIMARY KEY,custody_id uuid,order_id uuid,order_line uuid,receipt_line uuid,lpn_id uuid);
 CREATE TABLE wms_receipt_lines(id uuid PRIMARY KEY,custody_id uuid,tenant_id uuid,client_id uuid,warehouse_id integer,lpn_id uuid,sku_id uuid,lot text,serial text,expires_on date,assembly_plan_id uuid);
 CREATE TABLE wms_movements(id uuid PRIMARY KEY,custody_id uuid,lpn_id uuid,kind text,line_id uuid,reserve_delta bigint,task_id uuid,command_id uuid,dispatch_line uuid,ship_units bigint);
 CREATE TABLE wms_line_balances(line_id uuid PRIMARY KEY,on_hand bigint,available bigint);
 CREATE TABLE hub_financial_orders(order_id uuid PRIMARY KEY,state text,total_minor bigint);
 REVOKE CREATE ON SCHEMA public FROM PUBLIC;`);
 const at=(file,begin,end)=>{const s=fs.readFileSync(path.join(__dirname,'../../migrations',file),'utf8');return s.slice(s.indexOf(begin),s.indexOf(end));};
 await sql(at('20261229031100_wms_floor_flows.sql','CREATE FUNCTION wms_lock_scope','CREATE FUNCTION wms_lock_variant'));
 await sql(at('20261231193017_hub_operations_authority.sql','CREATE FUNCTION hub_ops_lock_site','CREATE FUNCTION hub_ops_job_assignment'));
 await sql(fs.readFileSync(path.join(__dirname,'proof.sql'),'utf8'));
 const [site,foreign,tenant,client,operator,reviewer,buyer,merchant,admin,other,driver1,driver2,clerk1,clerk2,origin,dest,order,marketProduct,product,offer,variant,sku,plan,lpn,worder,oline,task,receipt,shipmove,shipcmd,forward,reverse]=Array.from({length:32},id);
 const fp=crypto.randomBytes(32);
 for(const actor of [operator,reviewer,buyer,merchant,admin,other,driver1,driver2,clerk1,clerk2])await sql("INSERT INTO users(id,role,country) VALUES($1,'customer','HT')",[actor]);
 await sql("INSERT INTO businesses(id,user_id) VALUES(1,$1),(2,$2)",[operator,merchant]);
 await sql("INSERT INTO warehouses(id,country) VALUES(1,'HT')");
 await sql("INSERT INTO wms_tenants(id,operator_business_id) VALUES($1,1)",[tenant]);
 await sql("INSERT INTO wms_clients(id,tenant_id,business_id) VALUES($1,$2,2)",[client,tenant]);
 await sql("INSERT INTO wms_custodies(id,tenant_id,client_id,warehouse_id) VALUES($1,$2,$3,1),($4,$2,$3,1)",[site,tenant,client,foreign]);
 await sql("INSERT INTO wms_assignments VALUES($1,$2,true),($1,$3,true),($4,$5,true)",[site,operator,reviewer,foreign,other]);
 await sql("INSERT INTO hub_ops_sites VALUES($1,true,now()),($2,true,now())",[site,foreign]);
 await sql("INSERT INTO hub_commerce_sites VALUES($1,$2,true,now())",[site,origin]);
 await sql("INSERT INTO credit_stations VALUES($1,$2),($3,$4)",[origin,clerk2,dest,clerk1]);
 await sql("INSERT INTO hub_marketplace_orders VALUES($1,$2,$3,2,$4,$5,$6,4,100,10,410,0,'HTG','return_received',$7,$8,$9,1,'BOX1')",[order,site,buyer,marketProduct,offer,dest,worder,forward,reverse]);
 await sql("INSERT INTO hub_marketplace_disputes VALUES($1,$2,'damaged','return_authorized',$3,now(),NULL)",[order,buyer,admin]);
 await sql("INSERT INTO marketplace_orders VALUES(1,$1,$2,'completed','hub_credit_hold','HTG','pickup',0,400,10,410)",[order,buyer]);
 await sql("INSERT INTO marketplace_order_items VALUES(1,$1,4,100,400)",[marketProduct]);
 for(const [sh,f,r,sender,receiver,from,to,driver,clerk,day] of [[forward,order,null,merchant,buyer,origin,dest,driver1,clerk1,1],[reverse,null,order,buyer,merchant,dest,origin,driver2,clerk2,2]]){
  await sql("INSERT INTO logistics_shipments VALUES($1,$2,$3,$4,$5,$6,$7,'delivered','station_station','credit_escrow','released','HTG',410,20,20,to_timestamp($8),to_timestamp($8-1),NULL,$9)",[sh,f,r,sender,receiver,from,to,day*100,driver]);
  for(const [j,[kind,station,actor]] of [['intake',from,operator],['driver_accepted',from,driver],['dispatched',from,operator],['handoff_pending',to,driver],['arrived_dest',to,clerk],['delivered',to,clerk]].entries())
   await sql('INSERT INTO logistics_custody_events VALUES($1,$2,$3,$4,$5,to_timestamp($6))',[id(),sh,kind,actor,station,day*100+j]);
 }
 await sql("INSERT INTO hub_marketplace_listings VALUES($1,$2,$3,$4,$5,'LOT-A')",[marketProduct,site,product,offer,plan]);
 await sql("INSERT INTO wms_commerce_order_holds VALUES($1,$2,$3,$4,$5,$6,$7,4,'LOT-A',NULL)",[worder,site,product,variant,sku,offer,order]);
 await sql("INSERT INTO wms_commerce_bindings VALUES($1,$2,$3,$4)",[product,site,sku,variant]);
 await sql("INSERT INTO wms_out_status VALUES($1,$2,'shipped','BOX1',1)",[worder,site]);
 await sql("INSERT INTO wms_out_lines VALUES($1,$2,$3,$4,4,'LOT-A',NULL)",[oline,site,worder,sku]);
 await sql("INSERT INTO wms_out_steps VALUES($1,$2,$3,'shipped')",[worder,site,shipcmd]);
 await sql("INSERT INTO hub_marketplace_dispatch_permits VALUES($1,$2,$3,$4,'ship',$5)",[shipcmd,order,site,operator,fp]);
 await sql("INSERT INTO wms_operations VALUES($1,$2,$3,'out_ship',$4)",[shipcmd,site,operator,fp]);
 await sql("INSERT INTO wms_assembly_quality_releases VALUES($1,$2,$3,$4)",[plan,site,lpn,id()]);
 await sql("INSERT INTO wms_pick_tasks VALUES($1,$2,$3,$4,$5,$6)",[task,site,worder,oline,receipt,lpn]);
 await sql("INSERT INTO wms_receipt_lines VALUES($1,$2,$3,$4,1,$5,$6,'LOT-A',NULL,NULL,$7)",[receipt,site,tenant,client,lpn,sku,plan]);
 await sql("INSERT INTO wms_movements VALUES($1,$2,$3,'reserve',$4,4,$1,$5,$4,NULL),($6,$2,$3,'ship',NULL,0,$1,$5,$4,4)",[task,site,lpn,receipt,shipcmd,shipmove]);
 await sql("INSERT INTO wms_line_balances VALUES($1,98,98)",[receipt]);
 await sql("INSERT INTO hub_financial_orders VALUES($1,'captured',410)",[order]);
 const roles=['re_inspect','re_review','re_same','re_foreign','re_buyer'];
 for(const n of roles)await sql('CREATE ROLE '+n+' LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB NOINHERIT NOREPLICATION NOBYPASSRLS');
 await sql('GRANT USAGE ON SCHEMA return_evidence TO '+roles.join(','));
 await sql('GRANT EXECUTE ON FUNCTION return_evidence.inspect(uuid,uuid,uuid,jsonb,boolean),return_evidence.review(uuid,uuid,uuid,text,boolean) TO '+roles.join(','));
 await sql('INSERT INTO return_evidence.enrollments VALUES($1,true),($2,true)',[site,foreign]);
 for(const [role,actor,custody,mode] of [[roles[0],operator,site,'inspect'],[roles[1],reviewer,site,'review'],[roles[2],operator,site,'review'],[roles[3],other,foreign,'inspect'],[roles[4],buyer,site,'inspect']])
  await sql('INSERT INTO return_evidence.principals VALUES($1,$2,$3,$4)',[role,actor,custody,mode]);
 const [inspect,review,same,alien,buyerRole]=roles.map(connect);
 const manifest=[{task,candidate:2,quarantine:1,missing:1,candidateLot:'LOT-A',candidateSerial:null}],request=id(),decision=id();
 const inspectCall=(db=inspect,m=manifest,k=request,where=site)=>db.query('SELECT return_evidence.inspect($1,$2,$3,$4::jsonb,true) AS data',[where,order,k,JSON.stringify(m)]).then(x=>x.rows[0].data);
 const reviewCall=(db=review,k=decision,d='candidate_review')=>db.query('SELECT return_evidence.review($1,$2,$3,$4,true) AS data',[site,order,k,d]).then(x=>x.rows[0].data);
 const refuse=p=>a.rejects(p,/return evidence refused|permission denied/);
 const inventory=async()=>(await sql("SELECT jsonb_build_object('stock',(SELECT jsonb_agg(to_jsonb(b) ORDER BY line_id) FROM wms_line_balances b),'movements',(SELECT jsonb_agg(to_jsonb(m) ORDER BY id) FROM wms_movements m),'finance',(SELECT jsonb_agg(to_jsonb(f) ORDER BY order_id) FROM hub_financial_orders f),'order',(SELECT jsonb_agg(to_jsonb(o) ORDER BY id) FROM hub_marketplace_orders o)) AS data")).rows[0].data;
 const snapshot=await inventory();
 a.equal(require('./proof.cjs').ENABLED,false);a.throws(()=>require('./proof.cjs').create(),{code:'return_evidence_unavailable'});
 await refuse(reviewCall());await refuse(inspectCall(alien));await refuse(inspectCall(buyerRole));await refuse(inspectCall(review));
 await refuse(inspectCall(inspect,[{...manifest[0],task:id()}]));await refuse(inspectCall(inspect,[{...manifest[0],candidateLot:'WRONG'}]));
 await refuse(inspectCall(inspect,[{...manifest[0],candidateSerial:'UNBOUND'}]));await refuse(inspectCall(inspect,[{...manifest[0],candidate:3}]));
 await refuse(inspectCall(inspect,[{...manifest[0],candidate:1.5,quarantine:1.5}]));
 await refuse(inspectCall(inspect,[manifest[0],manifest[0]]));
 await sql("UPDATE logistics_shipments SET status='at_dest_station' WHERE id=$1",[reverse]);await refuse(inspectCall());await sql("UPDATE logistics_shipments SET status='delivered' WHERE id=$1",[reverse]);
 await sql("UPDATE logistics_custody_events SET actor_user_id=$2 WHERE shipment_id=$1 AND event_type='delivered'",[reverse,driver2]);await refuse(inspectCall());
 await sql("UPDATE logistics_custody_events SET actor_user_id=$2 WHERE shipment_id=$1 AND event_type='delivered'",[reverse,clerk2]);
 await sql("UPDATE wms_movements SET ship_units=3 WHERE id=$1",[shipmove]);await refuse(inspectCall());await sql("UPDATE wms_movements SET ship_units=4 WHERE id=$1",[shipmove]);
 await sql("UPDATE wms_receipt_lines SET lot='WRONG' WHERE id=$1",[receipt]);await refuse(inspectCall());await sql("UPDATE wms_receipt_lines SET lot='LOT-A' WHERE id=$1",[receipt]);
 const additional=id();
 await sql("INSERT INTO wms_movements VALUES($1,$2,$3,'ship',NULL,0,$4,$5,$6,1)",[additional,site,lpn,task,shipcmd,receipt]);
 await refuse(inspectCall());await sql('DELETE FROM wms_movements WHERE id=$1',[additional]);
 await sql("UPDATE hub_marketplace_disputes SET reason_code='wrong_item' WHERE order_id=$1",[order]);await refuse(inspectCall());await sql("UPDATE hub_marketplace_disputes SET reason_code='damaged' WHERE order_id=$1",[order]);
 // Serialized candidate matching is independently tested against the exact
 // native manifest validator; complete canonical serialized sale/return is
 // not supplied as historical source in this fixture.
 const serializedSource={reason:'damaged',allocations:[{task,lot:'LOT-A',serial:'SERIAL-1',units:1}]};
 const serializedManifest=[{task,candidate:1,quarantine:0,missing:0,candidateLot:'LOT-A',candidateSerial:'SERIAL-1'}];
 const validate=(m)=>sql('SELECT return_evidence.validate_manifest($1::jsonb,$2::jsonb) AS v',[JSON.stringify(serializedSource),JSON.stringify(m)]);
 a.deepEqual((await validate(serializedManifest)).rows[0].v,serializedManifest);
 await refuse(validate([{...serializedManifest[0],candidateSerial:'OTHER'}]));
 const race=await Promise.all([inspectCall(),inspectCall()]);a.deepEqual(race.map(v=>v.replayed).sort(),[false,true]);
 for(const v of race)a.deepEqual(v.inventoryAuthority,false);
 await refuse(inspectCall(inspect,[{...manifest[0],candidate:1,quarantine:2}]));await refuse(inspectCall(inspect,manifest,id()));
 await refuse(reviewCall(same));await refuse(reviewCall(inspect));
 await sql("UPDATE wms_movements SET ship_units=3 WHERE id=$1",[shipmove]);await refuse(reviewCall());await sql("UPDATE wms_movements SET ship_units=4 WHERE id=$1",[shipmove]);
 await sql("UPDATE wms_assignments SET can_review=false WHERE custody_id=$1 AND user_id=$2",[site,reviewer]);await refuse(reviewCall());await sql("UPDATE wms_assignments SET can_review=true WHERE custody_id=$1 AND user_id=$2",[site,reviewer]);
 const reviewed=await Promise.all([reviewCall(),reviewCall()]);a.deepEqual(reviewed.map(v=>v.replayed).sort(),[false,true]);a.equal(reviewed[0].inventoryAuthority,false);a.equal(reviewed[0].settlementAuthority,false);
 await refuse(reviewCall(review,decision,'hold_all'));await refuse(reviewCall(review,id()));
 await refuse(review.query('SELECT * FROM return_evidence.inspections'));await refuse(inspect.query("UPDATE wms_line_balances SET available=100"));await refuse(review.query("UPDATE hub_financial_orders SET state='refunded'"));
 a.deepEqual(await inventory(),snapshot);
 a.deepEqual((await sql("SELECT count(*)::int inspections,(SELECT count(*)::int FROM return_evidence.reviews) reviews FROM return_evidence.inspections")).rows[0],{inspections:1,reviews:1});
 a.equal((await sql("SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE n.nspname='return_evidence' AND a.grantee=0 AND a.privilege_type='EXECUTE'")).rows[0].n,0);
});
