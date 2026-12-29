'use strict';

const {review}=require('./desk');
const {suggest}=require('./availability');
const {openOutbox}=require('./outbox.cjs');

module.exports=function checks({test,assert,id,pool,sql,opened,act,command,reject,observations}) {
  const run=(actor,c)=>review(pool,actor,c);
  const list=actor=>run(actor,{action:'queue'});
  const board=actor=>run(actor,{action:'availability'});
  const draft=f=>({action:'draft',deskId:f.prev,requestId:id(),reason:'missing_proof'});
  const scan=f=>({action:'scan',deskId:f.prev,requestId:id(),parcelId:f.parcelId});
  const parcel=f=>({action:'parcel',deskId:f.prev,requestId:id(),assignedId:f.clerk.dutyId,
    parcelId:f.parcelId,arrivalId:f.arrivalId});
  const support=f=>({action:'support',deskId:f.prev,requestId:id(),assignedId:f.lead.dutyId,
    caseId:String(f.n),orderId:String(f.n)});
  const move=(c,assignedId,deskId=c.deskId)=>({action:'reassign',deskId,requestId:id(),
    assignedId,taskId:c.taskId??c.requestId,previousId:c.requestId});
  async function site(){
    const f=await opened();
    await sql(`UPDATE restaurant_training_completions SET expires_at=now()+interval '1 hour'
      WHERE id BETWEEN $1 AND $2`,[f.n+10,f.n+14]);
    f.parcelId=(await observations(f.prev)).find(o=>o.kind==='parcel').source_id;
    f.arrivalId=id();
    await sql("INSERT INTO logistics_custody_events VALUES($1,$2,$3,'arrived_dest')",
      [f.arrivalId,f.parcelId,f.station]);
    await sql("INSERT INTO restaurant_support_cases VALUES($1,$2,$1,'new',now()+interval '1 hour')",
      [f.n,f.n+1]);
    return f;
  }
  async function feed(f){
    await sql(`INSERT INTO fixture_service_observations
      SELECT $1,$2,service,$3,now()-interval '2 seconds',now()+interval '50 seconds',
        true,false,false,true,true,true,true,'HTG',true
      FROM unnest(ARRAY['food','cash_out','pickup']) service`,[f.link,f.prev,f.clerk.dutyId]);
  }
  const expire=f=>sql("UPDATE restaurant_training_completions SET expires_at=clock_timestamp() WHERE id=$1",[f.n+12]);
  const total=async (table,f)=>Number((await sql('SELECT count(*) FROM staffed_station.'+table+' WHERE link_id=$1',[f.link])).rows[0].count);
  const conflict=async (promises,code)=>{
    const results=await Promise.allSettled(promises);
    assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
    assert.equal(results.find(x=>x.status==='rejected').reason.code,code);
  };
  // Observe an actual PostgreSQL waiter on a different backend before committing.
  async function behindLock(block,start,expected) {
    const writer=await pool.connect();
    try {
      await writer.query('BEGIN');
      await block(writer);
      const result=Promise.allSettled([start()]);
      let waiting=false;
      for (let i=0;i<150 && !waiting;i++) {
        const {rowCount}=await writer.query(`SELECT 1 FROM pg_stat_activity
          WHERE pid<>pg_backend_pid() AND pg_backend_pid()=ANY(pg_blocking_pids(pid))`);
        waiting=rowCount>0;
        if (!waiting) await new Promise(done=>setTimeout(done,5));
      }
      assert.ok(waiting,'expected a blocked independent PostgreSQL connection');
      await writer.query('COMMIT');
      const [attempt]=await result;
      assert.equal(attempt.status,'rejected');
      assert.equal(attempt.reason.code,expected);
    } finally {await writer.query('ROLLBACK');writer.release();}
  }

  test('S02: pause cash-out, full depot and uninterrupted food with a verified pickup alternative',async()=>{
    const f=await site(),g=await site();
    await feed(f);await feed(g);
    await sql(`UPDATE fixture_service_observations SET paused=(service='cash_out'),
      space_confirmed=(service<>'pickup') WHERE link_id=$1`,[f.link]);
    const a=await board(f.lead),b=await board(g.lead);
    assert.deepEqual(a.status,{cash_out:'paused',pickup:'full',food:'candidate'});
    assert.equal(suggest(a,[a,{...b},b],'pickup'),g.station);
    assert.equal(suggest(a,[b],'food'),null);
    assert.equal(suggest(a,[b],'cash_out'),null);
    assert.equal(suggest(a,[{...b}],'pickup'),null);
    assert.equal(suggest(a,[b],'wrong'),null);
    assert.deepEqual(Object.keys(b).sort(),['country','expires','stationId','status']);
    await reject(board(f.clerk));
  });

  test('S02: opening the desk alone proves no service availability',async()=>{
    const f=await site();
    const unknown={food:'unknown',pickup:'unknown',cash_out:'unknown'};
    assert.deepEqual((await board(f.lead)).status,unknown);
    await feed(f);
    await sql(`UPDATE fixture_service_observations SET
      device_ready=CASE WHEN service='food' THEN NULL ELSE true END,
      staffed=service<>'pickup' WHERE link_id=$1`,[f.link]);
    assert.deepEqual((await board(f.lead)).status,unknown);
    await sql('UPDATE fixture_service_observations SET holiday_closed=true WHERE link_id=$1',[f.link]);
    assert.equal((await board(f.lead)).status.food,'closed');
  });

  test('S02: future, expired, overlong and old-shift evidence fail closed',async()=>{
    const f=await site();await feed(f);
    await sql(`UPDATE fixture_service_observations SET
      observed_at=CASE service WHEN 'pickup' THEN now()+interval '5 seconds'
        WHEN 'food' THEN now()-interval '20 minutes' ELSE observed_at END,
      valid_until=CASE service WHEN 'cash_out' THEN now() ELSE valid_until END
      WHERE link_id=$1`,[f.link]);
    const unknown={food:'unknown',pickup:'unknown',cash_out:'unknown'};
    assert.deepEqual((await board(f.lead)).status,unknown);
    await sql('UPDATE fixture_service_observations SET observed_at=now(),valid_until=now()+interval \'45 seconds\' WHERE link_id=$1',[f.link]);
    const offer=command('offer',f.prev,{nextDutyId:f.next.dutyId});
    await act(f.lead,offer);
    await reject(board(f.lead));
    await act(f.next,command('accept',offer.requestId));
    assert.deepEqual((await board(f.next)).status,unknown);
  });

  test('S02: no cash inference from site flags, mismatched currency, missing proof or unqualified staff',async()=>{
    const f=await site();await feed(f);
    const cash=async()=> (await board(f.lead)).status.cash_out;
    assert.equal(await cash(),'unknown');
    await sql('UPDATE credit_stations SET cash_out_available=true WHERE id=$1',[f.station]);
    assert.equal(await cash(),'candidate');
    await sql("UPDATE fixture_service_observations SET currency='USD' WHERE link_id=$1",[f.link]);
    assert.equal(await cash(),'unknown');
    await sql("UPDATE fixture_service_observations SET currency='HTG',cash_confirmed=NULL WHERE link_id=$1",[f.link]);
    assert.equal(await cash(),'unknown');
    await sql('UPDATE fixture_service_observations SET cash_confirmed=true WHERE link_id=$1',[f.link]);
    await expire(f);
    assert.equal(await cash(),'unknown');
  });

  test('S02: foreign duties, inactive sites and revoked devices cannot substantiate service',async()=>{
    const f=await site(),other=await site();await feed(f);
    await sql('UPDATE fixture_service_observations SET duty_id=$2 WHERE link_id=$1',[f.link,other.clerk.dutyId]);
    assert.equal((await board(f.lead)).status.pickup,'unknown');
    await sql("UPDATE credit_stations SET status='suspended' WHERE id=$1",[f.station]);
    await reject(board(f.lead));
    await sql('INSERT INTO staffed_station.revocations(binding_id) VALUES($1)',[other.binding]);
    await reject(board(other.lead));
  });

  test('S04: expiration blocks work and reassignment keeps exact former duty and completion history',async()=>{
    const f=await site(),c=parcel(f);
    await run(f.lead,c);
    assert.equal((await list(f.clerk)).reviews[0].state,'needs_review');
    await expire(f);
    await reject(list(f.clerk));
    await reject(run(f.clerk,draft(f)));
    assert.equal((await list(f.lead)).reviews[0].state,'reassign');
    const change=move(c,f.helper.dutyId);
    await run(f.lead,change);
    assert.equal((await list(f.helper)).reviews[0].revision,change.requestId);
    const trail=await sql(`SELECT r.assigned_id,d.completion_id,r.previous_id FROM staffed_station.routing r
      JOIN staffed_station.duties d ON d.id=r.assigned_id WHERE task_id=$1 ORDER BY seq`,[c.requestId]);
    assert.deepEqual(trail.rows,[
      {assigned_id:f.clerk.dutyId,completion_id:String(f.n+12),previous_id:null},
      {assigned_id:f.helper.dutyId,completion_id:String(f.n+14),previous_id:c.requestId}]);
    await reject(run(f.lead,move(change,f.clerk.dutyId)));
    assert.equal(await total('routing',f),2);
  });

  test('S04: non-expiring, failed, wrong-version and wrong-shift assignments are ineligible',async()=>{
    const f=await site(),other=await site(),c=parcel(f);
    for (const target of [f.next,other.helper,f.kitchen]) await reject(run(f.lead,{...c,assignedId:target.dutyId}));
    for (const patch of ['expires_at=NULL',"expires_at='infinity'",'expires_at=now()+interval \'1 hour\',passed=false','passed=true,module_version=2']) {
      await sql('UPDATE restaurant_training_completions SET '+patch+' WHERE id=$1',[f.n+12]);
      await reject(run(f.lead,c));
    }
    assert.equal(await total('reviews',f),0);
  });

  test('S04: an independent qualification update committed while routing waits wins',async()=>{
    const f=await site();
    await behindLock(db=>db.query('UPDATE restaurant_training_completions SET passed=false WHERE id=$1',[f.n+12]),
      ()=>run(f.lead,parcel(f)),'scope');
    assert.equal(await total('reviews',f),0);
    assert.equal(await total('routing',f),0);
  });

  test('S04: two concurrent supervisor requests can replace one revision only once',async()=>{
    const f=await site(),c=parcel(f);
    await run(f.lead,c);
    await conflict([run(f.lead,move(c,f.helper.dutyId)),run(f.lead,move(c,f.lead.dutyId))],'stale');
    assert.equal(await total('routing',f),2);
    await reject(run(f.clerk,move(c,f.helper.dutyId)));
    await reject(sql('DELETE FROM staffed_station.routing WHERE task_id=$1',[c.requestId]),'P0001');
  });

  test('S04: a new supervisor can take an outstanding task without restoring the old shift',async()=>{
    const f=await site(),c=parcel(f);
    await run(f.lead,c);
    const offer=command('offer',f.prev,{nextDutyId:f.next.dutyId});
    await act(f.lead,offer);
    await reject(list(f.lead));
    const accepted=command('accept',offer.requestId);
    await act(f.next,accepted);
    await reject(list(f.lead));
    await reject(list(f.clerk));
    assert.equal((await list(f.next)).reviews[0].state,'reassign');
    await run(f.next,move(c,f.next.dutyId,accepted.requestId));
    assert.equal((await list(f.next)).reviews[0].state,'needs_review');
  });


  test('S08: two independent source chains, minimal role views and no guessed payment link',async()=>{
    const f=await site(),g=await site();
    const p=parcel(f),s=support(f);
    await run(f.lead,p);await run(f.lead,s);
    const lead=(await list(f.lead)).reviews;
    const a=lead.find(t=>t.kind==='parcel'),b=lead.find(t=>t.kind==='support');
    assert.equal(a.references,null);
    const source=await sql('SELECT parcel_id,arrival_id FROM staffed_station.reviews WHERE link_id=$1 AND task_id=$2',
      [f.link,a.taskId]);
    assert.deepEqual(source.rows,[{parcel_id:f.parcelId,arrival_id:f.arrivalId}]);
    assert.equal(b.references.caseId,String(f.n));
    assert.equal(b.references.orderId,String(f.n));
    assert.ok(b.references.dueAt instanceof Date);
    assert.equal(b.references.status,'new');
    assert.equal('paymentId' in a || 'paymentId' in b.references,false);
    assert.equal(JSON.stringify(lead).includes(f.parcelId),false);
    assert.equal(JSON.stringify(lead).includes(f.arrivalId),false);
    const clerk=(await list(f.clerk)).reviews;
    assert.equal(clerk.length,1);
    assert.equal(clerk[0].references,null);
    assert.equal(clerk[0].next,'refer_to_supervisor');
    assert.deepEqual(await list(f.helper),{reviews:[],submissions:[]});
    assert.deepEqual(await list(g.lead),{reviews:[],submissions:[]});
    await reject(list({...f.lead,businessId:g.n}));
    await reject(run(g.lead,move(p,g.clerk.dutyId,g.prev)),'stale');
  });

  test('S08: case, order, location, parcel, observation and arrival must match exactly',async()=>{
    const f=await site(),other=await site(),p=parcel(f),s=support(f);
    for (const invalid of [
      {...s,caseId:String(other.n)}, {...s,orderId:String(other.n)},
      {...p,parcelId:other.parcelId}, {...p,arrivalId:other.arrivalId},
      {...p,parcelId:other.parcelId,arrivalId:other.arrivalId}
    ]) await reject(run(f.lead,invalid),'source');
    await sql('UPDATE food_orders SET location_id=$2 WHERE id=$1',[f.n,other.location]);
    await reject(run(f.lead,s),'source');
    await sql("UPDATE logistics_custody_events SET event_type='delivered' WHERE id=$1",[f.arrivalId]);
    await reject(run(f.lead,p),'source');
    await sql("UPDATE logistics_custody_events SET event_type='arrived_dest',station_id=$2 WHERE id=$1",[f.arrivalId,other.station]);
    await reject(run(f.lead,p),'source');
    assert.equal(await total('reviews',f),0);
  });

  test('S08: support access must be current for both lead and assigned worker',async()=>{
    const f=await site(),c={...support(f),assignedId:f.clerk.dutyId};
    await reject(run(f.lead,c));
    await sql("INSERT INTO membership_permission_overrides VALUES($1,3,'allow',NULL)",[f.n+12]);
    await run(f.lead,c);
    assert.equal((await list(f.clerk)).reviews[0].references.caseId,String(f.n));
    await sql("UPDATE membership_permission_overrides SET effect='deny' WHERE membership_id=$1",[f.n+12]);
    assert.deepEqual((await list(f.clerk)).reviews,[]);
    assert.equal((await list(f.lead)).reviews[0].state,'reassign');
    await sql("INSERT INTO membership_permission_overrides VALUES($1,4,'deny',NULL)",[f.n+10]);
    assert.equal((await list(f.lead)).reviews[0].next,'refer_to_supervisor');
    await reject(run(f.lead,move(c,f.lead.dutyId)));
    await reject(run(f.lead,c));
    await sql("INSERT INTO membership_permission_overrides VALUES($1,3,'deny',NULL)",[f.n+10]);
    assert.deepEqual((await list(f.lead)).reviews,[]);
  });

  test('S08: source changes or multiple arrival records withhold references without erasing history',async()=>{
    const f=await site(),p=parcel(f),s=support(f);
    await run(f.lead,p);await run(f.lead,s);
    await sql("INSERT INTO logistics_custody_events VALUES($1,$2,$3,'arrived_dest')",[id(),f.parcelId,f.station]);
    await sql("UPDATE restaurant_support_cases SET status='closed' WHERE id=$1",[f.n]);
    const rows=(await list(f.lead)).reviews;
    assert.equal(rows.length,2);
    for (const row of rows) {
      assert.equal(row.references,null);
      assert.equal(row.state,'source_changed');
      assert.equal(row.next,'escalate');
    }
    await reject(run(f.lead,move(p,f.helper.dutyId)),'source');
    await reject(run(f.lead,move(s,f.helper.dutyId)),'source');
    assert.equal(await total('routing',f),2);
  });

  test('S08: duplicate source, retried request and reused ID have separate outcomes',async()=>{
    const f=await site(),p=parcel(f);
    const pair=await Promise.all([run(f.lead,p),run(f.lead,p)]);
    assert.deepEqual(pair.map(x=>x.replay).sort(),[false,true]);
    await reject(run(f.lead,{...p,assignedId:f.helper.dutyId}),'conflict');
    await reject(run(f.lead,parcel(f)),'duplicate');
    await conflict([run(f.lead,support(f)),run(f.lead,support(f))],'duplicate');
    assert.equal(await total('reviews',f),2);
    assert.equal(await total('routing',f),2);
  });

  test('S08: failed routing insert rolls back the review root, retry succeeds once',async()=>{
    const f=await site(),c=parcel(f);
    await sql(`CREATE FUNCTION fail_fixture() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'synthetic routing failure';END $$;
      CREATE TRIGGER fail_route BEFORE INSERT ON staffed_station.routing
      FOR EACH ROW EXECUTE FUNCTION fail_fixture()`);
    try {await reject(run(f.lead,c),'P0001');}
    finally {await sql('DROP TRIGGER fail_route ON staffed_station.routing; DROP FUNCTION fail_fixture()');}
    assert.equal(await total('reviews',f),0);
    assert.equal(await total('routing',f),0);
    assert.deepEqual(await run(f.lead,c),{recorded:c.requestId,replay:false});
  });

  test('S08/S09: no action, note or smuggled field can move money, inventory or goods',async()=>{
    const f=await site(),box=openOutbox(f.clerk);
    const upstream=async()=>Promise.all([
      sql('SELECT * FROM logistics_shipments WHERE dest_station_id=$1 ORDER BY id',[f.station]),
      sql('SELECT * FROM logistics_custody_events WHERE station_id=$1 ORDER BY id',[f.station]),
      sql('SELECT * FROM credit_station_transactions WHERE station_id=$1',[f.station]),
      sql('SELECT * FROM restaurant_support_cases WHERE id=$1',[f.n]),
      sql('SELECT * FROM food_orders WHERE id=$1',[f.n])
    ]).then(results=>results.map(x=>x.rows));
    const before=await upstream();
    try {
      for (const action of ['handoff','charge','cash_out','release','pay','refund','post','note','issue_stock','resolve','__proto__']) {
        const input={...scan(f),action};
        assert.throws(()=>box.enqueue(input),{code:'input'});
        await reject(run(f.lead,input),'input');
      }
      for (const extra of [{note:'release'},{amount:1},{pay:true},{customer:id()},{verified:true},{userId:id()}]) {
        assert.throws(()=>box.enqueue({...draft(f),...extra}),{code:'input'});
        await reject(run(f.lead,{...support(f),...extra}),'input');
        await reject(run(f.lead,{...scan(f),...extra}),'input');
      }
      await run(f.lead,parcel(f));await run(f.lead,support(f));
      box.enqueue(scan(f));
      await box.reconnect(pool,f.clerk);
      assert.deepEqual(await upstream(),before);
    } finally {box.close();}
  });

  test('S09: restart after lost server acknowledgement, reconnect twice, retain one immutable observation',async()=>{
    const f=await site(),c=scan(f),d=draft(f);
    const first=openOutbox(f.clerk);
    try {
      assert.equal(first.enqueue(c),'pending');
      assert.equal(first.enqueue(c),'pending');
      assert.equal(first.enqueue(d),'pending');
      assert.equal(first.statuses().length,2);
      const unavailable={async connect(){throw Object.assign(new Error('disconnected'),{code:'offline'});}};
      await reject(first.reconnect(unavailable,f.clerk),'offline');
      assert.equal(await total('submissions',f),0);
      // The server commits, then this device disappears before persisting an ack.
      assert.equal((await run(f.clerk,c)).replay,false);
    } finally {first.close();}
    const restarted=openOutbox(f.clerk);
    try {
      assert.deepEqual(restarted.statuses().map(x=>x.state),['pending','pending']);
      const synced=await restarted.reconnect(pool,f.clerk);
      assert.deepEqual(synced.map(x=>x.state),['needs_review','needs_review']);
      assert.deepEqual(await restarted.reconnect(pool,f.clerk),synced);
      assert.equal(await total('submissions',f),2);
      assert.equal((await run(f.clerk,c)).replay,true);
      assert.equal((await list(f.lead)).submissions.length,2);
      assert.equal((await list(f.helper)).submissions.length,0);
      await reject(sql('UPDATE staffed_station.submissions SET outcome=outcome WHERE link_id=$1',[f.link]),'P0001');
    } finally {restarted.close();}
  });

  test('S09: invalid persisted outbox state cannot masquerade as payment or custody completion',async()=>{
    const f=await site(),c=draft(f),box=openOutbox(f.clerk);
    const {DatabaseSync}=require('node:sqlite'),{join}=require('node:path');
    const raw=new DatabaseSync(join(process.env.STATION_TEST_SOCKET,'outbox.sqlite'));
    try {
      box.enqueue(c);
      const corrupt=raw.prepare('UPDATE pending SET state=? WHERE request=?');
      assert.throws(()=>corrupt.run('paid',c.requestId),/CHECK constraint failed/);
      // Simulate a damaged or deliberately modified local file, including
      // a legacy table lacking the new CHECK. Runtime validation still wins.
      raw.exec('PRAGMA ignore_check_constraints=ON');
      corrupt.run('released',c.requestId);
      assert.throws(()=>box.statuses(),{code:'outbox_corrupt'});
      assert.throws(()=>box.enqueue(c),{code:'outbox_corrupt'});
      await reject(box.reconnect(pool,f.clerk),'outbox_corrupt');
      assert.equal(await total('submissions',f),0);
      corrupt.run('pending',c.requestId);
      raw.exec('PRAGMA ignore_check_constraints=OFF');
      assert.deepEqual((await box.reconnect(pool,f.clerk)).map(x=>x.state),['needs_review']);
      assert.equal(await total('submissions',f),1);
    } finally {raw.close();box.close();}
  });

  test('S09: same request concurrent retries settle once, changed actor or payload conflicts',async()=>{
    const f=await site(),c=scan(f);
    const pair=await Promise.all([run(f.clerk,c),run(f.clerk,c)]);
    assert.deepEqual(pair.map(x=>x.replay).sort(),[false,true]);
    await reject(run(f.helper,c),'conflict');
    await reject(run(f.clerk,{...c,parcelId:id()}),'conflict');
    await reject(run(f.clerk,{...draft(f),requestId:c.requestId}),'conflict');
    const box=openOutbox(f.clerk);
    try {
      box.enqueue({...c,parcelId:id()});
      assert.throws(()=>box.enqueue(c),{code:'conflict'});
      const rows=await box.reconnect(pool,f.clerk);
      assert.equal(rows[0].state,'conflict');
      assert.equal(await total('submissions',f),1);
    } finally {box.close();}
  });

  test('S09: missing arrival, changed shipment and stale desk remain distinct and visible',async()=>{
    const f=await site(),box=openOutbox(f.clerk);
    try {
      const noArrival=(await observations(f.prev)).find(o=>o.kind==='parcel' && o.source_id!==f.parcelId);
      box.enqueue({...scan(f),parcelId:noArrival.source_id});
      box.enqueue(scan(f));
      await sql("UPDATE logistics_shipments SET status='delivered' WHERE id=$1",[f.parcelId]);
      assert.deepEqual((await box.reconnect(pool,f.clerk)).map(x=>x.state),['missing_evidence','source_changed']);
      box.enqueue(draft(f));
      const start=command('guest_start',f.prev);
      await act(f.clerk,start);
      await reject(box.reconnect(pool,f.clerk));
      await act(f.clerk,command('guest_reset',start.requestId));
      assert.equal((await box.reconnect(pool,f.clerk))[2].state,'stale_desk');
      assert.deepEqual((await list(f.lead)).submissions.map(x=>x.outcome),['missing_evidence','source_changed','stale_desk']);
    } finally {box.close();}
  });

  test('S09: outbox partition, server shift, device and actor checks survive retries',async()=>{
    const f=await site(),other=await site(),box=openOutbox(f.clerk),another=openOutbox(f.helper);
    try {
      const c=scan(f);
      box.enqueue(c);
      assert.deepEqual(another.statuses(),[]);
      await reject(box.reconnect(pool,f.helper));
      await reject(box.reconnect(pool,{...f.clerk,authenticated:false}));
      await reject(run(f.clerk,{...c,deskId:other.prev}));
      await reject(run({...f.clerk,deviceId:other.clerk.deviceId},c));
      await reject(run({...f.clerk,impersonated:true},c));
      await sql('INSERT INTO staffed_station.revocations(binding_id) VALUES($1)',[f.binding]);
      await reject(box.reconnect(pool,f.clerk));
      assert.equal(box.statuses()[0].state,'pending');
      assert.equal(await total('submissions',f),0);
    } finally {box.close();another.close();}
  });

  test('S09: concurrent device revocation blocks even replay of a committed submission',async()=>{
    const f=await site(),c=draft(f);
    await run(f.clerk,c);
    await behindLock(db=>db.query('INSERT INTO staffed_station.revocations(binding_id) VALUES($1)',[f.binding]),
      ()=>run(f.clerk,c),'scope');
    assert.equal(await total('submissions',f),1);
  });

  test('S09: outbox stays pending after handover, incoming supervisor cannot impersonate original duty',async()=>{
    const f=await site(),box=openOutbox(f.clerk);
    try {
      box.enqueue(draft(f));
      const offer=command('offer',f.prev,{nextDutyId:f.next.dutyId});
      await act(f.lead,offer);
      await act(f.next,command('accept',offer.requestId));
      await reject(box.reconnect(pool,f.clerk));
      await reject(box.reconnect(pool,f.next));
      assert.equal(box.statuses()[0].state,'pending');
      assert.equal(await total('submissions',f),0);
    } finally {box.close();}
  });

  test('Continuity: unrelated PostgreSQL role cannot read or change the queue or outbox evidence',async()=>{
    const db=await pool.connect();
    try {
      await db.query('SET ROLE fixture_bystander');
      for (const table of ['reviews','routing','submissions']) {
        await reject(db.query('SELECT * FROM staffed_station.'+table),'42501');
        await reject(db.query('DELETE FROM staffed_station.'+table),'42501');
      }
    } finally {await db.query('RESET ROLE');db.release();}
  });

  test('Continuity: all online operations and device storage stay disabled outside the harness',async()=>{
    const f=await site(),prev=process.env.NODE_ENV;
    process.env.NODE_ENV='development';
    try {
      await reject(review({connect(){throw Error('unexpected database access');}},f.lead,{action:'queue'}));
      assert.throws(()=>openOutbox(f.clerk),/Disposable harness/);
    } finally {process.env.NODE_ENV=prev;}
  });

  test('S02: expiring qualifications withdraw only the affected alternate service',async()=>{
    const f=await site(),g=await site();
    await feed(g);
    await sql(`UPDATE fixture_service_observations SET duty_id=$2
      WHERE link_id=$1 AND service='food'`,[g.link,g.helper.dutyId]);
    await sql("UPDATE restaurant_training_completions SET expires_at=now()+interval '2 seconds' WHERE id=$1",[g.n+12]);
    const origin=await board(f.lead),alternative=await board(g.lead);
    assert.equal(suggest(origin,[alternative],'pickup'),g.station);
    const originalClock=Date.now;
    try {
      const soon=originalClock()+2500;
      Date.now=()=>soon;
      assert.equal(alternative.status.pickup,'unknown');
      assert.equal(alternative.status.food,'candidate');
      assert.equal(suggest(origin,[alternative],'pickup'),null);
      assert.equal(suggest(origin,[alternative],'food'),g.station);
      Date.now=()=>soon+5000;
      assert.equal(suggest(origin,[alternative],'food'),null);
    } finally {Date.now=originalClock;}
  });

  test('S09: new scan ID cannot duplicate an observation or import a foreign parcel',async()=>{
    const f=await site(),other=await site(),box=openOutbox(f.clerk);
    try {
      const original=scan(f);
      box.enqueue(original);
      box.enqueue(scan(f));
      box.enqueue({...scan(f),parcelId:other.parcelId});
      assert.deepEqual((await box.reconnect(pool,f.clerk)).map(x=>x.state),['needs_review','conflict','conflict']);
      const source=await sql('SELECT parcel_id,arrival_id FROM staffed_station.submissions WHERE link_id=$1',[f.link]);
      assert.deepEqual(source.rows,[{parcel_id:f.parcelId,arrival_id:f.arrivalId}]);
    } finally {box.close();}
  });

  test('S08/S09: a fresh post-reset revision still uses this lead’s opening snapshot',async()=>{
    const f=await site();
    const start=command('guest_start',f.prev);
    await act(f.clerk,start);
    const reset=command('guest_reset',start.requestId);
    await act(f.clerk,reset);
    await reject(run(f.lead,parcel(f)),'stale');
    const current={...f,prev:reset.requestId};
    assert.equal((await run(f.clerk,scan(current))).outcome,'needs_review');
    await run(f.lead,parcel(current));
    assert.equal((await list(f.lead)).reviews[0].state,'needs_review');
  });

  test('S02: contradictory pause wins over a candidate for the same alternate',async()=>{
    const f=await site(),g=await site();
    await feed(g);
    const origin=await board(f.lead),initial=await board(g.lead);
    await sql("UPDATE fixture_service_observations SET paused=true WHERE link_id=$1 AND service='pickup'",[g.link]);
    const paused=await board(g.lead);
    assert.equal(suggest(origin,[initial,paused],'pickup'),null);
    assert.equal(suggest(origin,[paused,initial],'pickup'),null);
    assert.equal(suggest(origin,[paused,initial],'food'),g.station);
  });

  test('S02: country boundary excludes an otherwise eligible site',async()=>{
    const f=await site(),g=await site();
    await feed(g);
    await sql("UPDATE le_towns SET country_code='DO' WHERE id=(SELECT town_id FROM le_facilities WHERE id=$1)",[g.facility]);
    await sql("UPDATE users SET country='DO' WHERE id=ANY($1::uuid[])",[[g.lead.userId,g.clerk.userId]]);
    await sql("UPDATE credit_stations SET country_code='DO' WHERE id=$1",[g.station]);
    await sql("UPDATE restaurant_locations SET address_country='DO' WHERE id=$1",[g.location]);
    const alternate=await board(g.lead);
    assert.equal(alternate.status.pickup,'candidate');
    assert.equal(suggest(await board(f.lead),[alternate],'pickup'),null);
  });

  test('S09: a different local cluster identifier cannot be used for online review',async()=>{
    const f=await site(),before=process.env.STATION_TEST_SOCKET;
    try {
      process.env.STATION_TEST_SOCKET='/tmp/oxsteed-staffed.notatest';
      await reject(run(f.lead,draft(f)));
    } finally {process.env.STATION_TEST_SOCKET=before;}
    assert.equal(await total('submissions',f),0);
  });

  test('S08: archived support cases cannot be assigned or reopened via routing',async()=>{
    const f=await site(),c=support(f);
    await run(f.lead,c);
    await sql('UPDATE restaurant_support_cases SET archived_at=now() WHERE id=$1',[f.n]);
    await reject(run(f.lead,support(f)),'source');
    await reject(run(f.lead,move(c,f.helper.dutyId)),'source');
    const [row]=(await list(f.lead)).reviews;
    assert.equal(row.state,'source_changed');
    assert.equal(row.references,null);
    assert.equal(await total('routing',f),1);
  });
};
