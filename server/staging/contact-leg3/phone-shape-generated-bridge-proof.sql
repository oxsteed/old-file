-- Run only on an authenticated disposable copy of the exact serving schema.
-- Caller has verified a network-none native PostgreSQL 16 cluster and the
-- pinned schema. The caller feeds the candidate DDL into this transaction
-- between these two psql include statements. No real values returned.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout = '45s';
SET LOCAL lock_timeout = '3s';
CREATE TEMP TABLE phone_bridge_prior ON COMMIT DROP AS
  SELECT id, md5(to_jsonb(u)::text) AS original_row
    FROM public.users AS u;
\i /tmp/phone-shape-generated-bridge.sql
DO $$
DECLARE n integer; bad integer;
BEGIN
  SELECT count(*) INTO n FROM public.users;
  SELECT count(*) INTO bad FROM public.users u
    FULL JOIN phone_bridge_prior p USING(id)
   WHERE u.id IS NULL OR p.id IS NULL
      OR md5((to_jsonb(u)-'contact_phone_us_shape')::text) IS DISTINCT FROM p.original_row
      OR u.contact_phone_us_shape IS DISTINCT FROM
         (regexp_replace(COALESCE(u.phone,''),'[^0-9+]','','g') ~ '^\+1[0-9]{10}$');
  IF n <> (SELECT count(*) FROM phone_bridge_prior) OR bad <> 0 THEN
    RAISE EXCEPTION 'generated bridge changed legacy rows';
  END IF;
  BEGIN
    UPDATE public.users SET contact_phone_us_shape=true WHERE id=(SELECT id FROM public.users LIMIT 1);
    RAISE EXCEPTION 'generated marker writable';
  EXCEPTION WHEN SQLSTATE '428C9' THEN
    NULL;
  END;
END $$;
-- Use exact historical country evidence on synthetic phones. A marker is not
-- proof of residence; ZIP/state/country must continue to be required.
CREATE TEMP TABLE phone_bridge_fixture (
  phone text, expected boolean,
  shape boolean GENERATED ALWAYS AS (
    regexp_replace(COALESCE(phone,''),'[^0-9+]','','g') ~ '^\+1[0-9]{10}$'
  ) STORED
) ON COMMIT DROP;
INSERT INTO phone_bridge_fixture(phone,expected) VALUES
 (NULL,false),('',false),('+1 (555) 123-4567',true),('15551234567',false),
 ('+1-555-123-4567',true),('+509 12345678',false),('++15551234567',false),
 ('+1 555 123456',false),('+1 555 12345678',false);
DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM phone_bridge_fixture WHERE shape IS DISTINCT FROM expected
       OR shape IS DISTINCT FROM public.users_us_address_evidence('US',phone,'12345','NY')) THEN
  RAISE EXCEPTION 'phone shape parity failed';
 END IF;
 IF EXISTS(SELECT 1 FROM phone_bridge_fixture WHERE public.users_us_address_evidence('US',phone,'bad','NY')
       OR public.users_us_address_evidence('HT',phone,'12345','NY')
       OR public.users_us_address_evidence('US',phone,'12345','XX')) THEN
  RAISE EXCEPTION 'country evidence widened';
 END IF;
END $$;
-- Prove PG16 next-stage compatibility without applying it: stored values
-- survive DROP EXPRESSION, but the real release must add exact writer guards.
CREATE TEMP TABLE phone_bridge_expected ON COMMIT DROP AS
 SELECT id,contact_phone_us_shape AS shape FROM public.users;
ALTER TABLE public.users ALTER COLUMN contact_phone_us_shape DROP EXPRESSION;
DO $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.users u JOIN phone_bridge_expected e USING(id)
    WHERE u.contact_phone_us_shape IS DISTINCT FROM e.shape) THEN
   RAISE EXCEPTION 'generated values lost when detached';
 END IF;
END $$;
SELECT json_build_object('legacyRowsUnchanged',true,'generatedForgeryDenied',true,
 'syntheticPredicateParity',true,'dropExpressionPreservesValues',true,
 'rowsChecked',(SELECT count(*) FROM phone_bridge_prior),'rollbackOnly',true);
ROLLBACK;
