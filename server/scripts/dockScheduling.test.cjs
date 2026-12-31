'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {database,fixture,plan,id,tuesday:day,native,inject}=require('./dockSchedulingFixture.cjs');
const service=require('../services/dockScheduling');

const book=(slot,load='LIGHT',date=day,windowId=null)=>({kind:'book',requestId:id(),day:date,load,
  planId:slot.planId,door:slot.door,start:slot.start,windowId});
const find=(slots,door,wall)=>slots.find(s=>s.door===door && s.wall===wall);
const reject=async promise=>assert.rejects(promise,{code:'23514'});

test('floor visibility uses scheduled window boundaries, never inferred arrival or private appointment data',()=>{
  const observedAt='2040-03-13T14:00:00.000Z';
  const appointment=(start,end,door)=>({start,end,door,load:'BOX',carrier:'PRIVATE-CARRIER',
    id:'PRIVATE-APPOINTMENT',expected:'PRIVATE-EVENT',windowId:'PRIVATE-INVITATION',future:false});
  const board={id:'scope',day:'2040-03-13',zone:'America/New_York',planId:'plan',doors:['A','B'],
    setup:true,configuration:{secret:'PRIVATE-SETUP'},intents:['PRIVATE-INTENT'],appointments:[
      appointment('2040-03-13T13:30:00Z','2040-03-13T14:00:00Z','A'),
      appointment('2040-03-13T14:00:00Z','2040-03-13T14:30:00Z','B'),
      appointment('2040-03-13T14:15:00Z','2040-03-13T14:45:00Z','C'),
    ]};
  const snapshot=service.floorSnapshot(board,observedAt);
  assert.deepEqual(snapshot.appointments.map(row=>row.window),['elapsed','reserved','upcoming']);
  assert.deepEqual(snapshot.doors,['A','B','C']);
  assert.equal(snapshot.asOf,observedAt);
  assert.deepEqual(Object.keys(snapshot).sort(),['id','day','zone','asOf','hasPlan','doors','appointments'].sort());
  assert.deepEqual(Object.keys(snapshot.appointments[0]).sort(),['door','load','start','end','window'].sort());
  assert.doesNotMatch(JSON.stringify(snapshot),/PRIVATE|carrier|arrival|dwell|no.show/i);
  assert.throws(()=>service.floorSnapshot(board,null),{status:503});
  assert.throws(()=>service.floorSnapshot({...board,appointments:[{...board.appointments[0],start:null}]},observedAt),{status:503});
});

