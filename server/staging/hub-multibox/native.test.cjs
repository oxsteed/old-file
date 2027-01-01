'use strict';
const {test,before,after}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),os=require('node:os');
const bin=fs.realpathSync(process.env.HUB_MULTIBOX_PG_BIN||'');assert.notEqual(process.getuid(),0);
assert.match(cp.execFileSync(path.join(bin,'postgres'),['--version'],{encoding:'utf8'}),/^postgres \(PostgreSQL\) 16\./);
const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ox-hub-multibox-'))),data=path.join(root,'db'),socket=path.join(root,'socket');
fs.mkdirSync(socket,{mode:0o700});const port=25000+process.pid%12000,env={PATH:bin+':/usr/bin:/bin',HOME:root,LC_ALL:'C'};let started=false;
const run=(name,args,input)=>cp.execFileSync(path.join(bin,name),args,{env,input,encoding:'utf8',stdio:['pipe','pipe','pipe'],timeout:20000});
const args=role=>['-X','-qAt','-v','ON_ERROR_STOP=1','-h',socket,'-p',String(port),'-U',role,'-d','postgres'];
const sql=(s,role='fixture')=>run('psql',args(role),s).trim();
const asyncSql=(s,role)=>new Promise(resolve=>{
 const p=cp.spawn(path.join(bin,'psql'),args(role),{env,stdio:['pipe','pipe','pipe']});let output='';p.stdout.on('data',x=>output+=x);p.stderr.resume();p.on('exit',code=>resolve({code,output:output.trim()}));p.stdin.end(s);
});
const u=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),q=s=>"'"+String(s).replace(/'/g,"''")+"'";
const tuple=xs=>'('+xs.map(q).join(',')+')';
const call=(order,partition)=>`SELECT mb.seal_partition(${q(order)},${q(JSON.stringify(partition))}::jsonb);`;
const collect=(order=1,role='box_actor')=>JSON.parse(sql(`SELECT mb.reconcile_partition(${q(u(order))});`,role));
const e=(task,units)=>({taskId:u(task),units}),b=(id,entries)=>({boxId:u(id),entries});
const good=[b(201,[e(101,2)]),b(202,[e(101,2),e(102,3)])];
const state=()=>JSON.parse(sql("SELECT json_build_object('plans',(SELECT count(*) FROM mb.plans),'boxes',(SELECT count(*) FROM mb.boxes),'allocs',(SELECT count(*) FROM mb.box_tasks));"));
const rejected=(s,role='box_actor')=>assert.throws(()=>sql(s,role));
function shipment(box,id,{buyer=801,custody=901,state='delivered',damaged=false,returns=false,pin=true,origin=701,dest=702,seller=802,release=20}={}){
 sql(`INSERT INTO mb.shipments(id,box_id,order_id,custody,buyer,seller,origin,destination,state,driver,destination_clerk,pin_proof_id,shipping_paid,shipping_hold_minor,shipping_released_minor,shipping_refund_minor,shipping_minor,damaged,return_pending)
 VALUES(${[u(id),u(box),u(1),u(custody),u(buyer),u(seller),u(origin),u(dest),state,u(803),u(804)].map(q).join(',')},${pin?q(u(1000+id)):'NULL'},20,20,${release},0,20,${damaged},${returns});`);
}
function events(id,wrong=false){
 const seq=[['intake',701,805],['driver_accepted',701,803],['dispatched',701,805],['handoff_pending',702,803],['arrived_dest',702,804],['delivered',702,wrong?801:804]];
 sql('INSERT INTO mb.events VALUES '+seq.map(([kind,station,actor],i)=>tuple([u(id),i+1,kind,u(station),u(actor)])).join(',')+';');
}
before(()=>{
 run('initdb',['-D',data,'-U','fixture','-A','trust','--no-locale','-E','UTF8']);
 run('pg_ctl',['-D',data,'-l',path.join(root,'postgres.log'),'-o',`-c listen_addresses='' -c unix_socket_directories='${socket}' -c unix_socket_permissions=0700 -p ${port} -c max_connections=12 -c shared_buffers=16MB`,'-w','start']);started=true;
 assert.equal(sql("SELECT current_database()||':'||current_setting('listen_addresses')||':'||current_setting('data_directory');"),'postgres::'+data);
 sql(fs.readFileSync(path.join(__dirname,'partition.sql'),'utf8'));
 sql(`CREATE ROLE box_actor LOGIN; CREATE ROLE foreign_actor LOGIN; CREATE ROLE unassigned LOGIN;
 GRANT USAGE ON SCHEMA mb TO box_actor,foreign_actor,unassigned;
 GRANT EXECUTE ON FUNCTION mb.seal_partition(uuid,jsonb),mb.reconcile_partition(uuid) TO box_actor,foreign_actor,unassigned;
 INSERT INTO mb.actor_scope VALUES ('box_actor','${u(901)}'),('foreign_actor','${u(902)}');
 INSERT INTO mb.orders(id,custody,buyer,seller,origin,destination,quantity,state,held_minor,total_minor) VALUES
 ('${u(1)}','${u(901)}','${u(801)}','${u(802)}','${u(701)}','${u(702)}',7,'packed',700,700),
 ('${u(2)}','${u(902)}','${u(801)}','${u(802)}','${u(701)}','${u(702)}',4,'packed',400,400),
 ('${u(3)}','${u(901)}','${u(801)}','${u(802)}','${u(701)}','${u(702)}',4,'packed',0,400),
 ('${u(4)}','${u(901)}','${u(801)}','${u(802)}','${u(701)}','${u(702)}',4,'packed',400,400),
 ('${u(5)}','${u(901)}','${u(801)}','${u(802)}','${u(701)}','${u(702)}',4,'packed',400,400);
 INSERT INTO mb.tasks VALUES
 ('${u(101)}','${u(1)}','${u(901)}',4,true,false,4),
 ('${u(102)}','${u(1)}','${u(901)}',3,true,false,3),
 ('${u(103)}','${u(2)}','${u(902)}',4,true,false,4),
 ('${u(104)}','${u(3)}','${u(901)}',4,true,false,4),
 ('${u(105)}','${u(4)}','${u(901)}',4,true,true,4),
 ('${u(106)}','${u(5)}','${u(901)}',4,true,false,4);`);
});
after(()=>{if(started)run('pg_ctl',['-D',data,'-m','immediate','-w','stop']);fs.rmSync(root,{recursive:true,force:true});});
test('restricted roles cannot directly write/read/forge or seal foreign, unfunded, damaged, oversold or malformed partitions',()=>{
 for(const s of ['SELECT * FROM mb.orders;','INSERT INTO mb.plans VALUES (NULL,NULL);','UPDATE mb.tasks SET damaged=false;','SELECT mb.immutable();','TRUNCATE mb.boxes;'])rejected(s);
 rejected(call(u(1),good),'foreign_actor');rejected(call(u(1),good),'unassigned');
 rejected(call(u(3),[b(203,[e(104,4)])]));rejected(call(u(4),[b(204,[e(105,4)])]));
 for(const p of [[b(201,[e(101,3)]),b(202,[e(101,2),e(102,3)])],[b(201,[e(101,1)]),b(202,[e(101,2),e(102,3)])],[b(201,[e(101,4),e(102,3),e(103,1)])],[b(201,[e(101,2),e(101,2),e(102,3)])],[b(201,[e(101,4)]),b(201,[e(102,3)])],[b(201,[e(101,4),e(102,2.5)])],[b(201,[e(101,'4'),e(102,3)])],[b(201,[e(101,4),e(102,0)])],[{...good[0],buyer:u(999)}],[],null])rejected(call(u(1),p));
 assert.deepEqual(state(),{plans:0,boxes:0,allocs:0});
});
test('concurrent exact and divergent retries, no duplicate partition, globally exclusive box binding',async()=>{
 const alternative=[b(201,[e(101,4)]),b(202,[e(102,3)])];
 const exact=good.slice().reverse().map(x=>({...x,entries:x.entries.slice().reverse()}));
 const firstPromise=asyncSql('BEGIN;'+call(u(1),good)+'SELECT pg_sleep(3); COMMIT;','box_actor');
 // Prove the first transaction holds its lock while both competitors enter;
 // do not call a sequential retry concurrent merely because it uses promises.
 const until=async(predicate)=>{for(let i=0;i<40;i++){if(predicate())return;await new Promise(r=>setTimeout(r,30));}throw Error('missing synthetic lock evidence');};
 await until(()=>Number(sql("SELECT count(*) FROM pg_stat_activity WHERE usename='box_actor' AND wait_event='PgSleep';"))===1);
 const samePromise=asyncSql(call(u(1),exact),'box_actor'),conflictPromise=asyncSql(call(u(1),alternative),'box_actor');
 await until(()=>Number(sql("SELECT count(*) FROM pg_stat_activity WHERE usename='box_actor' AND wait_event_type='Lock';"))===2);
 const [first,same,conflict]=await Promise.all([firstPromise,samePromise,conflictPromise]);
 assert.equal(first.code,0);assert.match(first.output,/sealed/);
 assert.equal(same.code,0);assert.equal(same.output,'replayed');assert.notEqual(conflict.code,0);
 rejected(call(u(5),[b(201,[e(106,4)])]));
 assert.deepEqual(state(),{plans:1,boxes:2,allocs:3});
 rejected("UPDATE mb.plans SET partition='[]';",'fixture');
 assert.deepEqual(collect(),{boxes:2,units:7,collectedBoxes:0,collectedUnits:0,blockedBoxes:0,allCollected:false,captureAuthorized:false,restockAuthorized:false});
 rejected(`SELECT mb.reconcile_partition('${u(1)}');`,'foreign_actor');
});
test('partial collection cannot reconcile whole order; mutable delivered status or wrong possession/recipient/escrow fail',()=>{
 sql(`UPDATE mb.orders SET state='shipped' WHERE id='${u(1)}';`);
 shipment(201,301);events(301);
 assert.deepEqual(collect(),{boxes:2,units:7,collectedBoxes:1,collectedUnits:2,blockedBoxes:0,allCollected:false,captureAuthorized:false,restockAuthorized:false});
 shipment(202,302,{buyer:899});events(302,true);
 assert.equal(collect().blockedBoxes,1);assert.equal(collect().allCollected,false);
 sql(`UPDATE mb.shipments SET buyer='${u(801)}' WHERE id='${u(302)}';`);
 assert.equal(collect().blockedBoxes,1);assert.equal(collect().allCollected,false);
 sql(`UPDATE mb.events SET actor='${u(804)}' WHERE shipment_id='${u(302)}' AND seq=6;`);
 sql(`UPDATE mb.shipments SET pin_proof_id=NULL WHERE id='${u(302)}';`);
 assert.equal(collect().allCollected,false);
 sql(`UPDATE mb.shipments SET pin_proof_id='${u(1302)}',shipping_released_minor=19 WHERE id='${u(302)}';`);
 assert.equal(collect().allCollected,false);
 sql(`UPDATE mb.shipments SET shipping_released_minor=20 WHERE id='${u(302)}';`);
 assert.deepEqual(collect(),{boxes:2,units:7,collectedBoxes:2,collectedUnits:7,blockedBoxes:0,allCollected:true,captureAuthorized:false,restockAuthorized:false});
});
test('damage/return, wrong custody, expiry/current hold and task drift never imply stock or money authority',()=>{
 for(const change of ['damaged=true','return_pending=true',`custody='${u(902)}'`]){
  sql(`UPDATE mb.shipments SET ${change} WHERE id='${u(302)}';`);
  const v=collect();assert.equal(v.allCollected,false);assert.equal(v.captureAuthorized,false);assert.equal(v.restockAuthorized,false);
  sql(`UPDATE mb.shipments SET damaged=false,return_pending=false,custody='${u(901)}' WHERE id='${u(302)}';`);
 }
 sql(`UPDATE mb.orders SET held_minor=0 WHERE id='${u(1)}';`);assert.equal(collect().allCollected,false);
 sql(`UPDATE mb.orders SET held_minor=700,hold_expires_at=NOW()-interval '1 minute' WHERE id='${u(1)}';`);assert.equal(collect().allCollected,false);
 sql(`UPDATE mb.orders SET hold_expires_at=NOW()+interval '15 minutes',hold_active=false WHERE id='${u(1)}';`);assert.equal(collect().allCollected,false);
 sql(`UPDATE mb.orders SET hold_active=true WHERE id='${u(1)}'; UPDATE mb.tasks SET damaged=true WHERE id='${u(101)}';`);
 rejected(`SELECT mb.reconcile_partition('${u(1)}');`);
 assert.deepEqual(state(),{plans:1,boxes:2,allocs:3});
});
