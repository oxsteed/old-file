'use strict';
const {Pool}=require('pg');
const {describeDatabaseTarget,buildDatabaseConnectionConfig}=require('../utils/databaseConfig');
const {assertHubOperationsEnabled}=require('./hubOperationsGate');
const ops=require('./dockOperations'),yard=require('./dockYard');
const staged=require('../staging/dock-yard/router');
const entries=[
 ['HUB_DOCK_DATABASE_URL','oxsteed_hub_dock_schedule'],
 ['HUB_DOCK_OPERATIONS_READ_DATABASE_URL','oxsteed_hub_dock_ops_read'],
 ['HUB_DOCK_OPERATIONS_WRITE_DATABASE_URL','oxsteed_hub_dock_ops_write'],
 ['HUB_DOCK_YARD_READ_DATABASE_URL','oxsteed_hub_dock_yard_read'],
 ['HUB_DOCK_YARD_WRITE_DATABASE_URL','oxsteed_hub_dock_yard_write']
];
const scheduleRoutines=['dock_list(uuid,text,text)','dock_board(uuid,text,text,uuid,date)','dock_availability(uuid,text,text,uuid,date,text,uuid,uuid)','dock_execute(uuid,text,text,uuid,jsonb)','dock_record_arrival(uuid,text,text,uuid,uuid,uuid,uuid)'];
const refused=()=>Object.assign(Error('Dock restricted operational runtime unavailable'),{status:503,code:'dock_unavailable'});
async function scheduleProof(client,d){
 const {rows:[r]}=await client.query(`SELECT current_user=$1 AND current_user=session_user AND current_database()=$2
 AND r.rolcanlogin AND NOT(r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls OR r.rolinherit)
 AND NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r.oid)
 AND NOT has_schema_privilege(r.oid,'public','CREATE') AND NOT has_database_privilege(r.oid,current_database(),'CREATE')
 AND NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'
 AND ((c.relkind IN ('r','p','v','m','f') AND (has_table_privilege(r.oid,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_any_column_privilege(r.oid,c.oid,'INSERT,UPDATE,REFERENCES') OR (has_any_column_privilege(r.oid,c.oid,'SELECT') AND NOT(c.relname IN ('geography_columns','geometry_columns','spatial_ref_sys') AND EXISTS(SELECT 1 FROM pg_depend d JOIN pg_extension e ON e.oid=d.refobjid WHERE d.classid='pg_class'::regclass AND d.objid=c.oid AND d.refclassid='pg_extension'::regclass AND d.deptype='e' AND e.extname='postgis'))))) OR (CASE WHEN c.relkind='S' THEN has_sequence_privilege(r.oid,c.oid,'USAGE,SELECT,UPDATE') ELSE false END)))
 AND NOT EXISTS(SELECT 1 FROM unnest($3::text[]) x(sig) WHERE to_regprocedure('public.'||x.sig) IS NULL OR NOT has_function_privilege(r.oid,to_regprocedure('public.'||x.sig),'EXECUTE') OR has_function_privilege(r.oid,to_regprocedure('public.'||x.sig),'EXECUTE WITH GRANT OPTION'))
 AND NOT EXISTS(SELECT 1 FROM pg_proc f JOIN pg_namespace n ON n.oid=f.pronamespace WHERE n.nspname='public' AND (f.prosecdef OR f.proname LIKE 'dock_%' OR f.proname LIKE 'wms_%') AND f.prorettype NOT IN ('trigger'::regtype,'event_trigger'::regtype)
 AND (pg_has_role(r.oid,f.proowner,'MEMBER') OR has_function_privilege(r.oid,f.oid,'EXECUTE')) AND NOT EXISTS(SELECT 1 FROM unnest($3::text[]) x(sig) WHERE f.oid=to_regprocedure('public.'||x.sig)))
 AS ready FROM pg_roles r WHERE r.rolname=current_user`,[d.user,d.database,scheduleRoutines]);
 if(r?.ready!==true)throw refused();
}
function runtime(env=process.env,PoolClass=Pool){
 let ready=null,activeConfig=null;
 async function build(urls){
  const app=describeDatabaseTarget(env.DATABASE_URL);
  const targets=urls.map((url,i)=>{const u=new URL(url),d=describeDatabaseTarget(url);
   if([...u.searchParams.keys()].some(k=>k!=='sslmode')||d.user!==entries[i][1]||d.user===app.user||d.host!==app.host||d.port!==app.port||d.database!==app.database||d.database==='(default)')throw refused();return d;});
  const pools=urls.map(url=>new PoolClass({...buildDatabaseConnectionConfig(url,env.NODE_ENV,env),max:2,options:'-c search_path=pg_catalog,public,pg_temp',connectionTimeoutMillis:5000,statement_timeout:20000,lock_timeout:5000}));
  try{
   const [schedule,operationReadPool,operationWritePool,yardReadPool,yardWritePool]=pools;
   const guarded={async connect(){const db=await schedule.connect();try{await scheduleProof(db,targets[0]);return db;}catch(e){db.release(true);throw e;}}};
   const db=await guarded.connect();db.release();
   const o=await ops.verifyOperationPools(operationReadPool,operationWritePool),y=await yard.verifyYardPools(yardReadPool,yardWritePool);
   if(o.readRole!==targets[1].user||o.writeRole!==targets[2].user||y.readRole!==targets[3].user||y.writeRole!==targets[4].user)throw refused();
   return staged(guarded,{includeGate:true,includeOperations:true,includeYard:true,operationReadPool,operationWritePool,yardReadPool,yardWritePool});
  }catch(e){await Promise.allSettled(pools.map(p=>p.end()));throw e;}
 }
 return async(req,res,next)=>{
  try{assertHubOperationsEnabled(env);const urls=entries.map(([key])=>env[key]);const fingerprint=JSON.stringify(urls);
   if(activeConfig&&fingerprint!==activeConfig)throw refused();
   if(!ready){activeConfig=fingerprint;ready=build(urls).catch(err=>{ready=null;activeConfig=null;throw err;});}
   const router=await ready;return router(req,res,next);
  }catch(e){return res.status(503).json({code:'dock_unavailable'});}
 };
}
module.exports={runtime,entries,scheduleRoutines,scheduleProof};
