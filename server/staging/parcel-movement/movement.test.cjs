'use strict';

const {test,before,beforeEach,after}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID:id}=require('node:crypto');
const {Pool}=require('pg');
const {review}=require('./movement');
const {masked}=require('./notices');
const {observe}=require('../parcel-depot/depot');
const socket=process.env.DEPOT_TEST_SOCKET;
assert.ok(process.env.NODE_ENV==='test' && /^\/tmp\/oxsteed-depot\.[a-zA-Z0-9]{8}$/.test(socket));
const pool=new Pool({host:socket,database:'parcel_depot_test',user:'synthetic',port:5432,
  statement_timeout:5000,max:8,connectionTimeoutMillis:5000});
const login=user=>new Pool({host:socket,database:'parcel_depot_test',user,port:5432,
  statement_timeout:5000,max:8,connectionTimeoutMillis:5000});
const runtime=login('fx_movement_runtime'),depotRuntime=login('fx_depot_runtime');
const sql=(text,args=[])=>pool.query(text,args);
after(async()=>{await runtime.end();await depotRuntime.end();await pool.end();});
// Only the canonical tracking reader may consult the synthetic pool.
for(const path of ['../../db','../../utils/transaction','../../middleware/errorHandler',
  '../../services/creditCashbackService','../../utils/currencyPrecision','../../utils/appError',
  '../../services/localDeliveryIntegrity','../../services/deliveryDriverAdmission']){
  const filename=require.resolve(path);
  const stub=path==='../../db'?{query(text,args){
    assert.match(text,/^SELECT (id, tracking_code|event_type, created_at)/);
    return sql(text,args);
  }}:{};
  require.cache[filename]={id:filename,filename,loaded:true,exports:stub};
}
const roles=['origin','dest','driver','spare','sender','recipient','notice','assist','foreign'];
const people=Object.fromEntries(roles.map(role=>[role,id()]));
const sites={origin:id(),dest:id()};
before(async()=>{
  for(const [role,site] of Object.entries(sites))
    await sql("INSERT INTO credit_stations VALUES($1,$2,'HT','active')",[site,people[role]]);
  for(const role of roles)
    await sql("INSERT INTO fixture_identity VALUES($1,$2,$3,$4,now()+interval '2 hours')",
      ['fx_'+role,people[role],id(),sites[role]??null]);
});
// Independent drivers per test. Preserve previous evidence and resource holds.
beforeEach(async()=>{
  for(const role of ['driver','spare']){
    people[role]=id();
    await sql('UPDATE fixture_identity SET person=$1,device=$2 WHERE principal=$3',
      [people[role],id(),'fx_'+role]);
    await sql("INSERT INTO logistics_driver_profiles VALUES($1,'truck','active',100000,'HTG')",[people[role]]);
  }
});
const run=(role,c)=>review(runtime,'fx_'+role,c);
const reject=(p,code='scope')=>assert.rejects(p,e=>e.code===code);
const rows=async(f,table='steps')=>(await sql('SELECT * FROM movement_proof.'+table+' WHERE shipment_id=$1 ORDER BY created_at',[f.ship])).rows;
let serial=100;
async function fixture(local=false,vehicle='truck'){
  const ship=id(),base=id(),manifest=id(),pending=id(),n=serial+=10,relay=id();
  const code='OXST'+String(n).padStart(10,'0');
  const start=new Date(Date.now()-60000),end=new Date(Date.now()+3600000);
  await sql(`INSERT INTO logistics_shipments(id,origin_station_id,dest_station_id,sender_user_id,
    recipient_user_id,driver_user_id,status,service_type,weight_grams,declared_value_minor,currency,
    cold_chain,tracking_code,landmark_note,escrow_state,sender_paid_minor,total_minor)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,9000,3500,'HTG',false,$9,'Private landmark 001','held',1200,1200)`,
    [ship,sites.origin,sites.dest,people.sender,people.recipient,local?people.driver:null,
      local?'at_dest_station':'dropped_off',local?'last_mile':'station_station',code]);
  for(const role of roles.filter(r=>r!=='foreign'))
    await sql('INSERT INTO fixture_scope VALUES($1,$2)',['fx_'+role,ship]);
  const event=async(kind,actor,station,key=id())=>{
    await sql('INSERT INTO logistics_custody_events VALUES($1,$2,$3,$4,$5,clock_timestamp())',
      [key,ship,kind,sites[station]??null,people[actor]]);
    return key;
  };
  await event(local?'arrived_dest':'intake',local?'dest':'origin',local?'dest':'origin',base);
  await sql("INSERT INTO fixture_manifests VALUES($1,$2,$2,$3,2,NULL,NULL,now()+interval '2 hours')",
    [ship,base,people.driver]);
  const pieces=[];
  for(let i=0;i<2;i++){
    const p={pieceId:id(),label:id(),seal:id()};
    await sql('INSERT INTO fixture_pieces VALUES($1,$2,$3,$4)',[ship,p.pieceId,p.label,p.seal]);
    pieces.push(p);
  }
  await sql(`INSERT INTO fixture_routes VALUES($1,$2,$3,'Jacmel','Leogane',42,14,15,$4,$5,$6,true,true)`,
    [ship,local?'last_mile':'linehaul',base,start,end,manifest]);
  const cmd=(action,prev=null,eventId=base,extra={})=>({shipmentId:ship,requestId:id(),
    previousId:prev?.requestId??null,eventId,action,...extra});
  const offer=async(role='driver',kind=vehicle,vehicleId=n,previous=null)=>{
    const capacity={active:true,approved:true,insurance_acknowledged:true,insurance_expires_at:end,
      service_area:{cities:['Jacmel','Leogane']},availability:[{start,end}],max_payload_lbs:100,
      max_pieces:3,cargo_length_in:60,cargo_width_in:40,cargo_height_in:40};
    const car={...capacity,owner_user_id:people[role],vehicle_type:kind,cargo_length_in:kind==='moto'?20:60};
    const key=id();
    await sql("INSERT INTO fixture_offers VALUES($1,$2,$3,$4,$5,$6,now()+interval '5 minutes',true,50000,true)",
      [key,ship,people[role],vehicleId,capacity,car]);
    return cmd('accept',previous,base,{offerId:key,manifestId:manifest});
  };
  const accept=await offer();
  if(local){
    await sql("INSERT INTO delivery_jobs VALUES($1,$2,$1,'assigned')",[n,people.driver]);
    await sql("INSERT INTO delivery_job_stops VALUES($1,$2,'dropoff')",[n+1,n]);
    await sql("INSERT INTO delivery_phone_relays VALUES($1,$2,$3,$4,'active','dropoff')",[relay,n,n+1,people.driver]);
    await sql("INSERT INTO fixture_last_mile VALUES($1,$2,$3,$4,NULL,now()+interval '1 hour')",[ship,n,n+1,relay]);
  }
  const project={shipmentId:ship,eventId:local?base:await event('created','sender','origin'),action:'project'};
  for(const party of ['sender','recipient'])
    await sql('INSERT INTO fixture_opt_in VALUES($1,$2,$3,$4,$5,true,true,true,$6)',
      [ship,party,people[party],party==='sender'?'fr':'ht',party==='sender'?'email':'sms',id()]);
  return {ship,base,manifest,pieces,cmd,event,offer,accept,local,project,code,relay,n,pending};
}

