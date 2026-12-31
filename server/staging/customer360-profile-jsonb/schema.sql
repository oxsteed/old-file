-- Rehearsal-only SQL. Deliberately not a runtime migration or role grant.
CREATE TABLE public.customer360_profile_jsonb_private (
  customer_id uuid PRIMARY KEY REFERENCES public.customer360_summaries(customer_id) ON DELETE CASCADE,
  health_encrypted text NOT NULL CHECK (health_encrypted LIKE 'v2.%'),
  lifecycle_encrypted text NOT NULL CHECK (lifecycle_encrypted LIKE 'v2.%')
);
REVOKE ALL ON TABLE public.customer360_profile_jsonb_private FROM PUBLIC;
CREATE FUNCTION public.invalidate_customer360_profile_jsonb_private()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF OLD.summary IS DISTINCT FROM NEW.summary
     OR OLD.model_version IS DISTINCT FROM NEW.model_version
     OR OLD.event_watermark IS DISTINCT FROM NEW.event_watermark
     OR OLD.computed_at IS DISTINCT FROM NEW.computed_at
     OR OLD.customer_id IS DISTINCT FROM NEW.customer_id THEN
    DELETE FROM public.customer360_profile_jsonb_private WHERE customer_id=OLD.customer_id;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.invalidate_customer360_profile_jsonb_private() FROM PUBLIC;
CREATE TRIGGER customer360_profile_jsonb_private_invalidate
BEFORE UPDATE ON public.customer360_summaries FOR EACH ROW
EXECUTE FUNCTION public.invalidate_customer360_profile_jsonb_private();
