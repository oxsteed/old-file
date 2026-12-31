'use strict';
const {Pool}=require('pg');
const {describeDatabaseTarget,buildDatabaseConnectionConfig}=require('../utils/databaseConfig');
const {assertHubOperationsEnabled}=require('./hubOperationsGate');
const roles='oxsteed_hub_commerce';
let source,configured;
const read=['geography_columns','geometry_columns','spatial_ref_sys','wms_custodies','wms_clients','wms_policies','wms_dispatch_grants','wms_custody_items','wms_commerce_bindings','wms_commerce_offers','wms_commerce_order_holds','wms_commerce_qa_stock','wms_out_status','wms_out_orders','wms_out_lines','wms_out_steps','wms_pick_tasks','wms_waves','wms_operations','wms_line_balances','wms_out_stock','wms_dispatch_candidates','wms_next_pick','wms_bins','wms_lpns','wms_receipt_lines','wms_movements','wms_portal_scopes'];
const append=['wms_commerce_bindings','wms_commerce_offers','wms_commerce_order_holds','wms_operations','wms_out_orders','wms_out_lines','wms_out_steps','wms_pick_tasks','wms_waves','wms_movements'];
const execute=['wms_lock_commerce_merchant(uuid,uuid,text,integer,uuid)','wms_lock_commerce_denom(uuid,uuid,text,integer,uuid)','wms_lock_commerce_hold(uuid,uuid,text)','wms_lock_scope(uuid,text,uuid)','wms_lock_variant(integer,uuid)','wms_lock_dispatch(uuid,uuid)','hub_marketplace_dispatch_permitted(uuid,uuid,uuid,text)','hub_marketplace_task_permitted(uuid,uuid,uuid,text)'];
const columns={business_products:['id','business_id','is_active','deleted_at'],business_product_variants:['id','product_id']};
function unavailable(){return Object.assign(Error('Hub Commerce unavailable'),{status:503,code:'hub_commerce_pending'});}
async function connect(){
 assertHubOperationsEnabled();
 if(process.env.OXSTEED_HUB_COMMERCE_ENABLED!=='true')throw unavailable();
 let client;
 try{
 const raw=process.env.HUB_COMMERCE_DATABASE_URL,url=new URL(raw),target=describeDatabaseTarget(raw),primary=describeDatabaseTarget(process.env.DATABASE_URL);
 if(target.user!==roles||target.user===primary.user||target.host!==primary.host||target.port!==primary.port||target.database!==primary.database||[...url.searchParams.keys()].some(k=>k!=='sslmode'))throw unavailable();
 if(configured&&configured!==raw)throw unavailable();
 if(!source){configured=raw;source=new Pool({...buildDatabaseConnectionConfig(raw,process.env.NODE_ENV,process.env),options:'-c search_path=pg_catalog,public,pg_temp',max:3,connectionTimeoutMillis:5000,statement_timeout:20000,lock_timeout:5000});source.on('error',()=>require('../utils/logger').warn('Hub Commerce DB interrupted'));}
 client=await source.connect();
 const {rows}=await client.query(`SELECT current_user=$1 AND session_user=$1 AND current_database()=$2 AND rolcanlogin
  AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolbypassrls OR rolreplication OR rolinherit)
  AND NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r.oid)
  AND NOT has_schema_privilege(r.oid,'public','CREATE')
  AND NOT has_database_privilege(r.oid,current_database(),'CREATE')
  AND NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relowner=r.oid)
  AND NOT EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proowner=r.oid)
  AND NOT EXISTS(SELECT 1 FROM unnest($3::text[]) x(name) WHERE to_regclass('public.'||x.name) IS NULL OR NOT has_table_privilege(r.oid,to_regclass('public.'||x.name),'SELECT'))
  AND NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f') AND NOT c.relname=ANY($3::text[]) AND NOT ($6::jsonb ? c.relname) AND has_any_column_privilege(r.oid,c.oid,'SELECT'))
  AND NOT EXISTS(SELECT 1 FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND a.attnum>0 AND NOT a.attisdropped AND ($6::jsonb ? c.relname) AND has_column_privilege(r.oid,c.oid,a.attnum,'SELECT') AND NOT coalesce(($6::jsonb->c.relname) ? a.attname,false))
  AND NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f') AND (has_table_privilege(r.oid,c.oid,'DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_any_column_privilege(r.oid,c.oid,'UPDATE') OR (NOT c.relname=ANY($4::text[]) AND has_any_column_privilege(r.oid,c.oid,'INSERT'))))
  AND NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='S' AND c.relname<>'wms_movements_seq_seq' AND CASE WHEN c.relkind='S' THEN has_sequence_privilege(r.oid,c.oid,'USAGE,SELECT,UPDATE') ELSE false END)
  AND NOT EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.prosecdef AND has_function_privilege(r.oid,p.oid,'EXECUTE') AND NOT EXISTS(SELECT 1 FROM unnest($5::text[]) x(sig) WHERE p.oid=to_regprocedure('public.'||x.sig)))
  AS ready FROM pg_roles r WHERE rolname=current_user`,[roles,target.database,read,append,execute,JSON.stringify(columns)]);
 if(rows[0]?.ready!==true)throw unavailable();
 return client;
 }catch(e){client?.release(true);throw unavailable();}
}
module.exports={connect,async close(){if(source)await source.end();source=undefined;configured=undefined;}};
