'use strict';
// No production credentials, provider, socket or external database.
const { randomUUID: id } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const floor = require('../../services/warehouseCustodyService');

async function fixture({operations=false,qualityDisposition=false,nativeQuality=false}={}) {
  if (process.env.NODE_ENV !== 'test') throw Error('Isolated tests only');
  let pg;
  if(nativeQuality){
    if(process.env.HUB_QUALITY_TEST_NATIVE!=='1'||process.env.HUB_QUALITY_TEST_PORT!=='55497')throw Error('Exact dedicated quality test cluster required');
    const c=new (require('pg').Client)({host:'127.0.0.1',port:55497,user:'synthetic',database:'postgres'});
    await c.connect();
    pg={query:(sql,args)=>c.query(sql,args),exec:sql=>c.query(sql),close:()=>c.end()};
  }else pg = new PGlite('memory://', {parsers: {20: String, 1700: String, 17: value => Buffer.from(value.slice(2),'hex')}});
  const scripts = ['synthetic-base','physical-custody','floor-flows','outbound','synthetic-client','client-billing',
    'integrations','../dock-yard/scheduling','../dock-yard/gate','assembly-bom','capacity-reservations',
    'capacity-rate-terms','assembly-plan','assembly-issue','assembly-output','assembly-quality-release',
    'synthetic-commerce','commerce-binding','commerce-offer','commerce-order-hold','commerce-role-locks'];
  for (const file of scripts) await pg.exec(readFileSync(join(__dirname,'../wms', file+'.sql'),'utf8'));
  await pg.exec('CREATE TABLE jobs(id uuid PRIMARY KEY,client_id uuid,assigned_helper_id uuid,status text,title text)');
  for (const file of ['workflow.sql','dispatch.sql','../wms/runtime-roles.sql','access.sql']) await pg.exec(readFileSync(join(__dirname,file),'utf8'));

  // Serialize acquisitions just like a one-connection pool. The real service
  // must also lock shared resources across independent PostgreSQL sessions.
  let wait = Promise.resolve();
  const query = async (sql,args) => {
    const raw = await pg.query(sql,args);const result=Array.isArray(raw)?raw.at(-1):raw;
    return {...result,rowCount:result.affectedRows || result.rowCount || result.rows.length};
  };
  const pool = {query, end:()=>pg.close(), async connect() {
    let release;
    const previous = wait;
    wait = new Promise(resolve=>{release=resolve;});
    await previous;
    return {query,release};
  }};
  const [owner,operator,qa,clerk,buyer,worker,other,tenant,client,site,raw,product,variant,rawVariant,station,job,
    pallet,workstation,card,author,approver,otherStation,cashier] = Array.from({length:23},()=>id());
  const operatorActor={userId:operator,country:'HT'};
  for (const user of [owner,operator,qa,clerk,buyer,worker,other,author,approver,cashier]) {
    await query("INSERT INTO users(id,country) VALUES($1,'HT')",[user]);
  }
  await query("INSERT INTO businesses(id,user_id,business_name) VALUES(1,$1,'Hub'),(2,$2,'Soap')",[operator,owner]);
  await query("INSERT INTO warehouses(id,name,code,country) VALUES (1,'One','HT1','HT')");
  await query('INSERT INTO wms_tenants(id,operator_business_id) VALUES ($1,1)',[tenant]);
  await query("INSERT INTO wms_clients(id,tenant_id,owner_kind,business_id) VALUES($1,$2,'merchant',2)",[client,tenant]);
  await query('INSERT INTO wms_custodies(id,tenant_id,client_id,warehouse_id) VALUES($1,$2,$3,1)',[site,tenant,client]);
  await query('INSERT INTO wms_assignments(custody_id,user_id,can_review,can_configure) VALUES($1,$2,true,true),($1,$3,true,false)',[site,operator,qa]);
  await query('INSERT INTO wms_dispatch_grants VALUES($1,$2,true,true,true)',[site,operator]);
  await query("INSERT INTO wms_policies(custody_id,version,strategy,cold_chain,fast_pick) VALUES($1,1,'FIFO',false,false)",[site]);
  await query("INSERT INTO business_products(id,business_id,name) VALUES($1,2,'Base'),($2,2,'Soap')",[raw,product]);
  await query("INSERT INTO business_product_variants(id,product_id,variant_name) VALUES($1,$2,'Base'),($3,$4,'Bar')",[rawVariant,raw,variant,product]);
  await query('INSERT INTO wms_portal_grants VALUES($1,$2,true,true)',[site,owner]);
  await query('INSERT INTO hub_sites(custody_id,fee_bps,enabled) VALUES($1,500,true)',[site]);
  await query("INSERT INTO hub_stations VALUES($1,$2,'Cap-Haïtien',1,true),($3,$2,'Port-au-Prince',3,true)",[station,site,otherStation]);
  await query('INSERT INTO hub_clerks VALUES($1,$2,true),($3,$4,true),($1,$5,true)',[station,clerk,otherStation,other,cashier]);
  await query("INSERT INTO jobs VALUES($1,$2,$3,'in_progress','Packaging')",[job,owner,worker]);
  for (const user of [owner,buyer,worker,clerk,other,cashier]) {
    await query('INSERT INTO hub_accounts VALUES($1,$2,$3)',[site,user,user===worker?0:100000]);
  }
  await query("INSERT INTO wms_assembly_grants(custody_id,user_id,actor_mode,can_draft_bom,can_plan_batch) VALUES ($1,$2,'merchant',true,true)",[site,owner]);
  await query("INSERT INTO wms_assembly_grants(custody_id,user_id,actor_mode,can_approve_bom,can_issue_batch,can_record_output,can_review_quality,can_release_output) VALUES ($1,$2,'operator',true,true,true,false,false),($1,$3,'operator',false,false,false,true,true)",[site,operator,qa]);
  await query('INSERT INTO wms_commerce_grants(custody_id,user_id,can_bind) VALUES($1,$2,true)',[site,owner]);
  await query('INSERT INTO wms_commerce_hold_grants(custody_id,user_id,can_prepare) VALUES($1,$2,true)',[site,operator]);
  await query("INSERT INTO wms_capacity_resources(id,tenant_id,warehouse_id,kind,total_units) VALUES ($1,$2,1,'pallet',1),($3,$2,1,'workstation',1)",[pallet,tenant,workstation]);
  await query("INSERT INTO wms_capacity_entitlements SELECT id,tenant_id,$1,$2,warehouse_id,true,true,true FROM wms_capacity_resources",[client,site]);
  await query('INSERT INTO wms_capacity_operator_grants VALUES($1,$2,true,true,true,true,true)',[site,operator]);
  await query("INSERT INTO pricing_rules(channel,status,version,effective_from) VALUES ('logistics','active',1,'2020-01-01')");
  // Seed yesterday's reviewed price card in the empty memory fixture only.
  await pg.exec('BEGIN; SET LOCAL session_replication_role=replica');
  await query(`INSERT INTO wms_rate_drafts(id,custody_id,request_id,created_by,country,currency,decimals,valid_from,valid_until,
    receive_lpn,putaway_lpn,pick_unit,pack_order,ship_order,on_hand_lpn_day,created_at)
    VALUES($1,$2,$3,$4,'HT','HTG',2,current_date-2,current_date+3,0,0,0,0,0,0,now()-interval '3 days')`,[card,site,id(),author]);
  await query("INSERT INTO wms_capacity_rate_terms(draft_id,custody_id,resource_id,created_by,unit_minor,period_seconds) VALUES($1,$2,$3,$4,200,3600),($1,$2,$5,$4,300,3600)",[card,site,pallet,author,workstation]);
  await query(`INSERT INTO wms_rate_cards(draft_id,custody_id,version,approval_id,approved_by,pricing_rule_id,pricing_rule_version,registry_version,approved_at)
    VALUES($1,$2,1,$3,$4,1,1,1,now()-interval '3 days')`,[card,site,id(),approver]);
  await pg.exec('COMMIT');
  const post = v => floor.post(pool,operatorActor,site,{requestId:id(),...v});
  await post({kind:'zone',code:'Z'});
  const zoneId=(await query('SELECT id FROM wms_zones')).rows[0].id;
  for (const [code,bucket] of [['IN','receiving'],['S','stock'],['QA','quarantine'],['OUT','staging']]) {
    await post({kind:'bin',zoneId,code,bucket,aisle:'A',rack:'R',level:'1',coldChain:false,fastPick:false});
  }
  for (const [barcode,variantId] of [['0008',rawVariant],['0009',variant]]) {
    await post({kind:'sku',sku:null,barcode,variantId,baseUom:'EA',lengthMm:'1',widthMm:'1',heightMm:'1',weightG:'1',
      trackLot:variantId===variant,trackExpiry:false,trackSerial:false,conversions:[]});
  }
  const bins=Object.fromEntries((await query('SELECT id,code FROM wms_bins')).rows.map(r=>[r.code,r.id]));
  const [input,output]=(await query('SELECT id FROM wms_custody_items ORDER BY barcode')).rows.map(r=>r.id);
  const staff=id(),carrier=id();
  await query("INSERT INTO businesses(id,user_id,business_name) VALUES(3,$1,'Carrier')",[other]);
  await query(`INSERT INTO dock_grants(id,custody_id,warehouse_id,user_id,mode,carrier_business_id,can_setup,active)
    VALUES ($1,$2,1,$3,'operator',NULL,true,true),($4,$2,1,$5,'carrier',3,false,true)`,[staff,site,operator,carrier,other]);
  await query('INSERT INTO dock_facility_plan_grants VALUES($1,$2,1,$3,true)',[staff,site,operator]);
  await query('INSERT INTO dock_gate_grants VALUES($1,true)',[staff]);
  if(operations){
    // Exercise production operation services against the same physical WMS
    // schema; the isolated upstream fixture supplies only paid evidence.
    await pg.exec("ALTER TABLE users ADD COLUMN is_banned boolean DEFAULT false, ADD COLUMN is_restricted boolean DEFAULT false, ADD COLUMN is_suspended boolean DEFAULT false");
    await pg.exec(readFileSync(join(__dirname,'../../migrations/20261231193017_hub_operations_authority.sql'),'utf8'));
    await pg.exec(readFileSync(join(__dirname,'../../migrations/20261231193018_hub_capacity_role_guards.sql'),'utf8'));
    for(const f of ['operations','yard-staging'])await pg.exec(readFileSync(join(__dirname,'../dock-yard',f+'.sql'),'utf8'));
    await pg.exec(readFileSync(join(__dirname,'../../migrations/20261231193042_hub_receiving_dock_guard.sql'),'utf8'));
    await pg.exec("CREATE TABLE hub_ops_rental_funding(reservation_id uuid PRIMARY KEY,custody_id uuid,payer_user_id uuid,amount_minor bigint,currency_code text,state text)");
    await query('INSERT INTO hub_ops_sites(custody_id,enabled,approved_by,approved_at) VALUES($1,true,$2,now())',[site,approver]);
    // Isolated no-money WMS fixture: the FK identity table is empty and
    // meter settlement isn't exercised here. Use the actual policy schema,
    // not a fabricated policy response; all fixture meter terms are zero.
    await pg.exec('CREATE TABLE IF NOT EXISTS oxsteed_credit_transactions(id uuid PRIMARY KEY)');
    for(const name of ['20261231194010_hub_meter_invoice.sql','20261231194011_hub_meter_capacity_policy.sql'])await pg.exec(readFileSync(join(__dirname,'../../migrations',name),'utf8'));
    // Empty canonical upstream shape only. No deposit policy/reservation is
    // seeded; real deposit tests use the complete Credit schema separately.
    await pg.exec(`CREATE TABLE IF NOT EXISTS oxsteed_credit_reservations(id uuid PRIMARY KEY,account_id uuid,status text,reservation_type text,reference_type text,reference_id text,amount_cents bigint);
      CREATE TABLE IF NOT EXISTS oxsteed_credit_accounts(id uuid PRIMARY KEY,account_type text,customer_id uuid,currency_code text);
      CREATE TABLE IF NOT EXISTS oxsteed_credit_partners(id bigint PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS oxsteed_credit_partner_agreements(id uuid PRIMARY KEY,partner_id bigint);
      CREATE TABLE IF NOT EXISTS credit_participants(id uuid PRIMARY KEY,partner_id bigint,participant_type text,business_id integer);`);
    for(const name of ['20261231194020_hub_rental_deposits.sql','20261231194021_hub_deposit_credit_evidence.sql'])await pg.exec(readFileSync(join(__dirname,'../../migrations',name),'utf8'));
    if(qualityDisposition)for(const name of ['20261231194030_hub_quality_disposition_ledger.sql','20261231195220_hub_rework_successor.sql'])await pg.exec(readFileSync(join(__dirname,'../../migrations',name),'utf8'));
  }else await pg.exec("SET ROLE oxsteed_hub_trial");
  // Exercise mutually exclusive outcomes against the same prepared lot.
  // Savepoints keep the application's real transaction boundaries intact.
  async function scenario(run) {
    const db=await pool.connect();
    try {
      await db.query('BEGIN');
      await run(require('./core').nested(db));
    } finally {
      try { await db.query('ROLLBACK'); } finally {db.release();}
    }
  }
  return {pool,query,scenario,staff,carrier,cashier,site,owner,operator,qa,clerk,buyer,worker,other,station,otherStation,pallet,workstation,job,
    product,variant,input,output,post,bins};
}
const dock=require('../../services/dockScheduling');
const iso=t=>new Date(t).toISOString();
async function prepareDock({pool,staff,operator}) {
  const ops={userId:operator,country:'HT',mode:'operator'};
  // Keep the future slot and early gate observation on the same local day
  // even when the fixture runs just before midnight UTC.
  const now=Date.now(),late=new Date(now).getUTCHours()>=20;
  const zone=late?'Pacific/Honolulu':'UTC';
  const day=iso(now).slice(0,10);
  await dock.execute(pool,ops,staff,{kind:'publish',requestId:id(),revision:0,zone,first:day,until:iso(now+86400000*10).slice(0,10),
    concurrent:1,labor:1,doors:[{code:'A',capabilities:['ambient']}],
    loads:[{code:'LIGHT',flow:'inbound',minutes:15,lead:0,workers:1,needs:['ambient']}],
    hours:[1,2,3,4,5,6,7].map(weekday=>({weekday,opens:0,closes:1440})),blackouts:[]});
  const start=Math.ceil((now+60000)/900000)*900000;
  return {day,start};
}
async function bookCarrier({pool,carrier,other},day,windowId) {
  const driver={userId:other,country:'HT',mode:'carrier'};
  const {slots}=await dock.slots(pool,driver,carrier,{day,load:'LIGHT',appointmentId:null,windowId});
  const {planId,door,start:slot}=slots[0];
  return dock.execute(pool,driver,carrier,{kind:'book',requestId:id(),day,load:'LIGHT',
    windowId,planId,door,start:slot});
}
module.exports={fixture,prepareDock,bookCarrier};
