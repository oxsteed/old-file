'use strict';
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID:id}=require('node:crypto');
const {Pool}=require('pg');
const socket=process.env.DEPOT_TEST_SOCKET;
assert.ok(process.env.NODE_ENV==='test' && /^\/tmp\/oxsteed-depot\.[A-Za-z0-9]{8}$/.test(socket));
const login=user=>new Pool({host:socket,database:'parcel_depot_test',user,port:5432,
  statement_timeout:5000,max:4,connectionTimeoutMillis:5000});
const owner=login('synthetic'),staff=login('fx_origin'),sender=login('fx_sender'),
  recipient=login('fx_recipient'),other=login('fx_foreign');
const sql=(s,args=[])=>owner.query(s,args);
const actors={staff:id(),sender:id(),recipient:id(),other:id()},site=id(),foreignSite=id();
after(async()=>Promise.all([owner,staff,sender,recipient,other].map(p=>p.end())));
before(async()=>{
 for(const [sid,actor] of [[site,actors.staff],[foreignSite,actors.other]])
   await sql("INSERT INTO credit_stations VALUES($1,$2,'HT','active')",[sid,actor]);
 for(const [role,who,sid] of [['fx_origin',actors.staff,site],['fx_sender',actors.sender,null],
     ['fx_recipient',actors.recipient,null],['fx_foreign',actors.other,foreignSite]])
   await sql("INSERT INTO fixture_identity VALUES($1,$2,$3,$4,now()+interval '2 hours')",[role,who,id(),sid]);
});
async function shelf(sid=site,dedicated=true){
 const slot=id();
 await sql("INSERT INTO fixture_positions VALUES($1,$2,'shelf',500,500,500,10000,'ambient',true)",[slot,sid]);
 if(dedicated) await sql('INSERT INTO local_pickup_proof.shelves VALUES($1)',[slot]);
 return slot;
}
async function fixture(slot){
 const ship=id(),piece=id(),anchor=id(); slot=slot??await shelf();
 await sql(`INSERT INTO logistics_shipments(id,origin_station_id,dest_station_id,sender_user_id,recipient_user_id,
 status,total_minor,sender_paid_minor,recipient_fee_minor,escrow_state,actual_weight_grams,prohibited_attested,cold_chain)
 VALUES($1,$2,$2,$3,$4,'dropped_off',0,0,0,'none',1000,true,false)`,[ship,site,actors.sender,actors.recipient]);
 for(const role of ['fx_origin','fx_sender','fx_recipient']) await sql('INSERT INTO fixture_scope VALUES($1,$2)',[role,ship]);
 await sql("INSERT INTO logistics_custody_events VALUES($1,$2,'intake',$3,$4,now())",[anchor,ship,site,actors.staff]);
 await sql("INSERT INTO fixture_manifests VALUES($1,$2,$2,NULL,1,NULL,NULL,now()+interval '2 hours')",[ship,anchor]);
 await sql('INSERT INTO fixture_pieces VALUES($1,$2,$3,$4)',[ship,piece,id(),id()]);
 await sql("INSERT INTO local_pickup_proof.agreements(shipment_id,site,piece,anchor,sender,recipient,sender_consented,recipient_consented,length_mm,width_mm,height_mm,expires_at) VALUES($1,$2,$3,$4,$5,$6,true,true,100,100,100,now()+interval '1 hour')",
 [ship,site,piece,anchor,actors.sender,actors.recipient]);
 return {ship,slot,piece,anchor};
}
const run=async (f,action,prior=null,proof=null,req=id(),role=staff,slot=f.slot)=>{
 const result=await role.query('SELECT local_pickup_proof.review($1,$2,$3,$4,$5,$6) AS request',[f.ship,req,prior,action,slot,proof]);
 return result.rows[0].request;
};
async function att(f,prior,kind='recipient_review',party=actors.recipient){
 const ref=id();
 await sql("INSERT INTO local_pickup_proof.attestations VALUES($1,$2,$3,$4,$5,$6,$7,now()+interval '10 minutes',false)",
 [ref,f.ship,site,f.piece,party,prior,kind]); return ref;
}
async function ready(f){return run(f,'ready',await run(f,'deposit'));}
const denied=(p,code='42501')=>assert.rejects(p,e=>e.code===code);
const events=async f=>(await sql('SELECT * FROM local_pickup_proof.events WHERE shipment_id=$1 ORDER BY created_at',[f.ship])).rows;
test('one-site deposit, ready, exact recipient collection review only; immutable upstream',async()=>{
 const f=await fixture(),pre=(await sql('SELECT * FROM logistics_shipments WHERE id=$1',[f.ship])).rows[0];
 const r=await ready(f),proof=await att(f,r),end=await run(f,'collection_review',r,proof);
 const e=await events(f); assert.deepEqual(e.map(x=>x.kind),['deposit','ready','collection_review']);
 assert.equal(e[2].request_id,end); assert.equal(e[2].actor,actors.staff); assert.equal(e[2].attestation,proof);
 assert.deepEqual((await sql('SELECT * FROM logistics_shipments WHERE id=$1',[f.ship])).rows[0],pre);
 assert.equal((await sql('SELECT count(*)::int AS n FROM logistics_custody_events WHERE shipment_id=$1',[f.ship])).rows[0].n,1);
 const next=await fixture(f.slot); await run(next,'deposit'); // synthetic capacity only
});
test('printed/tracking reference cannot authorize collection; missing proof denied',async()=>{
 const f=await fixture(),r=await ready(f); await denied(run(f,'collection_review',r)); await denied(run(f,'collection_review',r,'OXST000123'),'22P02');
 assert.equal((await events(f)).length,2);
});
test('wrong party, site, package, prior, shipment, revoked or expired attestation denied',async()=>{
 const f=await fixture(),r=await ready(f),g=await fixture(), q=await ready(g);
 for(const proof of [await att(f,r,'recipient_review',actors.sender),await att(g,q),await att(f,id())])
   await denied(run(f,'collection_review',r,proof));
 for(const [column,value] of [['site',foreignSite],['piece',g.piece],['revoked',true],['valid_until',new Date(0)]]){
   const proof=await att(f,r); await sql('UPDATE local_pickup_proof.attestations SET '+column+'=$1 WHERE id=$2',[value,proof]);
   await denied(run(f,'collection_review',r,proof));
 }
 assert.equal((await events(f)).length,2);
});
test('concurrent final shelf slot across two shipments allows exactly one',async()=>{
 const slot=await shelf(),a=await fixture(slot),b=await fixture(slot);
 const out=await Promise.allSettled([run(a,'deposit'),run(b,'deposit')]);
 assert.equal(out.filter(x=>x.status==='fulfilled').length,1);
 assert.equal(out.find(x=>x.status==='rejected').reason.code,'23514');
 assert.equal((await events(a)).length+(await events(b)).length,1);
});
test('expiry retains shelf capacity until exact synthetic sender return review',async()=>{
 const f=await fixture(),r=await ready(f),g=await fixture(f.slot);
 await denied(run(f,'expiry',r),'23514');
 await sql("UPDATE local_pickup_proof.agreements SET expires_at=now()-interval '1 second' WHERE shipment_id=$1",[f.ship]);
 await denied(run(f,'collection_review',r,await att(f,r)),'23514');
 const e=await run(f,'expiry',r); await denied(run(g,'deposit'),'23514');
 await denied(run(f,'return_review',e,await att(f,e,'sender_return_review',actors.recipient)));
 await run(f,'return_review',e,await att(f,e,'sender_return_review',actors.sender));
 await run(g,'deposit');
});
test('idempotent replay, request reuse, stale predecessor and terminal transition',async()=>{
 const f=await fixture(),request=id(),d=await run(f,'deposit',null,null,request);
 assert.equal(await run(f,'deposit',null,null,request),d);
 await denied(run(f,'ready',d,null,request),'23505');
 const r=await run(f,'ready',d); await denied(run(f,'ready',d),'23514');
 const p=await att(f,r),end=await run(f,'collection_review',r,p);
 await denied(run(f,'collection_review',r,p),'23514');
 await denied(run(f,'ready',end),'23514');
 assert.equal((await events(f)).length,3);
});
test('revoked agreement, no consent, hold/refund/claim fail closed even on replay',async()=>{
 for(const [column,value] of [['revoked',true],['sender_consented',false],['recipient_consented',false],['hold',true],['refund',true],['claim',true]]){
   const f=await fixture(),req=id(),d=await run(f,'deposit',null,null,req);
   await sql('UPDATE local_pickup_proof.agreements SET '+column+'=$1 WHERE shipment_id=$2',[value,f.ship]);
   await denied(run(f,'ready',d)); await denied(run(f,'deposit',null,null,req));
   assert.equal((await events(f)).length,1);
 }
});
test('foreign station, non-dedicated shelf and mismatched canonical identity denied',async()=>{
 const f=await fixture(await shelf(foreignSite)); await denied(run(f,'deposit'),'23514');
 const g=await fixture(await shelf(site,false)); await denied(run(g,'deposit'),'23514');
 for(const [column,val] of [['dest_station_id',foreignSite],['sender_user_id',actors.other],['recipient_user_id',actors.other],
  ['driver_user_id',actors.other],['total_minor',1],['sender_paid_minor',1],['recipient_fee_minor',1],
  ['total_minor',null],['escrow_state','held'],['pending_handoff','pickup'],['status','delivered']]){
   const h=await fixture(); await sql('UPDATE logistics_shipments SET '+column+'=$1 WHERE id=$2',[val,h.ship]);
   await denied(run(h,'deposit')); assert.equal((await events(h)).length,0);
 }
});
test('restricted actor cannot append, forge attestations, change source, SET ROLE or call as other party',async()=>{
 const f=await fixture();
 for(const role of [sender,recipient,other]) await denied(run(f,'deposit',null,null,id(),role));
 for(const query of [
  'SELECT * FROM local_pickup_proof.events','INSERT INTO local_pickup_proof.events DEFAULT VALUES',
  'INSERT INTO local_pickup_proof.attestations DEFAULT VALUES','UPDATE local_pickup_proof.agreements SET hold=false',
  'UPDATE logistics_shipments SET total_minor=0','SET ROLE fx_recipient','SET ROLE depot_fixture_owner',
  'SET ROLE fx_depot_runtime']) await denied(staff.query(query));
 await run(f,'deposit'); // allowed only through exact owner-definer function
});
test('missing piece, expired manifest or inactive station fails closed',async()=>{
 const f=await fixture(); await sql("UPDATE fixture_manifests SET valid_until=now()-interval '1 second' WHERE shipment_id=$1",[f.ship]);
 await denied(run(f,'deposit'));
 const g=await fixture(); await sql('UPDATE fixture_manifests SET pieces=2 WHERE shipment_id=$1',[g.ship]);
 await denied(run(g,'deposit'));
 const h=await fixture(); await sql("UPDATE credit_stations SET status='inactive' WHERE id=$1",[site]);
 try{await denied(run(h,'deposit'));}finally{await sql("UPDATE credit_stations SET status='active' WHERE id=$1",[site]);}
});
test('rollback does not reserve slot or produce evidence',async()=>{
 const f=await fixture(),g=await fixture(f.slot),c=await staff.connect();
 try{await c.query('BEGIN'); await c.query('SELECT local_pickup_proof.review($1,$2,NULL,$3,$4,NULL)',[f.ship,id(),'deposit',f.slot]); await c.query('ROLLBACK');}
 finally{c.release();}
 assert.equal((await events(f)).length,0); await run(g,'deposit');
});

