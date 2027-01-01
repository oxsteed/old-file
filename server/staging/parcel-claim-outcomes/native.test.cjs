'use strict';
// Real PG16, actual service functions + actual OFF-by-default guard in an
// isolated VM. No production schemas, credentials, provider or payment calls.
const assert=require('node:assert/strict'),{test,before,after}=require('node:test');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),readline=require('node:readline'),vm=require('node:vm');
const base=path.join(__dirname,'../../services'),src=fs.readFileSync(path.join(base,'oxsteedLogisticsService.js'),'utf8');
const actual=require(path.join(base,'parcelClaimOutcomeGuard.js'));assert.equal(actual.enabled(),false);
const guardSource=fs.readFileSync(path.join(base,'parcelClaimOutcomeGuard.js'),'utf8');assert.equal(guardSource.split('const ENABLED = false;').length,2);
const module0={exports:{}};vm.runInNewContext(guardSource.replace('const ENABLED = false;','const ENABLED = true;'),{module:module0,exports:module0.exports});const strict=module0.exports;
const bin=fs.realpathSync(process.env.PARCEL_CLAIM_PG_BIN||'');assert.notEqual(process.getuid(),0);
assert.match(cp.execFileSync(path.join(bin,'postgres'),['--version'],{encoding:'utf8'}),/^postgres \(PostgreSQL\) 16\./);
const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ox-claim-outcomes-'))),data=path.join(root,'db'),socket=path.join(root,'socket'),port=27000+process.pid%11000;
fs.mkdirSync(socket,{mode:0o700});const env={PATH:bin+':/usr/bin:/bin',HOME:root,LC_ALL:'C'};
const run=(n,args,input)=>cp.execFileSync(path.join(bin,n),args,{env,input,encoding:'utf8',stdio:['pipe','pipe','pipe'],timeout:20000});
const common=['-X','-qAt','-v','ON_ERROR_STOP=1','-h',socket,'-p',String(port),'-U','fixture','-d','postgres'];
let started=false,sideEffects=0;const clients=new Set();
const u=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
function bind(q,args=[]){return q.replace(/\$(\d+)/g,(_,i)=>{assert(Number(i)<=args.length);const v=args[Number(i)-1];if(v==null)return 'NULL';if(typeof v==='boolean')return String(v);assert(['string','number'].includes(typeof v));return "'"+String(v).replace(/'/g,"''")+"'";});}
async function connect(){
 const p=cp.spawn(path.join(bin,'psql'),common,{env,stdio:['pipe','pipe','pipe']});clients.add(p);let pending=null,exited=false,serial=0;const lines=readline.createInterface({input:p.stdout});
 lines.on('line',line=>{if(!pending)return;if(line===pending.marker){const c=pending;pending=null;c.resolve(c.lines);}else if(line)pending.lines.push(line);});
 p.stderr.resume();p.on('exit',()=>{exited=true;clients.delete(p);if(pending){pending.reject(Error('fixture SQL unavailable'));pending=null;}});
 return {async query(q,args){assert(!pending&&!exited);const text=bind(q,args).trim().replace(/;\s*$/,'');const rows=/^SELECT\s/i.test(text)&&!text.includes('pg_advisory_xact_lock')||(/^(UPDATE|INSERT|DELETE)\s/i.test(text)&&/\bRETURNING\b/i.test(text));
 const sql=rows?`WITH fixture_rows AS (${text}) SELECT coalesce(json_agg(fixture_rows),'[]'::json) FROM fixture_rows;`:text+';';
 const result=await new Promise((resolve,reject)=>{const marker='OX_END_'+(++serial);pending={marker,resolve,reject,lines:[]};p.stdin.write(sql+'\n\\echo '+marker+'\n');});
 return {rows:rows?JSON.parse(result.join('')):[]};
 },release(){if(!exited&&!p.stdin.writableEnded)p.stdin.end('\\q\n')}};
}
const pool={connect,async query(q,a){const c=await connect();try{return await c.query(q,a)}finally{c.release();}}};
async function withTransaction(_,fn){const c=await connect();try{await c.query('BEGIN');const result=await fn(c);await c.query('COMMIT');return result;}catch(e){try{await c.query('ROLLBACK')}catch{}throw e;}finally{c.release();}}
function part(a,b){const i=src.indexOf(a),j=src.indexOf(b,i);assert(i>=0&&j>i,a);return src.slice(i,j);}
class AppError extends Error{constructor(m,status,code){super(m);this.status=status;this.code=code;}}
const forbidden=()=>{sideEffects++;throw Error('no money or provider available in this fixture');};
function service(claimOutcome){
 return vm.runInNewContext([
 part('function fail(','function isUuid('),
 part('function isUuid(','\n}').concat('\n}'), // exact UUID helper only
 part('async function loadShipment(','function partyRole('),
 part('async function assertNoOpenClaim(','// Recipient consents'),
 part('async function confirmPrepaidFunding(','// Station intake:'),
 part('const CLAIM_STATUSES =','function presentClaim('),
 part('function presentClaim(','// Escrow exit'),
 part('async function resolveEscrow(','async function adminOverview('),
 '\n({assertNoOpenClaim,openClaim,decideClaim,resolveEscrow,restoredEscrowAfterClaim,confirmPrepaidFunding});'
 ].join('\n'),{pool,withTransaction,AppError,claimOutcome,
 TERMINAL:['delivered','returned','cancelled','lost'],LOSS_ATTRIBUTIONS:['driver_custody','station_custody','unattributed','exculpated'],
 getConfig:async()=>({}),presentShipment:s=>({id:s.id,status:s.status,escrow_state:s.escrow_state}),
 move:forbidden,escrowEntry:forbidden,fxRateMicros:forbidden,convertUsdMinor:forbidden,bondCustodyEvidence:forbidden,bondSlashMinor:forbidden,
 premiumRetainedMinor:forbidden,setStatus:forbidden,custody:forbidden});
}
const q=(s,a)=>pool.query(s,a);
const claims=async n=>(await q('SELECT status FROM logistics_parcel_claims WHERE id=$1',[u(n)])).rows[0].status;
const status=async n=>(await q('SELECT status,escrow_state FROM logistics_shipments WHERE id=$1',[u(n)])).rows[0];
const reject=(p,code)=>assert.rejects(p,e=>e.code===code);
const decision=(svc,claim,approve,extra={})=>svc.decideClaim({claimId:u(claim),adminUserId:u(900),approve,...extra});
before(()=>{
 run('initdb',['-D',data,'-U','fixture','-A','trust','--no-locale','-E','UTF8']);
 run('pg_ctl',['-D',data,'-l',path.join(root,'pg.log'),'-o',`-c listen_addresses='' -c unix_socket_directories='${socket}' -c unix_socket_permissions=0700 -p ${port} -c max_connections=12 -c shared_buffers=16MB`,'-w','start']);started=true;
 assert.equal(run('psql',common,"SELECT current_database()||':'||current_setting('listen_addresses')||':'||current_setting('data_directory');").trim(),'postgres::'+data);
 run('psql',common,`CREATE TABLE users(id uuid PRIMARY KEY);
 CREATE TABLE credit_stations(id uuid PRIMARY KEY,owner_user_id uuid,name text);
 CREATE TABLE logistics_shipments(id uuid PRIMARY KEY,status text,escrow_state text,sender_user_id uuid,recipient_user_id uuid,driver_user_id uuid,origin_station_id uuid,dest_station_id uuid,
 currency text,sender_paid_minor bigint,prepaid_funded_minor bigint,total_minor bigint,declared_value_minor bigint,insurance_minor bigint,payment_mode text,recipient_consent_at timestamptz,updated_at timestamptz);
 CREATE TABLE logistics_parcel_claims(id uuid PRIMARY KEY,shipment_id uuid,claimant_user_id uuid,kind text,amount_minor bigint,currency text,status text,decided_by uuid,decision_note text,decided_at timestamptz,loss_attribution text,evidence text,bond_slash_minor bigint DEFAULT 0);
 CREATE TABLE logistics_custody_events(id uuid DEFAULT gen_random_uuid(),shipment_id uuid,event_type text,actor_user_id uuid,actor_role text);
 CREATE TABLE logistics_escrow_entries(shipment_id uuid,kind text,amount_minor bigint);
 INSERT INTO credit_stations VALUES('${u(701)}','${u(805)}','Fixture origin'),('${u(702)}','${u(804)}','Fixture dest');
 ${[1,2,3,4,5,6].map(n=>`INSERT INTO logistics_shipments VALUES('${u(n)}','${n===5?'delivered':n===6?'at_dest_station':'returned'}','${n===2||n===3?'refunded':n===5?'released':'disputed'}','${u(801)}','${u(802)}','${u(803)}','${u(701)}','${u(702)}','EUR',${n===2||n===3?0:50},0,50,100,1,'credit_escrow',NULL,NOW());`).join('\n')}
 ${[1,2,3,4,5,6,7,8].map(n=>`INSERT INTO logistics_parcel_claims(id,shipment_id,claimant_user_id,kind,amount_minor,currency,status) VALUES('${u(100+n)}','${u(n>6?6:n)}','${u(n===7?999:801)}','${n===1||n===5?'loss':'damage'}',1,'${n===8?'USD':'EUR'}','${n===4?'approved':'open'}');`).join('\n')}
 INSERT INTO logistics_custody_events(shipment_id,event_type,actor_user_id,actor_role) VALUES('${u(2)}','escrow_resolved','${u(900)}','admin');
 INSERT INTO logistics_escrow_entries VALUES('${u(4)}','insurance_pool',1);`);
 // loadShipment joins the immutable split even for ordinary unsplit parcels.
 run('psql',common,fs.readFileSync(path.join(__dirname,'../../migrations/20270101113040_mail_delivery_recovery.sql'),'utf8'));
 run('psql',common,`INSERT INTO users(id) VALUES ('${u(806)}');
 UPDATE logistics_shipments SET payment_mode='prepaid_partner',sender_paid_minor=0,prepaid_funded_minor=50 WHERE id='${u(6)}';
 INSERT INTO logistics_mail_driver_splits(shipment_id,linehaul_driver_user_id,linehaul_pay_minor,last_mile_pay_minor)
 VALUES ('${u(6)}','${u(806)}',20,5);`);
 assert.equal(run('psql',common,'SELECT count(*)::int FROM logistics_mail_driver_splits;').trim(),'1');
 assert.equal(run('psql',common,`SELECT count(*)::int FROM logistics_mail_driver_splits WHERE shipment_id <> '${u(6)}';`).trim(),'0');
});
after(()=>{for(const p of clients)if(!p.stdin.writableEnded)p.stdin.end('\\q\n');if(started)run('pg_ctl',['-D',data,'-m','immediate','-w','stop']);fs.rmSync(root,{recursive:true,force:true});});
test('literal OFF unchanged, selected strict rejects stale loss, nonparty/currency/actor and nonboolean before any payout',async()=>{
 const legacy=service(actual),guarded=service(strict);
 assert.equal(await legacy.restoredEscrowAfterClaim(pool,{status:'returned',escrow_state:'refunded'}),'disputed');
 for(const [id,approval,extra,code] of [[101,true,{attribution:'unattributed'},'parcel_claim_outcome_conflict'],[105,true,{attribution:'unattributed'},'parcel_claim_outcome_conflict'],[107,true,{},'parcel_claim_outcome_conflict'],[108,true,{},'parcel_claim_outcome_conflict'],[101,'false',{},'parcel_claim_decision_invalid'],[101,false,{adminUserId:u(801)},'parcel_self_approve_forbidden']]){
  await reject(decision(guarded,id,approval,extra),code);assert.equal(await claims(id),'open');
 }
 assert.equal(sideEffects,0);
});
test('a replaced driver with a share of pay cannot review claims, funding or escrow',async()=>{
 for(const policy of [actual,strict]){
  const svc=service(policy),adminUserId=u(806);
  await reject(decision(svc,106,false,{adminUserId}),'parcel_self_approve_forbidden');
  await reject(svc.confirmPrepaidFunding({shipmentId:u(6),adminUserId}),'parcel_self_approve_forbidden');
  await reject(svc.resolveEscrow({shipmentId:u(6),adminUserId}),'parcel_self_approve_forbidden');
  assert.equal(await claims(106),'open');
 }
 assert.equal(sideEffects,0);
});
test('late damage denial preserves exact already-closed refund; impossible closure rolls back before side effects; replay no money',async()=>{
 const svc=service(strict);
 const a=await decision(svc,102,false);assert.equal(a.claim.status,'denied');assert.deepEqual(await status(2),{status:'returned',escrow_state:'refunded'});
 const replay=await svc.resolveEscrow({shipmentId:u(2),adminUserId:u(900)});assert.equal(replay.replayed,true);
 await reject(decision(svc,103,false),'parcel_claim_outcome_conflict');assert.equal(await claims(103),'open');
 await reject(svc.resolveEscrow({shipmentId:u(3),adminUserId:u(900)}),'parcel_claim_outcome_conflict');
 assert.equal(sideEffects,0);
});
test('historical approved-unpaid keeps exits and duplicate same-kind claims blocked; cannot auto-decide',async()=>{
 const guarded=service(strict),legacy=service(actual);
 await legacy.assertNoOpenClaim(pool,u(4));await reject(guarded.assertNoOpenClaim(pool,u(4)),'parcel_claim_open');
 await reject(guarded.resolveEscrow({shipmentId:u(4),adminUserId:u(900)}),'parcel_claim_open');
 await reject(guarded.openClaim({shipmentId:u(4),userId:u(801),kind:'damage',amountMinor:1,evidence:'fixture'}),'parcel_claim_duplicate');
 await reject(decision(guarded,104,false),'parcel_claim_decided');assert.equal(await claims(104),'approved');assert.equal(sideEffects,0);
});
test('concurrent decision acquires shipment first and cannot apply duplicate; non-terminal damage current binding admissible only as diagnostic',async()=>{
 const svc=service(strict);const results=await Promise.allSettled([decision(svc,101,false),decision(svc,101,false)]);
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
 assert(results.some(x=>x.status==='rejected'&&x.reason.code==='parcel_claim_decided'));assert.equal(await claims(101),'denied');
 assert.equal(sideEffects,0);
 assert.equal(strict.currentPayableClaim({status:'open',shipment_id:u(6),claimant_user_id:u(801),currency:'EUR',kind:'damage',amount_minor:'1'},
 {id:u(6),status:'at_dest_station',sender_user_id:u(801),recipient_user_id:u(802),currency:'EUR'},{damage:['at_dest_station']}),true);
});
test('actual mounted handler source requires explicit strict boolean before service; OFF behavior remains historical',async()=>{
 const routerSource=fs.readFileSync(path.join(__dirname,'../../routes/oxsteedLogistics.js'),'utf8');
 const begin=routerSource.indexOf("router.post('/admin/claims/:id/decide'"),end=routerSource.indexOf('module.exports = router;',begin);
 assert(begin>=0&&end>begin);
 function handler(claimOutcome){
  let h;const calls=[];vm.runInNewContext(routerSource.slice(begin,end),{
   router:{post(_path,...handlers){h=handlers.at(-1);}},admin:[],rejectImpersonated(){},wrap:f=>f,uid:req=>req.user.id,AppError,claimOutcome,
   logistics:{async decideClaim(args){calls.push(args);return {claim:{status:args.approve?'paid':'denied'}};}}
  });return {calls,invoke:async approve=>h({params:{id:u(101)},user:{id:u(900)},body:{approve}},{json:v=>v})};
 }
 const selected=handler(strict);
 for(const x of ['false','true',null,0,1,{},undefined])await reject(selected.invoke(x),'parcel_claim_decision_invalid');
 assert.equal(selected.calls.length,0);
 assert.equal((await selected.invoke(false)).claim.status,'denied');assert.equal(selected.calls[0].approve,false);
 assert.equal((await selected.invoke(true)).claim.status,'paid');assert.equal(selected.calls[1].approve,true);
 const old=handler(actual);assert.equal((await old.invoke('false')).claim.status,'paid');assert.equal(old.calls[0].approve,true);
});
