'use strict';
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID:id}=require('node:crypto');
const {Pool}=require('pg');
const {observe}=require('./depot');
const socket=process.env.DEPOT_TEST_SOCKET;
assert.ok(process.env.NODE_ENV==='test' && /^\/tmp\/oxsteed-depot\.[a-zA-Z0-9]{8}$/.test(socket));
const pool=new Pool({host:socket,database:'parcel_depot_test',user:'synthetic',port:5432,
  max:8,statement_timeout:5000,connectionTimeoutMillis:5000});
const login=user=>new Pool({host:socket,database:'parcel_depot_test',user,port:5432,
  max:8,statement_timeout:5000,connectionTimeoutMillis:5000});
const runtime=login('fx_depot_runtime');
const sql=(query,args=[])=>pool.query(query,args);
after(async()=>{await runtime.end();await pool.end();});
// Load actual pure Logistics rules without connecting any shared application dependency.
for(const path of ['../../db','../../utils/transaction','../../middleware/errorHandler',
  '../../services/creditCashbackService','../../utils/currencyPrecision']){
  const filename=require.resolve(path);
  require.cache[filename]={id:filename,filename,loaded:true,exports:{}};
}
const roles=['origin','dest','driver','sender','recipient','disposer','other','foreign'];
const people=Object.fromEntries(roles.map(name=>[name,id()]));
const sites={origin:id(),dest:id(),other:id()};
before(async()=>{
  for(const [name,site] of Object.entries(sites))
    await sql("INSERT INTO credit_stations VALUES($1,$2,'HT','active')",[site,people[name]]);
  for(const name of roles)
    await sql("INSERT INTO fixture_identity VALUES($1,$2,$3,$4,now()+interval '1 hour')",
      ['fx_'+name,people[name],id(),sites[name]??null]);
});
const run=(role,c)=>observe(runtime,'fx_'+role,c);
const reject=(promise,code='scope')=>assert.rejects(promise,e=>e.code===code);
const query=async(f)=> (await sql('SELECT * FROM depot_proof.observations WHERE shipment_id=$1 ORDER BY recorded_at',[f.ship])).rows;
const occupied=async pos=>(await sql('SELECT fixture_occupied($1) AS held',[pos])).rows[0].held;
async function position(site=sites.dest){
  const pos=id();
  await sql("INSERT INTO fixture_positions VALUES($1,$2,'cage',400,400,400,3000,'ambient',true)",[pos,site]);
  return pos;
}
async function setup(mode='inbound'){
  const ship=id(),anchor=id(),dispatch=id(),quote=id(),authorize=id(),reweigh=id();
  const incoming=mode==='transfer',back=mode==='return',inbound=mode==='inbound';
  await sql(`INSERT INTO logistics_shipments VALUES
    ($1,$2,$3,$4,$5,$6,$7,$8,$9,CASE WHEN $10 THEN now() ELSE NULL END,'credit_escrow',
      'HTG',1255,$11,0,$12,'clothing',50000,20,1400,1400,true,false)`,
    [ship,sites.origin,sites.dest,people.sender,people.recipient,inbound?null:people.driver,
      incoming?'in_transit':back?'returned':'dropped_off',incoming?'dest_receipt':null,
      incoming?people.driver:null,incoming,inbound?1000:1255,back?'disputed':'held']);
  for(const role of roles.filter(r=>!['foreign','other'].includes(r) && (back || r!=='disposer') &&
    (!inbound || r!=='driver')))
    await sql('INSERT INTO fixture_scope VALUES($1,$2)',['fx_'+role,ship]);
  async function custody(key,kind,site,actor){
    await sql(`INSERT INTO logistics_custody_events VALUES($1,$2,$3,$4,$5,
      CASE WHEN $3='dispatched' THEN now()-interval '20 seconds' ELSE clock_timestamp() END)`,
      [key,ship,kind,sites[site],people[actor]]);
  }
  const pieces=[];
  if(inbound){
    await custody(anchor,'intake','origin','origin');
    await custody(reweigh,'reweighed','origin','origin');
    await sql(`INSERT INTO fixture_quotes VALUES($1,$2,$3,1000,1255,'HTG',$4,900,1400,
      'clothing',50000,20,$5,$6,350,230,130,ARRAY['forbidden'],now()+interval '15 minutes')`,
      [quote,ship,sites.dest,people.sender,id(),id()]);
  }else{
    await custody(dispatch,back?'arrived_dest':'dispatched',back?'dest':'origin',back?'dest':'origin');
    await custody(anchor,back?'returned':'handoff_pending','dest',back?'dest':'driver');
    await sql(`INSERT INTO fixture_manifests VALUES($1,$2,$3,$4,3,$5,$6,now()+interval '1 hour')`,
      [ship,anchor,dispatch,people.driver,back?authorize:null,back?people.disposer:null]);
    for(let i=0;i<3;i++){
      const p={pieceId:id(),label:id(),seal:id()};
      await sql('INSERT INTO fixture_pieces VALUES($1,$2,$3,$4)',[ship,p.pieceId,p.label,p.seal]);
      pieces.push(p);
    }
  }
  const cmd=(action,prev=null,fields={})=>({action,requestId:id(),previousId:prev?.requestId??null,
    shipmentId:ship,anchorId:anchor,...fields});
  const step=(action,index,prev=null,fields={})=>cmd(action,prev,{...pieces[index],...fields});
  const inspect=cmd('inspect',null,{quoteId:quote,condition:'intact',photoConsent:false});
  const consent=cmd('consent',inspect,{quoteId:quote,currency:'HTG',totalMinor:'1255',deltaMinor:'255'});
  return {ship,anchor,dispatch,quote,authorize,reweigh,cmd,step,pieces,inspect,consent};
}
async function ready(){
  const f=await setup();
  await run('origin',f.inspect);
  await run('sender',f.consent);
  return f;
}
const reserve=(f,positionId)=>f.cmd('reserve',f.consent,{positionId});
async function race(tasks,code){
  const results=await Promise.allSettled(tasks);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(results.find(r=>r.status==='rejected').reason.code,code);
  return results.findIndex(r=>r.status==='fulfilled');
}

