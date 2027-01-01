'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),{Client,Pool}=require('pg');
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const {testOnly:{createFixture}}=require('./proof.cjs');
test('actual retained WMS projections, restricted execute-only login and current grant recheck',async()=>{
 const bin=process.env.PG16_BIN_DIR;a(bin&&path.isAbsolute(bin));a(!Object.keys(process.env).some(k=>/^(AWS_|S3_|DATABASE_URL$|OXSTEED_)/.test(k)));
 const root=fs.realpathSync(fs.mkdtempSync('/tmp/ox-wms-audit-')),data=path.join(root,'db'),port=crypto.randomInt(54000,59000);
 fs.chmodSync(root,0o700);const run=(n,args)=>cp.execFileSync(path.join(bin,n),args,{env:{PATH:'/usr/bin:/bin',LC_ALL:'C',HOME:root},encoding:'utf8',timeout:60000,stdio:['ignore','pipe','pipe']});
 let started=false,owner,pool;
 try{
  run('initdb',['-D',data,'-U','fixture_owner','-A','trust','--no-locale']);started=true;run('pg_ctl',['-D',data,'-l',path.join(root,'log'),'-o',`-h '' -k ${root} -p ${port} -c shared_buffers=16MB -c unix_socket_permissions=0700`,'-w','start']);
  const opts={host:root,port,user:'fixture_owner',database:'postgres',ssl:false,connectionTimeoutMillis:3000,statement_timeout:5000};
  const boot=new Client(opts);await boot.connect();await boot.query('CREATE DATABASE wms_audit_fixture');await boot.end();
  owner=new Client({...opts,database:'wms_audit_fixture'});await owner.connect();
  const {rows:[native]}=await owner.query("SELECT current_setting('server_version_num')::int v,current_setting('data_directory') d,inet_server_addr() ip");
  a(native.v>=160000&&native.v<170000);a.equal(native.d,data);a.equal(native.ip,null);
  // Actual canonical source projections, NOT complete schema migration.
  await owner.query(`CREATE TABLE users(id uuid PRIMARY KEY,country text NOT NULL,is_active boolean NOT NULL DEFAULT true,deleted_at timestamptz);
   CREATE TABLE businesses(id integer PRIMARY KEY,user_id uuid REFERENCES users,business_name text,is_active boolean NOT NULL DEFAULT true,deleted_at timestamptz);
   CREATE TABLE warehouses(id integer PRIMARY KEY,code text,name text,country text,is_active boolean NOT NULL DEFAULT true);
   CREATE TABLE wms_tenants(id uuid PRIMARY KEY,operator_business_id integer REFERENCES businesses,active boolean NOT NULL DEFAULT true);
   CREATE TABLE wms_clients(id uuid PRIMARY KEY,tenant_id uuid REFERENCES wms_tenants,business_id integer REFERENCES businesses,owner_kind text NOT NULL DEFAULT 'merchant',active boolean NOT NULL DEFAULT true);
   CREATE TABLE wms_custodies(id uuid PRIMARY KEY,tenant_id uuid NOT NULL REFERENCES wms_tenants,client_id uuid NOT NULL REFERENCES wms_clients,warehouse_id integer NOT NULL REFERENCES warehouses,active boolean NOT NULL DEFAULT true);
   CREATE TABLE wms_portal_grants(custody_id uuid REFERENCES wms_custodies,user_id uuid REFERENCES users,can_request boolean NOT NULL DEFAULT false,can_read_charges boolean NOT NULL DEFAULT false,PRIMARY KEY(custody_id,user_id));
   CREATE TABLE wms_operations(id uuid PRIMARY KEY,custody_id uuid NOT NULL,actor_id uuid NOT NULL,receipt_ref text,kind text NOT NULL,created_at timestamptz NOT NULL);
   CREATE TABLE wms_movements(id uuid PRIMARY KEY,seq bigint GENERATED ALWAYS AS IDENTITY,custody_id uuid NOT NULL,lpn_id uuid NOT NULL,kind text NOT NULL,source_bin uuid,destination_bin uuid,reason text,line_id uuid,adjustment_line uuid,dispatch_line uuid,assembly_line_id uuid,ship_units bigint,assembly_units bigint,adjustment_delta bigint,reserve_delta bigint NOT NULL DEFAULT 0,temperature_c numeric,count_id uuid,task_id uuid,command_id uuid);
   CREATE TABLE wms_receipt_lines(id uuid PRIMARY KEY,custody_id uuid NOT NULL,tenant_id uuid NOT NULL,client_id uuid NOT NULL,warehouse_id integer NOT NULL,lpn_id uuid NOT NULL,sku_id uuid NOT NULL,lot text,serial text,expires_on date,book_delta bigint NOT NULL);
   CREATE TABLE hub_quality_disposition_lines(operation_id uuid,line_id uuid,custody_id uuid,lpn_id uuid,units bigint,PRIMARY KEY(operation_id,line_id));
   CREATE ROLE wms_audit_fixture_reader LOGIN NOSUPERUSER;`);
  const migration=f=>fs.readFileSync(path.join(__dirname,'../../migrations',f),'utf8');
  const merchant=migration('20261229031300_wms_client_billing.sql').match(/CREATE VIEW wms_merchant_scopes AS[\s\S]*?;/)[0];
  const ledger=migration('20261231194030_hub_quality_disposition_ledger.sql').match(/CREATE OR REPLACE VIEW wms_inventory_ledger AS[\s\S]*?;/)[0];
  await owner.query(merchant);await owner.query(ledger);await owner.query(fs.readFileSync(path.join(__dirname,'proof.sql'),'utf8'));
  const [merchantId,foreign,operator,tenant,otherTenant,client,otherClient,site,otherSite,sameClientOtherSite,lpn,otherLpn,sku,line,otherLine,event,otherEvent]=Array.from({length:17},(_,i)=>id(i+1));
  for(const u of [merchantId,foreign,operator])await owner.query("INSERT INTO users(id,country) VALUES($1,'HT')",[u]);
  await owner.query("INSERT INTO businesses(id,user_id,business_name) VALUES(1,$1,'private merchant name'),(2,$2,'foreign merchant'),(3,$3,'operator name'),(4,$3,'other operator')",[merchantId,foreign,operator]);
  await owner.query("INSERT INTO warehouses(id,code,name,country) VALUES(1,'A','one','HT'),(2,'B','two','HT')");
  await owner.query('INSERT INTO wms_tenants(id,operator_business_id) VALUES($1,3),($2,4)',[tenant,otherTenant]);
  await owner.query('INSERT INTO wms_clients(id,tenant_id,business_id) VALUES($1,$2,1),($3,$4,2)',[client,tenant,otherClient,otherTenant]);
  await owner.query('INSERT INTO wms_custodies(id,tenant_id,client_id,warehouse_id) VALUES($1,$2,$3,1),($4,$5,$6,1),($7,$2,$3,2)',[site,tenant,client,otherSite,otherTenant,otherClient,sameClientOtherSite]);
  await owner.query('INSERT INTO wms_portal_grants(custody_id,user_id) VALUES($1,$2),($3,$4),($5,$2)',[site,merchantId,otherSite,foreign,sameClientOtherSite]);
  await owner.query('INSERT INTO wms_client_audit_stage.grants(custody_id,user_id,can_export) VALUES($1,$2,true),($3,$4,true),($5,$2,false)',[site,merchantId,otherSite,foreign,sameClientOtherSite]);
  await owner.query("INSERT INTO wms_receipt_lines VALUES($1,$2,$3,$4,1,$5,$6,'private lot','secret serial',NULL,10),($7,$8,$9,$10,1,$11,$6,'foreign lot','foreign serial',NULL,99)",[line,site,tenant,client,lpn,sku,otherLine,otherSite,otherTenant,otherClient,otherLpn]);
  await owner.query("INSERT INTO wms_operations VALUES($1,$2,$3,'private receipt','receive','2026-01-01T12:00:00Z'),($4,$5,$3,'foreign receipt','receive','2026-01-01T12:00:00Z')",[event,site,operator,otherEvent,otherSite]);
  await owner.query("INSERT INTO wms_movements(id,custody_id,lpn_id,kind,reason) VALUES($1,$2,$3,'receive','private reason'),($4,$5,$6,'receive','foreign reason')",[event,site,lpn,otherEvent,otherSite,otherLpn]);
  pool=new Pool({...opts,database:'wms_audit_fixture',user:'wms_audit_fixture_reader',max:2});
  const go=createFixture(pool),range={fromDay:'2026-01-01',untilDay:'2026-01-02'},actor={userId:merchantId,country:'HT'},deny={code:'wms_audit_unavailable'};
  const out=await go(actor,site,range),csv=out.bytes.toString();a.equal(out.rows,1);a(csv.includes(event));a(csv.includes(',10,0\r\n'));for(const sensitive of [otherEvent,operator,'private','secret serial','foreign'])a(!csv.includes(sensitive));
  await a.rejects(go(actor,otherSite,range),deny);await a.rejects(go(actor,sameClientOtherSite,range),deny);await a.rejects(go({userId:foreign,country:'HT'},site,range),deny);await a.rejects(go({...actor,country:'US'},site,range),deny);
  await a.rejects(go(actor,site,{fromDay:'9998-01-01',untilDay:'9998-01-02'}),deny);
  await a.rejects(pool.query('SELECT * FROM public.wms_inventory_ledger'),{code:'42501'});
  await a.rejects(pool.query('SELECT * FROM wms_client_audit_stage.grants'),{code:'42501'});
  await a.rejects(pool.query('SELECT wms_client_audit_stage.check_access($1,$2,$3)',[merchantId,'HT',site]),{code:'42501'});
  // Real grant revocation between the first and second transactions.
  let connects=0;const revoked=createFixture({connect:async()=>{if(++connects===2)await owner.query('UPDATE wms_client_audit_stage.grants SET can_export=false WHERE custody_id=$1',[site]);return pool.connect();}});
  await a.rejects(revoked(actor,site,range),deny);await a.rejects(go(actor,site,range),deny);
  await owner.query('UPDATE wms_client_audit_stage.grants SET can_export=true WHERE custody_id=$1',[site]);
  await owner.query('UPDATE users SET is_active=false WHERE id=$1',[merchantId]);await a.rejects(go(actor,site,range),deny);
  await owner.query('UPDATE users SET is_active=true WHERE id=$1',[merchantId]);
  await owner.query('UPDATE businesses SET user_id=$1 WHERE id=1',[foreign]);await a.rejects(go(actor,site,range),deny);
  await a.rejects(go({userId:foreign,country:'HT'},site,range),deny);
  await owner.query('UPDATE businesses SET user_id=$1 WHERE id=1',[merchantId]);
  await owner.query('UPDATE warehouses SET is_active=false WHERE id=1');await a.rejects(go(actor,site,range),deny);
  await owner.query('UPDATE warehouses SET is_active=true WHERE id=1');
  // Retained source wrong physical facility and missing movement-line
  // evidence fail closed, never silently truncate the export.
  await owner.query('UPDATE wms_receipt_lines SET warehouse_id=2 WHERE id=$1',[line]);await a.rejects(go(actor,site,range),deny);
  await owner.query('UPDATE wms_receipt_lines SET warehouse_id=1 WHERE id=$1',[line]);
  await owner.query('UPDATE wms_movements SET line_id=$1 WHERE id=$2',[id(99),event]);await a.rejects(go(actor,site,range),deny);
  await owner.query('UPDATE wms_movements SET line_id=NULL WHERE id=$1',[event]);a.equal((await go(actor,site,range)).rows,1);
  // True native oversized cohort: refused rather than truncating, no global
  // sequence exposure. Test fixture values only.
  await owner.query(`WITH more AS (INSERT INTO wms_operations(id,custody_id,actor_id,kind,created_at)
    SELECT gen_random_uuid(),$1,$2,'transfer','2026-01-01T12:00:00Z' FROM generate_series(1,2000) RETURNING id)
    INSERT INTO wms_movements(id,custody_id,lpn_id,kind) SELECT id,$1,$3,'transfer' FROM more`,[site,operator,lpn]);
  await a.rejects(go(actor,site,range),deny);
  await owner.query("DELETE FROM wms_movements WHERE kind='transfer'");await owner.query("DELETE FROM wms_operations WHERE kind='transfer'");
  a.equal((await go(actor,site,range)).rows,1);
  await owner.query('DELETE FROM wms_portal_grants WHERE custody_id=$1 AND user_id=$2',[site,merchantId]);await a.rejects(go(actor,site,range),deny);
 }finally{if(pool)await pool.end();if(owner)await owner.end();if(started)run('pg_ctl',['-D',data,'-m','fast','-w','stop']);fs.rmSync(root,{recursive:true,force:true});}
});
