-- PRIVATE detached synthetic fixture only. No active migration and no runnable production role policy.
-- Fixture role names are deliberately not production roles; run only inside native-proof.sh's verified fresh cluster.
-- Owner has exactly the eight columns the two historical MV definitions read.
BEGIN;
CREATE ROLE fixture_mv_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
CREATE ROLE fixture_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
CREATE ROLE fixture_outside LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO fixture_mv_owner, fixture_runtime;
GRANT SELECT (client_id,status,created_at,cancelled_at,scheduled_date,deleted_at,assigned_helper_id,assigned_at)
  ON public.jobs TO fixture_mv_owner;
ALTER MATERIALIZED VIEW public.customer_cancellation_stats OWNER TO fixture_mv_owner;
ALTER MATERIALIZED VIEW public.helper_cancellation_stats OWNER TO fixture_mv_owner;
CREATE FUNCTION public.refresh_customer_cancellation_stats() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$ BEGIN REFRESH MATERIALIZED VIEW public.customer_cancellation_stats; END $$;
CREATE FUNCTION public.refresh_helper_cancellation_stats() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$ BEGIN REFRESH MATERIALIZED VIEW public.helper_cancellation_stats; END $$;
ALTER FUNCTION public.refresh_customer_cancellation_stats() OWNER TO fixture_mv_owner;
ALTER FUNCTION public.refresh_helper_cancellation_stats() OWNER TO fixture_mv_owner;
REVOKE ALL ON FUNCTION public.refresh_customer_cancellation_stats(),public.refresh_helper_cancellation_stats() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.refresh_customer_cancellation_stats(),public.refresh_helper_cancellation_stats() TO fixture_runtime;
GRANT SELECT ON public.customer_cancellation_stats,public.helper_cancellation_stats TO fixture_runtime;
GRANT SELECT (view_name,last_refreshed_at), UPDATE(last_refreshed_at,next_refresh_at,refresh_duration_ms)
  ON public.mv_refresh_log TO fixture_runtime;
COMMIT;