async function boundary(f,prev,role,kind){
  for(const p of f.pieces){
    await sql(`INSERT INTO fixture_checks(id,shipment_id,previous_id,manifest_id,piece_id,label,seal,
      site,person,device,driver_id,kind)
      SELECT $1,$2,$3,$4,$5,$6,$7,site,person,device,$8,$9 FROM fixture_identity WHERE principal=$10`,
      [id(),f.ship,prev.requestId,f.manifest,p.pieceId,p.label,p.seal,people.driver,kind,'fx_'+role]);
  }
}
async function departing(f){
  await run('driver',f.accept);
  const site=f.local?'dest':'origin';
  await f.event(f.local?'handoff_pending':'driver_accepted','driver',site);
  await boundary(f,f.accept,site,'load');
  const departure=await f.event(f.local?'out_for_delivery':'dispatched',site,site);
  await sql('UPDATE logistics_shipments SET status=$1,driver_user_id=$2 WHERE id=$3',
    [f.local?'out_for_delivery':'in_transit',people.driver,f.ship]);
  const cmd=f.cmd('departure',f.accept,departure);
  await run(site,cmd);
  return cmd;
}

test('D07: project both parties once in their selected languages and mask canonical tracking',async()=>{
  const f=await fixture();
  const [a,b]=await Promise.all([run('notice',f.project),run('notice',f.project)]);
  assert.deepEqual(a,b);
  assert.deepEqual(a,[{party:'sender',state:'queued',channel:'email',locale:'fr',text:'Colis enregistré'},
    {party:'recipient',state:'queued',channel:'sms',locale:'ht',text:'Pakè anrejistre'}]);
  assert.equal((await rows(f,'notices')).length,2);
  const {trackPublic}=require('../../services/oxsteedLogisticsService');
  const view=masked(await trackPublic({trackingCode:f.code}));
  assert.deepEqual(view,{status:'dropped_off',reference:'••••'+f.code.slice(-4)});
});
test('D09: assignment evidence and departure require the assigned driver and canonical dispatch',async()=>{
  const f=await fixture();
  await departing(f);
  assert.deepEqual((await rows(f)).map(r=>r.action),['accept','departure']);
});
test('D10: a truck with a landmark and no coordinates can start recipient review',async()=>{
  const f=await fixture(true);
  await departing(f);
  assert.equal((await rows(f))[0].refs.binding.relay,f.relay);
});

