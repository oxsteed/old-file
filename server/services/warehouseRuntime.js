'use strict';

const { Pool } = require('pg');
const { buildDatabaseConnectionConfig, describeDatabaseTarget } = require('../utils/databaseConfig');

const profiles = Object.freeze({
  operator: Object.freeze({ envKey: 'WMS_OPERATOR_DATABASE_URL', role: 'oxsteed_wms_operator',
    schema: ['wms_custodies', 'wms_assignments', 'wms_line_balances', 'wms_out_status', 'wms_inbound_windows'],
    read: ['wms_tenants','wms_clients','wms_custodies','wms_assignments','wms_policies','wms_zones','wms_bins',
      'wms_items','wms_uoms','wms_skus','wms_operations','wms_lpns','wms_receipt_lines','wms_movements','wms_outbox',
      'wms_asns','wms_asn_lines','wms_reconciliations','wms_counts','wms_observations','wms_count_cancellations',
      'wms_custody_items','wms_lpn_positions','wms_line_balances','wms_inventory_ledger','wms_asn_status','wms_count_status',
      'wms_dispatch_grants','wms_out_orders','wms_out_lines','wms_out_steps','wms_pick_tasks','wms_waves',
      'wms_dispatch_candidates','wms_out_stock','wms_out_status','wms_next_pick','wms_inbound_windows'],
    append: ['wms_policies','wms_zones','wms_bins','wms_items','wms_uoms','wms_skus','wms_operations','wms_lpns',
      'wms_receipt_lines','wms_movements','wms_asns','wms_asn_lines','wms_reconciliations','wms_counts','wms_observations',
      'wms_count_cancellations','wms_out_orders','wms_out_lines','wms_out_steps','wms_pick_tasks','wms_waves'],
    execute: ['wms_lock_scope(uuid,text,uuid)','wms_lock_variant(integer,uuid)','wms_lock_dispatch(uuid,uuid)'] }),
  client: Object.freeze({ envKey: 'WMS_CLIENT_DATABASE_URL', role: 'oxsteed_wms_client',
    schema: ['wms_portal_scopes','wms_out_status','wms_charge_history','wms_inbound_windows'],
    read: ['wms_portal_scopes','wms_line_balances','wms_custody_items','wms_out_status','wms_out_lines',
      'wms_lpns','wms_asns','wms_asn_status','wms_reconciliations','wms_inbound_windows','wms_charge_history'],
    append: ['wms_inbound_windows'], execute: ['wms_lock_portal(uuid,uuid,text)'] }),
});

// Checking readiness on the same checked-out session prevents a shared or
// privileged app connection from becoming an inadvertent WMS command principal.
// This is an additional fail-closed precondition, not a substitute for reviewing
// exact grants and role ownership before first activation.
const readiness = `
  SELECT current_user = $1 AND session_user = $1
    AND current_database() = $2
    AND r.rolcanlogin AND NOT (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR
      r.rolreplication OR r.rolbypassrls)
    AND NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE member=r.oid)
    AND NOT has_schema_privilege(r.oid,'public','CREATE')
    AND NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relowner=r.oid)
    AND NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.proowner=r.oid)
    AND EXISTS (SELECT 1 FROM pg_roles owner WHERE owner.rolname='oxsteed_wms_schema_owner'
      AND NOT (owner.rolcanlogin OR owner.rolsuper OR owner.rolcreatedb OR owner.rolcreaterole OR
        owner.rolreplication OR owner.rolbypassrls)
      AND NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE roleid=owner.oid OR member=owner.oid)
      AND NOT has_schema_privilege(owner.oid,'public','CREATE'))
    AND NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      JOIN pg_roles owner ON owner.oid=p.proowner
      WHERE n.nspname='public' AND left(p.proname,4)='wms_' AND p.prosecdef
        AND (owner.rolname<>'oxsteed_wms_schema_owner' OR NOT coalesce(p.proconfig @> ARRAY['search_path=pg_catalog, public, pg_temp'],false)))
    AND NOT EXISTS (SELECT 1 FROM unnest($3::text[]) t(name)
      WHERE to_regclass('public.'||t.name) IS NULL)
    AND NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relkind IN ('r','p')
      AND (has_any_column_privilege(r.oid,c.oid,'UPDATE,REFERENCES') OR has_table_privilege(r.oid,c.oid,'DELETE,TRUNCATE,TRIGGER')))
    AND NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relkind IN ('r','p')
      AND NOT c.relname=ANY($4::text[]) AND has_any_column_privilege(r.oid,c.oid,'INSERT'))
    AND NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m')
        AND c.relname NOT IN ('users','businesses','warehouses','business_products','business_product_variants',
          'geography_columns','geometry_columns','spatial_ref_sys')
        AND NOT c.relname=ANY($5::text[]) AND has_any_column_privilege(r.oid,c.oid,'SELECT'))
    AND NOT EXISTS (SELECT 1 FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid
      JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND a.attnum>0 AND NOT a.attisdropped
        AND c.relname IN ('users','businesses','warehouses','business_products','business_product_variants')
        AND has_column_privilege(r.oid,c.oid,a.attnum,'SELECT')
        AND NOT (r.rolname='oxsteed_wms_operator' AND CASE c.relname
          WHEN 'users' THEN a.attname IN ('id','country','is_active','deleted_at')
          WHEN 'businesses' THEN a.attname IN ('id','business_name','is_active','deleted_at')
          WHEN 'warehouses' THEN a.attname IN ('id','code','name','country','is_active','is_cold_storage')
          WHEN 'business_products' THEN a.attname IN ('id','business_id','name','is_active','deleted_at')
          WHEN 'business_product_variants' THEN a.attname IN ('id','product_id','variant_name')
          ELSE false END))
    AND NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.prosecdef AND has_function_privilege(r.oid,p.oid,'EXECUTE')
        AND NOT EXISTS (SELECT 1 FROM unnest($6::text[]) sig(value)
          WHERE p.oid=to_regprocedure('public.'||sig.value)))
    AND NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relkind='S'
        AND NOT (r.rolname='oxsteed_wms_operator' AND c.relname='wms_movements_seq_seq')
        AND CASE WHEN c.relkind='S' THEN has_sequence_privilege(r.oid,c.oid,'USAGE,SELECT,UPDATE') ELSE false END)
    AS ready FROM pg_roles r WHERE r.rolname=current_user`;

