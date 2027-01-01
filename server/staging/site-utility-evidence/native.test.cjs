'use strict';
const {test,before,after}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process');
const bin=fs.realpathSync(process.env.SITE_UTILITY_PG_BIN||'');assert.notEqual(process.getuid(),0);
assert.match(cp.execFileSync(path.join(bin,'postgres'),['--version'],{encoding:'utf8'}),/^postgres \(PostgreSQL\) 16\./);
const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ox-site-utility-'))),data=path.join(root,'db'),socket=path.join(root,'socket'),port=24000+process.pid%12000;
fs.mkdirSync(socket,{mode:0o700});const env={PATH:bin+':/usr/bin:/bin',HOME:root,LC_ALL:'C'};let started=false;
const run=(n,args,input)=>cp.execFileSync(path.join(bin,n),args,{env,input,encoding:'utf8',stdio:['pipe','pipe','pipe'],timeout:20000});
const args=role=>['-X','-qAt','-v','ON_ERROR_STOP=1','-h',socket,'-p',String(port),'-U',role,'-d','postgres'];
const sql=(s,role='fixture')=>run('psql',args(role),s).trim();
const u=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),q=s=>"'"+String(s).replace(/'/g,"''")+"'";
const deny=(s,role)=>assert.throws(()=>sql(s,role));
const status=(n=1,role='operator_actor')=>JSON.parse(sql(`SELECT utility_evidence.service_status('${u(n)}');`,role));
const issue=(s,n)=>`SELECT utility_evidence.record_repair_review('${u(s)}','${u(n)}');`;
const review=(s,n,i)=>`SELECT utility_evidence.record_qualified_review('${u(s)}','${u(n)}','${u(i)}');`;
const held=()=>sql("SELECT encode(sha256(convert_to(jsonb_agg(jsonb_build_array(scope_id,id,kind,units) ORDER BY scope_id,id)::text,'UTF8')),'hex') FROM utility_evidence.held_sources;");
const water=(d,from,to,scope=1,role='meter_actor')=>JSON.parse(sql(`SELECT utility_evidence.water_interval('${u(scope)}','${u(d)}',${q(from)}::timestamptz,${q(to)}::timestamptz);`,role));
let timeBase,unchanged;
const ts=(seconds)=>new Date(timeBase+seconds*1000).toISOString();
function record({id,dev=11,scope=1,site=101,binding=1,epoch=201,seq,at,received=at,quality='verified',state='normal',ticks=null}){
 sql(`INSERT INTO utility_evidence.observations VALUES('${u(id)}','${u(dev)}','${u(site)}','${u(scope)}',${binding},'${u(epoch)}',${seq},${q(ts(at))},${q(ts(received))},'${quality}','${state}',repeat('a',64),${ticks===null?'NULL':ticks});`);
}
function inspect({id,scope=1,repair=null,reviewer='qualified_actor',binding=1,complete=true,observed='clock_timestamp()',expires="clock_timestamp()+interval '2 minutes'"}){
 sql(`INSERT INTO utility_evidence.inspections VALUES('${u(id)}','${u(scope)}',${repair===null?'NULL':q(u(repair))},${binding},'${reviewer}',utility_evidence.evaluate('${u(scope)}')->>'digest',${observed},${expires},repeat('b',64),${complete});`);
}
before(()=>{
 run('initdb',['-D',data,'-U','fixture','-A','trust','--no-locale','-E','UTF8']);
 run('pg_ctl',['-D',data,'-l',path.join(root,'postgres.log'),'-o',`-c listen_addresses='' -c unix_socket_directories='${socket}' -c unix_socket_permissions=0700 -p ${port} -c max_connections=12 -c shared_buffers=16MB`,'-w','start']);started=true;
 assert.equal(sql("SELECT current_database()||':'||current_setting('listen_addresses')||':'||current_setting('data_directory');"),'postgres::'+data);
 sql(fs.readFileSync(path.join(__dirname,'proof.sql'),'utf8'));timeBase=Date.now()-60000;
 const roles=['operator_actor','qualified_actor','meter_actor','foreign_actor','unassigned_actor'];
 sql(`INSERT INTO utility_evidence.scopes VALUES
 ('${u(1)}','${u(101)}','cold-chain-and-water',1,true,true),
 ('${u(2)}','${u(102)}','foreign-site',1,true,false);
 INSERT INTO utility_evidence.devices VALUES
 ${[[11,1,101,'critical_power',201],[12,1,101,'backup_alarm',202],[13,1,101,'water_status',203],[14,1,101,'water_counter',204],[15,1,101,'water_counter',205],[16,1,101,'water_counter',206],[17,1,101,'water_counter',207],[18,1,101,'water_counter',208],[19,1,101,'water_counter',209],[20,1,101,'water_counter',210],[21,2,102,'critical_power',211],[22,2,102,'backup_alarm',212],[23,2,102,'water_counter',213]].map(([id,sc,site,m,e])=>`('${u(id)}','${u(site)}','${u(sc)}','${m}',1,'${u(e)}',true,NOW()-interval '1 day',NOW()+interval '1 hour',300,120)`).join(',')};
 INSERT INTO utility_evidence.required_signals VALUES ('${u(1)}','critical_power','${u(11)}'),('${u(1)}','backup_alarm','${u(12)}'),('${u(1)}','water_status','${u(13)}'),('${u(2)}','critical_power','${u(21)}'),('${u(2)}','backup_alarm','${u(22)}');
 ${roles.map(r=>`CREATE ROLE ${r} LOGIN; GRANT USAGE ON SCHEMA utility_evidence TO ${r};
 GRANT EXECUTE ON FUNCTION utility_evidence.service_status(uuid),utility_evidence.record_repair_review(uuid,uuid),utility_evidence.record_qualified_review(uuid,uuid,uuid),utility_evidence.water_interval(uuid,uuid,timestamptz,timestamptz) TO ${r};`).join('\n')}
 INSERT INTO utility_evidence.authority VALUES
 ('operator_actor','${u(1)}',true,true,true,false,true,NOW()+interval '1 hour'),
 ('qualified_actor','${u(1)}',true,false,true,false,true,NOW()+interval '1 hour'),
 ('meter_actor','${u(1)}',true,false,false,true,true,NOW()+interval '1 hour'),
 ('foreign_actor','${u(2)}',true,true,true,true,true,NOW()+interval '1 hour');
 INSERT INTO utility_evidence.held_sources VALUES
 ('${u(1)}','${u(901)}','cold_stock',20),('${u(1)}','${u(902)}','parcel',1),('${u(1)}','${u(903)}','hold',700),('${u(1)}','${u(904)}','invoice',1000);`);
 unchanged=held();
});
after(()=>{if(started)run('pg_ctl',['-D',data,'-m','immediate','-w','stop']);fs.rmSync(root,{recursive:true,force:true});});
test('missing critical/backup/water not healthy; independent backup alarm, uncertain water and wrong-scope device fail closed',()=>{
 for(const s of ['SELECT * FROM utility_evidence.observations;','INSERT INTO utility_evidence.observations VALUES(NULL);','UPDATE utility_evidence.devices SET active=true;','INSERT INTO utility_evidence.inspections VALUES(NULL);','UPDATE utility_evidence.held_sources SET units=0;'])deny(s,'operator_actor');
 deny(`SELECT utility_evidence.service_status('${u(1)}');`,'foreign_actor');
 assert.equal(status().status,'unavailable_unknown');assert.equal(status().unknownSignals,3);
 record({id:301,seq:1,at:10});assert.equal(status().unknownSignals,2);
 record({id:302,dev:12,epoch:202,seq:1,at:10,state:'alarm'});assert.equal(status().status,'unavailable_alarm');
 record({id:303,dev:13,epoch:203,seq:1,at:10,quality:'uncertain'});assert.equal(status().unknownSignals,1);
 assert.equal(sql(issue(1,401),'operator_actor'),'repair_review_recorded');
 assert.equal(sql(issue(1,401),'operator_actor'),'historical_review_only');
 assert.equal(sql(issue(1,402),'operator_actor'),'existing_review_only');
 deny(issue(1,401),'foreign_actor');
 record({id:304,dev:12,epoch:202,seq:2,at:20});record({id:305,dev:13,epoch:203,seq:2,at:20,site:102});
 assert.equal(status().status,'unavailable_unknown');assert.equal(status().unknownSignals,1);
 assert.equal(status().serviceAuthorized,false);assert.equal(status().stockReleaseAuthorized,false);assert.equal(held(),unchanged);
});
test('fresh healthy signals are pending independent review; same actor, stale/future/wrong evidence and changed readings cannot clear it',()=>{
 record({id:306,dev:13,epoch:203,seq:3,at:30});record({id:307,dev:11,seq:2,at:30});record({id:308,dev:12,epoch:202,seq:3,at:30});
 // Previous water sample was misbound: newest healthy signal alone cannot
 // establish continuity. A subsequent exact consecutive sample is needed.
 assert.equal(status().status,'unavailable_unknown');
 record({id:309,dev:13,epoch:203,seq:4,at:40});
 assert.equal(status().status,'pending_independent_review');
 inspect({id:501,repair:401,reviewer:'operator_actor'});deny(review(1,551,501),'operator_actor');
 inspect({id:502,repair:401,complete:false});deny(review(1,552,502),'qualified_actor');
 inspect({id:503,repair:401,observed:"clock_timestamp()+interval '1 minute'"});deny(review(1,553,503),'qualified_actor');
 inspect({id:504,repair:401,observed:"clock_timestamp()-interval '2 minutes'",expires:"clock_timestamp()-interval '1 minute'"});deny(review(1,554,504),'qualified_actor');
 inspect({id:505,repair:401,expires:"clock_timestamp()+interval '20 minutes'"});deny(review(1,555,505),'qualified_actor');
 inspect({id:506,repair:401});
 sql(`UPDATE utility_evidence.authority SET active=false WHERE actor='qualified_actor' AND scope_id='${u(1)}';`);deny(review(1,556,506),'qualified_actor');
 sql(`UPDATE utility_evidence.authority SET active=true WHERE actor='qualified_actor' AND scope_id='${u(1)}';`);
 assert.equal(sql(review(1,557,506),'qualified_actor'),'qualified_evidence_recorded');
 assert.equal(sql(review(1,557,506),'qualified_actor'),'historical_review_only');
 assert.equal(status().status,'reviewed_evidence_only');assert.equal(status().serviceAuthorized,false);assert.equal(status().stockReleaseAuthorized,false);
 // Recorded fault latches old review even if a device's active flag returns.
 sql(`UPDATE utility_evidence.devices SET active=false WHERE id='${u(12)}';`);assert.equal(status().status,'unavailable_unknown');
 assert.equal(sql(issue(1,403),'operator_actor'),'repair_review_recorded');
 sql(`UPDATE utility_evidence.devices SET active=true WHERE id='${u(12)}';`);assert.equal(status().status,'pending_independent_review');
 inspect({id:507,repair:401});deny(review(1,558,507),'qualified_actor');
 // A still-good signal after the inspection is a new exact snapshot.
 inspect({id:508,repair:403});record({id:310,dev:11,seq:3,at:41});deny(review(1,559,508),'qualified_actor');
 inspect({id:509,repair:403});assert.equal(sql(review(1,560,509),'qualified_actor'),'qualified_evidence_recorded');
 // Identical fault after review creates a new latch, not a stale dedup.
 sql(`UPDATE utility_evidence.devices SET active=false WHERE id='${u(12)}';`);
 assert.equal(sql(issue(1,404),'operator_actor'),'repair_review_recorded');
 sql(`UPDATE utility_evidence.devices SET active=true WHERE id='${u(12)}';`);
 assert.equal(status().status,'pending_independent_review');
 inspect({id:510,repair:404});assert.equal(sql(review(1,561,510),'qualified_actor'),'qualified_evidence_recorded');
 sql(`UPDATE utility_evidence.devices SET active=false WHERE id='${u(12)}';`);
 assert.equal(sql(issue(1,405),'operator_actor'),'repair_review_recorded');
 assert.equal(sql(issue(1,406),'operator_actor'),'existing_review_only');
 sql(`UPDATE utility_evidence.devices SET active=true WHERE id='${u(12)}';`);
 assert.equal(status().status,'pending_independent_review');
 sql(`UPDATE utility_evidence.devices SET calibrated_until=NOW()-interval '1 second' WHERE id='${u(11)}';`);assert.equal(status().status,'unavailable_unknown');
 assert.equal(held(),unchanged);
});
test('stale/future, sequence gap or out-of-order newest observation and incomplete scope never establish ready evidence',()=>{
 record({id:601,dev:21,scope:2,site:102,epoch:211,seq:1,at:-500});
 record({id:602,dev:22,scope:2,site:102,epoch:212,seq:1,at:1000});
 assert.equal(status(2,'foreign_actor').status,'unavailable_unknown');assert.equal(status(2,'foreign_actor').unknownSignals,2);
 record({id:603,dev:21,scope:2,site:102,epoch:211,seq:3,at:35});
 assert.equal(status(2,'foreign_actor').unknownSignals,2);
 record({id:604,dev:21,scope:2,site:102,epoch:211,seq:2,at:40});
 assert.equal(status(2,'foreign_actor').unknownSignals,2); // later received lower seq cannot restore old health
 assert.throws(()=>record({id:605,dev:21,scope:2,site:102,epoch:211,seq:2,at:41}));
 sql(`UPDATE utility_evidence.scopes SET policy_complete=false WHERE id='${u(2)}';`);assert.equal(status(2,'foreign_actor').status,'unavailable_unknown');
 assert.equal(held(),unchanged);
});
test('exact calibrated cumulative water interval returns raw ticks only; uncertainty/reset/gap/wrong scope is null and no charge',()=>{
 const defs=[
  [14,204,[[1,0,100],[2,10,110],[3,20,125]]],
  [15,205,[[1,0,50],[2,10,40],[3,20,60]]],
  [16,206,[[1,0,10],[3,20,30]]],
  [17,207,[[1,0,0],[2,10,0],[3,20,0]]],
  [18,208,[[1,0,7],[2,10,8],[3,20,9]]],
  [19,209,[[1,0,7],[2,10,8],[3,20,9]]],
  [20,210,[[1,0,7],[2,10,8],[3,10,9],[4,20,10]]]
 ];
 let id=700;for(const [dev,epoch,rows] of defs)for(const [seq,at,ticks] of rows)record({id:++id,dev,epoch,seq,at,ticks,...(dev===18&&seq===2?{quality:'uncertain'}:{}),...(dev===19&&seq===2?{site:102}:{})});
 const start=ts(0),end=ts(20),invalid={verified:false,rawTicks:null,chargeAuthorized:false};
 assert.deepEqual(water(14,start,end),{verified:true,rawTicks:'25',chargeAuthorized:false});
 assert.deepEqual(water(17,start,end),{verified:true,rawTicks:'0',chargeAuthorized:false});
 for(const d of [15,16,18,19,20])assert.deepEqual(water(d,start,end),invalid);
 assert.deepEqual(water(14,ts(1),end),invalid);assert.deepEqual(water(14,start,ts(21)),invalid);
 assert.deepEqual(water(14,start,ts(1000)),invalid);
 deny(`SELECT utility_evidence.water_interval('${u(1)}','${u(23)}',${q(start)},${q(end)});`,'meter_actor');
 deny(`SELECT utility_evidence.water_interval('${u(1)}','${u(14)}',${q(start)},${q(end)});`,'operator_actor');
 deny(`SELECT utility_evidence.water_interval('${u(1)}','${u(14)}',${q(start)},${q(end)});`,'foreign_actor');
 sql(`UPDATE utility_evidence.devices SET binding_revision=2 WHERE id='${u(14)}';`);assert.deepEqual(water(14,start,end),invalid);
 assert.equal(held(),unchanged);
});
