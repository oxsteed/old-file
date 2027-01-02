-- Isolated synthetic projections and evidence-only contract. NOT a utility
-- installation, device ingest API, threshold policy, billing or safety control.
CREATE SCHEMA utility_evidence;
REVOKE ALL ON SCHEMA utility_evidence FROM PUBLIC;
CREATE TABLE utility_evidence.scopes(id uuid PRIMARY KEY,site_id uuid NOT NULL,service text NOT NULL,
 binding_revision int NOT NULL CHECK(binding_revision>0),policy_complete boolean NOT NULL,requires_water boolean NOT NULL);
CREATE TABLE utility_evidence.devices(id uuid PRIMARY KEY,site_id uuid NOT NULL,scope_id uuid NOT NULL REFERENCES utility_evidence.scopes,
 metric text NOT NULL CHECK(metric IN ('critical_power','backup_alarm','water_status','water_counter')),
 binding_revision int NOT NULL CHECK(binding_revision>0),epoch uuid NOT NULL,active boolean NOT NULL,
 calibrated_from timestamptz NOT NULL,calibrated_until timestamptz NOT NULL CHECK(calibrated_until>calibrated_from),
 max_age_seconds int NOT NULL CHECK(max_age_seconds BETWEEN 1 AND 86400),
 max_gap_seconds int NOT NULL CHECK(max_gap_seconds BETWEEN 1 AND 86400));
-- A separately reviewed fixture registry, not caller-declared dependencies.
-- Distinct devices required for power and independent backup alarm.
CREATE TABLE utility_evidence.required_signals(scope_id uuid NOT NULL REFERENCES utility_evidence.scopes,
 metric text NOT NULL CHECK(metric IN ('critical_power','backup_alarm','water_status')),
 device_id uuid NOT NULL REFERENCES utility_evidence.devices,PRIMARY KEY(scope_id,metric),UNIQUE(scope_id,device_id));
CREATE TABLE utility_evidence.authority(actor name NOT NULL,scope_id uuid NOT NULL REFERENCES utility_evidence.scopes,
 can_view boolean NOT NULL,can_repair_review boolean NOT NULL,can_qualified_review boolean NOT NULL,can_meter_review boolean NOT NULL,
 active boolean NOT NULL,expires_at timestamptz NOT NULL,PRIMARY KEY(actor,scope_id));
-- Fixture-owner projection of authenticated device observations under a
-- separately approved engineering policy. Operators cannot insert a value.
-- Foreign bindings deliberately represent tampered upstream evidence.
CREATE TABLE utility_evidence.observations(id uuid PRIMARY KEY,device_id uuid NOT NULL REFERENCES utility_evidence.devices,
 site_id uuid NOT NULL,scope_id uuid NOT NULL,binding_revision int NOT NULL,epoch uuid NOT NULL,seq bigint NOT NULL CHECK(seq>0),
 observed_at timestamptz NOT NULL,received_at timestamptz NOT NULL,quality text NOT NULL CHECK(quality IN ('verified','uncertain','fault')),
 state text NOT NULL CHECK(state IN ('normal','alarm','unknown')),source_sha256 text NOT NULL CHECK(source_sha256 ~ '^[0-9a-f]{64}$'),
 ticks bigint CHECK(ticks>=0),UNIQUE(device_id,epoch,seq));
CREATE TABLE utility_evidence.repair_reviews(id uuid PRIMARY KEY,scope_id uuid NOT NULL REFERENCES utility_evidence.scopes,
 actor name NOT NULL,evidence_digest text NOT NULL,reason text NOT NULL CHECK(reason IN ('unavailable_unknown','unavailable_alarm')),
 review_epoch uuid,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),UNIQUE NULLS NOT DISTINCT(scope_id,evidence_digest,review_epoch));