test('D03: exact HTG sender consent preserves measurement, quote, device and canonical intake references',async()=>{
  const f=await ready();
  const [inspection,consent]=await query(f);
  assert.equal(inspection.actor_id,people.origin);
  assert.equal(inspection.station_id,sites.origin);
  assert.equal(inspection.anchor_id,f.anchor);
  assert.equal(inspection.evidence.reweighId,f.reweigh);
  assert.equal(inspection.evidence.quote.measured_g,1400);
  assert.equal(inspection.evidence.quote.length_mm,350);
  assert.ok(inspection.evidence.quote.scale_id && inspection.evidence.quote.seal && inspection.device_id);
  assert.equal(inspection.evidence.command.photoConsent,false);
  assert.equal(consent.actor_id,people.sender);
  assert.equal(consent.evidence.command.deltaMinor,'255');
  await run('dest',reserve(f,await position()));
});

test('D05: presenting one piece and recording one arrival leaves the canonical handoff pending',async()=>{
  const f=await setup('transfer');
  const first=f.step('present',0);
  await run('driver',first);
  await run('dest',f.step('scan',0,first));
  assert.equal((await query(f)).length,2);
  assert.equal((await sql('SELECT pending_handoff FROM logistics_shipments WHERE id=$1',[f.ship])).rows[0].pending_handoff,'dest_receipt');
});

test('D03: wrong payer, prepaid partner, altered total, currency and fractional or unsafe inputs fail closed',async()=>{
  const f=await setup();
  await reject(run('recipient',f.inspect));
  await run('origin',f.inspect);
  for(const name of ['recipient','driver','other','origin','dest']) await reject(run(name,f.consent));
  for(const patch of [{totalMinor:'1256'},{currency:'USD'},{deltaMinor:'254'},{quoteId:id()}])
    await reject(run('sender',{...f.consent,...patch}),'amount');
  for(const deltaMinor of [255,'0255','255.0','-1','9007199254740992'])
    await reject(run('sender',{...f.consent,deltaMinor}),'input');
  await sql("UPDATE logistics_shipments SET payment_mode='prepaid_partner' WHERE id=$1",[f.ship]);
  await reject(run('sender',f.consent),'state');
  assert.equal((await query(f)).length,1);
});

test('D03: recipient fees remain separate from the sender adjustment',async()=>{
  const f=await setup();
  await sql("UPDATE logistics_shipments SET payment_mode='recipient_credit',recipient_fee_minor=150,sender_paid_minor=850 WHERE id=$1",[f.ship]);
  await run('origin',f.inspect);
  await reject(run('recipient',f.consent));
  await reject(run('sender',{...f.consent,deltaMinor:'405'}),'amount');
  await run('sender',f.consent);
  assert.equal((await query(f)).length,2);
});

