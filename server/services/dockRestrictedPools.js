'use strict';
const {withTransaction}=require('../utils/transaction');
const {fail}=require('./warehouseCustodyInput');

// Each domain gets its own proof and routine allowlist. A role with any
// other callable Dock/WMS routine is never accepted by either verifier.
function createDockRestrictedPools(writeRoutine,readRoutine,probeName) {
  const proofs=new WeakMap();
  const pairs=new WeakMap();

  // Check effective privileges, including inherited/PUBLIC privileges and
  // memberships, on the very connection that will execute a routine. The
  // router must additionally verify two independent LOGIN pools together.
  async function roleProof(db,mode) {
    const {rows}=await db.query(`WITH role_info AS (SELECT * FROM pg_roles WHERE rolname=current_user),
      routines AS (SELECT p.oid,p.proowner,p.prorettype FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
        WHERE n.nspname='public' AND (left(p.proname,5)='dock_' OR left(p.proname,4)='wms_')),
      current_db AS (SELECT oid FROM pg_database WHERE datname=current_database()),
      domain_data AS MATERIALIZED (SELECT c.oid,(c.relname IN ('geography_columns','geometry_columns','spatial_ref_sys') AND EXISTS(SELECT 1 FROM pg_depend d JOIN pg_extension e ON e.oid=d.refobjid WHERE d.classid='pg_class'::regclass AND d.objid=c.oid AND d.refclassid='pg_extension'::regclass AND d.deptype='e' AND e.extname='postgis')) AS extension_read_only FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f')),
      domain_sequences AS MATERIALIZED (SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND c.relkind='S')
      SELECT r.rolname::text AS role_name,session_user::text AS session_name,
        current_database()::text AS database_name,(SELECT oid::text FROM current_db) AS database_oid,
        extract(epoch FROM pg_postmaster_start_time())::text AS server_epoch,
        r.rolcanlogin AS login,r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR
          r.rolbypassrls OR r.rolinherit AS broad_role,
        EXISTS (SELECT 1 FROM pg_auth_members m WHERE m.member=r.oid) AS memberships,
        EXISTS (SELECT 1 FROM routines p WHERE pg_has_role(r.oid,p.proowner,'MEMBER')) AS owner_member,
        has_function_privilege(r.oid,to_regprocedure($1),'EXECUTE') AS can_write,
        has_function_privilege(r.oid,to_regprocedure($2),'EXECUTE') AS can_read,
        has_function_privilege(r.oid,to_regprocedure($1),'EXECUTE WITH GRANT OPTION') OR
          has_function_privilege(r.oid,to_regprocedure($2),'EXECUTE WITH GRANT OPTION') AS grant_option,
        EXISTS (SELECT 1 FROM routines p WHERE p.oid NOT IN (to_regprocedure($1),to_regprocedure($2))
          AND p.prorettype NOT IN ('trigger'::regtype,'event_trigger'::regtype)
          AND has_function_privilege(r.oid,p.oid,'EXECUTE')) AS other_domain_routine,
        has_schema_privilege(r.oid,'public','CREATE') OR has_database_privilege(r.oid,current_database(),'CREATE') AS can_create,
        EXISTS (SELECT 1 FROM domain_data c WHERE
          (NOT c.extension_read_only AND has_any_column_privilege(r.oid,c.oid,'SELECT')) OR
          has_table_privilege(r.oid,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR
          has_any_column_privilege(r.oid,c.oid,'INSERT,UPDATE,REFERENCES')) AS direct_data,
        EXISTS (SELECT 1 FROM domain_sequences c WHERE has_sequence_privilege(r.oid,c.oid,'USAGE,SELECT,UPDATE')) AS direct_sequence
      FROM role_info r`,[writeRoutine,readRoutine]);
    const row=rows[0];
    if (rows.length!==1 || row.role_name!==row.session_name || !row.login ||
        ['broad_role','memberships','owner_member','grant_option','other_domain_routine','can_create','direct_data','direct_sequence']
          .some(key=>row[key]!==false) || row.can_write!==(mode==='write') || row.can_read!==(mode==='read'))
      fail('dock_role_unavailable',503);
    return {mode,role:row.role_name,database:row.database_name,oid:row.database_oid,epoch:row.server_epoch};
  }
  const isPool=pool=>typeof pool?.connect==='function';
  const dbKey=proof=>JSON.stringify([proof.database,proof.oid,proof.epoch]);
  async function verifyPools(readPool,writePool) {
    if (!isPool(readPool)||!isPool(writePool)||readPool===writePool) fail('dock_role_unavailable',503);
    // Failed re-verification must not leave stale readiness for either pool.
    proofs.delete(readPool);proofs.delete(writePool);pairs.delete(readPool);pairs.delete(writePool);
    const check=(pool,mode)=>withTransaction(pool,async db=>{
      await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      await db.query('SET LOCAL search_path TO pg_catalog,public,pg_temp');
      return roleProof(db,mode);
    },probeName);
    const read=await check(readPool,'read');
    const write=await check(writePool,'write');
    if (read.role===write.role||dbKey(read)!==dbKey(write)) fail('dock_role_unavailable',503);
    proofs.set(readPool,read);proofs.set(writePool,write);pairs.set(readPool,writePool);
    return {readRole:read.role,writeRole:write.role,database:read.database};
  }
  function verifiedPools(readPool,writePool) {
    return pairs.get(readPool)===writePool && proofs.get(readPool)?.mode==='read' && proofs.get(writePool)?.mode==='write';
  }
  async function requireCurrentRole(db,pool,mode,expectedDatabase) {
    const proof=proofs.get(pool);
    if (proof?.mode!==mode || (expectedDatabase!=null&&dbKey(proof)!==expectedDatabase)) fail('dock_role_unavailable',503);
    try {
      const actual=await roleProof(db,mode);
      if (actual.role!==proof.role||dbKey(actual)!==dbKey(proof)) fail('dock_role_unavailable',503);
    } catch (error) {
      proofs.delete(pool);pairs.delete(pool);
      throw error;
    }
  }
  function verifiedDatabase(readPool,writePool) {
    return verifiedPools(readPool,writePool)?dbKey(proofs.get(readPool)):null;
  }
  return {verifyPools,verifiedPools,verifiedDatabase,requireCurrentRole};
}
module.exports={createDockRestrictedPools};
