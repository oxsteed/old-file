'use strict';

const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID:id,randomBytes}=require('node:crypto');
const {tokenHash}=require('../../services/restaurantDeviceCredentials');
const {Pool}=require('pg');
const {record,review,verifiedDesk,verifiedReview}=require('./desk');
const privatePolicy=require('./privateBoardPolicyFixture.cjs');
const socket=process.env.STATION_TEST_SOCKET;
assert.ok(process.env.NODE_ENV==='test' && /^\/tmp\/oxsteed-staffed\.[a-zA-Z0-9]{8}$/.test(socket));
const pool=new Pool({host:socket,user:'synthetic',port:5432,database:'staffed_station_test',
  max:8,statement_timeout:5000,connectionTimeoutMillis:5000});
after(()=>pool.end());
before(async()=>{
  const migration=require('node:fs').readFileSync(require('node:path').join(__dirname,
    '../../migrations/20261229031100_wms_floor_flows.sql'),'utf8');
  // Load only the exact production assignment check in this private cluster.
  const start=migration.indexOf('CREATE FUNCTION wms_lock_scope(');
  const end=migration.indexOf('CREATE FUNCTION wms_lock_variant(',start);
  assert.ok(start>=0 && end>start);
  await pool.query(migration.slice(start,end));
  await pool.query('REVOKE ALL ON FUNCTION wms_lock_scope(uuid,text,uuid) FROM PUBLIC');
  await privatePolicy.provision(pool);
});

// Keep normal auth and platform bootstrap outside this fixture. The two
// restaurant scope/permission readers themselves are unmodified.
function inject(path,value) {
  const filename=require.resolve(path);
  require.cache[filename]={id:filename,filename,loaded:true,exports:value};
}
inject('../../db',{query(){throw Error('unexpected shared pool')}});
inject('../../utils/logger',{});
inject('../../middleware/errorHandler',{AppError:Error});
const sql=(s,p)=>pool.query(s,p);
const span="tstzrange(now()-interval '10 minutes',now()+interval '2 hours','[)')";
const range="tstzrange(now()-interval '1 minute',now()+interval '1 hour','[)')";
const command=(action,previousId=null,fields={})=>({action,previousId,requestId:id(),...fields});
const act=(actor,c)=>record(pool,actor,c);
const reject=(promise,code='scope')=>assert.rejects(promise,err=>err.code===code);
let counter=0;
async function fixture({separateNextDevice=false}={}){
  const n=++counter*100;
  const [owner,facility,station,town,operator,link,binding,tenant,client,custody]=Array.from({length:10},()=>id());
  const token=randomBytes(32).toString('hex'),nextToken=separateNextDevice?randomBytes(32).toString('hex'):token;
  const business=n,restaurant=n+1,location=n+2,device=n+3,app=n+4,training=n+5;
  const nextDevice=separateNextDevice?n+30:device,nextApp=separateNextDevice?n+31:app,nextBinding=separateNextDevice?id():binding;
  const db=await pool.connect();
  try {
    const q=(s,...p)=>db.query(s,p);
    await q('BEGIN');
    await q('INSERT INTO users(id) VALUES ($1)',owner);
    await q('INSERT INTO businesses(id,user_id) VALUES($1,$2)',business,owner);
    await q("INSERT INTO le_towns VALUES($1,'HT','active')",town);
    await q("INSERT INTO le_operators VALUES($1,$2,$3,'active','verified',NULL)",operator,town,owner);
    await q("INSERT INTO le_facilities VALUES($1,$2,$3,'service_center','open')",facility,town,operator);
    await q("INSERT INTO credit_stations VALUES($1,'HT',$2,'active')",station,owner);
    await q("INSERT INTO food_restaurants VALUES($1,$2,'active')",restaurant,business);
    await q("INSERT INTO restaurant_locations VALUES($1,$2,'HT','active')",location,restaurant);
    await q('INSERT INTO restaurant_training_modules VALUES($1,$2)',training,restaurant);
    await q("INSERT INTO restaurant_devices VALUES($1,$2,$3,$4,'pos','app_device','active')",device,restaurant,location,app);
    await q("INSERT INTO restaurant_app_devices VALUES($1,$2,$3,'pos','paired',now()+interval '2 hours',$4)",app,restaurant,location,tokenHash(token));
    await q("INSERT INTO warehouses VALUES($1,'HT',true)",n);
    await q("INSERT INTO wms_tenants VALUES($1,$2,true)",tenant,business);
    await q("INSERT INTO wms_clients VALUES($1,$2,true)",client,tenant);
    await q("INSERT INTO wms_custodies VALUES($1,$2,$3,$4,true)",custody,tenant,client,n);
    await q('INSERT INTO staffed_station.links VALUES($1,$2,$3,$4,$5,$6,$7,'+span+')',
      link,facility,business,owner,station,location,training);
    await q("INSERT INTO staffed_station.bindings VALUES($1,$2,$3,$4,now()+interval '2 hours',"+span+")",binding,link,device,app);
    if(separateNextDevice){
      await q("INSERT INTO restaurant_devices VALUES($1,$2,$3,$4,'pos','app_device','active')",nextDevice,restaurant,location,nextApp);
      await q("INSERT INTO restaurant_app_devices VALUES($1,$2,$3,'pos','paired',now()+interval '2 hours',$4)",nextApp,restaurant,location,tokenHash(nextToken));
      await q("INSERT INTO staffed_station.bindings VALUES($1,$2,$3,$4,now()+interval '2 hours',"+span+")",nextBinding,link,nextDevice,nextApp);
    }
    async function worker(num,lead,role,copy){
      const separate=num===11&&separateNextDevice;
      const workerBinding=separate?nextBinding:binding,workerDevice=separate?nextDevice:device,workerApp=separate?nextApp:app;
      const who=id(),duty=id(),k=n+num,manager=n+lead;
      await q('INSERT INTO users(id) VALUES($1)',who);
      await q("INSERT INTO business_members VALUES($1,$2,$3,$4,$5,'active',1)",k,business,who,owner,role);
      await q("INSERT INTO restaurant_location_memberships VALUES($1,$2,$3,$1,'active')",k,restaurant,location);
      await q("INSERT INTO business_time_entries VALUES($1,$2,$3,$4,now())",k,business,who,location);
      await q("INSERT INTO restaurant_shift_ledger_events VALUES(DEFAULT,$1,$2,$3,$4,$5,'clock_in',now())",
        business,restaurant,location,who,k);
      await q("INSERT INTO restaurant_training_assignments VALUES($1,$2,$3,$4,'completed')",k,training,who,restaurant);
      await q('INSERT INTO restaurant_training_completions VALUES($1,$1,true,1,now(),NULL)',k);
      await q('INSERT INTO staffed_station.duties VALUES($1,$2,$3,$4,1,$4,$5,$4,$6,$4,$7,$8,'+range+')',
        duty,link,workerBinding,k,who,manager,num===lead,copy);
      return {authenticated:true,impersonated:false,userId:who,businessId:business,linkId:link,
        dutyId:duty,bindingId:workerBinding,deviceId:String(workerDevice),sourceDeviceId:String(workerApp)};
    }
    const lead=await worker(10,10,'manager',true);
    await q('INSERT INTO wms_assignments VALUES($1,$2)',custody,lead.userId);
    const next=await worker(11,11,'manager',true);
    const clerk=await worker(12,10,'representative',true);
    const kitchen=await worker(13,10,'employee',false);
    const helper=await worker(14,10,'representative',false);
    await q('INSERT INTO food_orders VALUES($1,$2,$3)',n,restaurant,location);
    await q('INSERT INTO restaurant_pos_receipt_events VALUES($1,$2,$3,$1)',n,restaurant,location);
    await q("INSERT INTO restaurant_printer_jobs VALUES($1,$2,$3,$1,'receipt','failed')",n,restaurant,location);
    await q("INSERT INTO logistics_shipments SELECT gen_random_uuid(),NULL,$1,'at_dest_station',NULL FROM generate_series(1,3)",station);
    await q("INSERT INTO credit_station_transactions VALUES(gen_random_uuid(),$1,'cash_out','flagged')",station);
    await q('COMMIT');
    return {n,lead,next,clerk,kitchen,helper,link,owner,station,custody,device,app,location,facility,operator,binding,token,nextToken,nextBinding,nextDevice,nextApp};
  } catch(err){await db.query('ROLLBACK');throw err;}
  finally{db.release();}
}

