'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {readFileSync}=require('node:fs'),path=require('node:path');
const {database,fixture,plan,id,native,inject}=require('./dockSchedulingFixture.cjs');
const {Pool}=require('pg');
const schedule=require('../services/dockScheduling');
assert.equal(native,true);
const dayStep=(day,n)=>new Date(Date.parse(day)+n*86400000).toISOString().slice(0,10);
test('actual Hub operator HTTP: observed arrival, yard parking, dock service, departure, scope and replay',async t=>{
 const port=Number(process.env.HUB_DOCK_TEST_PORT||5432);
 const tcp=process.env.HUB_DOCK_TEST_TCP==='1';
 assert.ok(!tcp||port===55496);
 const pool=tcp?new Pool({host:'127.0.0.1',port,user:'synthetic',database:'postgres',max:4}):await database();t.after(()=>pool.end());
 const {q,site,foreign,operator,staff,one,runtime,operationReadPool,operationWritePool,yardReadPool,yardWritePool}=await fixture(pool);
 t.after(()=>Promise.all([operationReadPool.end(),operationWritePool.end(),yardReadPool.end(),yardWritePool.end()]));
 // Distinct physical custody fixture; no real people, payment or providers.
 await q("UPDATE users SET country='HT'");
 await q("UPDATE warehouses SET country='HT'");
 // Only the independently proven site gate is supplied here; full migration
 // rehearsal covers its real schema elsewhere.
 await q("CREATE TABLE hub_ops_sites(custody_id uuid PRIMARY KEY REFERENCES wms_custodies(id),enabled boolean NOT NULL,approved_at timestamptz)");
 await q("ALTER TABLE users ADD COLUMN is_banned boolean DEFAULT false,ADD COLUMN is_restricted boolean DEFAULT false,ADD COLUMN is_suspended boolean DEFAULT false");
 await q('INSERT INTO hub_ops_sites VALUES($1,true,clock_timestamp()),($2,false,NULL)',[site,foreign]);
 // Use the exact production scope lock, not a mocked authorization result.
 const authority=readFileSync(path.join(__dirname,'../migrations/20261231193017_hub_operations_authority.sql'),'utf8');
 await q(authority.slice(authority.indexOf('CREATE FUNCTION hub_ops_lock_site'),authority.indexOf('CREATE FUNCTION hub_ops_job_assignment')));
 for(const f of ['20261231193019_hub_dock_scope.sql','20261231193041_hub_dock_operator_board.sql','20261231193042_hub_receiving_dock_guard.sql'])
  await q(readFileSync(path.join(__dirname,'../migrations',f),'utf8'));
 await q(readFileSync(path.join(__dirname,'../staging/wms/hub-dock-runtime-roles.sql'),'utf8'));
 await q("CREATE ROLE oxsteed_hub_operator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS");
 await q("GRANT USAGE ON SCHEMA public TO oxsteed_hub_operator; GRANT EXECUTE ON FUNCTION hub_ops_receiving_at_dock(uuid,uuid,uuid) TO oxsteed_hub_operator");
 const roleNames=['oxsteed_hub_dock_schedule','oxsteed_hub_dock_ops_read','oxsteed_hub_dock_ops_write','oxsteed_hub_dock_yard_read','oxsteed_hub_dock_yard_write'];
 for(const role of roleNames)await q('ALTER ROLE '+role+' LOGIN');
 const socket=tcp?'127.0.0.1':process.env.WMS_TEST_SOCKET;
 const restricted=roleNames.map(user=>new Pool({host:socket,port,user,database:'postgres',max:2}));
 t.after(()=>Promise.all(restricted.map(p=>p.end())));
 const [schedulePool,opRead,opWrite,yRead,yWrite]=restricted;
 const receiptRole=new Pool({host:socket,port,user:'oxsteed_hub_operator',database:'postgres',max:1});t.after(()=>receiptRole.end());
 const mayReceive=async(appt,actor=operator,custody=site)=>(await receiptRole.query('SELECT hub_ops_receiving_at_dock($1,$2,$3) AS allowed',[custody,actor,appt])).rows[0].allowed;
 const {scheduleProof}=require('../services/hubDockRuntime');
 const sc=await schedulePool.connect();try{await scheduleProof(sc,{user:roleNames[0],database:'postgres'});}finally{sc.release();}
 const ops=require('../services/dockOperations'),yard=require('../services/dockYard');
 await ops.verifyOperationPools(opRead,opWrite);await yard.verifyYardPools(yRead,yWrite);
 const actor={...staff.actor,country:'HT'},carrier={...one.actor,country:'HT'};
 const now=new Date((await q('SELECT clock_timestamp() AS t'))[0].t),offset=12-now.getUTCHours();
 const zone=offset===0?'UTC':'Etc/GMT'+(offset>0?'-':'+')+Math.abs(offset);
 const local=new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
 await schedule.execute(schedulePool,actor,staff.grant,{...plan(),zone,first:local,until:dayStep(local,2),blackouts:[],hours:[1,2,3,4,5,6,7].map(weekday=>({weekday,opens:0,closes:1440}))});
 await q('INSERT INTO dock_gate_grants(grant_id,active,can_operate,can_stage_yard) VALUES($1,true,true,true)',[staff.grant]);
 await q("INSERT INTO dock_yard_spots(warehouse_id,code,active) VALUES(1,'Y1',true),(1,'BLOCKED',false)");
 const slot=(await schedule.slots(schedulePool,carrier,one.grant,{day:local,load:'LIGHT',appointmentId:null,windowId:null})).slots.find(s=>s.wall==='14:00'&&s.door==='A');
 assert.ok(slot);
 const booking=await schedule.execute(schedulePool,carrier,one.grant,{kind:'book',requestId:id(),day:local,load:'LIGHT',planId:slot.planId,door:slot.door,start:slot.start,windowId:null});
 const express=require('express'),request=require('supertest');inject('../db',pool);
 let viewer={id:operator,role:'employee',logistics_role:'warehouse_operator'};
 inject('../middleware/auth',{requireAuth:(req,res,next)=>{if(!viewer)return res.sendStatus(401);req.user=viewer;req.isImpersonated=!!req.get('x-fixture-impersonated');next();}});
 // Same production router composition and distinct actual role pools;
 // middleware auth injected only to identify synthetic actors.
 delete require.cache[require.resolve('../staging/dock-yard/router')];
 delete require.cache[require.resolve('../middleware/requireLogisticsAccess')];
 const app=express();app.use(express.json());app.use('/api',require('../staging/dock-yard/router')(schedulePool,{includeGate:true,includeOperations:true,includeYard:true,operationReadPool:opRead,operationWritePool:opWrite,yardReadPool:yRead,yardWritePool:yWrite}));
 const url='/api/operator/'+staff.grant,post=(p,b)=>request(app).post(url+p).send(b);
 const read=async(type)=> (await post('/'+type+'-summary',{appointmentId:booking.appointmentId}).expect(200)).body.data;
 const board=async()=> (await post('/board',{day:local}).expect(200)).body.data;
 assert.equal(await mayReceive(booking.appointmentId),false);
 let b=await board();assert.deepEqual(b.operational,{canArrive:true,canOperate:true,canStageYard:true,spots:['Y1'],arrivals:[]});
 const arrivalBody={requestId:id(),appointmentId:booking.appointmentId,expected:booking.eventId};
 const a=(await post('/arrival',arrivalBody).expect(201)).body.data;
 assert.equal((await post('/arrival',arrivalBody).expect(200)).body.data.replay,true);
 assert.equal(await mayReceive(booking.appointmentId),true); // gate-only arrival remains valid
 assert.equal(await mayReceive(booking.appointmentId,id()),false);
 assert.equal(await mayReceive(booking.appointmentId,operator,foreign),false);
 b=await board();assert.equal(b.operational.arrivals[0].arrivalId,a.eventId);
 assert.equal((await read('operation')).state,'arrived');
 assert.equal((await read('yard')).state,'arrived');
 const body=(state,stage,extra)=>({requestId:id(),appointmentId:booking.appointmentId,arrivalId:a.eventId,expected:state.expected,stage,...extra});
 let y=await read('yard');
 const assign=body(y,'spot_assigned',{spot:'Y1'});
 const attempts=await Promise.all([post('/yard-operation',assign),post('/yard-operation',assign)]);
 assert.deepEqual(attempts.map(r=>r.status).sort(),[200,201]);
 await post('/yard-operation',{...assign,requestId:id()}).expect(409);
 assert.equal(await mayReceive(booking.appointmentId),false);
 await post('/yard-operation',assign).expect(200);
 let d=await read('operation');
 await post('/operation',body(d,'door_assigned',{door:'A'})).expect(409);
 for(const stage of ['parked','spot_cleared']){y=await read('yard');await post('/yard-operation',body(y,stage,{spot:'Y1'})).expect(201);assert.equal(await mayReceive(booking.appointmentId),stage==='spot_cleared');}
 for(const stage of ['door_assigned','at_door','in_progress','completed','departed']){d=await read('operation');const cmd=body(d,stage,{door:'A'});await post('/operation',cmd).expect(201);await post('/operation',cmd).expect(200);assert.equal(await mayReceive(booking.appointmentId),stage==='in_progress');}
 assert.equal((await read('operation')).state,'departed');
 assert.equal((await read('yard')).state,'spot_cleared');
 assert.equal((await q('SELECT count(*)::int n FROM dock_door_claims'))[0].n,0);
 assert.equal((await q('SELECT count(*)::int n FROM dock_yard_claims'))[0].n,0);
 // No carrier data projection or operation entry point.
 viewer={id:one.actor.userId,role:'customer',logistics_role:'business_buyer'};
 const cb=await request(app).post('/api/carrier/'+one.grant+'/board').send({day:local}).expect(200);
 assert.equal(cb.body.data.operational,undefined);
 await post('/operation-summary',{appointmentId:booking.appointmentId}).expect(403);
 viewer={id:operator,role:'employee',logistics_role:'warehouse_operator'};
 await q('UPDATE hub_ops_sites SET enabled=false WHERE custody_id=$1',[site]);
 assert.equal(await mayReceive(booking.appointmentId),false);
 await post('/board',{day:local}).expect(404);
 await post('/operation-summary',{appointmentId:booking.appointmentId}).expect(404);
});
