'use strict';
const {Pool}=require('pg');
const {describeDatabaseTarget,buildDatabaseConnectionConfig}=require('../utils/databaseConfig');
const AppError=require('../utils/appError');
const {assertHubOperationsEnabled}=require('./hubOperationsGate');
const {RECALL_IMPACT_ACTIVE}=require('./hubRecallService');
const {MIXED_RECEIPTS_ACTIVE}=require('./hubMixedReceiving');
const fail=()=>{throw new AppError('Hub operational runtime unavailable',503,'hub_runtime_unavailable');};
const baseRead=['hub_ops_sites','hub_ops_commands','hub_ops_intakes','hub_ops_batch_jobs','hub_ops_quality_dispositions','hub_ops_rental_funding','wms_custodies','wms_merchant_scopes','wms_portal_scopes','wms_assignments','wms_capacity_resources','wms_capacity_entitlements','wms_capacity_operator_grants','wms_capacity_reservations','wms_approved_capacity_rates','wms_rate_drafts','wms_assembly_grants','wms_assembly_bom_drafts','wms_assembly_bom_components','wms_assembly_bom_checks','wms_assembly_bom_approvals','wms_assembly_plans','wms_assembly_plan_inputs','wms_assembly_plan_seals','wms_assembly_issues','wms_assembly_issue_seals','wms_assembly_outputs','wms_assembly_quality_reviews','wms_assembly_quality_checks','wms_assembly_quality_seals','wms_assembly_quality_releases','wms_line_balances','wms_out_stock','wms_custody_items','wms_lpns','wms_bins','wms_asns','wms_asn_lines','wms_inbound_windows','wms_reconciliations','wms_movements','wms_policies','dock_arrivals','dock_active','dock_scopes','dock_invitations'];
const merchantAppend=['hub_ops_commands','hub_ops_batch_jobs','wms_capacity_reservations','wms_assembly_bom_drafts','wms_assembly_bom_components','wms_assembly_bom_checks','wms_assembly_plans','wms_assembly_plan_inputs','wms_assembly_plan_seals','wms_inbound_windows'];
const operatorAppend=[...(MIXED_RECEIPTS_ACTIVE?['hub_ops_mixed_receipts']:[]),'hub_ops_commands','hub_ops_intakes','hub_ops_quality_dispositions','wms_assembly_bom_approvals','wms_assembly_issues','wms_assembly_issue_seals','wms_assembly_outputs','wms_assembly_quality_reviews','wms_assembly_quality_checks','wms_assembly_quality_seals','wms_assembly_quality_releases','wms_operations','wms_lpns','wms_receipt_lines','wms_movements','wms_asns','wms_asn_lines','wms_reconciliations','dock_invitations'];
const baseExecute=['hub_ops_lock_site(uuid,uuid,text)','hub_ops_job_assignment(uuid,uuid,uuid,uuid,text)','wms_lock_assembly_bom(uuid,uuid,text,text,text)','wms_lock_assembly_sku(uuid,uuid)'];
const operatorColumns={users:['id','country','is_active','deleted_at'],businesses:['id','business_name','is_active','deleted_at'],warehouses:['id','code','name','country','is_active','is_cold_storage'],business_products:['id','business_id','name','is_active','deleted_at'],business_product_variants:['id','product_id','variant_name']};
const update={'wms_capacity_resources':['id'],'wms_capacity_entitlements':['custody_id'],'wms_capacity_operator_grants':['custody_id'],'wms_capacity_reservations':['status','updated_at','cancellation_reason']};
const profiles={merchant:{role:'oxsteed_hub_merchant',env:'HUB_MERCHANT_DATABASE_URL',read:baseRead,append:merchantAppend,execute:[...baseExecute,'hub_ops_jobs(uuid,uuid)','wms_lock_portal(uuid,uuid,text)','hub_meter_capacity_policy(uuid,uuid,uuid,timestamptz)','hub_rental_deposit_terms(uuid,uuid,uuid,uuid)','hub_rework_plan(uuid,uuid,uuid,uuid,uuid,uuid)','hub_rework_cancel(uuid,uuid,uuid,uuid)','hub_rework_list(uuid,uuid,text)'],update,sequence:[],columns:{}},
operator:{role:'oxsteed_hub_operator',env:'HUB_OPERATOR_DATABASE_URL',read:[...baseRead,...(MIXED_RECEIPTS_ACTIVE?['hub_ops_mixed_receipts']:[]),'wms_tenants','wms_clients','wms_zones','wms_items','wms_uoms','wms_skus','wms_operations','wms_receipt_lines','wms_lpn_positions','wms_asn_status','wms_outbox','wms_out_status','wms_dispatch_grants','wms_dispatch_candidates'],append:operatorAppend,execute:[...baseExecute,...(RECALL_IMPACT_ACTIVE?['hub_recall_impact(uuid,uuid,uuid,text)']:[]),'wms_lock_scope(uuid,text,uuid)','wms_lock_variant(integer,uuid)','wms_lock_dispatch(uuid,uuid)','wms_destinations(uuid,uuid,text,boolean)','hub_ops_receiving_at_dock(uuid,uuid,uuid)','hub_quality_disposition_decide(uuid,uuid,uuid,uuid,uuid,text,bigint)','hub_quality_disposition_execute(uuid,uuid,uuid,uuid,uuid,jsonb,boolean)','hub_quality_disposition_recheck(uuid,uuid,uuid,uuid,uuid,jsonb)','hub_quality_disposition_list(uuid,uuid)','hub_rework_execute(uuid,uuid,uuid,uuid,bigint,uuid,boolean)','hub_rework_list(uuid,uuid,text)'],update,sequence:['wms_movements_seq_seq'],columns:operatorColumns}};
function runtime(mode,env=process.env,PoolClass=Pool){
 const p=profiles[mode];if(!p)fail();let pool,target;
 function config(){
  assertHubOperationsEnabled(env);
  try{const url=env[p.env],u=new URL(url),d=describeDatabaseTarget(url),app=describeDatabaseTarget(env.DATABASE_URL);
    if([...u.searchParams.keys()].some(k=>k!=='sslmode')||d.user!==p.role||d.user===app.user||d.host!==app.host||d.port!==app.port||d.database!==app.database||d.database==='(default)')fail();
    return {url,d,connection:buildDatabaseConnectionConfig(url,env.NODE_ENV,env)};
  }catch{fail();}
 }
 async function connect(){
  const c=config();if(target&&target!==c.url)fail();
  if(!pool){target=c.url;pool=new PoolClass({...c.connection,max:3,options:'-c search_path=pg_catalog,public,pg_temp',connectionTimeoutMillis:5000,statement_timeout:20000,lock_timeout:5000});pool.on('error',()=>require('../utils/logger').warn('Hub operational DB interrupted'));}
  let client;
  try{client=await pool.connect();
   const {rows:[r]}=await client.query(`SELECT r.rolname=current_user AND current_user=session_user AND current_user=$1 AND current_database()=$2
     AND r.rolcanlogin AND NOT(r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls OR r.rolinherit)
     AND NOT EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r.oid)
     AND NOT has_schema_privilege(r.oid,'public','CREATE')
     AND NOT has_database_privilege(r.oid,current_database(),'CREATE')
     AND NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relowner=r.oid)
     AND NOT EXISTS(SELECT 1 FROM pg_proc f JOIN pg_namespace n ON n.oid=f.pronamespace WHERE n.nspname='public' AND f.proowner=r.oid)
     AND NOT EXISTS(SELECT 1 FROM unnest($3::text[]) x(name) WHERE to_regclass('public.'||x.name) IS NULL OR NOT has_table_privilege(r.oid,to_regclass('public.'||x.name),'SELECT'))
     AND NOT EXISTS(SELECT 1 FROM unnest($4::text[]) x(name) WHERE to_regclass('public.'||x.name) IS NULL OR NOT has_table_privilege(r.oid,to_regclass('public.'||x.name),'INSERT'))
     AND NOT EXISTS(SELECT 1 FROM unnest($7::text[]) x(sig) WHERE to_regprocedure('public.'||x.sig) IS NULL OR NOT has_function_privilege(r.oid,to_regprocedure('public.'||x.sig),'EXECUTE'))
     AND NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f')
       AND NOT c.relname=ANY($3::text[]) AND NOT ($8::jsonb ? c.relname)
       AND NOT(c.relname IN ('geography_columns','geometry_columns','spatial_ref_sys') AND EXISTS(SELECT 1 FROM pg_depend d JOIN pg_extension e ON e.oid=d.refobjid WHERE d.classid='pg_class'::regclass AND d.objid=c.oid AND d.refclassid='pg_extension'::regclass AND d.deptype='e' AND e.extname='postgis')) AND has_any_column_privilege(r.oid,c.oid,'SELECT'))
     AND NOT EXISTS(SELECT 1 FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND a.attnum>0 AND NOT a.attisdropped AND ($8::jsonb ? c.relname) AND has_column_privilege(r.oid,c.oid,a.attnum,'SELECT') AND NOT coalesce(($8::jsonb->c.relname) ? a.attname,false))
     AND NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f')
       AND (has_table_privilege(r.oid,c.oid,'DELETE,TRUNCATE,REFERENCES,TRIGGER') OR (NOT c.relname=ANY($4::text[]) AND has_any_column_privilege(r.oid,c.oid,'INSERT'))))
     AND NOT EXISTS(SELECT 1 FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace
       WHERE n.nspname='public' AND a.attnum>0 AND NOT a.attisdropped AND has_column_privilege(r.oid,c.oid,a.attnum,'UPDATE')
       AND NOT coalesce(($5::jsonb->c.relname) ? a.attname,false))
     AND NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND NOT c.relname=ANY($6::text[]) AND CASE WHEN c.relkind='S' THEN has_sequence_privilege(r.oid,c.oid,'USAGE,SELECT,UPDATE') ELSE false END)
     AND NOT EXISTS(SELECT 1 FROM pg_proc f JOIN pg_namespace n ON n.oid=f.pronamespace WHERE n.nspname='public' AND f.prosecdef AND has_function_privilege(r.oid,f.oid,'EXECUTE')
       AND NOT EXISTS(SELECT 1 FROM unnest($7::text[]) x(sig) WHERE f.oid=to_regprocedure('public.'||x.sig))) AS ready FROM pg_roles r WHERE r.rolname=current_user`,
     [p.role,c.d.database,p.read,p.append,JSON.stringify(p.update),p.sequence,p.execute,JSON.stringify(p.columns)]);
   if(r?.ready!==true)fail();return client;
  }catch{if(client)client.release(true);fail();}
 }
 return {connect,async query(sql,args){const client=await connect();try{return await client.query(sql,args);}finally{client.release();}},async close(){if(pool)await pool.end();}};
}
module.exports={runtime,profiles};
