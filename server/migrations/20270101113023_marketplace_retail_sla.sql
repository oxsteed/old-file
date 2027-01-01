-- Retail service commitments are separate from Support's claim/reply clock.
-- No enabled policy is seeded and historical orders gain no deadlines.
CREATE TABLE marketplace_sla_policies (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 revision integer NOT NULL UNIQUE CHECK(revision>0),
 enabled boolean NOT NULL,
 acceptance_minutes integer CHECK(acceptance_minutes BETWEEN 15 AND 43200),
 shipment_minutes integer CHECK(shipment_minutes BETWEEN 15 AND 43200),
 return_review_minutes integer CHECK(return_review_minutes BETWEEN 15 AND 43200),
 refund_evidence_minutes integer CHECK(refund_evidence_minutes BETWEEN 15 AND 43200),
 request_id uuid NOT NULL UNIQUE,
 created_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 approved_by uuid,
 approved_at timestamptz,
 approval_request_id uuid UNIQUE,
 CHECK((approved_by IS NULL AND approved_at IS NULL AND approval_request_id IS NULL) OR
       (approved_by IS NOT NULL AND approved_by<>created_by AND approved_at>=created_at AND approval_request_id IS NOT NULL)),
 CHECK((enabled AND COALESCE(acceptance_minutes,shipment_minutes,return_review_minutes,refund_evidence_minutes) IS NOT NULL)
   OR (NOT enabled AND COALESCE(acceptance_minutes,shipment_minutes,return_review_minutes,refund_evidence_minutes) IS NULL))
);
CREATE TABLE marketplace_sla_obligations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 policy_id uuid NOT NULL REFERENCES marketplace_sla_policies(id) ON DELETE RESTRICT,
 stage text NOT NULL CHECK(stage IN ('acceptance','shipment','return_review','refund_evidence')),
 order_id bigint NOT NULL REFERENCES marketplace_orders(id) ON DELETE CASCADE,
 suborder_id bigint REFERENCES marketplace_suborders(id) ON DELETE CASCADE,
 return_id uuid REFERENCES order_return_requests(id) ON DELETE CASCADE,
 refund_id bigint REFERENCES marketplace_transaction_refunds(id) ON DELETE CASCADE,
 started_at timestamptz NOT NULL,
 due_at timestamptz NOT NULL CHECK(due_at>started_at),
 resolved_at timestamptz,
 resolution text CHECK(resolution IN ('source_resolved','policy_disabled')),
 support_case_id uuid UNIQUE REFERENCES support_conversations(id) ON DELETE SET NULL,
 case_linked_at timestamptz,
 case_reconciled_at timestamptz,
 CHECK((resolved_at IS NULL)=(resolution IS NULL)),
 CHECK(resolved_at IS NULL OR resolved_at>=started_at),
 CHECK((stage IN ('acceptance','shipment') AND suborder_id IS NOT NULL AND return_id IS NULL AND refund_id IS NULL)
   OR (stage='return_review' AND return_id IS NOT NULL AND refund_id IS NULL)
   OR (stage='refund_evidence' AND refund_id IS NOT NULL AND return_id IS NULL))
);
CREATE UNIQUE INDEX marketplace_sla_child_stage ON marketplace_sla_obligations(suborder_id,stage) WHERE stage IN ('acceptance','shipment');
CREATE UNIQUE INDEX marketplace_sla_return_stage ON marketplace_sla_obligations(return_id) WHERE stage='return_review';
CREATE UNIQUE INDEX marketplace_sla_refund_stage ON marketplace_sla_obligations(refund_id) WHERE stage='refund_evidence';
CREATE INDEX marketplace_sla_due_idx ON marketplace_sla_obligations(due_at,id) WHERE resolved_at IS NULL AND case_linked_at IS NULL;
CREATE INDEX marketplace_sla_reconcile_idx ON marketplace_sla_obligations(resolved_at,id) WHERE resolved_at IS NOT NULL AND case_linked_at IS NOT NULL AND case_reconciled_at IS NULL;

CREATE FUNCTION marketplace_sla_policy_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF TG_OP='DELETE' OR TG_OP='TRUNCATE' THEN RAISE EXCEPTION 'Retail SLA policy history is immutable' USING ERRCODE='23514'; END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.approved_by IS NOT NULL THEN RAISE EXCEPTION 'Retail SLA requires a draft first' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 IF OLD.approved_by IS NOT NULL OR NEW.approved_by IS NULL OR
   ROW(NEW.id,NEW.revision,NEW.enabled,NEW.acceptance_minutes,NEW.shipment_minutes,NEW.return_review_minutes,NEW.refund_evidence_minutes,NEW.request_id,NEW.created_by,NEW.created_at)
   IS DISTINCT FROM ROW(OLD.id,OLD.revision,OLD.enabled,OLD.acceptance_minutes,OLD.shipment_minutes,OLD.return_review_minutes,OLD.refund_evidence_minutes,OLD.request_id,OLD.created_by,OLD.created_at)
 THEN RAISE EXCEPTION 'Reviewed retail SLA terms are immutable' USING ERRCODE='23514'; END IF;
 IF NEW.revision<>(SELECT max(revision) FROM public.marketplace_sla_policies) THEN RAISE EXCEPTION 'Approve the latest policy draft' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER marketplace_sla_policy_guard BEFORE INSERT OR UPDATE OR DELETE ON marketplace_sla_policies FOR EACH ROW EXECUTE FUNCTION marketplace_sla_policy_guard();
