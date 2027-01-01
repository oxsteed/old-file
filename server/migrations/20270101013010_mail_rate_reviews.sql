-- Review history only. Current authoritative parcel configuration remains
-- logistics_parcel_config; proposed HTG pilot tariffs never become charges.
-- Immutable opaque admin UUID history is authorized by the service; no user
-- FK blocks legitimate account erasure and no names/contact data are stored.
CREATE TABLE mail_shared_rate_drafts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 request_id uuid NOT NULL UNIQUE,
 created_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 baseline_digest bytea NOT NULL CHECK(octet_length(baseline_digest)=32),
 base_minor_usd integer NOT NULL CHECK(base_minor_usd BETWEEN 0 AND 1000000),
 per_km_minor_usd integer NOT NULL CHECK(per_km_minor_usd BETWEEN 0 AND 100000),
 per_kg_minor_usd integer NOT NULL CHECK(per_kg_minor_usd BETWEEN 0 AND 1000000),
 urgent_multiplier_bps integer NOT NULL CHECK(urgent_multiplier_bps BETWEEN 10000 AND 50000),
 handling_fee_minor_usd integer NOT NULL CHECK(handling_fee_minor_usd BETWEEN 0 AND 100000),
 insurance_rate_bps integer NOT NULL CHECK(insurance_rate_bps BETWEEN 0 AND 10000),
 storage_free_days integer NOT NULL CHECK(storage_free_days BETWEEN 7 AND 90),
 storage_fee_per_day_minor_usd integer NOT NULL CHECK(storage_fee_per_day_minor_usd BETWEEN 0 AND 100000),
 storage_hold_days integer NOT NULL CHECK(storage_hold_days BETWEEN storage_free_days AND 365),
 approved_by uuid,
 approved_at timestamptz,
 approval_request_id uuid UNIQUE,
 version integer UNIQUE CHECK(version>0),
 CHECK((approved_by IS NULL AND approved_at IS NULL AND approval_request_id IS NULL AND version IS NULL) OR (approved_by IS NOT NULL AND approved_by<>created_by AND approved_at IS NOT NULL AND approval_request_id IS NOT NULL AND version IS NOT NULL))
);
CREATE TABLE mail_haiti_pilot_drafts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 request_id uuid NOT NULL UNIQUE,
 created_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 letter_minor_htg integer NOT NULL CHECK(letter_minor_htg BETWEEN 0 AND 100000000),
 local_base_minor_htg integer NOT NULL CHECK(local_base_minor_htg BETWEEN 0 AND 100000000),
 additional_kg_minor_htg integer NOT NULL CHECK(additional_kg_minor_htg BETWEEN 0 AND 100000000),
 intercity_from_minor_htg integer NOT NULL CHECK(intercity_from_minor_htg BETWEEN 0 AND 100000000),
 home_min_minor_htg integer NOT NULL CHECK(home_min_minor_htg BETWEEN 0 AND 100000000),
 home_max_minor_htg integer NOT NULL CHECK(home_max_minor_htg BETWEEN home_min_minor_htg AND 100000000),
 express_min_bps integer NOT NULL CHECK(express_min_bps BETWEEN 0 AND 10000),
 express_max_bps integer NOT NULL CHECK(express_max_bps BETWEEN express_min_bps AND 10000),
 holding_free_days integer NOT NULL CHECK(holding_free_days BETWEEN 7 AND 90),
 holding_daily_minor_htg integer NOT NULL CHECK(holding_daily_minor_htg BETWEEN 0 AND 100000000),
 holding_cap_minor_htg integer CHECK(holding_cap_minor_htg BETWEEN holding_daily_minor_htg AND 100000000),
 forward_markup_min_bps integer CHECK(forward_markup_min_bps BETWEEN 0 AND 10000),
 forward_markup_max_bps integer CHECK(forward_markup_max_bps BETWEEN forward_markup_min_bps AND 10000),
 forward_flat_minor_usd integer CHECK(forward_flat_minor_usd BETWEEN 0 AND 10000000),
 CHECK((forward_markup_min_bps IS NOT NULL AND forward_markup_max_bps IS NOT NULL AND forward_flat_minor_usd IS NULL) OR (forward_markup_min_bps IS NULL AND forward_markup_max_bps IS NULL AND forward_flat_minor_usd IS NOT NULL)),
 approved_by uuid,
 approved_at timestamptz,
 approval_request_id uuid UNIQUE,
 version integer UNIQUE CHECK(version>0),
 CHECK((approved_by IS NULL AND approved_at IS NULL AND approval_request_id IS NULL AND version IS NULL) OR (approved_by IS NOT NULL AND approved_by<>created_by AND approved_at IS NOT NULL AND approval_request_id IS NOT NULL AND version IS NOT NULL))
);
CREATE FUNCTION mail_rate_review_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'Mail price review history cannot be removed' USING ERRCODE='23514'; END IF;
 IF OLD.approved_by IS NOT NULL OR NEW.approved_by IS NULL OR
    (to_jsonb(NEW)-ARRAY['approved_by','approved_at','approval_request_id','version']) IS DISTINCT FROM
    (to_jsonb(OLD)-ARRAY['approved_by','approved_at','approval_request_id','version'])
 THEN RAISE EXCEPTION 'Mail price review terms cannot be changed' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER mail_shared_rate_terms BEFORE UPDATE OR DELETE ON mail_shared_rate_drafts FOR EACH ROW EXECUTE FUNCTION mail_rate_review_immutable();
CREATE TRIGGER mail_pilot_rate_terms BEFORE UPDATE OR DELETE ON mail_haiti_pilot_drafts FOR EACH ROW EXECUTE FUNCTION mail_rate_review_immutable();
CREATE TRIGGER mail_shared_rate_truncate BEFORE TRUNCATE ON mail_shared_rate_drafts FOR EACH STATEMENT EXECUTE FUNCTION mail_rate_review_immutable();
CREATE TRIGGER mail_pilot_rate_truncate BEFORE TRUNCATE ON mail_haiti_pilot_drafts FOR EACH STATEMENT EXECUTE FUNCTION mail_rate_review_immutable();
REVOKE ALL ON TABLE mail_shared_rate_drafts,mail_haiti_pilot_drafts FROM PUBLIC;
REVOKE ALL ON FUNCTION mail_rate_review_immutable() FROM PUBLIC;
