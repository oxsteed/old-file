'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {database,fixture,plan,id,native}=require('./dockSchedulingFixture.cjs');
const gate=require('../services/dockGate'),ops=require('../services/dockOperations');
const {Pool}=require('pg');
assert.equal(process.env.DOCK_TEST_SCORECARD,'1');assert.equal(native,true);
const routine='dock_carrier_scorecard(uuid,text,uuid,uuid,date,date)';
const nextDay=(d,n)=>new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10);
test('staged carrier scorecard aggregates only actual staff observations on native PostgreSQL',async t=>{
  const pool=await database();t.after(()=>pool.end());
  const {q,site,runtime,staff,one,two,other,operationReadPool,operationWritePool,yardReadPool,yardWritePool}=await fixture(pool);
  t.after(()=>Promise.all([operationReadPool.end(),operationWritePool.end(),yardReadPool.end(),yardWritePool.end()]));
  await q(require('node:fs').readFileSync(require('node:path').join(__dirname,'../staging/wms/runtime-roles.sql'),'utf8'));
  // Dispose-only known source-derived inherited WMS routine prerequisite.
  await q('GRANT EXECUTE ON FUNCTION wms_destinations(uuid,uuid,text,boolean) TO oxsteed_wms_operator; REVOKE EXECUTE ON FUNCTION wms_destinations(uuid,uuid,text,boolean) FROM PUBLIC');
  await ops.verifyOperationPools(operationReadPool,operationWritePool);
  await q(`CREATE ROLE dock_scorecard_reader_test LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
    GRANT USAGE ON SCHEMA public TO dock_scorecard_reader_test;
    GRANT EXECUTE ON FUNCTION ${routine} TO dock_scorecard_reader_test`);
  const reader=new Pool({host:process.env.WMS_TEST_SOCKET,port:5432,user:'dock_scorecard_reader_test',database:'postgres',max:2});
  t.after(()=>reader.end());
  const now=new Date((await q('SELECT clock_timestamp() AS t'))[0].t), offset=12-now.getUTCHours();
  const zone=offset===0?'UTC':'Etc/GMT'+(offset>0?'-':'+')+Math.abs(offset);
  const local=new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
  const utc=now.toISOString().slice(0,10),until=nextDay(utc,1);
  await staff.run({...plan(),zone,first:local,until:nextDay(local,2),blackouts:[],
    hours:[1,2,3,4,5,6,7].map(weekday=>({weekday,opens:0,closes:1440}))});
  await q('INSERT INTO dock_gate_grants(grant_id,active,can_operate) VALUES($1,true,true)',[staff.grant]);
  const book=async(wall,door='A',partner=one)=>{
    const slot=(await partner.slots(local,'LIGHT')).find(r=>r.wall===wall&&r.door===door);
    assert.ok(slot);
    return partner.run({kind:'book',requestId:id(),day:local,load:'LIGHT',planId:slot.planId,door:slot.door,start:slot.start,windowId:null});
  };
  // Use near-current local day (local noon) for determinate synthetic bookings.
  const a=await book('14:00'),b=await book('15:00'),reserved=await book('16:00'),rival=await book('17:00','A',two);
  const arrive=booking=>gate.recordArrival(runtime,staff.actor,staff.grant,{requestId:id(),appointmentId:booking.appointmentId,expected:booking.eventId});
  const seenA=await arrive(a),seenB=await arrive(b),seenRival=await arrive(rival);
  const stage=(seen,expected,stage)=>ops.recordOperation(operationWritePool,staff.actor,staff.grant,
    {requestId:id(),appointmentId:seen.appointmentId,arrivalId:seen.eventId,expected,stage,door:'A'});
  let event=seenA.eventId;
  for(const action of ['door_assigned','at_door','in_progress','completed','departed'])event=(await stage(seenA,event,action)).eventId;
  const bAssigned=await stage(seenB,seenB.eventId,'door_assigned');
  const bReached=await stage(seenB,bAssigned.eventId,'at_door');
  const summarize=async({actor=staff.actor,grant=staff.grant,partner=one.grant,from=utc,to=until,mode='REPEATABLE READ READ ONLY'}={})=>{
    const db=await reader.connect();
    try{
      await db.query('BEGIN ISOLATION LEVEL '+mode);
      const {rows}=await db.query('SELECT public.dock_carrier_scorecard($1,$2,$3,$4,$5,$6) AS evidence',[actor.userId,actor.country,grant,partner,from,to]);
      await db.query('COMMIT');return rows[0].evidence;
    }catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
  };
  await t.test('real non-owner restricted login, default false separate entitlement and bound transaction',async()=>{
    const [who]=await reader.query('SELECT current_user AS role,session_user AS session').then(r=>r.rows);
    assert.deepEqual(who,{role:'dock_scorecard_reader_test',session:'dock_scorecard_reader_test'});
    const allowed=await q(`SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND (left(p.proname,5)='dock_' OR left(p.proname,4)='wms_')
        AND p.prorettype NOT IN ('trigger'::regtype,'event_trigger'::regtype)
        AND has_function_privilege('dock_scorecard_reader_test',p.oid,'EXECUTE') ORDER BY p.proname`);
    assert.deepEqual(allowed,[{proname:'dock_carrier_scorecard'}]);
    for(const sql of ['SELECT * FROM dock_arrivals','SELECT * FROM dock_operational_events','SELECT * FROM dock_grants',
      'DELETE FROM dock_door_claims','SELECT dock_record_arrival(NULL,NULL,NULL,NULL,NULL,NULL,NULL)'])
      await assert.rejects(reader.query(sql),{code:'42501'});
    const [classified]=await q("SELECT data_type FROM information_schema.columns WHERE table_name='dock_gate_grants' AND column_name='can_read_scorecard'");
    assert.equal(require('../security/dataClassification').classifyColumn('public.dock_gate_grants','can_read_scorecard',classified.data_type).protection,'plaintext-justified');
    await assert.rejects(summarize(),{constraint:'dock_denied'});
    await q('UPDATE dock_gate_grants SET can_read_scorecard=true WHERE grant_id=$1',[staff.grant]);
    await assert.rejects(summarize({mode:'READ COMMITTED READ ONLY'}),{code:'23514'});
    await assert.rejects(summarize({mode:'REPEATABLE READ READ WRITE'}),{code:'23514'});
    await assert.rejects(summarize({from:nextDay(utc,-31)}),{code:'23514'});
    await assert.rejects(summarize({to:nextDay(utc,2)}),{code:'23514'});
  });
  await t.test('actual departed and service durations only; reserved and other carrier are never counted',async()=>{
    const data=await summarize();
    assert.deepEqual(Object.keys(data).sort(),['evidence','cohort','fromDay','untilDayExclusive','asOf','observedArrivals','observedAtDoor',
      'observedServiceCompleted','observedDepartures','withoutDepartureObservation','dwellObservationCount','dwellTotalSeconds',
      'serviceObservationCount','serviceTotalSeconds','onTime','noShow','detention'].sort());
    assert.equal(data.evidence,'staff_attested');assert.equal(data.cohort,'observed_arrival_utc');
    assert.equal(data.observedArrivals,2);assert.equal(data.observedAtDoor,2);
    assert.equal(data.observedServiceCompleted,1);assert.equal(data.observedDepartures,1);
    assert.equal(data.withoutDepartureObservation,1);assert.equal(data.dwellObservationCount,1);
    const [actual]=await q(`SELECT extract(epoch FROM d.recorded_at-a.recorded_at)::text AS dwell,
      extract(epoch FROM c.recorded_at-s.recorded_at)::text AS service FROM dock_arrivals a
      JOIN dock_operational_events d ON d.arrival_id=a.id AND d.stage='departed'
      JOIN dock_operational_events c ON c.arrival_id=a.id AND c.stage='completed'
      JOIN dock_operational_events s ON s.arrival_id=a.id AND s.stage='in_progress' WHERE a.id=$1`,[seenA.eventId]);
    assert.equal(data.dwellTotalSeconds,actual.dwell);assert.equal(data.serviceTotalSeconds,actual.service);
    for(const key of ['onTime','noShow','detention'])assert.equal(data[key],null);
    for(const identifier of [staff.grant,one.grant,a.appointmentId,b.appointmentId,reserved.appointmentId,seenRival.eventId])
      assert.ok(!JSON.stringify(data).includes(identifier));
    const rivalData=await summarize({partner:two.grant});
    assert.equal(rivalData.observedArrivals,1);assert.equal(rivalData.observedDepartures,0);
    assert.equal(rivalData.dwellTotalSeconds,null);assert.equal(rivalData.serviceTotalSeconds,null);
    const empty=await summarize({from:nextDay(utc,-1),to:utc});
    assert.equal(empty.observedArrivals,0);assert.equal(empty.dwellTotalSeconds,null);
    for(const table of ['wms_movements','wms_outbox','wms_unbilled','wms_out_orders','business_product_inventory'])
      assert.equal((await q('SELECT count(*)::int AS n FROM '+table))[0].n,0,table);
  });
  await t.test('wrong custody, scope, carrier and revoked operator/partner fail closed',async()=>{
    await assert.rejects(summarize({partner:other.grant}),{constraint:'dock_denied'});
    await assert.rejects(summarize({actor:one.actor,grant:one.grant}),{constraint:'dock_denied'});
    await assert.rejects(summarize({actor:{...staff.actor,country:'HT'}}),{constraint:'dock_denied'});
    await q('UPDATE dock_gate_grants SET can_read_scorecard=false WHERE grant_id=$1',[staff.grant]);
    await assert.rejects(summarize(),{constraint:'dock_denied'});
    await q('UPDATE dock_gate_grants SET can_read_scorecard=true WHERE grant_id=$1',[staff.grant]);
    await q('UPDATE dock_grants SET active=false WHERE id=$1',[one.grant]);
    await assert.rejects(summarize(),{constraint:'dock_denied'});
    await q('UPDATE dock_grants SET active=true WHERE id=$1',[one.grant]);
  });
  await t.test('missing actual projection refuses aggregate rather than fabricating measured departure',async()=>{
    const [claim]=await q('DELETE FROM dock_door_claims WHERE arrival_id=$1 RETURNING *',[seenB.eventId]);
    assert.ok(claim);
    await assert.rejects(summarize(),{code:'23514'});
    await q('INSERT INTO dock_door_claims(door_id,arrival_id,assignment_id,warehouse_id) VALUES($1,$2,$3,$4)',
      [claim.door_id,claim.arrival_id,claim.assignment_id,claim.warehouse_id]);
    assert.equal((await summarize()).observedDepartures,1);
  });
});