function pending() {
  return Object.assign(new Error('Warehouse operations are not available'), { status:503, code:'wms_pending' });
}

function createWarehouseRuntime(kind, env=process.env, PoolClass=Pool) {
  const profile=profiles[kind];
  if (!profile) throw new TypeError('Unknown warehouse runtime profile');
  let pool;
  let poolConfig;
  const enabled=()=>env.WMS_RUNTIME_ENABLED==='true';
  function configuration() {
    if (!enabled()) throw pending();
    const url=env[profile.envKey];
    if (!url || !env.DATABASE_URL) throw pending();
    try {
      const parsed=new URL(url);
      // Pool role/search-path and TLS configuration are single-sourced.
      if ([...parsed.searchParams.keys()].some(key=>key!=='sslmode')) throw pending();
      const configured=describeDatabaseTarget(url);
      const primary=describeDatabaseTarget(env.DATABASE_URL);
      if (configured.user!==profile.role || configured.user===primary.user ||
        configured.host!==primary.host || configured.port!==primary.port ||
        configured.database!==primary.database || configured.database==='(default)') throw pending();
      return { database:configured.database,
        connection:buildDatabaseConnectionConfig(url,env.NODE_ENV,env) };
    } catch (_) { throw pending(); }
  }

  async function connect() {
    const config=configuration();
    let client;
    try {
      if (poolConfig && poolConfig!==config.connection.connectionString) throw pending();
      if (!pool) {
        poolConfig=config.connection.connectionString;
        pool=new PoolClass({ ...config.connection, max:3, idleTimeoutMillis:30000,
        connectionTimeoutMillis:5000, statement_timeout:30000, lock_timeout:10000,
        idle_in_transaction_session_timeout:60000, application_name:'oxsteed-wms-'+kind,
        options:'-c search_path=pg_catalog,public,pg_temp' });
        const logPoolError=()=>require('../utils/logger').warn('Warehouse database connection interrupted',{kind});
        // Both idle and checked-out connections need an error listener.
        pool.on('error',logPoolError);
        pool.on('acquire',client=>client.on('error',logPoolError));
        pool.on('release',(_err,client)=>client.removeListener('error',logPoolError));
      }
      client=await pool.connect();
      const proof=await client.query(readiness,[profile.role,config.database,profile.schema,profile.append,profile.read,profile.execute]);
      if (proof.rows[0]?.ready!==true) throw pending();
      return client;
    } catch (_) {
      if(client)client.release(true);
      throw pending();
    }
  }

  return {
    async close() { if(pool) await pool.end(); pool=undefined; poolConfig=undefined; },
    guard(req,res,next) {
      try { configuration(); return next(); }
      catch (_) { res.set('Cache-Control','private, no-store'); return res.status(503).json({code:'wms_pending'}); }
    },
    pool: {
      connect,
      async query(sql,args) {
        const client=await connect();
        try { return await client.query(sql,args); }
        finally { client.release(); }
      },
    },
  };
}

module.exports={createWarehouseRuntime};
