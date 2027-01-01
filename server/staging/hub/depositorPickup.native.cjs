'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{randomUUID:id}=require('node:crypto'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const {fixture,prepareDock,bookCarrier}=require('./fixture.cjs');
const hub=require('../../services/hubOperationsService'),gate=require('../../services/dockGate');
const {Pool}=require('pg'),express=require('express'),request=require('supertest');
const actor=userId=>({userId,country:'HT'}),iso=t=>new Date(t).toISOString();
test('staged real canonical depositor whole-LPN release, independent restricted actors and mounted route',async t=>{
 assert.equal(process.env.NODE_ENV,'test');assert.equal(process.env.HUB_QUALITY_TEST_NATIVE,'1');assert.equal(process.env.HUB_QUALITY_TEST_PORT,'55497');
 const f=await fixture({operations:true,qualityDisposition:true,nativeQuality:true});
 const {site,pool,owner,operator,buyer,other,pallet,input,bins,query}=f;t.after(()=>pool.end());
 const send=(user,kind,input,requestId=id())=>hub.execute(pool,actor(user),site,{kind,input,requestId});
 const rates=(await hub.workspace(pool,actor(owner),site,'merchant')).rates,n=Date.now()-30000;
 const slot=await send(owner,'rent',{resourceId:pallet,rateDraftId:rates[0].draft_id,units:'1',acceptedMinor:'200',startsAt:iso(n),endsAt:iso(n+3600000)});
 await query("INSERT INTO hub_ops_rental_funding SELECT id,custody_id,actor_id,price_minor,'HTG','paid' FROM wms_capacity_reservations WHERE id=$1",[slot.id]);
 await send(operator,'confirm',{reservationId:slot.id});await send(operator,'occupy',{reservationId:slot.id});
 const {day,start}=await prepareDock(f);
 const asn=await send(operator,'asn',{code:'STORAGE',lines:[{skuId:input,expected:'13',extra:'0',lot:null,expiry:null}]});
 const window=await send(owner,'window',{asnId:asn.id,startsAt:iso(start),endsAt:iso(start+3600000)});
 await send(operator,'invite',{windowId:window.id,grantId:f.carrier});
 const booking=await bookCarrier(f,day,window.id);
 await gate.recordArrival(pool,{...actor(operator),mode:'operator'},f.staff,{requestId:id(),appointmentId:booking.appointmentId,expected:booking.eventId});
 const rec=await send(operator,'receive',{appointmentId:booking.appointmentId,palletId:slot.id,receipt:{lpn:'STORAGE-PAL',reference:'STORAGE-DELIVERY',toBin:bins.IN,policyVersion:'1',lines:[{skuId:input,quantity:'11',uom:'EA',lot:null,serial:null,expiry:null}]}});
 let line=(await hub.workspace(pool,actor(operator),site,'operator')).stock.find(l=>l.lpn_id===rec.id);
 await send(f.qa,'reconcile',{asnId:asn.id,lastReceipt:line.position_event,outcome:'short'});
 await send(operator,'putaway',{lpnId:rec.id,positionEvent:line.position_event,fromBin:bins.IN,toBin:bins.S,reason:'passed'});
 line=(await hub.workspace(pool,actor(operator),site,'operator')).stock.find(l=>l.lpn_id===rec.id);
 await query('ALTER TABLE users ADD COLUMN pseudonymized_at timestamptz,ADD COLUMN deletion_finalized_at timestamptz');
 await query(fs.readFileSync(path.join(__dirname,'depositor-pickup.sql'),'utf8'));
 await query('CREATE ROLE fixture_depositor LOGIN NOSUPERUSER NOINHERIT NOCREATEDB NOCREATEROLE NOBYPASSRLS; CREATE ROLE fixture_pickup_operator LOGIN NOSUPERUSER NOINHERIT NOCREATEDB NOCREATEROLE NOBYPASSRLS; GRANT USAGE ON SCHEMA public TO fixture_depositor,fixture_pickup_operator; GRANT EXECUTE ON FUNCTION hub_depositor_pickup_request(uuid,uuid,uuid,uuid,uuid,uuid,jsonb,boolean),hub_depositor_pickup_cancel(uuid,uuid,uuid) TO fixture_depositor; GRANT EXECUTE ON FUNCTION hub_depositor_pickup_execute(uuid,uuid,uuid,uuid,uuid,jsonb,boolean) TO fixture_pickup_operator');
 const role=user=>new Pool({host:'127.0.0.1',port:55497,user,database:'postgres',max:2}),mp=role('fixture_depositor'),op=role('fixture_pickup_operator');t.after(()=>Promise.all([mp.end(),op.end()]));
 const off=require('./depositorPickup');await assert.rejects(off.execute({connect(){throw Error('must not connect');}},actor(owner),site,'request',{}),{status:503});
 // Exact test-only module source copy in private process; production literal unchanged.
 const filename=require.resolve('./depositorPickup'),copy=new Module(filename,module);copy.filename=filename;copy.paths=module.paths;
 const raw=fs.readFileSync(filename,'utf8');assert.equal(raw.split('const ENABLED=false;').length,2);copy._compile(raw.replace('const ENABLED=false;','const ENABLED=true;'),filename);
 require.cache[filename]=copy;
 let viewer=owner;
 const app=express();app.use(express.json(),require('./depositorPickupRouter')(mp,op,(req,res,next)=>{req.user={id:viewer,country:'HT'};req.isImpersonated=!!req.get('x-imp');next();}));
 const post=(kind,data,custody=site)=>request(app).post('/'+custody+'/'+kind).send(data);
 const manifest=[{lineId:line.line_id,units:'11'}],body={requestId:id(),palletId:slot.id,lpnId:rec.id,positionEvent:line.position_event,manifest,storageOnly:true};
 await post('request',body).set('x-imp','1').expect(403);
 await post('request',{...body,storageOnly:false}).expect(400);
 viewer=buyer;await post('request',body).expect(403);viewer=owner;
 await post('request',body,id()).expect(403);
 await post('request',{...body,manifest:[{lineId:line.line_id,units:'10'}]}).expect(409);
 await post('request',{...body,positionEvent:id()}).expect(409);
 await query('UPDATE users SET deletion_finalized_at=clock_timestamp() WHERE id=$1',[owner]);await post('request',body).expect(403);
 await query('UPDATE users SET deletion_finalized_at=NULL WHERE id=$1',[owner]);
 await post('request',body).expect(201);await post('request',body).expect(200);
 // A genuine canonical partial damage adjustment must invalidate a storage
 // pickup, even when the remaining good quantity is offered. Roll this
 // synthetic branch back to keep the intact positive scenario independent.
 await query('UPDATE wms_assignments SET can_adjust=true WHERE custody_id=$1 AND user_id=$2',[site,operator]);
 await f.scenario(async nested=>{
   await require('../../services/warehouseCustodyService').post(nested,actor(operator),site,{kind:'adjust',requestId:id(),lineId:line.line_id,positionEvent:line.position_event,delta:'-2',reason:'damage'});
   const c=await nested.connect();try{
    const changed=(await c.query('SELECT position_event,on_hand FROM wms_line_balances WHERE line_id=$1',[line.line_id])).rows[0];assert.equal(String(changed.on_hand),'9');
    assert.equal((await c.query('SELECT hub_depositor_pickup_manifest($1,$2,$3,$4,$5) m',[site,owner,slot.id,rec.id,changed.position_event])).rows[0].m,null);
   }finally{c.release();}
 });

 const competitor={...body,requestId:id()};await post('request',competitor).expect(201);
 const cancelled={...body,requestId:id()};await post('request',cancelled).expect(201);await post('cancel',{requestId:cancelled.requestId}).expect(201);
 viewer=operator;
 const exec={requestId:body.requestId,commandId:id(),positionEvent:body.positionEvent,manifest,attested:true};
 await post('execute',exec).expect(403);
 await query('INSERT INTO hub_depositor_pickup_grants VALUES($1,$2,true)',[site,operator]);
 await post('execute',{...exec,requestId:cancelled.requestId}).expect(409);
 await post('execute',{...exec,attested:false}).expect(400);
 await assert.rejects(op.query('INSERT INTO hub_depositor_pickup_executions(request_id) VALUES($1)',[id()]),{code:'42501'});
 // Actual committed readback after deliberately rolled-back restricted transaction.
 const client=await op.connect();try{await client.query('BEGIN');
   await client.query('SELECT hub_depositor_pickup_execute($1,$2,$3,$4,$5,$6::jsonb,true)',[site,operator,body.requestId,exec.commandId,exec.positionEvent,JSON.stringify(manifest)]);
   await client.query('ROLLBACK');
 }finally{client.release();}
 assert.equal(String((await query('SELECT on_hand FROM wms_line_balances WHERE line_id=$1',[line.line_id])).rows[0].on_hand),'11');
 assert.equal(String((await query('SELECT count(*) n FROM hub_depositor_pickup_executions')).rows[0].n),'0');
 await query('UPDATE hub_depositor_pickup_grants SET can_release=false WHERE custody_id=$1 AND user_id=$2',[site,operator]);await post('execute',exec).expect(403);
 await query('UPDATE hub_depositor_pickup_grants SET can_release=true WHERE custody_id=$1 AND user_id=$2',[site,operator]);
 const all=await Promise.all([post('execute',exec),post('execute',exec)]);
 assert.deepEqual(all.map(x=>x.status).sort(),[200,201],JSON.stringify(all.map(x=>x.body)));
 assert.equal(all[0].body.data.operationId,all[1].body.data.operationId);
 await post('execute',{...exec,commandId:id()}).expect(409);
 await post('execute',{...exec,requestId:competitor.requestId,commandId:id()}).expect(409);
 const stock=(await query('SELECT on_hand,available,position_event FROM wms_line_balances WHERE line_id=$1',[line.line_id])).rows[0];
 assert.equal(String(stock.on_hand),'0');assert.equal(String(stock.available),'0');assert.equal(stock.position_event,all[0].body.data.operationId);
 assert.equal(String((await query("SELECT sum(book_delta) AS n FROM wms_inventory_ledger WHERE line_id=$1",[line.line_id])).rows[0].n),'0');
 assert.equal(String((await query("SELECT count(*) AS n FROM wms_out_orders")).rows[0].n),'0');
 assert.equal(String((await query("SELECT count(*) AS n FROM wms_outbox WHERE event_type='wms.inventory.depositor_pickup.v1'")).rows[0].n),'1');
 assert.equal(String((await query('SELECT count(*) n FROM wms_charge_sources WHERE event_id=$1',[stock.position_event])).rows[0].n),'0');
 await assert.rejects(require('../../services/warehouseCustodyService').post(pool,actor(operator),site,{kind:'adjust',requestId:id(),lineId:line.line_id,positionEvent:stock.position_event,delta:'1',reason:'found'}),{code:'wms_combination'});
 await send(operator,'release',{reservationId:slot.id}); // existing lifecycle now observes zero retained goods
});
