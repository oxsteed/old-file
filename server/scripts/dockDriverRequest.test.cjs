'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {database,fixture,plan,id,native}=require('./dockSchedulingFixture.cjs');
const driver=require('../services/dockDriverRequest'),gate=require('../services/dockGate');
const {Pool}=require('pg');
assert.equal(process.env.DOCK_TEST_DRIVER_REQUEST,'1');assert.equal(native,true);
const generic={state:'contact_gate_staff'};
test('staged one-use driver arrival requests, no actual arrival',async t=>{
  const pool=await database();t.after(()=>pool.end());
  const {q,site,foreign,operator,runtime,staff,one,other,operationReadPool,operationWritePool,yardReadPool,yardWritePool}=await fixture(pool);
  t.after(()=>Promise.all([operationReadPool.end(),operationWritePool.end(),yardReadPool.end(),yardWritePool.end()]));
  await q(`CREATE ROLE dock_driver_issuer_test LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
    CREATE ROLE dock_driver_submitter_test LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
    GRANT USAGE ON SCHEMA public TO dock_driver_issuer_test,dock_driver_submitter_test;
    GRANT EXECUTE ON FUNCTION dock_manage_driver_request(uuid,text,uuid,uuid,uuid,text,text,uuid) TO dock_driver_issuer_test;
    GRANT EXECUTE ON FUNCTION dock_submit_driver_request(text) TO dock_driver_submitter_test`);
  const login=user=>new Pool({host:process.env.WMS_TEST_SOCKET,port:5432,user,database:'postgres',max:3});
  const issuer=login('dock_driver_issuer_test'),submitter=login('dock_driver_submitter_test');
  t.after(()=>Promise.all([issuer.end(),submitter.end()]));
  await assert.rejects(driver.verifyDriverRequestPools(submitter,issuer),{status:503});
  await q(require('node:fs').readFileSync(require('node:path').join(__dirname,'../staging/wms/runtime-roles.sql'),'utf8'));
  await q('GRANT EXECUTE ON FUNCTION wms_destinations(uuid,uuid,text,boolean) TO oxsteed_wms_operator; REVOKE EXECUTE ON FUNCTION wms_destinations(uuid,uuid,text,boolean) FROM PUBLIC');
  await driver.verifyDriverRequestPools(submitter,issuer);
  const now=new Date((await q('SELECT clock_timestamp() AS t'))[0].t), offset=12-now.getUTCHours();
  const zone=offset===0?'UTC':'Etc/GMT'+(offset>0?'-':'+')+Math.abs(offset);
  const local=new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
  await staff.run({...plan(),zone,first:local,until:new Date(Date.parse(local)+2*86400000).toISOString().slice(0,10),
    blackouts:[],hours:[1,2,3,4,5,6,7].map(weekday=>({weekday,opens:0,closes:1440}))});
  await q('INSERT INTO dock_gate_grants(grant_id,active) VALUES($1,true)',[staff.grant]);
  const book=async(wall,door='A',partner=one)=>{
    const slot=(await partner.slots(local,'LIGHT')).find(row=>row.wall===wall&&row.door===door);
    assert.ok(slot,wall+' '+door);
    return partner.run({kind:'book',requestId:id(),day:local,load:'LIGHT',planId:slot.planId,door:slot.door,start:slot.start,windowId:null});
  };
  const bookings=await Promise.all([book('14:00'),book('15:00'),book('16:00'),book('17:00'),book('18:00'),book('19:00'),book('20:00')]);
  const [a,b,c,d,e,f,g]=bookings;
  const body=(booking,action='issue',credentialId)=>({action,appointmentId:booking.appointmentId,expected:booking.eventId,...(credentialId?{credentialId}:{})});
  const manage=(booking,action='issue',credentialId)=>driver.manage(issuer,staff.actor,staff.grant,body(booking,action,credentialId));
  const submit=credential=>driver.submit(submitter,{credential});
  const count=async()=>+(await q("SELECT count(*) AS n FROM dock_driver_credential_end WHERE disposition='requested'"))[0].n;
  await t.test('actual restricted roles, classification, wrong pool and explicit entitlement',async()=>{
    await assert.rejects(manage(a),{status:409});
    await q('UPDATE dock_gate_grants SET can_issue_driver_request=true WHERE grant_id=$1',[staff.grant]);
    assert.throws(()=>driver.manage(issuer,one.actor,one.grant,body(a)),{status:403});
    await assert.rejects(driver.manage(issuer,{...staff.actor,country:'HT'},staff.grant,body(a)),{status:409});
    const otherBooking=await book('21:00','A',other);
    await assert.rejects(manage(otherBooking),{status:409});
    const otherSite=id(),wrongGrant=id();
    await q("INSERT INTO wms_custodies(id,tenant_id,client_id,warehouse_id) SELECT $1,tenant_id,client_id,2 FROM wms_custodies WHERE id=$2",[otherSite,site]);
    await q("INSERT INTO wms_assignments(custody_id,user_id,can_configure) VALUES($1,$2,true)",[otherSite,operator]);
    await q("INSERT INTO dock_grants(id,custody_id,warehouse_id,user_id,mode,can_setup,active) VALUES($1,$2,2,$3,'operator',true,true)",[wrongGrant,otherSite,operator]);
    await q("INSERT INTO dock_gate_grants(grant_id,active,can_issue_driver_request) VALUES($1,true,true)",[wrongGrant]);
    await assert.rejects(driver.manage(issuer,staff.actor,wrongGrant,body(a)),{status:409});
    await assert.rejects(driver.manage(submitter,staff.actor,staff.grant,body(a)),{status:503});
    for(const [p,sql] of [[issuer,'SELECT * FROM dock_driver_credentials'],[submitter,'SELECT * FROM dock_driver_credential_end'],
      [issuer,'SELECT dock_submit_driver_request(NULL)'],[submitter,'SELECT dock_manage_driver_request(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL)']])
      await assert.rejects(p.query(sql),{code:'42501'});
    const {classifyColumn}=require('../security/dataClassification');
    const rows=await q("SELECT table_name,column_name,data_type FROM information_schema.columns WHERE table_name IN ('dock_driver_credentials','dock_driver_credential_end') OR (table_name='dock_gate_grants' AND column_name='can_issue_driver_request')");
    assert.equal(rows.length,20);
    for(const row of rows) assert.equal(classifyColumn('public.'+row.table_name,row.column_name,row.data_type).protection,
      row.column_name==='token_hash'?'hashed':'plaintext-justified',row.column_name);
  });
  await t.test('opaque 256-bit credential hash-only, one-use race and neutral response',async()=>{
    const issued=await manage(a);assert.match(issued.credential,/^[0-9a-f]{64}$/);
    const [stored]=await q('SELECT * FROM dock_driver_credentials WHERE id=$1',[issued.credentialId]);
    assert.equal(stored.token_hash,crypto.createHash('sha256').update(issued.credential).digest('hex'));
    assert.ok(!JSON.stringify(stored).includes(issued.credential));
    assert.equal(stored.actor_id,operator);assert.equal(stored.custody_id,site);assert.equal(stored.warehouse_id,1);
    assert.equal(stored.placement_id,a.eventId);
    assert.equal(Date.parse(stored.expires_at)-Date.parse(stored.issued_at),900000);
    assert.deepEqual(await Promise.all([submit(issued.credential),submit(issued.credential),submit(crypto.randomBytes(32).toString('hex'))]),[generic,generic,generic]);
    assert.equal(await count(),1);
    assert.deepEqual(await driver.submit(submitter,{credential:issued.credential,driver:'private'}),generic);
    await assert.rejects(manage(a),{status:409});
    assert.equal(+(await q('SELECT count(*) AS n FROM dock_arrivals'))[0].n,0);
  });
  await t.test('explicit revoke or reissue invalidates prior credential; expiry rejects',async()=>{
    const original=await manage(b),newer=await manage(b);
    await submit(original.credential);assert.equal(await count(),1);
    await manage(b,'revoke',newer.credentialId);await submit(newer.credential);assert.equal(await count(),1);
    const fresh=await manage(b);await submit(fresh.credential);assert.equal(await count(),2);
    const exp=await manage(c);
    // Synthetic clock fixture: insert a separately generated expired token
    // instead of altering immutable issued evidence.
    const raw=crypto.randomBytes(32).toString('hex');
    await q(`INSERT INTO dock_driver_credentials(token_hash,grant_id,actor_id,appointment_id,placement_id,carrier_id,custody_id,warehouse_id,issued_at,expires_at)
      SELECT $1,grant_id,actor_id,appointment_id,placement_id,carrier_id,custody_id,warehouse_id,clock_timestamp()-interval '16 minutes',clock_timestamp()-interval '2 minutes'
      FROM dock_driver_credentials WHERE id=$2`,[crypto.createHash('sha256').update(raw).digest('hex'),exp.credentialId]);
    await submit(raw);assert.equal(await count(),2);
    await q('UPDATE dock_gate_grants SET can_issue_driver_request=false WHERE grant_id=$1',[staff.grant]);
    await submit(exp.credential);assert.equal(await count(),2);
    await q('UPDATE dock_gate_grants SET can_issue_driver_request=true WHERE grant_id=$1',[staff.grant]);
  });
  await t.test('cancellation and actual staff arrival invalidate credentials without request authorizing anything',async()=>{
    const cancelled=await manage(d);
    await one.run({kind:'cancel',requestId:id(),appointmentId:d.appointmentId,expected:d.eventId});
    await submit(cancelled.credential);assert.equal(await count(),2);
    const final=await manage(e);
    await gate.recordArrival(runtime,staff.actor,staff.grant,{requestId:id(),appointmentId:e.appointmentId,expected:e.eventId});
    await submit(final.credential);assert.equal(await count(),2);
    for(const table of ['dock_yard_events','dock_operational_events','wms_movements','wms_outbox','wms_unbilled','wms_out_orders','business_product_inventory']) {
      assert.equal(+(await q('SELECT count(*) AS n FROM '+table))[0].n,0,table);
    }
    assert.equal(+(await q('SELECT count(*) AS n FROM dock_arrivals'))[0].n,1);
  });
  await t.test('rescheduling invalidates old placement and rollback preserves single-use credential',async()=>{
    const old=await manage(f);
    const slot=(await one.slots(local,'LIGHT',f.appointmentId)).find(row=>row.wall==='22:00'&&row.door==='A');
    assert.ok(slot);
    const moved=await one.run({kind:'reschedule',requestId:id(),appointmentId:f.appointmentId,expected:f.eventId,day:local,
      load:'LIGHT',planId:slot.planId,door:slot.door,start:slot.start});
    await submit(old.credential);assert.equal(await count(),2);
    const fresh=await manage(moved);
    await q(`CREATE FUNCTION dock_driver_stop_test() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'synthetic failure'; END $$;
      CREATE TRIGGER dock_driver_stop AFTER INSERT ON dock_driver_credential_end FOR EACH ROW EXECUTE FUNCTION dock_driver_stop_test()`);
    try{await assert.rejects(submit(fresh.credential),{status:503});assert.equal(await count(),2);}
    finally{await q('DROP TRIGGER dock_driver_stop ON dock_driver_credential_end; DROP FUNCTION dock_driver_stop_test()');}
    await submit(fresh.credential);assert.equal(await count(),3);
    await assert.rejects(q('UPDATE dock_driver_credentials SET expires_at=expires_at WHERE id=$1',[fresh.credentialId]),{code:'55000'});
    await assert.rejects(q('DELETE FROM dock_driver_credential_end WHERE credential_id=$1',[fresh.credentialId]),{code:'55000'});
    const race=await manage(g);
    await Promise.all([submit(race.credential),one.run({kind:'cancel',requestId:id(),appointmentId:g.appointmentId,expected:g.eventId})]);
    const after=await count();assert.ok(after===3||after===4);
    await submit(race.credential);assert.equal(await count(),after);
    assert.deepEqual(await q('SELECT * FROM dock_active WHERE appointment_id=$1',[g.appointmentId]),[]);
  });
  await t.test('privilege drift fails closed',async()=>{
    await q('GRANT EXECUTE ON FUNCTION dock_submit_driver_request(text) TO dock_driver_issuer_test');
    await assert.rejects(manage(c),{status:503});assert.equal(driver.verifiedDriverRequestPools(submitter,issuer),false);
  });
});
