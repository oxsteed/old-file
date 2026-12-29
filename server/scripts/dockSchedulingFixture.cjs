'use strict';
const assert = require('node:assert/strict');
const {randomUUID:id} = require('node:crypto');
assert.equal(process.env.NODE_ENV,'test');
const native=process.env.DOCK_TEST_NATIVE==='1';
const gate=process.env.DOCK_TEST_GATE==='1';
const operations=process.env.DOCK_TEST_OPERATIONS==='1';
const yard=process.env.DOCK_TEST_YARD==='1';

async function memoryPool() {
  const {PGlite}=require('@electric-sql/pglite');
  const pg = new PGlite('memory://',{parsers:{20:value=>value,1700:value=>value}});
  const layers = ['synthetic-base','physical-custody','floor-flows','outbound','synthetic-client','client-billing','integrations','../dock-yard/scheduling'];
  if (gate) layers.push('../dock-yard/gate');
  if (operations) layers.push('../dock-yard/operations');
  if (yard) layers.push('../dock-yard/yard-staging');
  for (const name of layers) {
    await pg.exec(require('node:fs').readFileSync(require('node:path').join(__dirname,'../staging/wms/'+name+'.sql'),'utf8'));
  }
  const pool={connect:async()=>pool,release(){},end:()=>pg.close(),query:async(sql,args)=>{
    if (!args && sql.trim().replace(/;$/,'').includes(';')) return (await pg.exec(sql)).at(-1);
    const result = await pg.query(sql,args);
    return {...result,rowCount:result.affectedRows || result.rows.length};
  }};
  return pool;
}

async function database() {
  if ((operations||yard) && !native) throw Error('Dock operational ACL proof requires native synthetic PostgreSQL');
  if (!native) return memoryPool();
  const socket=process.env.WMS_TEST_SOCKET;
  assert.match(socket,/^\/tmp\/oxsteed-wms\.[a-zA-Z0-9]+$/);
  const {Pool}=require('pg');
  return new Pool({host:socket,port:5432,user:'synthetic',database:'postgres',max:4});
}

function inject(name,exports) {
  const filename=require.resolve(name);
  require.cache[filename]={id:filename,filename,loaded:true,exports};
}
inject('../utils/logger',new Proxy({},{get:()=>()=>{}}));
inject('../db',{query:()=>{throw Error('unexpected default pool');}});

const tuesday='2040-03-13';
const plan=()=>({kind:'publish',requestId:id(),revision:0,zone:'America/New_York',first:'2040-01-01',until:'2041-01-01',
  concurrent:2,labor:3,
  doors:[{code:'A',capabilities:['ambient','liftgate']},{code:'B',capabilities:['ambient']},{code:'C',capabilities:['ambient']}],
  loads:[{code:'LIGHT',flow:'inbound',minutes:30,lead:15,workers:1,needs:['ambient']},
    {code:'HEAVY',flow:'inbound',minutes:60,lead:60,workers:2,needs:['ambient']},
    {code:'LIFT',flow:'outbound',minutes:30,lead:15,workers:1,needs:['liftgate']}],
  hours:[1,2,3,4,5,7].map(weekday=>({weekday,opens:weekday===7?0:480,closes:weekday===7?300:1080})),
  blackouts:[{door:'B',start:'2040-03-13T16:00:00.000Z',end:'2040-03-13T17:00:00.000Z'},
    {door:null,start:'2040-03-13T18:00:00.000Z',end:'2040-03-13T19:00:00.000Z'}]});

