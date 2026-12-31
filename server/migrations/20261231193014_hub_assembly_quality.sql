-- Additive activation-candidate schema; no grants, login, seed, money or feature activation.
-- Retains the reviewed staged constraint and transition definitions verbatim (outer transactions removed).

-- Source: server/staging/wms/assembly-quality-release.sql
-- STAGED ONLY: independent immutable checklist decision and explicit
-- physical quarantine release. No catalog sync, payment, or provider hooks.
ALTER TABLE wms_assembly_grants ADD COLUMN can_review_quality boolean NOT NULL DEFAULT false,
  ADD COLUMN can_release_output boolean NOT NULL DEFAULT false,
  ADD CHECK(actor_mode='operator' OR NOT (can_review_quality OR can_release_output));
CREATE OR REPLACE FUNCTION wms_lock_assembly_bom(site uuid,actor uuid,region text,mode text,action text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF mode='merchant' THEN
    IF action NOT IN ('draft','plan') OR NOT wms_lock_portal(site,actor,region) THEN RETURN false; END IF;
  ELSIF mode='operator' THEN
    IF action='plan' OR NOT wms_lock_scope(actor,region,site) THEN RETURN false; END IF;
  ELSE RETURN false;
  END IF;
  PERFORM 1 FROM wms_assembly_grants
    WHERE custody_id=site AND user_id=actor AND actor_mode=mode
      AND CASE action WHEN 'draft' THEN can_draft_bom WHEN 'approve' THEN can_approve_bom
        WHEN 'plan' THEN can_plan_batch WHEN 'issue' THEN can_issue_batch WHEN 'output' THEN can_record_output
        WHEN 'quality' THEN can_review_quality WHEN 'release' THEN can_release_output ELSE false END FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF action IN ('quality','release') THEN
    PERFORM 1 FROM wms_assignments WHERE custody_id=site AND user_id=actor AND can_review FOR SHARE;
    RETURN FOUND;
  END IF;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION wms_lock_assembly_bom(uuid,uuid,text,text,text) FROM PUBLIC;
CREATE TABLE wms_assembly_quality_reviews (
  plan_id uuid PRIMARY KEY,custody_id uuid NOT NULL,
  reviewer_id uuid NOT NULL REFERENCES users(id),fingerprint bytea NOT NULL CHECK(octet_length(fingerprint)=32),
  reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(plan_id,custody_id) REFERENCES wms_assembly_outputs(plan_id,custody_id),
  UNIQUE(plan_id,custody_id)
);
CREATE TABLE wms_assembly_quality_checks (
  plan_id uuid NOT NULL,custody_id uuid NOT NULL,bom_draft_id uuid NOT NULL,
  check_code text NOT NULL,passed boolean NOT NULL,
  PRIMARY KEY(plan_id,check_code),
  FOREIGN KEY(plan_id,custody_id) REFERENCES wms_assembly_quality_reviews(plan_id,custody_id),
  FOREIGN KEY(bom_draft_id,check_code) REFERENCES wms_assembly_bom_checks(draft_id,check_code)
);
CREATE TABLE wms_assembly_quality_seals (
  plan_id uuid PRIMARY KEY,custody_id uuid NOT NULL,passed boolean NOT NULL,
  sealed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(plan_id,custody_id) REFERENCES wms_assembly_quality_reviews(plan_id,custody_id),
  UNIQUE(plan_id,custody_id)
);
ALTER TABLE wms_assembly_quality_reviews ADD FOREIGN KEY(plan_id,custody_id) REFERENCES wms_assembly_quality_seals(plan_id,custody_id)
  DEFERRABLE INITIALLY DEFERRED;
CREATE TABLE wms_assembly_quality_releases (
  plan_id uuid PRIMARY KEY,custody_id uuid NOT NULL,
  actor_id uuid NOT NULL REFERENCES users(id),lpn_id uuid NOT NULL,operation_id uuid NOT NULL UNIQUE,
  position_event uuid NOT NULL REFERENCES wms_movements(id),destination_bin uuid NOT NULL,
  fingerprint bytea NOT NULL CHECK(octet_length(fingerprint)=32),
  kind text GENERATED ALWAYS AS ('assembly_qa_release'::text) STORED,
  released_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(plan_id,custody_id) REFERENCES wms_assembly_quality_seals(plan_id,custody_id),
  FOREIGN KEY(destination_bin,custody_id) REFERENCES wms_bins(id,custody_id),
  FOREIGN KEY(operation_id,custody_id,lpn_id,kind) REFERENCES wms_movements(id,custody_id,lpn_id,kind)
    DEFERRABLE INITIALLY DEFERRED
);
ALTER TABLE wms_operations DROP CONSTRAINT wms_operations_kind_check,
  ADD CONSTRAINT wms_operations_kind_check CHECK (kind IN
    ('zone','bin','sku','receive','putaway','transfer','reserve','unreserve','pick','adjust','ship',
     'asn','reconcile','policy','inspect','hold','release','count','observe','cancel_count',
     'out_import','out_wave','out_pick','out_pack','out_stage','out_ship','out_cancel','pack','stage','assembly_issue','assembly_output','assembly_qa_release'));

ALTER TABLE wms_movements DROP CONSTRAINT wms_movements_kind_check,
  ADD CONSTRAINT wms_movements_kind_check CHECK (kind IN
    ('receive','putaway','transfer','reserve','unreserve','pick','adjust','ship','inspect','hold','release','pack','stage','assembly_issue','assembly_output','assembly_qa_release'));
CREATE OR REPLACE VIEW wms_lpn_positions AS
  SELECT DISTINCT ON (custody_id,lpn_id) custody_id,lpn_id,
    CASE WHEN kind='ship' THEN source_bin ELSE destination_bin END AS bin_id,id AS position_event
    FROM wms_movements WHERE kind IN ('receive','putaway','transfer','hold','release','inspect','adjust','ship','assembly_issue','assembly_output','assembly_qa_release')
    ORDER BY custody_id,lpn_id,seq DESC;
CREATE FUNCTION wms_check_assembly_quality_header() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE plan wms_assembly_plans%ROWTYPE; output wms_assembly_outputs%ROWTYPE;
BEGIN
  SELECT * INTO STRICT plan FROM wms_assembly_plans WHERE id=NEW.plan_id AND custody_id=NEW.custody_id;
  SELECT * INTO STRICT output FROM wms_assembly_outputs WHERE plan_id=plan.id AND custody_id=plan.custody_id;
  IF NOT wms_lock_assembly_bom(plan.custody_id,NEW.reviewer_id,plan.country,'operator','quality')
    OR NEW.reviewer_id IN (plan.actor_id,output.actor_id)
    OR EXISTS(SELECT 1 FROM wms_assembly_issues WHERE plan_id=plan.id AND actor_id=NEW.reviewer_id)
  THEN RAISE EXCEPTION 'independent quality authority required' USING ERRCODE='23514';END IF;
  IF NOT EXISTS(SELECT 1 FROM wms_lpn_positions p JOIN wms_bins b ON b.id=p.bin_id AND b.custody_id=p.custody_id
    WHERE p.lpn_id=output.lpn_id AND p.custody_id=plan.custody_id AND b.bucket='quarantine' AND p.position_event=output.operation_id)
  THEN RAISE EXCEPTION 'output no longer at QA position' USING ERRCODE='23514';END IF;
  NEW.reviewed_at:=clock_timestamp();
  RETURN NEW;
END $$;
CREATE FUNCTION wms_check_assembly_quality_check() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE plan wms_assembly_plans%ROWTYPE; review wms_assembly_quality_reviews%ROWTYPE;
BEGIN
  SELECT * INTO STRICT plan FROM wms_assembly_plans WHERE id=NEW.plan_id AND custody_id=NEW.custody_id;
  SELECT * INTO STRICT review FROM wms_assembly_quality_reviews WHERE plan_id=plan.id;
  IF NOT wms_lock_assembly_bom(plan.custody_id,review.reviewer_id,plan.country,'operator','quality')
  THEN RAISE EXCEPTION 'quality authority revoked' USING ERRCODE='23514';END IF;
  IF NEW.bom_draft_id<>plan.bom_draft_id OR EXISTS(SELECT 1 FROM wms_assembly_quality_seals WHERE plan_id=plan.id)
  THEN RAISE EXCEPTION 'invalid or sealed quality checklist' USING ERRCODE='23514';END IF;
  RETURN NEW;
END $$;
CREATE FUNCTION wms_check_assembly_quality_seal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE plan wms_assembly_plans%ROWTYPE; review wms_assembly_quality_reviews%ROWTYPE;
BEGIN
  SELECT * INTO STRICT plan FROM wms_assembly_plans WHERE id=NEW.plan_id AND custody_id=NEW.custody_id;
  SELECT * INTO STRICT review FROM wms_assembly_quality_reviews WHERE plan_id=plan.id;
  IF NOT wms_lock_assembly_bom(plan.custody_id,review.reviewer_id,plan.country,'operator','quality')
  THEN RAISE EXCEPTION 'quality authority revoked' USING ERRCODE='23514';END IF;
  IF NOT EXISTS(SELECT 1 FROM wms_assembly_quality_checks WHERE plan_id=plan.id)
    OR EXISTS(SELECT 1 FROM wms_assembly_bom_checks required WHERE draft_id=plan.bom_draft_id AND NOT EXISTS(
      SELECT 1 FROM wms_assembly_quality_checks actual WHERE plan_id=plan.id AND actual.bom_draft_id=required.draft_id AND actual.check_code=required.check_code))
  THEN RAISE EXCEPTION 'complete QA checklist required' USING ERRCODE='23514';END IF;
  SELECT bool_and(passed) INTO NEW.passed FROM wms_assembly_quality_checks WHERE plan_id=plan.id;
  NEW.sealed_at:=clock_timestamp();
  RETURN NEW;
END $$;
CREATE FUNCTION wms_check_assembly_quality_release_header() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE plan wms_assembly_plans%ROWTYPE; output wms_assembly_outputs%ROWTYPE; policy wms_policies%ROWTYPE;
BEGIN
  SELECT * INTO STRICT plan FROM wms_assembly_plans WHERE id=NEW.plan_id AND custody_id=NEW.custody_id;
  SELECT * INTO STRICT output FROM wms_assembly_outputs WHERE plan_id=plan.id AND custody_id=plan.custody_id AND lpn_id=NEW.lpn_id;
  IF NOT wms_lock_assembly_bom(plan.custody_id,NEW.actor_id,plan.country,'operator','release')
  THEN RAISE EXCEPTION 'quality release authority required' USING ERRCODE='23514';END IF;
  IF NOT EXISTS(SELECT 1 FROM wms_assembly_quality_seals WHERE plan_id=plan.id AND custody_id=plan.custody_id AND passed)
  THEN RAISE EXCEPTION 'output quality not passed' USING ERRCODE='23514';END IF;
  SELECT pol.* INTO STRICT policy FROM wms_lpns l JOIN wms_policies pol ON pol.custody_id=l.custody_id AND pol.version=l.policy_version
    WHERE l.id=output.lpn_id AND l.custody_id=plan.custody_id;
  IF policy.cold_chain OR policy.min_c IS NOT NULL
    OR NOT EXISTS(SELECT 1 FROM wms_lpn_positions p JOIN wms_bins b ON b.id=p.bin_id AND b.custody_id=p.custody_id
      WHERE p.lpn_id=output.lpn_id AND p.custody_id=plan.custody_id AND b.bucket='quarantine'
        AND p.position_event=NEW.position_event AND p.position_event=output.operation_id)
    OR NOT EXISTS(SELECT 1 FROM wms_destinations(plan.custody_id,output.lpn_id,'stock',policy.directed) WHERE bin_id=NEW.destination_bin)
    OR plan.output_units IS DISTINCT FROM (SELECT sum(on_hand)::bigint FROM wms_line_balances WHERE lpn_id=output.lpn_id AND custody_id=plan.custody_id)
    OR EXISTS(SELECT 1 FROM wms_line_balances l WHERE l.lpn_id=output.lpn_id AND (l.reserved<>0 OR l.picked<>0 OR NOT wms_lock_assembly_sku(l.custody_id,l.sku_id)))
  THEN RAISE EXCEPTION 'output quality release position or eligibility changed' USING ERRCODE='23514';END IF;
  NEW.released_at:=clock_timestamp();
  RETURN NEW;
END $$;
CREATE FUNCTION wms_check_assembly_quality_release_move() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE rel wms_assembly_quality_releases%ROWTYPE; plan wms_assembly_plans%ROWTYPE;
BEGIN
  SELECT * INTO STRICT rel FROM wms_assembly_quality_releases WHERE operation_id=NEW.id AND custody_id=NEW.custody_id AND lpn_id=NEW.lpn_id;
  SELECT * INTO STRICT plan FROM wms_assembly_plans WHERE id=rel.plan_id AND custody_id=rel.custody_id;
  IF NOT wms_lock_assembly_bom(plan.custody_id,rel.actor_id,plan.country,'operator','release')
  THEN RAISE EXCEPTION 'quality release authority revoked' USING ERRCODE='23514';END IF;
  IF NEW.reason<>'assembly_qa_passed' OR NEW.destination_bin<>rel.destination_bin
    OR NOT EXISTS(SELECT 1 FROM wms_lpn_positions p WHERE p.custody_id=rel.custody_id AND p.lpn_id=rel.lpn_id
      AND p.position_event=rel.position_event AND p.bin_id=NEW.source_bin)
    OR NOT EXISTS(SELECT 1 FROM wms_operations o WHERE o.id=NEW.id AND o.custody_id=rel.custody_id AND o.actor_id=rel.actor_id AND o.kind='assembly_qa_release')
  THEN RAISE EXCEPTION 'quality release movement mismatch' USING ERRCODE='23514';END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION wms_block_unreviewed_output() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF NEW.kind NOT IN ('assembly_output','assembly_qa_release')
    AND EXISTS(SELECT 1 FROM wms_lpns l WHERE l.id=NEW.lpn_id AND l.custody_id=NEW.custody_id AND l.receipt_kind='assembly_output'
      AND NOT EXISTS(SELECT 1 FROM wms_assembly_quality_releases r JOIN wms_movements m ON m.id=r.operation_id
        AND m.kind='assembly_qa_release' AND m.custody_id=r.custody_id AND m.lpn_id=r.lpn_id
        WHERE r.plan_id=l.assembly_plan_id AND r.lpn_id=l.id))
  THEN RAISE EXCEPTION 'manufactured lot awaiting independent QA' USING ERRCODE='23514';END IF;
  -- An existing QA release proves the original manufactured output only.
  -- Do not add sellable quantity through a generic found/cycle-count delta:
  -- even a separately approved positive variance is not new manufacturing
  -- provenance or product quality evidence. Negative corrections still
  -- pass through all ordinary floor guards, including reservation bounds.
  IF NEW.kind='adjust' AND NEW.adjustment_delta>0
    AND EXISTS(SELECT 1 FROM wms_lpns l WHERE l.id=NEW.lpn_id AND l.custody_id=NEW.custody_id
      AND l.receipt_kind='assembly_output')
  THEN RAISE EXCEPTION 'positive manufactured adjustment requires independent QA provenance' USING ERRCODE='23514';END IF;
  RETURN NEW;
END $$;
DROP TRIGGER wms_check_movement ON wms_movements;
CREATE TRIGGER wms_check_movement BEFORE INSERT ON wms_movements FOR EACH ROW
  WHEN(NEW.kind NOT IN ('inspect','hold','release','adjust','pick','pack','stage','ship','assembly_issue','assembly_output','assembly_qa_release'))
  EXECUTE FUNCTION wms_guard_movement();
CREATE TRIGGER wms_quality_review_guard BEFORE INSERT ON wms_assembly_quality_reviews FOR EACH ROW EXECUTE FUNCTION wms_check_assembly_quality_header();
CREATE TRIGGER wms_quality_check_guard BEFORE INSERT ON wms_assembly_quality_checks FOR EACH ROW EXECUTE FUNCTION wms_check_assembly_quality_check();
CREATE TRIGGER wms_quality_seal_guard BEFORE INSERT ON wms_assembly_quality_seals FOR EACH ROW EXECUTE FUNCTION wms_check_assembly_quality_seal();
CREATE TRIGGER wms_quality_release_header_guard BEFORE INSERT ON wms_assembly_quality_releases FOR EACH ROW EXECUTE FUNCTION wms_check_assembly_quality_release_header();
CREATE TRIGGER wms_quality_release_move_guard BEFORE INSERT ON wms_movements FOR EACH ROW WHEN(NEW.kind='assembly_qa_release') EXECUTE FUNCTION wms_check_assembly_quality_release_move();
DO $$ DECLARE tbl text;fn regprocedure;BEGIN
  FOREACH tbl IN ARRAY ARRAY['wms_assembly_quality_reviews','wms_assembly_quality_checks','wms_assembly_quality_seals','wms_assembly_quality_releases'] LOOP
    EXECUTE format('CREATE TRIGGER immutable_assembly_quality BEFORE UPDATE OR DELETE OR TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable()',tbl);END LOOP;
  FOREACH fn IN ARRAY ARRAY['wms_check_assembly_quality_header()','wms_check_assembly_quality_check()','wms_check_assembly_quality_seal()','wms_check_assembly_quality_release_header()','wms_check_assembly_quality_release_move()','wms_block_unreviewed_output()']::regprocedure[]
  LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',fn);END LOOP;
END $$;