test('stale repeatable-read transaction refused; READ COMMITTED lock guarantees visibility',async()=>{
 const f=await fixture(),g=await fixture(f.slot),c=await staff.connect();
 try{
   await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
   await c.query('SELECT 1 FROM public.fixture_identity');
   await run(f,'deposit');
   await denied(c.query('SELECT local_pickup_proof.review($1,$2,NULL,$3,$4,NULL)',[g.ship,id(),'deposit',g.slot]));
 }finally{await c.query('ROLLBACK');c.release();}
 assert.equal((await events(g)).length,0);
});
test('prohibited/cold-chain/oversized/unknown shelf compatibility fails closed',async()=>{
 for(const [col,val] of [['prohibited_attested',false],['cold_chain',true],['actual_weight_grams',10001],['actual_weight_grams',null]]){
  const f=await fixture(); await sql('UPDATE logistics_shipments SET '+col+'=$1 WHERE id=$2',[val,f.ship]);
  await denied(run(f,'deposit'),'23514');
 }
 const f=await fixture(); await sql('UPDATE local_pickup_proof.agreements SET length_mm=501 WHERE shipment_id=$1',[f.ship]);
 await denied(run(f,'deposit'),'23514');
});
test('stale staff identity and changed device cannot replay; missing party/site scope denied',async()=>{
 const f=await fixture(),req=id(),d=await run(f,'deposit',null,null,req);
 const identity=(await sql("SELECT * FROM fixture_identity WHERE principal='fx_origin'")).rows[0];
 try{
   await sql("UPDATE fixture_identity SET until_at=now()-interval '1 second' WHERE principal='fx_origin'");
   await denied(run(f,'ready',d)); await denied(run(f,'deposit',null,null,req));
   await sql("UPDATE fixture_identity SET until_at=$1,device=$2 WHERE principal='fx_origin'",[identity.until_at,id()]);
   await denied(run(f,'deposit',null,null,req),'23505');
   await sql("DELETE FROM fixture_scope WHERE principal='fx_origin' AND shipment_id=$1",[f.ship]);
   await denied(run(f,'ready',d));
 }finally{
   await sql("UPDATE fixture_identity SET until_at=$1,device=$2 WHERE principal='fx_origin'",[identity.until_at,identity.device]);
 }
 assert.equal((await events(f)).length,1);
});