CREATE TABLE utility_evidence.inspections(id uuid PRIMARY KEY,scope_id uuid NOT NULL REFERENCES utility_evidence.scopes,
 repair_id uuid REFERENCES utility_evidence.repair_reviews,binding_revision integer NOT NULL,reviewer name NOT NULL,
 evidence_digest text NOT NULL,observed_at timestamptz NOT NULL,expires_at timestamptz NOT NULL,
 qualified_reference_sha256 text NOT NULL CHECK(qualified_reference_sha256 ~ '^[0-9a-f]{64}$'),
 complete boolean NOT NULL);
CREATE TABLE utility_evidence.recovery_reviews(id uuid PRIMARY KEY,scope_id uuid NOT NULL REFERENCES utility_evidence.scopes,
 inspection_id uuid NOT NULL UNIQUE REFERENCES utility_evidence.inspections,reviewer name NOT NULL,evidence_digest text NOT NULL,
 expires_at timestamptz NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp());
ALTER TABLE utility_evidence.repair_reviews ADD FOREIGN KEY(review_epoch) REFERENCES utility_evidence.recovery_reviews(id);
-- These are only unchanged synthetic custody+financial hold projections.
CREATE TABLE utility_evidence.held_sources(scope_id uuid NOT NULL REFERENCES utility_evidence.scopes,id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('cold_stock','parcel','appointment','hold','invoice')),units bigint NOT NULL CHECK(units>=0),PRIMARY KEY(scope_id,id));
CREATE FUNCTION utility_evidence.immutable() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,utility_evidence,pg_temp AS $$
BEGIN RAISE EXCEPTION 'utility evidence immutable' USING ERRCODE='23514'; END $$;
DO $$ DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY['observations','repair_reviews','inspections','recovery_reviews'] LOOP
 EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON utility_evidence.%I FOR EACH STATEMENT EXECUTE FUNCTION utility_evidence.immutable()',t);
