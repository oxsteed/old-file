'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {database,fixture,plan,id,native,inject}=require('./dockSchedulingFixture.cjs');
const gate=require('../services/dockGate');
const schedule=require('../services/dockScheduling');
assert.equal(process.env.DOCK_TEST_GATE,'1');

const stepDay=(day,n)=>new Date(Date.parse(day)+n*86400000).toISOString().slice(0,10);
const reject=(promise,code='23514')=>assert.rejects(promise,{code});
const requestBody=ack=>({requestId:id(),appointmentId:ack.appointmentId,expected:ack.eventId});
const cancel=ack=>({kind:'cancel',requestId:id(),appointmentId:ack.appointmentId,expected:ack.eventId});

test('staged gate arrival evidence on '+(native?'native PostgreSQL':'single-session PostgreSQL WASM'),async t=>{
  const pool=await database();
  t.after(()=>pool.end());
  const {q,site,foreign,operator,runtime,staff,one,two,other}=await fixture(pool);
  const arrive=(body,actor=staff.actor,grant=staff.grant)=>gate.recordArrival(runtime,actor,grant,body);
  // Choose a fixed IANA offset with the database's current local time near
  // noon so future, same-day and next-day checks are deterministic.
  const now=new Date((await q('SELECT clock_timestamp() AS t'))[0].t);
  const offset=12-now.getUTCHours();
  const zone=offset===0?'UTC':'Etc/GMT'+(offset>0?'-':'+')+Math.abs(offset);
  const local=new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
  const config={...plan(),zone,first:stepDay(local,-1),until:stepDay(local,2),blackouts:[],
    hours:[1,2,3,4,5,6,7].map(weekday=>({weekday,opens:0,closes:1440}))};
  const published=await staff.run(config);
  const book=async (wall,door='A',date=local,partner=one)=>{
    const slot=(await partner.slots(date,'LIGHT')).find(row=>row.wall===wall&&row.door===door);
    assert.ok(slot,wall+' '+door+' '+date);
    return partner.run({kind:'book',requestId:id(),day:date,load:'LIGHT',planId:slot.planId,
      door:slot.door,start:slot.start,windowId:null});
  };
  const first=await book('14:00');
  const denied=async p=>assert.rejects(p,{code:'23514',constraint:'dock_denied'});

  await t.test('new gate schema holds only classified operational IDs, flags and audit times',async()=>{
    const {classifyColumn}=require('../security/dataClassification');
    const columns=await q(`SELECT table_name,column_name,data_type FROM information_schema.columns
      WHERE table_schema='public' AND table_name IN ('dock_gate_grants','dock_arrivals')
      ORDER BY table_name,ordinal_position`);
    assert.equal(new Set(columns.map(row=>row.table_name)).size,2);
    assert.equal(columns.length,12);
    for(const row of columns) {
      assert.ok(['uuid','integer','boolean','timestamp with time zone'].includes(row.data_type),row.column_name);
      const classified=classifyColumn('public.'+row.table_name,row.column_name,row.data_type);
      assert.equal(classified.protection,'plaintext-justified',row.column_name+': '+classified.note);
    }
    const [privileges]=await q(`SELECT count(*)::int AS n FROM pg_proc p
      CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
      WHERE p.proname='dock_record_arrival' AND a.grantee=0 AND a.privilege_type='EXECUTE'`);
    assert.equal(privileges.n,0);
  });

  await t.test('gate access is explicit, operator-only and rejects personal data or client timestamps',async()=>{
    const body=requestBody(first);
    await denied(arrive(body));
    await reject(q('INSERT INTO dock_gate_grants VALUES($1,true)',[one.grant]));
    await q('INSERT INTO dock_gate_grants(grant_id) VALUES($1)',[staff.grant]);
    await denied(arrive(body));
    await q('UPDATE dock_gate_grants SET active=true WHERE grant_id=$1',[staff.grant]);
    assert.throws(()=>arrive({...body,driverName:'private'}),{status:400});
    assert.throws(()=>arrive({...body,recordedAt:new Date().toISOString()}),{status:400});
    assert.throws(()=>arrive(body,one.actor,one.grant),{status:403});
    await denied(arrive(body,{...staff.actor,country:'HT'}));
    await denied(arrive(body,staff.actor,id()));
    await denied(arrive({...body,appointmentId:id()}));
    await q('UPDATE dock_grants SET active=false WHERE id=$1',[one.grant]);
    await denied(arrive(body));
    await q('UPDATE dock_grants SET active=true WHERE id=$1',[one.grant]);
  });

  const provision=async(custody,warehouse,userId)=>{
    const grant=id();
    await q('INSERT INTO wms_assignments(custody_id,user_id) VALUES($1,$2)',[custody,userId]);
    await q(`INSERT INTO dock_grants(id,custody_id,warehouse_id,user_id,mode,active)
      VALUES($1,$2,$3,$4,'operator',true)`,[grant,custody,warehouse,userId]);
    await q('INSERT INTO dock_gate_grants VALUES($1,true)',[grant]);
    return grant;
  };
  const secondActor={userId:id(),country:'US',mode:'operator'};
  await q("INSERT INTO users(id,country) VALUES($1,'US')",[secondActor.userId]);
  const secondGrant=await provision(site,1,secondActor.userId);
  const foreignActor={...other.actor,mode:'operator'};
  const foreignGrant=await provision(foreign,1,foreignActor.userId);
  const otherSite=id();
  await q(`INSERT INTO wms_custodies(id,tenant_id,client_id,warehouse_id)
    SELECT $1,tenant_id,client_id,2 FROM wms_custodies WHERE id=$2`,[otherSite,site]);
  const otherFacilityGrant=await provision(otherSite,2,operator);

  await t.test('other custody at same door pool and same operator at another warehouse cannot attest this booking',async()=>{
    const body=requestBody(first);
    await denied(arrive(body,foreignActor,foreignGrant));
    await denied(arrive(body,staff.actor,otherFacilityGrant));
    await denied(arrive(body,staff.actor,foreignGrant));
    assert.deepEqual(await q('SELECT * FROM dock_arrivals'),[]);
  });

  let firstAck;
  const original=requestBody(first);
  await t.test('simultaneous identical request retries preserve exact first actor, placement and DB time',async()=>{
    const bookedBefore=await q('SELECT * FROM dock_active WHERE appointment_id=$1',[first.appointmentId]);
    const commandCount=(await q('SELECT count(*)::int AS n FROM dock_commands'))[0].n;
    const before=new Date((await q('SELECT clock_timestamp() AS t'))[0].t).getTime();
    const pair=native?await Promise.all([arrive(original),arrive(original)]):[await arrive(original),await arrive(original)];
    firstAck=pair.find(row=>!row.replay);
    assert.deepEqual(pair.map(row=>row.replay).sort(),[false,true]);
    assert.deepEqual(pair.map(row=>({...row,replay:false})),[firstAck,firstAck]);
    assert.equal(firstAck.appointmentId,first.appointmentId);
    assert.equal(firstAck.placementId,first.eventId);
    assert.equal(firstAck.evidence,'staff_attested');
    assert.match(firstAck.recordedAt,/Z$/);
    const after=new Date((await q('SELECT clock_timestamp() AS t'))[0].t).getTime();
    assert.ok(Date.parse(firstAck.recordedAt)>=before&&Date.parse(firstAck.recordedAt)<=after);
    const [row]=await q('SELECT * FROM dock_arrivals WHERE id=$1',[firstAck.eventId]);
    assert.equal(row.grant_id,staff.grant);
    assert.equal(row.actor_id,operator);
    assert.equal(row.custody_id,site);
    assert.equal(row.carrier_id,one.grant);
    assert.equal(row.placement_id,first.eventId);
    assert.equal(row.appointment_id,first.appointmentId);
    assert.equal(row.warehouse_id,1);
    assert.equal(new Date(row.recorded_at).toISOString(),firstAck.recordedAt);
    await reject(arrive({...original,expected:id()}),'23505');
    await reject(arrive(original,secondActor,secondGrant),'23505');
    await reject(arrive({...original,requestId:id()},secondActor,secondGrant),'23505');
    await reject(arrive({...original,requestId:id()}),'23505');
    assert.equal((await q('SELECT count(*)::int AS n FROM dock_arrivals'))[0].n,1);
    assert.deepEqual(await arrive(original),{...firstAck,replay:true});
    assert.deepEqual(await q('SELECT * FROM dock_active WHERE appointment_id=$1',[first.appointmentId]),bookedBefore);
    assert.equal((await q('SELECT count(*)::int AS n FROM dock_commands'))[0].n,commandCount);
  });

  await t.test('live gate and WMS assignment revocation denies even replay; audit records immutable',async()=>{
    await q('UPDATE dock_gate_grants SET active=false WHERE grant_id=$1',[staff.grant]);
    await denied(arrive(original));
    await q('UPDATE dock_gate_grants SET active=true WHERE grant_id=$1',[staff.grant]);
    await q('DELETE FROM wms_assignments WHERE custody_id=$1 AND user_id=$2',[site,operator]);
    await denied(arrive(original));
    await q('INSERT INTO wms_assignments(custody_id,user_id,can_configure) VALUES($1,$2,true)',[site,operator]);
    await reject(q('UPDATE dock_arrivals SET actor_id=actor_id WHERE id=$1',[firstAck.eventId]),'55000');
    await reject(q('DELETE FROM dock_arrivals WHERE id=$1',[firstAck.eventId]),'55000');
    await reject(q('UPDATE dock_gate_grants SET grant_id=grant_id WHERE grant_id=$1',[staff.grant]),'55000');
  });

  await t.test('early arrival fences cancellation and placement changes without changing the active schedule',async()=>{
    const before=(await q('SELECT count(*)::int AS n FROM dock_commands'))[0].n;
    await reject(one.run(cancel(first)));
    const changed=(await one.slots(local,'LIGHT',first.appointmentId)).find(row=>row.door==='B');
    assert.ok(changed);
    await reject(one.run({kind:'reschedule',requestId:id(),appointmentId:first.appointmentId,expected:first.eventId,
      day:local,load:'LIGHT',planId:changed.planId,door:changed.door,start:changed.start}));
    await reject(staff.run({kind:'reassign',requestId:id(),appointmentId:first.appointmentId,expected:first.eventId,
      day:local,load:'LIGHT',planId:published.eventId,door:'B',start:(await staff.board(local)).appointments[0].start}));
    assert.equal((await q('SELECT count(*)::int AS n FROM dock_commands'))[0].n,before);
    assert.equal((await q('SELECT event_id FROM dock_active WHERE appointment_id=$1',[first.appointmentId]))[0].event_id,first.eventId);
  });

  await t.test('stale, cancelled and out-of-day reservations are denied and only current placement can be attested',async()=>{
    const old=await book('15:00');
    const available=(await one.slots(local,'LIGHT',old.appointmentId)).find(row=>row.door==='B'&&row.wall==='15:00');
    const moved=await one.run({kind:'reschedule',requestId:id(),appointmentId:old.appointmentId,expected:old.eventId,
      day:local,load:'LIGHT',planId:available.planId,door:available.door,start:available.start});
    await reject(arrive(requestBody(old)));
    const ack=await arrive(requestBody(moved));
    assert.equal(ack.placementId,moved.eventId);
    const cancelled=await book('16:00');
    await one.run(cancel(cancelled));
    await denied(arrive(requestBody(cancelled)));
    const future=await book('14:00','A',stepDay(local,1));
    await reject(arrive(requestBody(future)));
  });

  await t.test('simultaneous gate and cancellation serialize; no cancelled appointment can retain arrival evidence',async()=>{
    const candidate=await book('17:00');
    const body=requestBody(candidate);
    const race=native?await Promise.allSettled([arrive(body),one.run(cancel(candidate))]):
      [...await Promise.allSettled([arrive(body)]),...await Promise.allSettled([one.run(cancel(candidate))])];
    assert.equal(race.filter(row=>row.status==='fulfilled').length,1);
    const arrivals=await q('SELECT id FROM dock_arrivals WHERE appointment_id=$1',[candidate.appointmentId]);
    const active=await q('SELECT event_id FROM dock_active WHERE appointment_id=$1',[candidate.appointmentId]);
    assert.deepEqual([arrivals.length,active.length],race[0].status==='fulfilled'?[1,1]:[0,0]);
  });

  await t.test('injected failure rolls back and restricted runtime has no direct arrival table write or read',async()=>{
    const candidate=await book('18:00');
    const body=requestBody(candidate);
    await q(`CREATE FUNCTION dock_gate_fail_test() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'synthetic arrival failure';END $$;
      CREATE TRIGGER dock_gate_fail AFTER INSERT ON dock_arrivals FOR EACH ROW EXECUTE FUNCTION dock_gate_fail_test()`);
    try {
      await reject(arrive(body),'P0001');
      assert.deepEqual(await q('SELECT id FROM dock_arrivals WHERE appointment_id=$1',[candidate.appointmentId]),[]);
    } finally {await q('DROP TRIGGER dock_gate_fail ON dock_arrivals;DROP FUNCTION dock_gate_fail_test()');}
    assert.equal((await arrive(body)).replay,false);
    const db=await runtime.connect();
    try {
      for (const sql of ['SELECT * FROM dock_arrivals','INSERT INTO dock_arrivals DEFAULT VALUES','SELECT * FROM dock_gate_grants','INSERT INTO dock_gate_grants DEFAULT VALUES','SELECT dock_arrived_booking_guard()']) {
        await db.query('BEGIN');
        try {await reject(db.query(sql),'42501');}
        finally {await db.query('ROLLBACK');}
      }
    } finally {db.release();}
  });

  await t.test('staged HTTP entry point requires deliberate gate composition and authenticates scope without WMS effects',async()=>{
    const express=require('express'),request=require('supertest');
    inject('../db',pool);
    let viewer=null;
    inject('../middleware/auth',{requireAuth:(req,res,next)=>{
      if (!viewer) return res.sendStatus(401);
      req.user=viewer;req.isImpersonated=!!req.get('x-fixture-impersonated');next();
    }});
    const factory=require('../staging/dock-yard/router');
    const app=express();app.use(express.json());
    app.use('/off',factory(runtime));
    app.use('/on',factory(runtime,{includeGate:true}));
    const path='/operator/'+staff.grant+'/arrival';
    const candidate=await book('19:00');
    const body=requestBody(candidate);
    await request(app).post('/on'+path).send(body).expect(401);
    viewer={id:operator,role:'employee',logistics_role:'warehouse_operator'};
    await request(app).post('/off'+path).send(body).expect(404);
    await request(app).post('/on'+path).set('x-fixture-impersonated','1').send(body).expect(403);
    await request(app).post('/on'+path).send({...body,phone:'private'}).expect(400);
    viewer={id:one.actor.userId,role:'customer',logistics_role:'business_buyer'};
    await request(app).post('/on'+path).send(body).expect(403);
    await request(app).post('/on/carrier/'+one.grant+'/arrival').send(body).expect(404);
    viewer={id:one.actor.userId,role:'super_admin'};
    await request(app).post('/on'+path).send(body).expect(404);
    viewer={id:operator,role:'employee',logistics_role:'warehouse_operator'};
    const receipt=await request(app).post('/on'+path).send(body).expect(201);
    assert.equal(receipt.headers['cache-control'],'private, no-store');
    assert.deepEqual(Object.keys(receipt.body.data).sort(),['eventId','appointmentId','placementId','recordedAt','evidence','replay'].sort());
    const replay=await request(app).post('/on'+path).send(body).expect(200);
    assert.deepEqual(replay.body.data,{...receipt.body.data,replay:true});
    await request(app).post('/on'+path).send({...body,expected:id()}).expect(409);
    for(const table of ['wms_movements','wms_outbox','wms_unbilled','wms_out_orders','business_product_inventory']) {
      assert.deepEqual(await q('SELECT * FROM '+table),[]);
    }
  });
});
