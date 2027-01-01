-- Haiti pilot planning worksheet, never read by billing or payment code.
-- Values are inactive typed proposals. Admin UUIDs record audit authorship
-- without contacts, customer identity or references to live transactions.
CREATE TABLE haiti_pilot_pricing_plans (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 service_key text NOT NULL CHECK(service_key IN (
  'dock_standalone','pick_pack_order','powered_workstation_hour',
  'procurement_fee_bps','packaging_markup_bps','labor_markup_bps','credit_print_markup_bps')),
 revision integer NOT NULL CHECK(revision>0),
 min_value integer NOT NULL CHECK(min_value>=0),
 max_value integer NOT NULL CHECK(max_value>=min_value),
 request_id uuid NOT NULL UNIQUE,
 created_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 approved_by uuid,
 approved_at timestamptz,
 approval_request_id uuid UNIQUE,
 UNIQUE(service_key,revision),
 CHECK(
  (service_key IN ('dock_standalone','pick_pack_order','powered_workstation_hour') AND max_value<=100000000)
  OR (service_key='procurement_fee_bps' AND max_value<=200)
  OR (service_key IN ('packaging_markup_bps','labor_markup_bps','credit_print_markup_bps') AND min_value=0 AND max_value=0)
 ),
 CHECK((approved_by IS NULL AND approved_at IS NULL AND approval_request_id IS NULL)
  OR (approved_by IS NOT NULL AND approved_by<>created_by AND approved_at IS NOT NULL AND approved_at>=created_at AND approval_request_id IS NOT NULL))
);
CREATE FUNCTION haiti_pilot_pricing_plan_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE latest integer;
BEGIN
 IF TG_OP NOT IN ('INSERT','UPDATE') THEN
  RAISE EXCEPTION 'Pilot worksheet history cannot be deleted' USING ERRCODE='23514';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtext('haiti-pilot-pricing-plan'));
 SELECT coalesce(max(revision),0) INTO latest FROM haiti_pilot_pricing_plans WHERE service_key=NEW.service_key;
 IF TG_OP='INSERT' THEN
  IF NEW.approved_by IS NOT NULL OR NEW.approved_at IS NOT NULL OR NEW.approval_request_id IS NOT NULL OR NEW.revision<>latest+1 THEN
   RAISE EXCEPTION 'Pilot worksheet requires a new sequential draft' USING ERRCODE='23514';
  END IF;
 ELSE
  IF OLD.approved_by IS NOT NULL OR NEW.approved_by IS NULL OR NEW.revision<>latest
     OR (NEW.id,NEW.service_key,NEW.revision,NEW.min_value,NEW.max_value,NEW.request_id,NEW.created_by,NEW.created_at)
        IS DISTINCT FROM (OLD.id,OLD.service_key,OLD.revision,OLD.min_value,OLD.max_value,OLD.request_id,OLD.created_by,OLD.created_at) THEN
   RAISE EXCEPTION 'Pilot worksheet terms are immutable; review latest draft only' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER haiti_pilot_pricing_plan_terms BEFORE INSERT OR UPDATE OR DELETE ON haiti_pilot_pricing_plans
 FOR EACH ROW EXECUTE FUNCTION haiti_pilot_pricing_plan_immutable();
CREATE TRIGGER haiti_pilot_pricing_plan_no_truncate BEFORE TRUNCATE ON haiti_pilot_pricing_plans
 FOR EACH STATEMENT EXECUTE FUNCTION haiti_pilot_pricing_plan_immutable();
REVOKE ALL ON TABLE haiti_pilot_pricing_plans FROM PUBLIC;
REVOKE ALL ON FUNCTION haiti_pilot_pricing_plan_immutable() FROM PUBLIC;