END LOOP; END $$;
CREATE FUNCTION utility_evidence.evaluate(p_scope uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,utility_evidence,pg_temp AS $$
DECLARE s utility_evidence.scopes%ROWTYPE; metric_name text; d utility_evidence.devices%ROWTYPE; o utility_evidence.observations%ROWTYPE;
 previous utility_evidence.observations%ROWTYPE; status text; evidence jsonb; required text[]; unknowns int:=0; alarms int:=0; at timestamptz:=statement_timestamp(); latest_receipt timestamptz;
BEGIN
 SELECT * INTO STRICT s FROM utility_evidence.scopes WHERE id=p_scope;
 required=CASE WHEN s.requires_water THEN ARRAY['critical_power','backup_alarm','water_status'] ELSE ARRAY['critical_power','backup_alarm'] END;
 evidence=jsonb_build_array(jsonb_build_array(s.id,s.site_id,s.service,s.binding_revision,s.policy_complete,s.requires_water));
 IF NOT s.policy_complete OR (SELECT count(*) FROM utility_evidence.required_signals WHERE scope_id=p_scope)<>cardinality(required) THEN unknowns=unknowns+1; END IF;
 FOREACH metric_name IN ARRAY required LOOP
  SELECT dv.* INTO d FROM utility_evidence.required_signals r JOIN utility_evidence.devices dv ON dv.id=r.device_id WHERE r.scope_id=p_scope AND r.metric=metric_name;
  status='unknown';
  IF FOUND THEN
   -- Never skip a newest wrong-binding/corrupt/stale observation to use
   -- an older healthy sample. Current sequence must be newest in epoch.
   SELECT * INTO o FROM utility_evidence.observations WHERE device_id=d.id ORDER BY received_at DESC,id DESC LIMIT 1;
   IF FOUND AND d.active AND d.site_id=s.site_id AND d.scope_id=s.id AND d.metric=metric_name AND d.binding_revision=s.binding_revision
    AND d.calibrated_from<=o.observed_at AND d.calibrated_until>at
    AND o.site_id=s.site_id AND o.scope_id=s.id AND o.binding_revision=d.binding_revision AND o.epoch=d.epoch
    AND o.quality='verified' AND o.ticks IS NULL AND o.observed_at<=o.received_at AND o.received_at<=at
    AND at-o.observed_at<=make_interval(secs=>d.max_age_seconds)
    AND o.seq=(SELECT max(seq) FROM utility_evidence.observations WHERE device_id=d.id AND epoch=d.epoch)
    AND (SELECT count(*) FROM utility_evidence.observations WHERE device_id=d.id AND received_at=o.received_at)=1
   THEN
    IF o.seq=1 THEN status=o.state;
    ELSE
     SELECT * INTO previous FROM utility_evidence.observations WHERE device_id=d.id AND epoch=d.epoch AND seq=o.seq-1;
     IF FOUND AND previous.site_id=s.site_id AND previous.scope_id=s.id AND previous.binding_revision=d.binding_revision
      AND previous.observed_at<o.observed_at AND previous.received_at<o.received_at AND previous.observed_at<=previous.received_at
      AND o.observed_at-previous.observed_at<=make_interval(secs=>d.max_gap_seconds)
     THEN status=o.state; END IF;
    END IF;
   END IF;
   IF o.received_at IS NOT NULL THEN latest_receipt=greatest(latest_receipt,o.received_at);END IF;
   evidence=evidence||jsonb_build_array(jsonb_build_array(metric_name,d.id,d.binding_revision,d.epoch,d.active,d.calibrated_from,d.calibrated_until,d.max_age_seconds,d.max_gap_seconds,o.id,o.source_sha256,o.seq,status));
  ELSE evidence=evidence||jsonb_build_array(jsonb_build_array(metric_name,NULL,'unknown')); END IF;
  IF status='unknown' THEN unknowns=unknowns+1; ELSIF status='alarm' THEN alarms=alarms+1; END IF;
 END LOOP;
 RETURN jsonb_build_object('status',CASE WHEN alarms>0 THEN 'unavailable_alarm' WHEN unknowns>0 THEN 'unavailable_unknown' ELSE 'eligible_for_review' END,
 'unknownSignals',unknowns,'alarms',alarms,'latestReceivedAt',latest_receipt,'digest',encode(sha256(convert_to(evidence::text,'UTF8')),'hex'));
END $$;
-- Restricted projection: output no device readings, IDs, source hashes, or
-- physical enable permission. A new healthy snapshot invalidates old review.
CREATE FUNCTION utility_evidence.service_status(p_scope uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,utility_evidence,pg_temp AS $$
DECLARE e jsonb;r utility_evidence.recovery_reviews%ROWTYPE;result text;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM utility_evidence.authority WHERE actor=session_user AND scope_id=p_scope AND can_view AND active AND expires_at>statement_timestamp())
 THEN RAISE EXCEPTION 'scope denied' USING ERRCODE='42501'; END IF;
 e=utility_evidence.evaluate(p_scope);result=e->>'status';
 IF result='eligible_for_review' THEN
  SELECT * INTO r FROM utility_evidence.recovery_reviews WHERE scope_id=p_scope ORDER BY created_at DESC,id DESC LIMIT 1;
  IF FOUND AND r.evidence_digest=e->>'digest' AND r.expires_at>statement_timestamp()
    AND NOT EXISTS(SELECT 1 FROM utility_evidence.repair_reviews t WHERE t.scope_id=p_scope AND t.created_at>r.created_at)
    AND EXISTS(SELECT 1 FROM utility_evidence.authority WHERE actor=r.reviewer AND scope_id=p_scope AND active AND can_qualified_review AND expires_at>statement_timestamp())
  THEN result='reviewed_evidence_only';ELSE result='pending_independent_review';END IF;
 END IF;
 RETURN jsonb_build_object('status',result,'unknownSignals',e->'unknownSignals','alarms',e->'alarms','serviceAuthorized',false,'stockReleaseAuthorized',false);
END $$;
CREATE FUNCTION utility_evidence.record_repair_review(p_scope uuid,p_request uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,utility_evidence,pg_temp AS $$
DECLARE e jsonb;old utility_evidence.repair_reviews%ROWTYPE;epoch uuid;
BEGIN
 PERFORM 1 FROM utility_evidence.scopes WHERE id=p_scope FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM utility_evidence.authority WHERE actor=session_user AND scope_id=p_scope AND active AND can_repair_review AND expires_at>clock_timestamp() FOR SHARE)
 THEN RAISE EXCEPTION 'scope denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO old FROM utility_evidence.repair_reviews WHERE id=p_request;
 IF FOUND THEN
  IF old.scope_id=p_scope AND old.actor=session_user THEN RETURN 'historical_review_only'; END IF;
  RAISE EXCEPTION 'conflict' USING ERRCODE='23514';
 END IF;
 -- Synthetic projection lock only; do not lock actual production sensor tables.
 LOCK TABLE utility_evidence.devices,utility_evidence.required_signals,utility_evidence.observations IN SHARE MODE;
 e=utility_evidence.evaluate(p_scope);
 IF e->>'status' NOT IN ('unavailable_unknown','unavailable_alarm') THEN RAISE EXCEPTION 'no current repair review' USING ERRCODE='23514'; END IF;
 SELECT id INTO epoch FROM utility_evidence.recovery_reviews WHERE scope_id=p_scope ORDER BY created_at DESC,id DESC LIMIT 1;
 -- The same fault can recur after an independent review. Deduplicate only
 -- within the current review epoch; a recurrence needs new repair evidence.
 IF EXISTS(SELECT 1 FROM utility_evidence.repair_reviews WHERE scope_id=p_scope AND evidence_digest=e->>'digest' AND review_epoch IS NOT DISTINCT FROM epoch) THEN RETURN 'existing_review_only';END IF;
 INSERT INTO utility_evidence.repair_reviews(id,scope_id,actor,evidence_digest,reason,review_epoch) VALUES(p_request,p_scope,session_user,e->>'digest',e->>'status',epoch);
 RETURN 'repair_review_recorded';
END $$;
CREATE FUNCTION utility_evidence.record_qualified_review(p_scope uuid,p_request uuid,p_inspection uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,utility_evidence,pg_temp AS $$
DECLARE s utility_evidence.scopes%ROWTYPE;e jsonb;i utility_evidence.inspections%ROWTYPE;last_ticket utility_evidence.repair_reviews%ROWTYPE;
 prior utility_evidence.recovery_reviews%ROWTYPE;
BEGIN
 SELECT * INTO STRICT s FROM utility_evidence.scopes WHERE id=p_scope FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM utility_evidence.authority WHERE actor=session_user AND scope_id=p_scope AND active AND can_qualified_review AND expires_at>clock_timestamp() FOR SHARE)
 THEN RAISE EXCEPTION 'scope denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO prior FROM utility_evidence.recovery_reviews WHERE id=p_request;
 IF FOUND THEN
  IF prior.reviewer=session_user AND prior.scope_id=p_scope AND prior.inspection_id=p_inspection THEN RETURN 'historical_review_only';END IF;
  RAISE EXCEPTION 'conflict' USING ERRCODE='23514';
 END IF;
 LOCK TABLE utility_evidence.devices,utility_evidence.required_signals,utility_evidence.observations IN SHARE MODE;
 e=utility_evidence.evaluate(p_scope);
 SELECT * INTO STRICT i FROM utility_evidence.inspections WHERE id=p_inspection AND scope_id=p_scope FOR SHARE;
 SELECT * INTO last_ticket FROM utility_evidence.repair_reviews WHERE scope_id=p_scope ORDER BY created_at DESC,id DESC LIMIT 1;
 IF e->>'status'<>'eligible_for_review' OR NOT i.complete OR i.reviewer<>session_user OR i.binding_revision<>s.binding_revision
  OR i.evidence_digest<>e->>'digest' OR e->>'latestReceivedAt' IS NULL OR i.observed_at<(e->>'latestReceivedAt')::timestamptz OR i.observed_at>clock_timestamp() OR i.expires_at<=clock_timestamp()
  OR i.expires_at<=i.observed_at OR i.expires_at-i.observed_at>interval '10 minutes'
  OR i.repair_id IS DISTINCT FROM last_ticket.id OR (last_ticket.id IS NOT NULL AND (i.observed_at<last_ticket.created_at OR last_ticket.actor=session_user))
 THEN RAISE EXCEPTION 'independent current evidence unavailable' USING ERRCODE='23514'; END IF;
 INSERT INTO utility_evidence.recovery_reviews VALUES(p_request,p_scope,p_inspection,session_user,e->>'digest',i.expires_at,clock_timestamp());
 -- No physical re-enable or U03 clearance, stock release, or utility control.
 RETURN 'qualified_evidence_recorded';
END $$;

-- Exact cumulative raw water counter interval. This is read-only and
-- intentionally has NO tariff, allocation, currency, charge, invoice or ledger
-- action. Missing/uncertain evidence returns null, never estimated/zero.
CREATE FUNCTION utility_evidence.water_interval(p_scope uuid,p_device uuid,p_start timestamptz,p_end timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,utility_evidence,pg_temp AS $$
DECLARE s utility_evidence.scopes%ROWTYPE; d utility_evidence.devices%ROWTYPE; n int; valid boolean; delta bigint; at timestamptz:=statement_timestamp();
BEGIN
 IF NOT EXISTS(SELECT 1 FROM utility_evidence.authority WHERE actor=session_user AND scope_id=p_scope AND active AND can_meter_review AND expires_at>at)
 THEN RAISE EXCEPTION 'scope denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT s FROM utility_evidence.scopes WHERE id=p_scope;
 SELECT * INTO d FROM utility_evidence.devices WHERE id=p_device AND scope_id=p_scope AND site_id=s.site_id AND metric='water_counter';
 IF NOT FOUND THEN RAISE EXCEPTION 'meter scope denied' USING ERRCODE='42501'; END IF;
 IF NOT s.policy_complete OR NOT d.active OR d.binding_revision<>s.binding_revision OR p_start IS NULL OR p_end IS NULL
  OR p_start>=p_end OR p_end>at OR p_end-p_start>interval '31 days'
  OR p_start<d.calibrated_from OR p_end>=d.calibrated_until
 THEN RETURN jsonb_build_object('verified',false,'rawTicks',NULL,'chargeAuthorized',false); END IF;
 -- Time gaps, counter resets/rollbacks, wrong epoch, duplicate endpoints,
 -- uncertainty/foreign observations all refuse. No future data extrapolation.
 WITH sampled AS (
 SELECT o.*,lag(seq) OVER w before_seq,lag(ticks) OVER w before_ticks,lag(observed_at) OVER w before_time,lag(received_at) OVER w before_received
 FROM utility_evidence.observations o WHERE device_id=p_device AND observed_at>=p_start AND observed_at<=p_end
 WINDOW w AS (ORDER BY observed_at,id)
 )
 SELECT count(*),count(*)=count(DISTINCT observed_at) AND min(observed_at)=p_start AND max(observed_at)=p_end
 AND bool_and((site_id=s.site_id AND scope_id=s.id AND binding_revision=d.binding_revision AND epoch=d.epoch AND quality='verified'
    AND state='normal' AND ticks IS NOT NULL AND observed_at<=received_at AND received_at<=at
    AND (before_seq IS NULL OR (seq=before_seq+1 AND before_ticks IS NOT NULL AND ticks>=before_ticks
      AND observed_at>before_time AND received_at>=before_received AND observed_at-before_time<=make_interval(secs=>d.max_gap_seconds)))) IS TRUE),
 max(ticks)-min(ticks) INTO n,valid,delta FROM sampled;
 IF n<2 OR n>10000 OR valid IS NOT TRUE OR delta IS NULL THEN RETURN jsonb_build_object('verified',false,'rawTicks',NULL,'chargeAuthorized',false);END IF;
 RETURN jsonb_build_object('verified',true,'rawTicks',delta::text,'chargeAuthorized',false);
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA utility_evidence FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA utility_evidence FROM PUBLIC;