test('D07: opt-outs, unknown locale and unverified channels queue assisted review with no contact data',async()=>{
  for(const patch of ["locale='xx'",'allowed=false','verified=false','policy_allows=false',
      "channel='fax'",'revision=NULL','person=gen_random_uuid()']){
    const f=await fixture();
    await sql("UPDATE fixture_opt_in SET "+patch+" WHERE shipment_id=$1 AND party='recipient'",[f.ship]);
    const result=await run('notice',f.project);
    assert.deepEqual(result[1],{party:'recipient',state:'assisted'});
    assert.equal((await rows(f,'assistance')).length,1);
    assert.deepEqual(await run('assist',{...f.project,action:'assist'}),
      [{party:'recipient',reason:'no_channel',caseId:null}]);
  }
});

test('D07: failed notice and revoked consent stay assisted across replay with a scoped case reference',async()=>{
  const f=await fixture(),caseId=id();
  await run('notice',f.project);
  const fail={...f.project,action:'failed',party:'recipient'};
  await Promise.all([run('notice',fail),run('notice',fail)]);
  await sql("UPDATE fixture_opt_in SET allowed=false WHERE shipment_id=$1 AND party='sender'",[f.ship]);
  await sql('INSERT INTO fixture_support VALUES($1,$2,$3)',[f.ship,f.project.eventId,caseId]);
  const again=await run('notice',f.project);
  assert.deepEqual(again.map(x=>x.state),['assisted','assisted']);
  assert.deepEqual(await run('assist',{...f.project,action:'assist'}),[
    {party:'recipient',reason:'failed',caseId},{party:'sender',reason:'withdrawn',caseId}]);
  assert.equal((await rows(f,'notices')).length,2);
  await reject(run('driver',fail));
  await reject(run('recipient',{...f.project,action:'assist'}));
  await reject(run('notice',{...fail,phone:'private'}),'input');
});

test('D07: event-specific notices cover five locales and never expose a raw identifier',async()=>{
  for(const locale of ['en','es','fr','ht','ar']){
    const f=await fixture();
    await sql("UPDATE fixture_opt_in SET locale=$1 WHERE shipment_id=$2",[locale,f.ship]);
    for(const kind of ['reweighed','sender_consent','dispatched','arrived_dest','out_for_delivery','exception','returned','delivered']){
      const key=await f.event(kind,'origin','origin');
      const preview=await run('notice',{...f.project,eventId:key});
      assert.ok(preview.every(p=>p.locale===locale && p.text?.length));
      for(const secret of [f.code,f.ship,key,'Private landmark',people.sender,people.recipient,'3500'])
        assert.ok(!JSON.stringify(preview).includes(secret));
    }
  }
});

test('D07: cross-parcel and unsupported events are denied; failure rolls back both notices',async()=>{
  const f=await fixture(),g=await fixture();
  await reject(run('notice',{...f.project,eventId:g.project.eventId}),'source');
  await reject(run('notice',{...f.project,eventId:f.base}),'source');
  await sql(`CREATE FUNCTION fail_notice() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.party='recipient' THEN RAISE EXCEPTION 'synthetic failure'; END IF; RETURN NEW; END $$;
    CREATE TRIGGER fail_notice BEFORE INSERT ON movement_proof.notices
      FOR EACH ROW EXECUTE FUNCTION fail_notice()`);
  try{await reject(run('notice',f.project),'P0001');}
  finally{await sql('DROP TRIGGER fail_notice ON movement_proof.notices; DROP FUNCTION fail_notice()');}
  assert.equal((await rows(f,'notices')).length,0);
  await run('notice',f.project);
  assert.equal((await rows(f,'notices')).length,2);
});

async function race(promises,code){
  const result=await Promise.allSettled(promises);
  assert.equal(result.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(result.find(x=>x.status==='rejected').reason.code,code);
  return result.findIndex(x=>x.status==='fulfilled');
}

test('D09: expired offers, inactive drivers, bond shortage and wrong currency cannot be accepted',async()=>{
  const f=await fixture();
  await reject(run('spare',f.accept));
  await reject(run('foreign',f.accept));
  await sql("UPDATE logistics_driver_profiles SET status='suspended' WHERE user_id=$1",[people.driver]);
  await reject(run('driver',f.accept),'driver');
  await sql("UPDATE logistics_driver_profiles SET status='active',bond_currency='USD' WHERE user_id=$1",[people.driver]);
  await reject(run('driver',f.accept),'bond');
  await sql("UPDATE logistics_driver_profiles SET bond_currency='HTG' WHERE user_id=$1",[people.driver]);
  await sql('UPDATE fixture_offers SET available_bond=3499 WHERE id=$1',[f.accept.offerId]);
  await reject(run('driver',f.accept),'bond');
  await sql('UPDATE fixture_offers SET available_bond=3500,expires_at=now() WHERE id=$1',[f.accept.offerId]);
  await reject(run('driver',f.accept),'expired');
  assert.equal((await rows(f)).length,0);
});

test('D09: same station, unstaffed destination or an inactive network node never implies a second depot',async()=>{
  const f=await fixture();
  await sql('UPDATE logistics_shipments SET dest_station_id=origin_station_id WHERE id=$1',[f.ship]);
  await reject(run('driver',f.accept),'site');
  await sql('UPDATE logistics_shipments SET dest_station_id=$1 WHERE id=$2',[sites.dest,f.ship]);
  await sql('UPDATE fixture_routes SET destination_staffed=false WHERE shipment_id=$1',[f.ship]);
  await reject(run('driver',f.accept),'site');
  await sql('UPDATE fixture_routes SET destination_staffed=true WHERE shipment_id=$1',[f.ship]);
  await sql("UPDATE credit_stations SET status='closed' WHERE id=$1",[sites.dest]);
  try{await reject(run('driver',f.accept),'site');}
  finally{await sql("UPDATE credit_stations SET status='active' WHERE id=$1",[sites.dest]);}
});

test('D09: overlapping driver reviews wait on distinct PostgreSQL connections; only one wins',async()=>{
  const f=await fixture(),g=await fixture(),gate=await pool.connect();
  let pending,n=0;
  try{
    await gate.query('BEGIN');
    await gate.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['local-delivery:driver:'+people.driver]);
    pending=race([run('driver',f.accept),run('driver',g.accept)],'busy');
    for(let i=0;i<150;i++){
      n=(await gate.query("SELECT count(*)::int AS n FROM pg_locks WHERE locktype='advisory' AND NOT granted")).rows[0].n;
      if(n===2) break;
      await new Promise(done=>setTimeout(done,5));
    }
    await gate.query('COMMIT');
  }finally{await gate.query('ROLLBACK');gate.release();}
  const winner=await pending;
  assert.equal(n,2);
  const [held,blocked]=winner===0?[f,g]:[g,f];
  await sql("DELETE FROM fixture_scope WHERE shipment_id=$1 AND principal='fx_driver'",[held.ship]);
  await reject(run('driver',blocked.accept),'busy');
});

