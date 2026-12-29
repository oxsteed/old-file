-- Before creating dedicated database logins, close inherited PUBLIC EXECUTE
-- on legacy SECURITY DEFINER trigger functions. Their existing trigger
-- bindings continue to invoke them; no audit row is changed or resealed.
BEGIN;
REVOKE ALL ON FUNCTION public.record_support_conversation_lifecycle_event() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.set_admin_audit_hash_chain() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.set_oxsteed_credit_audit_event_hash() FROM PUBLIC;
-- Reassert the pre-existing verifier restriction after restores that lost ACLs.
REVOKE ALL ON FUNCTION public.verify_admin_audit_hash_chain() FROM PUBLIC;

-- Avoid implicit temporary-schema precedence for privileged SQL and resolve
-- built-ins first. Public contains the existing application tables/pgcrypto.
ALTER FUNCTION public.record_support_conversation_lifecycle_event()
  SET search_path TO pg_catalog, public, pg_temp;
ALTER FUNCTION public.set_admin_audit_hash_chain()
  SET search_path TO pg_catalog, public, pg_temp;
ALTER FUNCTION public.set_oxsteed_credit_audit_event_hash()
  SET search_path TO pg_catalog, public, pg_temp;
ALTER FUNCTION public.verify_admin_audit_hash_chain()
  SET search_path TO pg_catalog, public, pg_temp;
COMMIT;
