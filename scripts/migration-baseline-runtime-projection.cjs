'use strict';
// Synthetic provisioner-owned, fixed no-argument read-only projection.
// Only count/hash/role metadata; no user data or SQL contents.
const J='oxsteed_baseline_control';
const identitySql=`jsonb_build_object('database',current_database(),'role','baseline_fixture_owner','data',current_setting('data_directory'),'system',(SELECT system_identifier::text FROM pg_catalog.pg_control_system()),'version',current_setting('server_version_num'))`;
const tableOwnerOnly=`(SELECT count(*) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='${J}' AND c.relkind='r' AND c.relowner=pg_catalog.to_regrole('baseline_fixture_owner'))=2 AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL pg_catalog.aclexplode(coalesce(c.relacl,pg_catalog.acldefault('r',c.relowner))) a WHERE n.nspname='${J}' AND c.relkind='r' AND a.grantee<>c.relowner)`;
const schemaOwnerOrAppUsage=`EXISTS(SELECT 1 FROM pg_catalog.pg_namespace n WHERE n.nspname='${J}' AND n.nspowner=pg_catalog.to_regrole('baseline_fixture_owner')) AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_namespace n CROSS JOIN LATERAL pg_catalog.aclexplode(coalesce(n.nspacl,pg_catalog.acldefault('n',n.nspowner))) a WHERE n.nspname='${J}' AND a.grantee<>n.nspowner AND NOT coalesce(a.grantee=pg_catalog.to_regrole('baseline_runtime_app') AND a.privilege_type='USAGE' AND NOT a.is_grantable,false))`;
const restrictedRoleProof=`EXISTS(SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname=session_user AND r.rolcanlogin AND NOT r.rolsuper AND NOT r.rolcreatedb AND NOT r.rolcreaterole AND NOT r.rolreplication AND NOT r.rolbypassrls AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member=r.oid))`;
const roleFences=`
 'legacyWriterConnectDenied',NOT pg_catalog.has_database_privilege('baseline_legacy_writer',current_database(),'CONNECT'),
 'runtimeAppJournalWriteDenied',NOT pg_catalog.has_schema_privilege(session_user,'${J}','CREATE') AND NOT pg_catalog.has_table_privilege(session_user,'${J}.epoch','SELECT,INSERT,UPDATE,DELETE,TRUNCATE') AND NOT pg_catalog.has_table_privilege(session_user,'${J}.unit','SELECT,INSERT,UPDATE,DELETE,TRUNCATE'),
 'runtimeAppSchemaCreateDenied',NOT pg_catalog.has_database_privilege(session_user,current_database(),'CREATE') AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_namespace n WHERE n.nspname NOT IN('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_temp_%' AND n.nspname NOT LIKE 'pg_toast%' AND pg_catalog.has_schema_privilege(session_user,n.oid,'CREATE')),
 'runtimeAppMigrationWriteDenied',NOT pg_catalog.has_table_privilege(session_user,'public._migrations','INSERT,UPDATE,DELETE,TRUNCATE')`;
const functionAcl=`EXISTS(SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='${J}' AND p.proname='runtime_readiness' AND p.pronargs=0 AND p.proowner=pg_catalog.to_regrole('baseline_fixture_owner') AND p.prosecdef AND p.proconfig=ARRAY['search_path=pg_catalog'] AND NOT EXISTS(SELECT 1 FROM pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner AND NOT (a.grantee=pg_catalog.to_regrole('baseline_runtime_app') AND a.privilege_type='EXECUTE' AND NOT a.is_grantable)))`;
const projectionSql=`CREATE FUNCTION ${J}.runtime_readiness() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $body$
 SELECT jsonb_build_object(
 'actualRestrictedRole',session_user,'actualRestrictedRoleProof',${restrictedRoleProof},'actualTargetIdentity',encode(sha256(convert_to((${identitySql})::text,'UTF8')),'hex'),
 'legacyLedgerPresent',pg_catalog.to_regclass('public._migrations') IS NOT NULL,
 'legacyRows',(SELECT coalesce(jsonb_agg(jsonb_build_object('filename',filename,'status',status,'checksum',checksum) ORDER BY filename),'[]'::jsonb) FROM public._migrations),
 'baselineJournalPresent',true,
 'journalHeader',(SELECT jsonb_build_object('epoch',epoch,'cutoffFilename',cutoff_filename,'historicalManifestSha256',historical_manifest_sha256,'authority',authority,'state',state,'manifestSha256',manifest_sha256,'operationId',operation_id,'targetIdentity',target_identity,'validationReceiptSha256',validation_receipt_sha256) FROM ${J}.epoch),
 'journalRows',(SELECT coalesce(jsonb_agg(jsonb_build_object('ordinal',ordinal,'unitId',unit_id,'sha256',sha256,'operationId',operation_id,'status',status) ORDER BY ordinal),'[]'::jsonb) FROM ${J}.unit),
 'userSchemaObjectCount',(SELECT count(*) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT IN('pg_catalog','information_schema','${J}') AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp_%'),
 'journalOwnerOnly',${tableOwnerOnly} AND ${schemaOwnerOrAppUsage},
 'journalProjectionExecuteOnly',${functionAcl} AND pg_catalog.has_function_privilege(session_user,'${J}.runtime_readiness()','EXECUTE') AND pg_catalog.has_schema_privilege(session_user,'${J}','USAGE'),
 ${roleFences})
 WHERE session_user='baseline_runtime_app'
$body$;
REVOKE ALL ON FUNCTION ${J}.runtime_readiness() FROM PUBLIC;
GRANT USAGE ON SCHEMA ${J} TO baseline_runtime_app;
GRANT EXECUTE ON FUNCTION ${J}.runtime_readiness() TO baseline_runtime_app;`;
module.exports={identitySql,tableOwnerOnly,schemaOwnerOrAppUsage,projectionSql};