CREATE TRIGGER marketplace_sla_policy_no_truncate BEFORE TRUNCATE ON marketplace_sla_policies FOR EACH STATEMENT EXECUTE FUNCTION marketplace_sla_policy_guard();

CREATE FUNCTION marketplace_sla_start(p_stage text,p_order bigint,p_suborder bigint,p_return uuid,p_refund bigint) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE policy public.marketplace_sla_policies%ROWTYPE; mins integer; ts timestamptz:=clock_timestamp();
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.marketplace_orders WHERE id=p_order AND hub_marketplace_order_id IS NULL) THEN RETURN; END IF;
 SELECT * INTO policy FROM public.marketplace_sla_policies WHERE approved_at IS NOT NULL ORDER BY revision DESC LIMIT 1;
 IF NOT FOUND OR NOT policy.enabled THEN RETURN; END IF;
 mins:=CASE p_stage WHEN 'acceptance' THEN policy.acceptance_minutes WHEN 'shipment' THEN policy.shipment_minutes
  WHEN 'return_review' THEN policy.return_review_minutes WHEN 'refund_evidence' THEN policy.refund_evidence_minutes END;
 IF mins IS NULL THEN RETURN; END IF;
 INSERT INTO public.marketplace_sla_obligations(policy_id,stage,order_id,suborder_id,return_id,refund_id,started_at,due_at)
 VALUES(policy.id,p_stage,p_order,p_suborder,p_return,p_refund,ts,ts+make_interval(mins=>mins)) ON CONFLICT DO NOTHING;
END $$;

CREATE FUNCTION marketplace_sla_child_progress() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.seller_business_id IS NULL THEN RETURN NEW; END IF;
 IF NEW.status IN ('paid','processing') AND NEW.fulfillment_state='awaiting_acceptance'
  AND (TG_OP='INSERT' OR OLD.status NOT IN ('paid','processing'))
 THEN PERFORM public.marketplace_sla_start('acceptance',NEW.order_id,NEW.id,NULL,NULL); END IF;
 IF NEW.fulfillment_state='accepted' AND (TG_OP='INSERT' OR OLD.fulfillment_state<>'accepted')
 THEN PERFORM public.marketplace_sla_start('shipment',NEW.order_id,NEW.id,NULL,NULL); END IF;
 UPDATE public.marketplace_sla_obligations SET resolved_at=clock_timestamp(),resolution='source_resolved'
  WHERE suborder_id=NEW.id AND resolved_at IS NULL AND stage IN ('acceptance','shipment') AND (
   NEW.status IN ('cancelled','refunded','completed') OR NEW.fulfillment_state IN ('received','cancelled')
   OR (stage='acceptance' AND NEW.fulfillment_state<>'awaiting_acceptance'));
 RETURN NEW;
END $$;
CREATE TRIGGER marketplace_sla_child_progress AFTER INSERT OR UPDATE OF status,fulfillment_state ON marketplace_suborders
 FOR EACH ROW EXECUTE FUNCTION marketplace_sla_child_progress();

CREATE FUNCTION marketplace_sla_shipment_progress() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.marketplace_order_items i WHERE i.suborder_id=NEW.suborder_id
   AND i.quantity>COALESCE((SELECT sum(l.quantity) FROM public.marketplace_shipment_lines l WHERE l.order_item_id=i.id AND l.suborder_id=i.suborder_id),0))
 THEN UPDATE public.marketplace_sla_obligations SET resolved_at=clock_timestamp(),resolution='source_resolved'
  WHERE suborder_id=NEW.suborder_id AND stage='shipment' AND resolved_at IS NULL;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER marketplace_sla_shipment_progress AFTER INSERT ON marketplace_shipment_lines FOR EACH ROW EXECUTE FUNCTION marketplace_sla_shipment_progress();

CREATE FUNCTION marketplace_sla_return_progress() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.seller_suborder_id IS NULL OR NEW.scope_version<>1 THEN RETURN NEW; END IF;
 IF NEW.status='received' AND (TG_OP='INSERT' OR OLD.status<>'received') THEN
  PERFORM public.marketplace_sla_start('return_review',NEW.order_id,NEW.seller_suborder_id,NEW.id,NULL);
 ELSIF NEW.status IN ('refunded','replacement_shipped','cancelled','declined') THEN
  UPDATE public.marketplace_sla_obligations SET resolved_at=clock_timestamp(),resolution='source_resolved'
    WHERE return_id=NEW.id AND stage='return_review' AND resolved_at IS NULL;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER marketplace_sla_return_progress AFTER INSERT OR UPDATE OF status ON order_return_requests FOR EACH ROW EXECUTE FUNCTION marketplace_sla_return_progress();