test('D03: seal, assessment and reweigh reference must survive review, no amount-only matching',async()=>{
  const f=await setup(),g=await setup();
  await reject(run('origin',{...f.inspect,quoteId:g.quote}),'quote');
  await reject(run('origin',{...f.inspect,anchorId:g.anchor}),'source');
  await run('origin',f.inspect);
  await sql('UPDATE fixture_quotes SET seal=$1 WHERE id=$2',[id(),f.quote]);
  await reject(run('sender',f.consent),'quote');
  await sql("UPDATE logistics_custody_events SET event_type='created' WHERE id=$1",[g.reweigh]);
  await reject(run('origin',g.inspect),'source');
});

test('D03: stale, incomplete, prohibited and inaccurate measurements cannot advance',async()=>{
  for(const patch of ["expires_at=now()","scale_id=NULL","configured_bans=ARRAY['clothing']",
    'measured_g=1401','width_mm=0','declared_minor=100','insurance_minor=0','before_minor=999']){
    const f=await setup();
    await sql('UPDATE fixture_quotes SET '+patch+' WHERE id=$1',[f.quote]);
    await reject(run('origin',f.inspect),'quote');
  }
  const f=await setup();
  await sql("UPDATE logistics_shipments SET contents_category='weapons' WHERE id=$1",[f.ship]);
  await sql("UPDATE fixture_quotes SET category='weapons' WHERE id=$1",[f.quote]);
  await reject(run('origin',f.inspect),'quote');
});

test('D03: damaged inspection cannot be accepted and refusal cannot reserve a position',async()=>{
  const f=await setup();
  await run('origin',{...f.inspect,condition:'damaged'});
  await reject(run('sender',f.consent),'sequence');
  const refused=f.cmd('refuse',f.inspect,{reason:'damage'});
  await run('origin',refused);
  const pos=await position();
  await reject(run('dest',f.cmd('reserve',refused,{positionId:pos})),'sequence');
  assert.equal(await occupied(pos),false);
});

test('D03/D04: cancellation or refusal retires only the review hold and never posts a refund',async()=>{
  for(const action of ['cancel','refuse']){
    const f=await ready(),pos=await position(),hold=reserve(f,pos);
    await run('dest',hold);
    const c=f.cmd(action,hold,action==='refuse'?{reason:'unsafe'}:{});
    await reject(run('recipient',c));
    const role=action==='cancel'?'sender':'origin';
    await run(role,c);
    assert.deepEqual(await run(role,c),{recorded:c.requestId,replay:true});
    assert.equal(await occupied(pos),false);
    assert.equal((await query(f)).at(-1).evidence.financialReviewRequired,true);
    assert.deepEqual((await sql('SELECT status,escrow_state,sender_paid_minor FROM logistics_shipments WHERE id=$1',[f.ship])).rows,
      [{status:'dropped_off',escrow_state:'held',sender_paid_minor:'1000'}]);
    const g=await ready();
    await run('dest',reserve(g,pos));
    assert.equal(await occupied(pos),true);
  }
});

test('D04: independent backends block on the final position, exactly one reservation wins',async()=>{
  const fixtures=[await ready(),await ready()],slot=await position();
  const commands=fixtures.map(f=>reserve(f,slot));
  const gate=await pool.connect();
  let waiters=0,result;
  try{
    await gate.query('BEGIN');
    await gate.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['station:'+sites.dest]);
    result=race(commands.map(c=>run('dest',c)),'storage');
    for(let i=0;i<150;i++){
      const r=await gate.query(`SELECT count(*)::int AS n FROM pg_locks
        WHERE locktype='advisory' AND NOT granted AND pid<>pg_backend_pid()`);
      waiters=r.rows[0].n;
      if(waiters===2) break;
      await new Promise(done=>setTimeout(done,5));
    }
    await gate.query('COMMIT');
  }finally{await gate.query('ROLLBACK');gate.release();}
  const winner=await result;
  assert.equal(waiters,2);
  assert.equal((await query(fixtures[winner])).length,3);
  assert.equal((await query(fixtures[1-winner])).length,2);
  assert.equal((await run('dest',commands[winner])).replay,true);
  // Capacity must still be unavailable if the holder is invisible to the next reader.
  await sql("DELETE FROM fixture_scope WHERE principal='fx_dest' AND shipment_id=$1",[fixtures[winner].ship]);
  await reject(run('dest',commands[1-winner]),'storage');
});

test('D04: size, load, climate, wrong site, inactive positions and unsupported cold chain are blocked',async()=>{
  const f=await ready();
  await reject(run('dest',reserve(f,await position(sites.other))),'storage');
  for(const patch of ['width_mm=100','max_g=1300',"climate='frozen'",'enabled=false']){
    const pos=await position();
    await sql('UPDATE fixture_positions SET '+patch+' WHERE id=$1',[pos]);
    await reject(run('dest',reserve(f,pos)),'storage');
  }
  await sql('UPDATE logistics_shipments SET cold_chain=true WHERE id=$1',[f.ship]);
  await reject(run('dest',reserve(f,await position())),'storage');
});

