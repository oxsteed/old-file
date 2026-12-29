-- OWNER-REVIEWED PROVISIONING CANDIDATE ONLY. NOT A MIGRATION.
-- Apply after all five migrations and before provisioning runtime roles.
-- This role cannot log in, has no memberships, and receives only the
-- operational upstream columns needed by the fixed WMS views and routines.
-- PostgreSQL row locking requires UPDATE on at least one selected column;
-- only this inaccessible owner receives the narrowly scoped lock privilege.
BEGIN;
SET LOCAL search_path TO pg_catalog,public,pg_temp;
CREATE ROLE oxsteed_wms_schema_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
GRANT USAGE, CREATE ON SCHEMA public TO oxsteed_wms_schema_owner;
GRANT SELECT(id,country,is_active,deleted_at,role,totp_enabled), UPDATE(id) ON users TO oxsteed_wms_schema_owner;
GRANT SELECT(id,user_id,business_name,is_active,deleted_at), UPDATE(id) ON businesses TO oxsteed_wms_schema_owner;
GRANT SELECT(id,code,name,country,is_active,is_cold_storage), UPDATE(id) ON warehouses TO oxsteed_wms_schema_owner;
GRANT SELECT(id,business_id,name,is_active,deleted_at), UPDATE(id) ON business_products TO oxsteed_wms_schema_owner;
GRANT SELECT(id,product_id,variant_name), UPDATE(id) ON business_product_variants TO oxsteed_wms_schema_owner;
GRANT SELECT(id,version,country,currency,status,channel,effective_from,effective_to), UPDATE(id) ON pricing_rules TO oxsteed_wms_schema_owner;

DO $ownership$
DECLARE item record;
BEGIN
  FOR item IN SELECT c.relname,c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND left(c.relname,4)='wms_' AND c.relkind IN ('r','p','v','m')
    ORDER BY CASE WHEN c.relkind IN ('r','p') THEN 0 ELSE 1 END,c.relname
  LOOP
    EXECUTE format('ALTER %s public.%I OWNER TO oxsteed_wms_schema_owner',
      CASE item.relkind WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' ELSE 'TABLE' END,item.relname);
  END LOOP;
  -- Identity-owned sequences are transferred with their tables.
  FOR item IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND left(c.relname,4)='wms_' AND c.relkind='S'
      AND c.relowner<>(SELECT oid FROM pg_roles WHERE rolname='oxsteed_wms_schema_owner')
  LOOP
    EXECUTE format('ALTER SEQUENCE public.%I OWNER TO oxsteed_wms_schema_owner',item.relname);
  END LOOP;
  FOR item IN SELECT p.oid::regprocedure AS routine FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND left(p.proname,4)='wms_'
  LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO oxsteed_wms_schema_owner',item.routine);
  END LOOP;
END $ownership$;
ALTER DOMAIN public.wms_code OWNER TO oxsteed_wms_schema_owner;
REVOKE CREATE ON SCHEMA public FROM oxsteed_wms_schema_owner;
COMMIT;