test('D09: a vehicle has no second overlapping review, even with a different driver',async()=>{
  const f=await fixture(),g=await fixture(),other=await g.offer('spare','truck',f.n);
  await race([run('driver',f.accept),run('spare',other)],'busy');
});

test('D09: dropout before dispatch permits one replacement; a replay cannot reclaim custody',async()=>{
  const f=await fixture();
  await run('driver',f.accept);
  const withdraw=f.cmd('withdraw',f.accept);
  await reject(run('spare',withdraw));
  await run('driver',withdraw);
  const a=await f.offer('spare','truck',f.n+2,withdraw);
  const b=await f.offer('spare','truck',f.n+3,withdraw);
  await race([run('spare',a),run('spare',b)],'stale');
  assert.equal((await run('driver',f.accept)).replay,true);
  assert.deepEqual((await rows(f)).map(r=>r.actor_id),[people.driver,people.driver,people.spare]);
  const canonical=await sql('SELECT status,driver_user_id FROM logistics_shipments WHERE id=$1',[f.ship]);
  assert.deepEqual(canonical.rows,[{status:'dropped_off',driver_user_id:null}]);
});

test('D09: capacity, service area, schedule, piece count and vehicle owner fail closed',async()=>{
  for(const patch of [{max_pieces:1},{max_payload_lbs:5},{service_area:{}},{availability:[]},
    {insurance_acknowledged:false},{owner_user_id:id()},{cargo_height_in:14}]){
    const f=await fixture();
    await sql('UPDATE fixture_offers SET vehicle_capacity=vehicle_capacity || $1::jsonb WHERE id=$2',
      [patch,f.accept.offerId]);
    await reject(run('driver',f.accept),patch.owner_user_id?'driver':'capacity');
  }
});

test('D09: an operator cannot withdraw a dispatched parcel or falsify a departure',async()=>{
  const f=await fixture(),g=await fixture();
  const d=await departing(f);
  await reject(run('driver',f.cmd('withdraw',d)),'sequence');
  await reject(run('origin',{...d,eventId:g.base}),'conflict');
  await reject(run('dest',d),'conflict');
  assert.equal((await rows(f)).length,2);
});

async function incoming(f,d,missing=false){
  await sql(`UPDATE logistics_shipments SET pending_handoff='dest_receipt',
    pending_handoff_by=driver_user_id,pending_handoff_at=clock_timestamp() WHERE id=$1`,[f.ship]);
  await f.event('handoff_pending','driver','dest',f.pending);
  await sql('UPDATE fixture_manifests SET anchor_id=$1,prior_event_id=$2 WHERE shipment_id=$3',
    [f.pending,d.eventId,f.ship]);
  for(const [i,piece] of f.pieces.entries()){
    const present={action:'present',requestId:id(),previousId:null,shipmentId:f.ship,anchorId:f.pending,...piece};
    await observe(depotRuntime,'fx_driver',present);
    await observe(depotRuntime,'fx_dest',{...present,action:missing && i===1?'missing':'scan',
      requestId:id(),previousId:present.requestId});
  }
  await sql("UPDATE logistics_shipments SET status='at_dest_station',pending_handoff=NULL,pending_handoff_by=NULL WHERE id=$1",[f.ship]);
  return f.cmd('arrival',d,await f.event('arrived_dest','dest','dest'));
}