async function alternate(f){
  const quoteId=id(),positionId=await position(sites.other);
  await sql(`INSERT INTO fixture_quotes SELECT $1,shipment_id,$2,total_minor,1300,currency,
    sender_id,original_g,measured_g,category,declared_minor,insurance_minor,scale_id,seal,
    length_mm,width_mm,height_mm,configured_bans,expires_at FROM fixture_quotes WHERE id=$3`,
    [quoteId,sites.other,f.quote]);
  const proposal=f.cmd('propose',f.consent,{quoteId,positionId});
  const choice=f.cmd('choose',proposal,{quoteId});
  const payer=f.cmd('reroute_consent',choice,{quoteId,totalMinor:'1300',deltaMinor:'45',currency:'HTG'});
  return {proposal,choice,payer,quoteId,positionId};
}
test('D04: closed depot needs scoped customer choice and exact new payer consent, no redirect',async()=>{
  const f=await ready(),alt=await alternate(f);
  await position();
  await reject(run('origin',alt.proposal),'storage');
  await sql("UPDATE credit_stations SET status='closed' WHERE id=$1",[sites.dest]);
  try{
    await reject(run('dest',reserve(f,await position())),'storage');
    await run('origin',alt.proposal);
    await reject(run('sender',alt.choice));
    await run('recipient',alt.choice);
    await reject(run('recipient',alt.payer));
    await reject(run('sender',{...alt.payer,deltaMinor:'46'}),'amount');
    await run('sender',alt.payer);
    assert.equal(await occupied(alt.positionId),false);
    assert.equal((await sql('SELECT dest_station_id FROM logistics_shipments WHERE id=$1',[f.ship])).rows[0].dest_station_id,sites.dest);
  }finally{await sql("UPDATE credit_stations SET status='active' WHERE id=$1",[sites.dest]);}
});

test('D04: full depot, alternative lost before consent, customer refusal retained',async()=>{
  const f=await ready(),alt=await alternate(f);
  await sql('UPDATE fixture_positions SET enabled=false WHERE station_id=$1',[sites.dest]);
  await run('origin',alt.proposal);
  await sql('UPDATE fixture_positions SET enabled=false WHERE id=$1',[alt.positionId]);
  await reject(run('recipient',alt.choice),'storage');
  const refusal=f.cmd('decline',alt.proposal,{quoteId:alt.quoteId});
  await run('recipient',refusal);
  await reject(run('recipient',alt.choice),'stale');
  assert.equal(await occupied(alt.positionId),false);
});

test('D05: two arrivals, one missing piece stays linked to dispatch and driver until a separate correction',async()=>{
  const f=await setup('transfer');
  const offers=f.pieces.map((p,index)=>f.step('present',index));
  for(const c of offers) await run('driver',c);
  const arrivals=offers.map((c,i)=>f.step(i===2?'missing':'scan',i,c));
  for(const c of arrivals) await run('dest',c);
  const rows=await query(f);
  assert.deepEqual(rows.filter(r=>r.kind==='scan').map(r=>r.piece_id).sort(),
    f.pieces.slice(0,2).map(p=>p.pieceId).sort());
  const missing=rows.find(r=>r.kind==='missing');
  assert.equal(missing.evidence.refs.driver,people.driver);
  assert.equal(missing.evidence.refs.dispatch,f.dispatch);
  assert.equal(missing.piece_id,f.pieces[2].pieceId);
  assert.equal((await run('dest',arrivals[2])).replay,true);
  await reject(run('dest',f.step('scan',2,arrivals[2])),'sequence');
  const corrected=f.step('correct',2,arrivals[2],{reason:'located'});
  await reject(run('driver',corrected));
  await run('dest',corrected);
  const history=(await query(f)).filter(r=>r.piece_id===f.pieces[2].pieceId);
  assert.deepEqual(history.map(r=>r.kind),['present','missing','correct']);
  assert.equal(history[2].previous_id,missing.request_id);
  assert.equal(history[2].evidence.command.reason,'located');
  assert.equal((await sql('SELECT count(*) FROM logistics_custody_events WHERE shipment_id=$1',[f.ship])).rows[0].count,'2');
});

