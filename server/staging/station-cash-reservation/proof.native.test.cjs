'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{randomUUID:id}=require('node:crypto'),{execFileSync}=require('node:child_process'),{Client}=require('pg');
test('fixture-only denomination reservation exact concurrency, expiry, unresolved custody and independent no-handoff release',async t=>{
 assert.equal(process.env.NODE_ENV,'test');
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ox-cash-reservation-'))),dir=path.join(root,'data'),bin=process.env.PG16_BIN_DIR;
 assert.ok(path.isAbsolute(bin));fs.chmodSync(root,0o700);
 const run=(f,args)=>execFileSync(path.join(bin,f),args,{stdio:['ignore','pipe','pipe'],timeout:30000,env:{HOME:root,PATH:'/usr/bin:/bin',LC_ALL:'C'}});
 let started=false;const clients=[];
 async function connect(user='synthetic',database='station_cash_reservation_fixture'){const c=new Client({host:root,port:55439,database,user,ssl:false,connectionTimeoutMillis:3000});await c.connect();clients.push(c);return c;}
 try{
  run('initdb',['-D',dir,'-U','synthetic','-A','trust','--no-locale','--encoding=UTF8']);run('pg_ctl',['-D',dir,'-l',path.join(root,'log'),'-o',`-h '' -k ${root} -p 55439 -c shared_buffers=16MB -c jit=off`,'-w','start']);started=true;
  const base=await connect('synthetic','postgres');await base.query('CREATE DATABASE station_cash_reservation_fixture');const db=await connect();
  const {rows:[identity]}=await db.query("SELECT current_setting('server_version_num')::int version,current_setting('data_directory') directory,inet_server_addr() address");
  assert.ok(identity.version>=160000&&identity.version<170000&&fs.realpathSync(identity.directory)===fs.realpathSync(dir)&&identity.address===null);
  for(const f of ['fixture.sql','proof.sql'])await db.query(fs.readFileSync(path.join(__dirname,f),'utf8'));
  const a=await connect('cash_claim_a'),a2=await connect('cash_claim_a'),b=await connect('cash_claim_b'),foreign=await connect('cash_claim_foreign'),expiry=await connect('cash_expiry'),reviewer=await connect('cash_reviewer');
  const [owner,lead,countBy,reviewBy,customerA,customerB,authorizer,station,scope]=Array.from({length:9},id);
  for(const u of [owner,lead,countBy,reviewBy,customerA,customerB,authorizer])await db.query('INSERT INTO users VALUES($1,true,NULL)',[u]);
  await db.query("INSERT INTO credit_stations VALUES($1,$2,'HT','active',true)",[station,owner]);
  await db.query("INSERT INTO cash_reservation_fixture.scope VALUES($1,$2,$3,'HTG',$4,$5,$6,$7,'cash_expiry','cash_reviewer',clock_timestamp()+interval '2 minutes')",[scope,station,id(),id(),countBy,lead,reviewBy]);
  // Arbitrary synthetic denomination policy/count, NOT actual Haitian notes.
  await db.query("INSERT INTO cash_reservation_fixture.notes VALUES($1,700,4),($1,300,1)",[scope]);
  await db.query('INSERT INTO cash_reservation_fixture.count_seal(scope_id) VALUES($1)',[scope]);
  async function claim(customer,login,{cash='1000',gross='1013',currency='HTG',sourceCurrency=currency,sourceStation=station,claimScope=scope,ms=30000}={}){
   const [r,s,c]=[id(),id(),id()],until=new Date(Date.now()+ms).toISOString();
   await db.query("INSERT INTO credit_station_reservations VALUES($1,$2,$3,'cash_out',$4,$5,'active',$6)",[r,sourceStation,customer,gross,sourceCurrency,until]);
   await db.query("INSERT INTO credit_station_sessions VALUES($1,$2,'cash_out',$3,$4,'open',$5,NULL,$6)",[s,sourceStation,gross,sourceCurrency,customer,until]);
   await db.query('INSERT INTO cash_reservation_fixture.claim VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',[c,claimScope,r,s,customer,login,gross,cash,currency,id(),authorizer,until]);
   return {id:c,request:id(),r,s};
  }
  const station2=id(),scope2=id();
  await db.query("INSERT INTO credit_stations VALUES($1,$2,'HT','active',true)",[station2,owner]);
  await db.query("INSERT INTO cash_reservation_fixture.scope VALUES($1,$2,$3,'HTG',$4,$5,$6,$7,'cash_expiry','cash_reviewer',clock_timestamp()+interval '2 minutes')",[scope2,station2,id(),id(),countBy,lead,reviewBy]);
  await db.query('INSERT INTO cash_reservation_fixture.notes VALUES($1,900,1)',[scope2]);await db.query('INSERT INTO cash_reservation_fixture.count_seal(scope_id) VALUES($1)',[scope2]);
  const notes=[{denominationMinor:'700',noteCount:'1'},{denominationMinor:'300',noteCount:'1'}],one=[{denominationMinor:'700',noteCount:'1'}];
  const reserve=async(client,c,manifest=notes,req=c.request)=>(await client.query('SELECT cash_reservation_fixture.reserve($1,$2,$3::jsonb) result',[c.id,req,JSON.stringify(manifest)])).rows[0].result;
  const release=async(client,c,kind,req=id())=>(await client.query('SELECT cash_reservation_fixture.release_hold($1,$2,$3) result',[c.id,req,kind])).rows[0].result;
  const denied=(p,code='23514')=>assert.rejects(p,{code});
  const holdCount=async()=>(await db.query('SELECT count(*)::int n FROM cash_reservation_fixture.hold')).rows[0].n;
  const x=await claim(customerA,'cash_claim_a'),y=await claim(customerB,'cash_claim_b');
  await denied(reserve(foreign,x),'42501');await denied(reserve(a,y),'42501');await denied(reserve(a,x,one));
  await denied(reserve(a,x,[{denominationMinor:'1000',noteCount:'1'}]));
  await denied(reserve(a,x,[{denominationMinor:'700',noteCount:'01'},{denominationMinor:'300',noteCount:'1'}]));
  const wrongStation=await claim(customerA,'cash_claim_a',{sourceStation:station2});await denied(reserve(a,wrongStation));
  const ownForeign=await claim(customerB,'cash_claim_foreign',{sourceStation:station2,claimScope:scope2,cash:'900',gross:'910'});
  await denied(reserve(a,ownForeign,[{denominationMinor:'900',noteCount:'1'}]),'42501');
  assert.equal((await reserve(foreign,ownForeign,[{denominationMinor:'900',noteCount:'1'}])).state,'held');await release(foreign,ownForeign,'cancel');
  const wrongCurrency=await claim(customerA,'cash_claim_a',{currency:'HTG',sourceCurrency:'USD'});await denied(reserve(a,wrongCurrency));
  await denied(a.query('SELECT * FROM cash_reservation_fixture.notes'),'42501');
  await denied(a.query('INSERT INTO cash_reservation_fixture.hold_notes(hold_id) VALUES(gen_random_uuid())'),'42501');
  await denied(a.query("UPDATE public.credit_station_reservations SET status='fulfilled'"),'42501');
  await a.query('BEGIN ISOLATION LEVEL REPEATABLE READ');await denied(reserve(a,x),'42501');await a.query('ROLLBACK');
  // No late count additions or altered physical counts can increase capacity.
  await denied(db.query('INSERT INTO cash_reservation_fixture.notes VALUES($1,900,3)',[scope]));
  await denied(db.query('UPDATE cash_reservation_fixture.notes SET note_count=100 WHERE scope_id=$1',[scope]));
  // Actual rollback leaves no claim, notes or consumed capacity.
  await a.query('BEGIN');assert.equal((await reserve(a,x)).state,'held');await a.query('ROLLBACK');assert.equal(await holdCount(),1);
  // Both fit aggregate physical value, but just one 300-denomination note.
  const result=await Promise.allSettled([reserve(a,x),reserve(b,y)]);
  assert.equal(result.filter(v=>v.status==='fulfilled').length,1);assert.equal(result.find(v=>v.status==='rejected').reason.code,'23514');
  const winner=result[0].status==='fulfilled'?x:y,loser=winner===x?y:x,wclient=winner===x?a:b,lclient=winner===x?b:a;
  assert.equal(await holdCount(),2);assert.equal((await reserve(wclient,winner,[...notes].reverse())).replayed,true);
  await denied(reserve(wclient,winner,notes,id()));
  const cancelId=id();assert.equal((await release(wclient,winner,'cancel',cancelId)).state,'cancelled_unstarted');assert.equal((await release(wclient,winner,'cancel',cancelId)).replayed,true);
  assert.equal((await reserve(wclient,winner)).state,'cancelled_unstarted');assert.equal((await reserve(lclient,loser)).state,'held');
  await release(lclient,loser,'cancel');
  const exact=await claim(customerA,'cash_claim_a');
  const replays=await Promise.all([reserve(a,exact),reserve(a2,exact)]);assert.equal(replays.filter(x=>!x.replayed).length,1);await release(a,exact,'cancel');
  const revoked=await claim(customerA,'cash_claim_a');await db.query('BEGIN');await db.query('INSERT INTO cash_reservation_fixture.revoked(claim_id) VALUES($1)',[revoked.id]);
  const pending=denied(reserve(a,revoked));await new Promise(resolve=>setTimeout(resolve,30));await db.query('COMMIT');await pending;
  // DB clock expiry: two independently authorized 700-unit claims consume
  // two distinct notes. One never started, the other has possible handoff.
  const e=await claim(customerA,'cash_claim_a',{cash:'700',gross:'711',ms:1000});
  const u=await claim(customerB,'cash_claim_b',{cash:'700',gross:'711',ms:1000});
  assert.equal((await reserve(a,e,one)).state,'held');assert.equal((await reserve(b,u,one)).state,'held');
  const {rows:[uh]}=await db.query('SELECT id,manifest FROM cash_reservation_fixture.hold WHERE claim_id=$1',[u.id]);
  await denied(b.query('INSERT INTO cash_reservation_fixture.uncertain VALUES($1,$2,NOW())',[uh.id,id()]),'42501');
  await db.query('INSERT INTO cash_reservation_fixture.uncertain(hold_id,evidence_id) VALUES($1,$2)',[uh.id,id()]);
  await denied(release(expiry,e,'expire'));await denied(release(b,u,'cancel'));
  await db.query('SELECT pg_sleep(1.1)');
  const expireId=id();assert.equal((await release(expiry,e,'expire',expireId)).state,'expired_unstarted');assert.equal((await release(expiry,e,'expire',expireId)).replayed,true);
  await denied(release(expiry,u,'expire'));await denied(release(reviewer,u,'recover'));await denied(release(expiry,u,'recover'),'42501');
  // Expiry did not release uncertain physical notes; exact availability
  // remains 3 of 4 700-notes; competing 4-note authorization is refused.
  const all=await claim(customerA,'cash_claim_a',{cash:'2800',gross:'2820'}),four=[{denominationMinor:'700',noteCount:'4'}];
  await denied(reserve(a,all,four));
  await db.query('INSERT INTO cash_reservation_fixture.no_handoff(hold_id,evidence_id,verified_by,manifest) VALUES($1,$2,$3,$4::jsonb)',[uh.id,id(),reviewBy,JSON.stringify(uh.manifest)]);
  const recoverId=id();assert.equal((await release(reviewer,u,'recover',recoverId)).state,'recovered_no_handoff');assert.equal((await release(reviewer,u,'recover',recoverId)).replayed,true);
  await denied(db.query('INSERT INTO cash_reservation_fixture.uncertain(hold_id,evidence_id) VALUES($1,$2)',[uh.id,id()]));
  assert.equal((await reserve(a,all,four)).state,'held');
  const check=(await db.query("SELECT sum(n.note_count) AS n FROM cash_reservation_fixture.hold_notes n WHERE NOT EXISTS(SELECT 1 FROM cash_reservation_fixture.released r WHERE r.hold_id=n.hold_id)")).rows[0];assert.equal(String(check.n),'4');
  await release(a,all,'cancel');
  // An independently attributed but wrong denomination recovery proof cannot
  // release uncertain notes. It remains unresolved in the fixture.
  const bad=await claim(customerA,'cash_claim_a',{cash:'700',gross:'711',ms:800});await reserve(a,bad,one);
  const {rows:[badHold]}=await db.query('SELECT id FROM cash_reservation_fixture.hold WHERE claim_id=$1',[bad.id]);
  await db.query('INSERT INTO cash_reservation_fixture.uncertain(hold_id,evidence_id) VALUES($1,$2)',[badHold.id,id()]);
  await db.query('INSERT INTO cash_reservation_fixture.no_handoff(hold_id,evidence_id,verified_by,manifest) VALUES($1,$2,$3,$4::jsonb)',[badHold.id,id(),reviewBy,JSON.stringify(notes)]);
  await db.query('SELECT pg_sleep(0.9)');await denied(release(reviewer,bad,'recover'));
  assert.equal((await reserve(a,bad,one)).state,'held_uncertain');
  // Every digital/upstream booking remains active and no session transaction
  // is recorded, despite all synthetic physical allocations/releases.
  const {rows:[unchanged]}=await db.query("SELECT (SELECT count(*) FROM credit_station_reservations WHERE status<>'active') AS changed_bookings,(SELECT count(*) FROM credit_station_sessions WHERE status<>'open' OR transaction_id IS NOT NULL) AS changed_sessions");
  assert.deepEqual(unchanged,{changed_bookings:'0',changed_sessions:'0'});
 }finally{for(const c of clients.reverse())await c.end().catch(()=>{});if(started)run('pg_ctl',['-D',dir,'-m','fast','-w','stop']);fs.rmSync(root,{recursive:true,force:true});}
});