test('D09: destination requires every existing D05 piece scan; canonical whole-parcel status is insufficient',async()=>{
  const f=await fixture(),d=await departing(f),arrival=await incoming(f,d,true);
  await reject(run('dest',arrival),'incomplete');
  assert.equal((await rows(f)).at(-1).action,'departure');
});

test('D09: complete two-piece arrival records one destination review under concurrent replay',async()=>{
  const f=await fixture(),d=await departing(f),arrival=await incoming(f,d);
  await reject(run('origin',arrival));
  const result=await Promise.all([run('dest',arrival),run('dest',arrival)]);
  assert.deepEqual(result.map(r=>r.replay).sort(),[false,true]);
  assert.equal((await rows(f)).length,3);
});

async function receipt(f,d){
  const key=id();
  await sql(`INSERT INTO fixture_receipts VALUES($1,$2,$3,$4,$5,$6,$7,$8,now()+interval '10 minutes')`,
    [key,f.ship,f.manifest,people.recipient,people.driver,d.eventId,d.requestId,f.n+1]);
  return f.cmd('recipient_review',d,d.eventId,{receiptId:key});
}

test('D10: oversized moto is denied but a compatible truck may carry the same consignment',async()=>{
  const f=await fixture(true,'moto');
  await sql("UPDATE logistics_driver_profiles SET vehicle_type='moto' WHERE user_id=$1",[people.driver]);
  await reject(run('driver',f.accept),'capacity');
  assert.equal((await rows(f)).length,0);
  await sql("UPDATE logistics_driver_profiles SET vehicle_type='truck' WHERE user_id=$1",[people.driver]);
  f.accept=await f.offer('driver','truck');
  await departing(f);
});

test('D10: unknown landmark, mismatched stop, inactive relay, wrong job or private coordinates cannot enter review',async()=>{
  const f=await fixture(true);
  await sql('UPDATE logistics_shipments SET landmark_note=NULL WHERE id=$1',[f.ship]);
  await reject(run('driver',f.accept),'relay');
  await sql("UPDATE logistics_shipments SET landmark_note='Private landmark 001' WHERE id=$1",[f.ship]);
  await sql("UPDATE delivery_job_stops SET stop_type='pickup' WHERE id=$1",[f.n+1]);
  await reject(run('driver',f.accept),'relay');
  await sql("UPDATE delivery_job_stops SET stop_type='dropoff' WHERE id=$1",[f.n+1]);
  await sql("UPDATE delivery_phone_relays SET status='ended' WHERE id=$1",[f.relay]);
  await reject(run('driver',f.accept),'relay');
  await sql("UPDATE delivery_phone_relays SET status='active' WHERE id=$1",[f.relay]);
  await sql('UPDATE delivery_jobs SET internal_driver_user_id=$1 WHERE id=$2',[people.spare,f.n]);
  await reject(run('driver',f.accept),'relay');
  await reject(run('driver',{...f.accept,lat:18.5,lng:-72.3}),'input');
  assert.equal((await rows(f)).length,0);
});

test('D10: only the exact recipient, stop, manifest, release and current binding can acknowledge',async()=>{
  const f=await fixture(true),d=await departing(f),c=await receipt(f,d);
  for(const role of ['driver','spare','dest','sender']) await reject(run(role,c));
  await reject(run('recipient',{...c,receiptId:id()}),'receipt');
  for(const patch of ['stop_id=0','manifest_id=gen_random_uuid()','driver_id=gen_random_uuid()',
      'recipient=gen_random_uuid()','release_event=gen_random_uuid()','previous_id=gen_random_uuid()','expires_at=now()']){
    const bad=await receipt(f,d);
    await sql('UPDATE fixture_receipts SET '+patch+' WHERE id=$1',[bad.receiptId]);
    await reject(run('recipient',bad),'receipt');
  }
  await sql("UPDATE delivery_phone_relays SET status='ended' WHERE id=$1",[f.relay]);
  await reject(run('recipient',c),'relay');
  assert.equal((await rows(f)).length,2);
});

test('D10: recipient retries preserve a single review without delivery, settlement or private landmark data',async()=>{
  const f=await fixture(true),pin=id();
  await sql('UPDATE fixture_last_mile SET pin_ref=$1 WHERE shipment_id=$2',[pin,f.ship]);
  const d=await departing(f),c=await receipt(f,d);
  const result=await Promise.all([run('recipient',c),run('recipient',c)]);
  assert.deepEqual(result.map(r=>r.replay).sort(),[false,true]);
  await reject(run('recipient',await receipt(f,d)),'stale');
  const history=await rows(f);
  assert.equal(history.length,3);
  for(const privateValue of [pin,f.code,'Private landmark','relay_number','target_phone','landmark_note'])
    assert.ok(!JSON.stringify(history).includes(privateValue));
  const {rows:[state]}=await sql('SELECT status,escrow_state,sender_paid_minor FROM logistics_shipments WHERE id=$1',[f.ship]);
  assert.deepEqual(state,{status:'out_for_delivery',escrow_state:'held',sender_paid_minor:'1200'});
  assert.equal((await sql("SELECT id FROM logistics_custody_events WHERE shipment_id=$1 AND event_type='delivered'",[f.ship])).rowCount,0);
});

