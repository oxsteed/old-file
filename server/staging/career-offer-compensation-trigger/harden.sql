-- STAGED / not active migration. Requires independent owner review, exact
-- migration provenance and control of the runtime writer scope.
DO $$
DECLARE expected oid;
BEGIN
  SELECT p.oid INTO expected FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND p.proname='invalidate_career_offer_compensation_private'
    AND p.pronargs=0 AND NOT p.prosecdef
    AND pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc,'UTF8')),'hex')='06cb24244e9b2c11bdeabdec9fdb86c4f2654537d5facd711cef4bdf4e88e572'
    AND (p.proconfig IS NULL OR p.proconfig=ARRAY['search_path=pg_catalog, public, pg_temp']);
  IF expected IS NULL THEN RAISE EXCEPTION 'Unexpected compensation invalidation function'; END IF;
END $$;
ALTER FUNCTION public.invalidate_career_offer_compensation_private()
  SET search_path TO pg_catalog, public, pg_temp;
