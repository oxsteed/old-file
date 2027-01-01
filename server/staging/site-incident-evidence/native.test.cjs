'use strict';
const {test,before,after}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process');
const bin=fs.realpathSync(process.env.SITE_INCIDENT_PG_BIN||'');assert.notEqual(process.getuid(),0);
assert.match(cp.execFileSync(path.join(bin,'postgres'),['--version'],{encoding:'utf8'}),/^postgres \(PostgreSQL\) 16\./);
const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ox-site-evidence-'))),data=path.join(root,'db'),socket=path.join(root,'socket'),port=25000+process.pid%12000;
fs.mkdirSync(socket,{mode:0o700});const env={PATH:bin+':/usr/bin:/bin',HOME:root,LC_ALL:'C'};let started=false;
const run=(n,args,input)=>cp.execFileSync(path.join(bin,n),args,{env,input,encoding:'utf8',stdio:['pipe','pipe','pipe'],timeout:20000});
const args=role=>['-X','-qAt','-v','ON_ERROR_STOP=1','-h',socket,'-p',String(port),'-U',role,'-d','postgres'];
const sql=(s,role='fixture')=>run('psql',args(role),s).trim();
const asyncSql=(s,role)=>new Promise(resolve=>{const p=cp.spawn(path.join(bin,'psql'),args(role),{env,stdio:['pipe','pipe','pipe']});let output='';p.stdout.on('data',x=>output+=x);p.stderr.resume();p.on('exit',code=>resolve({code,output:output.trim()}));p.stdin.end(s);});
const u=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),q=s=>"'"+String(s).replace(/'/g,"''")+"'";
const deny=(s,role)=>assert.throws(()=>sql(s,role));
const link=(site,scope,pause,id,receipt)=>`SELECT site_incident_evidence.link_receipt('${u(site)}','${u(scope)}',${pause},'${u(id)}','${u(receipt)}');`;
const hold=(site,scope,pause,request)=>`SELECT site_incident_evidence.place_hold('${u(site)}','${u(scope)}',${pause},'${u(request)}');`;
const metadata=(site,scope,pause,id,request)=>`SELECT site_incident_evidence.metadata('${u(site)}','${u(scope)}',${pause},'${u(id)}','${u(request)}');`;
const evidence=()=>JSON.parse(sql("SELECT json_build_object('links',(SELECT count(*) FROM site_incident_evidence.links),'holds',(SELECT count(*) FROM site_incident_evidence.holds),'reads',(SELECT count(*) FROM site_incident_evidence.access_receipts));"));
const held=()=>sql("SELECT encode(sha256(convert_to(jsonb_agg(jsonb_build_array(scope_id,kind,source_id,state,units) ORDER BY scope_id,kind,source_id)::text,'UTF8')),'hex') FROM site_incident.held_sources;");
function receipt(id,scope=11,pause=1,attested=true,expiry="clock_timestamp()+interval '2 hours'",binding=1,recorded='clock_timestamp()',version=1,source=scope===11?401:scope===12?402:403,units=scope===12?20:1){
 sql(`INSERT INTO site_incident_evidence.private_receipts VALUES('${u(id)}','${u(scope)}',${pause},'${u(id+1000)}','custody_reconciliation',${binding},site_incident.digest_binding('${u(scope)}'),${version},${recorded},${expiry},${attested},'${scope===12?'stock':'parcel'}','${u(source)}','${scope===12?'held':'in_custody'}',${units});`);
}
let unchanged;
before(()=>{
 run('initdb',['-D',data,'-U','fixture','-A','trust','--no-locale','-E','UTF8']);
 run('pg_ctl',['-D',data,'-l',path.join(root,'postgres.log'),'-o',`-c listen_addresses='' -c unix_socket_directories='${socket}' -c unix_socket_permissions=0700 -p ${port} -c max_connections=12 -c shared_buffers=16MB`,'-w','start']);started=true;
 assert.equal(sql("SELECT current_database()||':'||current_setting('listen_addresses')||':'||current_setting('data_directory');"),'postgres::'+data);
 sql(fs.readFileSync(path.join(__dirname,'../site-incident-continuity/proof.sql'),'utf8'));
 sql(fs.readFileSync(path.join(__dirname,'proof.sql'),'utf8'));
 const roles=['lead','reader','holder','foreign_actor','unassigned_actor','upstream_only'];
 sql(`INSERT INTO site_incident.sites(id,country,registry_complete) VALUES('${u(1)}','HT',true),('${u(2)}','HT',true);
 INSERT INTO site_incident.scopes(id,site_id,service,upstream_scope,binding_revision) VALUES
 ('${u(11)}','${u(1)}','parcel_pickup','${u(101)}',1),('${u(12)}','${u(1)}','wms_movement','${u(102)}',1),('${u(21)}','${u(2)}','parcel_pickup','${u(201)}',1);
 ${roles.map(r=>`CREATE ROLE ${r} LOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT NOCREATEROLE NOCREATEDB;
 GRANT USAGE ON SCHEMA site_incident_evidence TO ${r};
 GRANT EXECUTE ON FUNCTION site_incident_evidence.link_receipt(uuid,uuid,integer,uuid,uuid),site_incident_evidence.place_hold(uuid,uuid,integer,uuid),site_incident_evidence.metadata(uuid,uuid,integer,uuid,uuid) TO ${r};`).join('\n')}
 GRANT USAGE ON SCHEMA site_incident TO lead,foreign_actor;
 GRANT EXECUTE ON FUNCTION site_incident.pause_services(uuid,uuid,text,boolean,jsonb) TO lead,foreign_actor;
 INSERT INTO site_incident.authority VALUES
 ('lead','${u(11)}',true,false,false,false,true,NOW()+interval '1 hour'),
 ('lead','${u(12)}',true,false,false,false,true,NOW()+interval '1 hour'),
 ('reader','${u(11)}',false,true,false,false,true,NOW()+interval '1 hour'),
 ('holder','${u(11)}',false,true,false,false,true,NOW()+interval '1 hour'),
 ('foreign_actor','${u(21)}',true,true,false,false,true,NOW()+interval '1 hour'),
 ('upstream_only','${u(11)}',true,true,false,false,true,NOW()+interval '1 hour');
 INSERT INTO site_incident_evidence.grants VALUES
 ('lead','${u(11)}',true,false,false,true,NOW()+interval '1 hour'),
 ('reader','${u(11)}',false,true,false,true,NOW()+interval '1 hour'),
 ('holder','${u(11)}',false,true,true,true,NOW()+interval '1 hour'),
 ('foreign_actor','${u(21)}',true,true,true,true,NOW()+interval '1 hour'),
 ('unassigned_actor','${u(11)}',true,true,true,true,NOW()+interval '1 hour');
 INSERT INTO site_incident_evidence.retention_policy VALUES
 ('${u(11)}',1,NOW()+interval '1 hour',true),('${u(12)}',1,NOW()+interval '1 hour',true),('${u(21)}',1,NOW()+interval '1 hour',true);
 INSERT INTO site_incident.held_sources VALUES
 ('${u(11)}','parcel','${u(401)}','in_custody',1),('${u(12)}','stock','${u(402)}','held',20),('${u(21)}','parcel','${u(403)}','in_custody',1);`);
 for(const [site,scope,role,request] of [[1,11,'lead',501],[1,12,'lead',502],[2,21,'foreign_actor',503]])
  assert.equal(sql(`SELECT site_incident.pause_services('${u(site)}','${u(request)}','outage',false,'[{"scopeId":"${u(scope)}","expectedRevision":0}]'::jsonb)`,role),'paused');
 receipt(601);receipt(602);receipt(603,21);receipt(604,11,1,false);receipt(605,11,1,true,"clock_timestamp()+interval '10 minutes'");receipt(606,11,1,true,undefined,2);receipt(607,11,1,true,undefined,1,"clock_timestamp()+interval '10 minutes'");receipt(609,11,1,true,undefined,1,undefined,1,403);receipt(610,11,1,true,undefined,1,undefined,1,401,2);
 unchanged=held();
});
after(()=>{if(started)run('pg_ctl',['-D',data,'-m','immediate','-w','stop']);fs.rmSync(root,{recursive:true,force:true});});
test('actual restricted roles, current incident binding and trusted receipt/retention, no cross-scope or raw metadata',()=>{
 assert.equal(sql("SELECT current_user||':'||session_user||':'||(SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname=current_user)",'reader'),'reader:reader:false');
 assert.equal(sql("SELECT rolcanlogin OR rolsuper OR rolbypassrls OR rolinherit FROM pg_roles WHERE rolname='site_incident_evidence_owner'"),'f');
 assert.equal(sql("SELECT count(*) FROM pg_auth_members WHERE roleid='site_incident_evidence_owner'::regrole OR member='site_incident_evidence_owner'::regrole"),'0');
 for(const s of ['SELECT * FROM site_incident_evidence.private_receipts','SELECT * FROM site_incident_evidence.links','UPDATE site_incident_evidence.grants SET can_hold=true','TRUNCATE site_incident_evidence.holds','SELECT site_incident_evidence.authorize(NULL,NULL,NULL,NULL)','SET ROLE site_incident_evidence_owner'])deny(s,'reader');
 for(const role of ['reader','foreign_actor','unassigned_actor','upstream_only'])deny(link(1,11,1,701,601),role);
 deny(link(2,11,1,701,601),'lead');deny(link(1,12,1,701,601),'lead');deny(link(1,11,2,701,601),'lead');
 for(const r of [603,604,605,606,607,609,610,999])deny(link(1,11,1,701,r),'lead');
 assert.deepEqual(evidence(),{links:0,holds:0,reads:0});
 assert.equal(sql(link(1,11,1,701,601),'lead'),'metadata_linked_only');
 assert.equal(sql(link(1,11,1,701,601),'lead'),'historical_link_only');
 deny(link(1,11,1,701,602),'lead');deny(link(1,11,1,702,601),'lead');
 for(const role of ['lead','foreign_actor','unassigned_actor','upstream_only'])deny(metadata(1,11,1,701,801),role);
 const out=JSON.parse(sql(metadata(1,11,1,701,801),'reader'));
 assert.deepEqual(Object.keys(out).sort(),['contentAuthorized','deletionAuthorized','evidenceId','holdRecorded','kind','minimumRetainUntil','outcome','retentionReviewRequired'].sort());
 assert.equal(out.evidenceId,u(701));assert.equal(out.kind,'custody_reconciliation');assert.equal(out.holdRecorded,false);
 assert.equal(out.contentAuthorized,false);assert.equal(out.deletionAuthorized,false);assert.equal(out.retentionReviewRequired,false);
 assert.deepEqual(JSON.parse(sql(metadata(1,11,1,701,801),'reader')),{outcome:'historical_access_only'});
 deny(metadata(1,11,1,701,801),'holder');
 sql(`UPDATE site_incident.held_sources SET state='disputed' WHERE source_id='${u(401)}'`);
 // Historical metadata stays scoped, not current custody or release proof.
 assert.equal(JSON.parse(sql(metadata(1,11,1,701,805),'reader')).contentAuthorized,false);
 sql(`UPDATE site_incident.held_sources SET state='in_custody' WHERE source_id='${u(401)}'`);

 deny("UPDATE site_incident_evidence.links SET retain_until=NOW()", 'fixture');
 deny("DELETE FROM site_incident_evidence.access_receipts", 'fixture');
 assert.deepEqual(evidence(),{links:1,holds:0,reads:2});assert.equal(held(),unchanged);
});
test('hold monotonic, later evidence inherits hold, revocation and binding drift deny access and exact replay',()=>{
 for(const role of ['lead','reader','foreign_actor','upstream_only','unassigned_actor'])deny(hold(1,11,1,901),role);
 assert.equal(sql(hold(1,11,1,901),'holder'),'hold_recorded');
 assert.equal(sql(hold(1,11,1,901),'holder'),'historical_hold_only');
 deny(hold(1,11,1,902),'holder');
 assert.equal(sql(link(1,11,1,702,602),'lead'),'metadata_linked_only');
 const out=JSON.parse(sql(metadata(1,11,1,702,802),'reader'));
 assert.equal(out.holdRecorded,true);assert.equal(out.deletionAuthorized,false);assert.equal(out.contentAuthorized,false);
 deny('DELETE FROM site_incident_evidence.holds','fixture');
 deny('UPDATE site_incident_evidence.retention_policy SET minimum_retain_until=NOW()','fixture');
 deny('UPDATE site_incident_evidence.private_receipts SET private_attested=true','fixture');
 sql("UPDATE site_incident_evidence.grants SET active=false WHERE actor='reader'");
 deny(metadata(1,11,1,702,802),'reader');deny(metadata(1,11,1,702,803),'reader');
 sql("UPDATE site_incident_evidence.grants SET active=true WHERE actor='reader'");
 sql("UPDATE site_incident.authority SET active=false WHERE actor='holder'");
 deny(hold(1,11,1,901),'holder');
 sql("UPDATE site_incident.authority SET active=true WHERE actor='holder'");
 sql(`UPDATE site_incident.scopes SET binding_revision=2 WHERE id='${u(11)}'`);
 deny(metadata(1,11,1,702,803),'reader');deny(hold(1,11,1,901),'holder');deny(link(1,11,1,702,602),'lead');
 sql(`UPDATE site_incident.scopes SET binding_revision=1 WHERE id='${u(11)}'`);
 assert.deepEqual(evidence(),{links:2,holds:1,reads:3});assert.equal(held(),unchanged);
});
test('policy supersession serializes under same scope fence and denies stale access; hold and custody unchanged',async()=>{
 const blocker=asyncSql(`BEGIN; INSERT INTO site_incident_evidence.retention_policy VALUES('${u(11)}',2,NOW()+interval '3 hours',true); SELECT pg_sleep(1.5); COMMIT;`,'fixture');
 let acquired=false;
 for(let i=0;i<50;i++){
  if(sql("SELECT count(*) FROM pg_stat_activity WHERE usename='fixture' AND wait_event='PgSleep' AND query LIKE 'SELECT pg_sleep%'")==='1'){acquired=true;break;}
  await new Promise(r=>setTimeout(r,30));
 }
 assert(acquired);
 let done=false;const request=asyncSql(metadata(1,11,1,702,803),'reader').then(v=>{done=true;return v;});
 await new Promise(r=>setTimeout(r,100));assert.equal(done,false);
 assert.equal((await blocker).code,0);const denied=await request;assert.notEqual(denied.code,0);assert.equal(denied.output,'');
 deny(metadata(1,11,1,702,803),'reader');deny(link(1,11,1,702,602),'lead');
 assert.deepEqual(evidence(),{links:2,holds:1,reads:3});assert.equal(held(),unchanged);
});
test('elapsed retention is review only, never automatic deletion or hold clearance',()=>{
 sql(`INSERT INTO site_incident.authority VALUES
 ('reader','${u(12)}',false,true,false,false,true,NOW()+interval '1 hour'),
 ('holder','${u(12)}',false,true,false,false,true,NOW()+interval '1 hour');
 INSERT INTO site_incident_evidence.grants VALUES
 ('lead','${u(12)}',true,false,false,true,NOW()+interval '1 hour'),
 ('reader','${u(12)}',false,true,false,true,NOW()+interval '1 hour'),
 ('holder','${u(12)}',false,true,true,true,NOW()+interval '1 hour');
 INSERT INTO site_incident_evidence.retention_policy VALUES('${u(12)}',2,clock_timestamp()+interval '2 seconds',true);`);
 receipt(608,12,1,true,"clock_timestamp()+interval '3 seconds'",1,'clock_timestamp()',2);
 assert.equal(sql(link(1,12,1,703,608),'lead'),'metadata_linked_only');
 assert.equal(sql(hold(1,12,1,903),'holder'),'hold_recorded');
 sql('SELECT pg_sleep(3.1)');
 const out=JSON.parse(sql(metadata(1,12,1,703,804),'reader'));
 assert.equal(out.holdRecorded,true);assert.equal(out.retentionReviewRequired,true);assert.equal(out.deletionAuthorized,false);assert.equal(out.contentAuthorized,false);
 deny('TRUNCATE site_incident_evidence.links','fixture');
 assert.deepEqual(evidence(),{links:3,holds:2,reads:4});assert.equal(held(),unchanged);
});