async function stopped(f,d,reason='unsafe_route'){
  const stop=f.cmd('safe_stop',d,d.eventId,{reason});
  await run('driver',stop);
  await sql("UPDATE logistics_shipments SET exception_from_status=status,status='exception' WHERE id=$1",[f.ship]);
  const exception=await f.event('exception','driver',null);
  const abort=f.cmd('abort',stop,exception,{custodianId:people.dest,stationId:sites.dest});
  return {stop,abort};
}

test('D11: a safety report survives later driver suspension and never records a completed trip',async()=>{
  const f=await fixture(),d=await departing(f);
  await sql("UPDATE logistics_driver_profiles SET status='suspended' WHERE user_id=$1",[people.driver]);
  const {stop,abort}=await stopped(f,d);
  await reject(run('spare',abort));
  await reject(run('driver',{...abort,custodianId:people.origin}),'custodian');
  await run('driver',abort);
  const received=f.cmd('station_review',abort,abort.eventId,{manifestId:f.manifest});
  await reject(run('origin',received));
  await reject(run('driver',received));
  await reject(run('dest',received),'scan');
  await boundary(f,abort,'dest','return');
  const pair=await Promise.all([run('dest',received),run('dest',received)]);
  assert.deepEqual(pair.map(r=>r.replay).sort(),[false,true]);
  assert.equal((await run('driver',stop)).replay,true);
  assert.deepEqual((await rows(f)).map(r=>r.action),['accept','departure','safe_stop','abort','station_review']);
  assert.deepEqual((await sql('SELECT status,escrow_state FROM logistics_shipments WHERE id=$1',[f.ship])).rows,
    [{status:'exception',escrow_state:'held'}]);
});

test('D11: a missing exception, altered seal or wrong actor cannot prove a return',async()=>{
  const f=await fixture(true),d=await departing(f);
  const {abort}=await stopped(f,d,'wrong_landmark');
  await reject(run('driver',{...abort,eventId:d.eventId}),'source');
  await run('driver',abort);
  const received=f.cmd('station_review',abort,abort.eventId,{manifestId:f.manifest});
  await sql('UPDATE fixture_pieces SET seal=gen_random_uuid() WHERE shipment_id=$1',[f.ship]);
  await reject(run('dest',received),'manifest');
  await reject(run('recipient',await receipt(f,d)),'stale');
  assert.equal((await rows(f)).length,4);
});

test('D11: competing safety and recipient reports cannot both consume departure',async()=>{
  const f=await fixture(true),d=await departing(f),c=await receipt(f,d);
  const stop=f.cmd('safe_stop',d,d.eventId,{reason:'breakdown'});
  await race([run('driver',stop),run('recipient',c)],'stale');
  assert.equal((await rows(f)).length,3);
  assert.equal((await sql('SELECT status FROM logistics_shipments WHERE id=$1',[f.ship])).rows[0].status,'out_for_delivery');
});

test('D11: abort cannot skip canonical exception or choose an unnamed custodian',async()=>{
  const f=await fixture(),d=await departing(f),stop=f.cmd('safe_stop',d,d.eventId,{reason:'unreachable'});
  await reject(run('spare',stop));
  await reject(run('driver',{...stop,reason:'private details'}),'input');
  await run('driver',stop);
  const abort=f.cmd('abort',stop,d.eventId,{stationId:sites.dest,custodianId:people.dest});
  await reject(run('driver',abort),'state');
  await reject(run('driver',{...abort,custodianId:null}),'input');
});

test('Restricted roles cannot change assignments, custody, price, receipt, preference or evidence rows',async()=>{
  const f=await fixture(true);
  await run('driver',f.accept);
  const db=await pool.connect();
  try{
    await db.query('SET ROLE fx_driver');
    for(const statement of ['UPDATE logistics_shipments SET status=\'delivered\'',
      'UPDATE logistics_shipments SET total_minor=0','DELETE FROM logistics_custody_events',
      'DELETE FROM delivery_phone_relays','DELETE FROM fixture_receipts','DELETE FROM movement_proof.steps',
      'SELECT * FROM fixture_opt_in','SELECT * FROM movement_proof.notices','UPDATE fixture_offers SET active=true'])
      await reject(db.query(statement),'42501');
    await db.query('RESET ROLE');
    await db.query('SET ROLE fx_foreign');
    for(const table of ['logistics_shipments','logistics_driver_profiles','fixture_routes','fixture_receipts',
      'delivery_jobs','delivery_job_stops','delivery_phone_relays','fixture_offers'])
      assert.equal((await db.query('SELECT '+(table==='logistics_shipments'?'id':'*')+' FROM '+table)).rowCount,0);
    await reject(db.query('SELECT * FROM logistics_shipments'),'42501');
    await reject(db.query('SELECT * FROM movement_proof.steps'),'42501');
  }finally{await db.query('RESET ROLE');db.release();}
});

