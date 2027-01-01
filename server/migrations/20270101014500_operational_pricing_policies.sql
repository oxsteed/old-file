-- One additive review and publication ledger for operational pricing
-- adapters. Existing defaults remain in force until an approved policy
-- is effective and its deployment-level feature gate is enabled.
CREATE TABLE pricing_operational_policies (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 policy_key text NOT NULL CHECK(policy_key IN ('local_delivery','retail_shipping','job_cancellation','qr_export','restaurant_reserve')),
 revision integer NOT NULL CHECK(revision>0),
 terms jsonb NOT NULL CHECK(jsonb_typeof(terms)='object'),
 request_id uuid NOT NULL UNIQUE,
 created_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 requested_effective_from timestamptz,
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','reviewed','active','superseded')),
 approved_by uuid,
 approved_at timestamptz,
 approval_request_id uuid UNIQUE,
 effective_from timestamptz,
 effective_to timestamptz,
 UNIQUE(policy_key,revision),
 CHECK (
   (status='draft' AND approved_by IS NULL AND approved_at IS NULL AND approval_request_id IS NULL AND effective_from IS NULL AND effective_to IS NULL)
   OR (status='reviewed' AND approved_by IS NOT NULL AND approved_by<>created_by AND approved_at IS NOT NULL AND approved_at>=created_at AND approval_request_id IS NOT NULL AND effective_from IS NULL AND effective_to IS NULL)
   OR (status IN ('active','superseded') AND approved_by IS NOT NULL AND approved_by<>created_by AND approved_at IS NOT NULL AND approved_at>=created_at
       AND approval_request_id IS NOT NULL AND effective_from IS NOT NULL AND effective_from>=approved_at AND (requested_effective_from IS NULL OR effective_from>=requested_effective_from)
       AND (effective_to IS NULL OR effective_to>effective_from))
 )
);
CREATE INDEX pricing_operational_effective ON pricing_operational_policies(policy_key,effective_from,effective_to);
CREATE FUNCTION pricing_operational_policy_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path TO pg_catalog,public,pg_temp AS $$
DECLARE latest integer;
BEGIN
 IF TG_OP NOT IN ('INSERT','UPDATE') THEN RAISE EXCEPTION 'Operational price history cannot be removed' USING ERRCODE='23514'; END IF;
 PERFORM pg_advisory_xact_lock(hashtext('operational-pricing:'||NEW.policy_key));
 IF jsonb_typeof(NEW.terms)<>'object' OR NOT EXISTS(SELECT 1 FROM jsonb_each(NEW.terms))
 OR EXISTS(SELECT 1 FROM jsonb_each(NEW.terms) e(key,value)
    WHERE key !~ '^[A-Za-z][A-Za-z0-9_]{0,63}$' OR jsonb_typeof(value)<>'number'
       OR (value::text !~ '^(0|[1-9][0-9]*)$') OR (CASE WHEN jsonb_typeof(value)='number' THEN value::text::numeric ELSE 0 END)>9007199254740991)
 THEN RAISE EXCEPTION 'Operational price terms must be bounded integer configuration' USING ERRCODE='23514'; END IF;
 SELECT coalesce(max(revision),0) INTO latest FROM public.pricing_operational_policies WHERE policy_key=NEW.policy_key;
 IF TG_OP='INSERT' THEN
  IF NEW.status<>'draft' OR NEW.revision<>latest+1 THEN RAISE EXCEPTION 'Operational pricing requires a new sequential draft' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 IF ROW(NEW.id,NEW.policy_key,NEW.revision,NEW.terms,NEW.request_id,NEW.created_by,NEW.created_at,NEW.requested_effective_from)
 IS DISTINCT FROM ROW(OLD.id,OLD.policy_key,OLD.revision,OLD.terms,OLD.request_id,OLD.created_by,OLD.created_at,OLD.requested_effective_from)
 THEN RAISE EXCEPTION 'Operational price terms are immutable' USING ERRCODE='23514'; END IF;
 IF OLD.status='draft' THEN
  IF NEW.revision<>latest OR NEW.status NOT IN ('reviewed','active') OR
     (NEW.policy_key='job_cancellation' AND NEW.status<>'reviewed')
  THEN RAISE EXCEPTION 'Review the latest eligible operational price draft only' USING ERRCODE='23514'; END IF;
  IF NEW.status='active' AND EXISTS(SELECT 1 FROM public.pricing_operational_policies p
    WHERE p.policy_key=NEW.policy_key AND p.id<>NEW.id AND p.status IN ('active','superseded')
      AND (p.effective_to IS NULL OR p.effective_to>NEW.effective_from)
  ) THEN RAISE EXCEPTION 'Overlapping operational pricing interval' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 IF OLD.status IN ('active','superseded') AND NEW.status='superseded'
  AND ROW(NEW.approved_by,NEW.approved_at,NEW.approval_request_id,NEW.effective_from)
      IS NOT DISTINCT FROM ROW(OLD.approved_by,OLD.approved_at,OLD.approval_request_id,OLD.effective_from)
  AND NEW.effective_to IS NOT NULL AND (OLD.effective_to IS NULL OR NEW.effective_to<=OLD.effective_to)
 THEN RETURN NEW; END IF;
 RAISE EXCEPTION 'Reviewed operational pricing history cannot be rewritten' USING ERRCODE='23514';
END $$;
CREATE TRIGGER pricing_operational_policy_terms BEFORE INSERT OR UPDATE OR DELETE ON pricing_operational_policies
 FOR EACH ROW EXECUTE FUNCTION pricing_operational_policy_guard();
CREATE TRIGGER pricing_operational_policy_no_truncate BEFORE TRUNCATE ON pricing_operational_policies
 FOR EACH STATEMENT EXECUTE FUNCTION pricing_operational_policy_guard();
REVOKE ALL ON TABLE pricing_operational_policies FROM PUBLIC;
REVOKE ALL ON FUNCTION pricing_operational_policy_guard() FROM PUBLIC;