test('dock scheduling on '+(native?'native PostgreSQL':'single-session PostgreSQL WASM'),async t=>{
  const pool=await database();
  t.after(()=>pool.end());
  const {staff,one,two,other,q,site,foreign,owner,operator,runtime}=await fixture(pool);
  await t.test('every staged Dock table column has a reviewed non-debt classification',async()=>{
    const {classifyColumn}=require('../security/dataClassification');
    const columns=await q(`SELECT c.table_name,c.column_name,c.data_type
      FROM information_schema.columns c JOIN information_schema.tables t
      ON t.table_schema=c.table_schema AND t.table_name=c.table_name
      WHERE c.table_schema='public' AND left(c.table_name,5)='dock_' AND t.table_type='BASE TABLE'
      ORDER BY c.table_name,c.ordinal_position`);
    assert.equal(new Set(columns.map(c=>c.table_name)).size,13);
    assert.ok(columns.length>60);
    for(const c of columns){
      const classified=classifyColumn('public.'+c.table_name,c.column_name,c.data_type);
      assert.ok(['plaintext-justified','hashed','encrypted'].includes(classified.protection),
        `${c.table_name}.${c.column_name}: ${classified.note}`);
    }
  });
  const config=plan();
  assert.equal((await staff.board(day)).planId,null);
  assert.deepEqual(await one.slots(day),[]);
  const receipt=await staff.run(config);
  assert.equal(receipt.replay,false);
  assert.deepEqual(await staff.run(config),{...receipt,replay:true});
  assert.equal((await staff.board(day)).revision,1);
  assert.deepEqual((await one.list()).map(r=>r.id),[one.grant]);
  const slots=await one.slots(day);
  assert.ok(find(slots,'A','08:00'));
  const primary=book(find(slots,'A','08:00'));
  const both=async (a,b)=>native?Promise.allSettled([a(),b()]):
    [...await Promise.allSettled([a()]),...await Promise.allSettled([b()])];
  const cancel=ack=>({kind:'cancel',requestId:id(),appointmentId:ack.appointmentId,expected:ack.eventId});
  const change=(kind,ack,slot,when=day)=>({kind,requestId:id(),appointmentId:ack.appointmentId,
    expected:ack.eventId,load:'LIGHT',day:when,planId:slot.planId,door:slot.door,start:slot.start});

  await t.test('setup, effective dates, capabilities, closures and door-specific blackouts',async()=>{
    assert.deepEqual((await one.board(day)).configuration,null);
    assert.equal((await staff.board(day)).configuration.doors.length,3);
    assert.deepEqual(await one.slots('2041-01-01'),[]);
    assert.deepEqual(await one.slots('2040-03-10'),[]);
    assert.ok(!find(slots,'B','11:45') && !find(slots,'B','12:00') && find(slots,'B','13:00'));
    assert.ok(!slots.some(s=>s.wall==='14:00' || s.wall==='13:45'));
    assert.ok(find(slots,'A','17:30') && !find(slots,'A','17:45'));
    const lift=await one.slots(day,'LIFT');
    assert.ok(lift.length && lift.every(s=>s.door==='A'));
    assert.throws(()=>one.run(plan()),{status:403});
    assert.throws(()=>staff.run({...plan(),zone:'America/Atlantis'}),{status:400});
    assert.throws(()=>staff.run({...plan(),concurrent:4}),{status:400});
    assert.throws(()=>one.run({...primary,notes:'forbidden'}),{status:400});
    assert.throws(()=>one.run({...primary,start:'2040-03-13T08:00:00'}),{status:400});
    await reject(staff.run(plan()));
    const cold=plan();
    cold.revision=1;
    cold.doors[0].capabilities.push('frozen');
    await reject(staff.run(cold));
    const stale=book(find(await one.slots('2040-04-10'),'A','10:00'),'LIGHT','2040-04-10');
    await reject(staff.run({...plan(),first:'2040-04-10',until:'2040-04-11',revision:1}));
    await staff.run({...plan(),first:'2040-04-10',until:'2040-04-11',revision:1,blackouts:[]});
    await reject(one.run(stale));
    const today=new Date().toISOString().slice(0,10);
    const next=new Date(Date.now()+86400000).toISOString().slice(0,10);
    const until=new Date(Date.now()+3*86400000).toISOString().slice(0,10);
    const short={...plan(),first:today,until,revision:2,blackouts:[],
      hours:[1,2,3,4,5,6,7].map(weekday=>({weekday,opens:0,closes:1440}))};
    short.loads[0].lead=43200;
    await staff.run(short);
    assert.equal((await one.slots(next)).length,0);
    assert.ok((await one.slots(next,'HEAVY')).length>0);
  });

  await t.test('IANA spring gap and fall fold resolve to actual instants',async()=>{
    const spring=await one.slots('2040-03-11');
    assert.ok(find(spring,'A','01:15') && find(spring,'A','03:00'));
    assert.ok(!spring.some(s=>s.wall.startsWith('02:') || s.wall==='01:45'));
    const fall=await one.slots('2040-11-04');
    const repeated=fall.filter(s=>s.wall==='01:00' && s.door==='A');
    assert.deepEqual(repeated.map(r=>r.offset),[-240,-300]);
    assert.equal(Date.parse(repeated[1].start)-Date.parse(repeated[0].start),3600000);
    for (const slot of repeated) await one.run(book(slot,'LIGHT','2040-11-04'));
    assert.equal((await one.board('2040-11-04')).appointments.length,2);
  });

  await t.test('role, country, business owner, custody and setup revocation are checked on every access',async()=>{
    await reject(service.board(runtime,two.actor,one.grant,{day}));
    await reject(service.board(runtime,{...one.actor,country:'HT'},one.grant,{day}));
    await reject(service.board(runtime,{...one.actor,mode:'operator'},one.grant,{day}));
    await q('UPDATE businesses SET user_id=$1 WHERE id=3',[owner]);
    await reject(one.board(day));
    await q('UPDATE businesses SET user_id=$1 WHERE id=3',[one.actor.userId]);
    await q('UPDATE wms_assignments SET can_configure=false WHERE custody_id=$1',[site]);
    await reject(staff.run(config));
    await q('UPDATE wms_assignments SET can_configure=true WHERE custody_id=$1',[site]);
    await assert.rejects(q('UPDATE dock_grants SET warehouse_id=2 WHERE id=$1',[one.grant]),{code:'55000'});
    const db=await runtime.connect();
    try {
      await db.query('BEGIN');
      await assert.rejects(db.query('INSERT INTO dock_active DEFAULT VALUES'),{code:'42501'});
    } finally {await db.query('ROLLBACK');db.release();}
  });

  const pair=await both(()=>one.run(primary),()=>one.run(primary));
  assert.ok(pair.every(r=>r.status==='fulfilled'));
  const saved=pair[0].value;
  await t.test('retries converge and stale writes, cross-carrier access and old event tokens fail closed',async()=>{
    assert.deepEqual(pair.map(p=>p.value.replay).sort(),[false,true]);
    assert.equal(pair[1].value.eventId,saved.eventId);
    assert.equal((await one.board(day)).appointments.length,1);
    assert.equal((await staff.board(day)).appointments.length,1);
    for (const viewer of [other,two]) {
      assert.equal((await viewer.board(day)).appointments.length,0);
      await reject(viewer.run(cancel(saved)));
      await reject(viewer.run({...primary,requestId:id()}));
    }
    await assert.rejects(one.run({...primary,door:'B'}),{code:'23505'});
    await q('UPDATE dock_grants SET active=false WHERE id=$1',[one.grant]);
    await reject(one.run(primary));
    await q('UPDATE dock_grants SET active=true WHERE id=$1',[one.grant]);
    await reject(staff.run({...plan(),revision:3}));
    const choices=await staff.slots(day,'LIGHT',saved.appointmentId);
    assert.deepEqual(choices.map(s=>s.door),['B','C']);
    await reject(staff.run(change('reassign',saved,find(slots,'C','09:00'))));
    const moved=await staff.run(change('reassign',saved,choices[0]));
    await reject(one.run(cancel(saved)));
    const later=change('reschedule',moved,find(slots,'C','09:00'));
    // Fail after the original placement has been removed inside dock_execute.
    const countBefore=(await q('SELECT count(*)::int AS n FROM dock_commands'))[0].n;
    await q(`CREATE FUNCTION dock_stop_test() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'synthetic insert failure'; END $$;
      CREATE TRIGGER dock_stop BEFORE INSERT ON dock_active FOR EACH ROW EXECUTE FUNCTION dock_stop_test()`);
    try {
      await assert.rejects(one.run(later),{code:'P0001'});
      assert.equal((await one.board(day)).appointments[0].expected,moved.eventId);
      assert.equal((await q('SELECT count(*)::int AS n FROM dock_commands'))[0].n,countBefore);
    } finally { await q('DROP TRIGGER dock_stop ON dock_active; DROP FUNCTION dock_stop_test()'); }
    const updated=await one.run(later);
    assert.equal((await one.run(later)).replay,true);
    assert.equal((await one.board(day)).appointments[0].door,'C');
    const stop=cancel(updated);
    assert.equal((await one.run(stop)).replay,false);
    assert.equal((await one.run(stop)).replay,true);
    await reject(one.run({...stop,requestId:id()}));
    assert.equal((await one.board(day)).appointments.length,0);
    const rows=await q(`SELECT c.action FROM dock_events e JOIN dock_commands c ON e.id=c.id
      WHERE e.appointment_id=$1`,[saved.appointmentId]);
    assert.deepEqual(rows.map(r=>r.action).sort(),['book','cancel','reassign','reschedule']);
    await assert.rejects(q('DELETE FROM dock_events WHERE false'),{code:'55000'});
    await assert.rejects(q('UPDATE dock_commands SET request_id=request_id WHERE false'),{code:'55000'});
  });

  await t.test('same door, shared labor and shared load limits span different operator tenants',async()=>{
    const compete=async (a,b)=>{
      const race=await both(()=>one.run(a),()=>other.run(b));
      assert.equal(race.filter(r=>r.status==='fulfilled').length,1);
      assert.equal(race.find(r=>r.status==='rejected').reason.code,'23514');
      const index=race.findIndex(r=>r.status==='fulfilled');
      await [one,other][index].run(cancel(race[index].value));
    };
    await compete(book(find(slots,'A','09:00')),book(find(slots,'A','09:15')));
    await compete(book(find(slots,'A','10:00'),'HEAVY'),book(find(slots,'B','10:30'),'HEAVY'));
    const fixed=await two.run(book(find(slots,'C','09:00')));
    await compete(book(find(slots,'A','09:00')),book(find(slots,'B','09:00')));
    await two.run(cancel(fixed));
    const a=await one.run(book(find(slots,'A','09:00')));
    const b=await other.run(book(find(slots,'B','09:30')));
    const long=await two.run(book(find(slots,'C','09:00'),'HEAVY'));
    await reject(two.run(change('reschedule',long,find(slots,'A','09:00'))));
    assert.equal((await two.board(day)).appointments[0].door,'C');
    await one.run(cancel(a));await other.run(cancel(b));await two.run(cancel(long));
  });

  await t.test('an assigned Phase 4 intent constrains one appointment and never receives stock',async()=>{
    const floor=require('../services/warehouseCustodyService');
    const portal=require('../services/warehouseClient');
    const product=id(),variant=id();
    await q("INSERT INTO wms_policies(custody_id,version,strategy,cold_chain,fast_pick) VALUES($1,1,'FIFO',false,false)",[site]);
    await q("INSERT INTO business_products(id,business_id,name) VALUES($1,2,'Demo')",[product]);
    await q("INSERT INTO business_product_variants(id,product_id,variant_name) VALUES($1,$2,'Blue')",[variant,product]);
    await q('INSERT INTO wms_portal_grants(custody_id,user_id,can_request) VALUES($1,$2,true)',[site,owner]);
    const post=data=>floor.post(pool,staff.actor,site,{requestId:id(),...data});
    await post({kind:'sku',sku:null,barcode:'0001',variantId:variant,baseUom:'EA',lengthMm:'1',widthMm:'1',
      heightMm:'1',weightG:'1',trackLot:false,trackExpiry:false,trackSerial:false,conversions:[]});
    const skuId=(await floor.configurationSnapshot(pool,staff.actor,site)).skus[0].id;
    const asn=await post({kind:'asn',code:'ASN1',lines:[{skuId,expected:'3',extra:'0',lot:null,expiry:null}]});
    const window=await portal.requestWindow(pool,{userId:owner,country:'US'},site,{requestId:id(),asnId:asn.operationId,
      startsAt:day+'T12:00:00.000Z',endsAt:day+'T13:00:00.000Z'});
    const invite=key=>q('INSERT INTO dock_invitations VALUES($1,$2,true)',[window.id,key]);
    await reject(invite(other.grant));
    await invite(one.grant);
    assert.equal((await one.board(day)).intents[0].code,'ASN1');
    assert.equal((await two.board(day)).intents.length,0);
    const options=await one.slots(day,'LIGHT',null,window.id);
    assert.deepEqual([...new Set(options.map(s=>s.wall))],['08:00','08:15','08:30']);
    const proposed=book(options[0],'LIGHT',day,window.id);
    await reject(two.run(proposed));
    await reject(one.run({...proposed,load:'LIFT'}));
    await reject(one.run({...proposed,start:find(slots,'A','10:00').start}));
    const ack=await one.run(proposed);
    await reject(one.run(book(options[1],'LIGHT',day,window.id)));
    await q('UPDATE dock_invitations SET active=false WHERE window_id=$1',[window.id]);
    await reject(one.run(change('reschedule',ack,options[1])));
    await one.run(cancel(ack));
    for (const table of ['wms_movements','wms_outbox','wms_unbilled','wms_out_orders','business_product_inventory']) {
      assert.deepEqual(await q('SELECT * FROM '+table),[]);
    }
  });

  await t.test('unmounted HTTP factory enforces Logistics capability and grant, including admins',async()=>{
    const express=require('express'), request=require('supertest');
    inject('../db',pool);
    let viewer=null;
    inject('../middleware/auth',{requireAuth:(req,res,next)=>{
      if (!viewer) return res.sendStatus(401);
      req.user=viewer;req.isImpersonated=!!req.get('x-fixture-impersonated');next();
    }});
    const app=express();
    app.use(express.json());
    app.use('/api/logistics/dock-scheduling',require('../staging/dock-yard/router')(runtime));
    await request(app).get('/api/logistics/dock-scheduling/carrier').expect(401);
    const operatorFloor='/api/logistics/dock-scheduling/operator/'+staff.grant+'/floor';
    const carrierFloor='/api/logistics/dock-scheduling/carrier/'+one.grant+'/floor';
    await request(app).post(operatorFloor).send({}).expect(401);

    viewer={id:one.actor.userId,role:'customer',logistics_role:'business_buyer'};
    await request(app).get('/api/logistics/dock-scheduling/carrier').set('x-fixture-impersonated','1').expect(403);
    await request(app).get('/api/logistics/dock-scheduling/operator').expect(403);
    await request(app).post(operatorFloor).send({}).expect(403);
    await request(app).post(carrierFloor).send({}).expect(404);
    const list=await request(app).get('/api/logistics/dock-scheduling/carrier').expect(200);
    assert.deepEqual(list.body.data.map(g=>g.id),[one.grant]);
    const url='/api/logistics/dock-scheduling/carrier/'+one.grant+'/commands';
    const input=book(find(slots,'B','16:00'));
    const result=await request(app).post(url).send(input).expect(201);
    await request(app).post(url).send(input).expect(200);
    await request(app).post(url).send({...input,notes:'unwanted'}).expect(400);
    await request(app).post(url).send(cancel(result.body.data)).expect(201);
    viewer={id:one.actor.userId,role:'super_admin'};
    await request(app).post('/api/logistics/dock-scheduling/operator/'+staff.grant+'/board').send({day}).expect(404);
    await request(app).post(operatorFloor).send({}).expect(404);
    assert.throws(()=>service.floor(runtime,one.actor,one.grant,{}),{status:403});
    viewer={id:operator,role:'employee',logistics_role:'warehouse_operator'};
    await request(app).post('/api/logistics/dock-scheduling/operator/'+staff.grant+'/board').send({day}).expect(200);
    await request(app).post(operatorFloor).send({day}).expect(400);
    await request(app).post(operatorFloor).set('x-fixture-impersonated','1').send({}).expect(403);
    const initial=await request(app).post(operatorFloor).send({}).expect(200);
    const local=initial.body.data.day;
    const next=new Date(Date.parse(local)+86400000).toISOString().slice(0,10);
    const until=new Date(Date.parse(local)+2*86400000).toISOString().slice(0,10);
    assert.equal(local,new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York',
      year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(initial.body.data.asOf)));
    assert.equal(initial.headers['cache-control'],'private, no-store');

    // Simulate authoritative historical and current reservations under the
    // disposable schema owner; no real booking, carrier alert or WMS mutation.
    const published=await staff.run({...plan(),first:local,until,revision:(await staff.board(local)).revision,
      blackouts:[],hours:[1,2,3,4,5,6,7].map(weekday=>({weekday,opens:0,closes:1440}))});
    const seed=async (partner,custody,door,template,localDay)=>{
      const cmd=id();
      await q(`INSERT INTO dock_commands(id,grant_id,actor_id,request_id,fingerprint,action)
        VALUES($1,$2,$3,$4,sha256(convert_to('synthetic floor fixture','UTF8')),'book')`,
        [cmd,partner.grant,partner.actor.userId,id()]);
      await q(`INSERT INTO dock_events(id,appointment_id,carrier_id,custody_id,warehouse_id,plan_id,
          template,door_id,starts_at,ends_at,cancelled)
        SELECT $1,$1,$2,$3,1,$4,$5,d.id,
          ($7::date+time '08:00') AT TIME ZONE 'America/New_York',
          ($7::date+time '08:00'+make_interval(mins=>t.minutes)) AT TIME ZONE 'America/New_York',false
        FROM dock_doors d JOIN dock_templates t ON t.plan_id=$4 AND t.code=$5
        WHERE d.warehouse_id=1 AND d.code=$6`,
        [cmd,partner.grant,custody,published.eventId,template,door,localDay]);
      await q(`INSERT INTO dock_active(appointment_id,event_id,warehouse_id,door_id,starts_at,ends_at)
        SELECT appointment_id,id,warehouse_id,door_id,starts_at,ends_at FROM dock_events WHERE id=$1`,[cmd]);
      return cmd;
    };
    const privateIds=[];
    for(const date of [local,next]) {
      privateIds.push(await seed(one,site,'A','LIGHT',date));
      privateIds.push(await seed(other,foreign,'B','HEAVY',date));
    }
    const before=(await q('SELECT count(*)::int AS n FROM dock_commands'))[0].n;
    const loaded=await request(app).post(operatorFloor).send({}).expect(200);
    const visible=loaded.body.data;
    assert.equal(visible.id,staff.grant);
    assert.ok([local,next].includes(visible.day));
    assert.equal(visible.hasPlan,true);
    assert.deepEqual(visible.doors,['A','B','C']);
    assert.equal(visible.appointments.length,1);
    assert.equal(visible.appointments[0].door,'A');
    assert.equal(visible.appointments[0].load,'LIGHT');
    assert.equal(visible.appointments[0].window,Date.parse(visible.asOf)<Date.parse(visible.appointments[0].start)?'upcoming':
      Date.parse(visible.asOf)<Date.parse(visible.appointments[0].end)?'reserved':'elapsed');
    const json=JSON.stringify(visible);
    for(const privateValue of [...privateIds,'Carrier One','Other carrier','HEAVY','configuration','windowId']) {
      assert.ok(!json.includes(privateValue),privateValue);
    }
    assert.equal((await q('SELECT count(*)::int AS n FROM dock_commands'))[0].n,before);
    for(const table of ['wms_movements','wms_outbox','wms_unbilled']) assert.deepEqual(await q('SELECT * FROM '+table),[]);
    await q('UPDATE dock_grants SET active=false WHERE id=$1',[staff.grant]);
    await request(app).post(operatorFloor).send({}).expect(404);
    await q('UPDATE dock_grants SET active=true WHERE id=$1',[staff.grant]);

    if (native && process.env.DOCK_TEST_BROWSER==='1') {
      await require('../../client/scripts/dockSchedulingMounted.cjs')({app,staff,one,day,setViewer:user=>{viewer=user;}});
    }
  });

  await t.test('physical facility plan publication requires separate exact provisioner authority; revocation fences replay and configuration',async()=>{
    // A different tenant/custody sharing the same physical site may have
    // WMS configure and ordinary Dock operator rights without permission
    // to alter everyone's shared doors/labor/opening hours.
    const actor={userId:id(),country:'US',mode:'operator'},grant=id();
    await q("INSERT INTO users(id,country) VALUES($1,'US')",[actor.userId]);
    await q('INSERT INTO wms_assignments(custody_id,user_id,can_configure) VALUES($1,$2,true)',[foreign,actor.userId]);
    await q(`INSERT INTO dock_grants(id,custody_id,warehouse_id,user_id,mode,can_setup,active)
      VALUES($1,$2,1,$3,'operator',true,true)`,[grant,foreign,actor.userId]);
    const board=date=>service.board(runtime,actor,grant,{day:date});
    const run=body=>service.execute(runtime,actor,grant,body);
    const denied=promise=>assert.rejects(promise,{code:'23514',constraint:'dock_denied'});
    const revision=(await q('SELECT COALESCE(max(revision),0)::int AS rev FROM dock_plans WHERE warehouse_id=1'))[0].rev;
    const config={...plan(),first:'2042-08-01',until:'2042-08-04',revision,blackouts:[],
      hours:[1,2,3,4,5,6,7].map(weekday=>({weekday,opens:0,closes:1440}))};
    const commandCount=async()=>(await q('SELECT count(*)::int AS n FROM dock_commands'))[0].n;
    const before=await commandCount();
    assert.equal((await board(day)).setup,false);
    assert.equal((await board(day)).configuration,null);
    await denied(run(config));assert.equal(await commandCount(),before);
    await assert.rejects(q('INSERT INTO dock_facility_plan_grants(grant_id,custody_id,warehouse_id,actor_id) VALUES($1,$2,2,$3)',[grant,foreign,actor.userId]),{code:'23503'});
    await assert.rejects(q('INSERT INTO dock_facility_plan_grants(grant_id,custody_id,warehouse_id,actor_id) VALUES($1,$2,1,$3)',[grant,foreign,staff.actor.userId]),{code:'23503'});
    await assert.rejects(q('INSERT INTO dock_facility_plan_grants(grant_id,custody_id,warehouse_id,actor_id) VALUES($1,$2,1,$3)',[other.grant,foreign,other.actor.userId]),{code:'23514'});
    await q('INSERT INTO dock_facility_plan_grants(grant_id,custody_id,warehouse_id,actor_id) VALUES($1,$2,1,$3)',[grant,foreign,actor.userId]);
    assert.equal((await q('SELECT active FROM dock_facility_plan_grants WHERE grant_id=$1',[grant]))[0].active,false);
    await denied(run(config));
    assert.equal((await board(day)).configuration,null);
    // Runtime cannot inspect or provision this separate authority.
    const db=await runtime.connect();
    try{
      await db.query('BEGIN');
      await assert.rejects(db.query('SELECT * FROM dock_facility_plan_grants'),{code:'42501'});
      await db.query('ROLLBACK');
      await db.query('BEGIN');
      await assert.rejects(db.query('UPDATE dock_facility_plan_grants SET active=true'),{code:'42501'});
    }finally{await db.query('ROLLBACK');db.release();}
    await assert.rejects(q('UPDATE dock_facility_plan_grants SET actor_id=actor_id WHERE grant_id=$1',[grant]),{code:'55000'});
    await q('UPDATE dock_facility_plan_grants SET active=true WHERE grant_id=$1',[grant]);
    const published=await run(config);
    assert.equal(published.replay,false);
    assert.deepEqual(await run(config),{...published,replay:true});
    const visible=await board(config.first);
    assert.equal(visible.setup,true);assert.equal(visible.planId,published.eventId);assert.equal(visible.configuration.doors.length,3);
    assert.equal((await one.board(config.first)).configuration,null);
    const slot=(await other.slots(config.first,'LIGHT'))[0];
    assert.ok(slot);
    const booking=await other.run(book(slot,'LIGHT',config.first));
    assert.ok((await board(config.first)).appointments.some(x=>x.id===booking.appointmentId));
    assert.ok(!(await staff.board(config.first)).appointments.some(x=>x.id===booking.appointmentId));
    await q('UPDATE dock_facility_plan_grants SET active=false WHERE grant_id=$1',[grant]);
    await denied(run(config));assert.equal((await board(config.first)).setup,false);
    assert.equal((await board(config.first)).configuration,null);
    // Revoking physical-plan authority does not revoke ordinary scoped
    // custody appointment handling or a carrier's own booking rights.
    assert.ok((await board(config.first)).appointments.some(x=>x.id===booking.appointmentId));
    await run({kind:'cancel',requestId:id(),appointmentId:booking.appointmentId,expected:booking.eventId});
    if(native){
      await q('UPDATE dock_facility_plan_grants SET active=true WHERE grant_id=$1',[grant]);
      const lock=await pool.connect();
      const countBefore=await commandCount();
      const later={...config,requestId:id(),revision:revision+1,first:'2042-09-01',until:'2042-09-02'};
      try{
        await lock.query('BEGIN');
        await lock.query('SELECT grant_id FROM dock_facility_plan_grants WHERE grant_id=$1 FOR UPDATE',[grant]);
        const refused=denied(run(later));
        await new Promise(resolve=>setTimeout(resolve,40));
        await lock.query('UPDATE dock_facility_plan_grants SET active=false WHERE grant_id=$1',[grant]);
        await lock.query('COMMIT');await refused;
      }finally{await lock.query('ROLLBACK');lock.release();}
      assert.equal(await commandCount(),countBefore);
    }
    for(const table of ['wms_movements','wms_outbox','wms_unbilled','wms_out_orders','business_product_inventory'])
      assert.deepEqual(await q('SELECT * FROM '+table),[]);
  });

});