test('Harness: no operational commands, provider calls, false closure, fee, penalty or test bypass',async()=>{
  const f=await fixture();
  for(const action of ['send','charge','pay','collect','penalty','release','deliver','dispatch','close','__proto__'])
    await reject(run('driver',{...f.accept,action}),'input');
  for(const extra of [{cash:0},{compensation:1},{fee:1},{pickupCode:'private'},{status:'delivered'}])
    await reject(run('driver',{...f.accept,...extra}),'input');
  const old=process.env.NODE_ENV;
  try{
    process.env.NODE_ENV='development';
    await reject(review({connect(){throw Error('unexpected connection');}},'fx_driver',f.accept));
  }finally{process.env.NODE_ENV=old;}
  assert.deepEqual(await rows(f),[]);
});

test('D09: seal, person and device in the load scans must match every bound piece',async()=>{
  const f=await fixture();
  await run('driver',f.accept);
  await f.event('driver_accepted','driver','origin');
  await boundary(f,f.accept,'origin','load');
  const departure=f.cmd('departure',f.accept,await f.event('dispatched','origin','origin'));
  await sql("UPDATE logistics_shipments SET status='in_transit',driver_user_id=$1 WHERE id=$2",[people.driver,f.ship]);
  const p=f.pieces[1];
  for(const field of ['person','driver_id','device','seal','label','manifest_id']){
    const {rows:[original]}=await sql('SELECT '+field+' AS value FROM fixture_checks WHERE piece_id=$1',[p.pieceId]);
    await sql('UPDATE fixture_checks SET '+field+'=gen_random_uuid() WHERE piece_id=$1',[p.pieceId]);
    await reject(run('origin',departure),'scan');
    await sql('UPDATE fixture_checks SET '+field+'=$1 WHERE piece_id=$2',[original.value,p.pieceId]);
  }
  await sql('DELETE FROM fixture_checks WHERE piece_id=$1',[p.pieceId]);
  await reject(run('origin',departure),'scan');
  assert.equal((await rows(f)).length,1);
});

test('D09: driver assignment in canonical Logistics blocks withdrawal and candidate substitution',async()=>{
  const f=await fixture();
  await run('driver',f.accept);
  await sql("UPDATE logistics_shipments SET driver_user_id=$1,pending_handoff='dispatch' WHERE id=$2",[people.driver,f.ship]);
  await reject(run('driver',f.cmd('withdraw',f.accept)),'state');
  await reject(run('spare',await f.offer('spare','truck',f.n+4,f.accept)),'sequence');
  assert.equal((await rows(f)).length,1);
});

test('D09: revised route after acceptance invalidates departure',async()=>{
  const f=await fixture();
  await run('driver',f.accept);
  await sql("UPDATE fixture_routes SET ends_at=ends_at+interval '10 minutes' WHERE shipment_id=$1",[f.ship]);
  await reject(run('origin',f.cmd('departure',f.accept)),'route');
});

test('D10: relay reference tied to a different job blocks otherwise matching recipient proof',async()=>{
  const f=await fixture(true),g=await fixture(true),d=await departing(f),c=await receipt(f,d);
  await sql('UPDATE delivery_phone_relays SET delivery_job_id=$1 WHERE id=$2',[g.n,f.relay]);
  await reject(run('recipient',c),'relay');
  assert.equal((await rows(f)).length,2);
});

test('D11: a late safety escalation remains possible after a recipient observation',async()=>{
  const f=await fixture(true),d=await departing(f),review=await receipt(f,d);
  await run('recipient',review);
  const safety=f.cmd('safe_stop',review,d.eventId,{reason:'unsafe_route'});
  await run('driver',safety);
  const query={action:'safety_queue',shipmentId:f.ship};
  assert.deepEqual(await run('assist',query),[{requestId:safety.requestId,reason:'unsafe_route'}]);
  await reject(run('notice',query));
  await reject(run('driver',query));
  await sql("DELETE FROM fixture_scope WHERE principal='fx_assist' AND shipment_id=$1",[f.ship]);
  assert.deepEqual(await run('assist',query),[]);
});

test('D11: a different station device or altered seal cannot acknowledge an abort',async()=>{
  const f=await fixture(),d=await departing(f);
  const {abort}=await stopped(f,d);
  await run('driver',abort);
  await boundary(f,abort,'dest','return');
  const receive=f.cmd('station_review',abort,abort.eventId,{manifestId:f.manifest});
  await sql("UPDATE fixture_checks SET device=gen_random_uuid() WHERE shipment_id=$1 AND kind='return'",[f.ship]);
  await reject(run('dest',receive),'scan');
  assert.equal((await rows(f)).at(-1).action,'abort');
});

test('D07/D11: assisted and notice roles cannot select private shipment fields or operational step history',async()=>{
  const f=await fixture(true);
  const db=await pool.connect();
  try{
    for(const role of ['fx_assist','fx_notice']){
      await db.query('SET ROLE '+role);
      for(const text of ['SELECT landmark_note FROM logistics_shipments','SELECT * FROM movement_proof.steps',
        'SELECT * FROM delivery_phone_relays','SELECT * FROM fixture_checks','SELECT * FROM fixture_receipts'])
        await reject(db.query(text),'42501');
      await db.query('RESET ROLE');
    }
  }finally{await db.query('RESET ROLE');db.release();}
  assert.equal((await rows(f)).length,0);
});