test('D05: wrong party, piece, seal, anchor or parcel is denied before a scan can be linked',async()=>{
  const f=await setup('transfer'),g=await setup('transfer');
  const presented=f.step('present',0);
  await reject(run('dest',presented));
  for(const patch of [{label:f.pieces[1].label},{seal:id()},{anchorId:g.anchor},{shipmentId:g.ship},g.pieces[1]])
    await reject(run('driver',{...presented,...patch}),'source');
  await run('driver',presented);
  const scan=f.step('scan',0,presented);
  await reject(run('driver',scan));
  await reject(run('other',scan));
  await reject(run('dest',f.step('scan',1,presented)),'stale');
  await reject(run('dest',{...scan,actorId:people.dest}),'input');
  await reject(run('dest',{...scan,deviceId:id()}),'input');
  assert.equal((await query(f)).length,1);
  assert.equal((await query(g)).length,0);
});

test('D05: concurrent replay is a historical acknowledgment and competing outcomes cannot fork',async()=>{
  const f=await setup('transfer'),first=f.step('present',1);
  const pair=await Promise.all([run('driver',first),run('driver',first)]);
  assert.deepEqual(pair.map(r=>r.replay).sort(),[false,true]);
  await reject(run('driver',{...first,label:id()}),'conflict');
  await reject(run('dest',first),'conflict');
  const arrived=f.step('scan',1,first),missing=f.step('missing',1,first);
  await race([run('dest',arrived),run('dest',missing)],'stale');
  assert.equal((await query(f)).length,2);
});

test('D05: changed canonical leg and incomplete or substituted manifests block transfer',async()=>{
  const f=await setup('transfer'),c=f.step('present',0);
  await sql('UPDATE fixture_manifests SET pieces=4 WHERE shipment_id=$1',[f.ship]);
  await reject(run('driver',c),'source');
  await sql('UPDATE fixture_manifests SET pieces=3 WHERE shipment_id=$1',[f.ship]);
  await run('driver',c);
  await sql('UPDATE logistics_shipments SET pending_handoff_by=$1 WHERE id=$2',[people.other,f.ship]);
  await reject(run('dest',f.step('scan',0,c)),'state');
  await sql('UPDATE logistics_shipments SET pending_handoff_by=driver_user_id,pending_handoff_at=now() WHERE id=$1',[f.ship]);
  await reject(run('dest',f.step('scan',0,c)),'source');
  assert.equal((await query(f)).length,1);
});

async function journey(f,index=0){
  let prior=null;
  for(const [role,kind,extra] of [
    ['dest','authorize',{authorizationId:f.authorize}],['dest','depart'],
    ['driver','carry'],['origin','receive'],['origin','inspect_return',{condition:'intact'}]
  ]){
    const next=f.step(kind,index,prior,extra);
    await run(role,next);
    prior=next;
  }
  return prior;
}
async function signed(f,inspection,kind='sender_ack',index=0){
  const signatureId=id(),actor=kind==='sender_ack'?people.sender:people.disposer;
  await sql(`INSERT INTO fixture_signatures VALUES($1,$2,$3,$4,$5,$6,$7,$8,now()+interval '5 minutes')`,
    [signatureId,f.ship,f.pieces[index].pieceId,f.authorize,actor,sites.origin,kind,inspection.requestId]);
  return f.step(kind,index,inspection,{signatureId});
}

test('D13: returned plus disputed is insufficient to evidence any physical return leg',async()=>{
  const f=await setup('return');
  for(const kind of ['depart','carry','receive','inspect_return']){
    const who=kind==='depart'?'dest':kind==='carry'?'driver':'origin';
    await reject(run(who,f.step(kind,0,null,kind==='inspect_return'?{condition:'intact'}:{})),'sequence');
  }
  const start=f.step('authorize',0,null,{authorizationId:f.authorize});
  await reject(run('sender',start));
  await reject(run('dest',{...start,authorizationId:id()}),'source');
  await sql('UPDATE logistics_custody_events SET station_id=$1 WHERE id=$2',[sites.origin,f.dispatch]);
  await reject(run('dest',start),'source');
  assert.deepEqual(await query(f),[]);
});

test('D13: distinct return legs, inspection and exact sender acknowledgment preserve disputed escrow',async()=>{
  const f=await setup('return'),inspection=await journey(f);
  const c=await signed(f,inspection);
  await reject(run('origin',c));
  await reject(run('recipient',c));
  await reject(run('sender',{...c,signatureId:id()}),'source');
  assert.equal((await run('sender',c)).replay,false);
  assert.equal((await run('sender',c)).replay,true);
  const rows=await query(f);
  assert.deepEqual(rows.map(r=>r.kind),['authorize','depart','carry','receive','inspect_return','sender_ack']);
  assert.deepEqual(rows.map(r=>r.actor_id),['dest','dest','driver','origin','origin','sender'].map(name=>people[name]));
  assert.deepEqual(rows.map(r=>r.station_id),[sites.dest,sites.dest,sites.dest,sites.origin,sites.origin,sites.origin]);
  assert.ok(rows.every(r=>r.piece_id===f.pieces[0].pieceId));
  assert.equal((await sql('SELECT escrow_state FROM logistics_shipments WHERE id=$1',[f.ship])).rows[0].escrow_state,'disputed');
});

