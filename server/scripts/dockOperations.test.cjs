'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {database,fixture,plan,id,native,inject}=require('./dockSchedulingFixture.cjs');
const gate=require('../services/dockGate');
const ops=require('../services/dockOperations');
assert.equal(process.env.DOCK_TEST_OPERATIONS,'1');

const stepDay=(day,n)=>new Date(Date.parse(day)+n*86400000).toISOString().slice(0,10);
const reject=(promise,code='23514')=>assert.rejects(promise,{code});
const denied=promise=>assert.rejects(promise,{code:'23514',constraint:'dock_denied'});
const arrivalBody=ack=>({requestId:id(),appointmentId:ack.appointmentId,expected:ack.eventId});
const opBody=(arr,previous,stage,door)=>({requestId:id(),appointmentId:arr.appointmentId,arrivalId:arr.eventId,
  expected:previous?.eventId||arr.eventId,stage,door});

test('staged dock operational chain on '+(native?'native PostgreSQL':'single-session PostgreSQL WASM'),async t=>{
  const pool=await database();t.after(()=>pool.end());
  const {q,site,foreign,operator,runtime,operationReadPool,operationWritePool,staff,one,other}=await fixture(pool);
  t.after(()=>Promise.all([operationReadPool.end(),operationWritePool.end()]));
  // Existing active WMS floor code uses this SECURITY INVOKER helper via
  // PUBLIC EXECUTE. Prove the broad privilege is refused, then rehearse
  // a narrow explicit replacement ONLY inside this disposable database.
  const legacyRoutine='wms_destinations(uuid,uuid,text,boolean)';
  assert.equal((await q("SELECT has_function_privilege($1,$2,'EXECUTE') AS ok",
    ['dock_ops_reader_test',legacyRoutine]))[0].ok,true);
  await assert.rejects(ops.verifyOperationPools(operationReadPool,operationWritePool),{status:503});
  assert.equal(ops.verifiedOperationPools(operationReadPool,operationWritePool),false);
  await q(require('node:fs').readFileSync(require('node:path').join(__dirname,'../staging/wms/runtime-roles.sql'),'utf8'));
  // Use the exact intended WMS operator role from the existing provisioning
  // candidate, solely in this disposable cluster. Even an empty result
  // exercises the floor destination routine with all its required SELECTs.
  const floorRead=async()=>{
    const db=await pool.connect();
    try{
      await db.query('BEGIN');
      await db.query('SET LOCAL ROLE oxsteed_wms_operator');
      return (await db.query('SELECT * FROM wms_destinations($1,$2,$3,$4)',[site,id(),'stock',false])).rows;
    }finally{await db.query('ROLLBACK');db.release();}
  };
  const floorBefore=await floorRead();
  await q(`GRANT EXECUTE ON FUNCTION ${legacyRoutine} TO oxsteed_wms_operator;
    REVOKE EXECUTE ON FUNCTION ${legacyRoutine} FROM PUBLIC`);
  assert.equal((await q("SELECT has_function_privilege($1,$2,'EXECUTE') AS ok",
    ['oxsteed_wms_operator',legacyRoutine]))[0].ok,true);
  assert.deepEqual(await floorRead(),floorBefore);
  assert.equal((await q("SELECT has_function_privilege($1,$2,'EXECUTE') AS ok",
    ['dock_ops_writer_test',legacyRoutine]))[0].ok,false);
  const roleReady=await ops.verifyOperationPools(operationReadPool,operationWritePool);
  assert.deepEqual(roleReady,{readRole:'dock_ops_reader_test',writeRole:'dock_ops_writer_test',database:'postgres'});
  const now=new Date((await q('SELECT clock_timestamp() AS t'))[0].t),offset=12-now.getUTCHours();
  const zone=offset===0?'UTC':'Etc/GMT'+(offset>0?'-':'+')+Math.abs(offset);
  const local=new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
  await staff.run({...plan(),zone,first:local,until:stepDay(local,2),blackouts:[],
    hours:[1,2,3,4,5,6,7].map(weekday=>({weekday,opens:0,closes:1440}))});
  const book=async(wall,door='A',partner=one)=>{
    const slot=(await partner.slots(local,'LIGHT')).find(row=>row.wall===wall&&row.door===door);
    assert.ok(slot,wall+' '+door);
    return partner.run({kind:'book',requestId:id(),day:local,load:'LIGHT',planId:slot.planId,
      door:slot.door,start:slot.start,windowId:null});
  };
  const provision=async(custody,warehouse,userId)=>{
    const grant=id();
    await q('INSERT INTO wms_assignments(custody_id,user_id) VALUES($1,$2)',[custody,userId]);
    await q(`INSERT INTO dock_grants(id,custody_id,warehouse_id,user_id,mode,active)
      VALUES($1,$2,$3,$4,'operator',true)`,[grant,custody,warehouse,userId]);
    await q('INSERT INTO dock_gate_grants(grant_id,active,can_operate) VALUES($1,true,true)',[grant]);
    return grant;
  };
  await q('INSERT INTO dock_gate_grants(grant_id,active) VALUES($1,true)',[staff.grant]);
  const foreignActor={...other.actor,mode:'operator'};
  const foreignGrant=await provision(foreign,1,foreignActor.userId);
  const secondActor={userId:id(),country:'US',mode:'operator'};
  await q("INSERT INTO users(id,country) VALUES($1,'US')",[secondActor.userId]);
  const secondGrant=await provision(site,1,secondActor.userId);
  const otherSite=id();
  await q(`INSERT INTO wms_custodies(id,tenant_id,client_id,warehouse_id)
    SELECT $1,tenant_id,client_id,2 FROM wms_custodies WHERE id=$2`,[otherSite,site]);
  const wrongFacility=await provision(otherSite,2,operator);
  const arrive=(booking,actor=staff.actor,grant=staff.grant)=>gate.recordArrival(runtime,actor,grant,arrivalBody(booking));
  const run=(body,actor=staff.actor,grant=staff.grant)=>ops.recordOperation(operationWritePool,actor,grant,body);
  const read=(appt,actor=staff.actor,grant=staff.grant)=>ops.summary(operationReadPool,actor,grant,{appointmentId:appt});
  const first=await book('14:00'),foreignBooking=await book('15:00','A',other);
  const a=await arrive(first),b=await arrive(foreignBooking,foreignActor,foreignGrant);

  await t.test('staged columns classified, no direct runtime data access or PUBLIC execution',async()=>{
    const {classifyColumn}=require('../security/dataClassification');
    const columns=await q(`SELECT table_name,column_name,data_type FROM information_schema.columns WHERE table_schema='public'
      AND (table_name IN ('dock_operational_events','dock_door_claims') OR
      (table_name='dock_gate_grants' AND column_name='can_operate'))`);
    assert.equal(columns.length,18);
    for(const c of columns) assert.equal(classifyColumn('public.'+c.table_name,c.column_name,c.data_type).protection,
      'plaintext-justified',c.table_name+'.'+c.column_name);
    const [privileges]=await q(`SELECT count(*)::int AS n FROM pg_proc p
      CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      WHERE p.proname IN ('dock_record_operation','dock_operation_summary','dock_operational_event_guard',
        'dock_operational_claim_update','dock_ops_leaf') AND a.grantee=0 AND a.privilege_type='EXECUTE'`);
    assert.equal(privileges.n,0);
    const writeRoutine='dock_record_operation(uuid,text,text,uuid,uuid,uuid,uuid,uuid,text,text)';
    const readRoutine='dock_operation_summary(uuid,text,text,uuid,uuid)';
    const gateRoutine='dock_record_arrival(uuid,text,text,uuid,uuid,uuid,uuid)';
    const acl=await q(`SELECT
      has_function_privilege('dock_ops_reader_test',$1,'EXECUTE') AS reader_write,
      has_function_privilege('dock_ops_reader_test',$2,'EXECUTE') AS reader_read,
      has_function_privilege('dock_ops_writer_test',$1,'EXECUTE') AS writer_write,
      has_function_privilege('dock_ops_writer_test',$2,'EXECUTE') AS writer_read,
      has_function_privilege('dock_runtime_test',$1,'EXECUTE') AS base_write,
      has_function_privilege('dock_runtime_test',$2,'EXECUTE') AS base_read,
      has_function_privilege('dock_ops_reader_test',$3,'EXECUTE') AS reader_gate,
      has_function_privilege('dock_ops_writer_test',$3,'EXECUTE') AS writer_gate`,[writeRoutine,readRoutine,gateRoutine]);
    assert.deepEqual(acl,[{reader_write:false,reader_read:true,writer_write:true,writer_read:false,
      base_write:false,base_read:false,reader_gate:false,writer_gate:false}]);
    for(const rolePool of [runtime,operationReadPool,operationWritePool]){
      const db=await rolePool.connect();
      try {
        for(const sql of ['SELECT * FROM dock_operational_events','INSERT INTO dock_operational_events DEFAULT VALUES',
          'SELECT * FROM dock_door_claims','DELETE FROM dock_door_claims','SELECT dock_operational_claim_update()']) {
          await db.query('BEGIN');
          try {await reject(db.query(sql),'42501');}finally{await db.query('ROLLBACK');}
        }
      }finally{db.release();}
    }
    await assert.rejects(ops.recordOperation(operationReadPool,staff.actor,staff.grant,opBody(a,null,'door_assigned','A')),{status:503});
    await assert.rejects(ops.summary(operationWritePool,staff.actor,staff.grant,{appointmentId:a.appointmentId}),{status:503});
    await assert.rejects(ops.verifyOperationPools(operationWritePool,operationReadPool),{status:503});
    await assert.rejects(ops.verifyOperationPools(runtime,operationWritePool),{status:503});
    await assert.rejects(ops.verifyOperationPools(operationReadPool,operationReadPool),{status:503});
    assert.equal(ops.verifiedOperationPools(operationReadPool,operationWritePool),false);
    assert.deepEqual(await ops.verifyOperationPools(operationReadPool,operationWritePool),roleReady);
    // Effective privilege drift after readiness is rechecked on each real
    // operation connection. Do not trust a historical verification receipt.
    await q(`GRANT EXECUTE ON FUNCTION ${readRoutine} TO dock_ops_writer_test`);
    try {
      await assert.rejects(ops.recordOperation(operationWritePool,staff.actor,staff.grant,opBody(a,null,'door_assigned','A')),{status:503});
      assert.equal(ops.verifiedOperationPools(operationReadPool,operationWritePool),false);
      await assert.rejects(ops.verifyOperationPools(operationReadPool,operationWritePool),{status:503});
    }finally{await q(`REVOKE EXECUTE ON FUNCTION ${readRoutine} FROM dock_ops_writer_test`);}
    assert.deepEqual(await ops.verifyOperationPools(operationReadPool,operationWritePool),roleReady);
    await q('GRANT SELECT(id) ON users TO dock_ops_reader_test');
    try {await assert.rejects(ops.summary(operationReadPool,staff.actor,staff.grant,{appointmentId:a.appointmentId}),{status:503});}
    finally {await q('REVOKE SELECT(id) ON users FROM dock_ops_reader_test');}
    assert.deepEqual(await ops.verifyOperationPools(operationReadPool,operationWritePool),roleReady);
  });

  await t.test('gate alone cannot operate; wrong role, grant, warehouse, custody, arrival and explicit door denied',async()=>{
    const assign=opBody(a,null,'door_assigned','A');
    await denied(run(assign));await denied(read(first.appointmentId));
    await q('UPDATE dock_gate_grants SET can_operate=true WHERE grant_id=$1',[staff.grant]);
    await denied(run(assign,foreignActor,foreignGrant));await denied(read(first.appointmentId,foreignActor,foreignGrant));
    await denied(run(assign,staff.actor,wrongFacility));await denied(read(first.appointmentId,staff.actor,wrongFacility));
    await denied(run(assign,{...staff.actor,country:'HT'}));
    await denied(run({...assign,arrivalId:b.eventId}));
    await denied(run({...assign,arrivalId:id()}));
    await reject(run({...assign,door:'B'}));
    await reject(run({...assign,stage:'at_door'}));
    assert.throws(()=>run(assign,one.actor,one.grant),{status:403});
    assert.throws(()=>run({...assign,recordedAt:new Date().toISOString()}),{status:400});
    assert.throws(()=>run({...assign,driver:'private'}),{status:400});
    assert.throws(()=>run({...assign,door:null}),{status:400});
    const scheduled=await book('16:00','C');
    const notArrived=await read(scheduled.appointmentId);
    assert.equal(notArrived.state,'scheduled');
    assert.equal(notArrived.evidence,null);
    for(const key of ['arrivalId','expected','assignedDoor','arrivalRecordedAt','doorAssignedAt','atDoorAt',
      'serviceStartedAt','completedAt','departedAt','arrivalOffsetSeconds','dwellSeconds','serviceSeconds','onTime']) {
      assert.equal(notArrived[key],null,key);
    }
    await denied(run({...assign,appointmentId:scheduled.appointmentId}));
    assert.deepEqual(await q('SELECT * FROM dock_operational_events'),[]);
    const observed=await read(a.appointmentId);
    assert.equal(observed.state,'arrived');
    assert.equal(observed.evidence,'staff_attested');
    assert.equal(observed.arrivalId,a.eventId);
    assert.equal(observed.expected,a.eventId);
    assert.equal(observed.assignedDoor,null);
    assert.equal(observed.dwellSeconds,null);
    assert.ok(Number(observed.arrivalOffsetSeconds)<0);
    assert.equal(observed.onTime,null);
  });

  let previous,assignAck;
  const assign=opBody(a,null,'door_assigned','A');
  await t.test('concurrent exact retry returns one first actor, one event and one actual door claim; no physical presence inferred',async()=>{
    const commands=(await q('SELECT count(*)::int AS n FROM dock_commands'))[0].n;
    const scheduled=await q('SELECT * FROM dock_active WHERE appointment_id=$1',[a.appointmentId]);
    const before=new Date((await q('SELECT clock_timestamp() AS t'))[0].t).getTime();
    const pair=native?await Promise.all([run(assign),run(assign)]):[await run(assign),await run(assign)];
    assignAck=pair.find(x=>!x.replay);previous=assignAck;
    assert.deepEqual(pair.map(x=>({...x,replay:false})),[assignAck,assignAck]);
    assert.deepEqual(pair.map(x=>x.replay).sort(),[false,true]);
    assert.equal(assignAck.evidence,'staff_attested');
    assert.equal(assignAck.arrivalId,a.eventId);assert.equal(assignAck.placementId,a.placementId);
    assert.match(assignAck.recordedAt,/Z$/);
    assert.ok(Date.parse(assignAck.recordedAt)>=before&&Date.parse(assignAck.recordedAt)<=new Date((await q('SELECT clock_timestamp() AS t'))[0].t).getTime());
    const [proof]=await q('SELECT * FROM dock_operational_events WHERE id=$1',[assignAck.eventId]);
    assert.equal(proof.actor_id,operator);assert.equal(proof.grant_id,staff.grant);
    assert.equal(proof.custody_id,site);assert.equal(proof.warehouse_id,1);
    assert.equal(proof.placement_id,a.placementId);assert.equal(proof.arrival_id,a.eventId);
    assert.equal(proof.appointment_id,a.appointmentId);
    assert.equal(new Date(proof.recorded_at).toISOString(),assignAck.recordedAt);
    assert.equal((await q('SELECT assignment_id FROM dock_door_claims WHERE arrival_id=$1',[a.eventId]))[0].assignment_id,assignAck.eventId);
    await reject(run({...assign,door:'B'}),'23505');
    await reject(run(assign,secondActor,secondGrant)); // different grant is not an identical replay
    await reject(run({...assign,requestId:id()}));
    assert.deepEqual(await run(assign),{...assignAck,replay:true});
    const snapshot=await read(a.appointmentId);
    assert.equal(snapshot.state,'door_assigned');assert.equal(snapshot.assignedDoor,'A');
    assert.equal(snapshot.atDoorAt,null);assert.equal(snapshot.dwellSeconds,null);assert.equal(snapshot.onTime,null);
    assert.equal(snapshot.expected,assignAck.eventId);
    assert.deepEqual(await q('SELECT * FROM dock_active WHERE appointment_id=$1',[a.appointmentId]),scheduled);
    assert.equal((await q('SELECT count(*)::int AS n FROM dock_commands'))[0].n,commands);
    await reject(run(opBody(b,null,'door_assigned','A'),foreignActor,foreignGrant),'23505');
  });

  await t.test('monotonic state and observation timestamps, explicit physical door, revocation and immutable audit',async()=>{
    await q('UPDATE dock_gate_grants SET can_operate=false WHERE grant_id=$1',[staff.grant]);
    await denied(run(assign));await denied(read(a.appointmentId));
    await q('UPDATE dock_gate_grants SET can_operate=true,active=false WHERE grant_id=$1',[staff.grant]);
    await denied(run(assign));await denied(read(a.appointmentId));
    await q('UPDATE dock_gate_grants SET active=true WHERE grant_id=$1',[staff.grant]);
    await reject(run(opBody(a,previous,'completed','A')));
    await reject(run(opBody(a,null,'at_door','A')));
    await reject(run(opBody(a,previous,'at_door','B')));
    // Trusted disposable owner attempts a backdated append: DB guard refuses even direct insertion.
    await reject(q(`INSERT INTO dock_operational_events(grant_id,actor_id,request_id,arrival_id,appointment_id,
        placement_id,custody_id,warehouse_id,door_id,previous_id,stage,recorded_at)
      SELECT grant_id,actor_id,$1,arrival_id,appointment_id,placement_id,custody_id,warehouse_id,door_id,id,
        'at_door',recorded_at-interval '1 second' FROM dock_operational_events WHERE id=$2`,[id(),previous.eventId]));
    previous=await run(opBody(a,previous,'at_door','A'));
    assert.equal((await read(a.appointmentId)).state,'at_door');
    await reject(run(opBody(a,previous,'departed','A')));
    previous=await run(opBody(a,previous,'in_progress','A'));
    assert.equal((await read(a.appointmentId)).serviceSeconds,null);
    const complete=await run(opBody(a,previous,'completed','A'));
    previous=complete;
    const snapshot=await read(a.appointmentId);
    assert.equal(snapshot.state,'completed');assert.ok(Number(snapshot.serviceSeconds)>=0);
    assert.equal(snapshot.departedAt,null);assert.equal(snapshot.dwellSeconds,null);
    // Planned window or service completion is not physical departure.
    await reject(run(opBody(b,null,'door_assigned','A'),foreignActor,foreignGrant),'23505');
    await reject(q('UPDATE dock_operational_events SET recorded_at=recorded_at WHERE id=$1',[complete.eventId]),'55000');
    await reject(q('DELETE FROM dock_operational_events WHERE id=$1',[complete.eventId]),'55000');
  });

  await t.test('only observed departure frees actual door and yields measured dwell; no invented on-time classification',async()=>{
    const exit=await run(opBody(a,previous,'departed','A'));previous=exit;
    const snapshot=await read(a.appointmentId);
    assert.equal(snapshot.state,'departed');
    assert.equal(snapshot.evidence,'staff_attested');
    assert.equal(snapshot.expected,exit.eventId);
    assert.equal(snapshot.assignedDoor,'A');
    assert.equal(snapshot.onTime,null);
    assert.ok(Number(snapshot.dwellSeconds)>=Number(snapshot.serviceSeconds));
    assert.equal(new Date(snapshot.departedAt).toISOString(),exit.recordedAt);
    const [times]=await q(`SELECT extract(epoch FROM (e.recorded_at-a.recorded_at))::text AS dwell,
      extract(epoch FROM (a.recorded_at-b.starts_at))::text AS offset
      FROM dock_operational_events e JOIN dock_arrivals a ON a.id=e.arrival_id
      JOIN dock_events b ON b.id=a.placement_id WHERE e.id=$1`,[exit.eventId]);
    assert.equal(snapshot.dwellSeconds,times.dwell);assert.equal(snapshot.arrivalOffsetSeconds,times.offset);
    const chain=await q('SELECT stage,recorded_at FROM dock_operational_events WHERE arrival_id=$1 ORDER BY recorded_at',[a.eventId]);
    assert.deepEqual(chain.map(e=>e.stage),['door_assigned','at_door','in_progress','completed','departed']);
    const observed=[Date.parse(a.recordedAt),...chain.map(e=>new Date(e.recorded_at).getTime())];
    assert.deepEqual(observed,[...observed].sort((x,y)=>x-y));
    assert.deepEqual(await q('SELECT * FROM dock_door_claims WHERE arrival_id=$1',[a.eventId]),[]);
    const next=await run(opBody(b,null,'door_assigned','A'),foreignActor,foreignGrant);
    assert.equal(next.stage,'door_assigned');
    const scoped=await read(b.appointmentId,foreignActor,foreignGrant);
    assert.equal(scoped.atDoorAt,null);
    assert.doesNotMatch(JSON.stringify(snapshot),/actorId|carrier|grantId|requestId|customer|driver/);
    await reject(run(opBody(a,previous,'departed','A')));
  });

  await t.test('two custodies with non-overlapping booked intervals cannot simultaneously claim the same actual door',async()=>{
    const firstB=await arrive(await book('17:00','B'));
    const secondB=await arrive(await book('18:00','B',other),foreignActor,foreignGrant);
    const left=()=>run(opBody(firstB,null,'door_assigned','B'));
    const right=()=>run(opBody(secondB,null,'door_assigned','B'),foreignActor,foreignGrant);
    const pair=native?await Promise.allSettled([left(),right()]):[...await Promise.allSettled([left()]),...await Promise.allSettled([right()])];
    assert.equal(pair.filter(x=>x.status==='fulfilled').length,1);
    assert.equal(pair.find(x=>x.status==='rejected').reason.code,'23505');
    assert.equal((await q(`SELECT count(*)::int AS n FROM dock_door_claims c JOIN dock_doors d ON d.id=c.door_id
      WHERE d.code='B' AND d.warehouse_id=1`))[0].n,1);
    assert.equal((await q('SELECT count(*)::int AS n FROM dock_operational_events WHERE arrival_id IN ($1,$2)',[firstB.eventId,secondB.eventId]))[0].n,1);
  });

  await t.test('injected failure rolls back actual claim and event; missing claim cannot be treated as a valid operation',async()=>{
    const candidate=await arrive(await book('19:00','C'));
    const body=opBody(candidate,null,'door_assigned','C');
    // Name sorts after projection trigger so rollback also proves the claim
    // inserted by that trigger cannot survive a failed receipt.
    await q(`CREATE FUNCTION dock_ops_fail_test() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'synthetic operation failure';END $$;
      CREATE TRIGGER zz_dock_ops_fail AFTER INSERT ON dock_operational_events
        FOR EACH ROW EXECUTE FUNCTION dock_ops_fail_test()`);
    try {
      await reject(run(body),'P0001');
      assert.deepEqual(await q('SELECT id FROM dock_operational_events WHERE arrival_id=$1',[candidate.eventId]),[]);
      assert.deepEqual(await q('SELECT * FROM dock_door_claims WHERE arrival_id=$1',[candidate.eventId]),[]);
    }finally{await q('DROP TRIGGER zz_dock_ops_fail ON dock_operational_events;DROP FUNCTION dock_ops_fail_test()');}
    const verified=await run(body);
    assert.equal(verified.replay,false);
    const another=await arrive(await book('20:00','C',other),foreignActor,foreignGrant);
    const [claim]=await q('DELETE FROM dock_door_claims WHERE arrival_id=$1 RETURNING *',[candidate.eventId]);
    await reject(read(candidate.appointmentId));
    await reject(run(opBody(another,null,'door_assigned','C'),foreignActor,foreignGrant),'23505');
    await reject(run(opBody(candidate,verified,'at_door','C')));
    await q('INSERT INTO dock_door_claims(door_id,arrival_id,assignment_id,warehouse_id) VALUES($1,$2,$3,$4)',
      [claim.door_id,claim.arrival_id,claim.assignment_id,claim.warehouse_id]);
    const atDoor=await run(opBody(candidate,verified,'at_door','C'));
    assert.equal(atDoor.stage,'at_door');
    // Even a syntactically valid claim FK must point to the actual
    // door-assigned stage, not a later observation at that door.
    await q('UPDATE dock_door_claims SET assignment_id=$1 WHERE arrival_id=$2',[atDoor.eventId,candidate.eventId]);
    await reject(read(candidate.appointmentId));
    await reject(run(opBody(candidate,atDoor,'in_progress','C')));
    await q('UPDATE dock_door_claims SET assignment_id=$1 WHERE arrival_id=$2',[verified.eventId,candidate.eventId]);
    assert.equal((await run(opBody(candidate,atDoor,'in_progress','C'))).stage,'in_progress');
  });

  await t.test('an inconsistent active booking projection cannot hide recorded arrival or permit another operation',async()=>{
    const old=await book('21:00','C');
    const slot=(await one.slots(local,'LIGHT',old.appointmentId)).find(row=>row.door==='B'&&row.wall==='21:00');
    const moved=await one.run({kind:'reschedule',requestId:id(),appointmentId:old.appointmentId,expected:old.eventId,
      day:local,load:'LIGHT',planId:slot.planId,door:slot.door,start:slot.start});
    const observed=await arrive(moved);
    const swap=event=>q(`UPDATE dock_active a SET event_id=e.id,door_id=e.door_id,starts_at=e.starts_at,ends_at=e.ends_at
      FROM dock_events e WHERE a.appointment_id=e.appointment_id AND e.id=$1`,[event]);
    await swap(old.eventId);
    try {
      await reject(read(moved.appointmentId));
      await denied(run(opBody(observed,null,'door_assigned','C')));
    }finally{await swap(moved.eventId);}
    assert.equal((await read(moved.appointmentId)).state,'arrived');
  });

  await t.test('staged HTTP operations need both explicit composition options, proper staff and evidence; no WMS or financial effects',async()=>{
    const express=require('express'),request=require('supertest');inject('../db',pool);
    let viewer=null;
    inject('../middleware/auth',{requireAuth:(req,res,next)=>{
      if(!viewer)return res.sendStatus(401);
      req.user=viewer;req.isImpersonated=!!req.get('x-fixture-impersonated');next();
    }});
    const factory=require('../staging/dock-yard/router'),app=express();app.use(express.json());
    app.use('/gate',factory(runtime,{includeGate:true}));
    app.use('/ops',factory(runtime,{includeOperations:true}));
    assert.throws(()=>factory(runtime,{includeGate:true,includeOperations:true}),/Separate restricted/);
    assert.throws(()=>factory(runtime,{includeGate:true,includeOperations:true,
      operationReadPool,operationWritePool:operationReadPool}),/Separate restricted/);
    assert.throws(()=>factory(runtime,{includeGate:true,includeOperations:true,
      operationReadPool:runtime,operationWritePool}),/Separate restricted/);
    assert.throws(()=>factory(runtime,{includeGate:true,includeOperations:true,
      operationReadPool:{connect:()=>operationReadPool.connect()},operationWritePool:{connect:()=>operationWritePool.connect()}}),/readiness proof/);
    app.use('/both',factory(runtime,{includeGate:true,includeOperations:true,operationReadPool,operationWritePool}));
    const path='/operator/'+staff.grant+'/operation-summary';
    const write='/operator/'+staff.grant+'/operation';
    const body={appointmentId:a.appointmentId};
    await request(app).post('/both'+path).send(body).expect(401);
    viewer={id:operator,role:'employee',logistics_role:'warehouse_operator'};
    await request(app).post('/gate'+path).send(body).expect(404);
    await request(app).post('/ops'+path).send(body).expect(404);
    await request(app).post('/both'+path).set('x-fixture-impersonated','1').send(body).expect(403);
    await request(app).post('/both'+path).send({...body,driver:'private'}).expect(400);
    const report=await request(app).post('/both'+path).send(body).expect(200);
    assert.equal(report.headers['cache-control'],'private, no-store');
    assert.equal(report.body.data.state,'departed');assert.equal(report.body.data.onTime,null);
    const replay=await request(app).post('/both'+write).send(assign).expect(200);
    assert.deepEqual(replay.body.data,{...assignAck,replay:true});
    viewer={id:one.actor.userId,role:'customer',logistics_role:'business_buyer'};
    await request(app).post('/both'+path).send(body).expect(403);
    await request(app).post('/both/carrier/'+one.grant+'/operation').send(assign).expect(404);
    viewer={id:one.actor.userId,role:'super_admin'};
    await request(app).post('/both'+path).send(body).expect(404);
    for(const table of ['wms_movements','wms_outbox','wms_unbilled','wms_out_orders','business_product_inventory']) {
      assert.deepEqual(await q('SELECT * FROM '+table),[]);
    }
  });
});