async function fixture(pool) {
  const q=async(sql,params)=>(await pool.query(sql,params)).rows;
  const [tenant,second,client,other,site,foreign,operator,carrier,rival,neighbor,owner,staff,delivery,alternate,outside]=
    Array.from({length:15},id);
  await q("INSERT INTO users(id,country) VALUES($1,'US'),($2,'US'),($3,'US'),($4,'US'),($5,'US')",
    [operator,carrier,rival,neighbor,owner]);
  await q(`INSERT INTO businesses(id,user_id,business_name) VALUES (1,$1,'Operator'),(2,$2,'Owner'),
    (3,$3,'Carrier One'),(4,$4,'Carrier Two'),(5,$5,'Other carrier'),(6,$5,'Other operator'),(7,$5,'Other merchant')`,
  [operator,owner,carrier,rival,neighbor]);
  await q("INSERT INTO warehouses(id,name,code,country) VALUES(1,'Site A','WH1','US'),(2,'Site B','WH2','US')");
  await q('INSERT INTO wms_tenants(id,operator_business_id) VALUES ($1,1),($2,6)',[tenant,second]);
  await q(`INSERT INTO wms_clients(id,tenant_id,owner_kind,business_id)
    VALUES($1,$2,'merchant',2),($3,$4,'merchant',7)`,[client,tenant,other,second]);
  await q('INSERT INTO wms_custodies(id,tenant_id,client_id,warehouse_id) VALUES($1,$2,$3,1),($4,$5,$6,1)',
    [site,tenant,client,foreign,second,other]);
  await q('INSERT INTO wms_assignments(custody_id,user_id,can_configure) VALUES($1,$2,true)',[site,operator]);
  await q(`INSERT INTO dock_grants(id,custody_id,warehouse_id,user_id,mode,carrier_business_id,can_setup,active) VALUES
    ($1,$2,1,$3,'operator',NULL,true,true),($4,$2,1,$5,'carrier',3,false,true),
    ($6,$2,1,$7,'carrier',4,false,true),($8,$9,1,$10,'carrier',5,false,true)`,
  [staff,site,operator,delivery,carrier,alternate,rival,outside,foreign,neighbor]);
  // Explicit synthetic facility-wide publication entitlement, separate from custody setup.
  await q('INSERT INTO dock_facility_plan_grants(grant_id,custody_id,warehouse_id,actor_id,active) VALUES($1,$2,1,$3,true)',[staff,site,operator]);
  await q(`CREATE ROLE dock_runtime_test NOLOGIN;
    GRANT USAGE ON SCHEMA public TO dock_runtime_test;
    GRANT EXECUTE ON FUNCTION dock_list(uuid,text,text),dock_board(uuid,text,text,uuid,date),
      dock_availability(uuid,text,text,uuid,date,text,uuid,uuid),dock_execute(uuid,text,text,uuid,jsonb) TO dock_runtime_test`);
  if (gate) await q('GRANT EXECUTE ON FUNCTION dock_record_arrival(uuid,text,text,uuid,uuid,uuid,uuid) TO dock_runtime_test');
  if (operations) await q(`CREATE ROLE dock_ops_reader_test LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
    CREATE ROLE dock_ops_writer_test LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
    GRANT USAGE ON SCHEMA public TO dock_ops_reader_test,dock_ops_writer_test;
    GRANT EXECUTE ON FUNCTION dock_operation_summary(uuid,text,text,uuid,uuid) TO dock_ops_reader_test;
    GRANT EXECUTE ON FUNCTION dock_record_operation(uuid,text,text,uuid,uuid,uuid,uuid,uuid,text,text)
      TO dock_ops_writer_test`);
  if (yard) await q(`CREATE ROLE dock_yard_reader_test LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
    CREATE ROLE dock_yard_writer_test LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
    GRANT USAGE ON SCHEMA public TO dock_yard_reader_test,dock_yard_writer_test;
    GRANT EXECUTE ON FUNCTION dock_yard_summary(uuid,text,text,uuid,uuid) TO dock_yard_reader_test;
    GRANT EXECUTE ON FUNCTION dock_record_yard(uuid,text,text,uuid,uuid,uuid,uuid,uuid,text,text) TO dock_yard_writer_test`);
  const restricted=role=>({async connect(){
    const db=await pool.connect();
    return {release:()=>db.release(),query:async(sql,params)=>{
      const result=await db.query(sql,params);
      if (sql==='BEGIN') await db.query('SET LOCAL ROLE '+role);
      return result;
    }};
  }});
  const runtime=restricted('dock_runtime_test');
  // Actual isolated LOGINs, not owner sessions with SET ROLE. The native
  // harness creates a temporary socket-only trust-auth cluster.
  const operationPool=user=>new (require('pg').Pool)({host:process.env.WMS_TEST_SOCKET,port:5432,user,database:'postgres',max:3});
  const operationReadPool=operations?operationPool('dock_ops_reader_test'):null;
  const operationWritePool=operations?operationPool('dock_ops_writer_test'):null;
  const yardReadPool=yard?operationPool('dock_yard_reader_test'):null;
  const yardWritePool=yard?operationPool('dock_yard_writer_test'):null;
  const schedule=require('../services/dockScheduling');
  function bind(userId,grant,mode='carrier') {
    const actor={userId,country:'US',mode};
    return {actor,grant,
      list:()=>schedule.listGrants(runtime,actor),
      board:day=>schedule.board(runtime,actor,grant,{day}),
      slots:async(day,load='LIGHT',appointmentId=null,windowId=null)=>
        (await schedule.slots(runtime,actor,grant,{day,load,appointmentId,windowId})).slots,
      run:body=>schedule.execute(runtime,actor,grant,body)};
  }
  return {q,site,owner,foreign,operator,runtime,operationReadPool,operationWritePool,yardReadPool,yardWritePool,staff:bind(operator,staff,'operator'),one:bind(carrier,delivery),
    two:bind(rival,alternate),other:bind(neighbor,outside)};
}
module.exports={database,fixture,plan,id,tuesday,native,inject};