test('actual restricted caller logins cannot forge driver reservations or notice intents, or assume dispatch credentials',async()=>{
 const f=await fixture(),driver=login('fx_driver'),noticeCaller=login('fx_notice');
 try{
   const identity=await driver.query("SELECT session_user::text AS session,current_user::text AS current,pg_has_role(current_user,'fx_movement_runtime','MEMBER') AS writer");
   assert.deepEqual(identity.rows,[{session:'fx_driver',current:'fx_driver',writer:false}]);
   await reject(driver.query(`INSERT INTO movement_proof.steps(shipment_id,request_id,previous_id,actor_id,device_id,anchor_id,action,
      offer_id,driver_id,vehicle_id,manifest_id,time_window,command,refs)
      SELECT r.shipment_id,$2,NULL,i.person,i.device,r.anchor_id,'accept',o.id,o.driver_id,o.vehicle_id,r.manifest_id,
        tstzrange(r.starts_at,r.ends_at,'[)'),'{}','{}' FROM fixture_routes r JOIN fixture_offers o ON o.shipment_id=r.shipment_id
        JOIN fixture_identity i ON i.person=o.driver_id WHERE r.shipment_id=$1 AND o.id=$3`,[f.ship,id(),f.accept.offerId]),'42501');
   await reject(driver.query('SET ROLE fx_movement_runtime'),'42501');
   await reject(driver.query('SET ROLE fx_depot_runtime'),'42501');
   await reject(driver.query('SET ROLE depot_fixture_owner'),'42501');
   await reject(driver.query('SET ROLE fx_origin'),'42501');
   await reject(driver.query('SELECT fixture_movement_lock()'),'42501');
   await reject(driver.query('SELECT fixture_append_step($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)',
     ['fx_driver',f.ship,id(),null,people.driver,id(),f.base,'accept',f.accept.offerId,people.driver,'1',f.manifest,new Date(),new Date(Date.now()+60000),'{}','{}']),'42501');
   await reject(driver.query('SELECT landmark_note,recipient_phone,pickup_code_hash FROM logistics_shipments'),'42501');
   await reject(noticeCaller.query("INSERT INTO movement_proof.notices(shipment_id,event_id,party,template,locale,channel,revision) VALUES($1,$2,'sender','review','en','email',$3)",[f.ship,f.project.eventId,id()]),'42501');
   await reject(noticeCaller.query('INSERT INTO movement_proof.assistance DEFAULT VALUES'),'42501');
   await reject(noticeCaller.query('SET ROLE fx_movement_runtime'),'42501');
   await reject(noticeCaller.query('SELECT fixture_project_notice($1,$2,$3,$4,$5,$6,$7,$8,$9)',[people.notice,id(),f.ship,f.project.eventId,'sender','review','en','email',id()]),'42501');
 }finally{await driver.end();await noticeCaller.end();}
 const r=await runtime.query("SELECT session_user::text AS session,current_user::text AS current,rolsuper,rolcreaterole,rolcreatedb,rolbypassrls,pg_has_role(current_user,'depot_fixture_owner','MEMBER') AS owner FROM pg_roles WHERE rolname=current_user");
 assert.deepEqual(r.rows,[{session:'fx_movement_runtime',current:'fx_movement_runtime',rolsuper:false,rolcreaterole:false,rolcreatedb:false,rolbypassrls:false,owner:false}]);
 await reject(runtime.query('INSERT INTO movement_proof.steps DEFAULT VALUES'),'42501');
 await reject(runtime.query('INSERT INTO movement_proof.notices DEFAULT VALUES'),'42501');
 assert.deepEqual(await rows(f),[]);assert.deepEqual(await rows(f,'notices'),[]);
 await run('driver',f.accept);await run('notice',f.project);
 assert.equal((await rows(f)).length,1);assert.equal((await rows(f,'notices')).length,2);
});

test('last-mile relay and recipient evidence must have finite expiry, never imply delivery',async()=>{
 const f=await fixture(true);
 await sql("UPDATE fixture_last_mile SET valid_until='infinity' WHERE shipment_id=$1",[f.ship]);
 await reject(run('driver',f.accept),'relay');
 await sql("UPDATE fixture_last_mile SET valid_until=now()+interval '1 hour' WHERE shipment_id=$1",[f.ship]);
 const d=await departing(f),c=await receipt(f,d);
 await sql("UPDATE fixture_receipts SET expires_at='infinity' WHERE id=$1",[c.receiptId]);
 await reject(run('recipient',c),'receipt');
 await sql("UPDATE fixture_receipts SET expires_at=now()+interval '1 hour' WHERE id=$1",[c.receiptId]);
 await run('recipient',c);
 assert.equal((await sql('SELECT status FROM logistics_shipments WHERE id=$1',[f.ship])).rows[0].status,'out_for_delivery');
});
