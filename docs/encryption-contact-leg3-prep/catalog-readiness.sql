-- REVIEW ONLY. Not a migration, no row/contact reads, no live execution by agents.
-- Owner runs separately against approved verified deployment; inspect every
-- returned dependency and every externally granted role. A zero result alone
-- is NOT proof (dynamic SQL and external clients are not in pg_depend).
WITH target AS (
  SELECT a.attrelid, a.attnum, a.attname FROM pg_catalog.pg_attribute a
  WHERE a.attrelid='public.users'::regclass
    AND a.attname IN ('email','phone') AND a.attnum>0 AND NOT a.attisdropped
)
SELECT target.attname AS column_name,
       pg_catalog.pg_describe_object(d.classid,d.objid,d.objsubid) AS dependent,
       d.deptype AS dependency_kind
  FROM target JOIN pg_catalog.pg_depend d
    ON d.refclassid='pg_catalog.pg_class'::regclass AND d.refobjid=target.attrelid
   AND d.refobjsubid=target.attnum
 ORDER BY column_name, dependent, dependency_kind;

-- Whole-row dependencies can hide SELECT * or rowtype consumers.
SELECT pg_catalog.pg_describe_object(d.classid,d.objid,d.objsubid) AS dependent,
       d.deptype AS dependency_kind
  FROM pg_catalog.pg_depend d
 WHERE d.refclassid='pg_catalog.pg_class'::regclass
   AND d.refobjid='public.users'::regclass AND d.refobjsubid=0
 ORDER BY dependent, dependency_kind;

-- Enumerate actual table triggers, including non-column-specific triggers
-- whose function body can inspect NEW/OLD contact. Source is not returned.
SELECT t.tgname, t.tgenabled, t.tgisinternal,
       n.nspname AS function_schema,p.proname AS function_name,
       pg_catalog.pg_get_function_identity_arguments(p.oid) AS arguments
 FROM pg_catalog.pg_trigger t
 JOIN pg_catalog.pg_proc p ON p.oid=t.tgfoid
 JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
 WHERE t.tgrelid='public.users'::regclass
 ORDER BY t.tgname;

-- All non-system function/procedure candidates, including body-only SQL and
-- PL/pgSQL dependencies not represented in pg_depend. These are *candidates*;
-- owner inspects function definitions locally, never exports contact data.
SELECT n.nspname AS routine_schema,p.proname AS routine_name,p.prokind,
       pg_catalog.pg_get_function_identity_arguments(p.oid) AS arguments,
       pg_catalog.pg_get_userbyid(p.proowner) AS owner_name,
       p.prosecdef AS security_definer, p.proacl AS explicit_acl
 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname NOT IN ('pg_catalog','information_schema')
   AND (p.proname IN ('register_user','require_email_verification','users_country_confirmation','derive_users_internal_system_classification')
     OR (p.prosrc ~* '\m(users|new|old)\M' AND p.prosrc ~* '\m(email|phone)\M'))
 ORDER BY routine_schema,routine_name,arguments;

-- Actual constraints/index predicates, publication and policy metadata.
SELECT c.conname, c.contype, pg_catalog.pg_get_constraintdef(c.oid,TRUE) AS definition
 FROM pg_catalog.pg_constraint c WHERE c.conrelid='public.users'::regclass OR c.confrelid='public.users'::regclass
 ORDER BY c.conname;
SELECT i.indexrelid::regclass AS index_name,i.indisunique,i.indisvalid,
       pg_catalog.pg_get_indexdef(i.indexrelid) AS definition
 FROM pg_catalog.pg_index i WHERE i.indrelid='public.users'::regclass ORDER BY index_name;
SELECT schemaname,tablename,policyname,roles,cmd,qual,with_check
 FROM pg_catalog.pg_policies WHERE schemaname='public' AND tablename='users';
SELECT pubname,schemaname,tablename,attnames,rowfilter
 FROM pg_catalog.pg_publication_tables WHERE schemaname='public' AND tablename='users';

-- Exact column inventory/constraints, table/view ACLs and column grants.
SELECT a.attname,a.attnotnull,a.attacl
 FROM pg_catalog.pg_attribute a WHERE a.attrelid='public.users'::regclass
   AND a.attname IN ('email','phone','email_encrypted','phone_encrypted','email_blind_index','phone_blind_index','is_internal_contact_domain','contact_phone_us_shape')
   AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attname;
SELECT n.nspname,c.relname,c.relkind,pg_catalog.pg_get_userbyid(c.relowner) AS owner_name,c.relacl
 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public' AND c.relname IN ('users','user_effective_tier');
