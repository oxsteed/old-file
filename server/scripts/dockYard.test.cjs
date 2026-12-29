'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {database,fixture,plan,id,native,inject}=require('./dockSchedulingFixture.cjs');
const gate=require('../services/dockGate'),ops=require('../services/dockOperations'),yard=require('../services/dockYard');
const schedule=require('../services/dockScheduling');
assert.equal(process.env.DOCK_TEST_YARD,'1');
assert.equal(native,true);
const reject=(promise,code='23514')=>assert.rejects(promise,{code});
const denied=promise=>assert.rejects(promise,{code:'23514',constraint:'dock_denied'});
const stageBody=(arrival,previous,stage,spot)=>({requestId:id(),appointmentId:arrival.appointmentId,
  arrivalId:arrival.eventId,expected:previous?.eventId||arrival.eventId,stage,spot});
const doorBody=(arrival,door)=>({requestId:id(),appointmentId:arrival.appointmentId,
  arrivalId:arrival.eventId,expected:arrival.eventId,stage:'door_assigned',door});
const stepDay=(day,n)=>new Date(Date.parse(day)+n*86400000).toISOString().slice(0,10);

test('staged staff yard spots, actual claims and door handoff on native PostgreSQL',async t=>{
  const pool=await database();t.after(()=>pool.end());
  const {q,site,foreign,operator,runtime,operationReadPool,operationWritePool,yardReadPool,yardWritePool,staff,one,other}=await fixture(pool);
  t.after(()=>Promise.all([operationReadPool.end(),operationWritePool.end(),yardReadPool.end(),yardWritePool.end()]));
  const routine='wms_destinations(uuid,uuid,text,boolean)';
  await assert.rejects(yard.verifyYardPools(yardReadPool,yardWritePool),{status:503});
  await assert.rejects(ops.verifyOperationPools(operationReadPool,operationWritePool),{status:503});
  // Same source-derived prerequisite as the door-operation rehearsal. No
  // live ACL assertion; only the exact intended role in a disposable DB.
  await q(fs.readFileSync(path.join(__dirname,'../staging/wms/runtime-roles.sql'),'utf8'));
  const floorRead=async()=>{
    const db=await pool.connect();
    try{await db.query('BEGIN');await db.query('SET LOCAL ROLE oxsteed_wms_operator');
      return (await db.query('SELECT * FROM wms_destinations($1,$2,$3,$4)',[site,id(),'stock',false])).rows;
    }finally{await db.query('ROLLBACK');db.release();}
  };
  const before=await floorRead();
  await q(`GRANT EXECUTE ON FUNCTION ${routine} TO oxsteed_wms_operator;
    REVOKE EXECUTE ON FUNCTION ${routine} FROM PUBLIC`);
  assert.deepEqual(await floorRead(),before);
  const doorReady=await ops.verifyOperationPools(operationReadPool,operationWritePool);
  const yardReady=await yard.verifyYardPools(yardReadPool,yardWritePool);
  assert.equal(new Set([doorReady.readRole,doorReady.writeRole,yardReady.readRole,yardReady.writeRole]).size,4);
  assert.equal(ops.verifiedOperationDatabase(operationReadPool,operationWritePool),yard.verifiedYardDatabase(yardReadPool,yardWritePool));

  const now=new Date((await q('SELECT clock_timestamp() AS t'))[0].t),offset=12-now.getUTCHours();
  const zone=offset===0?'UTC':'Etc/GMT'+(offset>0?'-':'+')+Math.abs(offset);
  const local=new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
  const config=()=>({...plan(),zone,first:local,until:stepDay(local,2),blackouts:[],
    hours:[1,2,3,4,5,6,7].map(weekday=>({weekday,opens:0,closes:1440}))});
  await staff.run(config());
  const book=async(wall,door='A',partner=one)=>{
    const slot=(await partner.slots(local,'LIGHT')).find(row=>row.wall===wall&&row.door===door);
    assert.ok(slot,wall+' '+door);
    return partner.run({kind:'book',requestId:id(),day:local,load:'LIGHT',planId:slot.planId,
      door:slot.door,start:slot.start,windowId:null});
  };
  await q('INSERT INTO dock_gate_grants(grant_id,active,can_operate) VALUES($1,true,true)',[staff.grant]);
  const provision=async(custody,warehouse,userId,setup=false)=>{
    const grant=id();
    await q('INSERT INTO wms_assignments(custody_id,user_id,can_configure) VALUES($1,$2,$3)',[custody,userId,setup]);
    await q(`INSERT INTO dock_grants(id,custody_id,warehouse_id,user_id,mode,can_setup,active)
      VALUES($1,$2,$3,$4,'operator',$5,true)`,[grant,custody,warehouse,userId,setup]);
    if (setup) await q('INSERT INTO dock_facility_plan_grants(grant_id,custody_id,warehouse_id,actor_id,active) VALUES($1,$2,$3,$4,true)',[grant,custody,warehouse,userId]);
    await q('INSERT INTO dock_gate_grants(grant_id,active,can_operate,can_stage_yard) VALUES($1,true,true,true)',[grant]);
    return grant;
  };
  const foreignActor={...other.actor,mode:'operator'},foreignGrant=await provision(foreign,1,foreignActor.userId);
  const otherSite=id();
  await q(`INSERT INTO wms_custodies(id,tenant_id,client_id,warehouse_id)
    SELECT $1,tenant_id,client_id,2 FROM wms_custodies WHERE id=$2`,[otherSite,site]);
  const wrongFacility=await provision(otherSite,2,operator,true);
  await schedule.execute(runtime,staff.actor,wrongFacility,config());
  await q(`INSERT INTO dock_yard_spots(warehouse_id,code,active) VALUES
    (1,'Y1',true),(1,'Y2',true),(1,'Y3',true),(1,'Y4',true),(1,'Y5',true),(1,'BLOCKED',false),
    (2,'Y1',true),(2,'OTHER_ONLY',true)`);
  const arrive=(booking,actor=staff.actor,grant=staff.grant)=>gate.recordArrival(runtime,actor,grant,
    {requestId:id(),appointmentId:booking.appointmentId,expected:booking.eventId});
  const run=(body,actor=staff.actor,grant=staff.grant)=>yard.recordYard(yardWritePool,actor,grant,body);
  const read=(appt,actor=staff.actor,grant=staff.grant)=>yard.summary(yardReadPool,actor,grant,{appointmentId:appt});
  const door=(body,actor=staff.actor,grant=staff.grant)=>ops.recordOperation(operationWritePool,actor,grant,body);
  const first=await book('14:00'),foreignBooking=await book('15:00','A',other);
  const a=await arrive(first),b=await arrive(foreignBooking,foreignActor,foreignGrant);

  await t.test('separate actual restricted LOGINs, no direct data or cross-domain routine grants and classified IDs',async()=>{
    const columns=await q(`SELECT table_name,column_name,data_type FROM information_schema.columns WHERE table_schema='public'
      AND (table_name IN ('dock_yard_spots','dock_yard_events','dock_yard_claims') OR
      (table_name='dock_gate_grants' AND column_name='can_stage_yard'))`);
    const {classifyColumn}=require('../security/dataClassification');
    assert.equal(columns.length,22);
    for(const row of columns) assert.equal(classifyColumn('public.'+row.table_name,row.column_name,row.data_type).protection,
      'plaintext-justified',row.table_name+'.'+row.column_name);
    const writeRoutine='dock_record_yard(uuid,text,text,uuid,uuid,uuid,uuid,uuid,text,text)';
    const readRoutine='dock_yard_summary(uuid,text,text,uuid,uuid)';
    for(const [name,canRead,canWrite] of [
      [yardReady.readRole,true,false],[yardReady.writeRole,false,true],[doorReady.readRole,false,false],
      [doorReady.writeRole,false,false],['dock_runtime_test',false,false]]) {
      const [acl]=await q(`SELECT has_function_privilege($1,$2,'EXECUTE') AS can_read,
        has_function_privilege($1,$3,'EXECUTE') AS can_write`,[name,readRoutine,writeRoutine]);
      assert.deepEqual(acl,{can_read:canRead,can_write:canWrite});
    }
    for(const selected of [yardReadPool,yardWritePool,operationReadPool,operationWritePool,runtime]){
      const db=await selected.connect();
      try {
        for(const sql of ['SELECT * FROM dock_yard_spots','SELECT * FROM dock_yard_events',
          'INSERT INTO dock_yard_events DEFAULT VALUES','DELETE FROM dock_yard_claims','SELECT dock_yard_claim_update()']){
          await db.query('BEGIN');
          try{await reject(db.query(sql),'42501');}finally{await db.query('ROLLBACK');}
        }
      }finally{db.release();}
    }
    await assert.rejects(yard.verifyYardPools(operationReadPool,yardWritePool),{status:503});
    await assert.rejects(yard.verifyYardPools(yardWritePool,yardReadPool),{status:503});
    assert.deepEqual(await yard.verifyYardPools(yardReadPool,yardWritePool),yardReady);
    const input=stageBody(a,null,'spot_assigned','Y1');
    await assert.rejects(yard.recordYard(yardReadPool,staff.actor,staff.grant,input),{status:503});
    await assert.rejects(yard.summary(yardWritePool,staff.actor,staff.grant,{appointmentId:a.appointmentId}),{status:503});
    // Effective ACL drift is detected on the actual connection, not only at initial readiness.
    await q('GRANT EXECUTE ON FUNCTION '+readRoutine+' TO dock_yard_writer_test');
    try{await assert.rejects(run(input),{status:503});assert.equal(yard.verifiedYardPools(yardReadPool,yardWritePool),false);}
    finally{await q('REVOKE EXECUTE ON FUNCTION '+readRoutine+' FROM dock_yard_writer_test');}
    assert.deepEqual(await yard.verifyYardPools(yardReadPool,yardWritePool),yardReady);
  });

  await t.test('gate/door entitlement alone cannot stage; wrong scope, arrival, location, disabled spot and client PII refused',async()=>{
    const input=stageBody(a,null,'spot_assigned','Y1');
    await denied(run(input));await denied(read(a.appointmentId));
    await q('UPDATE dock_gate_grants SET can_stage_yard=true WHERE grant_id=$1',[staff.grant]);
    await denied(run(input,foreignActor,foreignGrant));await denied(read(a.appointmentId,foreignActor,foreignGrant));
    await denied(run(input,staff.actor,wrongFacility));await denied(read(a.appointmentId,staff.actor,wrongFacility));
    await denied(run(input,{...staff.actor,country:'HT'}));await denied(run({...input,arrivalId:b.eventId}));
    await reject(run({...input,spot:'OTHER_ONLY'}));await reject(run({...input,spot:'BLOCKED'}));
    await reject(run({...input,stage:'parked'}));
    assert.throws(()=>run(input,one.actor,one.grant),{status:403});
    assert.throws(()=>run({...input,driver:'private'}),{status:400});
    assert.throws(()=>run({...input,trailer:'private'}),{status:400});
    assert.throws(()=>run({...input,recordedAt:new Date().toISOString()}),{status:400});
    const scheduled=await book('16:00','C');
    const unseen=await read(scheduled.appointmentId);
    assert.equal(unseen.state,'scheduled');assert.equal(unseen.evidence,null);assert.equal(unseen.parkingSeconds,null);
    await denied(run({...input,appointmentId:scheduled.appointmentId}));
    const arrived=await read(a.appointmentId);
    assert.equal(arrived.state,'arrived');assert.equal(arrived.spot,null);assert.equal(arrived.parkedAt,null);
    assert.equal(arrived.arrivalId,a.eventId);assert.equal(arrived.placementId,a.placementId);
  });

  let assign,parked,cleared;
  const original=stageBody(a,null,'spot_assigned','Y1');
  await t.test('exact replay preserves gate lineage, actor, assigned spot/warehouse and DB time; no automatic presence',async()=>{
    const bookedBefore=await q('SELECT * FROM dock_active WHERE appointment_id=$1',[a.appointmentId]);
    const commands=(await q('SELECT count(*)::int AS n FROM dock_commands'))[0].n;
    const observedBefore=new Date((await q('SELECT clock_timestamp() AS t'))[0].t).getTime();
    const pair=await Promise.all([run(original),run(original)]);
    assign=pair.find(x=>!x.replay);
    assert.deepEqual(pair.map(x=>x.replay).sort(),[false,true]);
    assert.deepEqual(pair.map(x=>({...x,replay:false})),[assign,assign]);
    const observedAfter=new Date((await q('SELECT clock_timestamp() AS t'))[0].t).getTime();
    assert.match(assign.recordedAt,/Z$/);
    assert.ok(Date.parse(assign.recordedAt)>=observedBefore&&Date.parse(assign.recordedAt)<=observedAfter);
    const [row]=await q(`SELECT e.*,y.code FROM dock_yard_events e JOIN dock_yard_spots y ON y.id=e.spot_id WHERE e.id=$1`,[assign.eventId]);
    assert.equal(row.actor_id,operator);assert.equal(row.grant_id,staff.grant);assert.equal(row.custody_id,site);
    assert.equal(row.warehouse_id,1);assert.equal(row.arrival_id,a.eventId);assert.equal(row.appointment_id,a.appointmentId);
    assert.equal(row.placement_id,a.placementId);assert.equal(row.code,'Y1');
    assert.equal(new Date(row.recorded_at).toISOString(),assign.recordedAt);
    await reject(run({...original,spot:'Y2'}),'23505');
    await reject(run({...original,requestId:id()}));
    await reject(run(stageBody(b,null,'spot_assigned','Y1'),foreignActor,foreignGrant),'23505');
    await reject(door(doorBody(a,'A')));
    const snapshot=await read(a.appointmentId);
    assert.equal(snapshot.state,'spot_assigned');assert.equal(snapshot.spot,'Y1');
    assert.equal(snapshot.parkedAt,null);assert.equal(snapshot.parkingSeconds,null);
    assert.deepEqual(await q('SELECT * FROM dock_active WHERE appointment_id=$1',[a.appointmentId]),bookedBefore);
    assert.equal((await q('SELECT count(*)::int AS n FROM dock_commands'))[0].n,commands);
  });

  await t.test('only monotonic physical observation, same spot and live entitlement; deactivation cannot hide actual clearance',async()=>{
    await q('UPDATE dock_gate_grants SET can_stage_yard=false WHERE grant_id=$1',[staff.grant]);
    await denied(run(original));await denied(read(a.appointmentId));
    await q('UPDATE dock_gate_grants SET can_stage_yard=true,active=false WHERE grant_id=$1',[staff.grant]);
    await denied(run(original));await denied(read(a.appointmentId));
    await q('UPDATE dock_gate_grants SET active=true WHERE grant_id=$1',[staff.grant]);
    await reject(run(stageBody(a,assign,'spot_cleared','Y1')));
    await reject(run(stageBody(a,assign,'parked','Y2')));
    await reject(run(stageBody(a,null,'parked','Y1')));
    await reject(q(`INSERT INTO dock_yard_events(grant_id,actor_id,request_id,arrival_id,appointment_id,
        placement_id,custody_id,warehouse_id,spot_id,previous_id,stage,recorded_at)
      SELECT grant_id,actor_id,$1,arrival_id,appointment_id,placement_id,custody_id,warehouse_id,spot_id,id,
        'parked',recorded_at-interval '1 second' FROM dock_yard_events WHERE id=$2`,[id(),assign.eventId]));
    parked=await run(stageBody(a,assign,'parked','Y1'));
    assert.equal((await read(a.appointmentId)).state,'parked');
    assert.equal((await read(a.appointmentId)).parkingSeconds,null);
    await reject(door(doorBody(a,'A')));
    await reject(q('UPDATE dock_yard_events SET recorded_at=recorded_at WHERE id=$1',[parked.eventId]),'55000');
    await reject(q('DELETE FROM dock_yard_events WHERE id=$1',[parked.eventId]),'55000');
    await q("UPDATE dock_yard_spots SET active=false WHERE warehouse_id=1 AND code='Y1'");
    cleared=await run(stageBody(a,parked,'spot_cleared','Y1'));
    const snapshot=await read(a.appointmentId);
    assert.equal(snapshot.state,'spot_cleared');
    assert.equal(snapshot.evidence,'staff_attested');
    const [actual]=await q(`SELECT extract(epoch FROM (c.recorded_at-p.recorded_at))::text AS seconds
      FROM dock_yard_events c JOIN dock_yard_events p ON p.id=c.previous_id WHERE c.id=$1`,[cleared.eventId]);
    assert.equal(snapshot.parkingSeconds,actual.seconds);
    assert.ok(Number(snapshot.parkingSeconds)>=0);
    assert.deepEqual(await q('SELECT * FROM dock_yard_claims WHERE arrival_id=$1',[a.eventId]),[]);
    await reject(run(stageBody(b,null,'spot_assigned','Y1'),foreignActor,foreignGrant));
    await q("UPDATE dock_yard_spots SET active=true WHERE warehouse_id=1 AND code='Y1'");
    assert.equal((await run(stageBody(b,null,'spot_assigned','Y1'),foreignActor,foreignGrant)).stage,'spot_assigned');
    assert.equal((await door(doorBody(a,'A'))).stage,'door_assigned');
    await reject(run(stageBody(a,cleared,'spot_assigned','Y2')));
    assert.deepEqual(await run(original),{...assign,replay:true});
  });

  await t.test('native concurrent direct door vs yard assignment cannot produce two physical claims for one arrival',async()=>{
    const c=await arrive(await book('17:00','B'));
    const pair=await Promise.allSettled([run(stageBody(c,null,'spot_assigned','Y2')),door(doorBody(c,'B'))]);
    assert.equal(pair.filter(x=>x.status==='fulfilled').length,1);
    assert.equal(pair.find(x=>x.status==='rejected').reason.code,'23514');
    const y=(await q('SELECT count(*)::int AS n FROM dock_yard_claims WHERE arrival_id=$1',[c.eventId]))[0].n;
    const d=(await q('SELECT count(*)::int AS n FROM dock_door_claims WHERE arrival_id=$1',[c.eventId]))[0].n;
    assert.deepEqual([y,d],pair[0].status==='fulfilled'?[1,0]:[0,1]);
  });

  await t.test('two operator custodies compete for one physical yard spot; separate scheduled intervals do not bypass actual capacity',async()=>{
    const left=await arrive(await book('18:00','C')),right=await arrive(await book('19:00','C',other),foreignActor,foreignGrant);
    const pair=await Promise.allSettled([run(stageBody(left,null,'spot_assigned','Y3')),run(stageBody(right,null,'spot_assigned','Y3'),foreignActor,foreignGrant)]);
    assert.equal(pair.filter(x=>x.status==='fulfilled').length,1);
    assert.equal(pair.find(x=>x.status==='rejected').reason.code,'23505');
    assert.equal((await q(`SELECT count(*)::int AS n FROM dock_yard_claims c JOIN dock_yard_spots y ON y.id=c.spot_id
      WHERE y.code='Y3' AND y.warehouse_id=1`))[0].n,1);
  });

  await t.test('missing or corrupt yard projection fails closed for the read, clear, another assignment and door operation',async()=>{
    const candidate=await arrive(await book('20:00','B'));
    const another=await arrive(await book('21:00','B',other),foreignActor,foreignGrant);
    const verified=await run(stageBody(candidate,null,'spot_assigned','Y4'));
    const [claim]=await q('DELETE FROM dock_yard_claims WHERE arrival_id=$1 RETURNING *',[candidate.eventId]);
    await reject(read(candidate.appointmentId));
    await reject(run(stageBody(candidate,verified,'parked','Y4')));
    await reject(run(stageBody(another,null,'spot_assigned','Y4'),foreignActor,foreignGrant),'23505');
    await reject(door(doorBody(candidate,'B')));
    await q('INSERT INTO dock_yard_claims(spot_id,arrival_id,assignment_id,warehouse_id) VALUES($1,$2,$3,$4)',
      [claim.spot_id,claim.arrival_id,claim.assignment_id,claim.warehouse_id]);
    const parked=await run(stageBody(candidate,verified,'parked','Y4'));
    await q('UPDATE dock_yard_claims SET assignment_id=$1 WHERE arrival_id=$2',[parked.eventId,candidate.eventId]);
    await reject(read(candidate.appointmentId));await reject(run(stageBody(candidate,parked,'spot_cleared','Y4')));
    await q('UPDATE dock_yard_claims SET assignment_id=$1 WHERE arrival_id=$2',[verified.eventId,candidate.eventId]);
    assert.equal((await run(stageBody(candidate,parked,'spot_cleared','Y4'))).stage,'spot_cleared');
  });

  await t.test('injected failure rolls back ledger and spot claim; exact request can retry',async()=>{
    const candidate=await arrive(await book('22:00','C')),input=stageBody(candidate,null,'spot_assigned','Y5');
    await q(`CREATE FUNCTION dock_yard_fail_test() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'synthetic yard failure';END $$;
      CREATE TRIGGER zz_dock_yard_fail AFTER INSERT ON dock_yard_events
      FOR EACH ROW EXECUTE FUNCTION dock_yard_fail_test()`);
    try{
      await reject(run(input),'P0001');
      assert.deepEqual(await q('SELECT * FROM dock_yard_events WHERE arrival_id=$1',[candidate.eventId]),[]);
      assert.deepEqual(await q('SELECT * FROM dock_yard_claims WHERE arrival_id=$1',[candidate.eventId]),[]);
    }finally{await q('DROP TRIGGER zz_dock_yard_fail ON dock_yard_events;DROP FUNCTION dock_yard_fail_test()');}
    assert.equal((await run(input)).replay,false);
  });

  await t.test('actual staged HTTP is explicit opt-in, restricted, no provider, inventory, PO or financial effects',async()=>{
    const express=require('express'),request=require('supertest');inject('../db',pool);
    let viewer=null;
    inject('../middleware/auth',{requireAuth:(req,res,next)=>{
      if(!viewer)return res.sendStatus(401);
      req.user=viewer;req.isImpersonated=!!req.get('x-fixture-impersonated');next();
    }});
    const factory=require('../staging/dock-yard/router'),app=express();app.use(express.json());
    const operationOptions={includeGate:true,includeOperations:true,operationReadPool,operationWritePool};
    app.use('/off',factory(runtime,operationOptions));
    assert.throws(()=>factory(runtime,{...operationOptions,includeYard:true}),/Separate restricted yard/);
    assert.throws(()=>factory(runtime,{...operationOptions,includeYard:true,yardReadPool:operationReadPool,yardWritePool}),/Separate restricted yard/);
    app.use('/on',factory(runtime,{...operationOptions,includeYard:true,yardReadPool,yardWritePool}));
    const readPath='/operator/'+staff.grant+'/yard-summary',writePath='/operator/'+staff.grant+'/yard-operation';
    const input={appointmentId:a.appointmentId};
    await request(app).post('/on'+readPath).send(input).expect(401);
    viewer={id:operator,role:'employee',logistics_role:'warehouse_operator'};
    await request(app).post('/off'+readPath).send(input).expect(404);
    await request(app).post('/on'+readPath).set('x-fixture-impersonated','1').send(input).expect(403);
    await request(app).post('/on'+readPath).send({...input,driver:'private'}).expect(400);
    const summary=await request(app).post('/on'+readPath).send(input).expect(200);
    assert.equal(summary.headers['cache-control'],'private, no-store');
    assert.equal(summary.body.data.state,'spot_cleared');
    assert.doesNotMatch(JSON.stringify(summary.body),/actorId|driver|carrier|requestId|trailer/);
    const replay=await request(app).post('/on'+writePath).send(original).expect(200);
    assert.deepEqual(replay.body.data,{...assign,replay:true});
    const doorPath='/operator/'+staff.grant+'/operation-summary';
    const drift='dock_yard_summary(uuid,text,text,uuid,uuid)';
    await q('GRANT EXECUTE ON FUNCTION '+drift+' TO dock_yard_writer_test');
    try {
      await request(app).post('/on'+writePath).send(original).expect(503);
      await request(app).post('/on'+doorPath).send(input).expect(503);
    }finally{await q('REVOKE EXECUTE ON FUNCTION '+drift+' FROM dock_yard_writer_test');}
    assert.deepEqual(await yard.verifyYardPools(yardReadPool,yardWritePool),yardReady);
    assert.equal((await request(app).post('/on'+doorPath).send(input).expect(200)).body.data.state,'door_assigned');
    viewer={id:one.actor.userId,role:'customer',logistics_role:'business_buyer'};
    await request(app).post('/on'+readPath).send(input).expect(403);
    await request(app).post('/on/carrier/'+one.grant+'/yard-operation').send(original).expect(404);
    viewer={id:one.actor.userId,role:'super_admin'};
    await request(app).post('/on'+readPath).send(input).expect(404);
    for(const table of ['wms_movements','wms_outbox','wms_unbilled','wms_out_orders','business_product_inventory']) {
      assert.deepEqual(await q('SELECT * FROM '+table),[]);
    }
  });
});