test('D13: cross-parcel, cross-piece, expired and wrong-disposer signatures fail closed',async()=>{
  const f=await setup('return'),other=await setup('return');
  const inspection=await journey(f,1);
  const c=await signed(f,inspection,'disposition_ack',1);
  await reject(run('sender',c));
  await reject(run('driver',c));
  const elsewhere=await signed(other,inspection,'disposition_ack',1);
  const otherPiece=await signed(f,inspection,'disposition_ack',0);
  for(const claim of [elsewhere,otherPiece]) await reject(run('disposer',{...c,signatureId:claim.signatureId}),'source');
  await sql('UPDATE fixture_signatures SET valid_until=now() WHERE id=$1',[c.signatureId]);
  await reject(run('disposer',c),'source');
  const ok=await signed(f,inspection,'disposition_ack',1);
  await run('disposer',ok);
  assert.equal((await query(f)).at(-1).kind,'disposition_ack');
});

test('D13: sender and disposer cannot both acknowledge one inspection',async()=>{
  const f=await setup('return'),inspection=await journey(f);
  const sender=await signed(f,inspection),disposer=await signed(f,inspection,'disposition_ack');
  await race([run('sender',sender),run('disposer',disposer)],'stale');
  assert.equal((await query(f)).length,6);
});

test('D13: authorizing one piece never authorizes its siblings or a different carrier',async()=>{
  const f=await setup('return'),c=f.step('authorize',0,null,{authorizationId:f.authorize});
  await run('dest',c);
  await reject(run('dest',f.step('depart',1,c)),'stale');
  const departure=f.step('depart',0,c);
  await run('dest',departure);
  await reject(run('origin',f.step('receive',0,departure)),'sequence');
  await reject(run('other',f.step('carry',0,departure)));
  await sql('UPDATE fixture_manifests SET driver_id=$1 WHERE shipment_id=$2',[people.other,f.ship]);
  await reject(run('driver',f.step('carry',0,departure)),'source');
});

test('Native roles: hidden shipments, denied writes, no direct evidence rewrite or financial access',async()=>{
  const f=await ready(),db=await pool.connect();
  try{
    await db.query('SET ROLE fx_foreign');
    for(const name of ['logistics_shipments','logistics_custody_events','fixture_quotes','depot_proof.observations'])
      assert.equal((await db.query('SELECT count(*) FROM '+name)).rows[0].count,'0');
    await db.query('RESET ROLE');
    await db.query('SET ROLE fx_origin');
    assert.equal((await db.query('SELECT id FROM logistics_shipments WHERE id=$1',[f.ship])).rowCount,1);
    for(const stmt of [
      "UPDATE logistics_shipments SET status='returned'","DELETE FROM logistics_custody_events",
      'UPDATE fixture_quotes SET total_minor=0','DELETE FROM fixture_scope','DELETE FROM depot_proof.observations',
      'TRUNCATE depot_proof.observations','UPDATE depot_proof.observations SET evidence=NULL'
    ]) await reject(db.query(stmt),'42501');
  }finally{await db.query('RESET ROLE');db.release();}
  await reject(run('foreign',f.inspect));
});

test('Harness: blocked action names, stale devices and disabled execution outside the disposable cluster',async()=>{
  const f=await setup();
  for(const action of ['collect','refund','returnShipment','release','pick_up','charge','dispatch','__proto__'])
    await reject(run('origin',{...f.inspect,action}),'input');
  const previous=process.env.NODE_ENV;
  process.env.NODE_ENV='development';
  try{await reject(observe({connect(){throw Error('unexpected connection');}},'fx_origin',f.inspect));}
  finally{process.env.NODE_ENV=previous;}
  await sql("UPDATE fixture_identity SET until_at=now() WHERE principal='fx_origin'");
  try{await reject(run('origin',f.inspect));}
  finally{await sql("UPDATE fixture_identity SET until_at=now()+interval '1 hour' WHERE principal='fx_origin'");}
  assert.deepEqual(await query(f),[]);
});

