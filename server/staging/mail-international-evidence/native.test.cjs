'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),{Pool}=require('pg'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto');
const bin=fs.realpathSync(process.env.PG16_BIN_DIR||'');a.match(cp.execFileSync(path.join(bin,'postgres'),['--version'],{encoding:'utf8'}),/^postgres \(PostgreSQL\) 16\./);a.equal(process.env.NODE_ENV,'test');a.notEqual(process.getuid(),0);
const id=crypto.randomUUID;
test('restricted native manual prepaid and independent ordinary international container evidence, never entitlement/customs/release',async t=>{
 const root=fs.realpathSync(fs.mkdtempSync('/tmp/ox-mail-evidence-')),data=path.join(root,'db'),port=crypto.randomInt(54000,59000);
 fs.chmodSync(root,0o700);const run=(n,args)=>cp.execFileSync(path.join(bin,n),args,{env:{PATH:bin+':/usr/bin:/bin',HOME:root,LC_ALL:'C'},encoding:'utf8',timeout:30000,stdio:['ignore','pipe','pipe']});
 let started=false;const pools=[];t.after(async()=>{await Promise.all(pools.map(p=>p.end()));if(started)run('pg_ctl',['-D',data,'-m','fast','-w','stop']);fs.rmSync(root,{recursive:true,force:true});});
 run('initdb',['-D',data,'-U','synthetic','-A','trust','--no-locale']);started=true;run('pg_ctl',['-D',data,'-l',path.join(root,'log'),'-o',`-h '' -k ${root} -p ${port} -c shared_buffers=16MB -c unix_socket_permissions=0700`,'-w','start']);
 const connect=user=>{const p=new Pool({host:root,port,user,database:'postgres',max:3,ssl:false,statement_timeout:5000});pools.push(p);return p;};
 const owner=connect('synthetic'),sql=(q,args)=>owner.query(q,args);
 a.equal((await sql("SELECT current_setting('data_directory') d,inet_server_addr() ip")).rows[0].d,data);
 // Minimal synthetic projections of exact canonical source columns. No
 // actual partner, provider, customs decision, shipment or payment occurs.
 await sql(`
 CREATE TABLE users(id uuid PRIMARY KEY,role text,is_active boolean DEFAULT true,deleted_at timestamptz,is_banned boolean DEFAULT false,is_restricted boolean DEFAULT false,is_suspended boolean DEFAULT false);
 CREATE TABLE credit_stations(id uuid PRIMARY KEY,owner_user_id uuid);
 CREATE TABLE logistics_shipments(id uuid PRIMARY KEY,sender_user_id uuid,recipient_user_id uuid,origin_station_id uuid,dest_station_id uuid,driver_user_id uuid,service_type text,payment_mode text,partner_reference text,status text,escrow_state text,pending_handoff text,currency text,total_minor bigint,sender_paid_minor bigint,recipient_fee_minor bigint,recipient_fee_keys jsonb,prepaid_funded_minor bigint,prepaid_funded_at timestamptz,prepaid_funded_by uuid,prohibited_attested boolean);
 CREATE TABLE logistics_custody_events(id uuid PRIMARY KEY,shipment_id uuid,event_type text,actor_user_id uuid,actor_role text,station_id uuid,created_at timestamptz);
 CREATE TABLE logistics_escrow_entries(id uuid PRIMARY KEY,shipment_id uuid,kind text,amount_minor bigint,currency text,payee_user_id uuid,created_at timestamptz);
 CREATE TABLE oxsteed_mail_carriers(id uuid PRIMARY KEY,carrier_user_id uuid,status text,approved_at timestamptz);
 CREATE TABLE oxsteed_mail_forward_routes(id uuid PRIMARY KEY,carrier_id uuid,origin_country text,entry_station_id uuid,status text,approved_at timestamptz);
 CREATE TABLE oxsteed_mail_boxes(id uuid PRIMARY KEY,user_id uuid,station_id uuid,revision integer);
 CREATE TABLE oxsteed_mail_forward_assignments(box_id uuid PRIMARY KEY,route_id uuid,box_revision integer,revision integer);
 CREATE TABLE oxsteed_mail_forward_manifests(id uuid PRIMARY KEY,box_id uuid,customer_id uuid,route_id uuid,assignment_revision integer,box_revision integer,entry_station_id uuid,dest_station_id uuid,weight_grams integer,declared_minor bigint,base_minor bigint,weight_fee_minor bigint,insurance_minor bigint,total_minor bigint,status text,customs_status text,customs_by uuid,customs_at timestamptz,customs_reference text,shipment_id uuid,settlement_policy_id uuid,created_at timestamptz);
 CREATE TABLE oxsteed_mail_carrier_events(id uuid PRIMARY KEY,manifest_id uuid,carrier_id uuid,event_key uuid,kind text,occurred_at timestamptz,received_at timestamptz);
 CREATE TABLE oxsteed_mail_customs_events(id uuid PRIMARY KEY,manifest_id uuid,actor_id uuid,decision text,reference text,created_at timestamptz);
 CREATE TABLE oxsteed_mail_settlement_policies(id uuid PRIMARY KEY,carrier_id uuid,revision integer,mode text,enabled boolean);
 CREATE TABLE oxsteed_mail_forward_payments(id uuid PRIMARY KEY,manifest_id uuid,policy_id uuid,carrier_id uuid,payer_user_id uuid,amount_minor bigint,currency_code text,state text,provider_reference_hash bytea,collected_at timestamptz,cancelled_requested_at timestamptz,refunded_at timestamptz);
 CREATE TABLE oxsteed_mail_payment_events(id uuid PRIMARY KEY,carrier_id uuid,payment_id uuid,kind text,amount_minor bigint,currency_code text,occurred_at timestamptz,event_digest bytea);
 REVOKE CREATE ON SCHEMA public FROM PUBLIC;`);
 const proof=fs.readFileSync(path.join(__dirname,'proof.sql'),'utf8');try{await sql(proof);}catch(e){if(e.position)console.error(proof.slice(Math.max(0,Number(e.position)-120),Number(e.position)+120));throw e;}
 const [sender,recipient,clerk,clerk2,funder,reviewer,carrierActor,otherCarrier,ops,customsActor,customer2,origin,dest,barrel,carrier,route,wrongRoute,policy,box1,box2,m1,m2,p1,p2,container,seal,sealReq]=Array.from({length:27},id);
 for(const u of [sender,recipient,clerk,clerk2,carrierActor,otherCarrier,customer2])await sql("INSERT INTO users(id,role) VALUES($1,'customer')",[u]);
 for(const u of [funder,reviewer,ops,customsActor])await sql("INSERT INTO users(id,role) VALUES($1,'super_admin')",[u]);
 await sql('INSERT INTO credit_stations VALUES($1,$2),($3,$4)',[origin,clerk,dest,clerk2]);
 await sql("INSERT INTO logistics_shipments VALUES($1,$2,$3,$4,$5,NULL,'diaspora_barrel','prepaid_partner','opaque-fixture-only','dropped_off','prepaid',NULL,'USD',100,0,0,'[]',100,now(),$6,true)",[barrel,sender,recipient,origin,dest,funder]);
 await sql("INSERT INTO logistics_escrow_entries VALUES($1,$2,'prepaid_funding',80,'USD',NULL,to_timestamp(1)),($3,$2,'prepaid_funding',30,'USD',NULL,to_timestamp(3)),($4,$2,'partner_refund',10,'USD',NULL,to_timestamp(2))",[id(),barrel,id(),id()]);
 await sql("INSERT INTO logistics_custody_events VALUES($1,$2,'prepaid_funded',$3,'admin',$4,to_timestamp(1)),($5,$2,'prepaid_funded',$3,'admin',$4,to_timestamp(3))",[id(),barrel,funder,origin,id()]);
 await sql("INSERT INTO oxsteed_mail_carriers VALUES($1,$2,'active',now())",[carrier,carrierActor]);
 await sql("INSERT INTO oxsteed_mail_forward_routes VALUES($1,$2,'US',$3,'active',now()),($4,$2,'US',$3,'active',now())",[route,carrier,origin,wrongRoute]);
 await sql("INSERT INTO oxsteed_mail_settlement_policies VALUES($1,$2,1,'external_signed',true)",[policy,carrier]);
 for(const [m,b,u,p] of [[m1,box1,recipient,p1],[m2,box2,customer2,p2]]){
  await sql('INSERT INTO oxsteed_mail_boxes VALUES($1,$2,$3,1)',[b,u,dest]);await sql('INSERT INTO oxsteed_mail_forward_assignments VALUES($1,$2,1,1)',[b,route]);
  await sql("INSERT INTO oxsteed_mail_forward_manifests VALUES($1,$2,$3,$4,1,1,$5,$6,1000,200,20,20,0,40,'carrier_received','pending',NULL,NULL,NULL,NULL,$7,to_timestamp(1))",[m,b,u,route,origin,dest,policy]);
  await sql("INSERT INTO oxsteed_mail_forward_payments VALUES($1,$2,$3,$4,$5,40,'USD','external_paid',$6,to_timestamp(2),NULL,NULL)",[p,m,policy,carrier,u,crypto.randomBytes(32)]);
  await sql("INSERT INTO oxsteed_mail_payment_events VALUES($1,$2,$3,'collected',40,'USD',to_timestamp(2),$4)",[id(),carrier,p,crypto.randomBytes(32)]);
  await sql("INSERT INTO oxsteed_mail_carrier_events VALUES($1,$2,$3,$4,'carrier_received',to_timestamp(3),to_timestamp(4))",[id(),m,carrier,id()]);
 }
 const roles=['mail_barrel','mail_funder','mail_carrier','mail_ops','mail_customs','mail_other'];
 for(const r of roles)await sql('CREATE ROLE '+r+' LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS');
 await sql('GRANT USAGE ON SCHEMA international_evidence TO '+roles.join(','));
 await sql('GRANT EXECUTE ON FUNCTION international_evidence.barrel_manual_funding(uuid),international_evidence.seal_container(uuid,uuid,uuid,uuid,uuid[],boolean),international_evidence.record(uuid,uuid,uuid,uuid,text,boolean) TO '+roles.join(','));
 for(const [role,actor,mode] of [[roles[0],reviewer,'barrel_review'],[roles[1],funder,'barrel_review'],[roles[2],carrierActor,'carrier'],[roles[3],ops,'ops'],[roles[4],customsActor,'ops'],[roles[5],otherCarrier,'carrier']])
  await sql('INSERT INTO international_evidence.principals VALUES($1,$2,$3)',[role,actor,mode]);
 for(const r of roles.slice(0,2))await sql('INSERT INTO international_evidence.barrel_scope VALUES($1,$2)',[r,barrel]);
 for(const r of roles.slice(2))await sql('INSERT INTO international_evidence.route_scope VALUES($1,$2)',[r,route]);
 await sql('INSERT INTO international_evidence.enrollment VALUES($1,true)',[route]);
 const [br,fu,cr,op,cu,alien]=roles.map(connect);
 const manual=(p=br)=>p.query('SELECT international_evidence.barrel_manual_funding($1) AS data',[barrel]).then(x=>x.rows[0].data);
 const seals=(p=cr,ids=[m1,m2],k=sealReq,c=container,s=seal,r=route)=>p.query('SELECT international_evidence.seal_container($1,$2,$3,$4,$5,true) AS data',[r,c,s,k,ids]).then(x=>x.rows[0].data);
 const event=(p,kind,k=id())=>p.query('SELECT international_evidence.record($1,$2,$3,$4,$5,true) AS data',[route,container,seal,k,kind]).then(x=>x.rows[0].data);
 const refuse=p=>a.rejects(p,/international evidence refused|permission denied|duplicate key/);
 const exact=async()=>(await sql("SELECT jsonb_build_object('shipment',(SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM logistics_shipments s),'escrow',(SELECT jsonb_agg(to_jsonb(e) ORDER BY id) FROM logistics_escrow_entries e),'payment',(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM oxsteed_mail_forward_payments p),'manifest',(SELECT jsonb_agg(to_jsonb(m) ORDER BY id) FROM oxsteed_mail_forward_manifests m)) data")).rows[0].data;
 a.equal(require('./proof.cjs').ENABLED,false);a.throws(()=>require('./proof.cjs').create(),{code:'international_evidence_unavailable'});
 const before=await exact();
 a.deepEqual(await manual(),{manualFundingRecorded:true,recipientFeesZero:true,entitlementVerified:false,releaseAuthorized:false});await refuse(manual(fu));await refuse(manual(cr));
 const duplicateRef=id();
 await sql("INSERT INTO logistics_shipments(id,partner_reference) VALUES($1,'opaque-fixture-only')",[duplicateRef]);await refuse(manual());await sql('DELETE FROM logistics_shipments WHERE id=$1',[duplicateRef]);
 await sql("UPDATE logistics_shipments SET recipient_fee_minor=1 WHERE id=$1",[barrel]);await refuse(manual());await sql("UPDATE logistics_shipments SET recipient_fee_minor=0 WHERE id=$1",[barrel]);
 await sql("UPDATE logistics_shipments SET total_minor=120 WHERE id=$1",[barrel]);await refuse(manual());await sql("UPDATE logistics_shipments SET total_minor=100 WHERE id=$1",[barrel]);
 await sql("UPDATE logistics_escrow_entries SET amount_minor=9 WHERE shipment_id=$1 AND kind='partner_refund'",[barrel]);await refuse(manual());await sql("UPDATE logistics_escrow_entries SET amount_minor=10 WHERE shipment_id=$1 AND kind='partner_refund'",[barrel]);
 await sql("UPDATE logistics_custody_events SET actor_user_id=$2 WHERE shipment_id=$1 AND created_at=to_timestamp(3)",[barrel,sender]);await refuse(manual());await sql("UPDATE logistics_custody_events SET actor_user_id=$2 WHERE shipment_id=$1 AND created_at=to_timestamp(3)",[barrel,funder]);
 await refuse(seals(alien));await refuse(seals(op));await refuse(seals(cr,[m1,m1]));await refuse(seals(cr,[m1,id()]));await refuse(seals(cr,[m1,m2],sealReq,container,seal,wrongRoute));
 await sql("UPDATE oxsteed_mail_forward_payments SET state='review' WHERE id=$1",[p2]);await refuse(seals());await sql("UPDATE oxsteed_mail_forward_payments SET state='external_paid' WHERE id=$1",[p2]);
 const race=await Promise.all([seals(),seals(cr,[m2,m1])]);a.deepEqual(race.map(x=>x.replayed).sort(),[false,true]);a.equal(race[0].releaseAuthorized,false);
 await refuse(seals(cr,[m1,m2],id(),id(),id())); // global manifest uniqueness
 await refuse(event(cr,'arrival'));await refuse(event(cr,'seal_review'));
 const sr=id();a.equal((await event(op,'seal_review',sr)).replayed,false);a.equal((await event(op,'seal_review',sr)).replayed,true);
 await refuse(event(cr,'arrival'));a.deepEqual(await exact(),before);
 for(const m of [m1,m2]){
  for(const [kind,time] of [['in_transit',5],['arrived_entry',6]])await sql('INSERT INTO oxsteed_mail_carrier_events VALUES($1,$2,$3,$4,$5,to_timestamp($6),to_timestamp($6+1))',[id(),m,carrier,id(),kind,time]);
  await sql("UPDATE oxsteed_mail_forward_manifests SET status='arrived_entry' WHERE id=$1",[m]);
 }
 const ar=id();a.equal((await event(cr,'arrival',ar)).replayed,false);
 await refuse(event(cr,'arrival_review'));await refuse(event(op,'customs_review'));
 const arrReview=id();a.equal((await event(op,'arrival_review',arrReview)).replayed,false);a.equal((await event(op,'arrival_review',arrReview)).replayed,true);
 // Customs records are synthetic upstream fixture events, not created by
 // the stage. A held member cannot yield even aggregate all-clear evidence.
 const customs=async(m,decision,time)=>{const ref='SYNTHETIC-'+time;await sql('INSERT INTO oxsteed_mail_customs_events VALUES($1,$2,$3,$4,$5,to_timestamp($6))',[id(),m,customsActor,decision,ref,time]);await sql('UPDATE oxsteed_mail_forward_manifests SET customs_status=$2,customs_by=$3,customs_at=to_timestamp($4),customs_reference=$5 WHERE id=$1',[m,decision,customsActor,time,ref]);};
 await customs(m1,'cleared',10);await refuse(event(op,'customs_review'));await customs(m2,'held',11);await refuse(event(cu,'customs_review'));
 const cs=id(),held=await event(op,'customs_review',cs);a.equal(held.allClearRecorded,false);a.equal(held.releaseAuthorized,false);
 await customs(m2,'cleared',12);await refuse(event(op,'customs_review',cs));
 await sql("UPDATE oxsteed_mail_forward_manifests SET customs_reference='MISMATCH' WHERE id=$1",[m2]);await refuse(event(op,'customs_review'));
 await sql("UPDATE oxsteed_mail_forward_manifests SET customs_reference='SYNTHETIC-12' WHERE id=$1",[m2]);
 const lastSnapshot=await exact();const clear=await event(op,'customs_review');a.equal(clear.allClearRecorded,true);a.equal(clear.releaseAuthorized,false);a.deepEqual(await exact(),lastSnapshot);
 await refuse(op.query('SELECT * FROM international_evidence.containers'));await refuse(cr.query("UPDATE oxsteed_mail_forward_manifests SET status='handed_off'"));await refuse(br.query('UPDATE logistics_shipments SET prepaid_funded_minor=999'));
 a.equal((await sql("SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE n.nspname='international_evidence' AND a.grantee=0 AND a.privilege_type='EXECUTE'")).rows[0].n,0);
 a.equal((await sql("SELECT count(*)::int n FROM oxsteed_mail_forward_manifests WHERE shipment_id IS NOT NULL")).rows[0].n,0);
});