async function opened(){
  const f=await fixture(),c=command('open');
  await act(f.lead,c);
  return {...f,prev:c.requestId};
}
const copy=(f,prev=f.prev)=>command('reprint_request',prev,{failedJobId:String(f.n),receiptId:String(f.n)});
async function observations(request){
  return (await sql('SELECT kind,source_id FROM staffed_station.observations WHERE request_id=$1 ORDER BY source_id',[request])).rows;
}
const count=async link=>Number((await sql('SELECT count(*) FROM staffed_station.events WHERE link_id=$1',[link])).rows[0].count);

test('S01: attach a warehouse without changing facility, legal entity or custody',async()=>{
  const f=await opened(),g=await fixture();
  const attach=(site,source,period=range)=>sql('INSERT INTO staffed_station.warehouse_links VALUES($1,$2,$3,$4,$5,'+period+')',
    [id(),site.link,source.custody,source.n,source.lead.userId]);
  await assert.rejects(attach(f,g),/invalid warehouse link/);
  await assert.rejects(attach(f,f,"tstzrange(now(),now()+interval '1 day')"),/invalid warehouse link/);
  const results=await Promise.allSettled([attach(f,f),attach(f,f)]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(results.find(r=>r.status==='rejected').reason.code,'23P01');
  const {rows:[row]}=await sql('SELECT l.facility_id,l.business_id,w.custody_id FROM staffed_station.links l JOIN staffed_station.warehouse_links w ON w.link_id=l.id WHERE l.id=$1',[f.link]);
  assert.deepEqual(row,{facility_id:f.facility,business_id:f.n,custody_id:f.custody});
  assert.equal(await count(f.link),1);
});

test('S01: real WMS scope denies unassigned, deactivated and wrong-country warehouse actors',async()=>{
  const f=await fixture();
  const attach=actor=>sql('INSERT INTO staffed_station.warehouse_links VALUES($1,$2,$3,$4,$5,'+range+')',
    [id(),f.link,f.custody,f.n,actor.userId]);
  await assert.rejects(attach(f.clerk),/invalid warehouse assignment/);
  await sql('UPDATE users SET is_active=false WHERE id=$1',[f.lead.userId]);
  await assert.rejects(attach(f.lead),/invalid warehouse assignment/);
  await sql("UPDATE users SET is_active=true,country='US' WHERE id=$1",[f.lead.userId]);
  await assert.rejects(attach(f.lead),/invalid warehouse assignment/);
  await sql("UPDATE users SET country='HT' WHERE id=$1",[f.lead.userId]);
  await attach(f.lead);
});

test('S01: strict owner/location binding, no overlaps, exact adjacent intervals retained',async()=>{
  const a=await fixture(),b=await fixture();
  const version=(station,location,effective)=>sql(`INSERT INTO staffed_station.links
    SELECT $2,facility_id,business_id,owner_id,$3,$4,training_module_id,${effective}
    FROM staffed_station.links WHERE id=$1`,[a.link,id(),station,location]);
  const adjacent="tstzrange(upper(effective),upper(effective)+interval '1 day')";
  await assert.rejects(version(b.station,a.location,adjacent),/invalid facility/);
  await assert.rejects(version(a.station,b.location,adjacent),/invalid location/);
  await reject(version(a.station,a.location,'effective'),'23P01');
  await version(a.station,a.location,adjacent);
  await assert.rejects(sql('UPDATE staffed_station.links SET facility_id=facility_id'),/immutable/);
});

test('S03: a named trained worker is limited to their own active assignment and POS',async()=>{
  const a=await opened(),b=await fixture(),start=command('guest_start',a.prev);
  for(const patch of [{impersonated:true},{authenticated:false},{userId:a.owner},{businessId:b.n},
    {deviceId:b.lead.deviceId},{sourceDeviceId:b.lead.sourceDeviceId},{bindingId:b.binding},
    {linkId:b.link},{dutyId:b.lead.dutyId}]) await reject(act({...a.clerk,...patch},start));
  await reject(act(a.kitchen,start));
  await reject(act(a.clerk,command('close',a.prev)));
  await reject(act(a.helper,copy(a)));
  await reject(act(a.lead,command('cash_out',a.prev)),'input');
  await reject(act(a.lead,command('release_parcel',a.prev)),'input');
  await act(a.clerk,start);
  assert.equal(await count(a.link),2);
});

test('S03: live location override and fresh Business Hub denial narrow POS authority',async()=>{
  const a=await opened(),c=command('guest_start',a.prev);
  await sql("UPDATE restaurant_location_memberships SET role_override='employee' WHERE id=$1",[a.n+12]);
  await reject(act(a.clerk,c));
  await sql('UPDATE restaurant_location_memberships SET role_override=NULL WHERE id=$1',[a.n+12]);
  await sql("INSERT INTO membership_permission_overrides VALUES($1,2,'deny',NULL)",[a.n+12]);
  await reject(act(a.clerk,c));
  assert.equal(await count(a.link),1);
});

for (const [reason,stmt,key] of [
  ['revoked membership',"UPDATE business_members SET status='revoked' WHERE id=$1",'member'],
  ['changed membership version','UPDATE business_members SET permission_version=2 WHERE id=$1','member'],
  ['expired access','UPDATE business_members SET access_valid_until=now() WHERE id=$1','member'],
  ['expired membership','UPDATE business_members SET expires_at=now() WHERE id=$1','member'],
  ['store transfer',"UPDATE restaurant_location_memberships SET status='revoked' WHERE id=$1",'member'],
  ['inactive employee','UPDATE users SET is_active=false WHERE id=$1','actor'],
  ['on break',`UPDATE business_time_entries SET breaks='[{"started_at":"now","ended_at":null}]' WHERE id=$1`,'member'],
  ['time entry closed','UPDATE business_time_entries SET clock_out_at=now() WHERE id=$1','member'],
  ['clock evidence missing','DELETE FROM restaurant_shift_ledger_events WHERE time_entry_id=$1','member'],
  ['training expired','UPDATE restaurant_training_completions SET expires_at=now() WHERE id=$1','member'],
  ['training replaced','UPDATE restaurant_training_modules SET current_version=2 WHERE id=$1','module'],
  ['lead off duty','UPDATE business_time_entries SET voided_at=now() WHERE id=$1','supervisor'],
  ['facility emergency','UPDATE le_facilities SET emergency_mode=true WHERE id=$1','facility'],
  ['operator credential expired','UPDATE le_operators SET credential_expires_at=now() WHERE id=$1','operator'],
  ['station suspended',"UPDATE credit_stations SET status='suspended' WHERE id=$1",'station'],
  ['role grant withdrawn','INSERT INTO staffed_station.revocations(duty_id) VALUES($1)','duty'],
  ['device revoked','INSERT INTO staffed_station.revocations(binding_id) VALUES($1)','binding'],
  ['device disabled',"UPDATE restaurant_devices SET status='disabled' WHERE id=$1",'device'],
  ['device no longer paired',"UPDATE restaurant_app_devices SET status='disabled' WHERE id=$1",'app'],
  ['device lease expired','UPDATE restaurant_app_devices SET device_token_expires_at=now() WHERE id=$1','app'],
  ['lease replaced','UPDATE restaurant_app_devices SET device_token_expires_at=now()+interval \'1 day\' WHERE id=$1','app'],
  ['registry reassigned','UPDATE restaurant_devices SET source_app_device_id=source_app_device_id+1 WHERE id=$1','device'],
]) test('S03/S06: deny active desk after '+reason,async()=>{
  const f=await opened();
  const keys={...f,member:f.n+12,module:f.n+5,actor:f.clerk.userId,supervisor:f.n+10,duty:f.clerk.dutyId};
  await sql(stmt,[keys[key]]);
  await reject(act(f.clerk,command('guest_start',f.prev)));
  assert.equal(await count(f.link),1);
});

test('S05: another lead accepts three exact parcel references and one open cash exception',async()=>{
  const f=await opened();
  const offer=command('offer',f.prev,{nextDutyId:f.next.dutyId});
  await reject(act(f.lead,command('offer',f.prev,{nextDutyId:f.lead.dutyId})));
  await act(f.lead,offer);
  const accept=command('accept',offer.requestId);
  await reject(act(f.lead,accept),'sequence');
  await reject(act(f.clerk,command('guest_start',offer.requestId)),'sequence');
  await act(f.next,accept);
  await reject(act(f.clerk,command('guest_start',accept.requestId)));
  await reject(act(f.lead,command('close',accept.requestId)));
  const close=command('close',accept.requestId);
  await act(f.next,close);
  const opening=await observations(f.prev);
  assert.deepEqual(opening.map(r=>r.kind).sort(),['flagged_cash_out','parcel','parcel','parcel']);
  for (const c of [offer,accept,close]) assert.deepEqual(await observations(c.requestId),opening);
  await reject(act(f.next,command('open',close.requestId)),'sequence');
  assert.equal((await sql('SELECT status FROM credit_station_transactions WHERE station_id=$1',[f.station])).rows[0].status,'flagged');
  await assert.rejects(sql('DELETE FROM staffed_station.observations WHERE request_id=$1',[close.requestId]),/immutable/);
  await assert.rejects(sql('UPDATE staffed_station.events SET phase=phase'),/immutable/);
});

test('S05: a changed set blocks acceptance even at equal counts, then requires a new offer',async()=>{
  const f=await opened();
  const send=prev=>command('offer',prev,{nextDutyId:f.next.dutyId});
  const first=send(f.prev);
  await act(f.lead,first);
  await sql('UPDATE logistics_shipments SET id=gen_random_uuid() WHERE dest_station_id=$1',[f.station]);
  await reject(act(f.next,command('accept',first.requestId)),'inventory_changed');
  const withdraw=command('withdraw',first.requestId);
  await act(f.lead,withdraw);
  const second=send(withdraw.requestId);
  await act(f.lead,second);
  await act(f.next,command('accept',second.requestId));
  assert.equal(await count(f.link),5);
});

test('S05: concurrent open, accept and close have one winner at each revision',async()=>{
  const f=await fixture();
  async function race(who,kind,previous){
    const result=await Promise.allSettled([act(who,command(kind,previous)),act(who,command(kind,previous))]);
    assert.equal(result.filter(x=>x.status==='fulfilled').length,1);
    assert.equal(result.find(x=>x.status==='rejected').reason.code,'stale');
    return result.find(x=>x.status==='fulfilled').value.recorded;
  }
  const prev=await race(f.lead,'open',null);
  const offer=command('offer',prev,{nextDutyId:f.next.dutyId});
  await act(f.lead,offer);
  const accepted=await race(f.next,'accept',offer.requestId);
  await race(f.next,'close',accepted);
  assert.equal(await count(f.link),4);
});

test('S06: no guest payload or print while private, stale guest reset cannot clear next guest',async()=>{
  const f=await opened();
  const first=command('guest_start',f.prev);
  await reject(act(f.clerk,{...first,guestName:'private'}),'input');
  await act(f.clerk,first);
  const reset=command('guest_reset',first.requestId);
  await reject(act(f.helper,reset),'sequence');
  await reject(act(f.clerk,copy(f,first.requestId)),'sequence');
  await reject(act(f.lead,command('close',first.requestId)),'sequence');
  await act(f.clerk,reset);
  const second=command('guest_start',reset.requestId);
  await act(f.helper,second);
  await reject(act(f.clerk,command('guest_reset',first.requestId)),'stale');
  assert.deepEqual(await act(f.clerk,reset),{recorded:reset.requestId,replay:true});
  assert.equal(await count(f.link),4);
  await act(f.lead,command('guest_reset',second.requestId));
});

test('S06: failed-job retry audits the original scoped receipt once without an external send',async()=>{
  const f=await opened(),other=await fixture(),c=copy(f);
  await reject(act(f.clerk,copy(other,f.prev)),'receipt');
  await reject(act(f.clerk,{...c,receiptId:String(other.n)}),'receipt');
  const results=await Promise.all([act(f.clerk,c),act(f.clerk,c)]);
  assert.deepEqual(results.map(x=>x.replay).sort(),[false,true]);
  await reject(act(f.clerk,{...c,action:'guest_start'}),'input');
  await reject(act(f.clerk,{...c,failedJobId:String(other.n)}),'conflict');
  await reject(act(f.clerk,copy(f,c.requestId)),'23505');
  const {rows:[audit]}=await sql('SELECT receipt_id,failed_job_id,duty_id FROM staffed_station.events WHERE request_id=$1',[c.requestId]);
  assert.deepEqual(audit,{receipt_id:String(f.n),failed_job_id:String(f.n),duty_id:f.clerk.dutyId});
  assert.equal((await sql('SELECT status FROM restaurant_printer_jobs WHERE id=$1',[f.n])).rows[0].status,'failed');
  await sql('INSERT INTO staffed_station.revocations(binding_id) VALUES($1)',[f.binding]);
  await reject(act(f.clerk,c));
});

test('S06: printed or ambiguous receipt is ineligible',async()=>{
  const f=await opened();
  await sql("UPDATE restaurant_printer_jobs SET status='printed' WHERE id=$1",[f.n]);
  await reject(act(f.clerk,copy(f)),'receipt');
  await sql("UPDATE restaurant_printer_jobs SET status='failed' WHERE id=$1",[f.n]);
  await sql('INSERT INTO restaurant_pos_receipt_events SELECT $1+50,restaurant_id,location_id,food_order_id FROM restaurant_pos_receipt_events WHERE id=$1',[f.n]);
  await reject(act(f.clerk,copy(f)),'receipt');
});

test('S03: a command queued behind revocation rechecks after the lock, on distinct backend sessions',async()=>{
  const f=await opened(),writer=await pool.connect(),reader=await pool.connect();
  let attempt;
  try{
    assert.notEqual(writer.processID,reader.processID);
    await writer.query('BEGIN');
    await writer.query('INSERT INTO staffed_station.revocations(binding_id) VALUES($1)',[f.binding]);
    const pinned={connect:async()=>({query:reader.query.bind(reader),release(){}})};
    attempt=reject(record(pinned,f.clerk,copy(f)));
    const start=Date.now();
    let blocked=false;
    while(!blocked && Date.now()-start<2000){
      const {rows:[row]}=await pool.query('SELECT $1::int=ANY(pg_blocking_pids($2)) AS waiting',[writer.processID,reader.processID]);
      blocked=row.waiting;
      if(!blocked) await new Promise(resolve=>setTimeout(resolve,5));
    }
    assert.ok(blocked);
    await writer.query('COMMIT');
    await attempt;
    assert.equal(await count(f.link),1);
  } finally {
    await writer.query('ROLLBACK');
    if(attempt) await attempt;
    writer.release(); reader.release();
  }
});

test('S05: injected evidence failure rolls back opening and allows the same retry',async()=>{
  const f=await fixture(),c=command('open');
  await sql(`CREATE FUNCTION fail_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'fixture rollback'; END $$;
    CREATE TRIGGER fail_snapshot BEFORE INSERT ON staffed_station.observations
      FOR EACH ROW EXECUTE FUNCTION fail_snapshot()`);
  try {
    await assert.rejects(act(f.lead,c),/fixture rollback/);
    assert.equal(await count(f.link),0);
  } finally {await sql('DROP TRIGGER fail_snapshot ON staffed_station.observations');}
  await act(f.lead,c);
  assert.equal((await observations(c.requestId)).length,4);
});

test('S05: digital completion or disappearance does not settle a flagged cash-out',async()=>{
  const f=await opened();
  const offer=command('offer',f.prev,{nextDutyId:f.next.dutyId});
  await act(f.lead,offer);
  await sql("UPDATE credit_station_transactions SET status='completed' WHERE station_id=$1",[f.station]);
  await reject(act(f.next,command('accept',offer.requestId)),'inventory_changed');
  const withdraw=command('withdraw',offer.requestId);
  await act(f.lead,withdraw);
  const again=command('offer',withdraw.requestId,{nextDutyId:f.next.dutyId});
  await act(f.lead,again);
  const accepted=command('accept',again.requestId);
  await act(f.next,accepted);
  await sql('DELETE FROM credit_station_transactions WHERE station_id=$1',[f.station]);
  const close=command('close',accepted.requestId);
  await act(f.next,close);
  const {rows}=await sql(`SELECT source_id,source_status,settlement_verified
    FROM staffed_station.observations JOIN staffed_station.events USING(request_id)
    WHERE link_id=$1 AND kind='flagged_cash_out' ORDER BY seq`,[f.link]);
  assert.equal(new Set(rows.map(row=>row.source_id)).size,1);
  assert.deepEqual(rows.map(row=>row.source_status),['flagged','flagged','completed','completed','missing']);
  assert.ok(rows.every(row=>row.settlement_verified===false));
});

test('S06: pairing must match this store, source and reviewed expiry window',async()=>{
  const a=await fixture(),b=await fixture();
  const bind=(registry,app)=>sql(`INSERT INTO staffed_station.bindings
    SELECT $1,$2,$3,$4,device_token_expires_at,${range}
    FROM restaurant_app_devices WHERE id=$4`,[id(),a.link,registry,app]);
  await assert.rejects(bind(b.device,b.app),/invalid device binding/);
  await assert.rejects(bind(a.device,b.app),/invalid device binding/);
  await sql("UPDATE restaurant_app_devices SET device_token_expires_at=now()+interval '30 minutes' WHERE id=$1",[a.app]);
  await assert.rejects(bind(a.device,a.app),/invalid device binding/);
});

test('S06: a failed print cannot be claimed twice through concurrent request IDs',async()=>{
  const f=await opened();
  const outcomes=await Promise.allSettled([act(f.clerk,copy(f)),act(f.clerk,copy(f))]);
  assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(outcomes.find(r=>r.status==='rejected').reason.code,'stale');
  assert.equal(await count(f.link),2);
});

test('S03: opening with a matching but noncurrent duty must fail',async()=>{
  const f=await fixture();
  // Historical and future duties can coexist in the schedule. Neither can
  // become live by matching the same user's current device and time entry.
  const {rows:[duty]}=await sql(`INSERT INTO staffed_station.duties
    SELECT gen_random_uuid(),link_id,binding_id,membership_id,membership_version,
      assignment_id,user_id,punch_id,lead_punch_id,completion_id,can_lead,can_request_copy,
      tstzrange(now()+interval '75 minutes',now()+interval '90 minutes')
    FROM staffed_station.duties WHERE id=$1 RETURNING id`,[f.lead.dutyId]);
  await reject(act({...f.lead,dutyId:duty.id},command('open')));
  assert.equal(await count(f.link),0);
});

test('S05: wrong-site and revoked incoming leads cannot take over',async()=>{
  const f=await opened(),b=await fixture();
  await reject(act(f.lead,command('offer',f.prev,{nextDutyId:b.lead.dutyId})));
  const c=command('offer',f.prev,{nextDutyId:f.next.dutyId});
  await act(f.lead,c);
  await sql('INSERT INTO staffed_station.revocations(duty_id) VALUES($1)',[f.next.dutyId]);
  await reject(act(f.next,command('accept',c.requestId)));
  assert.equal(await count(f.link),2);
});

test('Outside the isolated test profile the adapter fails before checkout',async()=>{
  const f=await fixture();
  const previous=process.env.NODE_ENV;
  process.env.NODE_ENV='development';
  try {
    await reject(record({connect(){throw Error('must not connect')}},f.lead,command('open')));
  } finally {process.env.NODE_ENV=previous;}
});

test('No staged data access for an unrelated PostgreSQL role',async()=>{
  const db=await pool.connect();
  try{
    await db.query('SET ROLE fixture_bystander');
    await reject(db.query('SELECT * FROM staffed_station.events'),'42501');
    await reject(db.query('INSERT INTO staffed_station.revocations(binding_id) VALUES(gen_random_uuid())'),'42501');
  } finally{await db.query('RESET ROLE');db.release();}
});

require('./continuityChecks.cjs')({test,assert,id,pool,sql,opened,act,command,reject,observations});

// The mounted router is itself staged and disabled. The auth middleware
// below is a synthetic signed-session adapter; never a production issuer.
const {createFixtureRouter,enabled:verifiedEnabled}=require('./verifiedDeskRouter');
const express=require('express'),request=require('supertest'),jwt=require('jsonwebtoken');
const fixtureSigningKey=randomBytes(32);
const session=(actor,flags={})=>jwt.sign({sub:actor.userId,role:'customer',...flags},fixtureSigningKey,{algorithm:'HS256',issuer:'station-fixture',audience:'station-fixture'});
const authFixture=(req,res,next)=>{
  try {
    const value=jwt.verify(req.get('Authorization').replace(/^Bearer /,''),fixtureSigningKey,
      {algorithms:['HS256'],issuer:'station-fixture',audience:'station-fixture'});
    req.user={id:value.sub,role:value.role,internal_access_id:value.internalAccess};
    req.isImpersonated=value.impersonated===true;
    next();
  }catch{res.sendStatus(401);}
};
const mounted=express();
mounted.use(express.json());
mounted.use(createFixtureRouter({pool,authenticate:authFixture,policyReaders:privatePolicy.readers}));
const endpoint=(actor)=>'/links/'+actor.linkId+'/duties/'+actor.dutyId+'/desk';
const send=(actor,deviceToken,command,authToken=session(actor))=>{
  const req=request(mounted)[command===undefined?'get':'post'](endpoint(actor))
    .set('Authorization','Bearer '+authToken).set('X-Device-Token',deviceToken);
  return command===undefined?req:req.send(command);
};
const deniedBody={error:'Station evidence unavailable',code:'scope'};
test('S03/S06 mounted scoped session/device proof: no caller auth boolean or cross-site/duty spoof',async()=>{
  assert.equal(verifiedEnabled(),false);
  const f=await fixture(),g=await fixture(),open=command('open');
  await send(f.lead,f.token,open,session(g.lead)).expect(403,deniedBody);
  await send(f.lead,g.token,open).expect(403,deniedBody);
  await send(f.lead,f.token,open,session(f.lead,{impersonated:true})).expect(403,deniedBody);
  await send(f.lead,f.token,open,session(f.lead,{internalAccess:'fixture'})).expect(403,deniedBody);
  await send(f.lead,f.token,open,session(f.lead,{role:'helper'})).expect(403,deniedBody);
  await send(f.lead,f.token,{...open,authenticated:true}).expect(400);
  assert.equal(await count(f.link),0);
  await send(f.lead,f.token,open).expect(200,{recorded:open.requestId,replay:false});
  await send(f.lead,f.token,open).expect(200,{recorded:open.requestId,replay:true});
  await send(f.lead,f.token).expect(200,{revisionId:open.requestId,phase:'ready'}).expect('Cache-Control','no-store');
  assert.equal(await count(f.link),1);
});
test('S06 same-expiry credential replacement refuses both old token and new token on old binding, no replay',async()=>{
  const f=await fixture(),open=command('open');
  await send(f.lead,f.token,open).expect(200);
  const replacement=randomBytes(32).toString('hex');
  await sql('UPDATE restaurant_app_devices SET device_token_hash=$2 WHERE id=$1',[f.app,tokenHash(replacement)]);
  for(const token of [f.token,replacement]){
    await send(f.lead,token,open).expect(403,deniedBody);
    await send(f.lead,token).expect(403,deniedBody);
  }
  assert.equal(await count(f.link),1);
  // Fingerprint is append-only; no source re-enrollment or opportunistic adoption.
  await assert.rejects(sql('UPDATE staffed_station.binding_generations SET credential_fingerprint=$2 WHERE binding_id=$1',[f.binding,'0'.repeat(64)]),/immutable Station evidence/);
});
test('S03/S05 scoped reconnect never hands off private guest evidence; named lead accepts once and old shift loses new work',async()=>{
  const f=await fixture(),open=command('open'),guest=command('guest_start',open.requestId);
  await send(f.lead,f.token,open).expect(200);
  await send(f.clerk,f.token,guest).expect(200);
  await send(f.helper,f.token).expect(403,deniedBody);
  await send(f.clerk,f.token).expect(200,{revisionId:guest.requestId,phase:'private'});
  const reset=command('guest_reset',guest.requestId);
  await send(f.clerk,f.token,reset).expect(200);
  const offer=command('offer',reset.requestId,{nextDutyId:f.next.dutyId});
  await send(f.lead,f.token,offer).expect(200);
  await send(f.next,f.token).expect(200,{revisionId:offer.requestId,phase:'pending'});
  const accept=command('accept',offer.requestId);
  await send(f.next,f.token,accept).expect(200,{recorded:accept.requestId,replay:false});
  await send(f.next,f.token,accept).expect(200,{recorded:accept.requestId,replay:true});
  await send(f.lead,f.token).expect(403,deniedBody);
  await send(f.lead,f.token,command('close',accept.requestId)).expect(403,deniedBody);
  const close=command('close',accept.requestId);
  await send(f.next,f.token,close).expect(200);
  assert.equal(await count(f.link),6);
});
test('S03/S06 lost device revocation wins against queued exact retry; restricted or erased employee also denied',async()=>{
  const f=await fixture(),open=command('open');
  await send(f.lead,f.token,open).expect(200);
  const direct=(db)=>verifiedDesk(db,{user:{id:f.lead.userId,role:'customer'}},
    {linkId:f.link,dutyId:f.lead.dutyId},f.token,open);
  const writer=await pool.connect(),reader=await pool.connect();
  let attempt;
  try {
    assert.notEqual(writer.processID,reader.processID);
    await writer.query('BEGIN');
    await writer.query('INSERT INTO staffed_station.revocations(binding_id) VALUES($1)',[f.binding]);
    const pinned={connect:async()=>({query:reader.query.bind(reader),release(){}})};
    attempt=reject(direct(pinned));
    const start=Date.now();let blocked=false;
    while(!blocked&&Date.now()-start<2000){
      blocked=(await pool.query('SELECT $1::int=ANY(pg_blocking_pids($2)) AS waiting',[writer.processID,reader.processID])).rows[0].waiting;
      if(!blocked)await new Promise(r=>setTimeout(r,5));
    }
    assert.ok(blocked);await writer.query('COMMIT');await attempt;
    await send(f.lead,f.token).expect(403,deniedBody);
    assert.equal(await count(f.link),1);
  } finally {await writer.query('ROLLBACK');if(attempt)await attempt;writer.release();reader.release();}
  const g=await fixture();
  await sql('UPDATE users SET is_restricted=true WHERE id=$1',[g.lead.userId]);
  await send(g.lead,g.token,command('open')).expect(403,deniedBody);
  await sql('UPDATE users SET is_restricted=false,pseudonymized_at=now() WHERE id=$1',[g.lead.userId]);
  await send(g.lead,g.token,command('open')).expect(403,deniedBody);
  assert.equal(await count(g.link),0);
});
test('S06 missing canonical token refuses new binding; unrelated role cannot view or alter generation evidence',async()=>{
  const f=await fixture();
  const freshDevice=f.n+50,freshApp=f.n+51,freshBinding=id();
  await sql("INSERT INTO restaurant_devices VALUES($1,$2,$3,$4,'pos','app_device','active')",[freshDevice,f.n+1,f.location,freshApp]);
  await sql("INSERT INTO restaurant_app_devices VALUES($1,$2,$3,'pos','paired',now()+interval '2 hours',NULL)",[freshApp,f.n+1,f.location]);
  await assert.rejects(sql(`INSERT INTO staffed_station.bindings
    SELECT $1,$2,$3,$4,device_token_expires_at,${range}
    FROM restaurant_app_devices WHERE id=$4`,[freshBinding,f.link,freshDevice,freshApp]),/invalid device generation/);
  assert.equal((await sql('SELECT count(*) FROM staffed_station.bindings WHERE id=$1',[freshBinding])).rows[0].count,'0');
  await sql('UPDATE restaurant_app_devices SET device_token_hash=NULL WHERE id=$1',[f.app]);
  await send(f.lead,f.token,command('open')).expect(403,deniedBody);
  const role=await pool.connect();
  try{
    await role.query('SET ROLE fixture_bystander');
    await reject(role.query('SELECT * FROM staffed_station.binding_generations'),'42501');
    await reject(role.query('INSERT INTO staffed_station.binding_generations VALUES(gen_random_uuid(),$1)',['0'.repeat(64)]),'42501');
  }finally{await role.query('RESET ROLE');role.release();}
});

test('S05/S06 a named persisted offer survives outgoing lost device, only the pre-reviewed independent device can accept',async()=>{
  const f=await fixture({separateNextDevice:true}),open=command('open');
  await send(f.lead,f.token,open).expect(200);
  const offer=command('offer',open.requestId,{nextDutyId:f.next.dutyId});
  await send(f.lead,f.token,offer).expect(200);
  await sql('INSERT INTO staffed_station.revocations(binding_id) VALUES($1)',[f.binding]);
  await send(f.lead,f.token).expect(403,deniedBody);
  const accept=command('accept',offer.requestId);
  await send(f.next,f.token,accept).expect(403,deniedBody);
  await send(f.next,f.nextToken).expect(200,{revisionId:offer.requestId,phase:'pending'});
  await send(f.next,f.nextToken,accept).expect(200,{recorded:accept.requestId,replay:false});
  await send(f.next,f.nextToken,accept).expect(200,{recorded:accept.requestId,replay:true});
  await send(f.lead,f.token,command('close',accept.requestId)).expect(403,deniedBody);
  await send(f.next,f.nextToken,command('close',accept.requestId)).expect(200);
  assert.equal(await count(f.link),4);
});
test('S06 concurrent same-expiry canonical credential rotation fences queued desk command before write',async()=>{
  const f=await fixture(),open=command('open'),writer=await pool.connect(),reader=await pool.connect();
  let attempt;
  try{
    assert.notEqual(writer.processID,reader.processID);
    await writer.query('BEGIN');
    await writer.query('UPDATE restaurant_app_devices SET device_token_hash=$2 WHERE id=$1',[f.app,tokenHash(randomBytes(32).toString('hex'))]);
    const pinned={connect:async()=>({query:reader.query.bind(reader),release(){}})};
    attempt=reject(verifiedDesk(pinned,{user:{id:f.lead.userId,role:'customer'}},{linkId:f.link,dutyId:f.lead.dutyId},f.token,open));
    const start=Date.now();let blocked=false;
    while(!blocked&&Date.now()-start<2000){
      blocked=(await pool.query('SELECT $1::int=ANY(pg_blocking_pids($2)) AS waiting',[writer.processID,reader.processID])).rows[0].waiting;
      if(!blocked)await new Promise(r=>setTimeout(r,5));
    }
    assert.ok(blocked);await writer.query('COMMIT');await attempt;
    assert.equal(await count(f.link),0);
  }finally{await writer.query('ROLLBACK');if(attempt)await attempt;writer.release();reader.release();}
});

async function privateSite(){
  const f=await opened();await privatePolicy.seed(pool);
  await sql(`UPDATE restaurant_training_completions SET expires_at=now()+interval '1 hour'
    WHERE id BETWEEN $1 AND $2`,[f.n+10,f.n+14]);
  await sql(`INSERT INTO fixture_service_observations
    SELECT $1,$2,service,$3,now()-interval '2 seconds',now()+interval '50 seconds',
      true,false,false,true,true,true,true,'HTG',true FROM unnest(ARRAY['food','cash_out','pickup']) service`,[f.link,f.prev,f.clerk.dutyId]);
  await sql('UPDATE credit_stations SET cash_out_available=true WHERE id=$1',[f.station]);
  return f;
}
const board=(actor,token,authToken=session(actor))=>request(mounted).get(endpoint(actor)+'/availability')
  .set('Authorization','Bearer '+authToken).set('X-Device-Token',token);
const privateQueue=(actor,token,authToken=session(actor))=>request(mounted).get(endpoint(actor)+'/queue')
  .set('Authorization','Bearer '+authToken).set('X-Device-Token',token);
const reassignment=(actor,token,body)=>request(mounted).post(endpoint(actor)+'/reassign')
  .set('Authorization','Bearer '+session(actor)).set('X-Device-Token',token).send(body);
test('S02 verified private board: exact current lead, device and site; never expose alternative sites or source identifiers',async()=>{
  const f=await privateSite(),other=await fixture();
  await board(f.lead,other.token).expect(403,deniedBody);
  await board(f.lead,f.token,session(other.lead)).expect(403,deniedBody);
  await board(f.clerk,f.token).expect(403,deniedBody);
  const result=await board(f.lead,f.token).expect(200).expect('Cache-Control','no-store');
  assert.deepEqual(Object.keys(result.body).sort(),['expires','revisionId','status']);
  assert.equal(result.body.revisionId,f.prev);
  assert.deepEqual(result.body.status,{food:'candidate',pickup:'candidate',cash_out:'candidate'});
  assert(result.body.expires>Date.now()&&result.body.expires<=Date.now()+5000);
  await sql("UPDATE fixture_service_observations SET space_confirmed=false WHERE link_id=$1 AND service='pickup'",[f.link]);
  assert.deepEqual((await board(f.lead,f.token).expect(200)).body.status,{food:'candidate',pickup:'full',cash_out:'candidate'});
});
test('S07 verified board narrows canonical paused/missing/malformed lane settings independently; old staged OFF path stays unchanged',async()=>{
  const f=await privateSite();
  await sql("DELETE FROM logistics_parcel_config WHERE key='base_minor_usd'");
  assert.deepEqual((await board(f.lead,f.token).expect(200)).body.status,{food:'candidate',pickup:'unknown',cash_out:'candidate'});
  // Previous raw fixture projection remains unmounted and byte-compatible;
  // the separate verified path never advertises that candidate.
  assert.equal((await review(pool,f.lead,{action:'availability'})).status.pickup,'candidate');
  await privatePolicy.seed(pool);
  await sql("UPDATE logistics_parcel_config SET value='false'::jsonb WHERE key='station_parcels_enabled'");
  await sql("UPDATE credit_cashback_config SET value=$1::jsonb WHERE key='station_customer_daily_cap_minor'",[JSON.stringify('bad')]);
  assert.deepEqual((await board(f.lead,f.token).expect(200)).body.status,{food:'candidate',pickup:'paused',cash_out:'unknown'});
  await privatePolicy.seed(pool);
  await sql("UPDATE logistics_parcel_config SET value='-1'::jsonb WHERE key='per_km_minor_usd'");
  await sql("DELETE FROM credit_cashback_config WHERE key='station_provisional_caps_minor'");
  assert.deepEqual((await board(f.lead,f.token).expect(200)).body.status,{food:'candidate',pickup:'unknown',cash_out:'unknown'});
  await privatePolicy.seed(pool);
  // Actual query failure on one canonical source should not poison the
  // other lane or the transaction (savepoint rollback is part of the proof).
  await sql('ALTER TABLE logistics_parcel_config RENAME TO logistics_parcel_config_unavailable');
  try{
    assert.deepEqual((await board(f.lead,f.token).expect(200)).body.status,{food:'candidate',pickup:'unknown',cash_out:'candidate'});
  }finally{await sql('ALTER TABLE logistics_parcel_config_unavailable RENAME TO logistics_parcel_config');}
});
test('S02/S07 config pause committed while a private board waits defeats a prior positive observation',async()=>{
  const f=await privateSite(),writer=await pool.connect(),reader=await pool.connect();
  let pending;
  try{
    assert.notEqual(writer.processID,reader.processID);
    await writer.query('BEGIN');
    await writer.query("UPDATE logistics_parcel_config SET value='false'::jsonb WHERE key='enabled'");
    const pinned={connect:async()=>({query:reader.query.bind(reader),release(){}})};
    pending=verifiedReview(pinned,{user:{id:f.lead.userId,role:'customer'}},
      {linkId:f.link,dutyId:f.lead.dutyId},f.token,{action:'availability'},privatePolicy.readers);
    let blocked=false;const start=Date.now();
    while(!blocked&&Date.now()-start<2000){
      blocked=(await pool.query('SELECT $1::int=ANY(pg_blocking_pids($2)) AS waiting',[writer.processID,reader.processID])).rows[0].waiting;
      if(!blocked)await new Promise(r=>setTimeout(r,5));
    }
    assert.ok(blocked);await writer.query('COMMIT');
    const result=await pending;
    assert.deepEqual(result.status,{food:'candidate',pickup:'paused',cash_out:'candidate'});
  }finally{await writer.query('ROLLBACK');if(pending)await pending;writer.release();reader.release();}
});
test('S04 verified queue and reassignment: expired employee denied, qualified lead reassigns exact task and revision once',async()=>{
  const f=await privateSite(),other=await fixture();
  const parcelId=(await observations(f.prev)).find(o=>o.kind==='parcel').source_id,arrivalId=id(),task=id();
  await sql("INSERT INTO logistics_custody_events VALUES($1,$2,$3,'arrived_dest')",[arrivalId,parcelId,f.station]);
  // Creating new work remains outside the verified mounted route. Start
  // from an already observed task in the legacy disposable fixture.
  await review(pool,f.lead,{action:'parcel',deskId:f.prev,requestId:task,assignedId:f.clerk.dutyId,parcelId,arrivalId});
  await privateQueue(f.lead,f.token,session(other.lead)).expect(403,deniedBody);
  let q=await privateQueue(f.clerk,f.token).expect(200);
  assert.equal(q.body.reviews[0].state,'needs_review');
  await sql('UPDATE restaurant_training_completions SET expires_at=clock_timestamp() WHERE id=$1',[f.n+12]);
  await privateQueue(f.clerk,f.token).expect(403,deniedBody);
  q=await privateQueue(f.lead,f.token).expect(200);
  assert.equal(q.body.reviews[0].state,'reassign');
  const move={action:'reassign',deskId:f.prev,requestId:id(),assignedId:f.helper.dutyId,taskId:task,previousId:task};
  await reassignment(f.lead,f.token,{...move,action:'parcel'}).expect(400);
  await reassignment(f.lead,f.token,{...move,assignedId:other.helper.dutyId}).expect(403,deniedBody);
  await reassignment(f.clerk,f.token,move).expect(403,deniedBody);
  await reassignment(f.lead,f.token,move).expect(200,{recorded:move.requestId,replay:false});
  await reassignment(f.lead,f.token,move).expect(200,{recorded:move.requestId,replay:true});
  const newView=await privateQueue(f.helper,f.token).expect(200);
  assert.equal(newView.body.reviews[0].revision,move.requestId);
  const trail=(await sql('SELECT assigned_id,previous_id FROM staffed_station.routing WHERE task_id=$1 ORDER BY seq',[task])).rows;
  assert.deepEqual(trail,[{assigned_id:f.clerk.dutyId,previous_id:null},{assigned_id:f.helper.dutyId,previous_id:task}]);
});

test('S04 verified reassignment waits behind target qualification revocation and preserves earlier task revision',async()=>{
  const f=await privateSite(),parcelId=(await observations(f.prev)).find(o=>o.kind==='parcel').source_id,arrivalId=id(),task=id();
  await sql("INSERT INTO logistics_custody_events VALUES($1,$2,$3,'arrived_dest')",[arrivalId,parcelId,f.station]);
  await review(pool,f.lead,{action:'parcel',deskId:f.prev,requestId:task,assignedId:f.clerk.dutyId,parcelId,arrivalId});
  const move={action:'reassign',deskId:f.prev,requestId:id(),assignedId:f.helper.dutyId,taskId:task,previousId:task};
  const writer=await pool.connect(),reader=await pool.connect();
  let pending;
  try{
    assert.notEqual(writer.processID,reader.processID);
    await writer.query('BEGIN');
    await writer.query('UPDATE restaurant_training_completions SET passed=false WHERE id=$1',[f.n+14]);
    const pinned={connect:async()=>({query:reader.query.bind(reader),release(){}})};
    pending=reject(verifiedReview(pinned,{user:{id:f.lead.userId,role:'customer'}},
      {linkId:f.link,dutyId:f.lead.dutyId},f.token,move,privatePolicy.readers));
    let blocked=false;const start=Date.now();
    while(!blocked&&Date.now()-start<2000){
      blocked=(await pool.query('SELECT $1::int=ANY(pg_blocking_pids($2)) AS waiting',[writer.processID,reader.processID])).rows[0].waiting;
      if(!blocked)await new Promise(r=>setTimeout(r,5));
    }
    assert.ok(blocked);await writer.query('COMMIT');await pending;
    const trail=(await sql('SELECT assigned_id,previous_id FROM staffed_station.routing WHERE task_id=$1 ORDER BY seq',[task])).rows;
    assert.deepEqual(trail,[{assigned_id:f.clerk.dutyId,previous_id:null}]);
  }finally{await writer.query('ROLLBACK');if(pending)await pending;writer.release();reader.release();}
});
