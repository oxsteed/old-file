'use strict';
const {test,before,after}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process');
const bin=fs.realpathSync(process.env.SITE_INCIDENT_PG_BIN||'');assert.notEqual(process.getuid(),0);
assert.match(cp.execFileSync(path.join(bin,'postgres'),['--version'],{encoding:'utf8'}),/^postgres \(PostgreSQL\) 16\./);
const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ox-site-incident-'))),data=path.join(root,'db'),socket=path.join(root,'socket'),port=25000+process.pid%12000;
fs.mkdirSync(socket,{mode:0o700});const env={PATH:bin+':/usr/bin:/bin',HOME:root,LC_ALL:'C'};let started=false;
const run=(n,args,input)=>cp.execFileSync(path.join(bin,n),args,{env,input,encoding:'utf8',stdio:['pipe','pipe','pipe'],timeout:20000});
const args=role=>['-X','-qAt','-v','ON_ERROR_STOP=1','-h',socket,'-p',String(port),'-U',role,'-d','postgres'];
const sql=(s,role='fixture')=>run('psql',args(role),s).trim();
const asyncSql=(s,role)=>new Promise(resolve=>{const p=cp.spawn(path.join(bin,'psql'),args(role),{env,stdio:['pipe','pipe','pipe']});let output='';p.stdout.on('data',x=>output+=x);p.stderr.resume();p.on('exit',code=>resolve({code,output:output.trim()}));p.stdin.end(s);});
const u=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),q=s=>"'"+String(s).replace(/'/g,"''")+"'";
const tuple=xs=>'('+xs.map(q).join(',')+')';
const deny=(s,role)=>assert.throws(()=>sql(s,role));
const scope=(id,revision)=>({scopeId:u(id),expectedRevision:revision});
const pause=(site,request,reason,all,scopes)=>`SELECT site_incident.pause_services('${u(site)}','${u(request)}',${q(reason)},${all},${q(JSON.stringify(scopes))}::jsonb);`;
const admit=(s,request,revision)=>`SELECT site_incident.new_admission_review('${u(s)}','${u(request)}',${revision});`;
const reopen=(s,request,revision,inspection)=>`SELECT site_incident.reopen_service('${u(s)}','${u(request)}',${revision},'${u(inspection)}');`;
const state=s=>JSON.parse(sql(`SELECT json_build_object('paused',paused,'revision',incident_revision) FROM site_incident.scopes WHERE id='${u(s)}';`));
const held=()=>sql("SELECT encode(sha256(convert_to(jsonb_agg(jsonb_build_array(scope_id,kind,source_id,state,units) ORDER BY scope_id,kind,source_id)::text,'UTF8')),'hex') FROM site_incident.held_sources;");
const commands=()=>Number(sql('SELECT count(*) FROM site_incident.commands;'));
function inspect({id,s=11,rev=1,reviewer='reviewer',binding=1,observed='clock_timestamp()',expiry="clock_timestamp()+interval '5 minutes'",accounted=true,safe=true}){
 sql(`INSERT INTO site_incident.inspections VALUES('${u(id)}','${u(s)}',${rev},${binding},site_incident.digest_binding('${u(s)}'),'${reviewer}',${observed},${expiry},repeat('a',64),site_incident.digest_held('${u(s)}'),${accounted},${safe});`);
}
let unchanged;
before(()=>{
 run('initdb',['-D',data,'-U','fixture','-A','trust','--no-locale','-E','UTF8']);
 run('pg_ctl',['-D',data,'-l',path.join(root,'postgres.log'),'-o',`-c listen_addresses='' -c unix_socket_directories='${socket}' -c unix_socket_permissions=0700 -p ${port} -c max_connections=12 -c shared_buffers=16MB`,'-w','start']);started=true;
 assert.equal(sql("SELECT current_database()||':'||current_setting('listen_addresses')||':'||current_setting('data_directory');"),'postgres::'+data);
 sql(fs.readFileSync(path.join(__dirname,'proof.sql'),'utf8'));
 const roles=['lead','reviewer','reopener','admission','foreign_actor','unassigned_actor'];const services=['dock_booking','food_booking','parcel_pickup','parcel_intake','cash_in','cash_out','hub_booking','wms_movement'];
 sql(`INSERT INTO site_incident.sites(id,country,registry_complete) VALUES('${u(1)}','HT',true),('${u(2)}','HT',true),('${u(3)}','HT',false);
 INSERT INTO site_incident.scopes(id,site_id,service,upstream_scope,binding_revision) VALUES
 ${services.map((s,i)=>tuple([u(11+i),u(1),s,u(101+i),1])).join(',')},${tuple([u(21),u(2),'dock_booking',u(201),1])},${tuple([u(31),u(3),'dock_booking',u(301),1])};
 ${roles.map(r=>`CREATE ROLE ${r} LOGIN; GRANT USAGE ON SCHEMA site_incident TO ${r};
 GRANT EXECUTE ON FUNCTION site_incident.pause_services(uuid,uuid,text,boolean,jsonb),site_incident.reopen_service(uuid,uuid,integer,uuid),site_incident.new_admission_review(uuid,uuid,integer) TO ${r};`).join('\n')}
 INSERT INTO site_incident.authority VALUES
 ${services.flatMap((s,i)=>[
 "('lead','"+u(11+i)+"',true,true,true,false,true,NOW()+interval '1 hour')",
 "('reviewer','"+u(11+i)+"',false,true,true,false,true,NOW()+interval '1 hour')",
 "('reopener','"+u(11+i)+"',false,false,true,false,true,NOW()+interval '1 hour')",
 "('admission','"+u(11+i)+"',false,false,false,true,true,NOW()+interval '1 hour')"]).join(',')},
 ('foreign_actor','${u(21)}',true,true,true,true,true,NOW()+interval '1 hour'),('foreign_actor','${u(31)}',true,true,true,true,true,NOW()+interval '1 hour');
 INSERT INTO site_incident.evacuation_authority VALUES('lead','${u(1)}',true,NOW()+interval '1 hour'),('foreign_actor','${u(2)}',true,NOW()+interval '1 hour'),('foreign_actor','${u(3)}',true,NOW()+interval '1 hour');
 INSERT INTO site_incident.held_sources VALUES
 ('${u(11)}','appointment','${u(401)}','checked_in',1),
 ('${u(13)}','parcel','${u(402)}','in_custody',1),
 ('${u(17)}','order_hold','${u(403)}','reserved',7),
 ('${u(17)}','financial_hold','${u(404)}','held',700),
 ('${u(18)}','stock','${u(405)}','held',20);`);
 unchanged=held();
});
after(()=>{if(started)run('pg_ctl',['-D',data,'-m','immediate','-w','stop']);fs.rmSync(root,{recursive:true,force:true});});
test('service-specific outage only blocks that exact scope; wrong site/role/duplicate denied; no custody effect',()=>{
 for(const s of ['SELECT * FROM site_incident.held_sources;','UPDATE site_incident.scopes SET paused=false;','INSERT INTO site_incident.inspections VALUES(NULL);','TRUNCATE site_incident.events;'])deny(s,'lead');
 deny(pause(1,500,'outage',false,[scope(11,0)]),'foreign_actor');deny(pause(1,500,'outage',false,[scope(11,0)]),'unassigned_actor');deny(pause(1,501,'outage',false,[scope(11,0),scope(21,0)]),'lead');
 deny(pause(1,502,'outage',false,[scope(11,0),scope(11,0)]),'lead');
 deny(pause(1,503,'evacuation',false,[scope(11,0)]),'lead');
 assert.equal(commands(),0);assert.deepEqual(state(11),{paused:false,revision:0});
 assert.equal(sql(pause(1,504,'outage',false,[scope(11,0)]),'lead'),'paused');
 assert.equal(sql(pause(1,504,'outage',false,[scope(11,0)]),'lead'),'historical_pause_only');
 sql(`UPDATE site_incident.authority SET active=false WHERE actor='lead' AND scope_id='${u(11)}';`);deny(pause(1,504,'outage',false,[scope(11,0)]),'lead');sql(`UPDATE site_incident.authority SET active=true WHERE actor='lead' AND scope_id='${u(11)}';`);
 deny(pause(1,504,'storm',false,[scope(11,0)]),'lead');
 assert.equal(sql(admit(11,505,1),'admission'),'paused');deny(admit(11,506,0),'admission');
 assert.equal(sql(admit(12,507,0),'admission'),'eligible_for_existing_authority');
 assert.equal(sql(admit(12,507,0),'admission'),'historical_review_only');
 assert.equal(held(),unchanged);assert.deepEqual(state(12),{paused:false,revision:0});
});
test('independent reopen requires exact fresh post-pause inspection, distinct current actors and unchanged held evidence',()=>{
 deny(reopen(11,510,1,601),'reopener');deny(reopen(11,511,0,601),'reopener');
 inspect({id:601,reviewer:'lead'});deny(reopen(11,512,1,601),'reopener');
 inspect({id:602});deny(reopen(11,513,1,602),'reviewer');deny(reopen(11,514,1,602),'lead');
 deny(reopen(11,515,1,602),'foreign_actor');
 inspect({id:603,safe:false});deny(reopen(11,516,1,603),'reopener');
 inspect({id:604,accounted:false});deny(reopen(11,517,1,604),'reopener');
 inspect({id:605,observed:"clock_timestamp()+interval '1 minute'"});deny(reopen(11,518,1,605),'reopener');
 inspect({id:606,observed:"clock_timestamp()-interval '2 minutes'",expiry:"clock_timestamp()-interval '1 minute'"});deny(reopen(11,519,1,606),'reopener');
 inspect({id:607,expiry:"clock_timestamp()+interval '20 minutes'"});deny(reopen(11,520,1,607),'reopener');
 sql(`UPDATE site_incident.authority SET active=false WHERE actor='reviewer' AND scope_id='${u(11)}';`);deny(reopen(11,521,1,602),'reopener');sql(`UPDATE site_incident.authority SET active=true WHERE actor='reviewer' AND scope_id='${u(11)}';`);
 sql(`UPDATE site_incident.held_sources SET state='disputed' WHERE source_id='${u(401)}';`);deny(reopen(11,522,1,602),'reopener');
 sql(`UPDATE site_incident.held_sources SET state='checked_in' WHERE source_id='${u(401)}';`);
 sql(`UPDATE site_incident.scopes SET binding_revision=2 WHERE id='${u(11)}';`);deny(reopen(11,523,1,602),'reopener');
 sql(`UPDATE site_incident.scopes SET binding_revision=1 WHERE id='${u(11)}';`);
 sql(`UPDATE site_incident.scopes SET upstream_scope='${u(999)}' WHERE id='${u(11)}';`);deny(reopen(11,529,1,602),'reopener');
 sql(`UPDATE site_incident.scopes SET upstream_scope='${u(101)}' WHERE id='${u(11)}';`);
 sql(`UPDATE site_incident.authority SET expires_at=NOW()-interval '1 minute' WHERE actor='reopener' AND scope_id='${u(11)}';`);deny(reopen(11,551,1,602),'reopener');
 sql(`UPDATE site_incident.authority SET expires_at=NOW()+interval '1 hour' WHERE actor='reopener' AND scope_id='${u(11)}';`);
 assert.deepEqual(state(11),{paused:true,revision:1});assert.equal(held(),unchanged);
 assert.equal(sql(reopen(11,524,1,602),'reopener'),'incident_pause_cleared');
 assert.equal(sql(reopen(11,524,1,602),'reopener'),'historical_reopen_only');
 deny(reopen(11,525,1,602),'reopener');
 assert.deepEqual(state(11),{paused:false,revision:2});assert.equal(sql(admit(11,526,2),'admission'),'eligible_for_existing_authority');
 assert.equal(held(),unchanged);
});
test('declared whole-site evacuation requires complete explicit verified registry and current exact revisions; all-or-nothing',()=>{
 const full=[scope(11,2),...[12,13,14,15,16,17,18].map(i=>scope(i,0))];
 const before=commands();
 deny(pause(1,530,'evacuation',true,full.slice(0,-1)),'lead');
 deny(pause(1,531,'evacuation',true,[...full.slice(0,-1),scope(21,0)]),'lead');
 deny(pause(3,532,'evacuation',true,[scope(31,0)]),'foreign_actor');
 deny(pause(1,533,'evacuation',true,[...full.slice(0,-1),scope(18,1)]),'lead');
 assert.equal(commands(),before);assert.deepEqual(state(11),{paused:false,revision:2});assert.deepEqual(state(17),{paused:false,revision:0});
 assert.equal(sql(pause(1,534,'evacuation',true,full),'lead'),'paused');
 assert.equal(sql(pause(1,534,'evacuation',true,full.slice().reverse()),'lead'),'historical_pause_only');
 assert.equal(sql(admit(17,535,1),'admission'),'paused');assert.equal(sql(admit(18,536,1),'admission'),'paused');
 assert.deepEqual(state(21),{paused:false,revision:0});assert.equal(held(),unchanged);
 // An inspection valid for another incident cannot clear this new revision.
 deny(reopen(11,537,3,602),'reopener');
 // A service-level inspection cannot clear a sitewide evacuation.
 inspect({id:608,s:17,rev:1});deny(reopen(17,538,1,608),'reopener');
 // A new service-only pause cannot bypass the wider held overlay.
 assert.equal(sql(pause(1,539,'outage',false,[scope(17,1)]),'lead'),'paused');
 inspect({id:609,s:17,rev:2});deny(reopen(17,550,2,609),'reopener');
 assert.deepEqual(state(17),{paused:true,revision:2});assert.deepEqual(state(18),{paused:true,revision:1});assert.equal(held(),unchanged);
 // A facility scope added while the wide hold is active is blocked as well.
 sql(`INSERT INTO site_incident.scopes(id,site_id,service,upstream_scope,binding_revision) VALUES('${u(19)}','${u(1)}','dock_booking','${u(999)}',1);
 INSERT INTO site_incident.authority VALUES('admission','${u(19)}',false,false,false,true,true,NOW()+interval '1 hour');`);
 assert.equal(sql(admit(19,552,0),'admission'),'paused');
});
test('concurrent new admission and pause serialize on same site; stale revision cannot create fresh evidence',async()=>{
 assert.equal(sql(admit(21,540,0),'foreign_actor'),'eligible_for_existing_authority');
 const first=asyncSql('BEGIN;'+pause(2,541,'storm',false,[scope(21,0)])+'SELECT pg_sleep(2.5); COMMIT;','foreign_actor');
 const until=async f=>{for(let i=0;i<40;i++){if(f())return;await new Promise(r=>setTimeout(r,30));}throw Error('missing fixture lock observation');};
 await until(()=>Number(sql("SELECT count(*) FROM pg_stat_activity WHERE usename='foreign_actor' AND wait_event='PgSleep';"))===1);
 const waiting=asyncSql(admit(21,542,0),'foreign_actor');
 await until(()=>Number(sql("SELECT count(*) FROM pg_stat_activity WHERE usename='foreign_actor' AND wait_event_type='Lock';"))===1);
 const [a,b]=await Promise.all([first,waiting]);assert.equal(a.code,0);assert.notEqual(b.code,0);
 assert.equal(sql(admit(21,543,1),'foreign_actor'),'paused');assert.equal(sql(admit(21,540,0),'foreign_actor'),'historical_review_only');
 assert.equal(Number(sql(`SELECT count(*) FROM site_incident.admission_checks WHERE request_id='${u(542)}';`)),0);
 assert.deepEqual(state(21),{paused:true,revision:1});assert.equal(held(),unchanged);
});