CREATE FUNCTION marketplace_sla_external_refund_progress() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE order_key bigint; child_key bigint;
BEGIN
 IF TG_OP='INSERT' AND NEW.merchant_attested_at IS NULL THEN
  SELECT r.order_id INTO order_key FROM public.marketplace_transaction_refunds r WHERE r.id=NEW.refund_id AND r.status='pending';
  SELECT min(id) INTO child_key FROM public.marketplace_suborders WHERE order_id=order_key HAVING count(*)=1 AND count(seller_business_id)=1;
  IF child_key IS NOT NULL THEN PERFORM public.marketplace_sla_start('refund_evidence',order_key,child_key,NULL,NEW.refund_id); END IF;
 ELSIF NEW.merchant_attested_at IS NOT NULL THEN
  UPDATE public.marketplace_sla_obligations SET resolved_at=clock_timestamp(),resolution='source_resolved'
   WHERE refund_id=NEW.refund_id AND stage='refund_evidence' AND resolved_at IS NULL;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER marketplace_sla_external_refund_progress AFTER INSERT OR UPDATE OF merchant_attested_at ON marketplace_manual_refund_evidence
 FOR EACH ROW EXECUTE FUNCTION marketplace_sla_external_refund_progress();
CREATE FUNCTION marketplace_sla_refund_terminal() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.status IN ('succeeded','failed','canceled') THEN
  UPDATE public.marketplace_sla_obligations SET resolved_at=clock_timestamp(),resolution='source_resolved'
   WHERE refund_id=NEW.id AND stage='refund_evidence' AND resolved_at IS NULL;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER marketplace_sla_refund_terminal AFTER UPDATE OF status ON marketplace_transaction_refunds FOR EACH ROW EXECUTE FUNCTION marketplace_sla_refund_terminal();

CREATE FUNCTION marketplace_sla_obligation_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF ROW(NEW.id,NEW.policy_id,NEW.stage,NEW.order_id,NEW.suborder_id,NEW.return_id,NEW.refund_id,NEW.started_at,NEW.due_at)
 IS DISTINCT FROM ROW(OLD.id,OLD.policy_id,OLD.stage,OLD.order_id,OLD.suborder_id,OLD.return_id,OLD.refund_id,OLD.started_at,OLD.due_at)
 OR (OLD.resolved_at IS NOT NULL AND ROW(NEW.resolved_at,NEW.resolution) IS DISTINCT FROM ROW(OLD.resolved_at,OLD.resolution))
 OR (OLD.case_linked_at IS NOT NULL AND NEW.case_linked_at IS DISTINCT FROM OLD.case_linked_at)
 OR (OLD.support_case_id IS NOT NULL AND NEW.support_case_id IS NOT NULL AND NEW.support_case_id IS DISTINCT FROM OLD.support_case_id)
 OR (OLD.case_reconciled_at IS NOT NULL AND NEW.case_reconciled_at IS DISTINCT FROM OLD.case_reconciled_at)
 THEN RAISE EXCEPTION 'Pinned retail SLA obligation is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER marketplace_sla_obligation_guard BEFORE UPDATE ON marketplace_sla_obligations FOR EACH ROW EXECUTE FUNCTION marketplace_sla_obligation_guard();
REVOKE ALL ON FUNCTION marketplace_sla_obligation_guard() FROM PUBLIC;

REVOKE ALL ON TABLE marketplace_sla_policies,marketplace_sla_obligations FROM PUBLIC;
REVOKE ALL ON FUNCTION marketplace_sla_policy_guard(),marketplace_sla_start(text,bigint,bigint,uuid,bigint),marketplace_sla_child_progress(),
 marketplace_sla_shipment_progress(),marketplace_sla_return_progress(),marketplace_sla_external_refund_progress(),marketplace_sla_refund_terminal() FROM PUBLIC;

-- Extend the existing exact action CHECK without dropping any approved
-- action from the prior deployed catalog; a dedicated subject-bound
-- challenge must not be accepted by financial settings approval routes.
DO $$
DECLARE previous_expression text;
BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT previous_expression
 FROM pg_constraint WHERE conrelid='public.oxsteed_credit_stepup_challenges'::regclass
  AND conname='oxsteed_credit_stepup_challenges_action_type_check' AND contype='c';
 ALTER TABLE public.oxsteed_credit_stepup_challenges DROP CONSTRAINT oxsteed_credit_stepup_challenges_action_type_check;
 EXECUTE format('ALTER TABLE public.oxsteed_credit_stepup_challenges ADD CONSTRAINT oxsteed_credit_stepup_challenges_action_type_check CHECK ((%s) OR action_type = %L)',previous_expression,'marketplace_sla_policy_approve');
END $$;