test('D03: pre-intake refusal references creation, no shelf, pickup or collection follows',async()=>{
  const f=await setup();
  await sql("UPDATE logistics_shipments SET status='created' WHERE id=$1",[f.ship]);
  await sql("UPDATE logistics_custody_events SET event_type='created',actor_user_id=$1 WHERE id=$2",[people.sender,f.anchor]);
  const refusal=f.cmd('refuse',null,{reason:'prohibited'});
  await reject(run('sender',refusal));
  await run('origin',refusal);
  const [row]=await query(f);
  assert.equal(row.position_id,null);
  assert.equal(row.anchor_id,f.anchor);
  assert.equal(row.evidence.financialReviewRequired,true);
  assert.equal((await sql('SELECT status FROM logistics_shipments WHERE id=$1',[f.ship])).rows[0].status,'created');
});

test('D03: payer access and reweigh proof are checked again on later requests',async()=>{
  const f=await ready();
  await sql('UPDATE logistics_shipments SET sender_user_id=$1 WHERE id=$2',[people.other,f.ship]);
  await reject(run('sender',f.consent));
  await sql('UPDATE logistics_shipments SET sender_user_id=$1 WHERE id=$2',[people.sender,f.ship]);
  await sql("UPDATE logistics_custody_events SET event_type='exception' WHERE id=$1",[f.reweigh]);
  await reject(run('dest',reserve(f,await position())),'source');
  assert.equal((await query(f)).length,2);
});

test('D04: injected reservation failure rolls back evidence, retry succeeds exactly once',async()=>{
  const f=await ready(),slot=await position(),hold=reserve(f,slot);
  await sql(`CREATE FUNCTION fail_hold() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'synthetic failure after append'; END $$;
    CREATE TRIGGER fail_hold AFTER INSERT ON depot_proof.observations
    FOR EACH ROW EXECUTE FUNCTION fail_hold()`);
  try{await reject(run('dest',hold),'P0001');}
  finally{await sql('DROP TRIGGER fail_hold ON depot_proof.observations; DROP FUNCTION fail_hold()');}
  assert.equal(await occupied(slot),false);
  assert.equal((await query(f)).length,2);
  assert.equal((await run('dest',hold)).replay,false);
  assert.equal((await run('dest',hold)).replay,true);
  assert.equal((await query(f)).length,3);
});

test('D04: simultaneous cancellation and reservation cannot both consume a consent',async()=>{
  const f=await ready(),slot=await position(),hold=reserve(f,slot);
  const cancel=f.cmd('cancel',f.consent);
  const winner=await race([run('sender',cancel),run('dest',hold)],'stale');
  assert.equal(await occupied(slot),winner===1);
  assert.equal((await query(f)).length,3);
});

test('D05: a newer arrival contradicts a stale pending handoff even when status is unchanged',async()=>{
  const f=await setup('transfer'),c=f.step('present',0);
  await run('driver',c);
  await sql("INSERT INTO logistics_custody_events VALUES($1,$2,'arrived_dest',$3,$4,now())",
    [id(),f.ship,sites.dest,people.dest]);
  await reject(run('dest',f.step('scan',0,c)),'source');
  assert.equal((await query(f)).length,1);
});

test('D05: disabled receiving station blocks new scan evidence',async()=>{
  const f=await setup('transfer'),c=f.step('present',0);
  await run('driver',c);
  await sql("UPDATE credit_stations SET status='closed' WHERE id=$1",[sites.dest]);
  try{await reject(run('dest',f.step('scan',0,c)),'state');}
  finally{await sql("UPDATE credit_stations SET status='active' WHERE id=$1",[sites.dest]);}
});

test('Native roles: a sender cannot impersonate a station or import another parcel anchor via SQL',async()=>{
  const f=await setup(),g=await setup(),db=await pool.connect();
  try{
    await db.query('SET ROLE fx_sender');
    const insert=(kind,anchor)=>db.query(`INSERT INTO depot_proof.observations
      (shipment_id,request_id,lane,kind,actor_id,device_id,station_id,anchor_id,evidence)
      SELECT $1,$2,'inbound',$3,person,device,$4,$5,'{}' FROM fixture_identity`,
      [f.ship,id(),kind,sites.origin,anchor]);
    await reject(insert('inspect',f.anchor),'42501');
    await reject(insert('consent',g.anchor),'42501');
  }finally{await db.query('RESET ROLE');db.release();}
  assert.deepEqual(await query(f),[]);
});

