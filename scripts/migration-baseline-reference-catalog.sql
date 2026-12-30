-- Synthetic hosted fixture only. Schema/catalog metadata, no credentials.
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=pg_catalog;
SELECT jsonb_build_object(
 'serverVersion',current_setting('server_version'),
 'serverVersionNum',current_setting('server_version_num'),
 'encoding',current_setting('server_encoding'),
 -- PostgreSQL 16 exposes per-database locale via pg_database rather than GUCs.
 'collation',(SELECT datcollate FROM pg_database WHERE datname=current_database()),
 'ctype',(SELECT datctype FROM pg_database WHERE datname=current_database()),
 'extensions',coalesce((SELECT jsonb_agg(jsonb_build_object('name',e.extname,'version',e.extversion,'schema',n.nspname) ORDER BY e.extname) FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace),'[]'::jsonb),
 'roles',coalesce((SELECT jsonb_agg(jsonb_build_object('name',rolname,'super',rolsuper,'inherit',rolinherit,'createRole',rolcreaterole,'createDb',rolcreatedb,'login',rolcanlogin,'replication',rolreplication,'bypassRls',rolbypassrls) ORDER BY rolname) FROM pg_roles WHERE rolname !~ '^pg_'),'[]'::jsonb),
 'memberships',coalesce((SELECT jsonb_agg(jsonb_build_object('role',r.rolname,'member',m.rolname,'grantor',g.rolname,'admin',a.admin_option,'inherit',a.inherit_option,'set',a.set_option) ORDER BY r.rolname,m.rolname,g.rolname) FROM pg_auth_members a JOIN pg_roles r ON r.oid=a.roleid JOIN pg_roles m ON m.oid=a.member JOIN pg_roles g ON g.oid=a.grantor),'[]'::jsonb),
 'databaseAcl',(SELECT coalesce(datacl,acldefault('d',datdba))::text FROM pg_database WHERE datname=current_database()),
 'defaultAcls',coalesce((SELECT jsonb_agg(jsonb_build_object('role',r.rolname,'schema',n.nspname,'type',d.defaclobjtype,'acl',d.defaclacl::text) ORDER BY r.rolname,n.nspname NULLS FIRST,d.defaclobjtype) FROM pg_default_acl d JOIN pg_roles r ON r.oid=d.defaclrole LEFT JOIN pg_namespace n ON n.oid=d.defaclnamespace),'[]'::jsonb)
);
COMMIT;