test('D04: expired review hold releases only prospective capacity, replay does not renew it',async()=>{
  const f=await setup(),slot=await position();
  await sql("UPDATE fixture_quotes SET expires_at=now()+interval '1 second' WHERE id=$1",[f.quote]);
  await run('origin',f.inspect);
  await run('sender',f.consent);
  const hold=reserve(f,slot);
  await run('dest',hold);
  assert.equal(await occupied(slot),true);
  await sql("SELECT pg_sleep_until(expires_at+interval '10 milliseconds') FROM fixture_quotes WHERE id=$1",[f.quote]);
  assert.equal(await occupied(slot),false);
  assert.equal((await run('dest',hold)).replay,true);
  assert.equal(await occupied(slot),false);
  const second=await ready();
  await run('dest',reserve(second,slot));
  assert.equal(await occupied(slot),true);
});

test('D13: missing or changed authorization cannot confer disposition rights',async()=>{
  const f=await setup('return'),inspection=await journey(f);
  const c=await signed(f,inspection,'disposition_ack');
  await sql('UPDATE fixture_manifests SET authorization_id=$1 WHERE shipment_id=$2',[id(),f.ship]);
  await reject(run('disposer',c),'source');
  await sql('UPDATE fixture_manifests SET authorization_id=$1,disposer_id=NULL WHERE shipment_id=$2',[f.authorize,f.ship]);
  await reject(run('disposer',c));
  assert.equal((await query(f)).length,5);
});

test('actual restricted login cannot forge an unconsented capacity hold or assume the synthetic writer',async()=>{
  const f=await setup(),slot=await position(),caller=login('fx_dest');
  try{
    const r=await caller.query("SELECT session_user::text AS session, current_user::text AS current, pg_has_role(current_user,'fx_depot_runtime','MEMBER') AS writer");
    assert.deepEqual(r.rows,[{session:'fx_dest',current:'fx_dest',writer:false}]);
    await reject(caller.query(`INSERT INTO depot_proof.observations
      (shipment_id,request_id,lane,kind,actor_id,device_id,station_id,anchor_id,position_id,expires_at,evidence)
      SELECT $1,$2,'inbound','reserve',person,device,$3,$4,$5,now()+interval '1 hour','{}' FROM fixture_identity`,
      [f.ship,id(),sites.dest,f.anchor,slot]),'42501');
    await reject(caller.query('SET ROLE fx_depot_runtime'),'42501');
    await reject(caller.query('SET ROLE depot_fixture_owner'),'42501');
    await reject(caller.query('SET ROLE fx_origin'),'42501');
    await reject(caller.query('SELECT fixture_lock_sources()'),'42501');
    await reject(caller.query('SELECT fixture_append_observation($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)',
      ['fx_dest',f.ship,id(),null,'inbound',null,'reserve',people.dest,id(),sites.dest,f.anchor,slot,new Date(Date.now()+60000),'{}']),'42501');
    await reject(caller.query('SELECT recipient_phone,pickup_code_hash FROM logistics_shipments'),'42501');
  }finally{await caller.end();}
  const role=await runtime.query(`SELECT session_user::text AS session,current_user::text AS current,rolsuper,rolcreaterole,rolcreatedb,
    rolbypassrls,pg_has_role(current_user,'depot_fixture_owner','MEMBER') AS owner,
    has_schema_privilege(current_user,'public','CREATE') AS ddl FROM pg_roles WHERE rolname=current_user`);
  assert.deepEqual(role.rows,[{session:'fx_depot_runtime',current:'fx_depot_runtime',rolsuper:false,rolcreaterole:false,
    rolcreatedb:false,rolbypassrls:false,owner:false,ddl:false}]);
  await reject(runtime.query('INSERT INTO depot_proof.observations DEFAULT VALUES'),'42501');
  await reject(runtime.query('SELECT recipient_phone,pickup_code_hash FROM logistics_shipments'),'42501');
  const defs=(await sql(`SELECT p.proname,p.prosecdef,p.proconfig,r.rolname,r.rolsuper,r.rolcanlogin,
    EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE') AS public_exec
    FROM pg_proc p JOIN pg_roles r ON r.oid=p.proowner WHERE p.proname IN ('fixture_append_observation','fixture_lock_sources')`)).rows;
  assert.equal(defs.length,2);
  for(const d of defs) {
    assert.equal(d.rolname,'depot_fixture_owner');assert.equal(d.rolsuper,false);assert.equal(d.rolcanlogin,false);
    assert.equal(d.prosecdef,true);assert.equal(d.public_exec,false);assert.deepEqual(d.proconfig,['search_path=pg_catalog, public, pg_temp']);
  }
  assert.equal(await occupied(slot),false);
  assert.deepEqual(await query(f),[]);
  await run('origin',f.inspect);await run('sender',f.consent);await run('dest',reserve(f,slot));
  assert.equal(await occupied(slot),true);
  assert.equal((await query(f)).length,3);
});
