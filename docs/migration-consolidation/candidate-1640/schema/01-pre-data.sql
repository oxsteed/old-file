--
-- PostgreSQL database dump
--


-- Dumped from database version 16.16 (Ubuntu 16.16-1.pgdg24.04+1)
-- Dumped by pg_dump version 16.16 (Ubuntu 16.16-1.pgdg24.04+1)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: careers_private; Type: SCHEMA; Schema: -; Owner: baseline_fixture_owner
--

CREATE SCHEMA careers_private;


ALTER SCHEMA careers_private OWNER TO baseline_fixture_owner;

--
-- Name: btree_gist; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;


--
-- Name: EXTENSION btree_gist; Type: COMMENT; Schema: -; Owner: 
--

COMMENT ON EXTENSION btree_gist IS 'support for indexing common datatypes in GiST';


--
-- Name: citext; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS citext WITH SCHEMA public;


--
-- Name: EXTENSION citext; Type: COMMENT; Schema: -; Owner: 
--

COMMENT ON EXTENSION citext IS 'data type for case-insensitive character strings';


--
-- Name: pg_trgm; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;


--
-- Name: EXTENSION pg_trgm; Type: COMMENT; Schema: -; Owner: 
--

COMMENT ON EXTENSION pg_trgm IS 'text similarity measurement and index searching based on trigrams';


--
-- Name: pgcrypto; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;


--
-- Name: EXTENSION pgcrypto; Type: COMMENT; Schema: -; Owner: 
--

COMMENT ON EXTENSION pgcrypto IS 'cryptographic functions';


--
-- Name: postgis; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA public;


--
-- Name: EXTENSION postgis; Type: COMMENT; Schema: -; Owner: 
--

COMMENT ON EXTENSION postgis IS 'PostGIS geometry and geography spatial types and functions';


--
-- Name: uuid-ossp; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA public;


--
-- Name: EXTENSION "uuid-ossp"; Type: COMMENT; Schema: -; Owner: 
--

COMMENT ON EXTENSION "uuid-ossp" IS 'generate universally unique identifiers (UUIDs)';


--
-- Name: background_check_status; Type: TYPE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TYPE public.background_check_status AS ENUM (
    'not_submitted',
    'pending',
    'passed',
    'failed',
    'expired'
);


ALTER TYPE public.background_check_status OWNER TO baseline_fixture_owner;

--
-- Name: claim_status; Type: TYPE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TYPE public.claim_status AS ENUM (
    'open',
    'under_review',
    'approved',
    'rejected',
    'resolved',
    'escalated'
);


ALTER TYPE public.claim_status OWNER TO baseline_fixture_owner;

--
-- Name: consent_type; Type: TYPE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TYPE public.consent_type AS ENUM (
    'terms_of_service',
    'privacy_policy',
    'tier3_payment_agreement',
    'background_check_consent',
    'w9_certification'
);


ALTER TYPE public.consent_type OWNER TO baseline_fixture_owner;

--
-- Name: delivery_order_status; Type: TYPE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TYPE public.delivery_order_status AS ENUM (
    'pending',
    'assigned',
    'in_transit',
    'delivered',
    'failed',
    'cancelled'
);


ALTER TYPE public.delivery_order_status OWNER TO baseline_fixture_owner;

--
-- Name: dispute_status; Type: TYPE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TYPE public.dispute_status AS ENUM (
    'none',
    'open',
    'under_review',
    'resolved_customer',
    'resolved_helper',
    'withdrawn'
);


ALTER TYPE public.dispute_status OWNER TO baseline_fixture_owner;

--
-- Name: escrow_status; Type: TYPE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TYPE public.escrow_status AS ENUM (
    'none',
    'held',
    'released',
    'refunded',
    'disputed'
);


ALTER TYPE public.escrow_status OWNER TO baseline_fixture_owner;

--
-- Name: freight_option; Type: TYPE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TYPE public.freight_option AS ENUM (
    'air',
    'sea_fcl',
    'sea_lcl',
    'road',
    'rail',
    'multimodal',
    'courier',
    'express'
);


ALTER TYPE public.freight_option OWNER TO baseline_fixture_owner;

--
-- Name: inventory_receipt_status; Type: TYPE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TYPE public.inventory_receipt_status AS ENUM (
    'expected',
    'receiving',
    'reconciled',
    'discrepancy',
    'closed'
);


ALTER TYPE public.inventory_receipt_status OWNER TO baseline_fixture_owner;

--
-- Name: job_payment_rail; Type: TYPE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TYPE public.job_payment_rail AS ENUM (
    'stripe',
    'credit',
    'offline'
);


ALTER TYPE public.job_payment_rail OWNER TO baseline_fixture_owner;

--
-- Name: job_status; Type: TYPE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TYPE public.job_status AS ENUM (
    'draft',
    'published',
    'matched',
    'negotiating',
    'accepted',
    'in_progress',
    'completed',
    'cancelled',
    'closed',
    'no_show'
);


ALTER TYPE public.job_status OWNER TO baseline_fixture_owner;

--
-- Name: job_type; Type: TYPE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TYPE public.job_type AS ENUM (
    'tier1_intro',
    'tier2_bid',
    'tier3_protected'
);


ALTER TYPE public.job_type OWNER TO baseline_fixture_owner;

--
-- Name: local_delivery_status; Type: TYPE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TYPE public.local_delivery_status AS ENUM (
    'posted',
    'assigned',
    'picked_up',
    'in_transit',
    'delivered',
    'cancelled',
    'failed',
    'returned'
);


ALTER TYPE public.local_delivery_status OWNER TO baseline_fixture_owner;

--
-- Name: logistics_fulfillment_model; Type: TYPE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TYPE public.logistics_fulfillment_model AS ENUM (
    'direct',
    'pooled',
    'freight_forward',
    'distributor',
    'recurring',
    'private_label'
);


ALTER TYPE public.logistics_fulfillment_model OWNER TO baseline_fixture_owner;

--
-- Name: logistics_risk_tier; Type: TYPE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TYPE public.logistics_risk_tier AS ENUM (
    'low',
    'managed',
    'restricted',
    'prohibited'
);


ALTER TYPE public.logistics_risk_tier OWNER TO baseline_fixture_owner;

--
-- Name: logistics_user_role; Type: TYPE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TYPE public.logistics_user_role AS ENUM (
    'individual_buyer',
    'business_buyer',
    'organizer',
    'reseller',
    'franchise_buyer',
    'sourcing_operator',
    'logistics_coordinator',
    'warehouse_operator',
    'compliance_reviewer',
    'admin',
    'super_admin'
);


ALTER TYPE public.logistics_user_role OWNER TO baseline_fixture_owner;

--
-- Name: participant_status; Type: TYPE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TYPE public.participant_status AS ENUM (
    'invited',
    'pledged',
    'deposit_paid',
    'confirmed',
    'locked',
    'final_paid',
    'fulfilled',
    'refunded',
    'disputed'
);


ALTER TYPE public.participant_status OWNER TO baseline_fixture_owner;

--
-- Name: payout_status; Type: TYPE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TYPE public.payout_status AS ENUM (
    'pending',
    'processing',
    'paid',
    'failed',
    'cancelled'
);


ALTER TYPE public.payout_status OWNER TO baseline_fixture_owner;

--
-- Name: pooled_order_status; Type: TYPE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TYPE public.pooled_order_status AS ENUM (
    'draft',
    'open',
    'pledging',
    'deposit_phase',
    'locked',
    'placed',
    'in_transit',
    'receiving',
    'distributing',
    'completed',
    'cancelled',
    'refunding'
);


ALTER TYPE public.pooled_order_status OWNER TO baseline_fixture_owner;

--
-- Name: purchase_order_status; Type: TYPE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TYPE public.purchase_order_status AS ENUM (
    'draft',
    'quoted',
    'approved',
    'awaiting_deposit',
    'deposit_collected',
    'placed_with_supplier',
    'in_production',
    'production_complete',
    'ready_for_pickup',
    'in_transit',
    'customs_review',
    'cleared',
    'warehoused',
    'allocated',
    'fulfilled',
    'closed',
    'cancelled'
);


ALTER TYPE public.purchase_order_status OWNER TO baseline_fixture_owner;

--
-- Name: shipment_status; Type: TYPE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TYPE public.shipment_status AS ENUM (
    'planned',
    'booked',
    'origin_received',
    'consolidating',
    'departed_origin',
    'transshipment',
    'arrived_destination',
    'customs_hold',
    'customs_cleared',
    'delivered_to_warehouse',
    'receiving',
    'allocation_ready',
    'distributed',
    'completed',
    'exception'
);


ALTER TYPE public.shipment_status OWNER TO baseline_fixture_owner;

--
-- Name: sourcing_request_status; Type: TYPE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TYPE public.sourcing_request_status AS ENUM (
    'draft',
    'open',
    'quoting',
    'quoted',
    'converting',
    'direct_order',
    'pooled',
    'procurement',
    'private_label',
    'cancelled',
    'closed'
);


ALTER TYPE public.sourcing_request_status OWNER TO baseline_fixture_owner;

--
-- Name: subscription_status; Type: TYPE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TYPE public.subscription_status AS ENUM (
    'none',
    'trialing',
    'active',
    'past_due',
    'cancelled',
    'paused'
);


ALTER TYPE public.subscription_status OWNER TO baseline_fixture_owner;

--
-- Name: user_role; Type: TYPE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TYPE public.user_role AS ENUM (
    'customer',
    'helper',
    'helper_pro',
    'broker',
    'admin',
    'super_admin',
    'employee'
);


ALTER TYPE public.user_role OWNER TO baseline_fixture_owner;

--
-- Name: wms_code; Type: DOMAIN; Schema: public; Owner: baseline_fixture_owner
--

CREATE DOMAIN public.wms_code AS character varying(40)
	CONSTRAINT wms_code_check CHECK (((VALUE)::text ~ '^[A-Z0-9][A-Z0-9._/-]*$'::text));


ALTER DOMAIN public.wms_code OWNER TO baseline_fixture_owner;

--
-- Name: access_grant_changes_immutable(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.access_grant_changes_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'access_grant_changes is append-only';
END;
$$;


ALTER FUNCTION public.access_grant_changes_immutable() OWNER TO baseline_fixture_owner;

--
-- Name: access_policy_rollback_plans_immutable(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.access_policy_rollback_plans_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'access_policy_rollback_plans is append-only';
END;
$$;


ALTER FUNCTION public.access_policy_rollback_plans_immutable() OWNER TO baseline_fixture_owner;

--
-- Name: access_policy_versions_immutable(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.access_policy_versions_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'access_policy_versions is append-only';
END;
$$;


ALTER FUNCTION public.access_policy_versions_immutable() OWNER TO baseline_fixture_owner;

--
-- Name: access_request_decisions_immutable(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.access_request_decisions_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'access_request_decisions is append-only';
END;
$$;


ALTER FUNCTION public.access_request_decisions_immutable() OWNER TO baseline_fixture_owner;

--
-- Name: bids_canonical_amount(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.bids_canonical_amount() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  ins BOOLEAN := TG_OP = 'INSERT';
BEGIN
  NEW.amount_cents := oxsteed_money_cents(ins, CASE WHEN ins THEN NULL ELSE OLD.amount END, NEW.amount, CASE WHEN ins THEN NULL ELSE OLD.amount_cents END, NEW.amount_cents);
  IF NEW.amount_cents IS NOT NULL THEN
    NEW.amount := NEW.amount_cents / 100.0;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.bids_canonical_amount() OWNER TO baseline_fixture_owner;

--
-- Name: bids_currency_and_minor_units(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.bids_currency_and_minor_units() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  job_currency CHAR(3);
  exp SMALLINT;
BEGIN
  SELECT COALESCE(settlement_currency, currency_code, 'USD') INTO job_currency FROM jobs WHERE id = NEW.job_id;
  job_currency := COALESCE(job_currency, 'USD');
  IF TG_OP = 'INSERT' AND NEW.currency_code IS NULL THEN
    NEW.currency_code := job_currency;
  END IF;
  IF TG_OP = 'INSERT' AND NEW.currency_code IS DISTINCT FROM job_currency THEN
    RAISE EXCEPTION 'bid currency % does not match job currency %', NEW.currency_code, job_currency
      USING ERRCODE = 'check_violation', CONSTRAINT = 'bids_currency_matches_job';
  END IF;
  exp := oxsteed_currency_exponent(NEW.currency_code);
  IF exp <> 2 AND NEW.amount_cents IS NOT NULL THEN
    NEW.amount := NEW.amount_cents / power(10::numeric, exp);
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.bids_currency_and_minor_units() OWNER TO baseline_fixture_owner;

--
-- Name: bump_business_member_permission_version(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.bump_business_member_permission_version() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN NEW.permission_version:=OLD.permission_version+1; RETURN NEW; END $$;


ALTER FUNCTION public.bump_business_member_permission_version() OWNER TO baseline_fixture_owner;

--
-- Name: business_quote_currency_snapshot(bigint, bigint, character varying); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.business_quote_currency_snapshot(p_business_id bigint, p_parent_id bigint DEFAULT NULL::bigint, p_expected character varying DEFAULT NULL::character varying) RETURNS character varying
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public'
    AS $$
DECLARE v_currency VARCHAR;
BEGIN
  IF p_parent_id IS NULL THEN
    SELECT b.currency_code INTO v_currency FROM public.businesses b
      WHERE b.id = p_business_id FOR SHARE;
  ELSE
    SELECT q.currency_code INTO v_currency FROM public.business_quotes q
      WHERE q.id = p_parent_id AND q.business_id = p_business_id FOR SHARE;
  END IF;
  IF v_currency IS NULL OR v_currency NOT IN (
    'AED','AUD','BRL','CAD','CHF','CNY','CZK','DOP','EGP','EUR','GBP','HKD','HTG','HUF','ILS','INR',
    'MAD','MXN','NGN','NOK','NZD','PHP','PLN','RON','SAR','SEK','SGD','THB','TRY','USD','ZAR'
  ) THEN
    RAISE EXCEPTION 'business quote currency unavailable' USING ERRCODE='23514';
  END IF;
  IF p_expected IS NOT NULL AND p_expected IS DISTINCT FROM v_currency THEN
    RAISE EXCEPTION 'business quote currency changed' USING ERRCODE='23514';
  END IF;
  RETURN v_currency;
END;
$$;


ALTER FUNCTION public.business_quote_currency_snapshot(p_business_id bigint, p_parent_id bigint, p_expected character varying) OWNER TO baseline_fixture_owner;

--
-- Name: capture_business_expense_currency(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.capture_business_expense_currency() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT upper(nullif(currency_code, '')) INTO NEW.statement_currency_code
      FROM businesses WHERE id = NEW.business_id;
    NEW.statement_minor_unit_digits := CASE WHEN NEW.statement_currency_code IS NULL THEN NULL ELSE 2 END;
  ELSIF NEW.statement_currency_code IS DISTINCT FROM OLD.statement_currency_code
     OR NEW.statement_minor_unit_digits IS DISTINCT FROM OLD.statement_minor_unit_digits
     OR NEW.business_id IS DISTINCT FROM OLD.business_id THEN
    RAISE EXCEPTION 'Recorded expense currency and business scope are immutable';
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.capture_business_expense_currency() OWNER TO baseline_fixture_owner;

--
-- Name: capture_business_staff_shift_version(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.capture_business_staff_shift_version() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_source TEXT;
  v_wage INTEGER;
  v_currency TEXT;
  v_jurisdiction TEXT;
  v_rules JSONB;
  v_fingerprint TEXT;
BEGIN
  IF NEW.published_at IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    v_source := 'published';
  ELSIF OLD.published_at IS NULL THEN
    v_source := 'published';
  ELSIF OLD.cancelled_at IS NULL AND NEW.cancelled_at IS NOT NULL THEN
    v_source := 'cancelled';
  ELSIF OLD.user_id IS DISTINCT FROM NEW.user_id THEN
    v_source := 'reassigned';
  ELSIF OLD.shift_date IS DISTINCT FROM NEW.shift_date
     OR OLD.start_time IS DISTINCT FROM NEW.start_time
     OR OLD.end_time IS DISTINCT FROM NEW.end_time
     OR OLD.role_label IS DISTINCT FROM NEW.role_label
     OR OLD.location_id IS DISTINCT FROM NEW.location_id THEN
    v_source := 'edited';
  ELSE
    RETURN NEW;
  END IF;

  -- Rate snapshot: same precedence payroll prices with (store rate,
  -- then business hourly wage, then business hourly pay rate). Unknown
  -- stays NULL, never zero.
  SELECT COALESCE(
           CASE WHEN lm.pay_rate_period = 'hour' THEN lm.pay_rate_cents END,
           bm.hourly_wage_cents,
           CASE WHEN bm.pay_rate_period = 'hour' THEN bm.pay_rate_cents END)
    INTO v_wage
    FROM business_members bm
    LEFT JOIN restaurant_location_memberships lm
      ON lm.membership_id = bm.id AND lm.restaurant_id = NEW.restaurant_id
     AND lm.location_id = NEW.location_id AND lm.status = 'active'
   WHERE bm.business_id = NEW.business_id AND bm.member_id = NEW.user_id
     AND bm.status = 'active'
   LIMIT 1;

  SELECT COALESCE(l.currency_code, r.currency_code) INTO v_currency
    FROM food_restaurants r
    LEFT JOIN restaurant_locations l
      ON l.id = NEW.location_id AND l.restaurant_id = r.id
   WHERE r.id = NEW.restaurant_id;

  SELECT jurisdiction_code,
         jsonb_build_object(
           'weekly_overtime_hours', weekly_overtime_hours,
           'daily_overtime_hours', daily_overtime_hours,
           'daily_doubletime_hours', daily_doubletime_hours,
           'min_rest_between_shifts_hours', min_rest_between_shifts_hours,
           'meal_break_after_minutes', meal_break_after_minutes,
           'meal_break_duration_minutes', meal_break_duration_minutes,
           'schedule_notice_hours', schedule_notice_hours)
    INTO v_jurisdiction, v_rules
    FROM restaurant_labor_jurisdictions
   WHERE restaurant_id = NEW.restaurant_id AND location_id = NEW.location_id
     AND is_active
   LIMIT 1;
  v_rules := COALESCE(v_rules, '{}'::jsonb);

  -- Labor policy snapshot (store row wins, restaurant fallback), merged
  -- into the same rule snapshot so one row proves the pricing rules.
  SELECT v_rules || jsonb_build_object(
           'overtime_threshold_hours', p.overtime_threshold_hours,
           'overtime_multiplier_bps', p.overtime_multiplier_bps,
           'doubletime_multiplier_bps', p.doubletime_multiplier_bps,
           'break_after_minutes', p.break_after_minutes,
           'break_duration_minutes', p.break_duration_minutes)
    INTO v_rules
    FROM (
      SELECT overtime_threshold_hours, overtime_multiplier_bps,
             doubletime_multiplier_bps, break_after_minutes,
             break_duration_minutes, 0 AS rank
        FROM restaurant_location_labor_policies
       WHERE restaurant_id = NEW.restaurant_id AND location_id = NEW.location_id
      UNION ALL
      SELECT overtime_threshold_hours, overtime_multiplier_bps,
             doubletime_multiplier_bps, break_after_minutes,
             break_duration_minutes, 1 AS rank
        FROM restaurant_labor_policies
       WHERE restaurant_id = NEW.restaurant_id
    ) p
   ORDER BY p.rank
   LIMIT 1;
  v_rules := COALESCE(v_rules, '{}'::jsonb);

  -- Fingerprint format is shared with restaurantPortalSchedulePay.js:
  -- date|HH:MM|HH:MM|role|location, SHA-256 hex.
  v_fingerprint := encode(sha256(convert_to(
    NEW.shift_date::text || '|' ||
    to_char(NEW.start_time, 'HH24:MI') || '|' ||
    to_char(NEW.end_time, 'HH24:MI') || '|' ||
    COALESCE(NEW.role_label, '') || '|' ||
    COALESCE(NEW.location_id::text, ''), 'UTF8')), 'hex');

  INSERT INTO business_staff_shift_versions
    (business_id, restaurant_id, location_id, shift_id, user_id,
     version_number, source, shift_date, start_time, end_time, role_label,
     shift_fingerprint, hourly_wage_cents, currency_code,
     jurisdiction_code, rule_snapshot, published_at, cancelled_at)
  VALUES
    (NEW.business_id, NEW.restaurant_id, NEW.location_id, NEW.id, NEW.user_id,
     COALESCE((SELECT MAX(version_number) FROM business_staff_shift_versions
                WHERE shift_id = NEW.id), 0) + 1,
     v_source, NEW.shift_date, NEW.start_time, NEW.end_time, NEW.role_label,
     v_fingerprint, v_wage, v_currency, v_jurisdiction, v_rules,
     NEW.published_at, NEW.cancelled_at);
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.capture_business_staff_shift_version() OWNER TO baseline_fixture_owner;

--
-- Name: capture_settlement_source_history(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.capture_settlement_source_history() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  kind TEXT := TG_ARGV[0];
  evidence JSONB;
  old_evidence JSONB;
  scope TEXT;
  currency TEXT;
BEGIN
  IF TG_OP = 'DELETE' THEN
    evidence := settlement_source_projection(kind, to_jsonb(OLD));
  ELSE
    evidence := settlement_source_projection(kind, to_jsonb(NEW));
  END IF;
  IF TG_OP = 'UPDATE' THEN
    old_evidence := settlement_source_projection(kind, to_jsonb(OLD));
    IF evidence = old_evidence THEN RETURN NEW; END IF;
  END IF;
  scope := CASE kind WHEN 'business_invoice' THEN evidence->>'business_id'
    WHEN 'helper_job' THEN evidence->>'assigned_helper_id' ELSE evidence->>'payee_id' END;
  currency := upper(CASE kind WHEN 'helper_payment' THEN evidence->>'currency'
    ELSE evidence->>'currency_code' END);
  INSERT INTO settlement_source_history(source_kind, source_id, scope_id, currency_code, operation, source)
    VALUES(kind, evidence->>'id', scope, currency, lower(TG_OP), evidence);
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.capture_settlement_source_history() OWNER TO baseline_fixture_owner;

--
-- Name: career_openings_require_pay(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.career_openings_require_pay() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.status = 'open'
     AND (TG_OP = 'INSERT'
          OR OLD.status IS DISTINCT FROM 'open'
          OR OLD.compensation_min IS DISTINCT FROM NEW.compensation_min
          OR OLD.compensation_max IS DISTINCT FROM NEW.compensation_max)
     AND (NEW.compensation_min IS NULL OR NEW.compensation_max IS NULL) THEN
    RAISE EXCEPTION 'career opening needs a pay range before it can be published'
      USING ERRCODE = '23514', CONSTRAINT = 'career_openings_pay_required';
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.career_openings_require_pay() OWNER TO baseline_fixture_owner;

--
-- Name: career_share_events_append_only(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.career_share_events_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  -- Deletes are allowed for erasure, and when the account itself is gone
  -- (ON DELETE CASCADE from users), so account deletion never fails here.
  IF TG_OP = 'DELETE' AND (current_setting('careers.erasure', true) = 'on'
      OR NOT EXISTS (SELECT 1 FROM users u WHERE u.id = OLD.user_id)) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'career_profile_share_events is append-only' USING ERRCODE = '42501';
END $$;


ALTER FUNCTION public.career_share_events_append_only() OWNER TO baseline_fixture_owner;

--
-- Name: check_appointment_overlap(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.check_appointment_overlap() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.status IN ('requested', 'confirmed', 'in_progress') AND EXISTS(
    SELECT 1
      FROM appointments a
     WHERE a.helper_id = NEW.helper_id
       AND a.id IS DISTINCT FROM NEW.id
       AND a.status IN ('requested', 'confirmed', 'in_progress')
       AND NEW.scheduled_start_time < a.scheduled_end_time
       AND NEW.scheduled_end_time > a.scheduled_start_time
  ) THEN
    RAISE EXCEPTION 'Helper unavailable at this time - slot already booked';
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.check_appointment_overlap() OWNER TO baseline_fixture_owner;

--
-- Name: clear_terminal_didit_session_payload(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.clear_terminal_didit_session_payload() RETURNS trigger
    LANGUAGE plpgsql
    AS $$ BEGIN
  IF NEW.didit_status IN ('verified','approved','failed','duplicate','declined','expired','skipped') THEN
    NEW.didit_session_payload_ciphertext := NULL;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.clear_terminal_didit_session_payload() OWNER TO baseline_fixture_owner;

SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: oxsteed_credit_audit_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_audit_events (
    id bigint NOT NULL,
    action_type character varying(80) NOT NULL,
    actor_user_id uuid,
    customer_id uuid,
    partner_id bigint,
    resource_type character varying(80) NOT NULL,
    resource_id character varying(160) NOT NULL,
    reason text,
    correlation_id character varying(160),
    request_ip inet,
    before_state jsonb,
    after_state jsonb,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    previous_event_hash character varying(64),
    event_hash character varying(64) NOT NULL
);


ALTER TABLE public.oxsteed_credit_audit_events OWNER TO baseline_fixture_owner;

--
-- Name: compute_oxsteed_credit_audit_event_hash(text, public.oxsteed_credit_audit_events); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.compute_oxsteed_credit_audit_event_hash(p_previous_event_hash text, p_event public.oxsteed_credit_audit_events) RETURNS character varying
    LANGUAGE sql IMMUTABLE
    AS $_$
  SELECT encode(
    digest(
      COALESCE($1, '') || ':' || $2.id::TEXT || ':' || EXTRACT(EPOCH FROM $2.created_at)::TEXT || ':' ||
      jsonb_build_object(
        'action_type', $2.action_type,
        'actor_user_id', $2.actor_user_id,
        'customer_id', $2.customer_id,
        'partner_id', $2.partner_id,
        'resource_type', $2.resource_type,
        'resource_id', $2.resource_id,
        'reason', $2.reason,
        'correlation_id', $2.correlation_id,
        'request_ip', $2.request_ip::TEXT,
        'before_state', $2.before_state,
        'after_state', $2.after_state,
        'metadata', COALESCE($2.metadata, '{}'::JSONB)
      )::TEXT,
      'sha256'
    ),
    'hex'
  );
$_$;


ALTER FUNCTION public.compute_oxsteed_credit_audit_event_hash(p_previous_event_hash text, p_event public.oxsteed_credit_audit_events) OWNER TO baseline_fixture_owner;

--
-- Name: corp_assignments_touch_updated_at(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.corp_assignments_touch_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.corp_assignments_touch_updated_at() OWNER TO baseline_fixture_owner;

--
-- Name: credit_add_business_days(timestamp with time zone, integer, character); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.credit_add_business_days(start_at timestamp with time zone, days integer, calendar character) RETURNS timestamp with time zone
    LANGUAGE plpgsql STABLE
    AS $$
DECLARE
  d DATE := (start_at AT TIME ZONE 'UTC')::date;
  added INTEGER := 0;
BEGIN
  IF start_at IS NULL THEN RETURN NULL; END IF;
  IF days IS NULL OR days <= 0 THEN RETURN start_at; END IF;
  WHILE added < days LOOP
    d := d + 1;
    IF EXTRACT(ISODOW FROM d) < 6
       AND NOT EXISTS (SELECT 1 FROM credit_business_holidays h WHERE h.country_code = calendar AND h.holiday_date = d) THEN
      added := added + 1;
    END IF;
  END LOOP;
  RETURN (d + ((start_at AT TIME ZONE 'UTC')::time)) AT TIME ZONE 'UTC';
END;
$$;


ALTER FUNCTION public.credit_add_business_days(start_at timestamp with time zone, days integer, calendar character) OWNER TO baseline_fixture_owner;

--
-- Name: credit_audit_anchor_immutable(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.credit_audit_anchor_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Audit anchors cannot be deleted' USING ERRCODE = '23514';
  END IF;
  IF NEW.payload IS DISTINCT FROM OLD.payload OR NEW.payload_sha256 IS DISTINCT FROM OLD.payload_sha256
     OR NEW.previous_anchor_sha256 IS DISTINCT FROM OLD.previous_anchor_sha256 OR NEW.anchor_date IS DISTINCT FROM OLD.anchor_date THEN
    RAISE EXCEPTION 'Audit anchor payloads are immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.credit_audit_anchor_immutable() OWNER TO baseline_fixture_owner;

--
-- Name: credit_dispute_calendar(uuid); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.credit_dispute_calendar(customer uuid) RETURNS character
    LANGUAGE sql STABLE
    AS $_$
  SELECT COALESCE(
    (SELECT CASE WHEN u.country ~ '^[A-Za-z]{2}$' THEN UPPER(u.country) END FROM users u WHERE u.id = customer),
    'US')::CHAR(2);
$_$;


ALTER FUNCTION public.credit_dispute_calendar(customer uuid) OWNER TO baseline_fixture_owner;

--
-- Name: credit_dispute_window(uuid, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.credit_dispute_window(customer uuid, notified timestamp with time zone) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
  -- Regulation E style extended window: the account was opened within the
  -- 30 days before the customer notified us.
  SELECT COALESCE(MIN(a.created_at) > notified - INTERVAL '30 days', FALSE)
    FROM oxsteed_credit_accounts a
   WHERE a.customer_id = customer AND a.account_type = 'customer_wallet';
$$;


ALTER FUNCTION public.credit_dispute_window(customer uuid, notified timestamp with time zone) OWNER TO baseline_fixture_owner;

--
-- Name: credit_kyc_name_change_trigger(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.credit_kyc_name_change_trigger() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF (NEW.first_name IS DISTINCT FROM OLD.first_name OR NEW.last_name IS DISTINCT FROM OLD.last_name)
     AND EXISTS (SELECT 1 FROM oxsteed_credit_identity_verifications v
                  WHERE v.customer_id = NEW.id AND v.status = 'verified' AND v.tier >= 1) THEN
    INSERT INTO credit_kyc_requirements (user_id, trigger, source_id, required_tier)
    VALUES (NEW.id, 'legal_name_change', NULL, 2)
    ON CONFLICT (user_id, trigger) WHERE status = 'open' DO NOTHING;
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'credit_kyc_name_change_trigger failed: %', SQLERRM;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.credit_kyc_name_change_trigger() OWNER TO baseline_fixture_owner;

--
-- Name: credit_sanctions_enqueue(text, text, text, text); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.credit_sanctions_enqueue(p_subject_type text, p_subject_id text, p_reason text, p_ref text) RETURNS void
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF p_subject_id IS NULL THEN RETURN; END IF;
  INSERT INTO credit_sanctions_screening_requests (subject_type, subject_id, reason, source_ref)
  VALUES (p_subject_type, p_subject_id, p_reason, p_ref)
  ON CONFLICT (subject_type, subject_id) WHERE processed_at IS NULL DO NOTHING;
EXCEPTION WHEN OTHERS THEN
  -- Never break signup or payments because the outbox write failed; the
  -- periodic population sweep re-enqueues unscreened subjects.
  RAISE WARNING 'credit_sanctions_enqueue failed: %', SQLERRM;
END;
$$;


ALTER FUNCTION public.credit_sanctions_enqueue(p_subject_type text, p_subject_id text, p_reason text, p_ref text) OWNER TO baseline_fixture_owner;

--
-- Name: credit_sanctions_payments_trigger(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.credit_sanctions_payments_trigger() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.captured_at IS NOT NULL AND (TG_OP = 'INSERT' OR OLD.captured_at IS NULL) THEN
    PERFORM credit_sanctions_enqueue('customer', NEW.payer_id::text, 'payment_capture', 'payment:' || NEW.id);
    PERFORM credit_sanctions_enqueue('customer', NEW.payee_id::text, 'payment_capture', 'payment:' || NEW.id);
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.credit_sanctions_payments_trigger() OWNER TO baseline_fixture_owner;

--
-- Name: credit_sanctions_tips_trigger(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.credit_sanctions_tips_trigger() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  PERFORM credit_sanctions_enqueue('customer', NEW.customer_id::text, 'tip', 'tip:' || NEW.id);
  PERFORM credit_sanctions_enqueue('customer', NEW.helper_id::text, 'tip', 'tip:' || NEW.id);
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.credit_sanctions_tips_trigger() OWNER TO baseline_fixture_owner;

--
-- Name: credit_sanctions_users_trigger(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.credit_sanctions_users_trigger() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM credit_sanctions_enqueue('customer', NEW.id::text, 'signup', NULL);
  ELSIF NEW.first_name IS DISTINCT FROM OLD.first_name OR NEW.last_name IS DISTINCT FROM OLD.last_name OR NEW.country IS DISTINCT FROM OLD.country THEN
    PERFORM credit_sanctions_enqueue('customer', NEW.id::text, 'profile_change', NULL);
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.credit_sanctions_users_trigger() OWNER TO baseline_fixture_owner;

--
-- Name: credit_wage_consent_append_only(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.credit_wage_consent_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  -- Rows go only with their user (ON DELETE CASCADE after account
  -- deletion): by then the parent row is no longer visible.
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = OLD.user_id) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Wage-payment consent history is append-only' USING ERRCODE = '23514';
END;
$$;


ALTER FUNCTION public.credit_wage_consent_append_only() OWNER TO baseline_fixture_owner;

--
-- Name: customer_event_append(uuid, timestamp with time zone, text, text, text, uuid, text, text, jsonb, text); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.customer_event_append(p_customer uuid, p_occurred timestamp with time zone, p_source text, p_type text, p_actor_type text, p_actor uuid, p_entity_type text, p_entity_id text, p_changes jsonb, p_dedupe text) RETURNS bigint
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_prev CHAR(64);
  v_hash CHAR(64);
  v_id   BIGINT;
  v_changes JSONB := COALESCE(p_changes, '{}'::jsonb);
BEGIN
  SELECT id INTO v_id FROM customer_events WHERE dedupe_key = p_dedupe;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('customer_events:' || p_customer::text, 0));
  SELECT id INTO v_id FROM customer_events WHERE dedupe_key = p_dedupe;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  SELECT event_hash INTO v_prev FROM customer_events
   WHERE customer_id = p_customer ORDER BY id DESC LIMIT 1;
  v_hash := encode(sha256(convert_to(concat_ws('|',
    COALESCE(v_prev, ''), p_customer::text, to_char(p_occurred AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'),
    p_source, p_type, p_actor_type, COALESCE(p_actor::text, ''), COALESCE(p_entity_type, ''),
    COALESCE(p_entity_id, ''), v_changes::text, p_dedupe), 'UTF8')), 'hex');
  INSERT INTO customer_events (customer_id, occurred_at, source, event_type, actor_type, actor_id,
    entity_type, entity_id, changes, dedupe_key, previous_hash, event_hash)
  VALUES (p_customer, p_occurred, p_source, left(p_type, 120), p_actor_type, p_actor,
    left(p_entity_type, 60), left(p_entity_id, 160), v_changes, left(p_dedupe, 255), v_prev, v_hash)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;


ALTER FUNCTION public.customer_event_append(p_customer uuid, p_occurred timestamp with time zone, p_source text, p_type text, p_actor_type text, p_actor uuid, p_entity_type text, p_entity_id text, p_changes jsonb, p_dedupe text) OWNER TO baseline_fixture_owner;

--
-- Name: customer_event_capture(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.customer_event_capture() RETURNS trigger
    LANGUAGE plpgsql
    AS $_$
DECLARE
  v_uuid_re CONSTANT TEXT := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
BEGIN
  -- Transition keys carry the transaction id and a microsecond clock so a
  -- status that is re-entered later (open -> pending -> open) is recorded
  -- again, while a retried drain still collapses on the same key.
  IF TG_TABLE_NAME = 'admin_audit_log' THEN
    IF NEW.target_type = 'user' AND NEW.target_id ~ v_uuid_re THEN
      INSERT INTO customer_event_inbox (customer_id, occurred_at, source, event_type, actor_type, actor_id,
        entity_type, entity_id, changes, dedupe_key)
      VALUES (NEW.target_id::uuid, NEW.created_at, 'admin_audit', 'admin.' || left(NEW.action, 110),
        CASE WHEN NEW.admin_id IS NULL THEN 'system' ELSE 'admin' END, NEW.admin_id,
        'admin_action', NEW.id::text, customer_event_redact_diff(NEW.before_state, NEW.after_state),
        'admin_audit:' || NEW.id);
    END IF;
  ELSIF TG_TABLE_NAME = 'user_login_history' THEN
    IF NEW.user_id IS NOT NULL THEN
      INSERT INTO customer_event_inbox (customer_id, occurred_at, source, event_type, actor_type, actor_id,
        entity_type, entity_id, changes, dedupe_key)
      VALUES (NEW.user_id, COALESCE(NEW.login_at, NEW.created_at, NOW()), 'login',
        CASE WHEN NEW.success THEN 'login.succeeded' ELSE 'login.failed' END, 'customer', NEW.user_id,
        'login', NEW.id::text, jsonb_strip_nulls(jsonb_build_object('country', NEW.country_code)),
        'login:' || NEW.id);
    END IF;
  ELSIF TG_TABLE_NAME = 'payments' THEN
    IF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status THEN
      INSERT INTO customer_event_inbox (customer_id, occurred_at, source, event_type, actor_type, actor_id,
        entity_type, entity_id, changes, dedupe_key)
      SELECT p.uid, COALESCE(NEW.updated_at, NOW()), 'payment', 'payment.' || COALESCE(NEW.status, 'unknown'),
        'system', NULL, 'payment', NEW.id::text,
        jsonb_build_object('status', jsonb_build_object('from', CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD.status) END, 'to', to_jsonb(NEW.status)),
                           'role', p.role),
        'payment:' || NEW.id || ':' || COALESCE(NEW.status, '') || ':' || p.uid || ':' || txid_current() || '.' || (extract(epoch FROM clock_timestamp()) * 1000000)::bigint
      FROM (VALUES (NEW.payer_id, 'payer'), (NEW.payee_id, 'payee')) AS p(uid, role)
      WHERE p.uid IS NOT NULL;
    END IF;
  ELSIF TG_TABLE_NAME = 'support_tickets' THEN
    IF NEW.user_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status) THEN
      INSERT INTO customer_event_inbox (customer_id, occurred_at, source, event_type, actor_type, actor_id,
        entity_type, entity_id, changes, dedupe_key)
      VALUES (NEW.user_id, COALESCE(NEW.updated_at, NOW()), 'support', 'support_ticket.' || COALESCE(NEW.status, 'unknown'),
        CASE WHEN TG_OP = 'INSERT' THEN 'customer' ELSE 'system' END, CASE WHEN TG_OP = 'INSERT' THEN NEW.user_id END,
        'support_ticket', NEW.id::text,
        jsonb_build_object('status', jsonb_build_object('from', CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD.status) END, 'to', to_jsonb(NEW.status))),
        'support_ticket:' || NEW.id || ':' || COALESCE(NEW.status, '') || ':' || txid_current() || '.' || (extract(epoch FROM clock_timestamp()) * 1000000)::bigint);
    END IF;
  ELSIF TG_TABLE_NAME = 'support_conversations' THEN
    IF NEW.customer_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status) THEN
      INSERT INTO customer_event_inbox (customer_id, occurred_at, source, event_type, actor_type, actor_id,
        entity_type, entity_id, changes, dedupe_key)
      VALUES (NEW.customer_id, COALESCE(NEW.updated_at, NOW()), 'support', 'support_ticket.' || COALESCE(NEW.status, 'unknown'),
        CASE WHEN TG_OP = 'INSERT' THEN 'customer' ELSE 'system' END, CASE WHEN TG_OP = 'INSERT' THEN NEW.customer_id END,
        'support_ticket', NEW.id::text,
        jsonb_build_object('status', jsonb_build_object('from', CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD.status) END, 'to', to_jsonb(NEW.status))),
        'support_ticket:' || NEW.id || ':' || COALESCE(NEW.status, '') || ':' || txid_current() || '.' || (extract(epoch FROM clock_timestamp()) * 1000000)::bigint);
    END IF;
  ELSIF TG_TABLE_NAME = 'food_orders' THEN
    IF NEW.customer_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status
        OR NEW.payment_status IS DISTINCT FROM OLD.payment_status) THEN
      INSERT INTO customer_event_inbox (customer_id, occurred_at, source, event_type, actor_type, actor_id,
        entity_type, entity_id, changes, dedupe_key)
      VALUES (NEW.customer_id, COALESCE(NEW.updated_at, NOW()), 'food_order', 'food_order.' || COALESCE(NEW.status, 'unknown'),
        'system', NULL, 'food_order', NEW.id::text,
        jsonb_build_object(
          'status', jsonb_build_object('from', CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD.status) END, 'to', to_jsonb(NEW.status)),
          'payment_status', jsonb_build_object('from', CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD.payment_status) END, 'to', to_jsonb(NEW.payment_status))),
        'food_order:' || NEW.id || ':' || COALESCE(NEW.status, '') || ':' || COALESCE(NEW.payment_status, '') || ':' || txid_current() || '.' || (extract(epoch FROM clock_timestamp()) * 1000000)::bigint);
    END IF;
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  -- The event log must never break the source write. A missed capture is
  -- repaired by the backfill walk; log it for operators.
  RAISE WARNING 'customer_event_capture skipped for %: %', TG_TABLE_NAME, SQLERRM;
  RETURN NULL;
END;
$_$;


ALTER FUNCTION public.customer_event_capture() OWNER TO baseline_fixture_owner;

--
-- Name: customer_event_redact_diff(jsonb, jsonb); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.customer_event_redact_diff(p_before jsonb, p_after jsonb) RETURNS jsonb
    LANGUAGE sql IMMUTABLE
    AS $$
  WITH b AS (SELECT CASE WHEN jsonb_typeof(p_before) = 'object' THEN p_before ELSE '{}'::jsonb END AS v),
       a AS (SELECT CASE WHEN jsonb_typeof(p_after) = 'object' THEN p_after ELSE '{}'::jsonb END AS v),
       keys AS (
         SELECT k FROM (SELECT jsonb_object_keys((SELECT v FROM b)) AS k
                        UNION SELECT jsonb_object_keys((SELECT v FROM a))) s
         WHERE ((SELECT v FROM b) -> k) IS DISTINCT FROM ((SELECT v FROM a) -> k)
         ORDER BY k LIMIT 40)
  SELECT COALESCE(jsonb_object_agg(k,
    CASE
      WHEN k ~* '(email|phone|name|address|street|zip|postal|password|token|secret|ssn|tax|dob|birth|ip|agent|card|account_number|iban|routing|note|description|reason|message|content|body|comment|text|holder|fingerprint|geo|lat|lng|location)'
        THEN jsonb_build_object('changed', true, 'redacted', true)
      WHEN jsonb_typeof((SELECT v FROM b) -> k) IN ('object', 'array')
        OR jsonb_typeof((SELECT v FROM a) -> k) IN ('object', 'array')
        THEN jsonb_build_object('changed', true)
      WHEN length(COALESCE(((SELECT v FROM b) ->> k), '')) > 80 OR length(COALESCE(((SELECT v FROM a) ->> k), '')) > 80
        THEN jsonb_build_object('changed', true)
      ELSE jsonb_build_object('from', (SELECT v FROM b) -> k, 'to', (SELECT v FROM a) -> k)
    END), '{}'::jsonb)
  FROM keys;
$$;


ALTER FUNCTION public.customer_event_redact_diff(p_before jsonb, p_after jsonb) OWNER TO baseline_fixture_owner;

--
-- Name: customer_events_reject_change(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.customer_events_reject_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'customer_events is append-only; % is not permitted', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$;


ALTER FUNCTION public.customer_events_reject_change() OWNER TO baseline_fixture_owner;

--
-- Name: delivery_price_immutable(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.delivery_price_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD.quote_id IS NOT NULL AND (NEW.quote_id,NEW.customer_total_cents,NEW.driver_payout_cents,NEW.price_snapshot)
    IS DISTINCT FROM (OLD.quote_id,OLD.customer_total_cents,OLD.driver_payout_cents,OLD.price_snapshot) THEN
    RAISE EXCEPTION 'Delivery accepted pricing is immutable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.delivery_price_immutable() OWNER TO baseline_fixture_owner;

--
-- Name: delivery_quote_immutable(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.delivery_quote_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF (NEW.input_snapshot,NEW.price_snapshot,NEW.request_hash,NEW.customer_total_cents,NEW.driver_payout_cents,
      NEW.currency,NEW.pricing_version,NEW.expires_at,NEW.customer_user_id)
     IS DISTINCT FROM
     (OLD.input_snapshot,OLD.price_snapshot,OLD.request_hash,OLD.customer_total_cents,OLD.driver_payout_cents,
      OLD.currency,OLD.pricing_version,OLD.expires_at,OLD.customer_user_id)
     OR (OLD.accepted_at IS NOT NULL AND (NEW.accepted_at,NEW.delivery_job_id,NEW.accepted_by_user_id)
         IS DISTINCT FROM (OLD.accepted_at,OLD.delivery_job_id,OLD.accepted_by_user_id)) THEN
    RAISE EXCEPTION 'Accepted quote and pricing inputs are immutable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.delivery_quote_immutable() OWNER TO baseline_fixture_owner;

--
-- Name: derive_users_internal_system_classification(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.derive_users_internal_system_classification() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.is_internal_contact_domain := users_internal_system_classification(NEW.email);
  RETURN NEW;
END $$;


ALTER FUNCTION public.derive_users_internal_system_classification() OWNER TO baseline_fixture_owner;

--
-- Name: enforce_booking_request_state_integrity(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.enforce_booking_request_state_integrity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  old_status TEXT := OLD.status::text;
  new_status TEXT := NEW.status::text;
BEGIN
  IF old_status IS DISTINCT FROM new_status THEN
    IF old_status IN ('declined', 'cancelled', 'accepted_cancelled', 'completed') THEN
      RAISE EXCEPTION 'Terminal booking request status % cannot change', old_status
        USING ERRCODE = '23514';
    END IF;

    IF old_status = 'accepted' AND new_status NOT IN ('accepted_cancelled', 'completed') THEN
      RAISE EXCEPTION 'Accepted booking requests may only transition to accepted_cancelled or completed, not to %', new_status
        USING ERRCODE = '23514';
    END IF;

    IF old_status = 'expired' AND new_status <> 'cancelled' THEN
      RAISE EXCEPTION 'Expired booking requests may only transition to cancelled, not to %', new_status
        USING ERRCODE = '23514';
    END IF;

    IF old_status = 'counter_proposed'
       AND new_status NOT IN ('accepted', 'declined', 'expired', 'cancelled', 'pending') THEN
      RAISE EXCEPTION 'Invalid booking request transition: counter_proposed -> %', new_status
        USING ERRCODE = '23514';
    END IF;

    IF old_status = 'pending'
       AND new_status NOT IN ('accepted', 'declined', 'expired', 'cancelled', 'counter_proposed') THEN
      RAISE EXCEPTION 'Invalid booking request transition: pending -> %', new_status
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.enforce_booking_request_state_integrity() OWNER TO baseline_fixture_owner;

--
-- Name: enforce_consulting_payment_terminal_integrity(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.enforce_consulting_payment_terminal_integrity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD.status = 'refunded' AND NEW.status <> 'refunded' THEN
    RAISE EXCEPTION 'Refunded consulting payments cannot be reopened'
      USING ERRCODE = '23514';
  END IF;

  IF OLD.status = 'completed' AND NEW.status NOT IN ('completed', 'refunded') THEN
    RAISE EXCEPTION 'Completed consulting payments may only remain completed or become refunded'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.enforce_consulting_payment_terminal_integrity() OWNER TO baseline_fixture_owner;

--
-- Name: enforce_delivery_payment_state_integrity(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.enforce_delivery_payment_state_integrity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  old_status TEXT := OLD.status::text;
  new_status TEXT := NEW.status::text;
BEGIN
  IF old_status IS DISTINCT FROM new_status THEN
    IF old_status IN ('refunded', 'cancelled') THEN
      RAISE EXCEPTION 'Terminal delivery payment status % cannot change', old_status
        USING ERRCODE = '23514';
    END IF;

    IF old_status = 'paid' AND new_status <> 'refunded' THEN
      RAISE EXCEPTION 'Paid delivery payments may only transition to refunded, not to %', new_status
        USING ERRCODE = '23514';
    END IF;

    IF old_status = 'failed' AND new_status <> 'pending' THEN
      RAISE EXCEPTION 'Failed delivery payments may only be retried via pending, not %', new_status
        USING ERRCODE = '23514';
    END IF;

    IF old_status = 'pending'
       AND new_status NOT IN ('paid', 'failed', 'cancelled') THEN
      RAISE EXCEPTION 'Invalid delivery payment transition: pending -> %', new_status
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.enforce_delivery_payment_state_integrity() OWNER TO baseline_fixture_owner;

--
-- Name: enforce_food_order_terminal_integrity(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.enforce_food_order_terminal_integrity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD.status = 'refunded' AND NEW.status <> 'refunded' THEN
    RAISE EXCEPTION 'refunded food order cannot be reopened'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.status = 'completed' AND NEW.status NOT IN ('completed', 'refunded') THEN
    RAISE EXCEPTION 'completed food order cannot move backward'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.status = 'cancelled' AND NEW.status NOT IN ('cancelled', 'refunded') THEN
    RAISE EXCEPTION 'cancelled food order cannot be reopened'
      USING ERRCODE = 'check_violation';
  END IF;

  IF OLD.payment_status = 'refunded' AND NEW.payment_status <> 'refunded' THEN
    RAISE EXCEPTION 'refunded food order payment cannot be reopened'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.enforce_food_order_terminal_integrity() OWNER TO baseline_fixture_owner;

--
-- Name: enforce_fraud_case_terminal_integrity(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.enforce_fraud_case_terminal_integrity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD.status IN ('resolved', 'dismissed')
     AND NEW.status NOT IN ('resolved', 'dismissed', 'open') THEN
    RAISE EXCEPTION 'Resolved or dismissed fraud cases may only remain terminal or be reopened to open'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.status IN ('resolved', 'dismissed') AND NEW.resolved_at IS NULL THEN
    RAISE EXCEPTION 'Resolved or dismissed fraud cases require a resolution timestamp'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.enforce_fraud_case_terminal_integrity() OWNER TO baseline_fixture_owner;

--
-- Name: enforce_helper_capacity_limits(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.enforce_helper_capacity_limits() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
 daily_limit INTEGER;
 travel_minutes INTEGER;
 zone TEXT;
 day DATE;
 count_booked INTEGER;
BEGIN
 IF NEW.helper_id IS NULL OR NEW.status NOT IN ('requested','confirmed','in_progress') THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND NEW.helper_id IS NOT DISTINCT FROM OLD.helper_id
  AND NEW.scheduled_start_time IS NOT DISTINCT FROM OLD.scheduled_start_time
  AND NEW.scheduled_end_time IS NOT DISTINCT FROM OLD.scheduled_end_time
  AND OLD.status IN ('requested','confirmed','in_progress') THEN RETURN NEW; END IF;
 PERFORM pg_advisory_xact_lock(hashtext('appointments:'||NEW.helper_id::text));
 SELECT daily_job_limit,travel_buffer_minutes INTO daily_limit,travel_minutes FROM helper_profiles WHERE user_id=NEW.helper_id;
 IF daily_limit IS NULL AND COALESCE(travel_minutes,0)=0 THEN RETURN NEW; END IF;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM pg_timezone_names WHERE name=u.timezone) THEN u.timezone ELSE 'UTC' END INTO zone FROM users u WHERE u.id=NEW.helper_id;
 zone:=COALESCE(zone,'UTC');
 IF daily_limit IS NOT NULL THEN
  FOR day IN SELECT generate_series((NEW.scheduled_start_time AT TIME ZONE zone)::date,
    ((NEW.scheduled_end_time-INTERVAL '1 microsecond') AT TIME ZONE zone)::date,INTERVAL '1 day')::date LOOP
   SELECT COUNT(*) INTO count_booked FROM appointments a
    WHERE a.helper_id=NEW.helper_id AND a.id IS DISTINCT FROM NEW.id
     AND (NEW.job_id IS NULL OR a.job_id IS DISTINCT FROM NEW.job_id)
     AND a.status IN ('requested','confirmed','in_progress','completed')
     AND (a.scheduled_start_time AT TIME ZONE zone)<day+1 AND (a.scheduled_end_time AT TIME ZONE zone)>day;
   IF count_booked>=daily_limit THEN
    RAISE EXCEPTION 'helper_daily_capacity' USING ERRCODE='23514',CONSTRAINT='helper_daily_capacity';
   END IF;
  END LOOP;
 END IF;
 IF COALESCE(travel_minutes,0)>0 AND EXISTS(
  SELECT 1 FROM appointments a WHERE a.helper_id=NEW.helper_id AND a.id IS DISTINCT FROM NEW.id
   AND (NEW.job_id IS NULL OR a.job_id IS DISTINCT FROM NEW.job_id)
   AND a.status IN ('requested','confirmed','in_progress')
   AND a.scheduled_start_time<NEW.scheduled_end_time+make_interval(mins=>travel_minutes)
   AND a.scheduled_end_time>NEW.scheduled_start_time-make_interval(mins=>travel_minutes)
 ) THEN
  RAISE EXCEPTION 'helper_travel_conflict' USING ERRCODE='23514',CONSTRAINT='helper_travel_conflict';
 END IF;
 RETURN NEW;
END $$;


ALTER FUNCTION public.enforce_helper_capacity_limits() OWNER TO baseline_fixture_owner;

--
-- Name: enforce_local_delivery_state_integrity(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.enforce_local_delivery_state_integrity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  old_status TEXT := OLD.status::text;
  new_status TEXT := NEW.status::text;
BEGIN
  IF NEW.helper_user_id IS NOT NULL AND NEW.internal_driver_user_id IS NOT NULL THEN
    RAISE EXCEPTION 'Delivery cannot have both marketplace and internal owners'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.internal_driver_user_id IS NOT NULL AND NEW.fulfillment_source <> 'internal' THEN
    RAISE EXCEPTION 'Internal driver requires internal fulfillment source'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.helper_user_id IS NOT NULL AND NEW.fulfillment_source <> 'marketplace' THEN
    RAISE EXCEPTION 'Marketplace helper requires marketplace fulfillment source'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.status::text IN ('delivered', 'returned', 'cancelled')
     AND old_status NOT IN ('delivered', 'returned', 'cancelled') THEN
    IF NEW.status::text = 'delivered'
       AND (NEW.delivered_at IS NULL OR NEW.proof_verified_at IS NULL) THEN
      RAISE EXCEPTION 'Delivery completion requires verified proof and completion time'
        USING ERRCODE = '23514';
    END IF;
    IF NEW.status::text = 'returned'
       AND (NEW.returned_at IS NULL OR NEW.proof_verified_at IS NULL) THEN
      RAISE EXCEPTION 'Return completion requires verified proof and return time'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF old_status IS DISTINCT FROM new_status THEN
    IF old_status IN ('delivered', 'returned', 'cancelled') THEN
      RAISE EXCEPTION 'Terminal delivery status cannot be changed'
        USING ERRCODE = '23514';
    END IF;

    IF NOT (
      (old_status = 'posted' AND new_status IN ('assigned', 'cancelled'))
      OR (old_status = 'assigned' AND new_status IN ('picked_up', 'cancelled', 'failed', 'posted'))
      OR (old_status = 'picked_up' AND new_status IN ('in_transit', 'failed'))
      OR (old_status = 'in_transit' AND new_status IN ('delivered', 'failed'))
      OR (old_status = 'failed' AND new_status IN ('assigned', 'picked_up', 'in_transit', 'returned'))
    ) THEN
      RAISE EXCEPTION 'Invalid delivery status transition: % -> %', old_status, new_status
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.status::text = 'assigned'
     AND NEW.helper_user_id IS NULL
     AND NEW.internal_driver_user_id IS NULL THEN
    RAISE EXCEPTION 'Assigned delivery requires an owner'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.dispatch_state = 'marketplace_posted'
     AND (NEW.fulfillment_source <> 'marketplace'
       OR NEW.helper_user_id IS NOT NULL
       OR NEW.internal_driver_user_id IS NOT NULL
       OR NEW.vehicle_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Marketplace-posted delivery cannot retain an assignment'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.dispatch_state = 'internal_assigned'
     AND (NEW.fulfillment_source <> 'internal'
       OR NEW.internal_driver_user_id IS NULL
       OR NEW.vehicle_id IS NULL
       OR NEW.helper_user_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Internal-assigned delivery requires an internal driver and vehicle'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.status::text = 'failed' AND NEW.dispatch_state <> 'exception' THEN
    RAISE EXCEPTION 'Failed delivery must remain in exception dispatch state'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.status::text = 'returned' AND NEW.dispatch_state <> 'returned' THEN
    RAISE EXCEPTION 'Returned delivery must remain in returned dispatch state'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.status::text = 'delivered' AND NEW.dispatch_state <> 'completed' THEN
    RAISE EXCEPTION 'Delivered delivery must remain in completed dispatch state'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.enforce_local_delivery_state_integrity() OWNER TO baseline_fixture_owner;

--
-- Name: enforce_marketplace_order_state_integrity(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.enforce_marketplace_order_state_integrity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  old_status TEXT := OLD.status::text;
  new_status TEXT := NEW.status::text;
BEGIN
  IF old_status IS DISTINCT FROM new_status THEN
    IF old_status IN ('cancelled', 'refunded') THEN
      RAISE EXCEPTION 'Terminal marketplace order status % cannot change', old_status
        USING ERRCODE = '23514';
    END IF;

    IF old_status = 'completed' AND new_status <> 'refunded' THEN
      RAISE EXCEPTION 'Completed marketplace orders may only transition to refunded, not to %', new_status
        USING ERRCODE = '23514';
    END IF;

    IF old_status = 'processing'
       AND new_status NOT IN ('completed', 'cancelled', 'refunded') THEN
      RAISE EXCEPTION 'Invalid marketplace order transition: processing -> %', new_status
        USING ERRCODE = '23514';
    END IF;

    IF old_status = 'paid'
       AND new_status NOT IN ('processing', 'cancelled', 'refunded') THEN
      RAISE EXCEPTION 'Invalid marketplace order transition: paid -> %', new_status
        USING ERRCODE = '23514';
    END IF;

    IF old_status = 'pending' AND new_status NOT IN ('paid', 'cancelled') THEN
      RAISE EXCEPTION 'Invalid marketplace order transition: pending -> %', new_status
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.enforce_marketplace_order_state_integrity() OWNER TO baseline_fixture_owner;

--
-- Name: enforce_payout_transaction_state_integrity(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.enforce_payout_transaction_state_integrity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  old_status TEXT := OLD.transaction_status::text;
  new_status TEXT := NEW.transaction_status::text;
BEGIN
  IF old_status IS DISTINCT FROM new_status THEN
    IF old_status = 'refunded' THEN
      RAISE EXCEPTION 'Refunded payout transactions are terminal and cannot change state'
        USING ERRCODE = '23514';
    END IF;

    IF old_status = 'completed' AND new_status <> 'refunded' THEN
      RAISE EXCEPTION 'Completed payout transactions may only transition to refunded, not to %', new_status
        USING ERRCODE = '23514';
    END IF;

    IF old_status = 'failed' AND new_status NOT IN ('initiated', 'processing') THEN
      RAISE EXCEPTION 'Failed payout transactions may only be retried via initiated or processing, not %', new_status
        USING ERRCODE = '23514';
    END IF;

    IF old_status = 'processing' AND new_status NOT IN ('completed', 'failed') THEN
      RAISE EXCEPTION 'Invalid payout transaction transition: processing -> %', new_status
        USING ERRCODE = '23514';
    END IF;

    IF old_status = 'initiated' AND new_status NOT IN ('processing', 'failed') THEN
      RAISE EXCEPTION 'Invalid payout transaction transition: initiated -> %', new_status
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.enforce_payout_transaction_state_integrity() OWNER TO baseline_fixture_owner;

--
-- Name: enforce_purchase_order_state_integrity(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.enforce_purchase_order_state_integrity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  old_status TEXT := OLD.status::text;
  new_status TEXT := NEW.status::text;
  allowed TEXT[];
BEGIN
  IF old_status IS DISTINCT FROM new_status THEN
    allowed := CASE old_status
      WHEN 'draft'                THEN ARRAY['quoted', 'cancelled']
      WHEN 'quoted'               THEN ARRAY['approved', 'cancelled', 'draft']
      WHEN 'approved'            THEN ARRAY['awaiting_deposit', 'cancelled']
      WHEN 'awaiting_deposit'    THEN ARRAY['deposit_collected', 'cancelled']
      WHEN 'deposit_collected'   THEN ARRAY['placed_with_supplier', 'cancelled']
      WHEN 'placed_with_supplier' THEN ARRAY['in_production', 'cancelled']
      WHEN 'in_production'       THEN ARRAY['production_complete', 'cancelled']
      WHEN 'production_complete' THEN ARRAY['ready_for_pickup']
      WHEN 'ready_for_pickup'    THEN ARRAY['in_transit']
      WHEN 'in_transit'          THEN ARRAY['customs_review', 'warehoused']
      WHEN 'customs_review'      THEN ARRAY['cleared', 'in_transit']
      WHEN 'cleared'             THEN ARRAY['warehoused']
      WHEN 'warehoused'          THEN ARRAY['allocated']
      WHEN 'allocated'           THEN ARRAY['fulfilled']
      WHEN 'fulfilled'           THEN ARRAY['closed']
      WHEN 'closed'              THEN ARRAY[]::TEXT[]
      WHEN 'cancelled'           THEN ARRAY[]::TEXT[]
      ELSE NULL
    END;

    IF allowed IS NOT NULL AND NOT (new_status = ANY (allowed)) THEN
      RAISE EXCEPTION 'Invalid purchase order transition: % -> %', old_status, new_status
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.enforce_purchase_order_state_integrity() OWNER TO baseline_fixture_owner;

--
-- Name: enforce_support_case_terminal_integrity(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.enforce_support_case_terminal_integrity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD.status = 'closed' AND NEW.status NOT IN ('closed', 'open') THEN
    RAISE EXCEPTION 'Closed support cases may only remain closed or be reopened to open'
      USING ERRCODE = '23514';
  END IF;

  IF OLD.status = 'resolved' AND NEW.status NOT IN ('resolved', 'closed', 'open') THEN
    RAISE EXCEPTION 'Resolved support cases may only remain resolved, close, or reopen to open'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.status = 'resolved' AND NEW.resolved_at IS NULL THEN
    RAISE EXCEPTION 'Resolved support cases require a resolution timestamp'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.status = 'closed' AND NEW.closed_at IS NULL THEN
    RAISE EXCEPTION 'Closed support cases require a closure timestamp'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.enforce_support_case_terminal_integrity() OWNER TO baseline_fixture_owner;

--
-- Name: enqueue_credit_card_security_notification(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.enqueue_credit_card_security_notification() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.resource_type = 'credit_card' AND NEW.customer_id IS NOT NULL THEN
    INSERT INTO oxsteed_credit_notification_outbox (card_audit_event_id, user_id, event_type, payload)
    VALUES (NEW.id, NEW.customer_id, 'card_security', jsonb_build_object(
      'eventType', 'card_security', 'action', NEW.action_type, 'cardId', NEW.resource_id,
      'auditEventId', NEW.id::text)) ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.enqueue_credit_card_security_notification() OWNER TO baseline_fixture_owner;

--
-- Name: enqueue_oxsteed_credit_hold_notification(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.enqueue_oxsteed_credit_hold_notification() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  notification_event_type TEXT;
BEGIN
  IF TG_OP = 'INSERT' AND NEW.status = 'active' THEN
    notification_event_type := 'hold_created';
  ELSIF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status THEN
    notification_event_type := CASE NEW.status
      WHEN 'captured' THEN 'hold_captured'
      WHEN 'released' THEN 'hold_released'
      WHEN 'expired' THEN 'hold_expired'
      ELSE NULL
    END;
  END IF;

  IF notification_event_type IS NULL THEN
    RETURN NEW;
  END IF;

  INSERT INTO oxsteed_credit_notification_outbox
    (hold_id, user_id, event_type, payload)
  VALUES (
    NEW.id,
    NEW.customer_id,
    notification_event_type,
    jsonb_build_object(
      'eventType', notification_event_type,
      'holdId', NEW.id::TEXT,
      'status', NEW.status,
      'amountCents', NEW.amount_cents,
      'currencyCode', NEW.currency_code,
      'partnerId', NEW.partner_id::TEXT,
      'referenceType', NEW.reference_type,
      'referenceId', NEW.reference_id,
      'expiresAt', NEW.expires_at
    )
  )
  ON CONFLICT (hold_id, user_id, event_type) WHERE hold_id IS NOT NULL DO NOTHING;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.enqueue_oxsteed_credit_hold_notification() OWNER TO baseline_fixture_owner;

--
-- Name: ensure_job_revision_partitions(integer); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.ensure_job_revision_partitions(months_ahead integer DEFAULT 3) RETURNS integer
    LANGUAGE plpgsql
    AS $$
DECLARE
  start_month DATE := date_trunc('month', NOW())::date;
  m DATE;
  part_name TEXT;
  created INTEGER := 0;
BEGIN
  FOR i IN 0..GREATEST(months_ahead, 0) LOOP
    m := (start_month + make_interval(months => i))::date;
    part_name := 'job_revisions_' || to_char(m, 'YYYY_MM');
    IF to_regclass(part_name) IS NULL THEN
      EXECUTE format(
        'CREATE TABLE %I PARTITION OF job_revisions FOR VALUES FROM (%L) TO (%L)',
        part_name, m, (m + INTERVAL '1 month')::date
      );
      created := created + 1;
    END IF;
  END LOOP;
  RETURN created;
END $$;


ALTER FUNCTION public.ensure_job_revision_partitions(months_ahead integer) OWNER TO baseline_fixture_owner;

--
-- Name: entity_id_check_char(text); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.entity_id_check_char(eight_chars text) RETURNS text
    LANGUAGE plpgsql IMMUTABLE
    AS $$
DECLARE
  alphabet CONSTANT TEXT := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  sum INT := 0;
  i INT;
  v INT;
  addend INT;
BEGIN
  IF eight_chars IS NULL OR length(eight_chars) <> 8 THEN
    RAISE EXCEPTION 'entity_id_check_char: expected 8 chars, got %', eight_chars;
  END IF;
  FOR i IN 1..8 LOOP
    -- i = 1 is the rightmost char; every second char from the right doubles.
    v := position(substr(eight_chars, 9 - i, 1) IN alphabet) - 1;
    IF v < 0 THEN
      RAISE EXCEPTION 'entity_id_check_char: invalid char in %', eight_chars;
    END IF;
    IF i % 2 = 1 THEN
      addend := v * 2;
    ELSE
      addend := v;
    END IF;
    sum := sum + (addend / 32) + (addend % 32);
  END LOOP;
  RETURN substr(alphabet, ((32 - (sum % 32)) % 32) + 1, 1);
END;
$$;


ALTER FUNCTION public.entity_id_check_char(eight_chars text) OWNER TO baseline_fixture_owner;

--
-- Name: equipment_booking_calendar_guard(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.equipment_booking_calendar_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF NEW.status NOT IN ('pending','confirmed','invoice_sent','payment_confirmed') THEN RETURN NEW;END IF;
 PERFORM pg_advisory_xact_lock(hashtext('tool-rental:'||NEW.tool_id::text));
 IF EXISTS(SELECT 1 FROM tool_rentals_bookings b WHERE b.tool_id=NEW.tool_id AND b.id<>NEW.id
  AND b.status IN ('pending','confirmed','invoice_sent','payment_confirmed') AND b.start_date<=NEW.end_date AND b.end_date>=NEW.start_date) THEN
  RAISE EXCEPTION 'Equipment dates conflict' USING ERRCODE='23514',CONSTRAINT='equipment_calendar_conflict';
 END IF;
 IF TG_OP = 'INSERT' AND EXISTS(SELECT 1 FROM tool_rentals_bookings b WHERE b.tool_id=NEW.tool_id AND b.id<>NEW.id
  AND b.status='payment_confirmed' AND b.end_date < CURRENT_DATE) THEN
  RAISE EXCEPTION 'Previous rental overdue and unreturned' USING ERRCODE='23514',CONSTRAINT='equipment_previous_rental_overdue';
 END IF;
 RETURN NEW;
END $$;


ALTER FUNCTION public.equipment_booking_calendar_guard() OWNER TO baseline_fixture_owner;

--
-- Name: equipment_booking_snapshot(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.equipment_booking_snapshot() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 SELECT jsonb_build_object('accessories',accessories,'checklist',condition_checklist,'rules',COALESCE(owner_rules,''),'version',equipment_version)
 INTO NEW.equipment_snapshot FROM tool_rentals WHERE id=NEW.tool_id;
 RETURN NEW;
END $$;


ALTER FUNCTION public.equipment_booking_snapshot() OWNER TO baseline_fixture_owner;

--
-- Name: equipment_policy_version(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.equipment_policy_version() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN NEW.equipment_version:=OLD.equipment_version+1;RETURN NEW;END $$;


ALTER FUNCTION public.equipment_policy_version() OWNER TO baseline_fixture_owner;

--
-- Name: erase_message_notification_outbox_for_subject(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.erase_message_notification_outbox_for_subject() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.pseudonymized_at IS NOT NULL AND NEW.deleted_at IS NOT NULL THEN
    UPDATE message_notification_outbox o
      SET payload=o.payload-'body'-'senderName',
          status=CASE WHEN o.status IN ('pending','sending') THEN 'sent' ELSE o.status END,
          sent_at=CASE WHEN o.status IN ('pending','sending') THEN COALESCE(o.sent_at,NOW()) ELSE o.sent_at END,
          locked_at=CASE WHEN o.status IN ('pending','sending') THEN NULL ELSE o.locked_at END,
          lease_token=CASE WHEN o.status IN ('pending','sending') THEN NULL ELSE o.lease_token END,
          updated_at=NOW()
      WHERE o.recipient_id=NEW.id OR EXISTS (
        SELECT 1 FROM messages m WHERE m.id=o.message_id AND m.conversation_id=o.conversation_id AND m.sender_id=NEW.id
      );
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.erase_message_notification_outbox_for_subject() OWNER TO baseline_fixture_owner;

--
-- Name: fence_business_invoice_payment_review(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.fence_business_invoice_payment_review() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public'
    AS $$
BEGIN
  IF NEW.payment_proof_binding_id IS NOT DISTINCT FROM OLD.payment_proof_binding_id
     AND (NEW.payment_proof_reference IS DISTINCT FROM OLD.payment_proof_reference
       OR NEW.payment_proof_attachment IS DISTINCT FROM OLD.payment_proof_attachment
       OR NEW.payment_proof_submitted_by IS DISTINCT FROM OLD.payment_proof_submitted_by
       OR NEW.payment_proof_submitted_at IS DISTINCT FROM OLD.payment_proof_submitted_at) THEN
    NEW.payment_proof_binding_id := NULL;
    NEW.payment_proof_amount_minor := NULL;
    NEW.payment_proof_total_minor := NULL;
    NEW.payment_proof_previous_paid_minor := NULL;
    NEW.payment_proof_currency_code := NULL;
    NEW.payment_proof_currency_minor_units := NULL;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.fence_business_invoice_payment_review() OWNER TO baseline_fixture_owner;

--
-- Name: food_orders_pickup_code(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.food_orders_pickup_code() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.pickup_code IS NULL AND NEW.fulfillment_type = 'pickup' THEN
    NEW.pickup_code := lpad((floor(random() * 10000))::int::text, 4, '0');
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.food_orders_pickup_code() OWNER TO baseline_fixture_owner;

--
-- Name: forbid_runner_cash_ledger_mutation(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.forbid_runner_cash_ledger_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'restaurant_runner_cash_ledger_events is append-only';
END;
$$;


ALTER FUNCTION public.forbid_runner_cash_ledger_mutation() OWNER TO baseline_fixture_owner;

--
-- Name: forbid_runner_dispatch_event_mutation(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.forbid_runner_dispatch_event_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'restaurant_runner_dispatch_events is append-only';
END;
$$;


ALTER FUNCTION public.forbid_runner_dispatch_event_mutation() OWNER TO baseline_fixture_owner;

--
-- Name: forbid_runner_offline_event_mutation(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.forbid_runner_offline_event_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'restaurant_runner_offline_events is append-only';
END;
$$;


ALTER FUNCTION public.forbid_runner_offline_event_mutation() OWNER TO baseline_fixture_owner;

--
-- Name: forbid_runner_settlement_event_mutation(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.forbid_runner_settlement_event_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'restaurant_runner_settlement_events is append-only';
END;
$$;


ALTER FUNCTION public.forbid_runner_settlement_event_mutation() OWNER TO baseline_fixture_owner;

--
-- Name: forbid_shift_ledger_mutation(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.forbid_shift_ledger_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'restaurant_shift_ledger_events is append-only';
END;
$$;


ALTER FUNCTION public.forbid_shift_ledger_mutation() OWNER TO baseline_fixture_owner;

--
-- Name: forbid_staff_offline_punch_mutation(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.forbid_staff_offline_punch_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'business_staff_offline_punch_events is append-only';
END;
$$;


ALTER FUNCTION public.forbid_staff_offline_punch_mutation() OWNER TO baseline_fixture_owner;

--
-- Name: get_consultant_available_slots(uuid, date, integer); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.get_consultant_available_slots(p_consultant_id uuid, p_target_date date, p_slot_duration_minutes integer DEFAULT 60) RETURNS TABLE(slot_start time without time zone, slot_end time without time zone, is_available boolean)
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_start_time TIME;
  v_end_time TIME;
  v_exception_available BOOLEAN;
  v_step INTERVAL;
BEGIN
  IF p_slot_duration_minutes IS NULL OR p_slot_duration_minutes NOT BETWEEN 1 AND 480 THEN
    RETURN;
  END IF;

  SELECT cse.start_time, cse.end_time, cse.is_available
    INTO v_start_time, v_end_time, v_exception_available
    FROM consultant_schedule_exceptions cse
   WHERE cse.consultant_id = p_consultant_id AND cse.exception_date = p_target_date
   ORDER BY cse.id
   LIMIT 1;

  IF FOUND THEN
    IF NOT v_exception_available THEN
      RETURN;
    END IF;
  ELSE
    IF EXISTS (
      SELECT 1 FROM consultant_blocked_dates
       WHERE consultant_id = p_consultant_id AND blocked_date = p_target_date
    ) THEN
      RETURN;
    END IF;
    SELECT ca.start_time, ca.end_time INTO v_start_time, v_end_time
      FROM consultant_availability ca
     WHERE ca.consultant_id = p_consultant_id
       AND ca.day_of_week = EXTRACT(DOW FROM p_target_date)::INT
       AND ca.is_active;
  END IF;

  v_step := make_interval(mins => p_slot_duration_minutes);
  RETURN QUERY
    SELECT slot.start_at::TIME, (slot.start_at + v_step)::TIME, TRUE
      FROM generate_series(
        p_target_date + v_start_time,
        p_target_date + v_end_time - v_step,
        v_step
      ) AS slot(start_at);
END;
$$;


ALTER FUNCTION public.get_consultant_available_slots(p_consultant_id uuid, p_target_date date, p_slot_duration_minutes integer) OWNER TO baseline_fixture_owner;

--
-- Name: growth_consent_append_only(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.growth_consent_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN RAISE EXCEPTION 'tracking_consents is append only'; END $$;


ALTER FUNCTION public.growth_consent_append_only() OWNER TO baseline_fixture_owner;

--
-- Name: growth_segment_is_personalized(jsonb); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.growth_segment_is_personalized(def jsonb) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    AS $$
  SELECT COALESCE(
    (jsonb_typeof(def->'intents') = 'array' AND jsonb_array_length(def->'intents') > 0)
    OR (jsonb_typeof(def->'facts') = 'array' AND jsonb_array_length(def->'facts') > 0)
    OR (jsonb_typeof(def->'propensity') = 'object')
    OR (def->'area'->>'type') = 'cluster'
    OR (jsonb_typeof(def->'lifecycle'->'last_active_within_days') = 'number'),
    FALSE)
$$;


ALTER FUNCTION public.growth_segment_is_personalized(def jsonb) OWNER TO baseline_fixture_owner;

--
-- Name: gs_touch_updated_at(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.gs_touch_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
$$;


ALTER FUNCTION public.gs_touch_updated_at() OWNER TO baseline_fixture_owner;

--
-- Name: guard_appointment_address_private(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.guard_appointment_address_private() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_RELID <> 'public.appointment_address_private'::regclass OR TG_WHEN <> 'BEFORE' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid appointment address guard context';
  END IF;
  PERFORM 1 FROM public.appointments a WHERE a.id=NEW.appointment_id
    AND a.source='user' AND a.created_by_user_id=a.customer_id AND a.job_id IS NULL AND a.business_id IS NULL
    AND a.ai_thread_id IS NULL AND a.guest_name IS NULL AND a.guest_email IS NULL AND a.guest_phone IS NULL
    AND a.customer_id NOT IN ('00000000-0000-4000-8000-000000000001'::uuid,'00000000-0000-0000-0000-000000000001'::uuid)
    AND a.helper_id NOT IN ('00000000-0000-4000-8000-000000000001'::uuid,'00000000-0000-0000-0000-000000000001'::uuid)
    AND a.helper_id<>a.customer_id
    AND EXISTS (SELECT 1 FROM public.users u WHERE u.id=a.customer_id AND u.is_active IS TRUE AND u.deleted_at IS NULL AND u.pseudonymized_at IS NULL AND u.deletion_scheduled_at IS NULL)
    AND EXISTS (SELECT 1 FROM public.users u WHERE u.id=a.helper_id AND u.is_active IS TRUE AND u.deleted_at IS NULL AND u.pseudonymized_at IS NULL AND u.deletion_scheduled_at IS NULL)
    FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Appointment address scope unavailable' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.guard_appointment_address_private() OWNER TO baseline_fixture_owner;

--
-- Name: guard_background_candidate_successor(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.guard_background_candidate_successor() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_RELID <> 'public.background_candidate_successor_indexes'::regclass
    OR TG_WHEN <> 'BEFORE' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid background candidate successor guard context';
  END IF;
  PERFORM 1 FROM public.background_checks b
    WHERE b.id=NEW.background_check_id AND b.user_id=NEW.owner_user_id
      AND b.checkr_candidate_id_encrypted IS NOT NULL AND b.checkr_candidate_id_blind_index IS NOT NULL AND b.checkr_candidate_id_present IS TRUE AND b.checkr_candidate_id IS NOT NULL
      AND EXISTS (SELECT 1 FROM public.users u WHERE u.id=b.user_id)
    FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Background candidate successor source unavailable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.guard_background_candidate_successor() OWNER TO baseline_fixture_owner;

--
-- Name: guard_booking_update_email_successor(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.guard_booking_update_email_successor() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_RELID <> 'public.booking_update_email_successor_indexes'::regclass
    OR TG_WHEN <> 'BEFORE' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid booking update email successor guard context';
  END IF;
  PERFORM 1 FROM public.booking_link_update_emails
    WHERE id=NEW.update_email_id AND booking_id=NEW.booking_id AND link_kind=NEW.link_kind
      AND email_encrypted IS NOT NULL AND email_blind_index IS NOT NULL FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Booking update email successor source unavailable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.guard_booking_update_email_successor() OWNER TO baseline_fixture_owner;

--
-- Name: guard_business_client_address_binding(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.guard_business_client_address_binding() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.business_id IS DISTINCT FROM OLD.business_id THEN
    RAISE EXCEPTION 'Business client address binding is immutable';
  END IF;
  IF NEW.address_line IS DISTINCT FROM OLD.address_line
     AND NEW.address_line_encrypted IS NOT DISTINCT FROM OLD.address_line_encrypted THEN
    NEW.address_line_encrypted := NULL;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.guard_business_client_address_binding() OWNER TO baseline_fixture_owner;

--
-- Name: guard_business_ein_successor(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.guard_business_ein_successor() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_RELID <> 'public.business_ein_successor_indexes'::regclass
    OR TG_WHEN <> 'BEFORE' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid business EIN successor guard context';
  END IF;
  PERFORM 1 FROM public.businesses b
    WHERE b.id=NEW.business_id AND b.user_id=NEW.owner_user_id
      AND b.ein_encrypted IS NOT NULL AND b.ein_blind_index IS NOT NULL AND b.ein_last4 IS NOT NULL
      AND EXISTS (SELECT 1 FROM public.users u WHERE u.id=b.user_id)
    FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Business EIN successor source unavailable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.guard_business_ein_successor() OWNER TO baseline_fixture_owner;

--
-- Name: guard_business_quote_currency_snapshot(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.guard_business_quote_currency_snapshot() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public'
    AS $$
BEGIN
  -- Old deployment instances may still insert NULL during schema-first
  -- release: these records remain unresolved and cannot settle. No default.
  IF TG_OP = 'INSERT' THEN
    IF NEW.currency_code IS NOT NULL AND NEW.currency_code IS DISTINCT FROM
       public.business_quote_currency_snapshot(NEW.business_id,NEW.parent_quote_id) THEN
      RAISE EXCEPTION 'business quote currency differs from authoritative source' USING ERRCODE='23514';
    END IF;
  ELSIF NEW.currency_code IS DISTINCT FROM OLD.currency_code
    OR NEW.business_id IS DISTINCT FROM OLD.business_id
    OR NEW.parent_quote_id IS DISTINCT FROM OLD.parent_quote_id THEN
    RAISE EXCEPTION 'business quote currency lineage is immutable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.guard_business_quote_currency_snapshot() OWNER TO baseline_fixture_owner;

--
-- Name: guard_clinic_recorded_operation_id(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.guard_clinic_recorded_operation_id() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.operation_id IS NULL THEN
      RAISE EXCEPTION 'Clinic operation identity required' USING ERRCODE='23514';
    END IF;
    IF TG_TABLE_NAME='clinic_payments' THEN
      IF NEW.received_by_user_id IS NULL OR NEW.tender='oxsteed_credit' THEN
        RAISE EXCEPTION 'Recorded cash operation requires actor and verified tender path' USING ERRCODE='23514';
      END IF;
    ELSIF TG_TABLE_NAME='clinic_dispenses' THEN
      IF NEW.dispensed_by_user_id IS NULL OR NEW.prescription_id IS NULL THEN
        RAISE EXCEPTION 'Recorded dispense requires actor and prescription' USING ERRCODE='23514';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.operation_id IS DISTINCT FROM OLD.operation_id THEN
    RAISE EXCEPTION 'Clinic operation identity is immutable' USING ERRCODE='23514';
  END IF;
  IF OLD.operation_id IS NOT NULL THEN
    IF TG_TABLE_NAME='clinic_payments' THEN
      IF (NEW.clinic_id,NEW.invoice_id,NEW.received_by_user_id,NEW.tender,NEW.tender_amount,NEW.tender_currency,NEW.rate_used,NEW.invoice_amount,NEW.reference)
        IS DISTINCT FROM (OLD.clinic_id,OLD.invoice_id,OLD.received_by_user_id,OLD.tender,OLD.tender_amount,OLD.tender_currency,OLD.rate_used,OLD.invoice_amount,OLD.reference) THEN
        RAISE EXCEPTION 'Recorded payment intent is immutable' USING ERRCODE='23514';
      END IF;
    ELSIF TG_TABLE_NAME='clinic_dispenses' THEN
      -- Patient_id may change via the separately audited patient merge.
      IF (NEW.clinic_id,NEW.prescription_id,NEW.dispensed_by_user_id,NEW.quantity)
        IS DISTINCT FROM (OLD.clinic_id,OLD.prescription_id,OLD.dispensed_by_user_id,OLD.quantity) THEN
        RAISE EXCEPTION 'Recorded dispense intent is immutable' USING ERRCODE='23514';
      END IF;
    ELSE
      RAISE EXCEPTION 'Unexpected clinic operation table' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.guard_clinic_recorded_operation_id() OWNER TO baseline_fixture_owner;

--
-- Name: guard_credit_card_retirement(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.guard_credit_card_retirement() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD.status IN ('lost', 'stolen', 'revoked', 'expired')
     AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'A retired card cannot change lifecycle state' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.guard_credit_card_retirement() OWNER TO baseline_fixture_owner;

--
-- Name: guard_delivery_order_address_private(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.guard_delivery_order_address_private() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_RELID <> 'public.delivery_order_address_private'::regclass OR TG_WHEN <> 'BEFORE' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid logistics address guard context';
  END IF;
  PERFORM 1 FROM public.delivery_orders l WHERE l.id=NEW.delivery_order_id
    AND EXISTS (SELECT 1 FROM public.users u WHERE u.id=l.recipient_user_id AND u.is_active IS TRUE AND u.deleted_at IS NULL AND u.pseudonymized_at IS NULL AND u.deletion_scheduled_at IS NULL)
    AND (l.recipient_business_id IS NULL OR EXISTS(SELECT 1 FROM public.businesses b WHERE b.id=l.recipient_business_id))
    FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Logistics address scope unavailable' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.guard_delivery_order_address_private() OWNER TO baseline_fixture_owner;

--
-- Name: guard_delivery_stop_address_private(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.guard_delivery_stop_address_private() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_RELID <> 'public.delivery_stop_address_private'::regclass OR TG_WHEN <> 'BEFORE' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid stop address guard context';
  END IF;
  PERFORM 1 FROM public.delivery_jobs j JOIN public.delivery_job_stops s ON s.delivery_job_id=j.id
   WHERE s.id=NEW.stop_id
     AND EXISTS (SELECT 1 FROM public.users u WHERE u.id=j.customer_user_id AND u.deleted_at IS NULL
      AND u.pseudonymized_at IS NULL AND u.is_active IS TRUE AND u.deletion_scheduled_at IS NULL)
     AND (NOT s.is_core OR s.address IS NOT DISTINCT FROM CASE WHEN s.stop_type='pickup' THEN j.origin_address ELSE j.destination_address END)
   FOR SHARE OF j,s;
  IF NOT FOUND THEN RAISE EXCEPTION 'Stop address scope unavailable' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.guard_delivery_stop_address_private() OWNER TO baseline_fixture_owner;

--
-- Name: guard_job_creation_request_identity(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.guard_job_creation_request_identity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.job_id IS NULL OR NOT EXISTS (
      SELECT 1 FROM jobs WHERE id = NEW.job_id AND client_id = NEW.client_id
    ) THEN
      RAISE EXCEPTION 'Job creation result must belong to the requesting client'
        USING ERRCODE = '23514';
    END IF;
  ELSIF (NEW.client_id, NEW.client_request_id, NEW.request_hash, NEW.created_at)
      IS DISTINCT FROM (OLD.client_id, OLD.client_request_id, OLD.request_hash, OLD.created_at)
      OR (NEW.job_id IS DISTINCT FROM OLD.job_id AND NEW.job_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Job creation request identity is immutable'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.guard_job_creation_request_identity() OWNER TO baseline_fixture_owner;

--
-- Name: guard_pending_registration_successor(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.guard_pending_registration_successor() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_RELID <> 'public.pending_registration_successor_indexes'::regclass
     OR TG_WHEN <> 'BEFORE' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid pending registration successor guard context';
  END IF;
  PERFORM 1 FROM public.pending_registrations
    WHERE id=NEW.registration_id AND email_blind_index IS NOT NULL
    FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pending registration successor source unavailable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.guard_pending_registration_successor() OWNER TO baseline_fixture_owner;

--
-- Name: guard_pooled_participant_destination_private(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.guard_pooled_participant_destination_private() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_RELID <> 'public.pooled_participant_destination_private'::regclass OR TG_WHEN <> 'BEFORE' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid logistics address guard context';
  END IF;
  PERFORM 1 FROM public.pooled_order_participants l WHERE l.id=NEW.participant_id
    AND EXISTS (SELECT 1 FROM public.users u WHERE u.id=l.user_id AND u.is_active IS TRUE AND u.deleted_at IS NULL AND u.pseudonymized_at IS NULL AND u.deletion_scheduled_at IS NULL)
    AND (l.business_id IS NULL OR EXISTS(SELECT 1 FROM public.businesses b WHERE b.id=l.business_id))
    FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Logistics address scope unavailable' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.guard_pooled_participant_destination_private() OWNER TO baseline_fixture_owner;

--
-- Name: guard_pricing_scope_publication(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.guard_pricing_scope_publication() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  -- A published scoped rule is historical charge/quote evidence. Removing
  -- it from quotable history (including by relabeling its status) is not
  -- retirement: preserve the row and narrow its existing window instead.
  IF TG_OP = 'DELETE' THEN
    IF (OLD.country IS NOT NULL OR OLD.currency IS NOT NULL)
       AND OLD.status IN ('active', 'superseded') THEN
      RAISE EXCEPTION 'Published country pricing history cannot be deleted while publication is fenced'
        USING ERRCODE = '23514', CONSTRAINT = 'pricing_scope_charge_parity_pending';
    END IF;
    RETURN OLD;
  END IF;
  -- No two-step relabel of an existing scoped draft into a global draft.
  IF TG_OP = 'UPDATE' THEN
    IF (OLD.country IS NOT NULL OR OLD.currency IS NOT NULL)
       AND OLD.status IN ('active', 'superseded')
       AND NEW.status NOT IN ('active', 'superseded') THEN
      RAISE EXCEPTION 'Published country pricing history cannot become a draft or rejected record'
        USING ERRCODE = '23514', CONSTRAINT = 'pricing_scope_charge_parity_pending';
    END IF;
    IF (OLD.country IS NOT NULL OR OLD.currency IS NOT NULL)
       AND ROW(NEW.country, NEW.currency) IS DISTINCT FROM ROW(OLD.country, OLD.currency) THEN
      RAISE EXCEPTION 'Country pricing scope cannot be relabeled while publication is fenced'
        USING ERRCODE = '23514', CONSTRAINT = 'pricing_scope_charge_parity_pending';
    END IF;
  END IF;
  -- Global-only rules retain all existing behavior. Draft/rejected records
  -- remain non-quotable; superseded records ARE quotable in their windows.
  IF NEW.status NOT IN ('active', 'superseded') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.country IS NULL AND NEW.currency IS NULL THEN
      RETURN NEW;
    END IF;
  ELSE
    IF NEW.country IS NULL AND NEW.currency IS NULL
       AND OLD.country IS NULL AND OLD.currency IS NULL THEN
      RETURN NEW;
    END IF;
    -- Grandfather actual pre-existing scoped prices/history without rewriting
    -- them. Only allow their original terms and scope to remain, or a window
    -- to narrow/retire. No activation from a draft, reactivation of history,
    -- changed terms, extended date or scope removal to evade the guard.
    IF OLD.status IN ('active', 'superseded')
       AND (NEW.status = OLD.status OR (OLD.status = 'active' AND NEW.status = 'superseded'))
       AND ROW(NEW.id, NEW.channel, NEW.persona, NEW.tax_category, NEW.stripe_tax_code,
               NEW.fee_type, NEW.rate_bps, NEW.max_rate_bps, NEW.flat_minor_usd,
               NEW.min_minor_usd, NEW.max_minor_usd, NEW.payer, NEW.country,
               NEW.currency, NEW.invite_only, NEW.version, NEW.effective_from)
           IS NOT DISTINCT FROM
           ROW(OLD.id, OLD.channel, OLD.persona, OLD.tax_category, OLD.stripe_tax_code,
               OLD.fee_type, OLD.rate_bps, OLD.max_rate_bps, OLD.flat_minor_usd,
               OLD.min_minor_usd, OLD.max_minor_usd, OLD.payer, OLD.country,
               OLD.currency, OLD.invite_only, OLD.version, OLD.effective_from)
       AND (OLD.effective_to IS NULL
            OR (NEW.effective_to IS NOT NULL AND NEW.effective_to <= OLD.effective_to)) THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'Country pricing is planning-only until charge-path parity is verified'
    USING ERRCODE = '23514', CONSTRAINT = 'pricing_scope_charge_parity_pending';
END;
$$;


ALTER FUNCTION public.guard_pricing_scope_publication() OWNER TO baseline_fixture_owner;

--
-- Name: guard_purchase_order_destination_private(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.guard_purchase_order_destination_private() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
 IF TG_RELID <> 'public.purchase_order_destination_private'::regclass OR TG_WHEN <> 'BEFORE' OR TG_LEVEL <> 'ROW' THEN
   RAISE EXCEPTION 'Invalid PO address guard context';
 END IF;
 PERFORM 1 FROM public.purchase_orders p WHERE p.id=NEW.purchase_order_id
  AND p.buyer_business_id IS NULL AND p.pooled_order_id IS NULL AND p.sourcing_request_id IS NULL
  AND p.buyer_user_id NOT IN ('00000000-0000-4000-8000-000000000001'::uuid,'00000000-0000-0000-0000-000000000001'::uuid)
  AND EXISTS (SELECT 1 FROM public.users u WHERE u.id=p.buyer_user_id AND u.is_active IS TRUE AND u.deleted_at IS NULL AND u.pseudonymized_at IS NULL AND u.deletion_scheduled_at IS NULL)
  AND EXISTS (SELECT 1 FROM public.supplier_profiles sp WHERE sp.id=p.supplier_id)
  AND EXISTS (SELECT 1 FROM public.logistics_lanes ll WHERE ll.id=p.lane_id)
  AND (p.supplier_product_id IS NULL OR EXISTS (SELECT 1 FROM public.supplier_products pr WHERE pr.id=p.supplier_product_id AND pr.supplier_id=p.supplier_id))
  AND (p.supplier_quote_id IS NULL OR EXISTS (SELECT 1 FROM public.supplier_quotes q WHERE q.id=p.supplier_quote_id AND q.supplier_id=p.supplier_id
    AND q.lane_id=p.lane_id AND q.supplier_product_id IS NOT DISTINCT FROM p.supplier_product_id AND q.sourcing_request_id IS NULL))
  FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'PO address scope unavailable' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;


ALTER FUNCTION public.guard_purchase_order_destination_private() OWNER TO baseline_fixture_owner;

--
-- Name: guard_settlement_source_history_insert(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.guard_settlement_source_history_insert() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF pg_trigger_depth() < 2 THEN
    RAISE EXCEPTION 'Settlement source history must be captured by an authoritative source write';
  END IF;
  NEW.recorded_at := clock_timestamp();
  RETURN NEW;
END $$;


ALTER FUNCTION public.guard_settlement_source_history_insert() OWNER TO baseline_fixture_owner;

--
-- Name: guard_statement_amendment_transition(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.guard_statement_amendment_transition() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD.status <> 'proposed' THEN
    RAISE EXCEPTION 'Statement amendment proposal % is % and cannot be changed', OLD.id, OLD.status
      USING ERRCODE = '55000';
  END IF;
  IF NEW.status NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'Statement amendment proposal % must transition to approved or rejected', OLD.id
      USING ERRCODE = '55000';
  END IF;
  IF NEW.proposed_by IS DISTINCT FROM OLD.proposed_by
     OR NEW.proposed_at IS DISTINCT FROM OLD.proposed_at THEN
    RAISE EXCEPTION 'Statement amendment proposal authorship is immutable' USING ERRCODE = '55000';
  END IF;
  IF NEW.document_id IS DISTINCT FROM OLD.document_id
     OR NEW.amendment_type IS DISTINCT FROM OLD.amendment_type
     OR NEW.presentation IS DISTINCT FROM OLD.presentation
     OR NEW.evidence_refs IS DISTINCT FROM OLD.evidence_refs
     OR NEW.compensating_transaction_refs IS DISTINCT FROM OLD.compensating_transaction_refs
     OR NEW.restate_forward IS DISTINCT FROM OLD.restate_forward
     OR NEW.reason IS DISTINCT FROM OLD.reason
     OR NEW.original_document_hash IS DISTINCT FROM OLD.original_document_hash
     OR NEW.ledger_fingerprint IS DISTINCT FROM OLD.ledger_fingerprint
     OR NEW.base_revision_number IS DISTINCT FROM OLD.base_revision_number THEN
    RAISE EXCEPTION 'Statement amendment proposal correction scope is immutable' USING ERRCODE = '55000';
  END IF;
  NEW.decided_at = transaction_timestamp();
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.guard_statement_amendment_transition() OWNER TO baseline_fixture_owner;

--
-- Name: guard_user_profile_street_private(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.guard_user_profile_street_private() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_RELID <> 'public.user_profile_street_private'::regclass OR TG_WHEN <> 'BEFORE' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid profile street guard context';
  END IF;
  PERFORM 1 FROM public.users u WHERE u.id=NEW.user_id AND u.deleted_at IS NULL AND u.pseudonymized_at IS NULL
    AND u.is_active IS TRUE AND u.deletion_scheduled_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Profile street source unavailable' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.guard_user_profile_street_private() OWNER TO baseline_fixture_owner;

--
-- Name: guard_users_contact_successor(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.guard_users_contact_successor() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_RELID <> 'public.user_contact_successor_indexes'::regclass
     OR TG_WHEN <> 'BEFORE' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid contact successor guard context';
  END IF;
  PERFORM 1 FROM public.users
    WHERE id = NEW.user_id
      AND deleted_at IS NULL AND pseudonymized_at IS NULL
      AND deletion_finalized_at IS NULL
      AND email_encrypted IS NOT NULL AND email_blind_index IS NOT NULL
    FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Contact successor source unavailable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.guard_users_contact_successor() OWNER TO baseline_fixture_owner;

--
-- Name: guard_vehicle_plate_successor(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.guard_vehicle_plate_successor() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_RELID <> 'public.vehicle_plate_successor_indexes'::regclass
    OR TG_WHEN <> 'BEFORE' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid vehicle plate successor guard context';
  END IF;
  PERFORM 1 FROM public.delivery_vehicles v
    WHERE v.id=NEW.vehicle_id AND v.owner_user_id=NEW.owner_user_id
      AND v.plate_encrypted IS NOT NULL AND v.plate_blind_index IS NOT NULL AND v.plate_last4 IS NOT NULL
      AND EXISTS (SELECT 1 FROM public.users u WHERE u.id=v.owner_user_id)
    FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Vehicle plate successor source unavailable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.guard_vehicle_plate_successor() OWNER TO baseline_fixture_owner;

--
-- Name: hard_delete_message(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.hard_delete_message() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN
    -- Message is being deleted - log it then hard-delete
    INSERT INTO message_deletion_log (message_id, deleted_by_user_id, conversation_id, deletion_reason)
    VALUES (NEW.id, NEW.deleted_by_user_id, NEW.conversation_id, 'user_requested');

    -- Hard delete the message content (GDPR compliance)
    DELETE FROM messages WHERE id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.hard_delete_message() OWNER TO baseline_fixture_owner;

--
-- Name: hash_dispute_evidence(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.hash_dispute_evidence() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF COALESCE(NEW.is_final, FALSE) THEN
      NEW.content_hash := encode(
        digest(
          COALESCE(NEW.content, '') || COALESCE(NEW.file_url, '') || COALESCE(NEW.created_at::TEXT, ''),
          'sha256'
        ),
        'hex'
      );
      NEW.submitted_at := NOW();
    END IF;
    RETURN NEW;
  END IF;

  IF NOT COALESCE(OLD.is_final, FALSE) AND NOT COALESCE(NEW.is_final, FALSE) THEN
    RETURN NEW;
  END IF;

  IF COALESCE(NEW.is_final, FALSE) AND NOT COALESCE(OLD.is_final, FALSE) THEN
    NEW.content_hash := encode(
      digest(
        COALESCE(NEW.content, '') || COALESCE(NEW.file_url, '') || COALESCE(NEW.created_at::TEXT, ''),
        'sha256'
      ),
      'hex'
    );
    NEW.submitted_at := NOW();
    RETURN NEW;
  END IF;

  -- Finalized row: only a visibility change is allowed, and only when
  -- every evidentiary field is untouched.
  IF COALESCE(OLD.is_final, FALSE) AND COALESCE(NEW.is_final, FALSE)
     AND OLD.content IS NOT DISTINCT FROM NEW.content
     AND OLD.file_url IS NOT DISTINCT FROM NEW.file_url
     AND OLD.file_name IS NOT DISTINCT FROM NEW.file_name
     AND OLD.type IS NOT DISTINCT FROM NEW.type
     AND OLD.submitted_by IS NOT DISTINCT FROM NEW.submitted_by
     AND OLD.submitter_role IS NOT DISTINCT FROM NEW.submitter_role
     AND OLD.client_request_id IS NOT DISTINCT FROM NEW.client_request_id
     AND OLD.submission_part IS NOT DISTINCT FROM NEW.submission_part
     AND OLD.dispute_id IS NOT DISTINCT FROM NEW.dispute_id
     AND OLD.created_at IS NOT DISTINCT FROM NEW.created_at
     AND OLD.content_hash IS NOT DISTINCT FROM NEW.content_hash
     AND OLD.submitted_at IS NOT DISTINCT FROM NEW.submitted_at THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Dispute evidence is immutable after finalization';
END;
$$;


ALTER FUNCTION public.hash_dispute_evidence() OWNER TO baseline_fixture_owner;

--
-- Name: increment_helper_jobs(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.increment_helper_jobs() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.status = 'completed' AND OLD.status != 'completed'
     AND NEW.assigned_helper_id IS NOT NULL THEN
    UPDATE helper_profiles
    SET completed_jobs_count = completed_jobs_count + 1
    WHERE user_id = NEW.assigned_helper_id;
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.increment_helper_jobs() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_appointment_address_private(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_appointment_address_private() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_RELID <> 'public.appointments'::regclass OR TG_OP <> 'UPDATE' OR TG_WHEN <> 'AFTER' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid appointment address invalidation context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.customer_id IS DISTINCT FROM OLD.customer_id OR NEW.helper_id IS DISTINCT FROM OLD.helper_id
    OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id OR NEW.job_id IS DISTINCT FROM OLD.job_id OR NEW.business_id IS DISTINCT FROM OLD.business_id
    OR NEW.source IS DISTINCT FROM OLD.source OR NEW.ai_thread_id IS DISTINCT FROM OLD.ai_thread_id
    OR NEW.guest_name IS DISTINCT FROM OLD.guest_name OR NEW.guest_email IS DISTINCT FROM OLD.guest_email OR NEW.guest_phone IS DISTINCT FROM OLD.guest_phone
    OR NEW.location_address IS DISTINCT FROM OLD.location_address OR NEW.address_unit IS DISTINCT FROM OLD.address_unit
    OR NEW.location_lat IS DISTINCT FROM OLD.location_lat OR NEW.location_lng IS DISTINCT FROM OLD.location_lng THEN
    DELETE FROM public.appointment_address_private WHERE appointment_id=OLD.id OR appointment_id=NEW.id;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.invalidate_appointment_address_private() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_background_candidate_successor(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_background_candidate_successor() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_RELID <> 'public.background_checks'::regclass
    OR TG_OP <> 'UPDATE' OR TG_WHEN <> 'AFTER' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid background candidate successor invalidation context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.user_id IS DISTINCT FROM OLD.user_id
    OR NEW.checkr_candidate_id IS DISTINCT FROM OLD.checkr_candidate_id
    OR NEW.checkr_candidate_id_encrypted IS DISTINCT FROM OLD.checkr_candidate_id_encrypted
    OR NEW.checkr_candidate_id_blind_index IS DISTINCT FROM OLD.checkr_candidate_id_blind_index
    OR NEW.checkr_candidate_id_present IS DISTINCT FROM OLD.checkr_candidate_id_present THEN
    DELETE FROM public.background_candidate_successor_indexes WHERE background_check_id=OLD.id OR background_check_id=NEW.id;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.invalidate_background_candidate_successor() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_booking_update_email_successor(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_booking_update_email_successor() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_RELID <> 'public.booking_link_update_emails'::regclass
    OR TG_OP <> 'UPDATE' OR TG_WHEN <> 'AFTER' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid booking update email successor invalidation context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.booking_id IS DISTINCT FROM OLD.booking_id
    OR NEW.link_kind IS DISTINCT FROM OLD.link_kind
    OR NEW.email IS DISTINCT FROM OLD.email
    OR NEW.email_encrypted IS DISTINCT FROM OLD.email_encrypted
    OR NEW.email_blind_index IS DISTINCT FROM OLD.email_blind_index
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR NEW.updated_at IS DISTINCT FROM OLD.updated_at THEN
    DELETE FROM public.booking_update_email_successor_indexes
      WHERE update_email_id=OLD.id OR update_email_id=NEW.id;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.invalidate_booking_update_email_successor() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_business_ein_successor(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_business_ein_successor() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_RELID <> 'public.businesses'::regclass
    OR TG_OP <> 'UPDATE' OR TG_WHEN <> 'AFTER' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid business EIN successor invalidation context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.user_id IS DISTINCT FROM OLD.user_id
    OR NEW.ein IS DISTINCT FROM OLD.ein
    OR NEW.ein_encrypted IS DISTINCT FROM OLD.ein_encrypted
    OR NEW.ein_blind_index IS DISTINCT FROM OLD.ein_blind_index
    OR NEW.ein_last4 IS DISTINCT FROM OLD.ein_last4
    OR NEW.is_active IS DISTINCT FROM OLD.is_active
    OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
    DELETE FROM public.business_ein_successor_indexes WHERE business_id=OLD.id OR business_id=NEW.id;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.invalidate_business_ein_successor() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_business_member_wage_private(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_business_member_wage_private() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.business_id IS DISTINCT FROM OLD.business_id THEN
    RAISE EXCEPTION 'Business membership wage binding is immutable';
  END IF;
  IF NEW.hourly_wage_cents IS DISTINCT FROM OLD.hourly_wage_cents
     OR NEW.pay_rate_cents IS DISTINCT FROM OLD.pay_rate_cents THEN
    DELETE FROM public.business_member_wage_private WHERE membership_id=OLD.id;
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.invalidate_business_member_wage_private() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_career_offer_compensation_private(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_career_offer_compensation_private() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD.id IS DISTINCT FROM NEW.id OR OLD.application_id IS DISTINCT FROM NEW.application_id
     OR OLD.compensation IS DISTINCT FROM NEW.compensation
     OR OLD.pay_cents IS DISTINCT FROM NEW.pay_cents
     OR OLD.accepted_terms_snapshot IS DISTINCT FROM NEW.accepted_terms_snapshot
     OR OLD.currency_code IS DISTINCT FROM NEW.currency_code
     OR OLD.pay_period IS DISTINCT FROM NEW.pay_period
     OR OLD.compensation_period IS DISTINCT FROM NEW.compensation_period THEN
    DELETE FROM career_offer_compensation_private WHERE offer_id=OLD.id;
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.invalidate_career_offer_compensation_private() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_career_opening_background_private(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_career_opening_background_private() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id THEN
    RAISE EXCEPTION 'Career opening identity is immutable';
  END IF;
  IF NEW.background_check_package IS DISTINCT FROM OLD.background_check_package
     OR NEW.background_check_reason IS DISTINCT FROM OLD.background_check_reason THEN
    DELETE FROM public.career_opening_background_private WHERE opening_id=OLD.id;
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.invalidate_career_opening_background_private() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_chat_message_queue_envelope(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_chat_message_queue_envelope() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.message_encrypted := NULL;
  NEW.message_encryption_version := NULL;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.invalidate_chat_message_queue_envelope() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_credit_bank_reference_private(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_credit_bank_reference_private() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_RELID <> 'public.credit_bank_payout_instructions'::regclass OR TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'invalid bank reference shadow context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.user_id IS DISTINCT FROM OLD.user_id
    OR NEW.destination_id IS DISTINCT FROM OLD.destination_id OR NEW.cashout_id IS DISTINCT FROM OLD.cashout_id
    OR NEW.batch_id IS DISTINCT FROM OLD.batch_id OR NEW.amount_minor IS DISTINCT FROM OLD.amount_minor
    OR NEW.country_code::text COLLATE "C" IS DISTINCT FROM OLD.country_code::text COLLATE "C"
    OR NEW.currency_code::text COLLATE "C" IS DISTINCT FROM OLD.currency_code::text COLLATE "C"
    OR NEW.purpose::text COLLATE "C" IS DISTINCT FROM OLD.purpose::text COLLATE "C"
    OR NEW.status::text COLLATE "C" IS DISTINCT FROM OLD.status::text COLLATE "C"
    OR NEW.failure_code::text COLLATE "C" IS DISTINCT FROM OLD.failure_code::text COLLATE "C"
    OR NEW.first_confirmed_by IS DISTINCT FROM OLD.first_confirmed_by
    OR NEW.second_confirmed_by IS DISTINCT FROM OLD.second_confirmed_by
    OR NEW.first_confirmed_outcome::text COLLATE "C" IS DISTINCT FROM OLD.first_confirmed_outcome::text COLLATE "C"
    OR NEW.first_confirmed_at IS DISTINCT FROM OLD.first_confirmed_at OR NEW.second_confirmed_at IS DISTINCT FROM OLD.second_confirmed_at
    OR NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.updated_at IS DISTINCT FROM OLD.updated_at
    OR NEW.bank_reference::text COLLATE "C" IS DISTINCT FROM OLD.bank_reference::text COLLATE "C" THEN
    DELETE FROM public.credit_bank_reference_private WHERE instruction_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.invalidate_credit_bank_reference_private() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_credit_card_shipping_address_private(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_credit_card_shipping_address_private() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_RELID <> 'public.oxsteed_credit_cards'::regclass OR TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'invalid card address shadow trigger context';
  END IF;
  IF NEW.shipping_address::text COLLATE "C" IS DISTINCT FROM OLD.shipping_address::text COLLATE "C"
    OR NEW.customer_id IS DISTINCT FROM OLD.customer_id OR NEW.id IS DISTINCT FROM OLD.id THEN
    DELETE FROM public.credit_card_shipping_address_private WHERE card_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.invalidate_credit_card_shipping_address_private() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_credit_payout_bank_code_private(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_credit_payout_bank_code_private() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_RELID <> 'public.credit_payout_destinations'::regclass OR TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'invalid payout bank code shadow context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.user_id IS DISTINCT FROM OLD.user_id
    OR NEW.country_code::text COLLATE "C" IS DISTINCT FROM OLD.country_code::text COLLATE "C"
    OR NEW.currency_code::text COLLATE "C" IS DISTINCT FROM OLD.currency_code::text COLLATE "C"
    OR NEW.destination_type::text COLLATE "C" IS DISTINCT FROM OLD.destination_type::text COLLATE "C"
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR NEW.bank_code::text COLLATE "C" IS DISTINCT FROM OLD.bank_code::text COLLATE "C" THEN
    DELETE FROM public.credit_payout_bank_code_private WHERE destination_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.invalidate_credit_payout_bank_code_private() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_credit_payout_bank_name_private(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_credit_payout_bank_name_private() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.user_id IS DISTINCT FROM OLD.user_id
     OR convert_to(NEW.bank_name,'UTF8') IS DISTINCT FROM convert_to(OLD.bank_name,'UTF8') THEN
    DELETE FROM public.credit_payout_bank_name_private WHERE destination_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.invalidate_credit_payout_bank_name_private() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_credit_saved_method_bank_private(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_credit_saved_method_bank_private() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'Saved payment method bank display binding is immutable';
  END IF;
  IF NEW.bank_name IS DISTINCT FROM OLD.bank_name THEN
    DELETE FROM public.credit_saved_method_bank_private WHERE method_id=OLD.id;
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.invalidate_credit_saved_method_bank_private() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_customer_policy_ip_private(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_customer_policy_ip_private() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_RELID <> 'public.customer_policy_acceptance'::regclass OR TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'invalid customer policy IP context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
    OR NEW.policy_id IS DISTINCT FROM OLD.policy_id
    OR NEW.accepted_at IS DISTINCT FROM OLD.accepted_at OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR NEW.user_agent::text COLLATE "C" IS DISTINCT FROM OLD.user_agent::text COLLATE "C"
    OR NEW.ip_address::text COLLATE "C" IS DISTINCT FROM OLD.ip_address::text COLLATE "C" THEN
    DELETE FROM public.customer_policy_ip_private WHERE acceptance_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.invalidate_customer_policy_ip_private() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_delivery_order_address_private(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_delivery_order_address_private() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_RELID <> 'public.delivery_orders'::regclass OR TG_OP <> 'UPDATE' OR TG_WHEN <> 'AFTER' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid logistics address invalidation context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.delivery_address IS DISTINCT FROM OLD.delivery_address
    OR NEW.recipient_user_id IS DISTINCT FROM OLD.recipient_user_id
    OR NEW.recipient_business_id IS DISTINCT FROM OLD.recipient_business_id
    OR NEW.allocation_id IS DISTINCT FROM OLD.allocation_id
    OR NEW.shipment_id IS DISTINCT FROM OLD.shipment_id
    OR NEW.delivery_country IS DISTINCT FROM OLD.delivery_country
    OR NEW.delivery_city IS DISTINCT FROM OLD.delivery_city
    OR NEW.method IS DISTINCT FROM OLD.method THEN
    DELETE FROM public.delivery_order_address_private WHERE delivery_order_id=OLD.id OR delivery_order_id=NEW.id;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.invalidate_delivery_order_address_private() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_delivery_parent_stop_addresses(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_delivery_parent_stop_addresses() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_RELID <> 'public.delivery_jobs'::regclass OR TG_OP <> 'UPDATE' OR TG_WHEN <> 'AFTER' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid delivery parent address invalidation context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.customer_user_id IS DISTINCT FROM OLD.customer_user_id
    OR NEW.origin_address IS DISTINCT FROM OLD.origin_address OR NEW.destination_address IS DISTINCT FROM OLD.destination_address THEN
    DELETE FROM public.delivery_stop_address_private p USING public.delivery_job_stops s
     WHERE p.stop_id=s.id AND (s.delivery_job_id=OLD.id OR s.delivery_job_id=NEW.id);
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.invalidate_delivery_parent_stop_addresses() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_delivery_stop_address_private(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_delivery_stop_address_private() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_RELID <> 'public.delivery_job_stops'::regclass OR TG_OP <> 'UPDATE' OR TG_WHEN <> 'AFTER' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid stop address invalidation context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.delivery_job_id IS DISTINCT FROM OLD.delivery_job_id
    OR NEW.address IS DISTINCT FROM OLD.address OR NEW.stop_type IS DISTINCT FROM OLD.stop_type OR NEW.is_core IS DISTINCT FROM OLD.is_core
    OR NEW.city IS DISTINCT FROM OLD.city OR NEW.state IS DISTINCT FROM OLD.state OR NEW.country IS DISTINCT FROM OLD.country
    OR NEW.lat IS DISTINCT FROM OLD.lat OR NEW.lng IS DISTINCT FROM OLD.lng THEN
    DELETE FROM public.delivery_stop_address_private WHERE stop_id=OLD.id OR stop_id=NEW.id;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.invalidate_delivery_stop_address_private() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_direct_location_address_private(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_direct_location_address_private() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.address_line1 IS DISTINCT FROM OLD.address_line1
     OR NEW.address_line2 IS DISTINCT FROM OLD.address_line2
     OR NEW.postal_code IS DISTINCT FROM OLD.postal_code THEN
    DELETE FROM public.direct_location_address_private WHERE location_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.invalidate_direct_location_address_private() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_direct_quote_challenge_zip_envelope(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_direct_quote_challenge_zip_envelope() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.zip_code_encrypted := NULL;
  NEW.zip_code_encryption_version := NULL;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.invalidate_direct_quote_challenge_zip_envelope() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_email_digest_snapshot_envelope(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_email_digest_snapshot_envelope() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  DELETE FROM email_digest_snapshot_envelopes WHERE queue_id=NEW.id;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.invalidate_email_digest_snapshot_envelope() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_guest_inbound_body_envelope(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_guest_inbound_body_envelope() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  DELETE FROM guest_inbound_body_envelopes WHERE session_id=OLD.id;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.invalidate_guest_inbound_body_envelope() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_legal_acceptance_ip_private(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_legal_acceptance_ip_private() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_RELID <> 'public.user_legal_acceptances'::regclass OR TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'invalid legal acceptance IP shadow context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.user_id IS DISTINCT FROM OLD.user_id
    OR NEW.document_id IS DISTINCT FROM OLD.document_id
    OR NEW.document_type::text COLLATE "C" IS DISTINCT FROM OLD.document_type::text COLLATE "C"
    OR NEW.version_number IS DISTINCT FROM OLD.version_number
    OR NEW.accepted_at IS DISTINCT FROM OLD.accepted_at
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR NEW.signature_timestamp IS DISTINCT FROM OLD.signature_timestamp
    OR NEW.signature_first_name::text COLLATE "C" IS DISTINCT FROM OLD.signature_first_name::text COLLATE "C"
    OR NEW.signature_last_name::text COLLATE "C" IS DISTINCT FROM OLD.signature_last_name::text COLLATE "C"
    OR NEW.first_name::text COLLATE "C" IS DISTINCT FROM OLD.first_name::text COLLATE "C"
    OR NEW.last_name::text COLLATE "C" IS DISTINCT FROM OLD.last_name::text COLLATE "C"
    OR NEW.user_agent::text COLLATE "C" IS DISTINCT FROM OLD.user_agent::text COLLATE "C"
    OR NEW.ip_address::text COLLATE "C" IS DISTINCT FROM OLD.ip_address::text COLLATE "C" THEN
    DELETE FROM public.legal_acceptance_ip_private WHERE acceptance_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.invalidate_legal_acceptance_ip_private() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_login_agreement_ip_private(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_login_agreement_ip_private() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_RELID <> 'public.login_agreements'::regclass OR TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'invalid login agreement shadow context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.agreed_at IS DISTINCT FROM OLD.agreed_at
     OR NEW.full_name::text COLLATE "C" IS DISTINCT FROM OLD.full_name::text COLLATE "C"
     OR NEW.user_agent COLLATE "C" IS DISTINCT FROM OLD.user_agent COLLATE "C"
     OR NEW.ip_address::text COLLATE "C" IS DISTINCT FROM OLD.ip_address::text COLLATE "C" THEN
    DELETE FROM public.login_agreement_ip_private WHERE agreement_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.invalidate_login_agreement_ip_private() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_marketplace_order_shipping_private(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_marketplace_order_shipping_private() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_RELID <> 'public.marketplace_orders'::regclass OR TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'invalid order shipping shadow trigger context';
  END IF;
  IF NEW.shipping_address::text COLLATE "C" IS DISTINCT FROM OLD.shipping_address::text COLLATE "C"
    OR NEW.customer_id IS DISTINCT FROM OLD.customer_id OR NEW.id IS DISTINCT FROM OLD.id THEN
    DELETE FROM public.marketplace_order_shipping_private WHERE order_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.invalidate_marketplace_order_shipping_private() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_message_content_envelope(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_message_content_envelope() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  DELETE FROM message_content_envelopes WHERE message_id=NEW.id;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.invalidate_message_content_envelope() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_message_edit_history_envelope(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_message_edit_history_envelope() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  DELETE FROM message_edit_history_envelopes WHERE history_id = NEW.id;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.invalidate_message_edit_history_envelope() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_message_notification_outbox_envelope(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_message_notification_outbox_envelope() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  DELETE FROM message_notification_outbox_envelopes WHERE outbox_id=NEW.id;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.invalidate_message_notification_outbox_envelope() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_new_message_notification_envelope(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_new_message_notification_envelope() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  DELETE FROM new_message_notification_envelopes WHERE notification_id=NEW.id;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.invalidate_new_message_notification_envelope() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_parent_refresh_token(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_parent_refresh_token() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  -- When a new session is created, mark all parent sessions as revoked
  UPDATE sessions SET is_revoked = TRUE, revoked_at = NOW()
  WHERE user_id = NEW.user_id
    AND id != NEW.id
    AND created_at < NEW.created_at;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.invalidate_parent_refresh_token() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_payout_method_display_private(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_payout_method_display_private() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.helper_id IS DISTINCT FROM OLD.helper_id
     OR convert_to(NEW.bank_name,'UTF8') IS DISTINCT FROM convert_to(OLD.bank_name,'UTF8')
     OR convert_to(NEW.routing_number_last_four,'UTF8') IS DISTINCT FROM convert_to(OLD.routing_number_last_four,'UTF8') THEN
    DELETE FROM public.payout_method_display_private WHERE method_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.invalidate_payout_method_display_private() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_payout_reconciliation_private(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_payout_reconciliation_private() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_RELID <> 'public.payout_reconciliation'::regclass OR TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'invalid payout reconciliation shadow context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.helper_id IS DISTINCT FROM OLD.helper_id
    OR NEW.payout_id IS DISTINCT FROM OLD.payout_id OR NEW.bank_date IS DISTINCT FROM OLD.bank_date
    OR NEW.reconciled IS DISTINCT FROM OLD.reconciled OR NEW.reconciled_at IS DISTINCT FROM OLD.reconciled_at
    OR NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.bank_amount_cents IS DISTINCT FROM OLD.bank_amount_cents
    OR NEW.bank_reference::text COLLATE "C" IS DISTINCT FROM OLD.bank_reference::text COLLATE "C" THEN
    DELETE FROM public.payout_reconciliation_private WHERE reconciliation_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.invalidate_payout_reconciliation_private() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_pending_registration_address_private(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_pending_registration_address_private() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.address_line1 IS DISTINCT FROM OLD.address_line1 OR NEW.zip_code IS DISTINCT FROM OLD.zip_code THEN
    DELETE FROM public.pending_registration_address_private WHERE registration_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.invalidate_pending_registration_address_private() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_pending_registration_successor(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_pending_registration_successor() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_RELID <> 'public.pending_registrations'::regclass
     OR TG_OP <> 'UPDATE' OR TG_WHEN <> 'AFTER' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid pending registration successor invalidation context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.email IS DISTINCT FROM OLD.email
    OR NEW.phone IS DISTINCT FROM OLD.phone
    OR NEW.email_blind_index IS DISTINCT FROM OLD.email_blind_index
    OR NEW.phone_blind_index IS DISTINCT FROM OLD.phone_blind_index
    OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
    OR NEW.updated_at IS DISTINCT FROM OLD.updated_at
    OR NEW.role IS DISTINCT FROM OLD.role
    OR NEW.default_mode IS DISTINCT FROM OLD.default_mode
    OR NEW.account_created IS DISTINCT FROM OLD.account_created
    OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    DELETE FROM public.pending_registration_successor_indexes
      WHERE registration_id=OLD.id OR registration_id=NEW.id;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.invalidate_pending_registration_successor() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_pooled_participant_destination_private(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_pooled_participant_destination_private() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_RELID <> 'public.pooled_order_participants'::regclass OR TG_OP <> 'UPDATE' OR TG_WHEN <> 'AFTER' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid logistics address invalidation context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.destination_address IS DISTINCT FROM OLD.destination_address
    OR NEW.pooled_order_id IS DISTINCT FROM OLD.pooled_order_id
    OR NEW.user_id IS DISTINCT FROM OLD.user_id
    OR NEW.business_id IS DISTINCT FROM OLD.business_id
    OR NEW.destination_country IS DISTINCT FROM OLD.destination_country
    OR NEW.delivery_preference IS DISTINCT FROM OLD.delivery_preference THEN
    DELETE FROM public.pooled_participant_destination_private WHERE participant_id=OLD.id OR participant_id=NEW.id;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.invalidate_pooled_participant_destination_private() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_purchase_order_destination_private(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_purchase_order_destination_private() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
 IF TG_RELID <> 'public.purchase_orders'::regclass OR TG_OP <> 'UPDATE' OR TG_WHEN <> 'AFTER' OR TG_LEVEL <> 'ROW' THEN
   RAISE EXCEPTION 'Invalid PO address invalidation context';
 END IF;
 IF NEW.id IS DISTINCT FROM OLD.id OR NEW.buyer_user_id IS DISTINCT FROM OLD.buyer_user_id OR NEW.buyer_business_id IS DISTINCT FROM OLD.buyer_business_id
   OR NEW.sourcing_request_id IS DISTINCT FROM OLD.sourcing_request_id OR NEW.pooled_order_id IS DISTINCT FROM OLD.pooled_order_id
   OR NEW.supplier_id IS DISTINCT FROM OLD.supplier_id OR NEW.lane_id IS DISTINCT FROM OLD.lane_id
   OR NEW.supplier_product_id IS DISTINCT FROM OLD.supplier_product_id OR NEW.supplier_quote_id IS DISTINCT FROM OLD.supplier_quote_id
   OR NEW.destination_address IS DISTINCT FROM OLD.destination_address OR NEW.destination_country IS DISTINCT FROM OLD.destination_country THEN
   DELETE FROM public.purchase_order_destination_private WHERE purchase_order_id=OLD.id OR purchase_order_id=NEW.id;
 END IF;
 RETURN NEW;
END $$;


ALTER FUNCTION public.invalidate_purchase_order_destination_private() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_restaurant_location_rate_private(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_restaurant_location_rate_private() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_RELID <> 'public.restaurant_location_memberships'::regclass OR TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'invalid location rate shadow context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.restaurant_id IS DISTINCT FROM OLD.restaurant_id
    OR NEW.location_id IS DISTINCT FROM OLD.location_id OR NEW.membership_id IS DISTINCT FROM OLD.membership_id
    OR NEW.pay_rate_cents IS DISTINCT FROM OLD.pay_rate_cents
    OR NEW.pay_rate_period::text COLLATE "C" IS DISTINCT FROM OLD.pay_rate_period::text COLLATE "C" THEN
    DELETE FROM public.restaurant_location_rate_private WHERE assignment_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.invalidate_restaurant_location_rate_private() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_sanctions_custom_birth_dates_shadow(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_sanctions_custom_birth_dates_shadow() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD.birth_dates IS DISTINCT FROM NEW.birth_dates THEN
    DELETE FROM public.credit_sanctions_custom_birth_dates_private WHERE entry_id=OLD.id;
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.invalidate_sanctions_custom_birth_dates_shadow() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_sanctions_list_birth_dates_shadow(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_sanctions_list_birth_dates_shadow() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD.birth_dates IS DISTINCT FROM NEW.birth_dates OR OLD.source_id IS DISTINCT FROM NEW.source_id
      OR OLD.version_id IS DISTINCT FROM NEW.version_id THEN
    DELETE FROM public.credit_sanctions_list_birth_dates_private WHERE entry_id=OLD.id;
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.invalidate_sanctions_list_birth_dates_shadow() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_sanctions_match_birth_dates_shadow(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_sanctions_match_birth_dates_shadow() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD.birth_dates IS DISTINCT FROM NEW.birth_dates OR OLD.screening_id IS DISTINCT FROM NEW.screening_id THEN
    DELETE FROM public.credit_sanctions_match_birth_dates_private WHERE match_id = OLD.id;
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.invalidate_sanctions_match_birth_dates_shadow() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_saved_search_content_envelope(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_saved_search_content_envelope() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  DELETE FROM saved_search_content_envelopes WHERE saved_search_id=OLD.id;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.invalidate_saved_search_content_envelope() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_scheduled_message_envelope(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_scheduled_message_envelope() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  DELETE FROM scheduled_message_content_envelopes WHERE scheduled_message_id=NEW.id;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.invalidate_scheduled_message_envelope() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_session_device_context_private(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_session_device_context_private() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.user_id IS DISTINCT FROM OLD.user_id
     OR convert_to(NEW.ip_address,'UTF8') IS DISTINCT FROM convert_to(OLD.ip_address,'UTF8')
     OR convert_to(NEW.user_agent,'UTF8') IS DISTINCT FROM convert_to(OLD.user_agent,'UTF8')
     OR convert_to(NEW.device_info,'UTF8') IS DISTINCT FROM convert_to(OLD.device_info,'UTF8') THEN
    DELETE FROM public.session_device_context_private WHERE session_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.invalidate_session_device_context_private() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_support_ai_draft_body_envelope(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_support_ai_draft_body_envelope() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.source_content_encrypted := NULL;
  NEW.draft_content_encrypted := NULL;
  NEW.source_content_blind_index := NULL;
  NEW.source_content_index_generation := NULL;
  NEW.source_content_index_probe := NULL;
  NEW.content_encryption_version := NULL;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.invalidate_support_ai_draft_body_envelope() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_support_transcript_content_envelope(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_support_transcript_content_envelope() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  DELETE FROM support_transcript_content_envelopes WHERE transcript_id=OLD.id;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.invalidate_support_transcript_content_envelope() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_tool_terms_ip_private(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_tool_terms_ip_private() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_RELID <> 'public.tool_rental_terms_acceptance'::regclass OR TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'invalid tool terms IP context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.booking_id IS DISTINCT FROM OLD.booking_id OR NEW.accepted_at IS DISTINCT FROM OLD.accepted_at
     OR NEW.user_role::text COLLATE "C" IS DISTINCT FROM OLD.user_role::text COLLATE "C"
     OR NEW.terms_version::text COLLATE "C" IS DISTINCT FROM OLD.terms_version::text COLLATE "C"
     OR NEW.user_agent::text COLLATE "C" IS DISTINCT FROM OLD.user_agent::text COLLATE "C"
     OR NEW.ip_address::text COLLATE "C" IS DISTINCT FROM OLD.ip_address::text COLLATE "C" THEN
    DELETE FROM public.tool_terms_ip_private WHERE acceptance_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.invalidate_tool_terms_ip_private() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_trades_diagnostic_address_shadow(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_trades_diagnostic_address_shadow() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD.service_address IS DISTINCT FROM NEW.service_address OR OLD.business_id IS DISTINCT FROM NEW.business_id THEN
    DELETE FROM public.trades_diagnostic_address_private WHERE diagnostic_request_id=OLD.id;
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.invalidate_trades_diagnostic_address_shadow() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_translation_cache_content_envelope(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_translation_cache_content_envelope() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  DELETE FROM translation_cache_content_envelopes WHERE translation_id=OLD.id;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.invalidate_translation_cache_content_envelope() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_translation_request_content_envelope(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_translation_request_content_envelope() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  DELETE FROM translation_request_content_envelopes WHERE request_id=OLD.id;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.invalidate_translation_request_content_envelope() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_user_home_address_private(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_user_home_address_private() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.address IS DISTINCT FROM OLD.address
     OR NEW.zip IS DISTINCT FROM OLD.zip THEN
    DELETE FROM public.user_home_address_private WHERE home_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.invalidate_user_home_address_private() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_user_last_login_ip_private(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_user_last_login_ip_private() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.last_login_ip IS DISTINCT FROM OLD.last_login_ip THEN
    DELETE FROM public.user_last_login_ip_private WHERE user_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.invalidate_user_last_login_ip_private() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_user_legacy_background_archive(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_user_legacy_background_archive() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.background_check_id IS DISTINCT FROM OLD.background_check_id
     OR NEW.background_check_report_id IS DISTINCT FROM OLD.background_check_report_id
     OR NOT public.user_legacy_background_archive_eligible(
        NEW.deleted_at,NEW.deletion_type,NEW.deletion_scheduled_at,NEW.deletion_finalized_at,
        NEW.original_email_hash,clock_timestamp()) THEN
    DELETE FROM public.user_legacy_background_identity WHERE user_id=NEW.id;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.invalidate_user_legacy_background_archive() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_user_profile_street_private(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_user_profile_street_private() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_RELID <> 'public.users'::regclass OR TG_OP <> 'UPDATE' OR TG_WHEN <> 'AFTER' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid profile street invalidation context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.address_line1 IS DISTINCT FROM OLD.address_line1
    OR NEW.address_line2 IS DISTINCT FROM OLD.address_line2
    OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at
    OR NEW.pseudonymized_at IS DISTINCT FROM OLD.pseudonymized_at
    OR NEW.is_active IS DISTINCT FROM OLD.is_active
    OR NEW.deletion_scheduled_at IS DISTINCT FROM OLD.deletion_scheduled_at THEN
    DELETE FROM public.user_profile_street_private WHERE user_id=OLD.id OR user_id=NEW.id;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.invalidate_user_profile_street_private() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_users_contact_successor(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_users_contact_successor() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_RELID <> 'public.users'::regclass
     OR TG_OP <> 'UPDATE' OR TG_WHEN <> 'AFTER' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid contact successor invalidation context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.email IS DISTINCT FROM OLD.email
     OR NEW.phone IS DISTINCT FROM OLD.phone
     OR NEW.email_encrypted IS DISTINCT FROM OLD.email_encrypted
     OR NEW.phone_encrypted IS DISTINCT FROM OLD.phone_encrypted
     OR NEW.email_blind_index IS DISTINCT FROM OLD.email_blind_index
     OR NEW.phone_blind_index IS DISTINCT FROM OLD.phone_blind_index
     OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at
     OR NEW.pseudonymized_at IS DISTINCT FROM OLD.pseudonymized_at
     OR NEW.deletion_finalized_at IS DISTINCT FROM OLD.deletion_finalized_at
     OR NEW.original_email_hash IS DISTINCT FROM OLD.original_email_hash
     OR NEW.is_internal_contact_domain IS DISTINCT FROM OLD.is_internal_contact_domain THEN
    DELETE FROM public.user_contact_successor_indexes
      WHERE user_id = OLD.id OR user_id = NEW.id;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.invalidate_users_contact_successor() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_vehicle_plate_successor(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_vehicle_plate_successor() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_RELID <> 'public.delivery_vehicles'::regclass
    OR TG_OP <> 'UPDATE' OR TG_WHEN <> 'AFTER' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid vehicle plate successor invalidation context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id
    OR NEW.plate IS DISTINCT FROM OLD.plate
    OR NEW.plate_encrypted IS DISTINCT FROM OLD.plate_encrypted
    OR NEW.plate_blind_index IS DISTINCT FROM OLD.plate_blind_index
    OR NEW.plate_last4 IS DISTINCT FROM OLD.plate_last4
    OR NEW.label IS DISTINCT FROM OLD.label
    OR NEW.active IS DISTINCT FROM OLD.active THEN
    DELETE FROM public.vehicle_plate_successor_indexes WHERE vehicle_id=OLD.id OR vehicle_id=NEW.id;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.invalidate_vehicle_plate_successor() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_w9_address_private(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_w9_address_private() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.address IS DISTINCT FROM OLD.address OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    DELETE FROM public.w9_address_private WHERE w9_record_id = OLD.id;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.invalidate_w9_address_private() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_w9_ip_audit_private(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_w9_ip_audit_private() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
BEGIN
  IF TG_RELID <> 'public.w9_records'::regclass OR TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'invalid W9 IP audit trigger context';
  END IF;
  IF NEW.ip_address::text COLLATE "C" IS DISTINCT FROM OLD.ip_address::text COLLATE "C"
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.id IS DISTINCT FROM OLD.id
     OR NEW.year_applicable IS DISTINCT FROM OLD.year_applicable
     OR NEW.signed_at IS DISTINCT FROM OLD.signed_at
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    DELETE FROM public.w9_ip_audit_private WHERE w9_record_id = OLD.id;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.invalidate_w9_ip_audit_private() OWNER TO baseline_fixture_owner;

--
-- Name: invalidate_writing_style_guide_strict_terms(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.invalidate_writing_style_guide_strict_terms() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  -- Business guides may change their last editor; their tenant is stable.
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.business_id IS DISTINCT FROM OLD.business_id
     OR (OLD.business_id IS NULL AND NEW.user_id IS DISTINCT FROM OLD.user_id) THEN
    RAISE EXCEPTION 'Writing style guide binding is immutable';
  END IF;
  IF NEW.terms IS DISTINCT FROM OLD.terms THEN
    NEW.terms_strict_encrypted := NULL;
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.invalidate_writing_style_guide_strict_terms() OWNER TO baseline_fixture_owner;

--
-- Name: investment_ledger_entries_no_mutation(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.investment_ledger_entries_no_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'investment_ledger_entries is append-only'
    USING ERRCODE = '23514';
END $$;


ALTER FUNCTION public.investment_ledger_entries_no_mutation() OWNER TO baseline_fixture_owner;

--
-- Name: is_time_slot_available(uuid, date, time without time zone, time without time zone); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.is_time_slot_available(p_consultant_id uuid, p_date date, p_start_time time without time zone, p_end_time time without time zone) RETURNS boolean
    LANGUAGE plpgsql
    AS $$
BEGIN
  RETURN NOT EXISTS (
    SELECT 1 FROM consulting_sessions_scheduled
    WHERE consultant_assigned_id = p_consultant_id
      AND scheduled_date = p_date
      AND scheduled_time < p_end_time
      AND (scheduled_time + (duration_minutes || ' minutes')::INTERVAL)::TIME > p_start_time
      AND status IN ('confirmed', 'completed')
  );
END;
$$;


ALTER FUNCTION public.is_time_slot_available(p_consultant_id uuid, p_date date, p_start_time time without time zone, p_end_time time without time zone) OWNER TO baseline_fixture_owner;

--
-- Name: jobs_canonical_fields(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.jobs_canonical_fields() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  ins BOOLEAN := TG_OP = 'INSERT';
  fuzz_deg CONSTANT DOUBLE PRECISION := 2.0 / 69.0;
BEGIN
  -- Money: cents are canonical, dollars mirror them for legacy readers.
  NEW.budget_min_cents := oxsteed_money_cents(ins, CASE WHEN ins THEN NULL ELSE OLD.budget_min END, NEW.budget_min, CASE WHEN ins THEN NULL ELSE OLD.budget_min_cents END, NEW.budget_min_cents);
  NEW.budget_max_cents := oxsteed_money_cents(ins, CASE WHEN ins THEN NULL ELSE OLD.budget_max END, NEW.budget_max, CASE WHEN ins THEN NULL ELSE OLD.budget_max_cents END, NEW.budget_max_cents);
  NEW.job_value_cents := oxsteed_money_cents(ins, CASE WHEN ins THEN NULL ELSE OLD.job_value END, NEW.job_value, CASE WHEN ins THEN NULL ELSE OLD.job_value_cents END, NEW.job_value_cents);
  NEW.customer_total_cents := oxsteed_money_cents(ins, CASE WHEN ins THEN NULL ELSE OLD.customer_total END, NEW.customer_total, CASE WHEN ins THEN NULL ELSE OLD.customer_total_cents END, NEW.customer_total_cents);
  NEW.platform_fee_cents := oxsteed_money_cents(ins, CASE WHEN ins THEN NULL ELSE OLD.platform_fee END, NEW.platform_fee, CASE WHEN ins THEN NULL ELSE OLD.platform_fee_cents END, NEW.platform_fee_cents);
  NEW.protection_fee_cents := oxsteed_money_cents(ins, CASE WHEN ins THEN NULL ELSE OLD.protection_fee END, NEW.protection_fee, CASE WHEN ins THEN NULL ELSE OLD.protection_fee_cents END, NEW.protection_fee_cents);
  NEW.broker_fee_cents := oxsteed_money_cents(ins, CASE WHEN ins THEN NULL ELSE OLD.broker_fee END, NEW.broker_fee, CASE WHEN ins THEN NULL ELSE OLD.broker_fee_cents END, NEW.broker_fee_cents);
  NEW.helper_payout_cents := oxsteed_money_cents(ins, CASE WHEN ins THEN NULL ELSE OLD.helper_payout END, NEW.helper_payout, CASE WHEN ins THEN NULL ELSE OLD.helper_payout_cents END, NEW.helper_payout_cents);
  NEW.budget_min := NEW.budget_min_cents / 100.0;
  NEW.budget_max := NEW.budget_max_cents / 100.0;
  NEW.job_value := NEW.job_value_cents / 100.0;
  NEW.customer_total := NEW.customer_total_cents / 100.0;
  NEW.platform_fee := NEW.platform_fee_cents / 100.0;
  NEW.protection_fee := NEW.protection_fee_cents / 100.0;
  NEW.broker_fee := NEW.broker_fee_cents / 100.0;
  NEW.helper_payout := NEW.helper_payout_cents / 100.0;

  -- Schedule: scheduled_start_at is canonical. Date-only schedules anchor to
  -- 09:00 UTC (the long-standing appointment default) with precision 'date'.
  IF ins THEN
    IF NEW.scheduled_start_at IS NOT NULL THEN
      NEW.scheduled_precision := COALESCE(NEW.scheduled_precision, 'datetime');
    ELSIF NEW.scheduled_time IS NOT NULL THEN
      NEW.scheduled_start_at := NEW.scheduled_time;
      NEW.scheduled_precision := 'datetime';
    ELSIF NEW.scheduled_date IS NOT NULL THEN
      NEW.scheduled_start_at := (NEW.scheduled_date::date + TIME '09:00') AT TIME ZONE 'UTC';
      NEW.scheduled_precision := 'date';
    END IF;
  ELSE
    IF NEW.scheduled_start_at IS DISTINCT FROM OLD.scheduled_start_at
       OR NEW.scheduled_precision IS DISTINCT FROM OLD.scheduled_precision THEN
      IF NEW.scheduled_start_at IS NOT NULL THEN
        NEW.scheduled_precision := COALESCE(NEW.scheduled_precision, 'datetime');
      END IF;
    ELSIF NEW.scheduled_time IS DISTINCT FROM OLD.scheduled_time AND NEW.scheduled_time IS NOT NULL THEN
      NEW.scheduled_start_at := NEW.scheduled_time;
      NEW.scheduled_precision := 'datetime';
    ELSIF NEW.scheduled_date IS DISTINCT FROM OLD.scheduled_date THEN
      IF NEW.scheduled_date IS NULL THEN
        NEW.scheduled_start_at := NULL;
      ELSE
        NEW.scheduled_start_at := (NEW.scheduled_date::date + TIME '09:00') AT TIME ZONE 'UTC';
        NEW.scheduled_precision := 'date';
      END IF;
    END IF;
  END IF;
  IF NEW.scheduled_start_at IS NULL THEN
    NEW.scheduled_precision := NULL;
    NEW.scheduled_date := NULL;
    NEW.scheduled_time := NULL;
  ELSE
    NEW.scheduled_date := (NEW.scheduled_start_at AT TIME ZONE 'UTC')::date;
    NEW.scheduled_time := CASE WHEN NEW.scheduled_precision = 'datetime' THEN NEW.scheduled_start_at ELSE NULL END;
  END IF;

  -- Location: exact coordinates are canonical; the point and the public
  -- fuzzed coordinates are always recomputed from them. Moving the address
  -- without new coordinates clears stale geo so city fallback matching applies.
  IF ins OR NEW.location_lat IS DISTINCT FROM OLD.location_lat OR NEW.location_lng IS DISTINCT FROM OLD.location_lng THEN
    IF NEW.location_lat IS NOT NULL AND NEW.location_lng IS NOT NULL THEN
      NEW.location_point := ST_SetSRID(ST_MakePoint(NEW.location_lng::double precision, NEW.location_lat::double precision), 4326)::geography;
      IF NOT ins OR NEW.location_approx_lat IS NULL OR NEW.location_approx_lng IS NULL THEN
        NEW.location_approx_lat := ROUND((NEW.location_lat::double precision + (random() * 2 - 1) * fuzz_deg)::numeric, 6);
        NEW.location_approx_lng := ROUND((NEW.location_lng::double precision + (random() * 2 - 1) * fuzz_deg)::numeric, 6);
      END IF;
    ELSIF NOT ins THEN
      NEW.location_point := NULL;
      NEW.location_approx_lat := NULL;
      NEW.location_approx_lng := NULL;
    END IF;
  ELSIF NEW.location_city IS DISTINCT FROM OLD.location_city
     OR NEW.location_state IS DISTINCT FROM OLD.location_state
     OR NEW.location_zip IS DISTINCT FROM OLD.location_zip
     OR NEW.location_country IS DISTINCT FROM OLD.location_country
     OR NEW.location_address IS DISTINCT FROM OLD.location_address THEN
    NEW.location_lat := NULL;
    NEW.location_lng := NULL;
    NEW.location_point := NULL;
    NEW.location_approx_lat := NULL;
    NEW.location_approx_lng := NULL;
  END IF;

  -- Full-text search document (only rebuilt when searchable text changes).
  IF ins OR NEW.search_document IS NULL
     OR NEW.title IS DISTINCT FROM OLD.title
     OR NEW.description IS DISTINCT FROM OLD.description
     OR NEW.category_name IS DISTINCT FROM OLD.category_name THEN
    NEW.search_document :=
      setweight(to_tsvector('simple'::regconfig, COALESCE(NEW.title, '')), 'A') ||
      setweight(to_tsvector('simple'::regconfig, COALESCE(NEW.category_name, '')), 'B') ||
      setweight(to_tsvector('simple'::regconfig, COALESCE(NEW.description, '')), 'C');
  END IF;

  -- Optimistic concurrency: any change other than counters/bookkeeping bumps
  -- the version so If-Match / expected_version detects concurrent writers.
  IF NOT ins THEN
    IF (to_jsonb(NEW) - ARRAY['version', 'updated_at', 'bid_count', 'search_document'])
       IS DISTINCT FROM
       (to_jsonb(OLD) - ARRAY['version', 'updated_at', 'bid_count', 'search_document']) THEN
      NEW.version := OLD.version + 1;
    ELSE
      NEW.version := OLD.version;
    END IF;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.jobs_canonical_fields() OWNER TO baseline_fixture_owner;

--
-- Name: jobs_stamp_accepted_at(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.jobs_stamp_accepted_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.status = 'accepted'
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'accepted') THEN
    NEW.accepted_at := NOW();
    NEW.expiry_warning_sent_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.jobs_stamp_accepted_at() OWNER TO baseline_fixture_owner;

--
-- Name: jobs_timezone_and_minor_units(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.jobs_timezone_and_minor_units() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  ins BOOLEAN := TG_OP = 'INSERT';
  exp SMALLINT;
  scale NUMERIC;
BEGIN
  IF NEW.timezone IS NOT NULL AND NEW.scheduled_precision = 'date' AND NEW.scheduled_start_at IS NOT NULL THEN
    IF NEW.scheduled_start_at = ((NEW.scheduled_start_at AT TIME ZONE 'UTC')::date + TIME '09:00') AT TIME ZONE 'UTC'
       AND (ins OR NEW.scheduled_start_at IS DISTINCT FROM OLD.scheduled_start_at OR NEW.timezone IS DISTINCT FROM OLD.timezone) THEN
      NEW.scheduled_start_at := (((NEW.scheduled_start_at AT TIME ZONE 'UTC')::date) + TIME '09:00') AT TIME ZONE NEW.timezone;
    END IF;
    NEW.scheduled_date := (NEW.scheduled_start_at AT TIME ZONE NEW.timezone)::date;
  END IF;

  exp := oxsteed_currency_exponent(COALESCE(NEW.settlement_currency, NEW.currency_code, 'USD'));
  IF exp <> 2 THEN
    scale := power(10::numeric, exp);
    -- *_cents hold minor units of the job currency. Writers for
    -- non-2-decimal currencies must set *_cents (the decimal columns are
    -- derived mirrors), so only mirror back here.
    NEW.budget_min := NEW.budget_min_cents / scale;
    NEW.budget_max := NEW.budget_max_cents / scale;
    NEW.job_value := NEW.job_value_cents / scale;
    NEW.customer_total := NEW.customer_total_cents / scale;
    NEW.platform_fee := NEW.platform_fee_cents / scale;
    NEW.protection_fee := NEW.protection_fee_cents / scale;
    NEW.broker_fee := NEW.broker_fee_cents / scale;
    NEW.helper_payout := NEW.helper_payout_cents / scale;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.jobs_timezone_and_minor_units() OWNER TO baseline_fixture_owner;

--
-- Name: learn_video_identity(text); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.learn_video_identity(raw_url text) RETURNS text
    LANGUAGE plpgsql IMMUTABLE STRICT
    AS $_$
DECLARE
  u TEXT := split_part(btrim(raw_url), '#', 1);
  candidate TEXT;
  encoded TEXT[];
  decoded INTEGER;
BEGIN
  IF u ~* '^https?://(?:[^/?#@]*@)?(?:www\.|m\.)?youtube\.com(?::[0-9]+)?/' THEN
    candidate := substring(substring(u FROM '\?(.*)$') FROM '(?:^|&)(?:v|%76)=([^&]*)');
    IF candidate IS NULL OR candidate = '' THEN
      candidate := substring(split_part(u, '?', 1) FROM '/(?:embed|shorts)/([^/?#]+)');
    END IF;
  ELSIF u ~* '^https?://(?:[^/?#@]*@)?youtu\.be(?::[0-9]+)?/' THEN
    candidate := substring(split_part(u, '?', 1) FROM '(?i)^https?://(?:[^/?#@]*@)?[^/]+/+([^/?#]+)');
  ELSIF u ~* '^https?://(?:[^/?#@]*@)?(?:www\.|player\.)?vimeo\.com(?::[0-9]+)?/' THEN
    candidate := substring(split_part(u, '?', 1) FROM '/([0-9]+)(?:[/?#]|$)');
    IF candidate IS NULL THEN RETURN NULL; END IF;
    RETURN 'vimeo:' || candidate;
  ELSE
    RETURN NULL;
  END IF;
  IF candidate IS NULL THEN RETURN NULL; END IF;
  LOOP
    encoded := regexp_match(candidate, '%([0-9A-Fa-f]{2})');
    EXIT WHEN encoded IS NULL;
    decoded := get_byte(decode(encoded[1], 'hex'), 0);
    IF NOT ((decoded BETWEEN 48 AND 57) OR (decoded BETWEEN 65 AND 90)
      OR (decoded BETWEEN 97 AND 122) OR decoded IN (45,95)) THEN RETURN NULL; END IF;
    candidate := replace(candidate, '%' || encoded[1], chr(decoded));
  END LOOP;
  IF candidate !~ '^[A-Za-z0-9_-]{3,}$' THEN RETURN NULL; END IF;
  RETURN 'youtube:' || candidate;
END;
$_$;


ALTER FUNCTION public.learn_video_identity(raw_url text) OWNER TO baseline_fixture_owner;

--
-- Name: lg_touch_updated_at(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.lg_touch_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
$$;


ALTER FUNCTION public.lg_touch_updated_at() OWNER TO baseline_fixture_owner;

--
-- Name: log_address_reveal(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.log_address_reveal() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.address_revealed_at IS NOT NULL
     AND OLD.address_revealed_at IS NULL THEN
    INSERT INTO admin_audit_log
      (admin_id, action, target_type, target_id, after_state)
    VALUES (
      NEW.address_revealed_to,
      'address_revealed',
      'job',
      NEW.id::text,
      jsonb_build_object(
        'job_id',         NEW.id,
        'helper_id',      NEW.address_revealed_to,
        'revealed_at',    NEW.address_revealed_at,
        'job_start_at',   NEW.scheduled_start_at
      )
    );
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.log_address_reveal() OWNER TO baseline_fixture_owner;

--
-- Name: log_guest_chat_transition(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.log_guest_chat_transition() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD.session_status IS DISTINCT FROM NEW.session_status THEN
    INSERT INTO chat_monitoring_log (
      session_id, event_type, helper_id, metadata
    ) VALUES (
      NEW.id,
      'status_changed',
      NEW.helper_id,
      jsonb_build_object(
        'from_status', OLD.session_status,
        'to_status', NEW.session_status,
        'transition_time_ms', EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - OLD.last_activity_at)) * 1000
      )
    );
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.log_guest_chat_transition() OWNER TO baseline_fixture_owner;

--
-- Name: logistics_touch_updated_at(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.logistics_touch_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.logistics_touch_updated_at() OWNER TO baseline_fixture_owner;

--
-- Name: main_app_payment_dispute_sync_case(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.main_app_payment_dispute_sync_case() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.status IN ('resolved', 'closed') AND OLD.status IS DISTINCT FROM NEW.status THEN
    UPDATE main_app_payment_disputes
       SET status = 'resolved',
           resolved_at = COALESCE(resolved_at, NOW()),
           metadata = metadata || jsonb_build_object('resolved_via', 'support_case', 'case_status', NEW.status),
           updated_at = NOW()
     WHERE support_ticket_uuid = NEW.id
       AND status IN ('open', 'under_review');
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.main_app_payment_dispute_sync_case() OWNER TO baseline_fixture_owner;

--
-- Name: mark_oxsteed_credit_helper_participant_accounts(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.mark_oxsteed_credit_helper_participant_accounts() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.participant_type = 'helper' THEN
    UPDATE oxsteed_credit_accounts
       SET non_negative_balance = TRUE
     WHERE account_type = 'partner_payable'
       AND partner_id = NEW.partner_id
       AND balance_cents >= 0
       AND non_negative_balance = FALSE;
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.mark_oxsteed_credit_helper_participant_accounts() OWNER TO baseline_fixture_owner;

--
-- Name: mark_oxsteed_credit_helper_payable(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.mark_oxsteed_credit_helper_payable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.account_type = 'partner_payable' AND EXISTS (
    SELECT 1 FROM credit_participants cp
     WHERE cp.partner_id = NEW.partner_id AND cp.participant_type = 'helper'
  ) THEN
    NEW.non_negative_balance := TRUE;
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.mark_oxsteed_credit_helper_payable() OWNER TO baseline_fixture_owner;

--
-- Name: migrate_helper_to_business_content(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.migrate_helper_to_business_content() RETURNS void
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_helper_user_id UUID;
  v_business_id INTEGER;
BEGIN
  -- For each helper user, if they have a primary business, copy their profile content
  FOR v_helper_user_id, v_business_id IN
    SELECT u.id, b.id
    FROM users u
    JOIN businesses b ON b.user_id = u.id AND b.is_primary = TRUE
    WHERE u.role IN ('helper', 'helper_pro', 'broker')
  LOOP
    -- Copy profile headline and description
    UPDATE businesses
    SET
      profile_headline = COALESCE(profile_headline, hp.profile_headline),
      description = COALESCE(description, hp.bio_long),
      cover_photo_url = COALESCE(cover_photo_url, hp.cover_photo_url),
      service_radius_miles = COALESCE(NULLIF(service_radius_miles, 10), hp.service_radius_miles),
      availability_json = COALESCE(NULLIF(availability_json, '{}'), hp.availability_json),
      response_rate = COALESCE(NULLIF(response_rate, 0), hp.response_rate),
      updated_at = NOW()
    FROM helper_profiles hp
    WHERE hp.user_id = v_helper_user_id
      AND businesses.id = v_business_id;

    -- Copy services
    INSERT INTO business_services (business_id, name, description, price, price_unit, duration, popular, category, sort_order, is_active)
    SELECT v_business_id, name, description, price, price_unit, duration, popular, category, sort_order, is_active
    FROM helper_services
    WHERE user_id = v_helper_user_id;

    -- Copy FAQs
    INSERT INTO business_faqs (business_id, question, answer, sort_order)
    SELECT v_business_id, question, answer, sort_order
    FROM helper_faqs
    WHERE user_id = v_helper_user_id;

    -- Copy policies
    INSERT INTO business_policies (business_id, title, content, icon, sort_order)
    SELECT v_business_id, title, content, icon, sort_order
    FROM helper_policies
    WHERE user_id = v_helper_user_id;

    -- Copy gallery
    INSERT INTO business_gallery (business_id, url, caption, alt, sort_order)
    SELECT v_business_id, url, caption, '', sort_order
    FROM helper_gallery
    WHERE user_id = v_helper_user_id;

  END LOOP;
END;
$$;


ALTER FUNCTION public.migrate_helper_to_business_content() OWNER TO baseline_fixture_owner;

--
-- Name: mint_entity_id(text); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.mint_entity_id(type_code text) RETURNS text
    LANGUAGE plpgsql
    AS $$
DECLARE
  alphabet CONSTANT TEXT := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  raw BYTEA;
  chars TEXT;
  i INT;
  candidate TEXT;
BEGIN
  IF type_code IS NULL OR type_code NOT IN ('P', 'B', 'R', 'H') THEN
    RAISE EXCEPTION 'mint_entity_id: unknown type code %', type_code;
  END IF;
  LOOP
    raw := gen_random_bytes(8);
    chars := '';
    -- 256 = 8 * 32 exactly, so (byte % 32) is unbiased.
    FOR i IN 0..7 LOOP
      chars := chars || substr(alphabet, (get_byte(raw, i) % 32) + 1, 1);
    END LOOP;
    candidate := 'OX-' || type_code || '-'
      || substr(chars, 1, 4) || '-' || substr(chars, 5, 4)
      || '-' || entity_id_check_char(chars);
    EXIT WHEN NOT EXISTS (SELECT 1 FROM entity_ids WHERE public_id = candidate);
  END LOOP;
  RETURN candidate;
END;
$$;


ALTER FUNCTION public.mint_entity_id(type_code text) OWNER TO baseline_fixture_owner;

--
-- Name: msg_search_tsvector_update(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.msg_search_tsvector_update() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.content_tsv := to_tsvector('english', COALESCE(NEW.content, ''));
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.msg_search_tsvector_update() OWNER TO baseline_fixture_owner;

--
-- Name: offer_campaign_force_personalized(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.offer_campaign_force_personalized() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM growth_segment_versions v
     WHERE v.id = NEW.segment_version_id AND v.is_personalized
  ) THEN
    NEW.is_personalized := TRUE;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.offer_campaign_force_personalized() OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_reject_truncate(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.oxsteed_credit_reject_truncate() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION '% is append-only; TRUNCATE is not permitted', TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege';
END;
$$;


ALTER FUNCTION public.oxsteed_credit_reject_truncate() OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_currency_exponent(text); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.oxsteed_currency_exponent(code text) RETURNS smallint
    LANGUAGE sql STABLE
    AS $$
  SELECT COALESCE((SELECT exponent FROM currency_minor_units WHERE currency_code = upper(code)), 2::smallint)
$$;


ALTER FUNCTION public.oxsteed_currency_exponent(code text) OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_money_cents(boolean, numeric, numeric, integer, integer); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.oxsteed_money_cents(is_insert boolean, old_dollars numeric, new_dollars numeric, old_cents integer, new_cents integer) RETURNS integer
    LANGUAGE plpgsql IMMUTABLE
    AS $$
BEGIN
  IF is_insert THEN
    IF new_cents IS NOT NULL THEN RETURN new_cents; END IF;
    IF new_dollars IS NULL THEN RETURN NULL; END IF;
    RETURN ROUND(new_dollars * 100)::INTEGER;
  END IF;
  IF new_cents IS DISTINCT FROM old_cents THEN RETURN new_cents; END IF;
  IF new_dollars IS DISTINCT FROM old_dollars THEN
    IF new_dollars IS NULL THEN RETURN NULL; END IF;
    RETURN ROUND(new_dollars * 100)::INTEGER;
  END IF;
  RETURN new_cents;
END $$;


ALTER FUNCTION public.oxsteed_money_cents(is_insert boolean, old_dollars numeric, new_dollars numeric, old_cents integer, new_cents integer) OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_outbox_notify(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.oxsteed_outbox_notify() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  PERFORM pg_notify(TG_ARGV[0], '');
  RETURN NULL;
END;
$$;


ALTER FUNCTION public.oxsteed_outbox_notify() OWNER TO baseline_fixture_owner;

--
-- Name: payout_transactions_stamp_completed_at(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.payout_transactions_stamp_completed_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  -- Stamp once, on the transition into completed (or on an insert that
  -- is born completed). An explicit completed_at is never overwritten,
  -- and later touches of the row leave it alone.
  IF NEW.transaction_status = 'completed' AND NEW.completed_at IS NULL THEN
    NEW.completed_at := NOW();
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.payout_transactions_stamp_completed_at() OWNER TO baseline_fixture_owner;

--
-- Name: platform_ledger_sync_type(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.platform_ledger_sync_type() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.source_type := COALESCE(NEW.source_type, NEW.type);
  NEW.type := COALESCE(NEW.type, NEW.source_type);
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.platform_ledger_sync_type() OWNER TO baseline_fixture_owner;

--
-- Name: prevent_admin_audit_update(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.prevent_admin_audit_update() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  -- Narrow carve-out (P3-11-F03): the scheduled user-deletion job may reassign
  -- audit rows belonging to a deleted user to the audit sentinel. Allowed only
  -- when admin_id is the single changed column and only when it changes toward
  -- the sentinel.
  IF NEW.admin_id = '00000000-0000-0000-0000-000000000000'::uuid
     AND OLD.admin_id IS DISTINCT FROM NEW.admin_id
     AND (to_jsonb(OLD) #- '{admin_id}') IS NOT DISTINCT FROM (to_jsonb(NEW) #- '{admin_id}')
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Admin audit log entries are immutable';
END;
$$;


ALTER FUNCTION public.prevent_admin_audit_update() OWNER TO baseline_fixture_owner;

--
-- Name: prevent_analytics_query_audit_mutation(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.prevent_analytics_query_audit_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'analytics_query_audit is append only' USING ERRCODE = '23514';
END;
$$;


ALTER FUNCTION public.prevent_analytics_query_audit_mutation() OWNER TO baseline_fixture_owner;

--
-- Name: prevent_credit_statement_document_change(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.prevent_credit_statement_document_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'Issued credit statement documents are immutable' USING ERRCODE = '55000';
END;
$$;


ALTER FUNCTION public.prevent_credit_statement_document_change() OWNER TO baseline_fixture_owner;

--
-- Name: prevent_direct_schedule_overlap(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.prevent_direct_schedule_overlap() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  guard_ids uuid[];
  gid uuid;
BEGIN
  IF COALESCE(NEW.metadata->>'flow', 'direct') <> 'direct'
     OR NEW.status IN ('cancelled', 'closed', 'completed')
     OR NEW.scheduled_start_at IS NULL
     OR NEW.scheduled_end_at IS NULL THEN
    RETURN NEW;
  END IF;

  -- Guard set: lead assignee plus crew members already persisted in the
  -- junction. On INSERT from the instant-book path the junction lands in the
  -- same transaction after this row; that path takes per-member advisory
  -- locks and re-checks in the app layer, and the trigger still guards the
  -- lead here. On UPDATE (admin PATCH / reschedule) the junction is already
  -- present, so the full crew is guarded.
  SELECT array_agg(DISTINCT uid) INTO guard_ids
    FROM (
      SELECT NEW.assigned_to AS uid WHERE NEW.assigned_to IS NOT NULL
      UNION
      SELECT c.user_id FROM quote_request_crew c WHERE c.quote_request_id = NEW.id
    ) g;

  -- Serialize checks per crew member, including the unassigned pool.
  IF guard_ids IS NOT NULL THEN
    FOREACH gid IN ARRAY guard_ids LOOP
      PERFORM pg_advisory_xact_lock(hashtextextended(gid::text, 0));
    END LOOP;
  ELSE
    PERFORM pg_advisory_xact_lock(hashtextextended('direct-unassigned', 0));
  END IF;

  IF EXISTS (
    SELECT 1
      FROM quote_requests existing
     WHERE existing.id IS DISTINCT FROM NEW.id
       AND COALESCE(existing.metadata->>'flow', 'direct') = 'direct'
       AND existing.status NOT IN ('cancelled', 'closed', 'completed')
       AND existing.scheduled_start_at IS NOT NULL
       AND existing.scheduled_end_at IS NOT NULL
       AND existing.scheduled_start_at < NEW.scheduled_end_at
       AND existing.scheduled_end_at > NEW.scheduled_start_at
       AND (
         -- Guarded crew member (lead or junction) on either side.
         (guard_ids IS NOT NULL
          AND (existing.assigned_to = ANY(guard_ids)
               OR EXISTS (SELECT 1 FROM quote_request_crew ec
                           WHERE ec.quote_request_id = existing.id
                             AND ec.user_id = ANY(guard_ids))))
         -- Unassigned pool: unassigned requests still share one slot.
         OR (guard_ids IS NULL
             AND existing.assigned_to IS NULL
             AND NOT EXISTS (SELECT 1 FROM quote_request_crew ec
                              WHERE ec.quote_request_id = existing.id))
       )
     LIMIT 1
  ) THEN
    RAISE EXCEPTION 'Direct schedule overlaps an existing booking'
      USING ERRCODE = '23P01';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.prevent_direct_schedule_overlap() OWNER TO baseline_fixture_owner;

--
-- Name: prevent_settlement_statement_document_change(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.prevent_settlement_statement_document_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'Issued settlement statement documents are immutable' USING ERRCODE = '55000';
END;
$$;


ALTER FUNCTION public.prevent_settlement_statement_document_change() OWNER TO baseline_fixture_owner;

--
-- Name: prevent_statement_amendment_version_change(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.prevent_statement_amendment_version_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'Issued statement amendment versions are immutable' USING ERRCODE = '55000';
END;
$$;


ALTER FUNCTION public.prevent_statement_amendment_version_change() OWNER TO baseline_fixture_owner;

--
-- Name: prevent_support_conversation_lifecycle_mutation(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.prevent_support_conversation_lifecycle_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'Support conversation lifecycle events are append-only';
END;
$$;


ALTER FUNCTION public.prevent_support_conversation_lifecycle_mutation() OWNER TO baseline_fixture_owner;

--
-- Name: promo_redemption_adjustments_append_only(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.promo_redemption_adjustments_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'promo_redemption_adjustments is append-only';
END;
$$;


ALTER FUNCTION public.promo_redemption_adjustments_append_only() OWNER TO baseline_fixture_owner;

--
-- Name: promotion_conversion_reverse(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.promotion_conversion_reverse() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  reason TEXT := CASE WHEN NEW.status::TEXT IN ('cancelled', 'accepted_cancelled') THEN 'cancelled' ELSE 'refunded' END;
BEGIN
  BEGIN
    UPDATE promotion_link_events
       SET reversed_at = NOW(), reversal_reason = reason
     WHERE dedupe_key = 'conversion:' || encode(sha256(convert_to(TG_ARGV[0] || ':' || NEW.id::TEXT, 'UTF8')), 'hex')
       AND event_type = 'conversion' AND reversed_at IS NULL;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'promotion conversion reversal skipped: %', SQLERRM;
  END;
  RETURN NULL;
END $$;


ALTER FUNCTION public.promotion_conversion_reverse() OWNER TO baseline_fixture_owner;

--
-- Name: propagate_oxsteed_credit_account_status_to_cards(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.propagate_oxsteed_credit_account_status_to_cards() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status OR NEW.status = 'active' THEN RETURN NEW; END IF;
  WITH changed AS (
    UPDATE oxsteed_credit_cards SET status = 'revoked', revoked_at = NOW(), updated_at = NOW()
    WHERE account_id = NEW.id AND status IN ('pending', 'active', 'frozen')
    RETURNING id, customer_id
  )
  INSERT INTO oxsteed_credit_audit_events
    (action_type, customer_id, resource_type, resource_id, reason, after_state, metadata)
  SELECT 'credit.card.account_status_propagated', customer_id, 'credit_card', id::text,
    'Card revoked because its OxSteed Credit account is no longer active',
    jsonb_build_object('status', 'revoked', 'accountStatus', NEW.status),
    jsonb_build_object('source', 'database_account_status_guard') FROM changed;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.propagate_oxsteed_credit_account_status_to_cards() OWNER TO baseline_fixture_owner;

--
-- Name: propagate_oxsteed_credit_agreement_status(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.propagate_oxsteed_credit_agreement_status() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  target_entitlement_status VARCHAR(20);
  entitlement RECORD;
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  target_entitlement_status := CASE NEW.status
    WHEN 'suspended' THEN 'suspended'
    WHEN 'expired' THEN 'expired'
    WHEN 'terminated' THEN 'revoked'
    ELSE NULL
  END;

  IF target_entitlement_status IS NULL THEN
    RETURN NEW;
  END IF;

  FOR entitlement IN
    SELECT id, customer_id, status
      FROM oxsteed_credit_customer_entitlements
     WHERE agreement_id = NEW.id
       AND status = 'active'
     FOR UPDATE
  LOOP
    UPDATE oxsteed_credit_customer_entitlements
       SET status = target_entitlement_status,
           reason = CASE target_entitlement_status
             WHEN 'suspended' THEN 'Credit access suspended because its agreement was suspended'
             WHEN 'expired' THEN 'Credit access expired because its agreement ended'
             ELSE 'Credit access revoked because its agreement was terminated'
           END,
           metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
             'systemStatusPropagation', true,
             'agreementStatus', NEW.status
           ),
           updated_at = NOW()
     WHERE id = entitlement.id
       AND status = 'active';

    INSERT INTO oxsteed_credit_audit_events
      (action_type, actor_user_id, customer_id, partner_id, resource_type,
       resource_id, reason, before_state, after_state, metadata)
    VALUES (
      'credit.entitlement.agreement_status_propagated',
      NULL,
      entitlement.customer_id,
      NEW.partner_id,
      'credit_entitlement',
      entitlement.id::TEXT,
      'Customer Credit access was updated because its agreement changed status',
      jsonb_build_object('status', entitlement.status),
      jsonb_build_object('status', target_entitlement_status),
      jsonb_build_object('source', 'database_agreement_status_guard', 'agreementStatus', NEW.status)
    );
  END LOOP;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.propagate_oxsteed_credit_agreement_status() OWNER TO baseline_fixture_owner;

--
-- Name: propagate_oxsteed_credit_partner_status(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.propagate_oxsteed_credit_partner_status() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  agreement RECORD;
  hold RECORD;
  target_status VARCHAR(24);
  automatic_release_reason TEXT;
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  IF NEW.status = 'suspended' THEN
    target_status := 'suspended';
    automatic_release_reason := 'Hold released because its Credit partner was suspended';
  ELSIF NEW.status = 'terminated' THEN
    target_status := 'terminated';
    automatic_release_reason := 'Hold released because its Credit partner was terminated';
  ELSE
    RETURN NEW;
  END IF;

  FOR agreement IN
    SELECT id, status
      FROM oxsteed_credit_partner_agreements
     WHERE partner_id = NEW.id
       AND status <> 'terminated'
     FOR UPDATE
  LOOP
    IF target_status = 'suspended' AND agreement.status <> 'active' THEN
      CONTINUE;
    END IF;

    UPDATE oxsteed_credit_partner_agreements
       SET status = target_status,
           updated_at = NOW()
     WHERE id = agreement.id;

    INSERT INTO oxsteed_credit_audit_events
      (action_type, partner_id, resource_type, resource_id, reason,
       before_state, after_state, metadata)
    VALUES (
      'credit.agreement.partner_status_propagated',
      NEW.id,
      'credit_agreement',
      agreement.id::TEXT,
      CASE WHEN target_status = 'suspended'
        THEN 'Agreement suspended because its Credit partner was suspended'
        ELSE 'Agreement terminated because its Credit partner was terminated'
      END,
      jsonb_build_object('status', agreement.status),
      jsonb_build_object('status', target_status),
      jsonb_build_object('source', 'database_partner_status_guard')
    );
  END LOOP;

  FOR hold IN
    SELECT id, account_id, customer_id, amount_cents
      FROM oxsteed_credit_holds
     WHERE partner_id = NEW.id
       AND status = 'active'
     FOR UPDATE
  LOOP
    UPDATE oxsteed_credit_holds
       SET status = 'released',
           released_at = NOW(),
           release_actor_type = 'system',
           release_reason = automatic_release_reason,
           updated_at = NOW()
     WHERE id = hold.id
       AND status = 'active';

    INSERT INTO oxsteed_credit_audit_events
      (action_type, actor_user_id, customer_id, partner_id, resource_type,
       resource_id, reason, after_state, metadata)
    VALUES (
      'credit.hold.partner_status_released',
      NULL,
      hold.customer_id,
      NEW.id,
      'credit_hold',
      hold.id::TEXT,
      automatic_release_reason,
      jsonb_build_object('status', 'released', 'amountCents', hold.amount_cents),
      jsonb_build_object('source', 'database_partner_status_guard')
    );
  END LOOP;

  UPDATE oxsteed_credit_accounts a
     SET reserved_cents = (
       SELECT COALESCE(SUM(h.amount_cents), 0)::BIGINT
         FROM oxsteed_credit_holds h
        WHERE h.account_id = a.id
          AND h.status = 'active'
     ),
         updated_at = NOW()
   WHERE a.account_type = 'customer_wallet'
     AND EXISTS (
       SELECT 1
         FROM oxsteed_credit_holds h
        WHERE h.account_id = a.id
          AND h.partner_id = NEW.id
     );

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.propagate_oxsteed_credit_partner_status() OWNER TO baseline_fixture_owner;

--
-- Name: propagate_oxsteed_credit_restaurant_status(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.propagate_oxsteed_credit_restaurant_status() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  partner RECORD;
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status OR NEW.status = 'active' THEN
    RETURN NEW;
  END IF;

  FOR partner IN
    SELECT id, status
      FROM oxsteed_credit_partners
     WHERE restaurant_id = NEW.id
       AND status = 'active'
     FOR UPDATE
  LOOP
    UPDATE oxsteed_credit_partners
       SET status = 'suspended',
           updated_at = NOW()
     WHERE id = partner.id
       AND status = 'active';

    INSERT INTO oxsteed_credit_audit_events
      (action_type, partner_id, resource_type, resource_id, reason,
       before_state, after_state, metadata)
    VALUES (
      'credit.partner.restaurant_status_propagated',
      partner.id,
      'credit_partner',
      partner.id::TEXT,
      'Credit partner suspended because its restaurant is not active',
      jsonb_build_object('status', partner.status),
      jsonb_build_object('status', 'suspended', 'restaurantStatus', NEW.status),
      jsonb_build_object('source', 'database_restaurant_status_guard')
    );
  END LOOP;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.propagate_oxsteed_credit_restaurant_status() OWNER TO baseline_fixture_owner;

--
-- Name: protect_ops_runbook_history(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.protect_ops_runbook_history() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN RAISE EXCEPTION 'Runbook history is append-only'; END $$;


ALTER FUNCTION public.protect_ops_runbook_history() OWNER TO baseline_fixture_owner;

--
-- Name: protect_ready_statement_artifact(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.protect_ready_statement_artifact() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD.state = 'ready' THEN
    RAISE EXCEPTION 'Ready statement artifacts are immutable' USING ERRCODE = '23514';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;


ALTER FUNCTION public.protect_ready_statement_artifact() OWNER TO baseline_fixture_owner;

--
-- Name: protect_statement_issuance_language(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.protect_statement_issuance_language() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD.issuance_language IS NOT NULL AND NEW.issuance_language IS DISTINCT FROM OLD.issuance_language THEN
    RAISE EXCEPTION 'Statement original language is immutable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.protect_statement_issuance_language() OWNER TO baseline_fixture_owner;

--
-- Name: purge_edit_history_for_erased_message(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.purge_edit_history_for_erased_message() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.content = '[erased]' AND NEW.deleted_at IS NOT NULL AND EXISTS (
    SELECT 1 FROM users u WHERE u.id = NEW.sender_id
      AND u.pseudonymized_at IS NOT NULL AND u.deleted_at IS NOT NULL
  ) THEN
    DELETE FROM message_edit_history WHERE message_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.purge_edit_history_for_erased_message() OWNER TO baseline_fixture_owner;

--
-- Name: pv_scheduled_actions_compat(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.pv_scheduled_actions_compat() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.scheduled_for IS NULL THEN
    NEW.scheduled_for := NEW.scheduled_at;
  ELSIF NEW.scheduled_at IS NULL THEN
    NEW.scheduled_at := NEW.scheduled_for;
  END IF;
  IF NEW.timezone IS NULL OR NEW.timezone = '' THEN
    NEW.timezone := 'UTC';
  END IF;
  IF NEW.idempotency_key IS NULL OR NEW.idempotency_key = '' THEN
    NEW.idempotency_key := 'pv-sched-auto-' || NEW.id::text;
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.pv_scheduled_actions_compat() OWNER TO baseline_fixture_owner;

--
-- Name: recalculate_business_review_stats(integer); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.recalculate_business_review_stats(business_id_param integer) RETURNS TABLE(avg_rating numeric, review_count bigint)
    LANGUAGE plpgsql
    AS $$
BEGIN
  RETURN QUERY
  SELECT
    ROUND(AVG(rating)::NUMERIC, 2) as avg_rating,
    COUNT(*)::BIGINT as review_count
  FROM business_reviews
  WHERE business_id = business_id_param;
END;
$$;


ALTER FUNCTION public.recalculate_business_review_stats(business_id_param integer) OWNER TO baseline_fixture_owner;

--
-- Name: recalculate_helper_rating(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.recalculate_helper_rating() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  UPDATE helper_profiles
  SET
    avg_rating    = (
      SELECT ROUND(AVG(rating)::numeric, 2)
      FROM reviews
      WHERE reviewee_id = NEW.reviewee_id
        AND is_public   = true
    ),
    total_reviews = (
      SELECT COUNT(*)
      FROM reviews
      WHERE reviewee_id = NEW.reviewee_id
        AND is_public   = true
    )
  WHERE user_id = NEW.reviewee_id;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.recalculate_helper_rating() OWNER TO baseline_fixture_owner;

--
-- Name: record_ops_runbook_version(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.record_ops_runbook_version() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 INSERT INTO ops_runbook_versions(runbook_id,version,snapshot) VALUES(NEW.id,NEW.version,to_jsonb(NEW));
 INSERT INTO admin_audit_log(admin_id,action,target_type,target_key,before_state,after_state)
 VALUES(NEW.updated_by,'ops_runbook_' || lower(TG_OP),'ops_runbook',NEW.id::text,
        CASE WHEN TG_OP='UPDATE' THEN to_jsonb(OLD) ELSE NULL END,to_jsonb(NEW));
 RETURN NEW;
END $$;


ALTER FUNCTION public.record_ops_runbook_version() OWNER TO baseline_fixture_owner;

--
-- Name: record_support_conversation_lifecycle_event(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.record_support_conversation_lifecycle_event() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO support_conversation_lifecycle_events (
      conversation_id, status_from, status_to, changed_at
    ) VALUES (
      NEW.id,
      CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD.status END,
      NEW.status,
      CURRENT_TIMESTAMP
    );
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.record_support_conversation_lifecycle_event() OWNER TO baseline_fixture_owner;

--
-- Name: redact_email_digest_snapshots_for_erased_recipient(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.redact_email_digest_snapshots_for_erased_recipient() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.pseudonymized_at IS NOT NULL AND NEW.deleted_at IS NOT NULL THEN
    UPDATE email_digest_queue SET title='[erased]',body=NULL
      WHERE user_id=NEW.id AND notification_id IS NULL;
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.redact_email_digest_snapshots_for_erased_recipient() OWNER TO baseline_fixture_owner;

--
-- Name: redact_new_message_notifications_for_erased_subject(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.redact_new_message_notifications_for_erased_subject() RETURNS trigger
    LANGUAGE plpgsql
    AS $_$
BEGIN
  IF NEW.pseudonymized_at IS NOT NULL AND NEW.deleted_at IS NOT NULL THEN
    UPDATE notifications n SET title='[erased]',body='[erased]'
      WHERE n.type='new_message' AND (
        n.user_id=NEW.id OR EXISTS (
          SELECT 1 FROM messages m WHERE m.sender_id=NEW.id
            AND m.id=CASE WHEN (n.data->>'messageId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              THEN (n.data->>'messageId')::uuid ELSE NULL END
            AND n.delivery_key='message:'||m.id::text||':'||n.user_id::text
            AND n.data->>'messageId'=m.id::text
            AND n.data->>'conversationId'=m.conversation_id::text
        )
      );
  END IF;
  RETURN NEW;
END;
$_$;


ALTER FUNCTION public.redact_new_message_notifications_for_erased_subject() OWNER TO baseline_fixture_owner;

--
-- Name: redact_scheduled_messages_for_erased_sender(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.redact_scheduled_messages_for_erased_sender() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.pseudonymized_at IS NOT NULL AND NEW.deleted_at IS NOT NULL THEN
    UPDATE scheduled_messages
      SET content='[erased]',
          status=CASE WHEN status='pending' THEN 'cancelled' ELSE status END,
          updated_at=NOW()
      WHERE sender_id=NEW.id;
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.redact_scheduled_messages_for_erased_sender() OWNER TO baseline_fixture_owner;

--
-- Name: refresh_business_review_aggregates(integer); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.refresh_business_review_aggregates(p_business_id integer) RETURNS void
    LANGUAGE plpgsql
    AS $$
BEGIN
  UPDATE businesses
     SET avg_rating    = COALESCE((SELECT ROUND(AVG(rating)::numeric, 2) FROM business_reviews WHERE business_id = p_business_id), 0),
         total_reviews = COALESCE((SELECT COUNT(*)                              FROM business_reviews WHERE business_id = p_business_id), 0)
   WHERE id = p_business_id;
END;
$$;


ALTER FUNCTION public.refresh_business_review_aggregates(p_business_id integer) OWNER TO baseline_fixture_owner;

--
-- Name: refresh_food_restaurant_order_stats(bigint); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.refresh_food_restaurant_order_stats(p_restaurant_id bigint) RETURNS void
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF p_restaurant_id IS NULL THEN
    RETURN;
  END IF;

  UPDATE food_restaurants fr
     SET order_count = COALESCE(order_rollup.order_count, 0),
         last_ordered_at = order_rollup.last_ordered_at,
         updated_at = NOW()
    FROM (
      SELECT COUNT(*)::int AS order_count,
             MAX(created_at) AS last_ordered_at
        FROM food_orders
       WHERE restaurant_id = p_restaurant_id
         AND status <> 'cancelled'
    ) order_rollup
   WHERE fr.id = p_restaurant_id;
END;
$$;


ALTER FUNCTION public.refresh_food_restaurant_order_stats(p_restaurant_id bigint) OWNER TO baseline_fixture_owner;

--
-- Name: refresh_food_restaurant_rating(bigint); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.refresh_food_restaurant_rating(p_restaurant_id bigint) RETURNS void
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF p_restaurant_id IS NULL THEN
    RETURN;
  END IF;

  UPDATE food_restaurants fr
     SET avg_rating = COALESCE(review_rollup.avg_rating, 0),
         rating_count = COALESCE(review_rollup.rating_count, 0),
         last_reviewed_at = review_rollup.last_reviewed_at,
         updated_at = NOW()
    FROM (
      SELECT ROUND(AVG(rating)::numeric, 2) AS avg_rating,
             COUNT(*)::int AS rating_count,
             MAX(created_at) AS last_reviewed_at
        FROM food_reviews
       WHERE restaurant_id = p_restaurant_id
    ) review_rollup
   WHERE fr.id = p_restaurant_id;
END;
$$;


ALTER FUNCTION public.refresh_food_restaurant_rating(p_restaurant_id bigint) OWNER TO baseline_fixture_owner;

--
-- Name: register_user(character varying, character varying, character varying, character varying, character varying); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.register_user(p_email character varying, p_password_hash character varying, p_first_name character varying, p_last_name character varying, p_role character varying) RETURNS uuid
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_user_id UUID;
BEGIN
  INSERT INTO users (email, password_hash, first_name, last_name, role, created_at, updated_at)
  VALUES (p_email, p_password_hash, p_first_name, p_last_name, p_role, NOW(), NOW())
  RETURNING id INTO v_user_id;
  RETURN v_user_id;
EXCEPTION
  WHEN unique_violation THEN
    -- Email already registered - handled by caller
    RETURN NULL;
END;
$$;


ALTER FUNCTION public.register_user(p_email character varying, p_password_hash character varying, p_first_name character varying, p_last_name character varying, p_role character varying) OWNER TO baseline_fixture_owner;

--
-- Name: FUNCTION register_user(p_email character varying, p_password_hash character varying, p_first_name character varying, p_last_name character varying, p_role character varying); Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON FUNCTION public.register_user(p_email character varying, p_password_hash character varying, p_first_name character varying, p_last_name character varying, p_role character varying) IS 'Atomically registers a user with database-enforced email uniqueness';


--
-- Name: reject_audit_log_delete(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.reject_audit_log_delete() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'audit log table % is append-only; DELETE is not permitted', TG_TABLE_NAME
    USING ERRCODE = '55000';
  RETURN NULL;
END;
$$;


ALTER FUNCTION public.reject_audit_log_delete() OWNER TO baseline_fixture_owner;

--
-- Name: reject_business_invoice_proof_use_mutation(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.reject_business_invoice_proof_use_mutation() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public'
    AS $$
BEGIN
  RAISE EXCEPTION 'Business invoice payment proof uses are immutable';
END $$;


ALTER FUNCTION public.reject_business_invoice_proof_use_mutation() OWNER TO baseline_fixture_owner;

--
-- Name: reject_oxsteed_credit_audit_mutation(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.reject_oxsteed_credit_audit_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'OxSteed Credit audit events are append-only'
    USING ERRCODE = '55000';
END;
$$;


ALTER FUNCTION public.reject_oxsteed_credit_audit_mutation() OWNER TO baseline_fixture_owner;

--
-- Name: reject_oxsteed_credit_entry_mutation(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.reject_oxsteed_credit_entry_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'OxSteed Credit journal entries are append-only; post a compensating transaction'
    USING ERRCODE = '55000';
END;
$$;


ALTER FUNCTION public.reject_oxsteed_credit_entry_mutation() OWNER TO baseline_fixture_owner;

--
-- Name: reject_oxsteed_credit_hold_mutation(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.reject_oxsteed_credit_hold_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'OxSteed Credit hold authorization is append-only'
      USING ERRCODE = '55000';
  END IF;

  IF NEW.account_id IS DISTINCT FROM OLD.account_id
     OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
     OR NEW.partner_id IS DISTINCT FROM OLD.partner_id
     OR NEW.agreement_id IS DISTINCT FROM OLD.agreement_id
     OR NEW.amount_cents IS DISTINCT FROM OLD.amount_cents
     OR NEW.currency_code IS DISTINCT FROM OLD.currency_code
     OR NEW.purpose IS DISTINCT FROM OLD.purpose
     OR NEW.reference_type IS DISTINCT FROM OLD.reference_type
     OR NEW.reference_id IS DISTINCT FROM OLD.reference_id
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
     OR NEW.correlation_id IS DISTINCT FROM OLD.correlation_id
     OR NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.metadata IS DISTINCT FROM OLD.metadata
     OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'OxSteed Credit hold authorization is append-only'
      USING ERRCODE = '55000';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.reject_oxsteed_credit_hold_mutation() OWNER TO baseline_fixture_owner;

--
-- Name: reject_oxsteed_credit_transaction_mutation(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.reject_oxsteed_credit_transaction_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'OxSteed Credit transactions are append-only; post a compensating transaction'
    USING ERRCODE = '55000';
END;
$$;


ALTER FUNCTION public.reject_oxsteed_credit_transaction_mutation() OWNER TO baseline_fixture_owner;

--
-- Name: reject_settlement_source_history_mutation(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.reject_settlement_source_history_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN RAISE EXCEPTION 'Settlement source history is immutable'; END $$;


ALTER FUNCTION public.reject_settlement_source_history_mutation() OWNER TO baseline_fixture_owner;

--
-- Name: reject_shift_version_update(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.reject_shift_version_update() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'business_staff_shift_versions are immutable';
END;
$$;


ALTER FUNCTION public.reject_shift_version_update() OWNER TO baseline_fixture_owner;

--
-- Name: require_business_invoice_proof_consume(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.require_business_invoice_proof_consume() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public'
    AS $$
BEGIN
  IF NEW.business_id IS NOT NULL AND NEW.mark_paid_confirmed_by IS NOT NULL
    AND NEW.mark_paid_confirmed_at IS NOT NULL THEN
    IF NEW.payment_proof_binding_id IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.business_invoice_payment_proof_uses u
       WHERE u.invoice_id = NEW.id AND u.business_id = NEW.business_id
         AND u.proof_binding_id = NEW.payment_proof_binding_id
         AND u.xmin = pg_current_xact_id()::xid
         AND u.review_version = OLD.id::text || '.' || OLD.xmin::text
         AND u.maker_user_id = NEW.payment_proof_submitted_by::text
         AND u.checker_user_id = NEW.mark_paid_confirmed_by::text
         AND u.previous_paid_minor = OLD.amount_paid * power(10::numeric,u.currency_minor_units)
         AND u.total_minor = NEW.total * power(10::numeric,u.currency_minor_units)
         AND u.previous_paid_minor + u.amount_minor = NEW.amount_paid * power(10::numeric,u.currency_minor_units)
         AND u.currency_code = upper(NEW.currency_code)
         AND u.amount_minor = NEW.payment_proof_amount_minor
         AND u.previous_paid_minor = NEW.payment_proof_previous_paid_minor
         AND u.total_minor = NEW.payment_proof_total_minor
         AND u.currency_code = NEW.payment_proof_currency_code
         AND u.currency_minor_units = NEW.payment_proof_currency_minor_units
         AND ((NEW.status = 'paid' AND NEW.amount_paid = NEW.total)
           OR (NEW.status = 'partial' AND NEW.amount_paid < NEW.total))
    ) THEN
      RAISE EXCEPTION 'Business invoice manual confirmation requires bound proof consumption';
    END IF;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.require_business_invoice_proof_consume() OWNER TO baseline_fixture_owner;

--
-- Name: require_email_verification(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.require_email_verification() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  -- If email changed, require reverification
  IF NEW.email IS DISTINCT FROM OLD.email THEN
    NEW.email_verified = FALSE;
    NEW.email_verified_at = NULL;
    -- Token generation handled by application
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.require_email_verification() OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_brand_assign(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.restaurant_brand_assign() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE brand_key BIGINT;
DECLARE biz_key BIGINT;
BEGIN
  IF NEW.brand_id IS NOT NULL THEN RETURN NEW; END IF;
  biz_key := NEW.business_id;
  IF biz_key IS NULL THEN RETURN NEW; END IF;
  SELECT rb.id INTO brand_key FROM restaurant_brands rb WHERE rb.slug = 'brand-' || biz_key;
  IF brand_key IS NULL THEN
    INSERT INTO restaurant_brands (name, slug, owner_user_id, created_by)
    SELECT b.business_name, 'brand-' || b.id, NEW.owner_user_id, NEW.owner_user_id
      FROM businesses b WHERE b.id = biz_key
    RETURNING id INTO brand_key;
  END IF;
  NEW.brand_id := brand_key;
  RETURN NEW;
END $$;


ALTER FUNCTION public.restaurant_brand_assign() OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_default_region_created(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.restaurant_default_region_created() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  PERFORM restaurant_ensure_default_region(NEW.id);
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.restaurant_default_region_created() OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_default_store_created(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.restaurant_default_store_created() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  PERFORM restaurant_ensure_default_store(NEW.id);
  RETURN NEW;
END $$;


ALTER FUNCTION public.restaurant_default_store_created() OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_delivery_marketplace_updated_at(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.restaurant_delivery_marketplace_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END $$;


ALTER FUNCTION public.restaurant_delivery_marketplace_updated_at() OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_device_registry_from_app_device(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.restaurant_device_registry_from_app_device() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE role_key TEXT;
BEGIN
  role_key := CASE NEW.app_key
    WHEN 'restaurant' THEN 'manager' WHEN 'credit_kiosk' THEN 'kiosk'
    ELSE NEW.app_key END;
  INSERT INTO restaurant_devices
    (restaurant_id,location_id,device_role,capabilities,pairing_source,source_app_device_id,source_key,status,last_seen_at)
  VALUES (NEW.restaurant_id,NEW.location_id,role_key,
    COALESCE(NEW.config,'{}'::jsonb)||jsonb_build_object('app_key',NEW.app_key,'mode',NEW.mode),
    'app_device',NEW.id,'app_device:'||NEW.id,
    CASE WHEN NEW.status='disabled' THEN 'disabled' ELSE 'active' END,NEW.last_seen_at)
  ON CONFLICT (restaurant_id,source_key) DO UPDATE SET
    location_id=EXCLUDED.location_id,device_role=EXCLUDED.device_role,
    capabilities=EXCLUDED.capabilities,status=EXCLUDED.status,last_seen_at=EXCLUDED.last_seen_at,updated_at=NOW();
  RETURN NEW;
END $$;


ALTER FUNCTION public.restaurant_device_registry_from_app_device() OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_device_registry_from_display_pairing(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.restaurant_device_registry_from_display_pairing() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.paired_at IS NULL THEN RETURN NEW; END IF;
  INSERT INTO restaurant_devices
    (restaurant_id, location_id, device_role, capabilities, pairing_source,
     source_display_pairing_id, source_key, status, last_seen_at)
  VALUES
    (NEW.restaurant_id, NEW.location_id, 'display',
     jsonb_build_object('display', true, 'label', NEW.label, 'pairing', 'display_pairing'),
     'display_pairing', NEW.id, 'display_pairing:' || NEW.id,
     'active', NEW.last_seen_at)
  ON CONFLICT (restaurant_id, source_key) DO UPDATE SET
    location_id = EXCLUDED.location_id,
    capabilities = EXCLUDED.capabilities,
    last_seen_at = EXCLUDED.last_seen_at,
    updated_at = NOW();
  RETURN NEW;
END $$;


ALTER FUNCTION public.restaurant_device_registry_from_display_pairing() OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_device_source_deleted(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.restaurant_device_source_deleted() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  UPDATE restaurant_devices SET status='disabled',updated_at=NOW()
    WHERE restaurant_id=OLD.restaurant_id
      AND source_key=(CASE TG_TABLE_NAME WHEN 'display_pairings' THEN 'display_pairing:' ELSE 'app_device:' END)||OLD.id;
  RETURN OLD;
END $$;


ALTER FUNCTION public.restaurant_device_source_deleted() OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_ensure_default_region(bigint); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.restaurant_ensure_default_region(restaurant_key bigint) RETURNS bigint
    LANGUAGE plpgsql
    AS $$
DECLARE region_key BIGINT;
BEGIN
  SELECT id INTO region_key
    FROM restaurant_regions
   WHERE restaurant_id = restaurant_key
     AND LOWER(code) = 'all-stores'
   LIMIT 1;
  IF region_key IS NULL THEN
    INSERT INTO restaurant_regions (restaurant_id, code, name)
    VALUES (restaurant_key, 'all-stores', 'All stores')
    ON CONFLICT DO NOTHING;
    SELECT id INTO region_key
      FROM restaurant_regions
     WHERE restaurant_id = restaurant_key AND LOWER(code) = 'all-stores'
     LIMIT 1;
  END IF;
  RETURN region_key;
END;
$$;


ALTER FUNCTION public.restaurant_ensure_default_region(restaurant_key bigint) OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_ensure_default_store(bigint); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.restaurant_ensure_default_store(restaurant_key bigint) RETURNS void
    LANGUAGE plpgsql
    AS $$
DECLARE store_key BIGINT;
BEGIN
  IF EXISTS(SELECT 1 FROM restaurant_locations WHERE restaurant_id=restaurant_key) THEN RETURN; END IF;
  INSERT INTO restaurant_locations(restaurant_id,name,address_street,address_city,
    address_state,address_zip,address_country,latitude,longitude,timezone,phone,
    is_primary,status,operating_hours)
  SELECT fr.id,fr.display_name,fr.address_street,fr.address_city,fr.address_state,
    fr.address_zip,COALESCE(fr.address_country,'US'),fr.latitude,fr.longitude,
    COALESCE(NULLIF(fr.timezone,''),'UTC'),fr.phone,TRUE,'paused',COALESCE(fr.operating_hours,'{}'::jsonb)
  FROM food_restaurants fr WHERE fr.id=restaurant_key RETURNING id INTO store_key;
  IF store_key IS NULL THEN RETURN; END IF;
  -- These restaurants previously had no stores. Their legacy records belong
  -- to this sole store. Preserve issued queue numbers when switching scope.
  UPDATE food_orders SET location_id=store_key WHERE restaurant_id=restaurant_key AND location_id IS NULL;
  UPDATE restaurant_pos_payments SET location_id=store_key WHERE restaurant_id=restaurant_key AND location_id IS NULL;
  UPDATE restaurant_pos_shifts SET location_id=store_key WHERE restaurant_id=restaurant_key AND location_id IS NULL;
  UPDATE restaurant_printer_jobs SET location_id=store_key WHERE restaurant_id=restaurant_key AND location_id IS NULL;
  UPDATE restaurant_inventory_items SET location_id=store_key WHERE restaurant_id=restaurant_key AND location_id IS NULL;
  UPDATE restaurant_daily_counters SET location_id=store_key WHERE restaurant_id=restaurant_key AND location_id IS NULL;
END $$;


ALTER FUNCTION public.restaurant_ensure_default_store(restaurant_key bigint) OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_fill_operational_location(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.restaurant_fill_operational_location() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE payload JSONB := to_jsonb(NEW);
        restaurant_key BIGINT;
        resolved BIGINT;
        source_key BIGINT;
        source_kind TEXT := COALESCE(TG_ARGV[0], 'primary');
BEGIN
  restaurant_key := NULLIF(payload ->> 'restaurant_id', '')::BIGINT;
  IF NEW.location_id IS NULL AND source_kind = 'order' THEN
    source_key := NULLIF(payload ->> 'food_order_id', '')::BIGINT;
    SELECT location_id INTO resolved FROM food_orders WHERE id = source_key AND restaurant_id = restaurant_key;
  ELSIF NEW.location_id IS NULL AND source_kind = 'shift' THEN
    source_key := NULLIF(payload ->> 'shift_id', '')::BIGINT;
    SELECT location_id INTO resolved FROM restaurant_pos_shifts WHERE id = source_key AND restaurant_id = restaurant_key;
  ELSIF NEW.location_id IS NULL AND source_kind = 'item' THEN
    source_key := NULLIF(payload ->> 'item_id', '')::BIGINT;
    SELECT location_id INTO resolved FROM restaurant_inventory_items WHERE id = source_key AND restaurant_id = restaurant_key;
  ELSIF NEW.location_id IS NULL AND source_kind = 'device' THEN
    source_key := NULLIF(payload ->> 'device_id', '')::BIGINT;
    SELECT location_id INTO resolved FROM restaurant_app_devices WHERE id = source_key AND restaurant_id = restaurant_key;
  END IF;
  IF NEW.location_id IS NULL THEN NEW.location_id := resolved; END IF;
  IF NEW.location_id IS NULL THEN
    SELECT id INTO NEW.location_id
      FROM restaurant_locations
     WHERE restaurant_id = restaurant_key
     ORDER BY is_primary DESC, id ASC
     LIMIT 1;
  END IF;
  IF NEW.location_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM restaurant_locations
     WHERE restaurant_id = restaurant_key AND id = NEW.location_id
  ) THEN
    RAISE EXCEPTION 'operational record requires a store belonging to the restaurant';
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.restaurant_fill_operational_location() OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_gift_card_evidence_immutable(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.restaurant_gift_card_evidence_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN RAISE EXCEPTION 'Gift card ledger and reconciliation evidence are append-only'; END $$;


ALTER FUNCTION public.restaurant_gift_card_evidence_immutable() OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_gift_card_products_updated_at(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.restaurant_gift_card_products_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END $$;


ALTER FUNCTION public.restaurant_gift_card_products_updated_at() OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_gift_card_value_updated_at(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.restaurant_gift_card_value_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END $$;


ALTER FUNCTION public.restaurant_gift_card_value_updated_at() OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_audit_location(bigint, text, bigint); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.restaurant_inventory_audit_location(bigint, text, bigint) RETURNS bigint
    LANGUAGE sql STABLE
    AS $_$
  SELECT CASE $2
    WHEN 'item' THEN (SELECT location_id FROM restaurant_inventory_items WHERE restaurant_id=$1 AND id=$3)
    WHEN 'mapping' THEN (
      SELECT i.location_id FROM restaurant_inventory_item_mappings m
      JOIN restaurant_inventory_items i ON i.id=m.inventory_item_id AND i.restaurant_id=m.restaurant_id
      WHERE m.restaurant_id=$1 AND m.id=$3)
    WHEN 'transfer' THEN (SELECT location_id FROM restaurant_inventory_transfers WHERE restaurant_id=$1 AND id=$3)
    WHEN 'receipt' THEN (SELECT location_id FROM restaurant_inventory_receipts WHERE restaurant_id=$1 AND id=$3)
    WHEN 'purchase_request' THEN (SELECT location_id FROM restaurant_inventory_purchase_requests WHERE restaurant_id=$1 AND id=$3)
    WHEN 'supplier_issue' THEN (SELECT location_id FROM restaurant_inventory_supplier_issues WHERE restaurant_id=$1 AND id=$3)
    WHEN 'supplier_catalog' THEN (
      SELECT i.location_id FROM restaurant_inventory_supplier_catalog c
      JOIN restaurant_inventory_items i ON i.id=c.inventory_item_id AND i.restaurant_id=c.restaurant_id
      WHERE c.restaurant_id=$1 AND c.id=$3)
    ELSE NULL
  END;
$_$;


ALTER FUNCTION public.restaurant_inventory_audit_location(bigint, text, bigint) OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_operation_replays_append_only(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.restaurant_inventory_operation_replays_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  -- FK actions (restaurant cascade delete, actor SET NULL) run nested
  -- inside the parent delete; blocking them would make restaurants and
  -- users undeletable. Direct rewrites remain refused.
  IF pg_trigger_depth() > 1 THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  RAISE EXCEPTION 'restaurant_inventory_operation_replays is append-only';
END;
$$;


ALTER FUNCTION public.restaurant_inventory_operation_replays_append_only() OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_location_default_region(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.restaurant_location_default_region() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE region_key BIGINT;
BEGIN
  IF NEW.region_id IS NULL THEN
    region_key := restaurant_ensure_default_region(NEW.restaurant_id);
    NEW.region_id := region_key;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM restaurant_regions rr
     WHERE rr.restaurant_id = NEW.restaurant_id AND rr.id = NEW.region_id
  ) THEN
    RAISE EXCEPTION 'restaurant location region crosses a brand tenant';
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.restaurant_location_default_region() OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_location_require_launch(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.restaurant_location_require_launch() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.status = 'active' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'active') THEN
    IF TG_OP = 'INSERT' THEN
      NEW.status := 'paused';
      RETURN NEW;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM restaurant_location_readiness r WHERE r.location_id = NEW.id AND r.launched_at IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'location_launch_required' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.restaurant_location_require_launch() OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_loyalty_campaign_location_ids_guard(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.restaurant_loyalty_campaign_location_ids_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.location_ids IS NOT NULL THEN
    IF cardinality(NEW.location_ids) > 200 THEN
      RAISE EXCEPTION 'loyalty campaign targets at most 200 stores';
    END IF;
    IF EXISTS (
      SELECT 1 FROM unnest(NEW.location_ids) AS store_id
      WHERE store_id IS NULL OR store_id <= 0
    ) THEN
      RAISE EXCEPTION 'loyalty campaign store ids must be positive integers';
    END IF;
    IF EXISTS (
      SELECT 1 FROM unnest(NEW.location_ids) AS store_id
      WHERE NOT EXISTS (
        SELECT 1 FROM restaurant_locations rl
        WHERE rl.restaurant_id = NEW.restaurant_id AND rl.id = store_id
      )
    ) THEN
      RAISE EXCEPTION 'loyalty campaign targets a store outside this restaurant';
    END IF;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.restaurant_loyalty_campaign_location_ids_guard() OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_loyalty_campaign_updated_at(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.restaurant_loyalty_campaign_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END $$;


ALTER FUNCTION public.restaurant_loyalty_campaign_updated_at() OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_menu_item_change_log(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.restaurant_menu_item_change_log() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE actor UUID; src TEXT;
BEGIN
  BEGIN actor := NULLIF(current_setting('app.menu_actor', true), '')::uuid; EXCEPTION WHEN others THEN actor := NULL; END;
  src := COALESCE(NULLIF(current_setting('app.menu_source', true), ''), 'edit');
  IF NEW.name IS DISTINCT FROM OLD.name THEN INSERT INTO restaurant_menu_change_log(restaurant_id, menu_item_id, field, old_value, new_value, changed_by, source) VALUES (NEW.restaurant_id, NEW.id, 'name', OLD.name, NEW.name, actor, src); END IF;
  IF NEW.price_cents IS DISTINCT FROM OLD.price_cents THEN INSERT INTO restaurant_menu_change_log(restaurant_id, menu_item_id, field, old_value, new_value, changed_by, source) VALUES (NEW.restaurant_id, NEW.id, 'price_cents', OLD.price_cents::text, NEW.price_cents::text, actor, src); END IF;
  IF NEW.is_available IS DISTINCT FROM OLD.is_available THEN INSERT INTO restaurant_menu_change_log(restaurant_id, menu_item_id, field, old_value, new_value, changed_by, source) VALUES (NEW.restaurant_id, NEW.id, 'is_available', OLD.is_available::text, NEW.is_available::text, actor, src); END IF;
  IF NEW.publication_status IS DISTINCT FROM OLD.publication_status THEN INSERT INTO restaurant_menu_change_log(restaurant_id, menu_item_id, field, old_value, new_value, changed_by, source) VALUES (NEW.restaurant_id, NEW.id, 'publication_status', OLD.publication_status, NEW.publication_status, actor, src); END IF;
  IF NEW.description IS DISTINCT FROM OLD.description THEN INSERT INTO restaurant_menu_change_log(restaurant_id, menu_item_id, field, old_value, new_value, changed_by, source) VALUES (NEW.restaurant_id, NEW.id, 'description', LEFT(OLD.description, 500), LEFT(NEW.description, 500), actor, src); END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.restaurant_menu_item_change_log() OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_payroll_business_location(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.restaurant_payroll_business_location() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE location_business BIGINT; location_restaurant BIGINT; candidate BIGINT;
BEGIN
  IF NEW.location_id IS NULL AND TG_OP='INSERT' THEN
    SELECT MIN(l.id) INTO candidate FROM restaurant_locations l
      JOIN food_restaurants r ON r.id=l.restaurant_id
      WHERE r.business_id=NEW.business_id AND l.status <> 'archived'
      HAVING COUNT(*)=1;
    NEW.location_id := candidate;
  END IF;
  IF NEW.location_id IS NOT NULL THEN
    SELECT r.business_id, r.id INTO location_business, location_restaurant
      FROM restaurant_locations l JOIN food_restaurants r ON r.id=l.restaurant_id
      WHERE l.id=NEW.location_id;
    IF location_business IS DISTINCT FROM NEW.business_id THEN
      RAISE EXCEPTION 'Payroll store must belong to the business' USING ERRCODE='23514';
    END IF;
    IF TG_TABLE_NAME='business_staff_shifts' THEN
      IF NEW.restaurant_id IS NOT NULL AND NEW.restaurant_id <> location_restaurant THEN
        RAISE EXCEPTION 'Schedule store must belong to the restaurant' USING ERRCODE='23514';
      END IF;
      NEW.restaurant_id := location_restaurant;
    END IF;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.restaurant_payroll_business_location() OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_regions_updated_at(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.restaurant_regions_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.restaurant_regions_updated_at() OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_screen_change_trigger(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.restaurant_screen_change_trigger() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE row_data JSONB; rid BIGINT; lid BIGINT; oid BIGINT; eid TEXT;
BEGIN
 row_data := CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
 eid := row_data->>'id';
 IF TG_TABLE_NAME='food_restaurants' THEN
  rid := eid::bigint;
  IF TG_OP='UPDATE' THEN
   IF OLD.screens_v2_enabled AND NOT NEW.screens_v2_enabled THEN PERFORM restaurant_screen_record_change(rid,NULL,'screen_rollout_disabled',eid);RETURN NEW;END IF;
  END IF;
  IF TG_OP='UPDATE' AND (to_jsonb(NEW)-'updated_at')=(to_jsonb(OLD)-'updated_at') THEN RETURN NEW; END IF;
 ELSIF TG_TABLE_NAME='food_order_items' THEN
  SELECT restaurant_id,location_id INTO rid,lid FROM food_orders WHERE id=(row_data->>'order_id')::bigint;
 ELSIF TG_TABLE_NAME='food_order_item_modifiers' THEN
  SELECT o.restaurant_id,o.location_id INTO rid,lid FROM food_orders o JOIN food_order_items i ON i.order_id=o.id WHERE i.id=(row_data->>'order_item_id')::bigint;
 ELSIF TG_TABLE_NAME='food_modifiers' THEN
  SELECT restaurant_id INTO rid FROM food_modifier_groups WHERE id=(row_data->>'modifier_group_id')::bigint;
 ELSE
  rid := (row_data->>'restaurant_id')::bigint;
  lid := (row_data->>'location_id')::bigint;
 END IF;
 -- Heartbeat telemetry must not generate an endless feedback loop.
 IF TG_TABLE_NAME='restaurant_app_devices' AND TG_OP='UPDATE' THEN
  IF (NEW.config_version,NEW.status,NEW.location_id,NEW.mode) IS NOT DISTINCT FROM (OLD.config_version,OLD.status,OLD.location_id,OLD.mode) THEN RETURN NEW; END IF;
 END IF;
 IF TG_OP='UPDATE' AND TG_TABLE_NAME IN ('food_orders','restaurant_app_devices') THEN
  IF (to_jsonb(OLD)->>'location_id') IS DISTINCT FROM (row_data->>'location_id') THEN PERFORM restaurant_screen_record_change(rid,(to_jsonb(OLD)->>'location_id')::bigint,TG_TABLE_NAME,eid); END IF;
 END IF;
 PERFORM restaurant_screen_record_change(rid,lid,TG_TABLE_NAME,eid);
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $$;


ALTER FUNCTION public.restaurant_screen_change_trigger() OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_screen_record_change(bigint, bigint, text, text); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.restaurant_screen_record_change(rid bigint, lid bigint, change_kind text, eid text) RETURNS void
    LANGUAGE plpgsql
    AS $$
DECLARE rev BIGINT;
BEGIN
 IF rid IS NULL OR NOT EXISTS(SELECT 1 FROM food_restaurants WHERE id=rid AND (screens_v2_enabled OR change_kind='screen_rollout_disabled')) THEN RETURN; END IF;
 -- The row lock is retained until the underlying mutation commits. A higher
 -- cursor cannot become visible before a lower committed cursor.
 INSERT INTO restaurant_screen_streams(restaurant_id,revision) VALUES(rid,1)
 ON CONFLICT(restaurant_id) DO UPDATE SET revision=restaurant_screen_streams.revision+1,updated_at=NOW()
 RETURNING revision INTO rev;
 INSERT INTO restaurant_screen_events(restaurant_id,revision,location_id,kind,entity_id) VALUES(rid,rev,lid,change_kind,eid);
END $$;


ALTER FUNCTION public.restaurant_screen_record_change(rid bigint, lid bigint, change_kind text, eid text) OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_screen_revision_guard(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.restaurant_screen_revision_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 NEW.screen_revision := OLD.screen_revision + 1;
 RETURN NEW;
END $$;


ALTER FUNCTION public.restaurant_screen_revision_guard() OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_store_menu_changed(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.restaurant_store_menu_changed() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  PERFORM restaurant_screen_record_change(NEW.restaurant_id, NEW.location_id,
    'store_menu', NEW.menu_item_id::text);
  RETURN NEW;
END $$;


ALTER FUNCTION public.restaurant_store_menu_changed() OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_store_override_change_log(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.restaurant_store_override_change_log() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE actor UUID; src TEXT;
BEGIN
  BEGIN actor := NULLIF(current_setting('app.menu_actor', true), '')::uuid; EXCEPTION WHEN others THEN actor := NULL; END;
  src := COALESCE(NULLIF(current_setting('app.menu_source', true), ''), 'edit');
  IF TG_OP = 'INSERT' OR NEW.price_cents IS DISTINCT FROM OLD.price_cents THEN
    INSERT INTO restaurant_menu_change_log(restaurant_id, location_id, menu_item_id, field, old_value, new_value, changed_by, source)
    VALUES (NEW.restaurant_id, NEW.location_id, NEW.menu_item_id, 'store_price_cents', CASE WHEN TG_OP='UPDATE' THEN OLD.price_cents::text END, NEW.price_cents::text, COALESCE(actor, NEW.updated_by), src);
  END IF;
  IF TG_OP = 'INSERT' OR NEW.is_available IS DISTINCT FROM OLD.is_available THEN
    INSERT INTO restaurant_menu_change_log(restaurant_id, location_id, menu_item_id, field, old_value, new_value, changed_by, source)
    VALUES (NEW.restaurant_id, NEW.location_id, NEW.menu_item_id, 'store_is_available', CASE WHEN TG_OP='UPDATE' THEN OLD.is_available::text END, NEW.is_available::text, COALESCE(actor, NEW.updated_by), src);
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.restaurant_store_override_change_log() OWNER TO baseline_fixture_owner;

--
-- Name: revoke_disabled_admin_delegations(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.revoke_disabled_admin_delegations() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF OLD.is_active AND NOT NEW.is_active THEN
   UPDATE delegation_grants SET status='revoked',revoked_at=NOW(),revoke_reason='Grantor account disabled'
     WHERE grantor_admin_id=NEW.id AND status='active';
 END IF;
 RETURN NEW;
END $$;


ALTER FUNCTION public.revoke_disabled_admin_delegations() OWNER TO baseline_fixture_owner;

--
-- Name: revoke_grants_for_deleted_region(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.revoke_grants_for_deleted_region() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  UPDATE admin_permission_grants
     SET revoked_at = COALESCE(revoked_at, NOW()),
         notes = CONCAT_WS(E'\n', NULLIF(notes, ''), 'Revoked automatically: region ' || OLD.id || ' was deleted.')
   WHERE region_id = OLD.id AND revoked_at IS NULL;
  RETURN OLD;
END;
$$;


ALTER FUNCTION public.revoke_grants_for_deleted_region() OWNER TO baseline_fixture_owner;

--
-- Name: sanitize_review_response(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.sanitize_review_response() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.seller_response IS NOT NULL THEN
    -- Strip all HTML tags and dangerous content
    NEW.seller_response_sanitized := REGEXP_REPLACE(
      NEW.seller_response,
      '<[^>]*>|javascript:|on[a-z]+\s*=',
      '',
      'gi'
    );
    -- Limit to 1000 characters
    NEW.seller_response_sanitized := SUBSTRING(NEW.seller_response_sanitized, 1, 1000);
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.sanitize_review_response() OWNER TO baseline_fixture_owner;

--
-- Name: sanitize_skill_input(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.sanitize_skill_input() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  -- Remove HTML/JS from skill names
  NEW.sanitized_name := REGEXP_REPLACE(NEW.name, '<[^>]*>', '', 'g');
  NEW.sanitized_name := REGEXP_REPLACE(NEW.sanitized_name, 'javascript:', '', 'gi');
  NEW.sanitized_name := REGEXP_REPLACE(NEW.sanitized_name, 'on[a-z]+\s*=', '', 'gi');
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.sanitize_skill_input() OWNER TO baseline_fixture_owner;

--
-- Name: set_admin_audit_hash_chain(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.set_admin_audit_hash_chain() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  prior_hash VARCHAR(64);
BEGIN
  -- Prevent concurrent inserts from creating two rows with the same predecessor.
  PERFORM pg_advisory_xact_lock(406, 1);

  SELECT entry_hash
  INTO prior_hash
  FROM admin_audit_log
  WHERE entry_hash IS NOT NULL
  ORDER BY created_at DESC, id DESC
  LIMIT 1;

  NEW.previous_hash := prior_hash;
  NEW.entry_hash := encode(
    digest(
      COALESCE(prior_hash, '') || ':' || NEW.id::text || ':' ||
      COALESCE(NEW.created_at, CURRENT_TIMESTAMP)::text || ':' ||
      -- P3-11-F03 regression (migration 854): admin_id is excluded so the
      -- scheduled-deletion sentinel reassignment does not break the chain.
      (to_jsonb(NEW) - 'previous_hash' - 'entry_hash' - 'admin_id')::text,
      'sha256'
    ),
    'hex'
  );
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.set_admin_audit_hash_chain() OWNER TO baseline_fixture_owner;

--
-- Name: set_business_clients_updated_at(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.set_business_clients_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.address_line_encrypted IS DISTINCT FROM OLD.address_line_encrypted
     AND (to_jsonb(NEW) - 'address_line_encrypted' - 'updated_at')
         IS NOT DISTINCT FROM (to_jsonb(OLD) - 'address_line_encrypted' - 'updated_at') THEN
    NEW.updated_at := OLD.updated_at;
  ELSE
    NEW.updated_at := NOW();
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.set_business_clients_updated_at() OWNER TO baseline_fixture_owner;

--
-- Name: set_business_events_updated_at(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.set_business_events_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
    BEGIN
      NEW.updated_at = NOW();
      RETURN NEW;
    END;
    $$;


ALTER FUNCTION public.set_business_events_updated_at() OWNER TO baseline_fixture_owner;

--
-- Name: set_credit_dispute_clocks(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.set_credit_dispute_clocks() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.notified_at := COALESCE(NEW.notified_at, NEW.opened_at, NOW());
  NEW.business_calendar := COALESCE(NEW.business_calendar, credit_dispute_calendar(NEW.customer_id));
  NEW.extended_window := credit_dispute_window(NEW.customer_id, NEW.notified_at);
  NEW.provisional_due_at := COALESCE(NEW.provisional_due_at,
    credit_add_business_days(NEW.notified_at, CASE WHEN NEW.extended_window THEN 20 ELSE 10 END, NEW.business_calendar));
  NEW.resolution_due_at := COALESCE(NEW.resolution_due_at,
    NEW.notified_at + CASE WHEN NEW.extended_window THEN INTERVAL '90 days' ELSE INTERVAL '45 days' END);
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.set_credit_dispute_clocks() OWNER TO baseline_fixture_owner;

--
-- Name: set_lead_number(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.set_lead_number() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.lead_number IS NULL THEN
    NEW.lead_number := 'LN-' || LPAD(nextval('business_lead_number_seq')::TEXT, 6, '0');
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.set_lead_number() OWNER TO baseline_fixture_owner;

--
-- Name: set_lpl_updated_at(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.set_lpl_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.set_lpl_updated_at() OWNER TO baseline_fixture_owner;

--
-- Name: set_oxsteed_credit_audit_event_hash(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.set_oxsteed_credit_audit_event_hash() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  prior_hash VARCHAR(64);
  prior_created_at TIMESTAMPTZ;
BEGIN
  -- Serialize the chain head lookup across app instances and workers.
  PERFORM pg_advisory_xact_lock(467, 1);

  SELECT event_hash, created_at
    INTO prior_hash, prior_created_at
    FROM oxsteed_credit_audit_events
   ORDER BY created_at DESC, id DESC
   LIMIT 1;

  -- Do not allow a caller to insert a backdated event that reorders the chain.
  NEW.created_at := GREATEST(CURRENT_TIMESTAMP, COALESCE(prior_created_at, CURRENT_TIMESTAMP));
  NEW.previous_event_hash := prior_hash;
  NEW.event_hash := compute_oxsteed_credit_audit_event_hash(prior_hash, NEW);
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.set_oxsteed_credit_audit_event_hash() OWNER TO baseline_fixture_owner;

--
-- Name: set_oxsteed_credit_cards_updated_at(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.set_oxsteed_credit_cards_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.set_oxsteed_credit_cards_updated_at() OWNER TO baseline_fixture_owner;

--
-- Name: set_quote_number(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.set_quote_number() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.quote_number IS NULL THEN
    NEW.quote_number := 'QT-' || LPAD(nextval('lead_quote_number_seq')::TEXT, 6, '0');
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.set_quote_number() OWNER TO baseline_fixture_owner;

--
-- Name: set_updated_at(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.set_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.set_updated_at() OWNER TO baseline_fixture_owner;

--
-- Name: settlement_source_projection(text, jsonb); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.settlement_source_projection(kind text, row_data jsonb) RETURNS jsonb
    LANGUAGE sql IMMUTABLE
    AS $$
  SELECT jsonb_object_agg(key, value) FROM jsonb_each(row_data)
  WHERE key = ANY(CASE kind
    WHEN 'business_invoice' THEN ARRAY['id','business_id','user_id','invoice_number','client_name',
      'status','issue_date','due_date','total','amount_paid','paid_at','currency_code']
    WHEN 'helper_job' THEN ARRAY['id','assigned_helper_id','title','status','payout_status',
      'completed_at','paid_at','helper_payout_cents','platform_fee_cents','customer_total_cents','currency_code']
    WHEN 'helper_payment' THEN ARRAY['id','job_id','payee_id','amount','helper_payout','currency',
      'status','escrow_status','refund_amount','refunded_at','captured_at','released_at']
  END)
$$;


ALTER FUNCTION public.settlement_source_projection(kind text, row_data jsonb) OWNER TO baseline_fixture_owner;

--
-- Name: signup_provisioning_decisions_immutable(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.signup_provisioning_decisions_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'signup_provisioning_decisions is append-only';
END;
$$;


ALTER FUNCTION public.signup_provisioning_decisions_immutable() OWNER TO baseline_fixture_owner;

--
-- Name: snapshot_business_quote_terms(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.snapshot_business_quote_terms() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE scope_id INTEGER;
BEGIN
 IF TG_OP='UPDATE' THEN
   IF NEW.standard_terms IS DISTINCT FROM OLD.standard_terms AND OLD.status <> 'draft' THEN
     RAISE EXCEPTION 'Sent quote terms are immutable' USING ERRCODE='23514',CONSTRAINT='business_quote_terms_locked';
   END IF;
 ELSE
   IF TG_TABLE_NAME='lead_quotes' THEN
     SELECT business_id INTO scope_id FROM business_leads WHERE id=NEW.lead_id;
   ELSE scope_id:=NEW.business_id;
   END IF;
   IF NEW.standard_terms IS NULL THEN
     SELECT terms INTO NEW.standard_terms FROM business_quote_standards WHERE business_id=scope_id;
     NEW.standard_terms:=COALESCE(NEW.standard_terms,'');
   END IF;
 END IF;
 IF NEW.standard_terms IS NOT NULL AND length(NEW.standard_terms)>4000 THEN
   RAISE EXCEPTION 'Quote terms too long' USING ERRCODE='23514',CONSTRAINT='business_quote_terms_length';
 END IF;
 RETURN NEW;
END $$;


ALTER FUNCTION public.snapshot_business_quote_terms() OWNER TO baseline_fixture_owner;

--
-- Name: statement_export_evidence_immutable(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.statement_export_evidence_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'Frozen statement export evidence is immutable';
END $$;


ALTER FUNCTION public.statement_export_evidence_immutable() OWNER TO baseline_fixture_owner;

--
-- Name: statement_export_job_evidence_guard(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.statement_export_job_evidence_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Statement export evidence cannot be deleted'; END IF;
  IF ROW(NEW.id,NEW.requested_by,NEW.product,NEW.account_id,NEW.scope_id,NEW.currency_code,
      NEW.period_from,NEW.period_to,NEW.format,NEW.language,NEW.idempotency_key,NEW.request_hash)
    IS DISTINCT FROM ROW(OLD.id,OLD.requested_by,OLD.product,OLD.account_id,OLD.scope_id,OLD.currency_code,
      OLD.period_from,OLD.period_to,OLD.format,OLD.language,OLD.idempotency_key,OLD.request_hash)
    OR (OLD.frozen_header IS NOT NULL AND ROW(NEW.frozen_header,NEW.frozen_at,NEW.row_count)
      IS DISTINCT FROM ROW(OLD.frozen_header,OLD.frozen_at,OLD.row_count))
    OR (OLD.source_hash IS NOT NULL AND NEW.source_hash IS DISTINCT FROM OLD.source_hash)
    OR (OLD.manifest IS NOT NULL AND NEW.manifest IS DISTINCT FROM OLD.manifest)
    OR (OLD.state='complete' AND NEW.state<>'complete') THEN
    RAISE EXCEPTION 'Statement export identity and completed evidence are immutable';
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.statement_export_job_evidence_guard() OWNER TO baseline_fixture_owner;

--
-- Name: statement_snapshot_document_immutable(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.statement_snapshot_document_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD.frozen_document IS NOT NULL THEN
    RAISE EXCEPTION 'Frozen statement source and manifest are immutable';
  END IF;
  RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $$;


ALTER FUNCTION public.statement_snapshot_document_immutable() OWNER TO baseline_fixture_owner;

--
-- Name: store_hub_device_guard(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.store_hub_device_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE dev RECORD;
BEGIN
  IF NEW.device_id IS NULL THEN RETURN NEW; END IF;
  SELECT id, restaurant_id, location_id, device_role, status INTO dev
    FROM restaurant_devices WHERE id = NEW.device_id;
  IF dev.id IS NULL THEN
    RAISE EXCEPTION 'Hub device % does not exist', NEW.device_id USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF dev.restaurant_id <> NEW.restaurant_id THEN
    RAISE EXCEPTION 'Hub device belongs to a different restaurant' USING ERRCODE = 'check_violation';
  END IF;
  IF dev.location_id IS NOT NULL AND dev.location_id <> NEW.location_id THEN
    RAISE EXCEPTION 'Hub device is assigned to a different store' USING ERRCODE = 'check_violation';
  END IF;
  IF dev.device_role <> 'hub' THEN
    RAISE EXCEPTION 'Designated hub device must have role hub' USING ERRCODE = 'check_violation';
  END IF;
  IF dev.status = 'disabled' THEN
    RAISE EXCEPTION 'Designated hub device is disabled' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.store_hub_device_guard() OWNER TO baseline_fixture_owner;

--
-- Name: suspend_oxsteed_credit_customer_access_on_deactivation(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.suspend_oxsteed_credit_customer_access_on_deactivation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD.role IN ('customer','helper','helper_pro','broker') AND OLD.is_active IS TRUE AND NEW.is_active IS DISTINCT FROM TRUE THEN
    UPDATE oxsteed_credit_customer_entitlements
       SET status = 'suspended',
           reason = LEFT(CONCAT_WS(' | ', NULLIF(BTRIM(reason), ''), 'customer_inactive'), 500),
           updated_at = NOW()
     WHERE customer_id = NEW.id
       AND status = 'active';

    UPDATE oxsteed_credit_holds
       SET status = 'released',
           released_at = NOW(),
           release_actor_type = 'system',
           release_reason = 'Credit access suspended because customer was deactivated',
           updated_at = NOW()
     WHERE customer_id = NEW.id
       AND status = 'active';

    UPDATE oxsteed_credit_accounts a
       SET reserved_cents = (
         SELECT COALESCE(SUM(h.amount_cents), 0)::BIGINT
           FROM oxsteed_credit_holds h
          WHERE h.account_id = a.id
            AND h.status = 'active'
       ),
           updated_at = NOW()
     WHERE a.account_type = 'customer_wallet'
       AND a.customer_id = NEW.id;

    INSERT INTO oxsteed_credit_audit_events
      (action_type, customer_id, resource_type, resource_id, reason,
       before_state, after_state, metadata)
    VALUES (
      'credit.customer.deactivated',
      NEW.id,
      'credit_customer',
      NEW.id::TEXT,
      'Credit access suspended because the customer was deactivated',
      '{"active": true}'::JSONB,
      '{"active": false, "creditAccess": "suspended"}'::JSONB,
      '{"source": "database_deactivation_guard"}'::JSONB
    );
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.suspend_oxsteed_credit_customer_access_on_deactivation() OWNER TO baseline_fixture_owner;

--
-- Name: sync_marketplace_suborders_status(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.sync_marketplace_suborders_status() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD.status IS DISTINCT FROM NEW.status THEN
    UPDATE marketplace_suborders
       SET status = NEW.status, updated_at = NOW()
     WHERE order_id = NEW.id AND status IS DISTINCT FROM NEW.status;
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.sync_marketplace_suborders_status() OWNER TO baseline_fixture_owner;

--
-- Name: touch_business_member_permission_version(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.touch_business_member_permission_version() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
 IF TG_OP='DELETE' THEN UPDATE business_members SET permission_version=permission_version WHERE id=OLD.membership_id; RETURN OLD;
 ELSE UPDATE business_members SET permission_version=permission_version WHERE id=NEW.membership_id; RETURN NEW;
 END IF;
END $$;


ALTER FUNCTION public.touch_business_member_permission_version() OWNER TO baseline_fixture_owner;

--
-- Name: touch_mode_policies_updated_at(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.touch_mode_policies_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.touch_mode_policies_updated_at() OWNER TO baseline_fixture_owner;

--
-- Name: transition_job_state(uuid, character varying, character varying, uuid); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.transition_job_state(p_job_id uuid, p_from_status character varying, p_to_status character varying, p_by_user_id uuid) RETURNS boolean
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_job RECORD;
BEGIN
  SELECT * INTO v_job FROM jobs WHERE id = p_job_id FOR UPDATE;
  IF v_job IS NULL THEN
    RETURN FALSE;
  END IF;
  IF v_job.status != p_from_status THEN
    RETURN FALSE;
  END IF;
  CASE
    WHEN p_from_status = 'draft' AND p_to_status = 'published' THEN NULL;
    WHEN p_from_status IN ('published', 'matched', 'negotiating') AND p_to_status = 'accepted' THEN NULL;
    WHEN p_from_status IN ('matched', 'negotiating') AND p_to_status = 'published' THEN NULL;
    WHEN p_from_status = 'accepted' AND p_to_status = 'in_progress' THEN NULL;
    WHEN p_from_status = 'in_progress' AND p_to_status = 'completed' THEN NULL;
    WHEN p_to_status = 'cancelled' AND p_from_status NOT IN ('completed', 'closed') THEN NULL;
    WHEN p_from_status = 'completed' AND p_to_status = 'closed' THEN NULL;
    ELSE
      RAISE EXCEPTION 'Invalid job state transition: % -> %', p_from_status, p_to_status;
  END CASE;
  UPDATE jobs SET status = p_to_status, updated_at = NOW() WHERE id = p_job_id;
  RETURN TRUE;
END;
$$;


ALTER FUNCTION public.transition_job_state(p_job_id uuid, p_from_status character varying, p_to_status character varying, p_by_user_id uuid) OWNER TO baseline_fixture_owner;

--
-- Name: FUNCTION transition_job_state(p_job_id uuid, p_from_status character varying, p_to_status character varying, p_by_user_id uuid); Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON FUNCTION public.transition_job_state(p_job_id uuid, p_from_status character varying, p_to_status character varying, p_by_user_id uuid) IS 'Atomically transitions job state with full locking and validation to prevent race conditions';


--
-- Name: trg_business_reviews_sync_aggregates(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.trg_business_reviews_sync_aggregates() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF (TG_OP = 'DELETE') THEN
    PERFORM refresh_business_review_aggregates(OLD.business_id);
    RETURN OLD;
  END IF;
  PERFORM refresh_business_review_aggregates(NEW.business_id);
  IF (TG_OP = 'UPDATE' AND OLD.business_id <> NEW.business_id) THEN
    PERFORM refresh_business_review_aggregates(OLD.business_id);
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.trg_business_reviews_sync_aggregates() OWNER TO baseline_fixture_owner;

--
-- Name: trg_maintain_restaurant_credit_exposure(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.trg_maintain_restaurant_credit_exposure() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  delta_cents BIGINT;
  target_restaurant_id BIGINT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    delta_cents := COALESCE(NEW.balance_cents, 0);
    target_restaurant_id := NEW.restaurant_id;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.restaurant_id IS DISTINCT FROM OLD.restaurant_id THEN
      -- A restaurant_id change is not expected (UNIQUE covers it), but
      -- handle it exactly rather than misattributing the delta.
      INSERT INTO restaurant_credit_exposure (restaurant_id, outstanding_cents, cap_cents)
      VALUES (OLD.restaurant_id, 0, 10000)
      ON CONFLICT (restaurant_id) DO UPDATE
        SET outstanding_cents = GREATEST(restaurant_credit_exposure.outstanding_cents - OLD.balance_cents, 0),
            updated_at = NOW();
      delta_cents := COALESCE(NEW.balance_cents, 0);
      target_restaurant_id := NEW.restaurant_id;
    ELSIF NEW.balance_cents IS DISTINCT FROM OLD.balance_cents THEN
      delta_cents := COALESCE(NEW.balance_cents, 0) - COALESCE(OLD.balance_cents, 0);
      target_restaurant_id := NEW.restaurant_id;
    ELSE
      RETURN NEW;
    END IF;
  ELSIF TG_OP = 'DELETE' THEN
    delta_cents := -COALESCE(OLD.balance_cents, 0);
    target_restaurant_id := OLD.restaurant_id;
  ELSE
    RETURN NULL;
  END IF;

  IF delta_cents <> 0 THEN
    INSERT INTO restaurant_credit_exposure (restaurant_id, outstanding_cents, cap_cents)
    VALUES (target_restaurant_id, GREATEST(delta_cents, 0), 10000)
    ON CONFLICT (restaurant_id) DO UPDATE
      SET outstanding_cents = restaurant_credit_exposure.outstanding_cents + EXCLUDED.outstanding_cents,
          updated_at = NOW();
    -- A negative delta on an existing row: apply it, floored at zero so a
    -- transient inconsistency can never wedge wallet writes with a CHECK
    -- violation. (Exact arithmetic keeps this path unreachable in practice.)
    IF delta_cents < 0 THEN
      UPDATE restaurant_credit_exposure
         SET outstanding_cents = GREATEST(outstanding_cents + delta_cents, 0),
             updated_at = NOW()
       WHERE restaurant_id = target_restaurant_id;
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.trg_maintain_restaurant_credit_exposure() OWNER TO baseline_fixture_owner;

--
-- Name: trg_refresh_food_restaurant_order_stats(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.trg_refresh_food_restaurant_order_stats() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    PERFORM refresh_food_restaurant_order_stats(OLD.restaurant_id);
  END IF;

  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    PERFORM refresh_food_restaurant_order_stats(NEW.restaurant_id);
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;


ALTER FUNCTION public.trg_refresh_food_restaurant_order_stats() OWNER TO baseline_fixture_owner;

--
-- Name: trg_refresh_food_restaurant_rating(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.trg_refresh_food_restaurant_rating() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    PERFORM refresh_food_restaurant_rating(OLD.restaurant_id);
  END IF;

  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    PERFORM refresh_food_restaurant_rating(NEW.restaurant_id);
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;


ALTER FUNCTION public.trg_refresh_food_restaurant_rating() OWNER TO baseline_fixture_owner;

--
-- Name: trg_touch_food_credit_disputes(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.trg_touch_food_credit_disputes() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.trg_touch_food_credit_disputes() OWNER TO baseline_fixture_owner;

--
-- Name: trg_touch_food_customer_wallet_accounts(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.trg_touch_food_customer_wallet_accounts() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.trg_touch_food_customer_wallet_accounts() OWNER TO baseline_fixture_owner;

--
-- Name: trg_touch_food_customer_wallet_load_requests(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.trg_touch_food_customer_wallet_load_requests() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.trg_touch_food_customer_wallet_load_requests() OWNER TO baseline_fixture_owner;

--
-- Name: trg_touch_main_app_money_surfaces(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.trg_touch_main_app_money_surfaces() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.trg_touch_main_app_money_surfaces() OWNER TO baseline_fixture_owner;

--
-- Name: trg_touch_main_app_payment_requests(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.trg_touch_main_app_payment_requests() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.trg_touch_main_app_payment_requests() OWNER TO baseline_fixture_owner;

--
-- Name: update_bid_count(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.update_bid_count() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE jobs SET bid_count = bid_count + 1 WHERE id = NEW.job_id;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE jobs SET bid_count = GREATEST(bid_count - 1, 0) WHERE id = OLD.job_id;
  END IF;
  RETURN NULL;
END;
$$;


ALTER FUNCTION public.update_bid_count() OWNER TO baseline_fixture_owner;

--
-- Name: update_business_review_timestamp(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.update_business_review_timestamp() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.update_business_review_timestamp() OWNER TO baseline_fixture_owner;

--
-- Name: update_business_skills_timestamp(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.update_business_skills_timestamp() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.update_business_skills_timestamp() OWNER TO baseline_fixture_owner;

--
-- Name: update_guest_chat_activity(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.update_guest_chat_activity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.last_activity_at = CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.update_guest_chat_activity() OWNER TO baseline_fixture_owner;

--
-- Name: update_updated_at(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.update_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.update_updated_at() OWNER TO baseline_fixture_owner;

--
-- Name: update_user_reputation_scores(uuid); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.update_user_reputation_scores(p_user_id uuid) RETURNS void
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_total_jobs INTEGER;
  v_completed_jobs INTEGER;
  v_cancelled_jobs INTEGER;
  v_cancelled_24h INTEGER;
  v_cancelled_24h_3d INTEGER;
  v_cancelled_3d_plus INTEGER;
  v_reliability_score INTEGER;
  v_caution_level VARCHAR(20);
BEGIN
  SELECT COUNT(*)
  INTO v_total_jobs
  FROM jobs
  WHERE client_id = p_user_id AND status != 'draft';

  SELECT COUNT(*)
  INTO v_completed_jobs
  FROM jobs
  WHERE client_id = p_user_id AND status = 'completed';

  SELECT COUNT(*)
  INTO v_cancelled_jobs
  FROM jobs
  WHERE client_id = p_user_id AND status = 'cancelled';

  SELECT
    COUNT(CASE WHEN EXTRACT(EPOCH FROM (j.scheduled_start_at - j.updated_at)) / 3600 < 24 THEN 1 END),
    COUNT(CASE WHEN EXTRACT(EPOCH FROM (j.scheduled_start_at - j.updated_at)) / 3600 >= 24 AND EXTRACT(EPOCH FROM (j.scheduled_start_at - j.updated_at)) / 3600 < 72 THEN 1 END),
    COUNT(CASE WHEN EXTRACT(EPOCH FROM (j.scheduled_start_at - j.updated_at)) / 3600 >= 72 THEN 1 END)
  INTO v_cancelled_24h, v_cancelled_24h_3d, v_cancelled_3d_plus
  FROM jobs j
  WHERE j.client_id = p_user_id AND j.status = 'cancelled'
    AND j.scheduled_start_at IS NOT NULL;

  v_reliability_score := 100;
  IF v_total_jobs > 0 THEN
    v_reliability_score := GREATEST(0, 100 - (v_cancelled_jobs * 15));
  END IF;

  IF v_total_jobs >= 5 AND (v_cancelled_jobs::DECIMAL / v_total_jobs) >= 0.3 THEN
    v_caution_level := 'caution';
  ELSIF v_total_jobs >= 10 AND (v_cancelled_jobs::DECIMAL / v_total_jobs) >= 0.4 THEN
    v_caution_level := 'restricted';
  ELSE
    v_caution_level := 'none';
  END IF;

  INSERT INTO user_reputation_scores (
    user_id, total_jobs, completed_jobs, cancelled_jobs,
    cancellation_rate, cancelled_24h_or_less, cancelled_24h_to_3d, cancelled_3d_plus,
    reliability_score, caution_level, last_calculated_at
  ) VALUES (
    p_user_id, v_total_jobs, v_completed_jobs, v_cancelled_jobs,
    CASE WHEN v_total_jobs > 0 THEN (v_cancelled_jobs::DECIMAL / v_total_jobs * 100) ELSE 0 END,
    COALESCE(v_cancelled_24h, 0), COALESCE(v_cancelled_24h_3d, 0), COALESCE(v_cancelled_3d_plus, 0),
    v_reliability_score, v_caution_level, CURRENT_TIMESTAMP
  )
  ON CONFLICT (user_id) DO UPDATE SET
    total_jobs = v_total_jobs,
    completed_jobs = v_completed_jobs,
    cancelled_jobs = v_cancelled_jobs,
    cancellation_rate = CASE WHEN v_total_jobs > 0 THEN (v_cancelled_jobs::DECIMAL / v_total_jobs * 100) ELSE 0 END,
    cancelled_24h_or_less = COALESCE(v_cancelled_24h, 0),
    cancelled_24h_to_3d = COALESCE(v_cancelled_24h_3d, 0),
    cancelled_3d_plus = COALESCE(v_cancelled_3d_plus, 0),
    reliability_score = v_reliability_score,
    caution_level = v_caution_level,
    last_calculated_at = CURRENT_TIMESTAMP,
    updated_at = CURRENT_TIMESTAMP;
END;
$$;


ALTER FUNCTION public.update_user_reputation_scores(p_user_id uuid) OWNER TO baseline_fixture_owner;

--
-- Name: user_legacy_background_archive_eligible(timestamp with time zone, text, timestamp with time zone, timestamp with time zone, text, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.user_legacy_background_archive_eligible(p_deleted_at timestamp with time zone, p_deletion_type text, p_deletion_scheduled_at timestamp with time zone, p_deletion_finalized_at timestamp with time zone, p_original_email_hash text, p_as_of timestamp with time zone) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    AS $_$
  SELECT COALESCE(
    p_deletion_finalized_at IS NULL AND (
      (p_deleted_at IS NULL AND p_deletion_scheduled_at IS NULL AND p_deletion_type IS DISTINCT FROM 'self')
      OR (p_deleted_at IS NOT NULL AND p_deletion_type='admin'
          AND p_deletion_scheduled_at>p_as_of AND p_original_email_hash ~* '^[0-9a-f]{64}$')
    ),FALSE)
$_$;


ALTER FUNCTION public.user_legacy_background_archive_eligible(p_deleted_at timestamp with time zone, p_deletion_type text, p_deletion_scheduled_at timestamp with time zone, p_deletion_finalized_at timestamp with time zone, p_original_email_hash text, p_as_of timestamp with time zone) OWNER TO baseline_fixture_owner;

--
-- Name: users_country_confirmation(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.users_country_confirmation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.country IS DISTINCT FROM OLD.country THEN
    NEW.country_confirmed := TRUE;
    NEW.country_confirmed_at := NOW();
    NEW.country_confirmation_source := 'changed';
  ELSIF NOT COALESCE(NEW.country_confirmed, FALSE) THEN
    IF upper(btrim(COALESCE(NEW.country, ''))) NOT IN ('', 'US') THEN
      NEW.country_confirmed := TRUE;
      NEW.country_confirmed_at := NOW();
      NEW.country_confirmation_source := 'non_default';
    ELSIF users_us_address_evidence(NEW.country, NEW.phone, NEW.zip_code, NEW.state) THEN
      NEW.country_confirmed := TRUE;
      NEW.country_confirmed_at := NOW();
      NEW.country_confirmation_source := 'us_address_evidence';
    END IF;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.users_country_confirmation() OWNER TO baseline_fixture_owner;

--
-- Name: users_internal_system_classification(text); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.users_internal_system_classification(contact_email text) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    AS $$
  SELECT CASE
    WHEN contact_email IS NULL THEN NULL
    ELSE LOWER(contact_email) LIKE '%@oxsteed.internal'
  END
$$;


ALTER FUNCTION public.users_internal_system_classification(contact_email text) OWNER TO baseline_fixture_owner;

--
-- Name: users_us_address_evidence(text, text, text, text); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.users_us_address_evidence(p_country text, p_phone text, p_zip text, p_state text) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    AS $_$
  SELECT upper(btrim(COALESCE(p_country, ''))) = 'US'
     AND regexp_replace(COALESCE(p_phone, ''), '[^0-9+]', '', 'g') ~ '^\+1[0-9]{10}$'
     AND btrim(COALESCE(p_zip, '')) ~ '^[0-9]{5}(-[0-9]{4})?$'
     AND upper(btrim(COALESCE(p_state, ''))) = ANY (ARRAY[
       'AL','AK','AZ','AR','CA','CO','CT','DE','DC','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD',
       'MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD',
       'TN','TX','UT','VT','VA','WA','WV','WI','WY','PR','GU','VI','AS','MP'])
$_$;


ALTER FUNCTION public.users_us_address_evidence(p_country text, p_phone text, p_zip text, p_state text) OWNER TO baseline_fixture_owner;

--
-- Name: validate_invite_token_usage(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_invite_token_usage() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.is_used = TRUE AND OLD.is_used = FALSE THEN
    -- First time marking as used - allowed
    RETURN NEW;
  ELSIF NEW.is_used = TRUE AND OLD.is_used = TRUE THEN
    -- Already used - prevent reuse
    RAISE EXCEPTION 'Invite token already used';
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_invite_token_usage() OWNER TO baseline_fixture_owner;

--
-- Name: validate_member_role_update(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_member_role_update() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  owner_uid UUID;
BEGIN
  IF OLD.role IS DISTINCT FROM NEW.role THEN
    -- Look up the actual business owner from the businesses table
    SELECT user_id INTO owner_uid
      FROM businesses
     WHERE id = NEW.business_id;

    IF owner_uid IS NULL THEN
      RAISE EXCEPTION 'Business % not found while validating role change', NEW.business_id;
    END IF;

    IF NEW.role_updated_by IS DISTINCT FROM owner_uid THEN
      RAISE EXCEPTION 'Only the business owner can modify member roles';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_member_role_update() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_account_identity_stability(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_account_identity_stability() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  has_history BOOLEAN;
BEGIN
  IF NEW.account_type IS DISTINCT FROM OLD.account_type
     OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
     OR NEW.partner_id IS DISTINCT FROM OLD.partner_id
     OR NEW.currency_code IS DISTINCT FROM OLD.currency_code THEN
    SELECT EXISTS (
      SELECT 1 FROM oxsteed_credit_transaction_entries e
       WHERE e.account_id = OLD.id
    ) OR EXISTS (
      SELECT 1 FROM oxsteed_credit_transactions t
       WHERE t.debit_account_id = OLD.id OR t.credit_account_id = OLD.id
    ) OR EXISTS (
      SELECT 1 FROM oxsteed_credit_holds h
       WHERE h.account_id = OLD.id
    )
    INTO has_history;

    IF has_history THEN
      RAISE EXCEPTION 'OxSteed Credit account identity cannot change after financial activity'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_account_identity_stability() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_account_integrity(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_account_integrity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.account_type = 'customer_wallet'
     AND NEW.reserved_cents > NEW.balance_cents THEN
    RAISE EXCEPTION 'OxSteed Credit reservations cannot exceed a customer wallet balance'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.account_type = 'customer_wallet'
     AND NEW.status = 'closed'
     AND (NEW.balance_cents <> 0 OR NEW.reserved_cents <> 0) THEN
    RAISE EXCEPTION 'A non-zero OxSteed Credit wallet cannot be closed'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_account_integrity() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_account_ledger_write(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_account_ledger_write() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  ledger_transaction_id TEXT;
  ledger_transaction RECORD;
  expected_balance BIGINT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.balance_cents <> 0
       OR NEW.ledger_version <> 0
       OR NEW.last_entry_hash IS NOT NULL
       OR NEW.last_posted_at IS NOT NULL THEN
      RAISE EXCEPTION 'New OxSteed Credit accounts must start with an empty ledger'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.balance_cents IS NOT DISTINCT FROM OLD.balance_cents
     AND NEW.ledger_version IS NOT DISTINCT FROM OLD.ledger_version
     AND NEW.last_entry_hash IS NOT DISTINCT FROM OLD.last_entry_hash
     AND NEW.last_posted_at IS NOT DISTINCT FROM OLD.last_posted_at THEN
    RETURN NEW;
  END IF;

  ledger_transaction_id := NULLIF(BTRIM(current_setting('oxsteed.credit_ledger_transaction_id', TRUE)), '');
  IF ledger_transaction_id IS NULL THEN
    RAISE EXCEPTION 'OxSteed Credit account ledger state may only change through journal posting'
      USING ERRCODE = '23514';
  END IF;

  SELECT t.amount_cents, t.debit_account_id, t.credit_account_id,
         t.status, t.posted_at
    INTO ledger_transaction
    FROM oxsteed_credit_transactions t
   WHERE t.id::TEXT = ledger_transaction_id
   LIMIT 1;

  IF NOT FOUND
     OR ledger_transaction.status <> 'posted'
     OR ledger_transaction.posted_at IS NULL
     OR (ledger_transaction.debit_account_id <> NEW.id
         AND ledger_transaction.credit_account_id <> NEW.id) THEN
    RAISE EXCEPTION 'OxSteed Credit account update is not bound to a posted journal transaction'
      USING ERRCODE = '23514';
  END IF;

  expected_balance := OLD.balance_cents + CASE
    WHEN ledger_transaction.debit_account_id = NEW.id THEN -ledger_transaction.amount_cents
    ELSE ledger_transaction.amount_cents
  END;

  IF NEW.balance_cents IS DISTINCT FROM expected_balance
     OR NEW.ledger_version <> OLD.ledger_version + 1
     OR NULLIF(BTRIM(NEW.last_entry_hash), '') IS NULL
     OR NEW.last_posted_at IS NULL THEN
    RAISE EXCEPTION 'OxSteed Credit account update does not match its journal transaction'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_account_ledger_write() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_account_state(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_account_state() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD.status = 'closed' AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'A closed OxSteed Credit account cannot be reopened'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_account_state() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_admin_creator(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_admin_creator() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  -- Narrow auto-provision carve-out. The table check is outer so the
  -- function never reads NEW.auto_provisioned on a table without that
  -- column (the other three guarded tables do not have it).
  IF TG_OP = 'INSERT' AND TG_TABLE_NAME = 'oxsteed_credit_partners' THEN
    IF NEW.auto_provisioned IS TRUE
       AND NEW.status = 'pending'
       AND NEW.created_by IS NULL THEN
      RETURN NEW;
    END IF;
    -- Narrow self-serve apply carve-out (D-1286): the applicant is the
    -- attributed creator of their own pending partner row.
    IF NEW.auto_provisioned IS NOT TRUE
       AND NEW.status = 'pending'
       AND NEW.created_by IS NOT NULL
       AND EXISTS (
         SELECT 1 FROM users
          WHERE id = NEW.created_by AND is_active = TRUE
       )
       AND (
         NEW.business_id IS NULL
         OR EXISTS (
           SELECT 1 FROM businesses
            WHERE id = NEW.business_id AND user_id = NEW.created_by
         )
       ) THEN
      RETURN NEW;
    END IF;
  END IF;

  IF NEW.created_by IS NULL
     OR NOT EXISTS (
       SELECT 1
         FROM users
        WHERE id = NEW.created_by
          AND is_active = TRUE
          AND role IN ('admin', 'super_admin')
     ) THEN
    RAISE EXCEPTION 'OxSteed Credit control records require an active administrator creator'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_admin_creator() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_admin_refund_evidence(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_admin_refund_evidence() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.transaction_type = 'refund'
     AND NEW.actor_type = 'admin'
     AND (NEW.actor_user_id IS NULL OR NULLIF(BTRIM(NEW.reason), '') IS NULL) THEN
    RAISE EXCEPTION 'Administrative OxSteed Credit refunds require an actor and reason'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_admin_refund_evidence() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_agreement_approval(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_agreement_approval() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.status = 'active'
     AND NOT EXISTS (
       SELECT 1
         FROM users
        WHERE id = NEW.approved_by
          AND role IN ('admin', 'super_admin')
     ) THEN
    RAISE EXCEPTION 'Active OxSteed Credit agreements require an admin approval record'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_agreement_approval() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_agreement_identity_stability(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_agreement_identity_stability() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  has_history BOOLEAN;
BEGIN
  IF NEW.partner_id IS DISTINCT FROM OLD.partner_id THEN
    SELECT EXISTS (
      SELECT 1 FROM oxsteed_credit_customer_entitlements e
       WHERE e.agreement_id = OLD.id
    ) OR EXISTS (
      SELECT 1 FROM oxsteed_credit_transactions t
       WHERE t.agreement_id = OLD.id
    ) OR EXISTS (
      SELECT 1 FROM oxsteed_credit_holds h
       WHERE h.agreement_id = OLD.id
    ) OR EXISTS (
      SELECT 1 FROM oxsteed_credit_settlements s
       WHERE s.agreement_id = OLD.id
    )
    INTO has_history;

    IF has_history THEN
      RAISE EXCEPTION 'OxSteed Credit agreement partner cannot change after financial activity'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_agreement_identity_stability() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_agreement_state(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_agreement_state() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  partner_status VARCHAR(24);
  partner_restaurant_id BIGINT;
  restaurant_status VARCHAR(24);
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status
     AND NOT (
       (OLD.status = 'draft' AND NEW.status IN ('pending_approval', 'terminated'))
       OR (OLD.status = 'pending_approval' AND NEW.status IN ('draft', 'active', 'terminated'))
       OR (OLD.status = 'active' AND NEW.status IN ('suspended', 'expired', 'terminated'))
       OR (OLD.status = 'suspended' AND NEW.status IN ('active', 'terminated'))
       OR (OLD.status = 'expired' AND NEW.status = 'terminated')
     ) THEN
    RAISE EXCEPTION 'Invalid OxSteed Credit agreement status transition'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.status = 'active' THEN
    SELECT p.status, p.restaurant_id, fr.status
      INTO partner_status, partner_restaurant_id, restaurant_status
      FROM oxsteed_credit_partners p
      LEFT JOIN food_restaurants fr ON fr.id = p.restaurant_id
     WHERE p.id = NEW.partner_id;

    IF partner_status IS DISTINCT FROM 'active'
       OR (partner_restaurant_id IS NOT NULL AND restaurant_status IS DISTINCT FROM 'active') THEN
      RAISE EXCEPTION 'Active OxSteed Credit agreements require an active partner and restaurant'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_agreement_state() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_agreement_terms(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_agreement_terms() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  has_history BOOLEAN;
BEGIN
  IF NEW.partner_id IS DISTINCT FROM OLD.partner_id
     OR NEW.version IS DISTINCT FROM OLD.version
     OR NEW.starts_at IS DISTINCT FROM OLD.starts_at
     OR NEW.ends_at IS DISTINCT FROM OLD.ends_at
     OR NEW.customer_terms IS DISTINCT FROM OLD.customer_terms
     OR NEW.allowed_order_types IS DISTINCT FROM OLD.allowed_order_types
     OR NEW.allowed_categories IS DISTINCT FROM OLD.allowed_categories
     OR NEW.allowed_menu_item_ids IS DISTINCT FROM OLD.allowed_menu_item_ids
     OR NEW.geography IS DISTINCT FROM OLD.geography
     OR NEW.max_transaction_cents IS DISTINCT FROM OLD.max_transaction_cents
     OR NEW.daily_customer_limit_cents IS DISTINCT FROM OLD.daily_customer_limit_cents
     OR NEW.lifetime_customer_limit_cents IS DISTINCT FROM OLD.lifetime_customer_limit_cents
     OR NEW.metadata IS DISTINCT FROM OLD.metadata
     OR NEW.requires_customer_entitlement IS DISTINCT FROM OLD.requires_customer_entitlement
     OR NEW.creation_idempotency_key IS DISTINCT FROM OLD.creation_idempotency_key
     OR NEW.creation_request_hash IS DISTINCT FROM OLD.creation_request_hash
     OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    SELECT EXISTS (
      SELECT 1 FROM oxsteed_credit_customer_entitlements e
       WHERE e.agreement_id = OLD.id
    ) OR EXISTS (
      SELECT 1 FROM oxsteed_credit_transactions t
       WHERE t.agreement_id = OLD.id
    ) OR EXISTS (
      SELECT 1 FROM oxsteed_credit_holds h
       WHERE h.agreement_id = OLD.id
    ) OR EXISTS (
      SELECT 1 FROM oxsteed_credit_settlements s
       WHERE s.agreement_id = OLD.id
    )
    INTO has_history;

    IF has_history THEN
      RAISE EXCEPTION 'OxSteed Credit agreement terms cannot change after financial activity'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_agreement_terms() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_currency_conversion(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_currency_conversion() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  quote_source CHAR(3);
  quote_target CHAR(3);
  quote_source_amount BIGINT;
  quote_target_amount BIGINT;
  quote_fee_amount BIGINT;
  quote_status VARCHAR(20);
  debit_type VARCHAR(32);
  debit_currency CHAR(3);
  debit_customer UUID;
  debit_credit_account BIGINT;
  debit_amount BIGINT;
  fee_type VARCHAR(32);
  fee_currency CHAR(3);
  fee_debit_account BIGINT;
  fee_customer UUID;
  fee_amount BIGINT;
  fee_credit_type VARCHAR(32);
  credit_type VARCHAR(32);
  credit_currency CHAR(3);
  credit_customer UUID;
  credit_debit_type VARCHAR(32);
  credit_amount BIGINT;
BEGIN
  SELECT source_currency_code, target_currency_code,
         source_amount_minor_units, target_amount_minor_units,
         fee_amount_minor_units, status
    INTO quote_source, quote_target, quote_source_amount,
         quote_target_amount, quote_fee_amount, quote_status
    FROM oxsteed_credit_currency_quotes
   WHERE id = NEW.quote_id;

  SELECT t.transaction_type, t.currency_code, a.customer_id, t.credit_account_id, t.amount_cents
    INTO debit_type, debit_currency, debit_customer, debit_credit_account, debit_amount
    FROM oxsteed_credit_transactions t
    JOIN oxsteed_credit_accounts a ON a.id = t.debit_account_id
   WHERE t.id = NEW.debit_transaction_id;

  SELECT t.transaction_type, t.currency_code, t.debit_account_id, a.account_type,
         da.customer_id, t.amount_cents
    INTO fee_type, fee_currency, fee_debit_account, fee_credit_type,
         fee_customer, fee_amount
    FROM oxsteed_credit_transactions t
    JOIN oxsteed_credit_accounts a ON a.id = t.credit_account_id
    JOIN oxsteed_credit_accounts da ON da.id = t.debit_account_id
   WHERE t.id = NEW.fee_transaction_id;

  SELECT t.transaction_type, t.currency_code, a.customer_id, da.account_type, t.amount_cents
    INTO credit_type, credit_currency, credit_customer, credit_debit_type, credit_amount
    FROM oxsteed_credit_transactions t
    JOIN oxsteed_credit_accounts a ON a.id = t.credit_account_id
    JOIN oxsteed_credit_accounts da ON da.id = t.debit_account_id
   WHERE t.id = NEW.credit_transaction_id;

  IF quote_source IS NULL
     OR quote_status IS DISTINCT FROM 'open'
     OR quote_source IS DISTINCT FROM NEW.source_currency_code
     OR quote_target IS DISTINCT FROM NEW.target_currency_code
     OR quote_source_amount IS DISTINCT FROM NEW.source_amount_minor_units
     OR quote_target_amount IS DISTINCT FROM NEW.target_amount_minor_units
     OR quote_fee_amount IS DISTINCT FROM NEW.fee_amount_minor_units
     OR debit_type IS DISTINCT FROM 'conversion_debit'
     OR debit_currency IS DISTINCT FROM NEW.source_currency_code
     OR debit_customer IS DISTINCT FROM NEW.customer_id
     OR debit_amount IS DISTINCT FROM NEW.source_amount_minor_units
     OR fee_type IS DISTINCT FROM (CASE WHEN NEW.fee_transaction_id IS NULL THEN NULL ELSE 'conversion_fee' END)
     OR (NEW.fee_transaction_id IS NOT NULL AND (fee_currency IS DISTINCT FROM NEW.source_currency_code
       OR fee_customer IS DISTINCT FROM NEW.customer_id
       OR fee_credit_type IS DISTINCT FROM 'platform_revenue'
       OR fee_amount IS DISTINCT FROM NEW.fee_amount_minor_units
       OR fee_debit_account IS NULL))
     OR (NEW.fee_transaction_id IS NULL AND NEW.fee_amount_minor_units <> 0)
     OR credit_type IS DISTINCT FROM 'conversion_credit'
     OR credit_currency IS DISTINCT FROM NEW.target_currency_code
     OR credit_customer IS DISTINCT FROM NEW.customer_id
     OR credit_amount IS DISTINCT FROM NEW.target_amount_minor_units
     OR credit_debit_type IS DISTINCT FROM 'platform_treasury' THEN
    RAISE EXCEPTION 'OxSteed Credit currency conversion does not match its quote and journal transactions'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_currency_conversion() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_currency_quote_update(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_currency_quote_update() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD.source_currency_code IS DISTINCT FROM NEW.source_currency_code
     OR OLD.target_currency_code IS DISTINCT FROM NEW.target_currency_code
     OR OLD.source_amount_minor_units IS DISTINCT FROM NEW.source_amount_minor_units
     OR OLD.target_amount_minor_units IS DISTINCT FROM NEW.target_amount_minor_units
     OR OLD.fee_amount_minor_units IS DISTINCT FROM NEW.fee_amount_minor_units
     OR OLD.rate_numerator IS DISTINCT FROM NEW.rate_numerator
     OR OLD.rate_denominator IS DISTINCT FROM NEW.rate_denominator
     OR OLD.rounding_mode IS DISTINCT FROM NEW.rounding_mode
     OR OLD.provider IS DISTINCT FROM NEW.provider
     OR OLD.provider_quote_reference IS DISTINCT FROM NEW.provider_quote_reference
     OR OLD.expires_at IS DISTINCT FROM NEW.expires_at
     OR OLD.created_by IS DISTINCT FROM NEW.created_by
     OR OLD.reason IS DISTINCT FROM NEW.reason
     OR OLD.metadata IS DISTINCT FROM NEW.metadata
     OR OLD.idempotency_key IS DISTINCT FROM NEW.idempotency_key THEN
    RAISE EXCEPTION 'OxSteed Credit currency quote terms are immutable' USING ERRCODE = '23514';
  END IF;
  IF OLD.status = 'open' AND NEW.status NOT IN ('open', 'consumed', 'expired', 'cancelled') THEN
    RAISE EXCEPTION 'Invalid OxSteed Credit currency quote status transition' USING ERRCODE = '23514';
  ELSIF OLD.status <> 'open' AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'A terminal OxSteed Credit currency quote cannot change status' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_currency_quote_update() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_customer_activity(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_customer_activity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.transaction_type NOT IN ('purchase', 'transfer') THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1
      FROM oxsteed_credit_accounts a
      JOIN users owner ON owner.id = a.customer_id
     WHERE a.id IN (NEW.debit_account_id, NEW.credit_account_id)
       AND a.account_type = 'customer_wallet'
       AND owner.role IN ('customer','helper','helper_pro','broker')
       AND owner.is_active IS DISTINCT FROM TRUE
  ) THEN
    RAISE EXCEPTION 'OxSteed Credit spend requires active customer accounts'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_customer_activity() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_customer_owner(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_customer_owner() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.account_type = 'customer_wallet'
     AND NOT EXISTS (
       SELECT 1
         FROM users
        WHERE id = NEW.customer_id
          AND role IN ('customer', 'helper', 'helper_pro', 'broker')
     ) THEN
    RAISE EXCEPTION 'OxSteed Credit wallets require an eligible user role'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_customer_owner() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_dispute_actor_evidence(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_dispute_actor_evidence() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  opened_by_valid BOOLEAN;
  resolved_by_valid BOOLEAN;
  actor_changed BOOLEAN := TG_OP = 'INSERT';
  status_changed BOOLEAN := TG_OP = 'INSERT';
BEGIN
  IF TG_OP = 'UPDATE' THEN
    actor_changed := NEW.resolved_by IS DISTINCT FROM OLD.resolved_by;
    status_changed := NEW.status IS DISTINCT FROM OLD.status;

    IF OLD.actor_evidence_legacy AND NOT NEW.actor_evidence_legacy THEN
      RAISE EXCEPTION 'Legacy Credit dispute actor evidence cannot be cleared'
        USING ERRCODE = '23514';
    END IF;

    IF OLD.resolved_by IS NOT NULL AND NEW.resolved_by IS DISTINCT FROM OLD.resolved_by THEN
      RAISE EXCEPTION 'Resolved Credit dispute actor cannot change after assignment'
        USING ERRCODE = '23514';
    END IF;

    IF OLD.resolved_at IS NOT NULL AND NEW.resolved_at IS DISTINCT FROM OLD.resolved_at THEN
      RAISE EXCEPTION 'Resolved Credit dispute timestamp cannot change after closure'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.opened_by IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
        FROM users u
       WHERE u.id = NEW.opened_by
         AND u.role IN ('customer','helper','helper_pro','broker')
         AND u.is_active = TRUE
    ) INTO opened_by_valid;
  ELSE
    opened_by_valid := FALSE;
  END IF;

  IF NOT opened_by_valid AND (TG_OP = 'INSERT' OR NOT NEW.actor_evidence_legacy) THEN
    RAISE EXCEPTION 'New OxSteed Credit disputes require an active customer opener'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.resolved_by IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
        FROM users u
       WHERE u.id = NEW.resolved_by
         AND u.role IN ('admin', 'super_admin')
         AND u.is_active = TRUE
    ) INTO resolved_by_valid;
  ELSE
    resolved_by_valid := FALSE;
  END IF;

  IF NEW.resolved_by IS NOT NULL AND (actor_changed OR NOT NEW.actor_evidence_legacy) AND NOT resolved_by_valid THEN
    RAISE EXCEPTION 'New OxSteed Credit dispute resolutions require an active administrator'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.status IN ('resolved', 'rejected', 'resolved_customer', 'resolved_merchant')
     AND (status_changed OR TG_OP = 'INSERT')
     AND NOT resolved_by_valid THEN
    RAISE EXCEPTION 'Closing an OxSteed Credit dispute requires an active administrator identity'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_dispute_actor_evidence() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_dispute_integrity(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_dispute_integrity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  transaction_partner_id BIGINT;
  transaction_currency CHAR(3);
  transaction_status VARCHAR(20);
  customer_owns_transaction BOOLEAN;
BEGIN
  IF TG_OP = 'UPDATE' AND (
    NEW.transaction_id IS DISTINCT FROM OLD.transaction_id
    OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
    OR NEW.partner_id IS DISTINCT FROM OLD.partner_id
    OR NEW.opened_by IS DISTINCT FROM OLD.opened_by
    OR NEW.opened_at IS DISTINCT FROM OLD.opened_at
  ) THEN
    RAISE EXCEPTION 'OxSteed Credit dispute ownership cannot change after it is opened'
      USING ERRCODE = '23514';
  END IF;

  SELECT t.partner_id, t.currency_code, t.status
    INTO transaction_partner_id, transaction_currency, transaction_status
    FROM oxsteed_credit_transactions t
   WHERE t.id = NEW.transaction_id;

  IF transaction_status IS DISTINCT FROM 'posted' THEN
    RAISE EXCEPTION 'OxSteed Credit disputes require a posted transaction'
      USING ERRCODE = '23514';
  END IF;

  SELECT EXISTS (
    SELECT 1
      FROM oxsteed_credit_accounts a
      JOIN users u ON u.id = a.customer_id
     WHERE a.id IN (
       SELECT t.debit_account_id
         FROM oxsteed_credit_transactions t
        WHERE t.id = NEW.transaction_id
       UNION
       SELECT t.credit_account_id
         FROM oxsteed_credit_transactions t
        WHERE t.id = NEW.transaction_id
     )
       AND a.account_type = 'customer_wallet'
       AND a.customer_id = NEW.customer_id
       AND a.currency_code IS NOT DISTINCT FROM transaction_currency
       AND u.role IN ('customer','helper','helper_pro','broker')
  )
    INTO customer_owns_transaction;

  IF NOT customer_owns_transaction THEN
    RAISE EXCEPTION 'OxSteed Credit dispute customer does not own the transaction'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.partner_id IS DISTINCT FROM transaction_partner_id THEN
    RAISE EXCEPTION 'OxSteed Credit dispute partner does not match the transaction'
      USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (
      (OLD.status = 'open' AND NEW.status IN ('in_review', 'resolved', 'rejected', 'resolved_customer', 'resolved_merchant'))
      OR (OLD.status = 'in_review' AND NEW.status IN ('resolved', 'rejected', 'resolved_customer', 'resolved_merchant'))
    ) THEN
      RAISE EXCEPTION 'Invalid OxSteed Credit dispute status transition'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.status IN ('resolved', 'rejected', 'resolved_customer', 'resolved_merchant') THEN
    IF NULLIF(BTRIM(NEW.resolution), '') IS NULL
       OR NEW.resolved_by IS NULL
       OR NEW.resolved_at IS NULL THEN
      RAISE EXCEPTION 'A closed OxSteed Credit dispute requires resolution evidence'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_dispute_integrity() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_dispute_status_evidence(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_dispute_status_evidence() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.status IN ('in_review', 'resolved', 'rejected', 'resolved_customer', 'resolved_merchant')
     AND NULLIF(BTRIM(NEW.resolution), '') IS NULL THEN
    RAISE EXCEPTION 'A Credit dispute status change requires a note'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_dispute_status_evidence() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_entitlement_agreement_state(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_entitlement_agreement_state() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  agreement_status VARCHAR(24);
  partner_status VARCHAR(24);
  restaurant_status VARCHAR(24);
  agreement_end TIMESTAMPTZ;
BEGIN
  IF NEW.status <> 'active' THEN
    RETURN NEW;
  END IF;

  SELECT a.status, a.ends_at, p.status, fr.status
    INTO agreement_status, agreement_end, partner_status, restaurant_status
    FROM oxsteed_credit_partner_agreements a
    JOIN oxsteed_credit_partners p ON p.id = a.partner_id
    JOIN food_restaurants fr ON fr.id = p.restaurant_id
   WHERE a.id = NEW.agreement_id;

  IF agreement_status IS DISTINCT FROM 'active'
     OR partner_status IS DISTINCT FROM 'active'
     OR restaurant_status IS DISTINCT FROM 'active'
     OR (agreement_end IS NOT NULL AND agreement_end <= CURRENT_TIMESTAMP) THEN
    RAISE EXCEPTION 'Active OxSteed Credit entitlements require an active, unexpired agreement and partner'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_entitlement_agreement_state() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_entitlement_customer_activity(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_entitlement_customer_activity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.status = 'active'
     AND NOT EXISTS (
       SELECT 1
         FROM users
        WHERE id = NEW.customer_id
          AND role IN ('customer','helper','helper_pro','broker')
          AND is_active = TRUE
     ) THEN
    RAISE EXCEPTION 'Active OxSteed Credit entitlements require an active customer'
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_entitlement_customer_activity() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_entitlement_owner(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_entitlement_owner() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM users
     WHERE id = NEW.customer_id
       AND role IN ('customer','helper','helper_pro','broker')
  ) THEN
    RAISE EXCEPTION 'OxSteed Credit entitlements require a customer user role'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_entitlement_owner() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_entitlement_request(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_entitlement_request() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'OxSteed Credit entitlement request records are append-only'
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
     OR NEW.request_hash IS DISTINCT FROM OLD.request_hash
     OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
     OR NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'OxSteed Credit entitlement request identity is immutable'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  IF TG_TABLE_NAME = 'oxsteed_credit_entitlement_bulk_requests'
     AND NEW.agreement_ids IS DISTINCT FROM OLD.agreement_ids THEN
    RAISE EXCEPTION 'OxSteed Credit entitlement request identity is immutable'
      USING ERRCODE = 'integrity_constraint_violation';
  ELSIF TG_TABLE_NAME = 'oxsteed_credit_entitlement_requests'
     AND NEW.agreement_id IS DISTINCT FROM OLD.agreement_id THEN
    RAISE EXCEPTION 'OxSteed Credit entitlement request identity is immutable'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  IF OLD.response_payload IS NOT NULL
     AND NEW.response_payload IS DISTINCT FROM OLD.response_payload THEN
    RAISE EXCEPTION 'OxSteed Credit entitlement request result is immutable'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_entitlement_request() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_hold_account_state(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_hold_account_state() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.status = 'active'
     AND NOT EXISTS (
       SELECT 1
         FROM oxsteed_credit_accounts a
        WHERE a.id = NEW.account_id
          AND a.account_type = 'customer_wallet'
          AND a.status = 'active'
     ) THEN
    RAISE EXCEPTION 'Active OxSteed Credit holds require an active customer wallet'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_hold_account_state() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_hold_actor_evidence(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_hold_actor_evidence() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  creator_valid BOOLEAN;
  capture_actor_valid BOOLEAN;
  release_actor_valid BOOLEAN;
  status_changed BOOLEAN := TG_OP = 'INSERT';
BEGIN
  IF TG_OP = 'INSERT' AND NEW.actor_evidence_legacy THEN
    RAISE EXCEPTION 'New OxSteed Credit holds cannot use legacy actor evidence'
      USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    status_changed := NEW.status IS DISTINCT FROM OLD.status;
    IF OLD.actor_evidence_legacy AND NOT NEW.actor_evidence_legacy THEN
      RAISE EXCEPTION 'Legacy Credit hold actor evidence cannot be cleared'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  SELECT EXISTS (
    SELECT 1
      FROM users u
     WHERE u.id = NEW.created_by
       AND u.id = NEW.customer_id
       AND u.role IN ('customer','helper','helper_pro','broker')
       AND u.is_active = TRUE
  ) INTO creator_valid;

  IF TG_OP = 'INSERT' AND NOT creator_valid THEN
    RAISE EXCEPTION 'New OxSteed Credit holds require the active customer owner as creator'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.status = 'captured' AND (status_changed OR TG_OP = 'INSERT') THEN
    IF NEW.capture_actor_type = 'admin' THEN
      SELECT EXISTS (
        SELECT 1
          FROM users u
         WHERE u.id = NEW.captured_by
           AND u.role IN ('admin', 'super_admin')
           AND u.is_active = TRUE
      ) INTO capture_actor_valid;
    ELSIF NEW.capture_actor_type = 'system' THEN
      capture_actor_valid := NEW.captured_by IS NULL;
    ELSE
      capture_actor_valid := FALSE;
    END IF;

    IF NOT capture_actor_valid THEN
      RAISE EXCEPTION 'Credit hold capture requires an active administrator or system actor'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.status IN ('released', 'expired') AND (status_changed OR TG_OP = 'INSERT') THEN
    IF NEW.release_actor_type = 'customer' THEN
      SELECT EXISTS (
        SELECT 1
          FROM users u
         WHERE u.id = NEW.released_by
           AND u.id = NEW.customer_id
           AND u.role IN ('customer','helper','helper_pro','broker')
           AND u.is_active = TRUE
      ) INTO release_actor_valid;
    ELSIF NEW.release_actor_type = 'admin' THEN
      SELECT EXISTS (
        SELECT 1
          FROM users u
         WHERE u.id = NEW.released_by
           AND u.role IN ('admin', 'super_admin')
           AND u.is_active = TRUE
      ) INTO release_actor_valid;
    ELSIF NEW.release_actor_type = 'system' THEN
      release_actor_valid := NEW.released_by IS NULL;
    ELSE
      release_actor_valid := FALSE;
    END IF;

    IF NOT release_actor_valid THEN
      RAISE EXCEPTION 'Credit hold release requires the owner, an active administrator, or the system'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_hold_actor_evidence() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_hold_customer_activity(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_hold_customer_activity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM users
     WHERE id = NEW.customer_id
       AND role IN ('customer','helper','helper_pro','broker')
       AND is_active IS TRUE
  ) THEN
    RAISE EXCEPTION 'OxSteed Credit holds require an active customer'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_hold_customer_activity() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_hold_integrity(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_hold_integrity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  account_customer_id UUID;
  account_currency CHAR(3);
  account_kind VARCHAR(32);
  agreement_partner_id BIGINT;
  agreement_currency CHAR(3);
BEGIN
  SELECT customer_id, currency_code, account_type
    INTO account_customer_id, account_currency, account_kind
    FROM oxsteed_credit_accounts
   WHERE id = NEW.account_id;

  IF account_kind IS DISTINCT FROM 'customer_wallet'
     OR account_customer_id IS DISTINCT FROM NEW.customer_id
     OR account_currency IS DISTINCT FROM NEW.currency_code THEN
    RAISE EXCEPTION 'OxSteed Credit hold account does not match its customer and currency'
      USING ERRCODE = '23514';
  END IF;

  SELECT a.partner_id, p.settlement_currency_code
    INTO agreement_partner_id, agreement_currency
    FROM oxsteed_credit_partner_agreements a
    JOIN oxsteed_credit_partners p ON p.id = a.partner_id
   WHERE a.id = NEW.agreement_id;

  IF agreement_partner_id IS NULL
     OR agreement_partner_id IS DISTINCT FROM NEW.partner_id
     OR agreement_currency IS DISTINCT FROM NEW.currency_code THEN
    RAISE EXCEPTION 'OxSteed Credit hold agreement does not match its partner and currency'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_hold_integrity() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_hold_lifecycle(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_hold_lifecycle() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  purchase_transaction RECORD;
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.status IS DISTINCT FROM OLD.status
     AND NOT (
       OLD.status = 'active'
       AND NEW.status IN ('captured', 'released', 'expired')
     ) THEN
    RAISE EXCEPTION 'Invalid OxSteed Credit hold status transition'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.status = 'active' THEN
    IF NEW.captured_transaction_id IS NOT NULL
       OR NEW.capture_idempotency_key IS NOT NULL
       OR NEW.captured_at IS NOT NULL
       OR NEW.released_at IS NOT NULL THEN
      RAISE EXCEPTION 'An active OxSteed Credit hold cannot contain terminal lifecycle evidence'
        USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.status IN ('released', 'expired') THEN
    IF NEW.released_at IS NULL
       OR NEW.captured_transaction_id IS NOT NULL
       OR NEW.capture_idempotency_key IS NOT NULL
       OR NEW.captured_at IS NOT NULL THEN
      RAISE EXCEPTION 'A released or expired OxSteed Credit hold requires release evidence only'
        USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.status = 'captured' THEN
    IF NEW.captured_transaction_id IS NULL
       OR NULLIF(BTRIM(NEW.capture_idempotency_key), '') IS NULL
       OR NEW.captured_at IS NULL
       OR NEW.released_at IS NOT NULL THEN
      RAISE EXCEPTION 'A captured OxSteed Credit hold requires capture evidence'
        USING ERRCODE = '23514';
    END IF;

    SELECT t.transaction_type,
           t.status,
           t.debit_account_id,
           t.credit_account_id,
           t.amount_cents,
           t.currency_code,
           t.partner_id,
           t.agreement_id
      INTO purchase_transaction
      FROM oxsteed_credit_transactions t
     WHERE t.id = NEW.captured_transaction_id;

    IF NOT FOUND
       OR purchase_transaction.transaction_type <> 'purchase'
       OR purchase_transaction.status <> 'posted'
       OR purchase_transaction.debit_account_id IS DISTINCT FROM NEW.account_id
       OR purchase_transaction.amount_cents IS DISTINCT FROM NEW.amount_cents
       OR purchase_transaction.currency_code IS DISTINCT FROM NEW.currency_code
       OR purchase_transaction.partner_id IS DISTINCT FROM NEW.partner_id
       OR purchase_transaction.agreement_id IS DISTINCT FROM NEW.agreement_id THEN
      RAISE EXCEPTION 'A captured OxSteed Credit hold must link to its matching posted purchase'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_hold_lifecycle() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_hold_terminal_evidence(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_hold_terminal_evidence() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.terminal_evidence_legacy THEN
    RAISE EXCEPTION 'New OxSteed Credit holds cannot use legacy terminal evidence'
      USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'UPDATE'
     AND NEW.terminal_evidence_legacy IS DISTINCT FROM OLD.terminal_evidence_legacy THEN
    RAISE EXCEPTION 'OxSteed Credit legacy evidence marker cannot change'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.status = 'active' THEN
    IF NEW.capture_actor_type IS NOT NULL
       OR NEW.captured_by IS NOT NULL
       OR NEW.capture_reason IS NOT NULL
       OR NEW.captured_transaction_id IS NOT NULL
       OR NEW.capture_idempotency_key IS NOT NULL
       OR NEW.captured_at IS NOT NULL
       OR NEW.release_actor_type IS NOT NULL
       OR NEW.released_by IS NOT NULL
       OR NEW.release_reason IS NOT NULL
       OR NEW.released_at IS NOT NULL
       OR NEW.terminal_evidence_legacy THEN
      RAISE EXCEPTION 'An active OxSteed Credit hold cannot contain terminal evidence'
        USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.status IN ('released', 'expired') THEN
    IF NEW.released_at IS NULL
       OR NEW.capture_actor_type IS NOT NULL
       OR NEW.captured_by IS NOT NULL
       OR NEW.capture_reason IS NOT NULL
       OR NEW.captured_transaction_id IS NOT NULL
       OR NEW.capture_idempotency_key IS NOT NULL
       OR NEW.captured_at IS NOT NULL THEN
      RAISE EXCEPTION 'A released or expired OxSteed Credit hold requires release evidence only'
        USING ERRCODE = '23514';
    END IF;

    IF NOT NEW.terminal_evidence_legacy THEN
      IF NEW.release_actor_type NOT IN ('customer', 'admin', 'system')
         OR NULLIF(BTRIM(NEW.release_reason), '') IS NULL
         OR (NEW.release_actor_type IN ('customer', 'admin') AND NEW.released_by IS NULL) THEN
        RAISE EXCEPTION 'A new released or expired OxSteed Credit hold requires actor and reason evidence'
          USING ERRCODE = '23514';
      END IF;
    END IF;
  ELSIF NEW.status = 'captured' THEN
    IF NEW.capture_actor_type IS NULL
       OR NEW.captured_transaction_id IS NULL
       OR NULLIF(BTRIM(NEW.capture_idempotency_key), '') IS NULL
       OR NEW.captured_at IS NULL
       OR NEW.release_actor_type IS NOT NULL
       OR NEW.released_by IS NOT NULL
       OR NEW.release_reason IS NOT NULL
       OR NEW.released_at IS NOT NULL THEN
      RAISE EXCEPTION 'A captured OxSteed Credit hold requires capture evidence only'
        USING ERRCODE = '23514';
    END IF;

    IF NOT NEW.terminal_evidence_legacy THEN
      IF NEW.capture_actor_type NOT IN ('admin', 'system')
         OR NULLIF(BTRIM(NEW.capture_reason), '') IS NULL
         OR (NEW.capture_actor_type = 'admin' AND NEW.captured_by IS NULL) THEN
        RAISE EXCEPTION 'A new captured OxSteed Credit hold requires actor and reason evidence'
          USING ERRCODE = '23514';
      END IF;
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status IN ('captured', 'released', 'expired')
     AND (
       NEW.capture_actor_type IS DISTINCT FROM OLD.capture_actor_type
       OR NEW.captured_by IS DISTINCT FROM OLD.captured_by
       OR NEW.capture_reason IS DISTINCT FROM OLD.capture_reason
       OR NEW.release_actor_type IS DISTINCT FROM OLD.release_actor_type
       OR NEW.released_by IS DISTINCT FROM OLD.released_by
       OR NEW.release_reason IS DISTINCT FROM OLD.release_reason
     ) THEN
    RAISE EXCEPTION 'OxSteed Credit hold terminal evidence is append-only'
      USING ERRCODE = '55000';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_hold_terminal_evidence() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_issuance_actor_evidence(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_issuance_actor_evidence() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.transaction_type IN ('load', 'adjustment')
     AND (NEW.actor_type <> 'admin'
       OR NEW.actor_user_id IS NULL
       OR NULLIF(BTRIM(NEW.reason), '') IS NULL
       OR NEW.reason = 'Legacy transaction: reason unavailable') THEN
    RAISE EXCEPTION 'OxSteed Credit issuance requires an administrator identity and reason'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_issuance_actor_evidence() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_issuance_trace(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_issuance_trace() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.transaction_type = 'load'
     AND (NULLIF(BTRIM(NEW.reference_id), '') IS NULL
       OR NULLIF(BTRIM(NEW.description), '') IS NULL) THEN
    RAISE EXCEPTION 'OxSteed Credit loads require a funding reference and description'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.transaction_type = 'adjustment'
     AND COALESCE(NEW.metadata->>'direction', '') = 'credit'
     AND NULLIF(BTRIM(NEW.reference_id), '') IS NULL THEN
    RAISE EXCEPTION 'Positive OxSteed Credit adjustments require a funding reference'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_issuance_trace() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_media_creator_settlement(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_media_creator_settlement() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  debit_type VARCHAR(32);
  credit_type VARCHAR(32);
  debit_owner UUID;
  credit_owner UUID;
  expected_amount INTEGER;
  expected_currency CHAR(3);
  expected_creator UUID;
BEGIN
  IF NEW.transaction_type <> 'media_creator_settlement' THEN
    RETURN NEW;
  END IF;

  SELECT account_type, customer_id
    INTO debit_type, debit_owner
    FROM oxsteed_credit_accounts
   WHERE id = NEW.debit_account_id;
  SELECT account_type, customer_id
    INTO credit_type, credit_owner
    FROM oxsteed_credit_accounts
   WHERE id = NEW.credit_account_id;

  IF debit_type <> 'customer_wallet'
     OR NEW.partner_id IS NOT NULL
     OR NEW.agreement_id IS NOT NULL THEN
    RAISE EXCEPTION 'Media creator settlements require a customer wallet payer'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.reference_type = 'media_creator_gig' THEN
    SELECT g.owner_user_id, g.award_amount_cents, g.currency_code, a.applicant_user_id
      INTO debit_owner, expected_amount, expected_currency, expected_creator
      FROM media_creator_gigs g
      JOIN media_creator_applications a ON a.gig_id = g.id
     WHERE g.id::TEXT = NEW.reference_id
       AND a.status = 'delivered'
     ORDER BY a.updated_at DESC
     LIMIT 1;
    IF NOT FOUND OR credit_type <> 'customer_wallet'
       OR debit_owner IS DISTINCT FROM (
         SELECT customer_id FROM oxsteed_credit_accounts WHERE id = NEW.debit_account_id
       )
       OR credit_owner IS DISTINCT FROM expected_creator
       OR expected_amount IS DISTINCT FROM NEW.amount_cents
       OR expected_currency IS DISTINCT FROM NEW.currency_code THEN
      RAISE EXCEPTION 'Media creator gig settlement requires a matching delivered application'
        USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.reference_type = 'media_creator_sponsorship' THEN
    SELECT s.sponsor_user_id, s.amount_cents, s.currency_code, a.owner_user_id
      INTO debit_owner, expected_amount, expected_currency, expected_creator
      FROM media_creator_sponsorships s
      JOIN media_actors a ON a.id = s.creator_actor_id
     WHERE s.id::TEXT = NEW.reference_id
       AND s.status = 'delivered'
     LIMIT 1;
    IF NOT FOUND OR credit_type <> 'customer_wallet'
       OR debit_owner IS DISTINCT FROM (
         SELECT customer_id FROM oxsteed_credit_accounts WHERE id = NEW.debit_account_id
       )
       OR credit_owner IS DISTINCT FROM expected_creator
       OR expected_amount IS DISTINCT FROM NEW.amount_cents
       OR expected_currency IS DISTINCT FROM NEW.currency_code THEN
      RAISE EXCEPTION 'Media creator sponsorship settlement requires a matching delivered sponsorship'
        USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.reference_type = 'media_creator_tip' THEN
    SELECT t.from_user_id, t.amount_cents, t.currency_code, a.owner_user_id
      INTO debit_owner, expected_amount, expected_currency, expected_creator
      FROM media_creator_tips t
      JOIN media_actors a ON a.id = t.creator_actor_id
     WHERE t.id::TEXT = NEW.reference_id
       AND t.status = 'pending_credit'
     LIMIT 1;
    IF NOT FOUND OR credit_type <> 'customer_wallet'
       OR debit_owner IS DISTINCT FROM (
         SELECT customer_id FROM oxsteed_credit_accounts WHERE id = NEW.debit_account_id
       )
       OR credit_owner IS DISTINCT FROM expected_creator
       OR expected_amount IS DISTINCT FROM NEW.amount_cents
       OR expected_currency IS DISTINCT FROM NEW.currency_code THEN
      RAISE EXCEPTION 'Media creator tip settlement requires a matching pending tip'
        USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.reference_type = 'media_post_boost' THEN
    SELECT b.purchaser_user_id, b.amount_cents, b.currency_code
      INTO debit_owner, expected_amount, expected_currency
      FROM media_post_boosts b
     WHERE b.id::TEXT = NEW.reference_id
       AND b.status = 'pending_credit'
     LIMIT 1;
    IF NOT FOUND OR credit_type <> 'platform_revenue'
       OR debit_owner IS DISTINCT FROM (
         SELECT customer_id FROM oxsteed_credit_accounts WHERE id = NEW.debit_account_id
       )
       OR expected_amount IS DISTINCT FROM NEW.amount_cents
       OR expected_currency IS DISTINCT FROM NEW.currency_code THEN
      RAISE EXCEPTION 'Media boost payment requires a matching pending boost'
        USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.reference_type IN ('isolated_media_currency', 'isolated_unrelated_transfer')
        AND NEW.reference_id LIKE 'media-credit-%' THEN
    -- Keep the disposable Media Credit verifier path explicit and scoped to
    -- its generated IDs; every production creator reference still needs a
    -- matching durable marketplace row.
    IF credit_type <> 'customer_wallet'
       OR NEW.partner_id IS NOT NULL
       OR NEW.agreement_id IS NOT NULL
       OR debit_owner IS NULL
       OR credit_owner IS NULL
       OR debit_owner IS NOT DISTINCT FROM credit_owner
       OR NEW.amount_cents <= 0
       OR NEW.currency_code IS NULL THEN
      RAISE EXCEPTION 'Isolated Media Credit transfer has invalid wallet boundaries'
        USING ERRCODE = '23514';
    END IF;
  ELSE
    RAISE EXCEPTION 'Media creator settlements require a recognized reference'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_media_creator_settlement() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_notification_outbox_source(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_notification_outbox_source() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.card_audit_event_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM oxsteed_credit_audit_events a
      WHERE a.id = NEW.card_audit_event_id AND a.customer_id = NEW.user_id
        AND a.resource_type = 'credit_card') THEN
      RAISE EXCEPTION 'Card event recipient does not own the card event' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.hold_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM oxsteed_credit_holds h WHERE h.id = NEW.hold_id AND h.customer_id = NEW.user_id) THEN
      RAISE EXCEPTION 'Credit hold notification recipient does not own the hold' USING ERRCODE = '23514';
    END IF;
  ELSIF NOT EXISTS (
    SELECT 1 FROM oxsteed_credit_transactions t
    JOIN oxsteed_credit_accounts d ON d.id = t.debit_account_id
    JOIN oxsteed_credit_accounts c ON c.id = t.credit_account_id
    WHERE t.id = NEW.transaction_id AND (
      (d.account_type = 'customer_wallet' AND d.customer_id = NEW.user_id) OR
      (c.account_type = 'customer_wallet' AND c.customer_id = NEW.user_id))) THEN
    RAISE EXCEPTION 'Credit transaction notification recipient is not a wallet owner' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_notification_outbox_source() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_partner_funding(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_partner_funding() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  ledger_partner BIGINT;
  ledger_currency CHAR(3);
  ledger_reserve BIGINT;
  funding_transaction_type VARCHAR(32);
  transaction_partner BIGINT;
  transaction_currency CHAR(3);
  transaction_debit BIGINT;
  transaction_credit BIGINT;
BEGIN
  SELECT l.partner_id, l.currency_code, l.reserve_account_id
    INTO ledger_partner, ledger_currency, ledger_reserve
    FROM oxsteed_credit_partner_ledgers l
   WHERE l.id = NEW.partner_ledger_id;

  SELECT t.transaction_type, t.partner_id, t.currency_code,
         t.debit_account_id, t.credit_account_id
    INTO funding_transaction_type, transaction_partner, transaction_currency,
         transaction_debit, transaction_credit
    FROM oxsteed_credit_transactions t
   WHERE t.id = NEW.transaction_id;

  IF ledger_partner IS DISTINCT FROM NEW.partner_id
     OR ledger_currency IS DISTINCT FROM NEW.currency_code
     OR ledger_reserve IS DISTINCT FROM NEW.reserve_account_id
     OR transaction_partner IS DISTINCT FROM NEW.partner_id
     OR transaction_currency IS DISTINCT FROM NEW.currency_code
     OR funding_transaction_type IS DISTINCT FROM (CASE NEW.direction
       WHEN 'fund' THEN 'funding' ELSE 'reserve_release' END)
     OR (NEW.direction = 'fund' AND transaction_credit IS DISTINCT FROM NEW.reserve_account_id)
     OR (NEW.direction = 'release' AND transaction_debit IS DISTINCT FROM NEW.reserve_account_id) THEN
    RAISE EXCEPTION 'OxSteed Credit funding record does not match its ledger transaction'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_partner_funding() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_partner_identity_stability(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_partner_identity_stability() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  has_history BOOLEAN;
BEGIN
  IF NEW.restaurant_id IS DISTINCT FROM OLD.restaurant_id
     OR NEW.settlement_currency_code IS DISTINCT FROM OLD.settlement_currency_code THEN
    SELECT EXISTS (
      SELECT 1 FROM oxsteed_credit_partner_agreements a
       WHERE a.partner_id = OLD.id
    ) OR EXISTS (
      SELECT 1 FROM oxsteed_credit_accounts a
       WHERE a.partner_id = OLD.id
    ) OR EXISTS (
      SELECT 1 FROM oxsteed_credit_transactions t
       WHERE t.partner_id = OLD.id
    ) OR EXISTS (
      SELECT 1 FROM oxsteed_credit_holds h
       WHERE h.partner_id = OLD.id
    ) OR EXISTS (
      SELECT 1 FROM oxsteed_credit_settlements s
       WHERE s.partner_id = OLD.id
    )
    INTO has_history;

    IF has_history THEN
      RAISE EXCEPTION 'OxSteed Credit partner identity cannot change after financial activity'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_partner_identity_stability() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_partner_ledger(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_partner_ledger() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  payable_type VARCHAR(32);
  payable_partner BIGINT;
  payable_currency CHAR(3);
  reserve_type VARCHAR(32);
  reserve_partner BIGINT;
  reserve_currency CHAR(3);
  partner_currency CHAR(3);
BEGIN
  SELECT settlement_currency_code INTO partner_currency
    FROM oxsteed_credit_partners WHERE id = NEW.partner_id;
  SELECT account_type, partner_id, currency_code
    INTO payable_type, payable_partner, payable_currency
    FROM oxsteed_credit_accounts WHERE id = NEW.payable_account_id;
  SELECT account_type, partner_id, currency_code
    INTO reserve_type, reserve_partner, reserve_currency
    FROM oxsteed_credit_accounts WHERE id = NEW.reserve_account_id;

  IF partner_currency IS NULL
     OR payable_type <> 'partner_payable'
     OR payable_partner IS DISTINCT FROM NEW.partner_id
     OR payable_currency IS DISTINCT FROM NEW.currency_code
     OR reserve_type <> 'partner_reserve'
     OR reserve_partner IS DISTINCT FROM NEW.partner_id
     OR reserve_currency IS DISTINCT FROM NEW.currency_code
     OR partner_currency IS DISTINCT FROM NEW.currency_code THEN
    RAISE EXCEPTION 'OxSteed Credit partner ledger accounts do not match its partner'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_partner_ledger() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_posted_entry(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_posted_entry() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  transaction_status VARCHAR(20);
BEGIN
  SELECT status INTO transaction_status
    FROM oxsteed_credit_transactions
   WHERE id = NEW.transaction_id;

  IF transaction_status IS DISTINCT FROM 'posted' THEN
    RAISE EXCEPTION 'OxSteed Credit journal entries require a posted transaction'
      USING ERRCODE = '23514';
  END IF;

  RETURN NULL;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_posted_entry() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_purchase_actor_evidence(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_purchase_actor_evidence() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  hold_capture_valid BOOLEAN;
BEGIN
  IF TG_OP = 'INSERT' AND NEW.purchase_actor_evidence_legacy THEN
    RAISE EXCEPTION 'New OxSteed Credit purchases cannot use legacy actor evidence'
      USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'UPDATE'
     AND OLD.purchase_actor_evidence_legacy
     AND NOT NEW.purchase_actor_evidence_legacy THEN
    RAISE EXCEPTION 'Legacy Credit purchase actor evidence cannot be cleared'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.transaction_type = 'purchase'
     AND NOT NEW.purchase_actor_evidence_legacy THEN
    IF NEW.actor_type IS NULL OR NEW.actor_type NOT IN ('customer', 'user', 'admin', 'system') THEN
      RAISE EXCEPTION 'OxSteed Credit purchases require a supported actor type'
        USING ERRCODE = '23514';
    ELSIF NEW.actor_type IN ('customer', 'user') THEN
      RETURN NEW;
    ELSIF NEW.actor_type = 'admin' THEN
      SELECT EXISTS (
        SELECT 1
          FROM oxsteed_credit_holds h
          JOIN oxsteed_credit_accounts a ON a.id = NEW.debit_account_id
         WHERE h.id::TEXT = NEW.metadata->>'capturedHoldId'
           AND h.account_id = NEW.debit_account_id
           AND h.customer_id = a.customer_id
           AND h.amount_cents = NEW.amount_cents
           AND h.currency_code = NEW.currency_code
           AND h.partner_id = NEW.partner_id
           AND h.agreement_id = NEW.agreement_id
           AND h.status IN ('active', 'captured')
           AND (h.status = 'active' OR h.captured_transaction_id = NEW.id)
      ) INTO hold_capture_valid;
    ELSIF NEW.actor_type = 'system' THEN
      SELECT EXISTS (
        SELECT 1
          FROM oxsteed_credit_holds h
          JOIN oxsteed_credit_accounts a ON a.id = NEW.debit_account_id
         WHERE h.id::TEXT = NEW.metadata->>'capturedHoldId'
           AND h.account_id = NEW.debit_account_id
           AND h.customer_id = a.customer_id
           AND h.amount_cents = NEW.amount_cents
           AND h.currency_code = NEW.currency_code
           AND h.partner_id = NEW.partner_id
           AND h.agreement_id = NEW.agreement_id
           AND h.status IN ('active', 'captured')
           AND (h.status = 'active' OR h.captured_transaction_id = NEW.id)
      ) INTO hold_capture_valid;
    ELSE
      hold_capture_valid := FALSE;
    END IF;

    IF NEW.actor_type IN ('admin', 'system') AND NOT hold_capture_valid THEN
      RAISE EXCEPTION 'Non-customer OxSteed Credit purchases require a matching hold capture'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_purchase_actor_evidence() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_purchase_boundary(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_purchase_boundary() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  agreement_status VARCHAR(24);
  partner_status VARCHAR(24);
  restaurant_status VARCHAR(24);
  agreement_starts_at TIMESTAMPTZ;
  agreement_ends_at TIMESTAMPTZ;
BEGIN
  IF NEW.transaction_type <> 'purchase' THEN
    RETURN NEW;
  END IF;

  IF NULLIF(BTRIM(NEW.reference_id), '') IS NULL THEN
    RAISE EXCEPTION 'OxSteed Credit purchases require an order or reference id'
      USING ERRCODE = '23514';
  END IF;

  SELECT a.status, p.status, fr.status, a.starts_at, a.ends_at
    INTO agreement_status, partner_status, restaurant_status,
         agreement_starts_at, agreement_ends_at
    FROM oxsteed_credit_partner_agreements a
    JOIN oxsteed_credit_partners p ON p.id = a.partner_id
    LEFT JOIN food_restaurants fr ON fr.id = p.restaurant_id
   WHERE a.id = NEW.agreement_id
     AND a.partner_id = NEW.partner_id;

  IF NOT FOUND
     OR agreement_status <> 'active'
     OR partner_status <> 'active'
     OR (restaurant_status IS NOT NULL AND restaurant_status <> 'active')
     OR agreement_starts_at > NOW()
     OR (agreement_ends_at IS NOT NULL AND agreement_ends_at <= NOW()) THEN
    RAISE EXCEPTION 'OxSteed Credit purchases require an active partner agreement'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_purchase_boundary() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_purchase_reference(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_purchase_reference() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  customer_id UUID;
  restaurant_id BIGINT;
  order_customer_id UUID;
  order_restaurant_id BIGINT;
BEGIN
  IF TG_OP = 'INSERT' AND NEW.purchase_reference_evidence_legacy THEN
    RAISE EXCEPTION 'New OxSteed Credit purchases cannot use legacy order evidence'
      USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.purchase_reference_evidence_legacy
     AND NOT NEW.purchase_reference_evidence_legacy THEN
    RAISE EXCEPTION 'Legacy Credit purchase reference evidence cannot be cleared'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.transaction_type = 'purchase'
     AND NEW.reference_type = 'food_order'
     AND NOT NEW.purchase_reference_evidence_legacy THEN
    SELECT a.customer_id, p.restaurant_id
      INTO customer_id, restaurant_id
      FROM oxsteed_credit_accounts a
      JOIN oxsteed_credit_partners p ON p.id = NEW.partner_id
     WHERE a.id = NEW.debit_account_id
       AND a.account_type = 'customer_wallet';

    SELECT o.customer_id, o.restaurant_id
      INTO order_customer_id, order_restaurant_id
      FROM food_orders o
     WHERE o.id::TEXT = NEW.reference_id;

    IF order_customer_id IS NULL
       OR customer_id IS NULL
       OR order_customer_id IS DISTINCT FROM customer_id
       OR restaurant_id IS NULL
       OR order_restaurant_id IS DISTINCT FROM restaurant_id THEN
      RAISE EXCEPTION 'OxSteed Credit food-order purchases require matching order ownership'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_purchase_reference() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_purchase_reference_uniqueness(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_purchase_reference_uniqueness() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.purchase_reference_uniqueness_legacy THEN
    RAISE EXCEPTION 'New OxSteed Credit purchases cannot use legacy reference uniqueness evidence'
      USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'UPDATE'
     AND OLD.purchase_reference_uniqueness_legacy
     AND NOT NEW.purchase_reference_uniqueness_legacy THEN
    RAISE EXCEPTION 'Legacy Credit purchase uniqueness evidence cannot be cleared'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.status = 'posted'
     AND NEW.transaction_type = 'purchase'
     AND NEW.reference_type = 'food_order'
     AND NULLIF(BTRIM(NEW.reference_id), '') IS NOT NULL
     AND NOT NEW.purchase_reference_uniqueness_legacy
     AND EXISTS (
       SELECT 1
         FROM oxsteed_credit_transactions existing
        WHERE existing.id <> NEW.id
          AND existing.status = 'posted'
          AND existing.transaction_type = 'purchase'
          AND existing.reference_type = NEW.reference_type
          AND existing.reference_id = NEW.reference_id
     ) THEN
    RAISE EXCEPTION 'Each food order can have only one posted OxSteed Credit purchase'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_purchase_reference_uniqueness() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_refund_boundary(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_refund_boundary() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  purchase RECORD;
  refunded_cents BIGINT;
BEGIN
  IF NEW.transaction_type <> 'refund' OR NEW.status <> 'posted' THEN
    RETURN NEW;
  END IF;

  IF NEW.reference_type IS DISTINCT FROM 'oxsteed_credit_purchase'
     OR NULLIF(BTRIM(NEW.reference_id), '') IS NULL THEN
    RAISE EXCEPTION 'OxSteed Credit refunds require an original purchase reference'
      USING ERRCODE = '23514';
  END IF;

  -- Serialize refunds for one purchase so concurrent callers cannot both pass
  -- the cumulative cap before either one commits.
  PERFORM pg_advisory_xact_lock(476, hashtext(NEW.reference_id));

  SELECT p.id,
         p.debit_account_id,
         p.credit_account_id,
         p.amount_cents,
         p.currency_code,
         p.partner_id,
         p.agreement_id
    INTO purchase
    FROM oxsteed_credit_transactions p
   WHERE p.id::TEXT = NEW.reference_id
     AND p.transaction_type = 'purchase'
     AND p.status = 'posted'
   FOR SHARE;

  IF NOT FOUND
     OR NEW.debit_account_id IS DISTINCT FROM purchase.credit_account_id
     OR NEW.credit_account_id IS DISTINCT FROM purchase.debit_account_id
     OR NEW.amount_cents <= 0
     OR NEW.currency_code IS DISTINCT FROM purchase.currency_code
     OR NEW.partner_id IS DISTINCT FROM purchase.partner_id
     OR NEW.agreement_id IS DISTINCT FROM purchase.agreement_id THEN
    RAISE EXCEPTION 'OxSteed Credit refund does not match its original purchase'
      USING ERRCODE = '23514';
  END IF;

  SELECT COALESCE(SUM(r.amount_cents), 0)::BIGINT
    INTO refunded_cents
    FROM oxsteed_credit_transactions r
   WHERE r.transaction_type = 'refund'
     AND r.status = 'posted'
     AND r.reference_type = 'oxsteed_credit_purchase'
     AND r.reference_id = NEW.reference_id;

  IF refunded_cents + NEW.amount_cents > purchase.amount_cents THEN
    RAISE EXCEPTION 'OxSteed Credit refunds cannot exceed the original purchase'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_refund_boundary() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_reservation_total(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_reservation_total() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  account_id_to_check BIGINT;
  recorded_reserved BIGINT;
  expected_reserved NUMERIC;
BEGIN
  IF TG_TABLE_NAME = 'oxsteed_credit_accounts' THEN
    account_id_to_check := CASE WHEN TG_OP = 'DELETE' THEN OLD.id ELSE NEW.id END;
  ELSE
    account_id_to_check := CASE WHEN TG_OP = 'DELETE' THEN OLD.account_id ELSE NEW.account_id END;
  END IF;

  SELECT a.reserved_cents
    INTO recorded_reserved
    FROM oxsteed_credit_accounts a
   WHERE a.id = account_id_to_check
     AND a.account_type = 'customer_wallet';

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(SUM(h.amount_cents), 0)
       + COALESCE((SELECT SUM(r.amount_cents)
                     FROM oxsteed_credit_reservations r
                    WHERE r.account_id = account_id_to_check
                      AND r.status = 'active'), 0)
    INTO expected_reserved
    FROM oxsteed_credit_holds h
   WHERE h.account_id = account_id_to_check
     AND h.status = 'active';

  IF recorded_reserved::NUMERIC IS DISTINCT FROM expected_reserved THEN
    RAISE EXCEPTION 'OxSteed Credit reserved balance must equal active hold plus active reservation total'
      USING ERRCODE = '23514';
  END IF;

  RETURN NULL;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_reservation_total() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_restaurant_staff_evidence(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_restaurant_staff_evidence() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  actor_is_valid BOOLEAN;
BEGIN
  IF TG_OP = 'INSERT' AND NEW.restaurant_staff_evidence_legacy THEN
    RAISE EXCEPTION 'New restaurant-operated OxSteed Credit refunds cannot use legacy staff evidence'
      USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'UPDATE'
     AND OLD.restaurant_staff_evidence_legacy
     AND NOT NEW.restaurant_staff_evidence_legacy THEN
    RAISE EXCEPTION 'Legacy restaurant staff evidence cannot be cleared'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.transaction_type = 'refund'
     AND NEW.actor_type = 'restaurant_staff'
     AND NOT NEW.restaurant_staff_evidence_legacy THEN
    IF NEW.actor_user_id IS NULL OR NULLIF(BTRIM(NEW.reason), '') IS NULL THEN
      RAISE EXCEPTION 'Restaurant-operated OxSteed Credit refunds require an actor and reason'
        USING ERRCODE = '23514';
    END IF;

    SELECT EXISTS (
      SELECT 1
        FROM oxsteed_credit_partners p
        JOIN food_restaurants fr ON fr.id = p.restaurant_id
        LEFT JOIN businesses b ON b.id = p.business_id
        JOIN users u ON u.id = NEW.actor_user_id
       WHERE p.id = NEW.partner_id
         AND u.is_active = TRUE
         AND (
           b.user_id = u.id
           OR fr.owner_user_id = u.id
           OR EXISTS (
             SELECT 1
               FROM business_members bm
              WHERE bm.business_id = p.business_id
                AND bm.member_id = u.id
                AND bm.status = 'active'
           )
         )
    ) INTO actor_is_valid;

    IF NOT actor_is_valid THEN
      RAISE EXCEPTION 'Restaurant-operated OxSteed Credit refunds require an active merchant operator'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_restaurant_staff_evidence() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_settlement_approval(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_settlement_approval() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.status IN ('approved', 'paid')
     AND NOT EXISTS (
       SELECT 1
         FROM users
        WHERE id = NEW.approved_by
          AND role IN ('admin', 'super_admin')
     ) THEN
    RAISE EXCEPTION 'Approved OxSteed Credit settlements require an admin approval record'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_settlement_approval() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_settlement_creation_evidence(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_settlement_creation_evidence() RETURNS trigger
    LANGUAGE plpgsql
    AS $_$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NULLIF(BTRIM(NEW.creation_reason), '') IS NULL
       OR NULLIF(BTRIM(NEW.creation_request_hash), '') IS NULL
       OR NEW.creation_request_hash !~ '^[a-f0-9]{64}$' THEN
      RAISE EXCEPTION 'New OxSteed Credit settlements require creation evidence'
        USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.creation_reason IS DISTINCT FROM OLD.creation_reason
     OR NEW.creation_request_hash IS DISTINCT FROM OLD.creation_request_hash THEN
    RAISE EXCEPTION 'OxSteed Credit settlement creation evidence is immutable'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$_$;


ALTER FUNCTION public.validate_oxsteed_credit_settlement_creation_evidence() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_settlement_immutability(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_settlement_immutability() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND (NEW.partner_id IS DISTINCT FROM OLD.partner_id
       OR NEW.agreement_id IS DISTINCT FROM OLD.agreement_id
       OR NEW.currency_code IS DISTINCT FROM OLD.currency_code
       OR NEW.period_start IS DISTINCT FROM OLD.period_start
       OR NEW.period_end IS DISTINCT FROM OLD.period_end
       OR NEW.gross_cents IS DISTINCT FROM OLD.gross_cents
       OR NEW.refund_cents IS DISTINCT FROM OLD.refund_cents
       OR NEW.fee_cents IS DISTINCT FROM OLD.fee_cents
       OR NEW.net_cents IS DISTINCT FROM OLD.net_cents
       OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
       OR NEW.created_by IS DISTINCT FROM OLD.created_by
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.cycle_id IS DISTINCT FROM OLD.cycle_id
       OR NEW.value_date IS DISTINCT FROM OLD.value_date
       OR NEW.settlement_date IS DISTINCT FROM OLD.settlement_date) THEN
    RAISE EXCEPTION 'OxSteed Credit settlement snapshot fields are immutable'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.status IN ('approved', 'paid') AND NEW.approved_by IS NULL THEN
    RAISE EXCEPTION 'An approved or paid OxSteed Credit settlement requires approval evidence'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_settlement_immutability() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_settlement_integrity(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_settlement_integrity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  agreement_partner_id BIGINT;
  agreement_currency CHAR(3);
  agreement_status VARCHAR(24);
  agreement_starts_at TIMESTAMPTZ;
  agreement_ends_at TIMESTAMPTZ;
BEGIN
  SELECT a.partner_id,
         p.settlement_currency_code,
         a.status,
         a.starts_at,
         a.ends_at
    INTO agreement_partner_id,
         agreement_currency,
         agreement_status,
         agreement_starts_at,
         agreement_ends_at
    FROM oxsteed_credit_partner_agreements a
    JOIN oxsteed_credit_partners p ON p.id = a.partner_id
   WHERE a.id = NEW.agreement_id;

  IF agreement_partner_id IS NULL
     OR agreement_partner_id IS DISTINCT FROM NEW.partner_id
     OR agreement_currency IS DISTINCT FROM NEW.currency_code THEN
    RAISE EXCEPTION 'OxSteed Credit settlement does not match its partner agreement'
      USING ERRCODE = '23514';
  END IF;

  IF agreement_status NOT IN ('active', 'suspended', 'expired') THEN
    RAISE EXCEPTION 'OxSteed Credit settlement requires a settlement-capable agreement'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.period_start < agreement_starts_at
     OR (agreement_ends_at IS NOT NULL AND NEW.period_end > agreement_ends_at) THEN
    RAISE EXCEPTION 'OxSteed Credit settlement period must fall within its agreement dates'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_settlement_integrity() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_settlement_overlap(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_settlement_overlap() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.status <> 'voided' THEN
    PERFORM pg_advisory_xact_lock(
      hashtextextended(
        CONCAT('oxsteed-credit-settlement-period:', NEW.partner_id, ':', NEW.agreement_id),
        0
      )
    );

    IF EXISTS (
      SELECT 1
        FROM oxsteed_credit_settlements existing
       WHERE existing.partner_id = NEW.partner_id
         AND existing.agreement_id = NEW.agreement_id
         AND existing.status <> 'voided'
         AND existing.id IS DISTINCT FROM NEW.id
         AND existing.period_start < NEW.period_end
         AND existing.period_end > NEW.period_start
    ) THEN
      RAISE EXCEPTION 'OxSteed Credit settlement period overlaps an existing non-voided settlement'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_settlement_overlap() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_settlement_payment_evidence(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_settlement_payment_evidence() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  matching_transaction_count INTEGER;
  new_net_cents BIGINT;
BEGIN
  IF TG_TABLE_NAME = 'oxsteed_credit_settlements' THEN
    IF NEW.status = 'paid' AND COALESCE(NULLIF(to_jsonb(NEW)->>'net_cents', '')::BIGINT, 0) > 0 THEN
      new_net_cents := NULLIF(to_jsonb(NEW)->>'net_cents', '')::BIGINT;
      SELECT COUNT(*)::INTEGER
        INTO matching_transaction_count
        FROM oxsteed_credit_transactions t
       WHERE t.transaction_type = 'settlement'
         AND t.status = 'posted'
         AND t.partner_id = NEW.partner_id
         AND t.agreement_id = NEW.agreement_id
         AND t.amount_cents = new_net_cents
         AND t.currency_code = NEW.currency_code
         AND t.reference_type = 'credit_settlement'
         AND t.reference_id = NEW.id::TEXT
         AND t.metadata->>'paymentReference' = NEW.payment_reference;

      IF matching_transaction_count <> 1 THEN
        RAISE EXCEPTION 'A paid OxSteed Credit settlement requires one matching journal payment'
          USING ERRCODE = '23514';
      END IF;
    END IF;
  ELSIF TG_TABLE_NAME = 'oxsteed_credit_transactions' THEN
    IF NEW.transaction_type = 'settlement'
       AND NEW.status = 'posted'
       AND NEW.reference_type = 'credit_settlement'
       AND EXISTS (
         SELECT 1
           FROM oxsteed_credit_settlements s
          WHERE s.id::TEXT = NEW.reference_id
            AND s.status = 'paid'
            AND (s.net_cents <> NEW.amount_cents
              OR s.currency_code IS DISTINCT FROM NEW.currency_code
              OR s.partner_id IS DISTINCT FROM NEW.partner_id
              OR s.agreement_id IS DISTINCT FROM NEW.agreement_id
              OR s.payment_reference IS DISTINCT FROM NEW.metadata->>'paymentReference')
       ) THEN
      RAISE EXCEPTION 'Credit settlement journal evidence does not match the paid settlement'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NULL;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_settlement_payment_evidence() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_settlement_reference(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_settlement_reference() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  settlement RECORD;
BEGIN
  IF NEW.transaction_type <> 'settlement' THEN
    RETURN NEW;
  END IF;

  IF NEW.reference_type IS DISTINCT FROM 'credit_settlement'
     OR NULLIF(BTRIM(NEW.reference_id), '') IS NULL THEN
    RAISE EXCEPTION 'OxSteed Credit settlement transactions require a settlement reference'
      USING ERRCODE = '23514';
  END IF;

  SELECT s.id, s.status, s.partner_id, s.agreement_id, s.net_cents, s.currency_code
    INTO settlement
    FROM oxsteed_credit_settlements s
   WHERE s.id::TEXT = NEW.reference_id
   LIMIT 1;

  IF NOT FOUND
     OR settlement.status NOT IN ('approved', 'paid')
     OR settlement.partner_id IS DISTINCT FROM NEW.partner_id
     OR settlement.agreement_id IS DISTINCT FROM NEW.agreement_id
     OR settlement.net_cents IS DISTINCT FROM NEW.amount_cents
     OR settlement.currency_code IS DISTINCT FROM NEW.currency_code THEN
    RAISE EXCEPTION 'OxSteed Credit settlement transactions require a matching approved settlement snapshot'
      USING ERRCODE = '23514';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended(CONCAT('oxsteed-credit-settlement-reference:', NEW.reference_id), 0)
  );

  IF EXISTS (
    SELECT 1
      FROM oxsteed_credit_transactions existing
     WHERE existing.transaction_type = 'settlement'
       AND existing.status = 'posted'
       AND existing.reference_type = NEW.reference_type
       AND existing.reference_id = NEW.reference_id
       AND existing.id IS DISTINCT FROM NEW.id
  ) THEN
    RAISE EXCEPTION 'An OxSteed Credit settlement snapshot already has a posted journal payment'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_settlement_reference() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_settlement_reversal(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_settlement_reversal() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  settlement_row RECORD;
  transaction_row RECORD;
BEGIN
  SELECT * INTO settlement_row
    FROM oxsteed_credit_settlements
   WHERE id = NEW.settlement_id;
  IF settlement_row.id IS NULL
     OR settlement_row.status NOT IN ('paid', 'reversed') THEN
    RAISE EXCEPTION 'Settlement reversal requires a paid settlement'
      USING ERRCODE = '23514';
  END IF;

  SELECT * INTO transaction_row
    FROM oxsteed_credit_transactions
   WHERE id = NEW.transaction_id;
  IF transaction_row.id IS NULL
     OR transaction_row.status <> 'posted'
     OR transaction_row.transaction_type <> 'settlement_reversal'
     OR transaction_row.amount_cents <> settlement_row.net_cents
     OR transaction_row.currency_code <> settlement_row.currency_code
     OR transaction_row.partner_id <> settlement_row.partner_id
     OR transaction_row.agreement_id <> settlement_row.agreement_id
     OR transaction_row.reference_type <> 'credit_settlement'
     OR transaction_row.reference_id <> NEW.settlement_id::text THEN
    RAISE EXCEPTION 'Settlement reversal evidence does not match its compensating transaction'
      USING ERRCODE = '23514';
  END IF;

  IF NULLIF(BTRIM(NEW.recovery_reference), '') IS NULL
     OR NULLIF(BTRIM(NEW.reason), '') IS NULL THEN
    RAISE EXCEPTION 'Settlement reversal requires recovery evidence and a reason'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_settlement_reversal() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_settlement_state(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_settlement_state() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (
      (OLD.status = 'pending' AND NEW.status IN ('approved', 'disputed', 'voided'))
      OR (OLD.status = 'approved' AND NEW.status IN ('paid', 'disputed', 'voided'))
      OR (OLD.status = 'paid' AND NEW.status IN ('disputed', 'reversed'))
      OR (OLD.status = 'disputed' AND NEW.status IN ('approved', 'voided'))
    ) THEN
      RAISE EXCEPTION 'Invalid OxSteed Credit settlement status transition' USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.status = 'reversed'
     AND NOT EXISTS (SELECT 1 FROM oxsteed_credit_settlement_reversals WHERE settlement_id = NEW.id) THEN
    RAISE EXCEPTION 'A reversed OxSteed Credit settlement requires reversal evidence' USING ERRCODE = '23514';
  END IF;
  IF NEW.status = 'paid' THEN
    IF NEW.net_cents > 0 AND NULLIF(BTRIM(NEW.payment_reference), '') IS NULL THEN
      RAISE EXCEPTION 'A non-zero OxSteed Credit settlement requires a payment reference' USING ERRCODE = '23514';
    END IF;
    IF NEW.paid_at IS NULL THEN
      RAISE EXCEPTION 'A paid OxSteed Credit settlement requires a paid timestamp' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_settlement_state() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_spend_account_state(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_spend_account_state() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.transaction_type NOT IN ('purchase', 'transfer') THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1
      FROM oxsteed_credit_accounts a
     WHERE a.id IN (NEW.debit_account_id, NEW.credit_account_id)
       AND a.account_type = 'customer_wallet'
       AND a.status IS DISTINCT FROM 'active'
  ) THEN
    RAISE EXCEPTION 'OxSteed Credit spending requires active customer wallets'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_spend_account_state() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_transaction_accounts(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_transaction_accounts() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  debit_currency CHAR(3);
  credit_currency CHAR(3);
  agreement_partner_id BIGINT;
BEGIN
  SELECT currency_code INTO debit_currency
    FROM oxsteed_credit_accounts
   WHERE id = NEW.debit_account_id;
  SELECT currency_code INTO credit_currency
    FROM oxsteed_credit_accounts
   WHERE id = NEW.credit_account_id;

  IF debit_currency IS DISTINCT FROM NEW.currency_code
     OR credit_currency IS DISTINCT FROM NEW.currency_code THEN
    RAISE EXCEPTION 'OxSteed Credit transaction accounts must share the transaction currency'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.transaction_type = 'purchase'
     AND (NEW.partner_id IS NULL OR NEW.agreement_id IS NULL) THEN
    RAISE EXCEPTION 'OxSteed Credit purchases require a partner and agreement'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.agreement_id IS NOT NULL THEN
    SELECT partner_id INTO agreement_partner_id
      FROM oxsteed_credit_partner_agreements
     WHERE id = NEW.agreement_id;
    IF agreement_partner_id IS NULL OR NEW.partner_id IS DISTINCT FROM agreement_partner_id THEN
      RAISE EXCEPTION 'OxSteed Credit transaction partner does not match its agreement'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_transaction_accounts() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_transaction_actor_identity(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_transaction_actor_identity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  actor_is_valid BOOLEAN;
BEGIN
  IF NEW.actor_type = 'admin' THEN
    SELECT EXISTS (
      SELECT 1
        FROM users
       WHERE id = NEW.actor_user_id
         AND is_active = TRUE
         AND role IN ('admin', 'super_admin')
    ) INTO actor_is_valid;
  ELSIF NEW.actor_type IN ('user', 'customer') THEN
    SELECT EXISTS (
      SELECT 1
        FROM users
       WHERE id = NEW.actor_user_id
         AND is_active = TRUE
         AND role IN ('customer','helper','helper_pro','broker')
    ) INTO actor_is_valid;
  ELSE
    RETURN NEW;
  END IF;

  IF NOT actor_is_valid THEN
    RAISE EXCEPTION 'OxSteed Credit transaction actor does not match an active user role'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_transaction_actor_identity() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_transaction_actor_owner(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_transaction_actor_owner() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  wallet_owner UUID;
BEGIN
  IF TG_OP = 'INSERT' AND NEW.actor_owner_evidence_legacy THEN
    RAISE EXCEPTION 'New OxSteed Credit transactions cannot use legacy actor-owner evidence'
      USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.actor_owner_evidence_legacy
     AND NOT NEW.actor_owner_evidence_legacy THEN
    RAISE EXCEPTION 'Legacy Credit transaction actor-owner evidence cannot be cleared'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.actor_type IN ('user', 'customer')
     AND NOT NEW.actor_owner_evidence_legacy THEN
    SELECT a.customer_id
      INTO wallet_owner
      FROM oxsteed_credit_accounts a
     WHERE a.id = NEW.debit_account_id
       AND a.account_type = 'customer_wallet';

    IF wallet_owner IS NULL OR NEW.actor_user_id IS DISTINCT FROM wallet_owner THEN
      RAISE EXCEPTION 'Customer Credit transaction actor must own the debited wallet'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_transaction_actor_owner() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_transaction_currency(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_transaction_currency() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  agreement_currency CHAR(3);
BEGIN
  IF NEW.agreement_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT p.settlement_currency_code
    INTO agreement_currency
    FROM oxsteed_credit_partner_agreements a
    JOIN oxsteed_credit_partners p ON p.id = a.partner_id
   WHERE a.id = NEW.agreement_id;

  IF agreement_currency IS NULL
     OR agreement_currency IS DISTINCT FROM NEW.currency_code THEN
    RAISE EXCEPTION 'OxSteed Credit transaction currency does not match its agreement'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_transaction_currency() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_transaction_customer_owner(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_transaction_customer_owner() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM oxsteed_credit_accounts a
      LEFT JOIN users owner ON owner.id = a.customer_id
     WHERE a.id IN (NEW.debit_account_id, NEW.credit_account_id)
       AND a.account_type = 'customer_wallet'
       AND (owner.id IS NULL OR owner.role NOT IN ('customer', 'helper', 'helper_pro', 'broker'))
  ) THEN
    RAISE EXCEPTION 'OxSteed Credit ledger movements require eligible wallet owners'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_transaction_customer_owner() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_transaction_entries(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_transaction_entries() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  transaction_amount BIGINT;
  transaction_debit_account BIGINT;
  transaction_credit_account BIGINT;
  entry_count INTEGER;
BEGIN
  SELECT amount_cents, debit_account_id, credit_account_id
    INTO transaction_amount, transaction_debit_account, transaction_credit_account
    FROM oxsteed_credit_transactions
   WHERE id = NEW.transaction_id;

  SELECT COUNT(*)::INTEGER INTO entry_count
    FROM oxsteed_credit_transaction_entries
   WHERE transaction_id = NEW.transaction_id;

  IF entry_count <> 2
     OR NOT EXISTS (
       SELECT 1 FROM oxsteed_credit_transaction_entries
        WHERE transaction_id = NEW.transaction_id
          AND account_id = transaction_debit_account
          AND entry_side = 'debit'
          AND amount_cents = transaction_amount
     )
     OR NOT EXISTS (
       SELECT 1 FROM oxsteed_credit_transaction_entries
        WHERE transaction_id = NEW.transaction_id
          AND account_id = transaction_credit_account
          AND entry_side = 'credit'
          AND amount_cents = transaction_amount
     ) THEN
    RAISE EXCEPTION 'OxSteed Credit transaction must have one matching debit and credit entry'
      USING ERRCODE = '23514';
  END IF;

  RETURN NULL;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_transaction_entries() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_transaction_partner_account(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_transaction_partner_account() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  debit_partner_id BIGINT;
  credit_partner_id BIGINT;
  agreement_partner_id BIGINT;
BEGIN
  SELECT partner_id INTO debit_partner_id
    FROM oxsteed_credit_accounts
   WHERE id = NEW.debit_account_id;
  SELECT partner_id INTO credit_partner_id
    FROM oxsteed_credit_accounts
   WHERE id = NEW.credit_account_id;

  IF NEW.transaction_type IN ('purchase', 'refund', 'settlement', 'settlement_reversal') THEN
    IF NEW.partner_id IS NULL OR NEW.agreement_id IS NULL THEN
      RAISE EXCEPTION 'OxSteed Credit restaurant movements require a partner and agreement'
        USING ERRCODE = '23514';
    END IF;

    SELECT partner_id INTO agreement_partner_id
      FROM oxsteed_credit_partner_agreements
     WHERE id = NEW.agreement_id;

    IF agreement_partner_id IS NULL OR agreement_partner_id IS DISTINCT FROM NEW.partner_id THEN
      RAISE EXCEPTION 'OxSteed Credit movement partner does not match its agreement'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.transaction_type = 'purchase'
     AND credit_partner_id IS DISTINCT FROM NEW.partner_id THEN
    RAISE EXCEPTION 'OxSteed Credit purchase payable account does not match its partner'
      USING ERRCODE = '23514';
  ELSIF NEW.transaction_type = 'settlement'
     AND debit_partner_id IS DISTINCT FROM NEW.partner_id THEN
    RAISE EXCEPTION 'OxSteed Credit settlement payable account does not match its partner'
      USING ERRCODE = '23514';
  ELSIF NEW.transaction_type = 'refund'
     AND debit_partner_id IS DISTINCT FROM NEW.partner_id THEN
    RAISE EXCEPTION 'OxSteed Credit refund payable account does not match its partner'
      USING ERRCODE = '23514';
  ELSIF NEW.transaction_type = 'settlement_reversal'
     AND credit_partner_id IS DISTINCT FROM NEW.partner_id THEN
    RAISE EXCEPTION 'OxSteed Credit settlement reversal payable account does not match its partner'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_transaction_partner_account() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_transaction_status(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_transaction_status() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.status = 'posted' AND NEW.posted_at IS NULL THEN
    RAISE EXCEPTION 'A posted OxSteed Credit transaction requires a posted timestamp'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.status = 'reversed' AND NEW.reversed_at IS NULL THEN
    RAISE EXCEPTION 'A reversed OxSteed Credit transaction requires a reversed timestamp'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.status IN ('pending', 'voided')
     AND (NEW.posted_at IS NOT NULL OR NEW.reversed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'A pending or voided OxSteed Credit transaction cannot carry posting evidence'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_transaction_status() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_transaction_types(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_transaction_types() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  debit_type VARCHAR(32);
  credit_type VARCHAR(32);
  debit_restaurant_id BIGINT;
  credit_restaurant_id BIGINT;
  debit_partner_id BIGINT;
  credit_partner_id BIGINT;
  linked_partner_restaurant_id BIGINT;
  expected_direction_valid BOOLEAN := TRUE;
BEGIN
  SELECT account_type, partner_id INTO debit_type, debit_partner_id FROM oxsteed_credit_accounts WHERE id = NEW.debit_account_id;
  SELECT account_type, partner_id INTO credit_type, credit_partner_id FROM oxsteed_credit_accounts WHERE id = NEW.credit_account_id;

  IF NEW.transaction_type = 'load' THEN
    expected_direction_valid := debit_type = 'platform_treasury' AND credit_type = 'customer_wallet' AND NEW.partner_id IS NULL AND NEW.agreement_id IS NULL;
  ELSIF NEW.transaction_type = 'purchase' THEN
    expected_direction_valid := debit_type = 'customer_wallet' AND credit_type = 'partner_payable';
  ELSIF NEW.transaction_type = 'refund' THEN
    expected_direction_valid := debit_type = 'partner_payable' AND credit_type = 'customer_wallet';
  ELSIF NEW.transaction_type = 'transfer' THEN
    expected_direction_valid := debit_type = 'customer_wallet' AND credit_type = 'customer_wallet' AND NEW.partner_id IS NULL AND NEW.agreement_id IS NULL;
  ELSIF NEW.transaction_type = 'settlement' THEN
    expected_direction_valid := debit_type = 'partner_payable' AND credit_type = 'platform_treasury' AND NEW.partner_id IS NOT NULL AND NEW.agreement_id IS NOT NULL;
  ELSIF NEW.transaction_type = 'settlement_reversal' THEN
    expected_direction_valid := debit_type = 'platform_treasury' AND credit_type = 'partner_payable' AND NEW.partner_id IS NOT NULL AND NEW.agreement_id IS NOT NULL;
  ELSIF NEW.transaction_type = 'cash_out' THEN
    expected_direction_valid := credit_type = 'platform_treasury' AND NEW.agreement_id IS NULL AND (
      (debit_type = 'customer_wallet' AND NEW.partner_id IS NULL)
      OR (debit_type = 'partner_payable' AND NEW.partner_id IS NOT NULL AND debit_partner_id = NEW.partner_id)
    );
  ELSIF NEW.transaction_type = 'cash_out_reversal' THEN
    expected_direction_valid := debit_type = 'platform_treasury' AND credit_type = 'customer_wallet' AND NEW.partner_id IS NULL AND NEW.agreement_id IS NULL;
  ELSIF NEW.transaction_type = 'fee' THEN
    expected_direction_valid := debit_type = 'partner_payable' AND credit_type = 'platform_revenue'
      AND NEW.partner_id IS NOT NULL AND debit_partner_id = NEW.partner_id AND NEW.agreement_id IS NULL;
  ELSIF NEW.transaction_type = 'escheatment' THEN
    expected_direction_valid := debit_type IN ('customer_wallet', 'partner_payable') AND credit_type = 'unclaimed_property'
      AND NEW.agreement_id IS NULL
      AND (debit_type = 'customer_wallet' OR debit_partner_id = NEW.partner_id);
  ELSIF NEW.transaction_type = 'escheat_reclaim' THEN
    expected_direction_valid := debit_type = 'unclaimed_property' AND credit_type IN ('customer_wallet', 'partner_payable')
      AND NEW.agreement_id IS NULL
      AND (credit_type = 'customer_wallet' OR credit_partner_id = NEW.partner_id);
  ELSIF NEW.transaction_type = 'escheat_remittance' THEN
    expected_direction_valid := debit_type = 'unclaimed_property' AND credit_type = 'platform_treasury'
      AND NEW.partner_id IS NULL AND NEW.agreement_id IS NULL;
  ELSIF NEW.transaction_type = 'sub_bank_load' THEN
    SELECT restaurant_id INTO credit_restaurant_id FROM oxsteed_credit_accounts WHERE id = NEW.credit_account_id;
    SELECT restaurant_id INTO linked_partner_restaurant_id FROM oxsteed_credit_partners WHERE id = NEW.partner_id;
    expected_direction_valid := (debit_type = 'platform_treasury' OR debit_type = 'customer_wallet')
      AND credit_type = 'restaurant_sub_bank' AND NEW.agreement_id IS NULL
      AND (NEW.partner_id IS NULL OR linked_partner_restaurant_id IS NOT DISTINCT FROM credit_restaurant_id);
  ELSIF NEW.transaction_type = 'sub_bank_redemption' THEN
    SELECT restaurant_id INTO debit_restaurant_id FROM oxsteed_credit_accounts WHERE id = NEW.debit_account_id;
    SELECT restaurant_id INTO linked_partner_restaurant_id FROM oxsteed_credit_partners WHERE id = NEW.partner_id;
    expected_direction_valid := debit_type = 'restaurant_sub_bank' AND credit_type = 'partner_payable'
      AND NEW.partner_id IS NOT NULL AND NEW.agreement_id IS NULL
      AND credit_partner_id IS NOT DISTINCT FROM NEW.partner_id
      AND linked_partner_restaurant_id IS NOT DISTINCT FROM debit_restaurant_id;
  ELSIF NEW.transaction_type = 'sub_bank_refund' THEN
    SELECT restaurant_id INTO credit_restaurant_id FROM oxsteed_credit_accounts WHERE id = NEW.credit_account_id;
    SELECT restaurant_id INTO linked_partner_restaurant_id FROM oxsteed_credit_partners WHERE id = NEW.partner_id;
    expected_direction_valid := debit_type = 'partner_payable' AND credit_type = 'restaurant_sub_bank'
      AND NEW.partner_id IS NOT NULL AND NEW.agreement_id IS NULL
      AND debit_partner_id IS NOT DISTINCT FROM NEW.partner_id
      AND linked_partner_restaurant_id IS NOT DISTINCT FROM credit_restaurant_id;
  ELSIF NEW.transaction_type = 'sub_bank_opening_balance' THEN
    SELECT restaurant_id INTO credit_restaurant_id FROM oxsteed_credit_accounts WHERE id = NEW.credit_account_id;
    SELECT restaurant_id INTO linked_partner_restaurant_id FROM oxsteed_credit_partners WHERE id = NEW.partner_id;
    expected_direction_valid := debit_type = 'platform_treasury' AND credit_type = 'restaurant_sub_bank'
      AND NEW.agreement_id IS NULL
      AND (NEW.partner_id IS NULL OR linked_partner_restaurant_id IS NOT DISTINCT FROM credit_restaurant_id);
  ELSIF NEW.transaction_type = 'sub_bank_load_reversal' THEN
    SELECT restaurant_id INTO debit_restaurant_id FROM oxsteed_credit_accounts WHERE id = NEW.debit_account_id;
    SELECT restaurant_id INTO linked_partner_restaurant_id FROM oxsteed_credit_partners WHERE id = NEW.partner_id;
    expected_direction_valid := debit_type = 'restaurant_sub_bank'
      AND credit_type = 'platform_treasury' AND NEW.agreement_id IS NULL
      AND (NEW.partner_id IS NULL OR linked_partner_restaurant_id IS NOT DISTINCT FROM debit_restaurant_id);
  ELSIF NEW.transaction_type IN ('withdrawal_fee', 'transfer_fee') THEN
    expected_direction_valid := debit_type = 'customer_wallet' AND credit_type = 'platform_revenue' AND NEW.partner_id IS NULL AND NEW.agreement_id IS NULL;
  ELSIF NEW.transaction_type = 'sub_bank_conversion' THEN
    expected_direction_valid := debit_type = 'restaurant_sub_bank' AND credit_type = 'customer_wallet' AND NEW.partner_id IS NULL AND NEW.agreement_id IS NULL;
  ELSIF NEW.transaction_type = 'sub_bank_payout_reversal' THEN
    expected_direction_valid := debit_type = 'platform_treasury'
      AND credit_type = 'restaurant_sub_bank' AND NEW.partner_id IS NULL AND NEW.agreement_id IS NULL;
  ELSIF NEW.transaction_type = 'sub_bank_payout' THEN
    expected_direction_valid := debit_type = 'restaurant_sub_bank' AND credit_type = 'platform_treasury' AND NEW.partner_id IS NULL AND NEW.agreement_id IS NULL;
  ELSIF NEW.transaction_type = 'bonus_topup' THEN
    expected_direction_valid := debit_type = 'platform_treasury'
      AND credit_type IN ('partner_payable', 'restaurant_sub_bank')
      AND NEW.agreement_id IS NULL
      AND (credit_type <> 'partner_payable'
        OR (NEW.partner_id IS NOT NULL AND credit_partner_id = NEW.partner_id));
  ELSIF NEW.transaction_type = 'bonus_topup_reversal' THEN
    expected_direction_valid := credit_type = 'platform_treasury'
      AND debit_type IN ('partner_payable', 'restaurant_sub_bank')
      AND NEW.agreement_id IS NULL
      AND (debit_type <> 'partner_payable'
        OR (NEW.partner_id IS NOT NULL AND debit_partner_id = NEW.partner_id));
  ELSIF NEW.transaction_type = 'station_float_draw' THEN
    -- Slice E: float inventory is collateralized credit, not a wallet
    -- load. Treasury debits, the float liability credits.
    expected_direction_valid := debit_type = 'platform_treasury'
      AND credit_type = 'station_float_liability'
      AND NEW.partner_id IS NULL AND NEW.agreement_id IS NULL;
  ELSIF NEW.transaction_type = 'station_float_repay' THEN
    expected_direction_valid := debit_type = 'station_float_liability'
      AND credit_type = 'platform_treasury'
      AND NEW.partner_id IS NULL AND NEW.agreement_id IS NULL;
  END IF;

  IF NOT expected_direction_valid THEN
    RAISE EXCEPTION 'OxSteed Credit transaction account direction is invalid for its type' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_transaction_types() OWNER TO baseline_fixture_owner;

--
-- Name: validate_oxsteed_credit_user_role_change(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_oxsteed_credit_user_role_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  has_credit_history BOOLEAN;
BEGIN
  IF OLD.role IN ('customer', 'helper', 'helper_pro', 'broker')
     AND NEW.role IS DISTINCT FROM OLD.role
     AND NEW.role NOT IN ('customer', 'helper', 'helper_pro', 'broker') THEN
    SELECT EXISTS (
      SELECT 1
        FROM oxsteed_credit_accounts a
       WHERE a.account_type = 'customer_wallet'
         AND a.customer_id = OLD.id
         AND (
           a.balance_cents <> 0
           OR a.reserved_cents <> 0
           OR EXISTS (
             SELECT 1 FROM oxsteed_credit_transaction_entries e
              WHERE e.account_id = a.id
           )
           OR EXISTS (
             SELECT 1 FROM oxsteed_credit_transactions t
              WHERE t.debit_account_id = a.id OR t.credit_account_id = a.id
           )
           OR EXISTS (
             SELECT 1 FROM oxsteed_credit_holds h
              WHERE h.account_id = a.id
           )
         )
    ) INTO has_credit_history;

    IF has_credit_history THEN
      RAISE EXCEPTION 'A user with OxSteed Credit history must keep an eligible wallet role'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_oxsteed_credit_user_role_change() OWNER TO baseline_fixture_owner;

--
-- Name: validate_restaurant_location_membership_tenant(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_restaurant_location_membership_tenant() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM food_restaurants fr
      JOIN business_members bm ON bm.business_id = fr.business_id
     WHERE fr.id = NEW.restaurant_id
       AND bm.id = NEW.membership_id
       AND bm.member_id IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'restaurant location membership crosses a business tenant';
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_restaurant_location_membership_tenant() OWNER TO baseline_fixture_owner;

--
-- Name: validate_review_eligibility(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_review_eligibility() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  -- Check if reviewer actually purchased the product
  -- helper_id is the reviewer column in product_reviews (per migration 126)
  IF NOT EXISTS(
    SELECT 1 FROM marketplace_orders mo
    JOIN marketplace_order_items moi ON mo.id = moi.order_id
    WHERE moi.product_id = NEW.product_id
    AND mo.customer_id = NEW.helper_id
    AND mo.status = 'completed'
    AND mo.created_at < NOW() - INTERVAL '1 day' -- Prevent immediate review
  ) THEN
    RAISE EXCEPTION 'Only verified purchasers can review products';
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_review_eligibility() OWNER TO baseline_fixture_owner;

--
-- Name: validate_service_area_location(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.validate_service_area_location() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  -- If service area changed, reset verification
  IF (NEW.service_lat IS DISTINCT FROM OLD.service_lat OR
      NEW.service_lng IS DISTINCT FROM OLD.service_lng) THEN
    NEW.service_area_verified = FALSE;
    NEW.service_area_verified_at = NULL;
  END IF;
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.validate_service_area_location() OWNER TO baseline_fixture_owner;

--
-- Name: verify_admin_audit_hash_chain(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.verify_admin_audit_hash_chain() RETURNS TABLE(valid boolean, checked_count bigint, broken_count bigint, first_broken_id text, first_broken_sequence bigint)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  WITH ordered AS (
    SELECT
      a.*,
      ROW_NUMBER() OVER (ORDER BY a.created_at ASC, a.id ASC) AS sequence_number,
      LAG(a.entry_hash) OVER (ORDER BY a.created_at ASC, a.id ASC) AS expected_previous_hash,
      TO_JSONB(a) AS audit_payload
    FROM admin_audit_log a
  ), checks AS (
    SELECT
      id,
      sequence_number,
      previous_hash,
      expected_previous_hash,
      entry_hash,
      -- Rows sealed after this migration: payload includes target_bigint.
      ENCODE(
        DIGEST(
          COALESCE(expected_previous_hash, '') || ':' || id::TEXT || ':' ||
          COALESCE(created_at, CURRENT_TIMESTAMP)::TEXT || ':' ||
          (audit_payload - 'previous_hash' - 'entry_hash' - 'admin_id')::TEXT,
          'sha256'
        ),
        'hex'
      ) AS expected_entry_hash,
      -- Rows sealed before this migration: target_bigint did not exist yet.
      ENCODE(
        DIGEST(
          COALESCE(expected_previous_hash, '') || ':' || id::TEXT || ':' ||
          COALESCE(created_at, CURRENT_TIMESTAMP)::TEXT || ':' ||
          (audit_payload - 'previous_hash' - 'entry_hash' - 'target_bigint' - 'admin_id')::TEXT,
          'sha256'
        ),
        'hex'
      ) AS expected_entry_hash_pre_bigint,
      -- Rows sealed before migration 591: target_key did not exist yet
      -- (target_bigint did not either).
      ENCODE(
        DIGEST(
          COALESCE(expected_previous_hash, '') || ':' || id::TEXT || ':' ||
          COALESCE(created_at, CURRENT_TIMESTAMP)::TEXT || ':' ||
          (audit_payload - 'previous_hash' - 'entry_hash' - 'target_key' - 'admin_id')::TEXT,
          'sha256'
        ),
        'hex'
      ) AS expected_entry_hash_pre_591,
      -- Rows sealed before migration 591: neither target_key nor
      -- target_bigint existed yet.
      ENCODE(
        DIGEST(
          COALESCE(expected_previous_hash, '') || ':' || id::TEXT || ':' ||
          COALESCE(created_at, CURRENT_TIMESTAMP)::TEXT || ':' ||
          (audit_payload - 'previous_hash' - 'entry_hash' - 'target_key' - 'target_bigint' - 'admin_id')::TEXT,
          'sha256'
        ),
        'hex'
      ) AS expected_entry_hash_pre_591_bigint
    FROM ordered
  ), broken AS (
    SELECT *
    FROM checks
    WHERE previous_hash IS DISTINCT FROM expected_previous_hash
       OR (entry_hash IS DISTINCT FROM expected_entry_hash
           AND entry_hash IS DISTINCT FROM expected_entry_hash_pre_bigint
           AND entry_hash IS DISTINCT FROM expected_entry_hash_pre_591
           AND entry_hash IS DISTINCT FROM expected_entry_hash_pre_591_bigint)
  )
  SELECT
    COUNT(*) = 0 AS valid,
    (SELECT COUNT(*) FROM checks) AS checked_count,
    COUNT(*) AS broken_count,
    (ARRAY_AGG(id::TEXT ORDER BY sequence_number))[1] AS first_broken_id,
    (ARRAY_AGG(sequence_number ORDER BY sequence_number))[1] AS first_broken_sequence
  FROM broken;
$$;


ALTER FUNCTION public.verify_admin_audit_hash_chain() OWNER TO baseline_fixture_owner;

--
-- Name: verify_cart_total(uuid); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.verify_cart_total(p_cart_id uuid) RETURNS TABLE(is_valid boolean, stored_total bigint, calculated_total bigint, variance_cents bigint)
    LANGUAGE plpgsql
    AS $_$
DECLARE
  v_stored_total BIGINT;
  v_calculated_total BIGINT;
BEGIN
  -- Get stored total
  SELECT total_cents INTO v_stored_total
  FROM shopping_carts WHERE id = p_cart_id;

  -- Calculate actual total from items
  SELECT COALESCE(SUM(price_cents * quantity), 0) INTO v_calculated_total
  FROM shopping_cart_items
  WHERE cart_id = p_cart_id AND deleted_at IS NULL;

  -- Check if variance is acceptable (within $0.01 tolerance for rounding)
  RETURN QUERY SELECT
    (ABS(v_stored_total - v_calculated_total) <= 1),
    v_stored_total,
    v_calculated_total,
    (v_stored_total - v_calculated_total);
END;
$_$;


ALTER FUNCTION public.verify_cart_total(p_cart_id uuid) OWNER TO baseline_fixture_owner;

--
-- Name: wms_check_cold_bin(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.wms_check_cold_bin() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  PERFORM 1 FROM warehouses WHERE id=NEW.warehouse_id AND is_active AND is_cold_storage FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'cold storage unavailable' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.wms_check_cold_bin() OWNER TO baseline_fixture_owner;

--
-- Name: wms_check_dispatch_step(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.wms_check_dispatch_step() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  state_before text;
  command text;
BEGIN
  PERFORM 1 FROM wms_custodies WHERE id=NEW.custody_id AND active FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'inactive custody' USING ERRCODE='23514'; END IF;
  SELECT state INTO state_before FROM wms_out_status WHERE id=NEW.order_id AND custody_id=NEW.custody_id;
  SELECT o.kind INTO command FROM wms_operations o JOIN wms_dispatch_grants g
    ON g.user_id=o.actor_id AND g.custody_id=o.custody_id
    WHERE o.id=NEW.command_id AND o.custody_id=NEW.custody_id
    AND CASE NEW.phase WHEN 'shipped' THEN g.can_ship WHEN 'packed' THEN g.can_pick
      WHEN 'staged' THEN g.can_pick ELSE g.can_plan END FOR SHARE OF g;
  IF NOT FOUND OR state_before IS NULL OR NOT (CASE NEW.phase
    WHEN 'allocated' THEN state_before='new' AND command='out_wave'
    WHEN 'cancelled' THEN state_before IN ('new','allocated') AND command='out_cancel'
    WHEN 'packed' THEN state_before='picked' AND command='out_pack'
    WHEN 'staged' THEN state_before='packed' AND command='out_stage'
    WHEN 'shipped' THEN state_before='staged' AND command='out_ship'
    ELSE false END) THEN RAISE EXCEPTION 'invalid order transition' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.wms_check_dispatch_step() OWNER TO baseline_fixture_owner;

--
-- Name: wms_check_floor(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.wms_check_floor() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  policy wms_policies%ROWTYPE;
  access_row wms_assignments%ROWTYPE;
  owner_asn uuid;
  previous uuid;
  prior text;
  target text;
  frozen wms_count_status%ROWTYPE;
  balance wms_line_balances%ROWTYPE;
  last_inspector uuid;
  destination_ok boolean;
BEGIN
  PERFORM 1 FROM wms_custodies WHERE id=NEW.custody_id AND active FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'inactive' USING ERRCODE='23514'; END IF;
  SELECT a.* INTO access_row FROM wms_operations o JOIN wms_assignments a
    ON a.custody_id=o.custody_id AND a.user_id=o.actor_id
    WHERE o.id=NEW.id AND o.custody_id=NEW.custody_id FOR SHARE OF a;
  IF NOT FOUND THEN RAISE EXCEPTION 'assignment required' USING ERRCODE='23514'; END IF;
  SELECT p.* INTO STRICT policy FROM wms_lpns l JOIN wms_policies p
    ON p.custody_id=l.custody_id AND p.version=l.policy_version
    WHERE l.id=NEW.lpn_id AND l.custody_id=NEW.custody_id;
  SELECT bin_id,b.bucket INTO previous,prior FROM wms_lpn_positions pos JOIN wms_bins b ON b.id=pos.bin_id
    WHERE pos.custody_id=NEW.custody_id AND pos.lpn_id=NEW.lpn_id;
  IF previous IS DISTINCT FROM NEW.source_bin THEN RAISE EXCEPTION 'stale' USING ERRCODE='23514'; END IF;
  SELECT bucket INTO target FROM wms_bins WHERE custody_id=NEW.custody_id AND id=NEW.destination_bin;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid destination' USING ERRCODE='23514'; END IF;
  SELECT * INTO frozen FROM wms_count_status WHERE custody_id=NEW.custody_id AND lpn_id=NEW.lpn_id
    AND status IN ('counting','variance');
  IF FOUND AND frozen.id IS DISTINCT FROM NEW.count_id THEN
    RAISE EXCEPTION 'count in progress' USING ERRCODE='23514',CONSTRAINT='wms_frozen';
  END IF;

  IF NEW.kind='receive' THEN
    IF EXISTS (SELECT 1 FROM wms_receipt_lines r WHERE r.lpn_id=NEW.lpn_id
      AND ((policy.require_lot AND r.lot IS NULL) OR (policy.minimum_days IS NOT NULL AND r.expires_on IS NULL))) THEN
      RAISE EXCEPTION 'missing tracking' USING ERRCODE='23514',CONSTRAINT='wms_tracking';
    END IF;
    SELECT asn_id INTO owner_asn FROM wms_lpns WHERE id=NEW.lpn_id;
    IF owner_asn IS NOT NULL AND (
      EXISTS (SELECT 1 FROM wms_reconciliations WHERE asn_id=owner_asn)
      OR EXISTS (SELECT 1 FROM wms_receipt_lines r WHERE r.lpn_id=NEW.lpn_id AND NOT EXISTS (
        SELECT 1 FROM wms_asn_lines a WHERE a.asn_id=owner_asn AND a.custody_id=r.custody_id
          AND a.sku_id=r.sku_id AND (a.lot IS NULL OR a.lot=r.lot)
          AND (a.expires_on IS NULL OR a.expires_on=r.expires_on)))
      OR EXISTS (SELECT 1 FROM wms_asn_status WHERE asn_id=owner_asn AND received>expected+extra)
    ) THEN RAISE EXCEPTION 'ASN mismatch' USING ERRCODE='23514',CONSTRAINT='wms_asn'; END IF;
  END IF;
  IF NEW.kind IN ('receive','putaway','transfer','hold','release','inspect') THEN
    SELECT EXISTS(SELECT 1 FROM wms_destinations(NEW.custody_id,NEW.lpn_id,target,
      policy.directed AND NEW.kind='putaway' AND target='stock') WHERE bin_id=NEW.destination_bin)
      INTO destination_ok;
    IF NOT destination_ok THEN RAISE EXCEPTION 'placement refused' USING ERRCODE='23514',CONSTRAINT='wms_destination'; END IF;
    IF policy.min_c IS NOT NULL AND (NEW.temperature_c IS NULL OR
        (target<>'quarantine' AND NEW.temperature_c NOT BETWEEN policy.min_c AND policy.max_c)) THEN
      RAISE EXCEPTION 'temperature' USING ERRCODE='23514',CONSTRAINT='wms_temperature';
    END IF;
  END IF;
  IF NEW.kind='inspect' THEN
    IF EXISTS (SELECT 1 FROM wms_receipt_lines r WHERE r.lpn_id=NEW.lpn_id AND
      r.expires_on<(current_timestamp AT TIME ZONE 'UTC')::date+greatest(policy.minimum_days,1)) THEN
      RAISE EXCEPTION 'insufficient shelf life' USING ERRCODE='23514',CONSTRAINT='wms_expired';
    END IF;
    IF prior<>'receiving' OR previous<>NEW.destination_bin OR NEW.reason<>'passed'
      OR (SELECT kind FROM wms_movements WHERE id=(SELECT position_event FROM wms_lpn_positions
        WHERE custody_id=NEW.custody_id AND lpn_id=NEW.lpn_id))='inspect' THEN
      RAISE EXCEPTION 'invalid inspection' USING ERRCODE='23514'; END IF;
  ELSIF NEW.kind='hold' THEN
    IF prior NOT IN ('receiving','stock') OR target<>'quarantine' OR NEW.reason NOT IN ('review','damaged','expired','temperature')
      OR EXISTS (SELECT 1 FROM wms_line_balances WHERE lpn_id=NEW.lpn_id AND reserved>0) THEN
      RAISE EXCEPTION 'invalid hold' USING ERRCODE='23514'; END IF;
  ELSIF NEW.kind='release' THEN
    SELECT o.actor_id INTO last_inspector FROM wms_movements m JOIN wms_operations o ON o.id=m.id
      WHERE m.lpn_id=NEW.lpn_id AND m.kind IN ('hold','putaway') ORDER BY m.seq DESC LIMIT 1;
    IF prior<>'quarantine' OR target<>'receiving' OR NEW.reason<>'cleared' OR NOT access_row.can_review
       OR last_inspector IS NULL OR last_inspector=access_row.user_id THEN
      RAISE EXCEPTION 'independent review required' USING ERRCODE='23514',CONSTRAINT='wms_review';
    END IF;
  ELSIF NEW.kind='adjust' THEN
    SELECT * INTO balance FROM wms_line_balances WHERE line_id=NEW.adjustment_line
      AND custody_id=NEW.custody_id AND lpn_id=NEW.lpn_id;
    IF NOT FOUND OR previous<>NEW.destination_bin
      OR balance.on_hand::numeric+NEW.adjustment_delta NOT BETWEEN balance.reserved AND 9223372036854775807
      OR (balance.serial IS NOT NULL AND balance.on_hand::numeric+NEW.adjustment_delta>1) THEN
      RAISE EXCEPTION 'invalid adjustment' USING ERRCODE='23514',CONSTRAINT='wms_available';
    END IF;
    IF NEW.count_id IS NULL THEN
      IF NOT access_row.can_adjust OR NOT ((NEW.adjustment_delta>0 AND NEW.reason='found')
          OR (NEW.adjustment_delta<0 AND NEW.reason IN ('loss','damage'))) THEN
        RAISE EXCEPTION 'invalid reason or privilege' USING ERRCODE='23514';
      END IF;
    ELSIF NOT access_row.can_review OR frozen.id IS DISTINCT FROM NEW.count_id OR frozen.status<>'variance'
      OR frozen.observer_id=access_row.user_id OR NEW.reason<>'cycle_count'
      OR frozen.expected<>balance.on_hand OR frozen.observed-frozen.expected<>NEW.adjustment_delta THEN
      RAISE EXCEPTION 'invalid variance approval' USING ERRCODE='23514',CONSTRAINT='wms_review';
    END IF;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.wms_check_floor() OWNER TO baseline_fixture_owner;

--
-- Name: wms_check_window(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.wms_check_window() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF NOT wms_lock_portal(NEW.custody_id,NEW.actor_id,wms_lock_merchant(NEW.custody_id)) THEN
    RAISE EXCEPTION 'unavailable client' USING ERRCODE='23514',CONSTRAINT='wms_client_denied';
  END IF;
  NEW.requested_at:=clock_timestamp();
  IF EXISTS (SELECT 1 FROM wms_reconciliations WHERE asn_id=NEW.asn_id)
    OR EXISTS (SELECT 1 FROM wms_lpns WHERE asn_id=NEW.asn_id)
    OR NOT EXISTS (SELECT 1 FROM wms_asn_lines WHERE asn_id=NEW.asn_id AND custody_id=NEW.custody_id)
  THEN RAISE EXCEPTION 'notice no longer pending' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.wms_check_window() OWNER TO baseline_fixture_owner;

--
-- Name: wms_complete_step(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.wms_complete_step() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE event_kind text;
BEGIN
  IF NEW.phase='allocated' THEN
    -- A single package needs a common temperature range across all portions.
    IF EXISTS (SELECT 1 FROM wms_pick_tasks t JOIN wms_lpns l ON l.id=t.lpn_id
      JOIN wms_policies p ON p.custody_id=l.custody_id AND p.version=l.policy_version
      WHERE t.order_id=NEW.order_id HAVING max(p.min_c)>min(p.max_c)) THEN
      RAISE EXCEPTION 'incompatible temperature ranges' USING ERRCODE='23514',CONSTRAINT='wms_temperature';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM wms_out_lines WHERE order_id=NEW.order_id) OR EXISTS (
      SELECT 1 FROM wms_out_lines l LEFT JOIN wms_pick_tasks t ON t.order_line=l.id AND t.wave_id=NEW.command_id
      LEFT JOIN wms_movements m ON m.id=t.id AND m.task_id=t.id AND m.kind='reserve'
      WHERE l.order_id=NEW.order_id GROUP BY l.id,l.units HAVING coalesce(sum(m.reserve_delta),0)<>l.units
    ) THEN RAISE EXCEPTION 'incomplete allocation' USING ERRCODE='23514'; END IF;
  ELSE
    event_kind:=CASE NEW.phase WHEN 'cancelled' THEN 'unreserve' WHEN 'packed' THEN 'pack'
      WHEN 'staged' THEN 'stage' ELSE 'ship' END;
    IF EXISTS (SELECT 1 FROM wms_pick_tasks t WHERE t.order_id=NEW.order_id AND NOT EXISTS (
      SELECT 1 FROM wms_movements m WHERE m.task_id=t.id AND m.command_id=NEW.command_id AND m.kind=event_kind
    )) THEN RAISE EXCEPTION 'incomplete manifest' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NULL;
END $$;


ALTER FUNCTION public.wms_complete_step() OWNER TO baseline_fixture_owner;

--
-- Name: wms_destinations(uuid, uuid, text, boolean); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.wms_destinations(scope_id uuid, label_id uuid, use_type text, direct boolean) RETURNS TABLE(bin_id uuid)
    LANGUAGE sql STABLE
    AS $$
  SELECT b.id FROM wms_lpns l JOIN wms_policies p
    ON p.custody_id=l.custody_id AND p.version=l.policy_version
  JOIN wms_bins b ON b.custody_id=l.custody_id AND b.bucket=use_type
  JOIN warehouses w ON w.id=b.warehouse_id AND w.is_active
  WHERE l.custody_id=scope_id AND l.id=label_id
    AND (NOT p.cold_chain OR (b.cold_chain AND w.is_cold_storage))
    AND (p.min_c IS NULL OR (b.min_c<=p.min_c AND b.max_c>=p.max_c))
    AND (use_type<>'stock' OR (
      (p.stock_zone IS NULL OR b.zone_id=p.stock_zone)
      AND NOT EXISTS (SELECT 1 FROM wms_receipt_lines r WHERE r.lpn_id=l.id AND (
        (p.require_lot AND r.lot IS NULL) OR (p.minimum_days IS NOT NULL AND r.expires_on IS NULL)
        OR r.expires_on<(current_timestamp AT TIME ZONE 'UTC')::date+greatest(p.minimum_days,1)))
      AND (l.asn_id IS NULL OR EXISTS (SELECT 1 FROM wms_reconciliations x WHERE x.asn_id=l.asn_id))
    ))
  ORDER BY (p.fast_pick AND b.fast_pick) DESC,
    b.zone_code,b.aisle,b.rack,b.level_code,b.code,b.id
  LIMIT CASE WHEN direct THEN 1 END
$$;


ALTER FUNCTION public.wms_destinations(scope_id uuid, label_id uuid, use_type text, direct boolean) OWNER TO baseline_fixture_owner;

--
-- Name: wms_dispatch_guard(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.wms_dispatch_guard() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  task wms_pick_tasks%ROWTYPE;
  stock wms_dispatch_candidates%ROWTYPE;
  command text;
  reserved bigint;
  action text;
  stage uuid;
BEGIN
  IF NEW.kind='adjust' AND (EXISTS (
      SELECT 1 FROM wms_pick_tasks t WHERE t.receipt_line=NEW.adjustment_line
        AND NOT EXISTS (SELECT 1 FROM wms_movements u WHERE u.reservation_id=t.id))
    OR EXISTS (SELECT 1 FROM wms_movements m JOIN wms_receipt_lines r ON r.id=m.dispatch_line
      WHERE m.kind='ship' AND m.dispatch_line=NEW.adjustment_line AND r.serial IS NOT NULL)) THEN
    RAISE EXCEPTION 'dispatch commitment' USING ERRCODE='23514';
  END IF;
  IF NEW.task_id IS NULL THEN
    IF NEW.kind='reserve' AND EXISTS (SELECT 1 FROM wms_pick_tasks WHERE id=NEW.id) THEN
      RAISE EXCEPTION 'missing dispatch task' USING ERRCODE='23514';
    END IF;
    IF NEW.kind='unreserve' AND EXISTS (SELECT 1 FROM wms_pick_tasks WHERE id=NEW.reservation_id) THEN
      RAISE EXCEPTION 'managed reservation' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  SELECT * INTO task FROM wms_pick_tasks WHERE id=NEW.task_id AND custody_id=NEW.custody_id;
  IF NOT FOUND OR task.bin_id<>NEW.source_bin OR task.receipt_line<>NEW.dispatch_line
      OR task.lpn_id<>NEW.lpn_id OR NEW.reason<>NEW.kind THEN
    RAISE EXCEPTION 'invalid task' USING ERRCODE='23514';
  END IF;
  SELECT parent.kind INTO command FROM wms_operations parent JOIN wms_operations child
    ON child.custody_id=parent.custody_id AND child.actor_id=parent.actor_id AND child.id=NEW.id
    JOIN wms_dispatch_grants g ON g.custody_id=parent.custody_id AND g.user_id=parent.actor_id
    WHERE parent.id=NEW.command_id AND parent.custody_id=NEW.custody_id AND
      CASE WHEN parent.kind IN ('out_wave','out_cancel') THEN g.can_plan
        WHEN parent.kind='out_ship' THEN g.can_ship ELSE g.can_pick END FOR SHARE OF g;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid grant' USING ERRCODE='23514'; END IF;
  IF NEW.kind='unreserve' THEN
    IF NEW.reservation_id<>task.id OR command NOT IN ('out_cancel','out_ship') OR NOT EXISTS (
      SELECT 1 FROM wms_out_steps s WHERE s.order_id=task.order_id AND s.command_id=NEW.command_id
        AND s.phase=CASE WHEN command='out_cancel' THEN 'cancelled' ELSE 'shipped' END) THEN
      RAISE EXCEPTION 'release denied' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  SELECT * INTO stock FROM wms_dispatch_candidates WHERE custody_id=NEW.custody_id AND line_id=task.receipt_line
    AND dispatch_policy=(SELECT policy_version FROM wms_out_orders WHERE id=task.order_id);
  IF NOT FOUND OR NOT EXISTS (
    SELECT 1 FROM wms_out_lines l JOIN wms_out_orders o ON o.id=l.order_id
      JOIN wms_policies p ON p.custody_id=o.custody_id AND p.version=o.policy_version
    WHERE l.id=task.order_line AND l.sku_id=stock.sku_id
      AND (l.lot IS NULL OR l.lot=stock.lot) AND (l.serial IS NULL OR l.serial=stock.serial)
      AND (p.strategy<>'exact_lot' OR l.lot IS NOT NULL)) THEN
    RAISE EXCEPTION 'ineligible stock' USING ERRCODE='23514',CONSTRAINT='wms_available';
  END IF;
  IF NEW.kind='reserve' THEN
    IF command<>'out_wave' OR NEW.id<>task.id OR task.wave_id<>NEW.command_id
      OR NEW.reserve_delta+(SELECT coalesce(sum(m.reserve_delta),0) FROM wms_pick_tasks t
        JOIN wms_movements m ON m.id=t.id WHERE t.order_line=task.order_line)
        >(SELECT units FROM wms_out_lines WHERE id=task.order_line)
      OR NOT EXISTS (
      SELECT 1 FROM wms_out_steps s WHERE s.order_id=task.order_id AND s.phase='allocated' AND s.command_id=task.wave_id) THEN
      RAISE EXCEPTION 'reserve outside wave' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  SELECT reserve_delta INTO reserved FROM wms_movements WHERE id=task.id AND task_id=task.id AND kind='reserve';
  IF NOT FOUND OR command<>('out_'||NEW.kind) OR reserved>stock.on_hand THEN
    RAISE EXCEPTION 'invalid dispatch event' USING ERRCODE='23514';
  END IF;
  IF stock.min_c IS NOT NULL AND (NEW.temperature_c IS NULL OR NEW.temperature_c NOT BETWEEN stock.min_c AND stock.max_c) THEN
    RAISE EXCEPTION 'temperature outside range' USING ERRCODE='23514',CONSTRAINT='wms_temperature';
  END IF;
  IF NEW.kind='pick' THEN
    IF NEW.destination_bin<>task.bin_id OR NOT EXISTS (
      SELECT 1 FROM wms_next_pick n WHERE n.wave_id=task.wave_id AND n.custody_id=NEW.custody_id AND n.id=task.id) THEN
      RAISE EXCEPTION 'wrong pick sequence' USING ERRCODE='23514';
    END IF;
  ELSE
    action:=CASE NEW.kind WHEN 'pack' THEN 'packed' WHEN 'stage' THEN 'staged' WHEN 'ship' THEN 'shipped' END;
    IF NOT EXISTS (SELECT 1 FROM wms_out_steps s WHERE s.order_id=task.order_id AND s.command_id=NEW.command_id AND s.phase=action)
       OR NOT EXISTS (SELECT 1 FROM wms_movements m WHERE m.task_id=task.id AND m.kind=
         CASE NEW.kind WHEN 'pack' THEN 'pick' WHEN 'stage' THEN 'pack' ELSE 'stage' END) THEN
      RAISE EXCEPTION 'incomplete dispatch' USING ERRCODE='23514';
    END IF;
    IF NEW.kind='ship' AND (NEW.ship_units<>reserved OR NEW.ship_units>stock.available OR NOT EXISTS
      (SELECT 1 FROM wms_movements m WHERE m.task_id=task.id AND m.kind='unreserve' AND m.command_id=NEW.command_id)) THEN
      RAISE EXCEPTION 'shipment mismatch' USING ERRCODE='23514';
    END IF;
    IF NEW.kind='pack' THEN
      IF NEW.destination_bin<>task.bin_id THEN RAISE EXCEPTION 'invalid pack bin' USING ERRCODE='23514'; END IF;
    ELSE
      SELECT b.id INTO stage FROM wms_out_steps s JOIN wms_bins b ON b.id=s.stage_bin
        WHERE s.order_id=task.order_id AND s.phase='staged' AND b.bucket='staging'
          AND (NOT stock.cold_chain OR b.cold_chain)
          AND (stock.min_c IS NULL OR (b.min_c<=stock.min_c AND b.max_c>=stock.max_c));
      IF stage IS DISTINCT FROM NEW.destination_bin THEN
        RAISE EXCEPTION 'invalid staging lane' USING ERRCODE='23514';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.wms_dispatch_guard() OWNER TO baseline_fixture_owner;

--
-- Name: wms_enqueue(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.wms_enqueue() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  INSERT INTO wms_outbox(event_id,custody_id,tenant_id,client_id,warehouse_id,event_type,schema_version,occurred_at)
    SELECT NEW.id,c.id,c.tenant_id,c.client_id,c.warehouse_id,'wms.inventory.'||NEW.kind||'.v1',1,o.created_at
    FROM wms_custodies c JOIN wms_operations o ON o.custody_id=c.id
    WHERE o.id=NEW.id AND c.id=NEW.custody_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'missing operation' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.wms_enqueue() OWNER TO baseline_fixture_owner;

--
-- Name: wms_export_cutoff(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.wms_export_cutoff() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NOT NEW.active OR NOT NEW.outbound THEN NEW.outbound_since:=NULL;
  ELSIF TG_OP='INSERT' OR OLD.outbound_since IS NULL THEN NEW.outbound_since:=clock_timestamp();
  ELSE NEW.outbound_since:=OLD.outbound_since;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.wms_export_cutoff() OWNER TO baseline_fixture_owner;

--
-- Name: wms_guard_movement(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.wms_guard_movement() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  previous uuid;
  prior text;
  target text;
  cold boolean;
  needs_cold boolean;
BEGIN
  PERFORM 1 FROM wms_custodies WHERE id=NEW.custody_id AND active FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'inactive' USING ERRCODE='23514'; END IF;
  SELECT p.cold_chain INTO needs_cold FROM wms_lpns l JOIN wms_policies p
    ON p.custody_id=l.custody_id AND p.version=l.policy_version
    WHERE l.id=NEW.lpn_id AND l.custody_id=NEW.custody_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown LPN' USING ERRCODE='23514'; END IF;
  SELECT b.bucket,b.cold_chain AND w.is_cold_storage IS TRUE INTO target,cold
    FROM wms_bins b JOIN warehouses w ON w.id=b.warehouse_id
    WHERE b.id=NEW.destination_bin AND b.custody_id=NEW.custody_id AND w.is_active FOR SHARE OF w;
  IF NOT FOUND OR (needs_cold AND NOT cold AND NEW.kind<>'unreserve') THEN RAISE EXCEPTION 'invalid bin' USING ERRCODE='23514'; END IF;
  SELECT p.bin_id,b.bucket INTO previous,prior FROM wms_lpn_positions p JOIN wms_bins b ON b.id=p.bin_id
    WHERE p.lpn_id=NEW.lpn_id AND p.custody_id=NEW.custody_id;
  IF previous IS DISTINCT FROM NEW.source_bin THEN RAISE EXCEPTION 'position changed' USING ERRCODE='23514'; END IF;

  IF NEW.kind='receive' THEN
    -- Check after the custody lock. A new policy could have committed while
    -- the caller waited for its authorization statement to acquire the lock.
    IF EXISTS (SELECT 1 FROM wms_lpns l JOIN wms_policies p ON p.custody_id=l.custody_id
      WHERE l.id=NEW.lpn_id AND p.version>l.policy_version) THEN
      RAISE EXCEPTION 'stale policy' USING ERRCODE='23514', CONSTRAINT='wms_stale_policy';
    END IF;
    IF target<>'receiving' OR NEW.reason<>'inbound' OR NOT EXISTS
      (SELECT 1 FROM wms_receipt_lines WHERE operation_id=NEW.id AND lpn_id=NEW.lpn_id) THEN
      RAISE EXCEPTION 'receipt requires a staged, nonempty container' USING ERRCODE='23514';
    END IF;
  ELSIF NEW.kind='putaway' THEN
    IF prior<>'receiving' OR NOT ((target='stock' AND NEW.reason='passed')
      OR (target='quarantine' AND NEW.reason IN ('damaged','expired','review'))) THEN
      RAISE EXCEPTION 'inspection required' USING ERRCODE='23514';
    END IF;
    IF target='stock' AND EXISTS (SELECT 1 FROM wms_receipt_lines
      WHERE lpn_id=NEW.lpn_id AND expires_on<=(current_timestamp AT TIME ZONE 'UTC')::date) THEN
      RAISE EXCEPTION 'expired' USING ERRCODE='23514', CONSTRAINT='wms_expired';
    END IF;
  ELSIF NEW.kind='transfer' THEN
    IF prior<>target OR previous=NEW.destination_bin OR NEW.reason<>'relocation' OR EXISTS
      (SELECT 1 FROM wms_line_balances WHERE lpn_id=NEW.lpn_id AND reserved>0) THEN
      RAISE EXCEPTION 'unsafe transfer' USING ERRCODE='23514';
    END IF;
  ELSIF NEW.kind IN ('reserve','unreserve') THEN
    IF previous<>NEW.destination_bin OR target<>'stock' OR NEW.reason<>NEW.kind THEN
      RAISE EXCEPTION 'invalid hold' USING ERRCODE='23514';
    END IF;
    IF NEW.kind='reserve' THEN
      PERFORM 1 FROM wms_line_balances WHERE line_id=NEW.line_id AND lpn_id=NEW.lpn_id
        AND custody_id=NEW.custody_id AND available>=NEW.reserve_delta;
      IF NOT FOUND THEN RAISE EXCEPTION 'insufficient' USING ERRCODE='23514', CONSTRAINT='wms_available'; END IF;
    ELSE
      PERFORM 1 FROM wms_movements WHERE id=NEW.reservation_id AND kind='reserve'
        AND custody_id=NEW.custody_id AND line_id=NEW.line_id AND reserve_delta=-NEW.reserve_delta;
      IF NOT FOUND THEN RAISE EXCEPTION 'invalid cancellation' USING ERRCODE='23514'; END IF;
    END IF;
  ELSE
    -- Reserved types cannot dispatch, ship or adjust before subsequent phases.
    RAISE EXCEPTION 'movement unavailable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.wms_guard_movement() OWNER TO baseline_fixture_owner;

--
-- Name: wms_guard_rate(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.wms_guard_rate() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE terms wms_rate_drafts%ROWTYPE; region text; anchor bigint;
BEGIN
  IF TG_TABLE_NAME='wms_rate_drafts' THEN
    NEW.created_at:=clock_timestamp();
    IF wms_lock_rate_review(NEW.custody_id,NEW.created_by,'draft')<>NEW.country
      OR NEW.valid_from<=(clock_timestamp() AT TIME ZONE 'UTC')::date THEN
      RAISE EXCEPTION 'invalid draft' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  region:=wms_lock_rate_review(NEW.custody_id,NEW.approved_by,'approve');
  SELECT * INTO STRICT terms FROM wms_rate_drafts WHERE id=NEW.draft_id AND custody_id=NEW.custody_id;
  PERFORM wms_lock_rate_review(NEW.custody_id,terms.created_by,'draft');
  NEW.approved_at:=clock_timestamp();
  IF terms.created_by=NEW.approved_by OR terms.country<>region
    OR terms.valid_from<=(NEW.approved_at AT TIME ZONE 'UTC')::date
    OR NEW.version<>(SELECT coalesce(max(version),0)+1 FROM wms_rate_cards WHERE custody_id=NEW.custody_id)
    OR EXISTS (SELECT 1 FROM wms_approved_rates r WHERE r.custody_id=NEW.custody_id
      AND r.valid_from<terms.valid_until AND terms.valid_from<r.valid_until)
  THEN RAISE EXCEPTION 'invalid rate activation' USING ERRCODE='23514'; END IF;
  -- Mirror pricingRegistry.findRule at the contract's effective start.
  -- Preserve the registry reference without applying a landed-cost fee.
  SELECT p.id INTO anchor FROM pricing_rules p
    WHERE p.channel='logistics' AND p.status IN ('active','superseded')
      AND (p.country IS NULL OR p.country=region) AND (p.currency IS NULL OR p.currency=terms.currency)
      AND p.effective_from<=terms.valid_from::timestamp AT TIME ZONE 'UTC'
      AND (p.effective_to IS NULL OR p.effective_to>terms.valid_from::timestamp AT TIME ZONE 'UTC')
    ORDER BY (p.country IS NOT NULL) DESC,(p.currency IS NOT NULL) DESC,p.version DESC,p.id DESC
    LIMIT 1 FOR SHARE;
  IF anchor IS DISTINCT FROM NEW.pricing_rule_id OR NOT EXISTS (
    SELECT 1 FROM pricing_rules WHERE id=anchor AND version=NEW.pricing_rule_version
  ) THEN RAISE EXCEPTION 'stale registry anchor' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.wms_guard_rate() OWNER TO baseline_fixture_owner;

--
-- Name: wms_immutable(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.wms_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'immutable custody record' USING ERRCODE='55000';
END $$;


ALTER FUNCTION public.wms_immutable() OWNER TO baseline_fixture_owner;

--
-- Name: wms_connections; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_connections (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    custody_id uuid NOT NULL,
    owner_id uuid NOT NULL,
    country text NOT NULL,
    provider text NOT NULL,
    partner text NOT NULL,
    receiver text,
    active boolean DEFAULT false NOT NULL,
    inbound boolean DEFAULT false NOT NULL,
    outbound boolean DEFAULT false NOT NULL,
    outbound_since timestamp with time zone,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT wms_connections_check CHECK (
CASE provider
    WHEN 'shopify'::text THEN ((partner ~ '^[a-z0-9][a-z0-9-]{0,62}[.]myshopify[.]com$'::text) AND (receiver IS NULL))
    WHEN 'erp'::text THEN ((partner ~ '^[A-Z0-9][A-Z0-9._/-]{0,39}$'::text) AND (receiver IS NULL))
    WHEN 'x12'::text THEN ((partner ~ '^[A-Z0-9][A-Z0-9._/-]{0,14}$'::text) AND (receiver IS NOT NULL) AND (receiver ~ '^[A-Z0-9][A-Z0-9._/-]{0,14}$'::text) AND (receiver <> partner) AND (NOT outbound))
    ELSE NULL::boolean
END),
    CONSTRAINT wms_connections_country_check CHECK ((country ~ '^[A-Z]{2}$'::text)),
    CONSTRAINT wms_connections_provider_check CHECK ((provider = ANY (ARRAY['shopify'::text, 'erp'::text, 'x12'::text])))
);


ALTER TABLE public.wms_connections OWNER TO baseline_fixture_owner;

--
-- Name: wms_lock_connection(uuid, text, text); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.wms_lock_connection(link uuid, channel text, direction text) RETURNS public.wms_connections
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE c wms_connections%ROWTYPE; site uuid; region text;
BEGIN
  SELECT custody_id INTO site FROM wms_connections WHERE id=link AND provider=channel;
  IF NOT FOUND THEN RAISE EXCEPTION 'unavailable connection' USING ERRCODE='23514',CONSTRAINT='wms_connection_denied'; END IF;
  region:=wms_lock_merchant(site);
  SELECT b.* INTO c FROM wms_connections b
    JOIN wms_portal_scopes p ON p.id=b.custody_id AND p.owner_id=b.owner_id AND p.country=b.country
    JOIN wms_portal_grants g ON g.custody_id=b.custody_id AND g.user_id=b.owner_id
    JOIN users u ON u.id=g.user_id
    WHERE b.id=link AND b.provider=channel AND b.country=region AND b.active
      AND u.is_active AND u.deleted_at IS NULL AND upper(trim(u.country))=region
      AND CASE direction WHEN 'inbound' THEN b.inbound WHEN 'outbound' THEN b.outbound ELSE false END
    FOR SHARE OF b,g,u;
  IF NOT FOUND THEN RAISE EXCEPTION 'unavailable connection' USING ERRCODE='23514',CONSTRAINT='wms_connection_denied'; END IF;
  RETURN c;
END $$;


ALTER FUNCTION public.wms_lock_connection(link uuid, channel text, direction text) OWNER TO baseline_fixture_owner;

--
-- Name: wms_lock_dispatch(uuid, uuid); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.wms_lock_dispatch(scope_id uuid, operator_id uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $_$
BEGIN
  PERFORM 1 FROM wms_dispatch_grants WHERE custody_id=$1 AND user_id=$2 FOR SHARE;
  RETURN FOUND;
END $_$;


ALTER FUNCTION public.wms_lock_dispatch(scope_id uuid, operator_id uuid) OWNER TO baseline_fixture_owner;

--
-- Name: wms_lock_merchant(uuid); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.wms_lock_merchant(site uuid) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $_$
DECLARE region text;
BEGIN
  SELECT w.country::text INTO region FROM wms_custodies c
    JOIN wms_clients cl ON cl.id=c.client_id AND cl.tenant_id=c.tenant_id
    JOIN businesses b ON b.id=cl.business_id AND b.is_active AND b.deleted_at IS NULL
    JOIN wms_tenants t ON t.id=c.tenant_id AND t.active
    JOIN businesses op ON op.id=t.operator_business_id AND op.is_active AND op.deleted_at IS NULL
    JOIN warehouses w ON w.id=c.warehouse_id AND w.is_active
    WHERE c.id=site AND c.active AND cl.active AND cl.owner_kind='merchant'
    FOR UPDATE OF c FOR SHARE OF cl,b,t,op,w;
  IF region IS NULL OR region !~ '^[A-Z]{2}$' THEN
    RAISE EXCEPTION 'unavailable client' USING ERRCODE='23514',CONSTRAINT='wms_client_denied';
  END IF;
  RETURN region;
END $_$;


ALTER FUNCTION public.wms_lock_merchant(site uuid) OWNER TO baseline_fixture_owner;

--
-- Name: wms_lock_portal(uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.wms_lock_portal(site uuid, actor uuid, region text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF wms_lock_merchant(site) IS DISTINCT FROM region THEN RETURN false; END IF;
  PERFORM 1 FROM wms_portal_scopes s JOIN wms_portal_grants g ON g.custody_id=s.id AND g.user_id=s.owner_id
    JOIN users u ON u.id=g.user_id
    WHERE s.id=site AND s.owner_id=actor AND s.country=region AND s.can_request
    FOR SHARE OF g,u;
  RETURN FOUND;
END $$;


ALTER FUNCTION public.wms_lock_portal(site uuid, actor uuid, region text) OWNER TO baseline_fixture_owner;

--
-- Name: wms_lock_rate_review(uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.wms_lock_rate_review(site uuid, actor uuid, action text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE region text;
BEGIN
  region:=wms_lock_merchant(site);
  PERFORM 1 FROM wms_rate_reviewers g JOIN users u ON g.user_id=u.id
    WHERE g.custody_id=site AND u.id=actor AND u.is_active AND u.deleted_at IS NULL
      AND u.role='super_admin' AND u.totp_enabled
      AND CASE action WHEN 'draft' THEN g.can_draft WHEN 'approve' THEN g.can_approve
        WHEN 'review' THEN g.can_draft OR g.can_approve ELSE false END
    FOR SHARE OF g,u;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid reviewer' USING ERRCODE='23514',CONSTRAINT='wms_client_denied'; END IF;
  RETURN region;
END $$;


ALTER FUNCTION public.wms_lock_rate_review(site uuid, actor uuid, action text) OWNER TO baseline_fixture_owner;

--
-- Name: wms_lock_scope(uuid, text, uuid); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.wms_lock_scope(actor_id uuid, actor_country text, scope_id uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $_$
DECLARE owner_id integer;
BEGIN
  SELECT cl.business_id INTO owner_id
    FROM wms_assignments a
    JOIN wms_custodies c ON c.id=a.custody_id AND c.active
    JOIN wms_clients cl ON cl.id=c.client_id AND cl.active
    JOIN wms_tenants t ON t.id=c.tenant_id AND t.active
    JOIN businesses op ON op.id=t.operator_business_id AND op.is_active AND op.deleted_at IS NULL
    JOIN warehouses w ON w.id=c.warehouse_id AND w.is_active
    JOIN users u ON u.id=a.user_id AND u.is_active AND u.deleted_at IS NULL
    WHERE a.user_id=$1 AND w.country::text=$2 AND upper(trim(u.country))=$2
      AND c.id=$3
    FOR UPDATE OF c FOR SHARE OF a,w,u,cl,t,op;
  IF NOT FOUND THEN RETURN false; END IF;
  IF owner_id IS NOT NULL THEN
    PERFORM 1 FROM businesses WHERE id=owner_id AND is_active AND deleted_at IS NULL FOR SHARE;
    IF NOT FOUND THEN RETURN false; END IF;
  END IF;
  RETURN true;
END $_$;


ALTER FUNCTION public.wms_lock_scope(actor_id uuid, actor_country text, scope_id uuid) OWNER TO baseline_fixture_owner;

--
-- Name: wms_lock_variant(integer, uuid); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.wms_lock_variant(owner_id integer, variant_id uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $_$
BEGIN
  PERFORM 1 FROM business_product_variants v JOIN business_products p ON p.id=v.product_id
    WHERE p.business_id=$1 AND v.id=$2 AND p.is_active AND p.deleted_at IS NULL
    FOR SHARE OF p,v;
  RETURN FOUND;
END $_$;


ALTER FUNCTION public.wms_lock_variant(owner_id integer, variant_id uuid) OWNER TO baseline_fixture_owner;

--
-- Name: wms_pending_exports(uuid, text, uuid); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.wms_pending_exports(link uuid, channel text, cursor_id uuid) RETURNS TABLE(source_id uuid)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE c wms_connections%ROWTYPE;
BEGIN
  c:=wms_lock_connection(link,channel,'outbound');
  RETURN QUERY SELECT s.event_id FROM wms_integration_sources s
    WHERE s.custody_id=c.custody_id AND s.occurred_at>=c.outbound_since
      AND (cursor_id IS NULL OR s.event_id>cursor_id)
      AND NOT EXISTS (SELECT 1 FROM wms_integration_exports e WHERE e.connection_id=link AND e.source_id=s.event_id)
    ORDER BY s.event_id LIMIT 26;
END $$;


ALTER FUNCTION public.wms_pending_exports(link uuid, channel text, cursor_id uuid) OWNER TO baseline_fixture_owner;

--
-- Name: wms_prepare_export(uuid, text, uuid); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.wms_prepare_export(link uuid, channel text, source uuid) RETURNS TABLE(delivery_id uuid, kind text, occurred_at timestamp with time zone, reference text, item text, uom text, book_delta text)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE c wms_connections%ROWTYPE; evt wms_integration_sources%ROWTYPE;
  delivery uuid; line record; merchant integer;
BEGIN
  c:=wms_lock_connection(link,channel,'outbound');
  SELECT s.* INTO evt FROM wms_integration_sources s
    WHERE s.custody_id=c.custody_id AND s.event_id=source AND s.occurred_at>=c.outbound_since;
  IF NOT FOUND THEN RAISE EXCEPTION 'unavailable event' USING ERRCODE='23514'; END IF;
  SELECT e.id INTO delivery FROM wms_integration_exports e WHERE e.connection_id=link AND e.source_id=source;
  IF NOT FOUND THEN
    INSERT INTO wms_integration_exports(connection_id,custody_id,provider,source_id)
      VALUES(link,c.custody_id,channel,source) RETURNING id INTO delivery;
  END IF;
  SELECT cl.business_id INTO STRICT merchant FROM wms_custodies s JOIN wms_clients cl ON cl.id=s.client_id
    WHERE s.id=c.custody_id;
  FOR line IN
    SELECT x.external_item::text AS product,sku.variant_id,sku.base_uom::text AS measure,sum(l.book_delta)::text AS delta
    FROM wms_inventory_ledger l JOIN wms_custody_items sku ON sku.custody_id=l.custody_id AND sku.id=l.sku_id
    LEFT JOIN wms_connection_items x ON x.connection_id=link AND x.custody_id=l.custody_id AND x.sku_id=l.sku_id
    WHERE l.custody_id=c.custody_id AND l.kind=evt.kind
      AND (l.id=source OR (evt.kind='ship' AND l.command_id=evt.command_id))
    GROUP BY x.external_item,sku.variant_id,sku.base_uom ORDER BY x.external_item::text COLLATE "C"
  LOOP
    IF line.product IS NULL OR (channel='shopify' AND line.measure<>'EA')
       OR NOT wms_lock_variant(merchant,line.variant_id) THEN
      RAISE EXCEPTION 'unmapped event' USING ERRCODE='23514';
    END IF;
    RETURN QUERY SELECT delivery,evt.kind,evt.occurred_at,evt.reference,line.product,line.measure,line.delta;
  END LOOP;
  IF NOT FOUND THEN RAISE EXCEPTION 'empty event' USING ERRCODE='23514'; END IF;
END $$;


ALTER FUNCTION public.wms_prepare_export(link uuid, channel text, source uuid) OWNER TO baseline_fixture_owner;

--
-- Name: wms_prepared_exports(uuid, text, uuid); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.wms_prepared_exports(link uuid, channel text, after_id uuid) RETURNS TABLE(delivery_id uuid, source_id uuid)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE c wms_connections%ROWTYPE; boundary bigint:=0;
BEGIN
  c:=wms_lock_connection(link,channel,'outbound');
  IF after_id IS NOT NULL THEN
    SELECT e.seq INTO boundary FROM wms_integration_exports e WHERE e.id=after_id AND e.connection_id=link;
    IF NOT FOUND THEN RAISE EXCEPTION 'unknown cursor' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN QUERY SELECT e.id,e.source_id FROM wms_integration_exports e
    JOIN wms_outbox o ON o.event_id=e.source_id AND o.custody_id=c.custody_id
    WHERE e.connection_id=link AND e.seq>boundary AND o.occurred_at>=c.outbound_since
    ORDER BY e.seq LIMIT 26;
END $$;


ALTER FUNCTION public.wms_prepared_exports(link uuid, channel text, after_id uuid) OWNER TO baseline_fixture_owner;

--
-- Name: wms_record_charge(uuid, uuid, date); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.wms_record_charge(site uuid, source_id uuid, closed_day date) RETURNS TABLE(outcome text, charge_id uuid)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  region text;
  basis text;
  qty bigint;
  service_date date;
  cutoff timestamptz;
  ceiling_seq bigint;
  terms wms_approved_rates%ROWTYPE;
  price bigint;
  entry uuid;
BEGIN
  IF (source_id IS NULL)=(closed_day IS NULL) THEN RAISE EXCEPTION 'one source required' USING ERRCODE='23514'; END IF;
  region:=wms_lock_merchant(site);
  SELECT id INTO entry FROM wms_unbilled WHERE custody_id=site AND (event_id=source_id OR storage_day=closed_day);
  IF FOUND THEN RETURN QUERY SELECT 'replay'::text,entry; RETURN; END IF;
  IF source_id IS NOT NULL THEN
    SELECT meter,quantity,(occurred_at AT TIME ZONE 'UTC')::date INTO basis,qty,service_date
      FROM wms_charge_sources WHERE custody_id=site AND event_id=source_id AND occurred_at<=clock_timestamp();
    IF NOT FOUND OR qty IS NULL THEN
      RAISE EXCEPTION 'invalid or non-billable event' USING ERRCODE='23514';
    END IF;
  ELSE
    IF NOT isfinite(closed_day) OR closed_day>=(clock_timestamp() AT TIME ZONE 'UTC')::date THEN
      RAISE EXCEPTION 'storage day still open' USING ERRCODE='23514';
    END IF;
    service_date:=closed_day;
    basis:='on_hand_lpn_day';
    cutoff:=(closed_day+1)::timestamp AT TIME ZONE 'UTC';
    -- Capture even an empty day. Reconstruct from the committed book at
    -- that cutoff, never today's positions, availability or held counts.
    IF NOT EXISTS (SELECT 1 FROM wms_storage_days WHERE custody_id=site AND storage_day=closed_day) THEN
      SELECT coalesce(max(m.seq),0) INTO ceiling_seq FROM wms_movements m
        JOIN wms_operations o ON o.id=m.id WHERE m.custody_id=site AND o.created_at<cutoff;
      INSERT INTO wms_storage_days(custody_id,storage_day,through_seq) VALUES (site,closed_day,ceiling_seq);
      -- Keep different products and UOMs separate, even on a mixed pallet.
      INSERT INTO wms_storage_contents(custody_id,storage_day,lpn_id,line_id,on_hand)
        SELECT site,closed_day,lpn_id,line_id,sum(book_delta) FROM wms_inventory_ledger
        WHERE custody_id=site AND created_at<cutoff AND seq<=ceiling_seq
        GROUP BY lpn_id,line_id HAVING sum(book_delta)<>0;
    END IF;
    SELECT count(DISTINCT lpn_id) INTO qty FROM wms_storage_contents WHERE custody_id=site AND storage_day=closed_day;
  END IF;
  SELECT * INTO terms FROM wms_approved_rates
    WHERE custody_id=site AND country=region AND valid_from<=service_date AND service_date<valid_until;
  IF NOT FOUND THEN RETURN QUERY SELECT 'unpriced'::text,NULL::uuid; RETURN; END IF;
  price:=CASE basis WHEN 'receive_lpn' THEN terms.receive_lpn WHEN 'putaway_lpn' THEN terms.putaway_lpn
    WHEN 'pick_unit' THEN terms.pick_unit WHEN 'pack_order' THEN terms.pack_order
    WHEN 'ship_order' THEN terms.ship_order WHEN 'on_hand_lpn_day' THEN terms.on_hand_lpn_day END;
  INSERT INTO wms_unbilled(custody_id,card_id,event_id,storage_day,meter,quantity,unit_minor,service_day)
    VALUES (site,terms.id,source_id,closed_day,basis,qty,price,service_date) RETURNING id INTO entry;
  RETURN QUERY SELECT 'recorded'::text,entry;
END $$;


ALTER FUNCTION public.wms_record_charge(site uuid, source_id uuid, closed_day date) OWNER TO baseline_fixture_owner;

--
-- Name: wms_stage_inbound(uuid, text, text, text, text, text, text, text, text, text, text, text, text[], bigint[], text[]); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.wms_stage_inbound(link uuid, channel text, delivery text, digest_hex text, category text, ref text, related_ref text, sender text, recipient text, isa text, gs text, st text, products text[], amounts bigint[], measures text[]) RETURNS TABLE(document_id uuid, replay boolean)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE c wms_connections%ROWTYPE; prior uuid; doc uuid; is_retry boolean;
  merchant integer; i integer; product_id uuid; variant uuid;
BEGIN
  c:=wms_lock_connection(link,channel,'inbound');
  IF (channel<>'erp' AND sender IS DISTINCT FROM c.partner) OR recipient IS DISTINCT FROM c.receiver THEN
    RAISE EXCEPTION 'unavailable connection' USING ERRCODE='23514',CONSTRAINT='wms_connection_denied';
  END IF;
  SELECT r.document_id INTO prior FROM wms_integration_receipts r WHERE r.connection_id=link AND r.delivery_id=delivery;
  SELECT d.id INTO doc FROM wms_integration_documents d WHERE d.connection_id=link AND d.body_digest=digest_hex
    AND d.kind=category AND d.reference=ref;
  IF prior IS NOT NULL AND prior IS DISTINCT FROM doc THEN
    RAISE EXCEPTION 'conflicting delivery' USING ERRCODE='23505';
  END IF;
  is_retry:=doc IS NOT NULL;
  IF NOT is_retry THEN
    IF coalesce(cardinality(products),0) NOT BETWEEN 1 AND 50 OR array_ndims(products)<>1
      OR array_dims(products) IS DISTINCT FROM array_dims(measures)
      OR array_dims(products) IS DISTINCT FROM array_dims(amounts) OR array_lower(products,1)<>1 THEN
      RAISE EXCEPTION 'invalid lines' USING ERRCODE='23514';
    END IF;
    INSERT INTO wms_integration_documents(connection_id,custody_id,provider,kind,reference,related,
      interchange,group_control,transaction_control,body_digest)
      VALUES(link,c.custody_id,channel,category,ref,related_ref,isa,gs,st,digest_hex) RETURNING id INTO doc;
    SELECT cl.business_id INTO STRICT merchant FROM wms_custodies s JOIN wms_clients cl ON cl.id=s.client_id
      WHERE s.id=c.custody_id;
    FOR i IN 1..cardinality(products) LOOP
      SELECT s.id,s.variant_id INTO product_id,variant FROM wms_connection_items m
        JOIN wms_custody_items s ON s.id=m.sku_id AND s.custody_id=m.custody_id
        WHERE m.connection_id=link AND m.custody_id=c.custody_id AND m.external_item=products[i]
          AND s.base_uom=measures[i] AND (channel<>'shopify' OR s.base_uom='EA');
      IF NOT FOUND OR NOT wms_lock_variant(merchant,variant) THEN
        RAISE EXCEPTION 'unmapped item or unit' USING ERRCODE='23514';
      END IF;
      INSERT INTO wms_integration_lines(document_id,connection_id,custody_id,line_no,external_item,sku_id,base_uom,quantity)
        VALUES(doc,link,c.custody_id,i,products[i],product_id,measures[i],amounts[i]);
    END LOOP;
  END IF;
  IF prior IS NULL THEN
    INSERT INTO wms_integration_receipts(document_id,connection_id,custody_id,delivery_id)
      VALUES(doc,link,c.custody_id,delivery);
  END IF;
  RETURN QUERY SELECT doc,is_retry;
END $$;


ALTER FUNCTION public.wms_stage_inbound(link uuid, channel text, delivery text, digest_hex text, category text, ref text, related_ref text, sender text, recipient text, isa text, gs text, st text, products text[], amounts bigint[], measures text[]) OWNER TO baseline_fixture_owner;

--
-- Name: wms_validate_line(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.wms_validate_line() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  PERFORM 1 FROM wms_custodies WHERE id=NEW.custody_id AND active FOR UPDATE;
  IF NOT FOUND OR EXISTS (SELECT 1 FROM wms_movements WHERE id=NEW.operation_id) THEN
    RAISE EXCEPTION 'sealed receipt' USING ERRCODE='23514';
  END IF;
  PERFORM 1 FROM wms_custody_items s JOIN wms_uoms u ON u.item_id=s.item_id
    WHERE s.id=NEW.sku_id AND s.custody_id=NEW.custody_id AND u.code=NEW.uom
      AND (u.code<>s.base_uom OR (u.numerator=1 AND u.denominator=1))
      AND NEW.entered_quantity::numeric*u.numerator=NEW.book_delta::numeric*u.denominator
      AND s.track_lot=(NEW.lot IS NOT NULL)
      AND s.track_serial=(NEW.serial IS NOT NULL)
      AND s.track_expiry=(NEW.expires_on IS NOT NULL)
      AND (NOT s.track_serial OR NEW.book_delta=1);
  IF NOT FOUND THEN RAISE EXCEPTION 'tracking policy or conversion' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.wms_validate_line() OWNER TO baseline_fixture_owner;

--
-- Name: wms_validate_manifest(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.wms_validate_manifest() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE doc wms_out_orders%ROWTYPE;
BEGIN
  IF TG_TABLE_NAME='wms_out_orders' THEN
    doc:=NEW;
  ELSE
    SELECT * INTO STRICT doc FROM wms_out_orders WHERE id=NEW.order_id AND custody_id=NEW.custody_id;
  END IF;
  IF doc.line_count<>(SELECT count(*) FROM wms_out_lines WHERE order_id=doc.id)
    OR NOT EXISTS (SELECT 1 FROM wms_operations o JOIN wms_dispatch_grants g
      ON g.custody_id=o.custody_id AND g.user_id=o.actor_id
      WHERE o.id=doc.import_id AND o.custody_id=doc.custody_id AND o.kind='out_import' AND g.can_plan)
    THEN RAISE EXCEPTION 'incomplete or unauthorized manifest' USING ERRCODE='23514'; END IF;
  RETURN NULL;
END $$;


ALTER FUNCTION public.wms_validate_manifest() OWNER TO baseline_fixture_owner;

--
-- Name: wms_verify_variant(); Type: FUNCTION; Schema: public; Owner: baseline_fixture_owner
--

CREATE FUNCTION public.wms_verify_variant() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE owner_id integer;
BEGIN
  SELECT business_id INTO STRICT owner_id FROM wms_clients
    WHERE id=NEW.client_id AND tenant_id=NEW.tenant_id;
  IF owner_id IS NULL THEN
    IF NEW.variant_id IS NOT NULL THEN RAISE EXCEPTION 'invalid house SKU' USING ERRCODE='23514'; END IF;
  ELSE
    PERFORM 1 FROM business_product_variants v JOIN business_products p ON p.id=v.product_id
      WHERE v.id=NEW.variant_id AND p.business_id=owner_id AND p.is_active
        AND p.deleted_at IS NULL FOR SHARE OF p,v;
    IF NOT FOUND THEN RAISE EXCEPTION 'invalid merchant SKU' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION public.wms_verify_variant() OWNER TO baseline_fixture_owner;

--
-- Name: career_eeo_responses; Type: TABLE; Schema: careers_private; Owner: baseline_fixture_owner
--

CREATE TABLE careers_private.career_eeo_responses (
    id bigint NOT NULL,
    application_id bigint NOT NULL,
    ciphertext text NOT NULL,
    key_version text DEFAULT 'v1'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE careers_private.career_eeo_responses OWNER TO baseline_fixture_owner;

--
-- Name: TABLE career_eeo_responses; Type: COMMENT; Schema: careers_private; Owner: baseline_fixture_owner
--

COMMENT ON TABLE careers_private.career_eeo_responses IS 'Voluntary US EEO self-ID (Q7). Encrypted by the app. Never joined into employer-facing queries or model inputs.';


--
-- Name: career_eeo_responses_id_seq; Type: SEQUENCE; Schema: careers_private; Owner: baseline_fixture_owner
--

CREATE SEQUENCE careers_private.career_eeo_responses_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE careers_private.career_eeo_responses_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_eeo_responses_id_seq; Type: SEQUENCE OWNED BY; Schema: careers_private; Owner: baseline_fixture_owner
--

ALTER SEQUENCE careers_private.career_eeo_responses_id_seq OWNED BY careers_private.career_eeo_responses.id;


--
-- Name: _migrations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public._migrations (
    id integer NOT NULL,
    filename character varying(255) NOT NULL,
    applied_at timestamp with time zone DEFAULT now(),
    status character varying(20) DEFAULT 'applied'::character varying NOT NULL,
    checksum character(64),
    started_at timestamp with time zone,
    error text
);


ALTER TABLE public._migrations OWNER TO baseline_fixture_owner;

--
-- Name: _migrations_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public._migrations_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public._migrations_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: _migrations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public._migrations_id_seq OWNED BY public._migrations.id;


--
-- Name: ab_test_assignments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.ab_test_assignments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    test_id uuid NOT NULL,
    variant_id uuid NOT NULL,
    user_id uuid,
    session_id character varying(255),
    assigned_at timestamp with time zone DEFAULT now(),
    viewed_at timestamp with time zone,
    clicked_at timestamp with time zone,
    converted_at timestamp with time zone,
    order_id bigint,
    revenue_cents bigint,
    created_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.ab_test_assignments OWNER TO baseline_fixture_owner;

--
-- Name: ab_test_daily_metrics; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.ab_test_daily_metrics (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    variant_id uuid NOT NULL,
    metric_date date NOT NULL,
    new_assignments bigint DEFAULT 0,
    total_views bigint DEFAULT 0,
    total_clicks bigint DEFAULT 0,
    total_conversions bigint DEFAULT 0,
    total_revenue_cents bigint DEFAULT 0,
    conversion_rate numeric(5,2),
    click_through_rate numeric(5,2),
    average_order_value_cents bigint,
    created_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.ab_test_daily_metrics OWNER TO baseline_fixture_owner;

--
-- Name: ab_test_reports; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.ab_test_reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    test_id uuid NOT NULL,
    report_type character varying(50) NOT NULL,
    summary_json jsonb,
    statistical_results jsonb,
    recommendation text,
    created_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.ab_test_reports OWNER TO baseline_fixture_owner;

--
-- Name: ab_test_statistics; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.ab_test_statistics (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    test_id uuid NOT NULL,
    analysis_date timestamp with time zone DEFAULT now(),
    variant1_id uuid,
    variant1_conversions bigint,
    variant1_conversion_rate numeric(5,3),
    variant1_confidence_interval_lower numeric(5,3),
    variant1_confidence_interval_upper numeric(5,3),
    variant2_id uuid,
    variant2_conversions bigint,
    variant2_conversion_rate numeric(5,3),
    variant2_confidence_interval_lower numeric(5,3),
    variant2_confidence_interval_upper numeric(5,3),
    chi_square_statistic numeric(10,4),
    p_value numeric(10,6),
    degrees_of_freedom integer,
    relative_uplift_percentage numeric(5,2),
    is_statistically_significant boolean,
    confidence_level_achieved numeric(3,2),
    variant1_sample_size bigint,
    variant2_sample_size bigint,
    total_sample_size bigint,
    created_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.ab_test_statistics OWNER TO baseline_fixture_owner;

--
-- Name: ab_test_variants; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.ab_test_variants (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    test_id uuid NOT NULL,
    variant_name character varying(255) NOT NULL,
    is_control boolean DEFAULT false,
    discount_code_id bigint,
    discount_percentage numeric(5,2),
    discount_fixed_amount_cents bigint,
    discount_description text,
    views_count bigint DEFAULT 0,
    clicks_count bigint DEFAULT 0,
    conversions_count bigint DEFAULT 0,
    revenue_cents bigint DEFAULT 0,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.ab_test_variants OWNER TO baseline_fixture_owner;

--
-- Name: ab_tests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.ab_tests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    helper_id uuid NOT NULL,
    test_name character varying(255) NOT NULL,
    description text,
    test_type character varying(50) NOT NULL,
    status character varying(50) DEFAULT 'draft'::character varying NOT NULL,
    start_date timestamp with time zone,
    end_date timestamp with time zone,
    planned_duration_days integer,
    target_audience character varying(100),
    traffic_allocation_percentage integer DEFAULT 100,
    min_sample_size integer DEFAULT 100,
    confidence_level numeric(3,2) DEFAULT 0.95,
    power numeric(3,2) DEFAULT 0.80,
    expected_effect_size numeric(5,3),
    winner_id uuid,
    statistically_significant boolean DEFAULT false,
    p_value numeric(10,6),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.ab_tests OWNER TO baseline_fixture_owner;

--
-- Name: access_backfill_exceptions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.access_backfill_exceptions (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    reason character varying(60) NOT NULL,
    run_id bigint,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    resolved_at timestamp with time zone,
    resolved_by uuid
);


ALTER TABLE public.access_backfill_exceptions OWNER TO baseline_fixture_owner;

--
-- Name: access_backfill_exceptions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.access_backfill_exceptions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.access_backfill_exceptions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: access_backfill_exceptions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.access_backfill_exceptions_id_seq OWNED BY public.access_backfill_exceptions.id;


--
-- Name: access_backfill_runs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.access_backfill_runs (
    id bigint NOT NULL,
    mode character varying(10) NOT NULL,
    status character varying(20) DEFAULT 'running'::character varying NOT NULL,
    checkpoint_user_id uuid,
    counts jsonb DEFAULT '{}'::jsonb NOT NULL,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    last_error character varying(500),
    CONSTRAINT access_backfill_runs_mode_check CHECK (((mode)::text = ANY ((ARRAY['dry_run'::character varying, 'apply'::character varying])::text[]))),
    CONSTRAINT access_backfill_runs_status_check CHECK (((status)::text = ANY ((ARRAY['running'::character varying, 'completed'::character varying, 'failed'::character varying])::text[])))
);


ALTER TABLE public.access_backfill_runs OWNER TO baseline_fixture_owner;

--
-- Name: access_backfill_runs_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.access_backfill_runs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.access_backfill_runs_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: access_backfill_runs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.access_backfill_runs_id_seq OWNED BY public.access_backfill_runs.id;


--
-- Name: access_decision_quality_samples; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.access_decision_quality_samples (
    id bigint NOT NULL,
    run_id uuid NOT NULL,
    source text NOT NULL,
    decision_id bigint NOT NULL,
    request_id text NOT NULL,
    capability text NOT NULL,
    period_start date NOT NULL,
    period_end date NOT NULL,
    sampled_by uuid,
    sampled_at timestamp with time zone DEFAULT now() NOT NULL,
    review_outcome text DEFAULT 'pending'::text NOT NULL,
    review_note text,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT access_decision_quality_samples_review_outcome_check CHECK ((review_outcome = ANY (ARRAY['pending'::text, 'confirmed'::text, 'concern'::text]))),
    CONSTRAINT access_decision_quality_samples_review_shape CHECK ((((review_outcome = 'pending'::text) AND (reviewed_by IS NULL) AND (reviewed_at IS NULL)) OR ((review_outcome <> 'pending'::text) AND (reviewed_by IS NOT NULL) AND (reviewed_at IS NOT NULL)))),
    CONSTRAINT access_decision_quality_samples_source_check CHECK ((source = ANY (ARRAY['access'::text, 'provisioning'::text])))
);


ALTER TABLE public.access_decision_quality_samples OWNER TO baseline_fixture_owner;

--
-- Name: access_decision_quality_samples_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.access_decision_quality_samples_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.access_decision_quality_samples_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: access_decision_quality_samples_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.access_decision_quality_samples_id_seq OWNED BY public.access_decision_quality_samples.id;


--
-- Name: access_gate_attempts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.access_gate_attempts (
    id bigint NOT NULL,
    ip character varying(64) NOT NULL,
    user_agent text,
    claimed_name character varying(120) NOT NULL,
    normalized_name character varying(120) NOT NULL,
    scope character varying(32) NOT NULL,
    success boolean NOT NULL,
    error_code character varying(48),
    matched_user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT access_gate_attempts_scope_check CHECK (((scope)::text = ANY ((ARRAY['operations'::character varying, 'compliance'::character varying, 'admin_portal'::character varying])::text[])))
);


ALTER TABLE public.access_gate_attempts OWNER TO baseline_fixture_owner;

--
-- Name: access_gate_attempts_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.access_gate_attempts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.access_gate_attempts_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: access_gate_attempts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.access_gate_attempts_id_seq OWNED BY public.access_gate_attempts.id;


--
-- Name: access_gate_lockouts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.access_gate_lockouts (
    id bigint NOT NULL,
    ip character varying(64) NOT NULL,
    normalized_name character varying(120) NOT NULL,
    display_name character varying(120) NOT NULL,
    fail_count integer DEFAULT 1 NOT NULL,
    first_fail_at timestamp with time zone DEFAULT now() NOT NULL,
    last_fail_at timestamp with time zone DEFAULT now() NOT NULL,
    locked_until timestamp with time zone,
    lifted_at timestamp with time zone,
    lifted_by_user_id uuid,
    lift_reason text,
    lift_source character varying(24),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT access_gate_lockouts_lift_source_check CHECK (((lift_source IS NULL) OR ((lift_source)::text = ANY ((ARRAY['super_admin_ui'::character varying, 'recovery_email'::character varying, 'cli'::character varying, 'auto_window_expired'::character varying])::text[]))))
);


ALTER TABLE public.access_gate_lockouts OWNER TO baseline_fixture_owner;

--
-- Name: access_gate_lockouts_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.access_gate_lockouts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.access_gate_lockouts_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: access_gate_lockouts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.access_gate_lockouts_id_seq OWNED BY public.access_gate_lockouts.id;


--
-- Name: access_gate_recovery_tokens; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.access_gate_recovery_tokens (
    id uuid NOT NULL,
    token_hash text NOT NULL,
    recovery_email character varying(255) NOT NULL,
    scope_ip character varying(64),
    scope_normalized_name character varying(120),
    requested_ip character varying(64),
    expires_at timestamp with time zone NOT NULL,
    used_at timestamp with time zone,
    used_ip character varying(64),
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.access_gate_recovery_tokens OWNER TO baseline_fixture_owner;

--
-- Name: access_grant_change_followups; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.access_grant_change_followups (
    id bigint NOT NULL,
    change_id bigint NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    note text,
    completed_by uuid,
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT access_grant_change_followups_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'done'::character varying])::text[])))
);


ALTER TABLE public.access_grant_change_followups OWNER TO baseline_fixture_owner;

--
-- Name: access_grant_change_followups_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.access_grant_change_followups_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.access_grant_change_followups_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: access_grant_change_followups_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.access_grant_change_followups_id_seq OWNED BY public.access_grant_change_followups.id;


--
-- Name: access_grant_changes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.access_grant_changes (
    id bigint NOT NULL,
    grant_id bigint NOT NULL,
    user_id uuid NOT NULL,
    capability character varying(80) NOT NULL,
    action character varying(20) NOT NULL,
    from_status character varying(20) NOT NULL,
    to_status character varying(20) NOT NULL,
    actor_id uuid,
    reason_code character varying(60),
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT access_grant_changes_action_check CHECK (((action)::text = ANY ((ARRAY['suspend'::character varying, 'revoke'::character varying, 'reinstate'::character varying, 'expire'::character varying])::text[])))
);


ALTER TABLE public.access_grant_changes OWNER TO baseline_fixture_owner;

--
-- Name: access_grant_changes_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.access_grant_changes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.access_grant_changes_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: access_grant_changes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.access_grant_changes_id_seq OWNED BY public.access_grant_changes.id;


--
-- Name: access_grants; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.access_grants (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    capability character varying(80) NOT NULL,
    subject_type character varying(30) DEFAULT 'self'::character varying NOT NULL,
    subject_id character varying(64),
    subject_key character varying(120) NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    provenance character varying(40) NOT NULL,
    provenance_reason character varying(60),
    source_request_id bigint,
    source_decision_id bigint,
    policy_version character varying(60),
    granted_by uuid,
    granted_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone,
    status_changed_at timestamp with time zone,
    status_changed_by uuid,
    status_reason_code character varying(60),
    version integer DEFAULT 1 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT access_grants_provenance_check CHECK (((provenance)::text = ANY ((ARRAY['request'::character varying, 'legacy_backfill'::character varying, 'admin'::character varying])::text[]))),
    CONSTRAINT access_grants_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'suspended'::character varying, 'revoked'::character varying, 'expired'::character varying])::text[]))),
    CONSTRAINT access_grants_subject_shape CHECK (((((subject_type)::text = 'self'::text) AND (subject_id IS NULL) AND ((subject_key)::text = 'self'::text)) OR (((subject_type)::text <> 'self'::text) AND (subject_id IS NOT NULL) AND ((subject_key)::text = (((subject_type)::text || ':'::text) || (subject_id)::text))))),
    CONSTRAINT access_grants_subject_type_check CHECK (((subject_type)::text = ANY ((ARRAY['self'::character varying, 'business'::character varying, 'business_proposal'::character varying, 'restaurant_location'::character varying, 'franchise_application'::character varying])::text[])))
);


ALTER TABLE public.access_grants OWNER TO baseline_fixture_owner;

--
-- Name: access_grants_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.access_grants_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.access_grants_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: access_grants_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.access_grants_id_seq OWNED BY public.access_grants.id;


--
-- Name: access_idempotency_keys; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.access_idempotency_keys (
    actor_id uuid NOT NULL,
    idem_key character varying(128) NOT NULL,
    action character varying(60) NOT NULL,
    fingerprint character(64) NOT NULL,
    status_code integer NOT NULL,
    response jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.access_idempotency_keys OWNER TO baseline_fixture_owner;

--
-- Name: access_information_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.access_information_requests (
    id bigint NOT NULL,
    request_id bigint NOT NULL,
    round integer NOT NULL,
    template_key character varying(60),
    question text NOT NULL,
    asked_by uuid,
    asked_at timestamp with time zone DEFAULT now() NOT NULL,
    due_at timestamp with time zone,
    answers_at_ask jsonb DEFAULT '{}'::jsonb NOT NULL,
    responded_at timestamp with time zone,
    answers_at_response jsonb,
    reminder_count integer DEFAULT 0 NOT NULL,
    last_reminder_at timestamp with time zone,
    status character varying(20) DEFAULT 'open'::character varying NOT NULL,
    CONSTRAINT access_information_requests_question_check CHECK (((char_length(question) >= 1) AND (char_length(question) <= 1000))),
    CONSTRAINT access_information_requests_reminder_count_check CHECK ((reminder_count >= 0)),
    CONSTRAINT access_information_requests_response_shape CHECK ((((status)::text <> 'answered'::text) OR ((responded_at IS NOT NULL) AND (answers_at_response IS NOT NULL)))),
    CONSTRAINT access_information_requests_round_check CHECK ((round >= 1)),
    CONSTRAINT access_information_requests_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'answered'::character varying, 'superseded'::character varying])::text[])))
);


ALTER TABLE public.access_information_requests OWNER TO baseline_fixture_owner;

--
-- Name: access_information_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.access_information_requests_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.access_information_requests_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: access_information_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.access_information_requests_id_seq OWNED BY public.access_information_requests.id;


--
-- Name: access_outbox; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.access_outbox (
    id bigint NOT NULL,
    event_type character varying(60) NOT NULL,
    user_id uuid NOT NULL,
    request_id bigint,
    grant_id bigint,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    dedupe_key character varying(200) NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    last_error character varying(500),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    sent_at timestamp with time zone,
    CONSTRAINT access_outbox_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'sent'::character varying, 'failed'::character varying])::text[])))
);


ALTER TABLE public.access_outbox OWNER TO baseline_fixture_owner;

--
-- Name: access_outbox_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.access_outbox_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.access_outbox_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: access_outbox_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.access_outbox_id_seq OWNED BY public.access_outbox.id;


--
-- Name: access_policy_rollback_plans; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.access_policy_rollback_plans (
    id bigint NOT NULL,
    capability character varying(80) NOT NULL,
    target_version character varying(80) NOT NULL,
    current_version character varying(80) NOT NULL,
    plan jsonb NOT NULL,
    planned_by uuid,
    note text,
    planned_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.access_policy_rollback_plans OWNER TO baseline_fixture_owner;

--
-- Name: access_policy_rollback_plans_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.access_policy_rollback_plans_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.access_policy_rollback_plans_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: access_policy_rollback_plans_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.access_policy_rollback_plans_id_seq OWNED BY public.access_policy_rollback_plans.id;


--
-- Name: access_policy_versions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.access_policy_versions (
    id bigint NOT NULL,
    capability character varying(80) NOT NULL,
    version character varying(80) NOT NULL,
    form jsonb DEFAULT '{"fields": []}'::jsonb NOT NULL,
    activation_requirements jsonb DEFAULT '[]'::jsonb NOT NULL,
    recorded_by uuid,
    note text,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.access_policy_versions OWNER TO baseline_fixture_owner;

--
-- Name: access_policy_versions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.access_policy_versions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.access_policy_versions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: access_policy_versions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.access_policy_versions_id_seq OWNED BY public.access_policy_versions.id;


--
-- Name: access_projection_versions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.access_projection_versions (
    user_id uuid NOT NULL,
    version bigint DEFAULT 1 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.access_projection_versions OWNER TO baseline_fixture_owner;

--
-- Name: access_request_attachments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.access_request_attachments (
    id bigint NOT NULL,
    request_id bigint NOT NULL,
    file_name character varying(255) NOT NULL,
    mime_type character varying(120) NOT NULL,
    size_bytes bigint NOT NULL,
    storage_key text NOT NULL,
    uploaded_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    restricted boolean DEFAULT false NOT NULL,
    restricted_by uuid,
    restricted_at timestamp with time zone,
    encrypted_storage_key text,
    encrypted_payload_format text,
    encrypted_at timestamp with time zone,
    CONSTRAINT access_request_attachment_shadow_check CHECK ((((encrypted_storage_key IS NULL) AND (encrypted_payload_format IS NULL) AND (encrypted_at IS NULL)) OR ((encrypted_storage_key IS NOT NULL) AND (encrypted_payload_format IS NOT NULL) AND (encrypted_storage_key ~ '^private/encrypted-access-request-attachments/[a-f0-9]{64}\.enc$'::text) AND (encrypted_payload_format = 'access-request-attachment-v2'::text) AND (encrypted_at IS NOT NULL)))),
    CONSTRAINT access_request_attachments_size_bytes_check CHECK ((size_bytes > 0))
);


ALTER TABLE public.access_request_attachments OWNER TO baseline_fixture_owner;

--
-- Name: access_request_attachments_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.access_request_attachments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.access_request_attachments_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: access_request_attachments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.access_request_attachments_id_seq OWNED BY public.access_request_attachments.id;


--
-- Name: access_request_decisions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.access_request_decisions (
    id bigint NOT NULL,
    request_id bigint NOT NULL,
    action character varying(40) NOT NULL,
    from_status character varying(30),
    to_status character varying(30) NOT NULL,
    request_version integer NOT NULL,
    actor_id uuid,
    actor_type character varying(20) NOT NULL,
    reviewer_authority character varying(60),
    evidence_revision integer,
    policy_version character varying(60),
    public_reason_code character varying(60),
    internal_note character varying(2000),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT access_request_decisions_actor_type_check CHECK (((actor_type)::text = ANY ((ARRAY['applicant'::character varying, 'reviewer'::character varying, 'system'::character varying])::text[])))
);


ALTER TABLE public.access_request_decisions OWNER TO baseline_fixture_owner;

--
-- Name: access_request_decisions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.access_request_decisions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.access_request_decisions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: access_request_decisions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.access_request_decisions_id_seq OWNED BY public.access_request_decisions.id;


--
-- Name: access_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.access_requests (
    id bigint NOT NULL,
    applicant_id uuid NOT NULL,
    capability character varying(80) NOT NULL,
    subject_type character varying(30) DEFAULT 'self'::character varying NOT NULL,
    subject_id character varying(64),
    subject_key character varying(120) NOT NULL,
    status character varying(30) DEFAULT 'draft'::character varying NOT NULL,
    policy_version character varying(60) NOT NULL,
    answers jsonb DEFAULT '{}'::jsonb NOT NULL,
    evidence_revision integer DEFAULT 1 NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    public_reason_code character varying(60),
    information_request character varying(1000),
    source character varying(30) DEFAULT 'in_context'::character varying NOT NULL,
    return_to character varying(500),
    assigned_reviewer_id uuid,
    submitted_at timestamp with time zone,
    decided_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    escalated_at timestamp with time zone,
    escalation_reason character varying(1000),
    escalated_by uuid,
    duplicate_of_id bigint,
    reapply_after timestamp with time zone,
    CONSTRAINT access_requests_duplicate_of_not_self CHECK (((duplicate_of_id IS NULL) OR (duplicate_of_id <> id))),
    CONSTRAINT access_requests_evidence_revision_check CHECK ((evidence_revision >= 1)),
    CONSTRAINT access_requests_source_check CHECK (((source)::text = ANY ((ARRAY['signup'::character varying, 'in_context'::character varying, 'settings'::character varying, 'legacy_backfill'::character varying, 'admin'::character varying])::text[]))),
    CONSTRAINT access_requests_status_check CHECK (((status)::text = ANY ((ARRAY['draft'::character varying, 'submitted'::character varying, 'in_review'::character varying, 'needs_information'::character varying, 'approved'::character varying, 'declined'::character varying, 'withdrawn'::character varying])::text[]))),
    CONSTRAINT access_requests_subject_shape CHECK (((((subject_type)::text = 'self'::text) AND (subject_id IS NULL) AND ((subject_key)::text = 'self'::text)) OR (((subject_type)::text <> 'self'::text) AND (subject_id IS NOT NULL) AND ((subject_key)::text = (((subject_type)::text || ':'::text) || (subject_id)::text))))),
    CONSTRAINT access_requests_subject_type_check CHECK (((subject_type)::text = ANY ((ARRAY['self'::character varying, 'business'::character varying, 'business_proposal'::character varying, 'restaurant_location'::character varying])::text[]))),
    CONSTRAINT access_requests_version_check CHECK ((version >= 1))
);


ALTER TABLE public.access_requests OWNER TO baseline_fixture_owner;

--
-- Name: access_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.access_requests_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.access_requests_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: access_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.access_requests_id_seq OWNED BY public.access_requests.id;


--
-- Name: access_signup_intents; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.access_signup_intents (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    intent character varying(40) NOT NULL,
    capability character varying(80),
    return_to character varying(500),
    source character varying(40) DEFAULT 'signup'::character varying NOT NULL,
    request_id bigint,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    consumed_at timestamp with time zone,
    CONSTRAINT access_signup_intents_intent_check CHECK (((intent)::text ~ '^[a-z][a-z0-9_]*$'::text))
);


ALTER TABLE public.access_signup_intents OWNER TO baseline_fixture_owner;

--
-- Name: access_signup_intents_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.access_signup_intents_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.access_signup_intents_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: access_signup_intents_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.access_signup_intents_id_seq OWNED BY public.access_signup_intents.id;


--
-- Name: activity_outbox; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.activity_outbox (
    id bigint NOT NULL,
    event_id uuid NOT NULL,
    user_id uuid NOT NULL,
    event_name text NOT NULL,
    props jsonb NOT NULL,
    trusted_signals text[] DEFAULT '{}'::text[] NOT NULL,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.activity_outbox OWNER TO baseline_fixture_owner;

--
-- Name: activity_outbox_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.activity_outbox_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.activity_outbox_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: activity_outbox_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.activity_outbox_id_seq OWNED BY public.activity_outbox.id;


--
-- Name: activity_tracking_rollout; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.activity_tracking_rollout (
    id smallint NOT NULL,
    state text DEFAULT 'draft'::text NOT NULL,
    policy_version text NOT NULL,
    planned_effective_at timestamp with time zone,
    first_notice_sent_at timestamp with time zone,
    last_notice_sent_at timestamp with time zone,
    effective_at timestamp with time zone,
    legal_review_ref text,
    translations_reviewed boolean DEFAULT false NOT NULL,
    rights_verified boolean DEFAULT false NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT activity_tracking_rollout_check CHECK (((effective_at IS NULL) OR ((last_notice_sent_at IS NOT NULL) AND (planned_effective_at IS NOT NULL) AND (effective_at >= (last_notice_sent_at + '14 days'::interval)) AND (effective_at >= planned_effective_at)))),
    CONSTRAINT activity_tracking_rollout_check1 CHECK (((state <> ALL (ARRAY['notice_complete'::text, 'effective'::text])) OR (effective_at IS NOT NULL))),
    CONSTRAINT activity_tracking_rollout_id_check CHECK ((id = 1)),
    CONSTRAINT activity_tracking_rollout_state_check CHECK ((state = ANY (ARRAY['draft'::text, 'notice_scheduled'::text, 'notice_sending'::text, 'notice_complete'::text, 'effective'::text, 'paused'::text])))
);


ALTER TABLE public.activity_tracking_rollout OWNER TO baseline_fixture_owner;

--
-- Name: admin_account_request_break_glass; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.admin_account_request_break_glass (
    id bigint NOT NULL,
    request_id uuid NOT NULL,
    sealed_by uuid NOT NULL,
    sealed_at timestamp with time zone DEFAULT now() NOT NULL,
    seal_reason text NOT NULL,
    unlocked_by uuid,
    unlocked_at timestamp with time zone,
    unlock_reason text,
    alert_sent_at timestamp with time zone
);


ALTER TABLE public.admin_account_request_break_glass OWNER TO baseline_fixture_owner;

--
-- Name: admin_account_request_break_glass_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.admin_account_request_break_glass_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.admin_account_request_break_glass_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: admin_account_request_break_glass_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.admin_account_request_break_glass_id_seq OWNED BY public.admin_account_request_break_glass.id;


--
-- Name: admin_account_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.admin_account_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    action_type text NOT NULL,
    payload jsonb NOT NULL,
    requested_by uuid NOT NULL,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone,
    self_approved boolean DEFAULT false NOT NULL,
    reject_reason text,
    expires_at timestamp with time zone DEFAULT (now() + '7 days'::interval) NOT NULL,
    executed_at timestamp with time zone,
    result_user_id uuid,
    CONSTRAINT admin_account_requests_action_type_check CHECK ((action_type = ANY (ARRAY['create_admin_account'::text, 'enable_admin_account'::text, 'restore_admin_account'::text, 'promote_to_admin'::text, 'promote_to_super_admin'::text, 'disable_super_admin'::text, 'demote_super_admin'::text]))),
    CONSTRAINT admin_account_requests_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'expired'::text, 'cancelled'::text])))
);


ALTER TABLE public.admin_account_requests OWNER TO baseline_fixture_owner;

--
-- Name: admin_activity_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.admin_activity_log (
    id integer NOT NULL,
    admin_id uuid NOT NULL,
    action character varying(100) NOT NULL,
    target_type character varying(50) NOT NULL,
    target_id text NOT NULL,
    details jsonb,
    ip_address character varying(45),
    created_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.admin_activity_log OWNER TO baseline_fixture_owner;

--
-- Name: admin_activity_log_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.admin_activity_log_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.admin_activity_log_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: admin_activity_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.admin_activity_log_id_seq OWNED BY public.admin_activity_log.id;


--
-- Name: admin_api_keys; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.admin_api_keys (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    admin_id uuid NOT NULL,
    name text NOT NULL,
    key_hash text NOT NULL,
    prefix text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_used_at timestamp with time zone,
    expires_at timestamp with time zone,
    revoked_at timestamp with time zone
);


ALTER TABLE public.admin_api_keys OWNER TO baseline_fixture_owner;

--
-- Name: admin_audit_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.admin_audit_log (
    id bigint NOT NULL,
    admin_id uuid NOT NULL,
    action character varying(100) NOT NULL,
    target_type character varying(50),
    target_id text,
    before_state jsonb,
    after_state jsonb,
    ip_hash character varying(64),
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    description text,
    ip_address inet,
    user_agent text,
    previous_hash character varying(64),
    entry_hash character varying(64),
    target_key character varying(160),
    details jsonb,
    admin_user_id uuid,
    entity_type character varying(80),
    entity_id text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    impersonated_by uuid,
    target_bigint bigint
);


ALTER TABLE public.admin_audit_log OWNER TO baseline_fixture_owner;

--
-- Name: admin_audit_log_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.admin_audit_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.admin_audit_log_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: admin_audit_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.admin_audit_log_id_seq OWNED BY public.admin_audit_log.id;


--
-- Name: admin_chat_access_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.admin_chat_access_log (
    id bigint NOT NULL,
    admin_id uuid NOT NULL,
    session_id uuid NOT NULL,
    accessed_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    access_type character varying(50) NOT NULL,
    reason character varying(255),
    ip_hash character varying(64),
    duration_seconds integer,
    CONSTRAINT admin_chat_access_log_access_type_check CHECK (((access_type)::text = ANY ((ARRAY['view'::character varying, 'export'::character varying, 'moderate'::character varying, 'escalate'::character varying])::text[])))
);


ALTER TABLE public.admin_chat_access_log OWNER TO baseline_fixture_owner;

--
-- Name: admin_chat_access_log_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.admin_chat_access_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.admin_chat_access_log_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: admin_chat_access_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.admin_chat_access_log_id_seq OWNED BY public.admin_chat_access_log.id;


--
-- Name: admin_conversation_access_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.admin_conversation_access_log (
    id bigint NOT NULL,
    admin_id uuid NOT NULL,
    conversation_id uuid,
    guest_session_id uuid,
    reason text NOT NULL,
    ip_address text,
    user_agent text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT admin_conv_access_target_chk CHECK (((conversation_id IS NOT NULL) OR (guest_session_id IS NOT NULL)))
);


ALTER TABLE public.admin_conversation_access_log OWNER TO baseline_fixture_owner;

--
-- Name: admin_conversation_access_log_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.admin_conversation_access_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.admin_conversation_access_log_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: admin_conversation_access_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.admin_conversation_access_log_id_seq OWNED BY public.admin_conversation_access_log.id;


--
-- Name: admin_customer_alert_rules; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.admin_customer_alert_rules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    admin_id uuid NOT NULL,
    customer_id uuid,
    source text NOT NULL,
    statuses text[] NOT NULL,
    min_age_minutes integer DEFAULT 0 NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_evaluated_at timestamp with time zone,
    CONSTRAINT admin_customer_alert_rules_global_scope CHECK (((customer_id IS NOT NULL) OR (source = ANY (ARRAY['anomaliesFinancial'::text, 'anomaliesSecurity'::text])))),
    CONSTRAINT admin_customer_alert_rules_min_age_minutes_check CHECK (((min_age_minutes >= 0) AND (min_age_minutes <= 43200)))
);


ALTER TABLE public.admin_customer_alert_rules OWNER TO baseline_fixture_owner;

--
-- Name: admin_customer_tasks; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.admin_customer_tasks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    customer_id uuid NOT NULL,
    title text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    priority text DEFAULT 'normal'::text NOT NULL,
    assigned_to uuid NOT NULL,
    created_by uuid NOT NULL,
    due_at timestamp with time zone,
    resolution text,
    related_source text,
    related_id text,
    idempotency_key uuid NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    CONSTRAINT admin_customer_tasks_priority_check CHECK ((priority = ANY (ARRAY['normal'::text, 'high'::text, 'urgent'::text]))),
    CONSTRAINT admin_customer_tasks_status_check CHECK ((status = ANY (ARRAY['open'::text, 'in_progress'::text, 'completed'::text, 'cancelled'::text]))),
    CONSTRAINT admin_customer_tasks_title_check CHECK (((length(title) >= 1) AND (length(title) <= 240)))
);


ALTER TABLE public.admin_customer_tasks OWNER TO baseline_fixture_owner;

--
-- Name: admin_notification_prefs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.admin_notification_prefs (
    admin_id uuid NOT NULL,
    notify_payout_failures boolean DEFAULT true NOT NULL,
    notify_incidents boolean DEFAULT true NOT NULL,
    notify_new_admins boolean DEFAULT false NOT NULL,
    notify_disputes boolean DEFAULT true NOT NULL,
    email_notifications boolean DEFAULT true NOT NULL,
    sms_notifications boolean DEFAULT false NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    notify_metric_alerts boolean DEFAULT true NOT NULL,
    incident_types text[] DEFAULT ARRAY['*'::text] NOT NULL,
    safety_on_call boolean DEFAULT false NOT NULL
);


ALTER TABLE public.admin_notification_prefs OWNER TO baseline_fixture_owner;

--
-- Name: admin_operational_notice_acks; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.admin_operational_notice_acks (
    notice_id bigint NOT NULL,
    user_id uuid NOT NULL,
    acknowledged_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.admin_operational_notice_acks OWNER TO baseline_fixture_owner;

--
-- Name: admin_operational_notices; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.admin_operational_notices (
    id bigint NOT NULL,
    notice_key text NOT NULL,
    category text NOT NULL,
    title_key text NOT NULL,
    body_key text NOT NULL,
    params jsonb DEFAULT '{}'::jsonb NOT NULL,
    audience_permission text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone,
    CONSTRAINT admin_operational_notices_category_check CHECK ((category = ANY (ARRAY['analytics'::text, 'growth'::text, 'operations'::text])))
);


ALTER TABLE public.admin_operational_notices OWNER TO baseline_fixture_owner;

--
-- Name: admin_operational_notices_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.admin_operational_notices_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.admin_operational_notices_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: admin_operational_notices_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.admin_operational_notices_id_seq OWNED BY public.admin_operational_notices.id;


--
-- Name: admin_passkey_challenges; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.admin_passkey_challenges (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid,
    challenge text NOT NULL,
    purpose character varying(32) NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT admin_passkey_challenges_purpose_check CHECK (((purpose)::text = ANY ((ARRAY['registration'::character varying, 'authentication'::character varying])::text[])))
);


ALTER TABLE public.admin_passkey_challenges OWNER TO baseline_fixture_owner;

--
-- Name: admin_passkeys; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.admin_passkeys (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    credential_id text NOT NULL,
    public_key bytea NOT NULL,
    counter bigint DEFAULT 0 NOT NULL,
    transports text[] DEFAULT '{}'::text[] NOT NULL,
    device_name character varying(120) DEFAULT 'Admin passkey'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_used_at timestamp with time zone,
    revoked_at timestamp with time zone,
    backed_up boolean,
    device_type text,
    aaguid text
);


ALTER TABLE public.admin_passkeys OWNER TO baseline_fixture_owner;

--
-- Name: admin_permission_grants; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.admin_permission_grants (
    id bigint NOT NULL,
    grantor_id uuid NOT NULL,
    grantee_id uuid NOT NULL,
    permissions jsonb DEFAULT '[]'::jsonb NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    revoked_by uuid,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    region_id integer
);


ALTER TABLE public.admin_permission_grants OWNER TO baseline_fixture_owner;

--
-- Name: admin_permission_grants_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.admin_permission_grants_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.admin_permission_grants_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: admin_permission_grants_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.admin_permission_grants_id_seq OWNED BY public.admin_permission_grants.id;


--
-- Name: admin_phone_verification_challenges; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.admin_phone_verification_challenges (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    user_id uuid NOT NULL,
    created_by_admin_id uuid NOT NULL,
    phone_number character varying(20) NOT NULL,
    code_hash character(64) NOT NULL,
    reason character varying(500) NOT NULL,
    provider character varying(40) DEFAULT 'aws_end_user_messaging_sms'::character varying NOT NULL,
    provider_message_id character varying(255),
    delivery_status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    max_attempts integer DEFAULT 5 NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    verified_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT admin_phone_verification_challenges_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT admin_phone_verification_challenges_delivery_status_check CHECK (((delivery_status)::text = ANY ((ARRAY['pending'::character varying, 'sent'::character varying, 'failed'::character varying, 'verified'::character varying, 'expired'::character varying])::text[]))),
    CONSTRAINT admin_phone_verification_challenges_max_attempts_check CHECK ((max_attempts > 0))
);


ALTER TABLE public.admin_phone_verification_challenges OWNER TO baseline_fixture_owner;

--
-- Name: admin_regions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.admin_regions (
    id integer NOT NULL,
    name character varying(100) NOT NULL,
    description text,
    boundary_definition jsonb NOT NULL,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    country_code character varying(2),
    CONSTRAINT admin_regions_country_code_fmt CHECK (((country_code IS NULL) OR ((country_code)::text ~ '^[A-Z]{2}$'::text)))
);


ALTER TABLE public.admin_regions OWNER TO baseline_fixture_owner;

--
-- Name: admin_regions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.admin_regions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.admin_regions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: admin_regions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.admin_regions_id_seq OWNED BY public.admin_regions.id;


--
-- Name: admin_search_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.admin_search_log (
    id bigint NOT NULL,
    admin_id uuid NOT NULL,
    query text NOT NULL,
    entity_types text[] DEFAULT '{}'::text[] NOT NULL,
    result_count integer DEFAULT 0 NOT NULL,
    ip_address inet,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.admin_search_log OWNER TO baseline_fixture_owner;

--
-- Name: admin_search_log_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.admin_search_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.admin_search_log_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: admin_search_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.admin_search_log_id_seq OWNED BY public.admin_search_log.id;


--
-- Name: admin_session_allowlist; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.admin_session_allowlist (
    id integer NOT NULL,
    user_id uuid NOT NULL,
    entry_type character varying(16) NOT NULL,
    value character varying(255) NOT NULL,
    label character varying(120),
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT admin_session_allowlist_entry_type_check CHECK (((entry_type)::text = ANY ((ARRAY['ip'::character varying, 'cidr'::character varying, 'device'::character varying])::text[])))
);


ALTER TABLE public.admin_session_allowlist OWNER TO baseline_fixture_owner;

--
-- Name: admin_session_allowlist_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.admin_session_allowlist_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.admin_session_allowlist_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: admin_session_allowlist_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.admin_session_allowlist_id_seq OWNED BY public.admin_session_allowlist.id;


--
-- Name: admin_tab_prefs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.admin_tab_prefs (
    admin_id uuid NOT NULL,
    tab_key text NOT NULL,
    is_essential boolean DEFAULT true NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.admin_tab_prefs OWNER TO baseline_fixture_owner;

--
-- Name: admin_user_action_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.admin_user_action_log (
    id bigint NOT NULL,
    admin_id uuid,
    target_user_id uuid,
    action_type character varying(64) NOT NULL,
    field_name character varying(100),
    old_value text,
    new_value text,
    notes text,
    ip_address inet,
    region_id integer,
    user_notified boolean DEFAULT false NOT NULL,
    notification_id bigint,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    impersonated_by uuid
);


ALTER TABLE public.admin_user_action_log OWNER TO baseline_fixture_owner;

--
-- Name: admin_user_action_log_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.admin_user_action_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.admin_user_action_log_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: admin_user_action_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.admin_user_action_log_id_seq OWNED BY public.admin_user_action_log.id;


--
-- Name: admin_user_case_owner; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.admin_user_case_owner (
    target_user_id uuid NOT NULL,
    owner_admin_id uuid NOT NULL,
    assigned_at timestamp with time zone DEFAULT now() NOT NULL,
    assigned_by uuid
);


ALTER TABLE public.admin_user_case_owner OWNER TO baseline_fixture_owner;

--
-- Name: admin_user_notes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.admin_user_notes (
    id bigint NOT NULL,
    target_user_id uuid NOT NULL,
    admin_id uuid NOT NULL,
    note_text text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    is_pinned boolean DEFAULT false NOT NULL,
    pinned_at timestamp with time zone,
    pinned_by uuid,
    CONSTRAINT admin_user_notes_note_text_check CHECK (((char_length(note_text) >= 1) AND (char_length(note_text) <= 4000)))
);


ALTER TABLE public.admin_user_notes OWNER TO baseline_fixture_owner;

--
-- Name: admin_user_notes_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.admin_user_notes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.admin_user_notes_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: admin_user_notes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.admin_user_notes_id_seq OWNED BY public.admin_user_notes.id;


--
-- Name: admin_user_watchlist; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.admin_user_watchlist (
    id bigint NOT NULL,
    admin_id uuid NOT NULL,
    target_user_id uuid NOT NULL,
    triggers text[] DEFAULT ARRAY['dispute'::text] NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.admin_user_watchlist OWNER TO baseline_fixture_owner;

--
-- Name: admin_user_watchlist_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.admin_user_watchlist_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.admin_user_watchlist_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: admin_user_watchlist_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.admin_user_watchlist_id_seq OWNED BY public.admin_user_watchlist.id;


--
-- Name: affiliate_clicks; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.affiliate_clicks (
    id bigint NOT NULL,
    affiliate_link_id uuid NOT NULL,
    user_id uuid,
    referrer character varying(500),
    user_agent character varying(500),
    ip_address character varying(45),
    session_id character varying(255),
    converted_to_order_id bigint,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


ALTER TABLE public.affiliate_clicks OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_clicks_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.affiliate_clicks_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.affiliate_clicks_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_clicks_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.affiliate_clicks_id_seq OWNED BY public.affiliate_clicks.id;


--
-- Name: affiliate_commissions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.affiliate_commissions (
    id bigint NOT NULL,
    order_id bigint NOT NULL,
    affiliate_program_id bigint NOT NULL,
    product_id uuid NOT NULL,
    commission_cents bigint NOT NULL,
    commission_rate numeric(5,2),
    product_sale_amount_cents bigint,
    status character varying(50) DEFAULT 'pending'::character varying NOT NULL,
    payout_id bigint,
    confirmed_at timestamp without time zone,
    paid_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    legacy_duplicate boolean DEFAULT false NOT NULL,
    claimed_kept_cents bigint,
    attribution_kind text,
    disputed_decision character varying(20),
    disputed_decided_by uuid,
    disputed_decided_at timestamp with time zone,
    disputed_decision_note character varying(500),
    CONSTRAINT affiliate_commissions_attribution_kind_check CHECK (((attribution_kind IS NULL) OR (attribution_kind = ANY (ARRAY['referrer'::text, 'legacy_buyer_rebate'::text])))),
    CONSTRAINT affiliate_commissions_disputed_decision_check CHECK (((disputed_decision IS NULL) OR ((disputed_decision)::text = ANY ((ARRAY['released'::character varying, 'voided'::character varying])::text[]))))
);


ALTER TABLE public.affiliate_commissions OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_commissions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.affiliate_commissions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.affiliate_commissions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_commissions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.affiliate_commissions_id_seq OWNED BY public.affiliate_commissions.id;


--
-- Name: affiliate_conversion_funnel; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.affiliate_conversion_funnel (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    affiliate_program_id bigint NOT NULL,
    funnel_date date NOT NULL,
    stage_click_count bigint DEFAULT 0,
    stage_landing_count bigint DEFAULT 0,
    stage_product_view_count bigint DEFAULT 0,
    stage_add_to_cart_count bigint DEFAULT 0,
    stage_checkout_count bigint DEFAULT 0,
    stage_purchase_count bigint DEFAULT 0,
    landing_rate numeric(5,2) DEFAULT 0,
    product_rate numeric(5,2) DEFAULT 0,
    cart_rate numeric(5,2) DEFAULT 0,
    checkout_rate numeric(5,2) DEFAULT 0,
    purchase_rate numeric(5,2) DEFAULT 0,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.affiliate_conversion_funnel OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_conversions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.affiliate_conversions (
    id bigint NOT NULL,
    partner_id integer NOT NULL,
    click_id uuid NOT NULL,
    order_ref_hash character(64) NOT NULL,
    sale_minor bigint NOT NULL,
    commission_minor bigint NOT NULL,
    currency character(3) NOT NULL,
    status text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    assisted boolean DEFAULT false NOT NULL,
    assisted_helper_id uuid,
    fraud_flags jsonb DEFAULT '[]'::jsonb NOT NULL,
    CONSTRAINT affiliate_conversions_commission_minor_check CHECK ((commission_minor >= 0)),
    CONSTRAINT affiliate_conversions_sale_minor_check CHECK ((sale_minor >= 0)),
    CONSTRAINT affiliate_conversions_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'reversed'::text, 'paid'::text, 'flagged'::text])))
);


ALTER TABLE public.affiliate_conversions OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_conversions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.affiliate_conversions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.affiliate_conversions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_conversions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.affiliate_conversions_id_seq OWNED BY public.affiliate_conversions.id;


--
-- Name: affiliate_daily_metrics; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.affiliate_daily_metrics (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    affiliate_program_id bigint NOT NULL,
    metric_date date NOT NULL,
    total_clicks bigint DEFAULT 0,
    unique_visitors bigint DEFAULT 0,
    total_conversions bigint DEFAULT 0,
    conversion_rate numeric(5,2) DEFAULT 0,
    total_order_value_cents bigint DEFAULT 0,
    average_order_value_cents bigint DEFAULT 0,
    commission_earned_cents bigint DEFAULT 0,
    desktop_clicks bigint DEFAULT 0,
    mobile_clicks bigint DEFAULT 0,
    tablet_clicks bigint DEFAULT 0,
    top_referrer character varying(255),
    top_referrer_clicks bigint DEFAULT 0,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.affiliate_daily_metrics OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_links_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.affiliate_links_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    shared_cart_id uuid,
    product_id uuid NOT NULL,
    affiliate_url text NOT NULL,
    clicks bigint DEFAULT 0,
    conversions bigint DEFAULT 0,
    commission_cents integer DEFAULT 0,
    commission_status character varying(20) DEFAULT 'pending'::character varying,
    home_depot_order_id character varying(100),
    clicked_at timestamp with time zone,
    converted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    last_click_at timestamp without time zone,
    pending_conversions integer DEFAULT 0,
    confirmed_conversions integer DEFAULT 0,
    payout_id bigint
);


ALTER TABLE public.affiliate_links_log OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_metrics; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.affiliate_metrics (
    id bigint NOT NULL,
    affiliate_program_id bigint NOT NULL,
    metric_date date NOT NULL,
    clicks integer DEFAULT 0,
    conversions integer DEFAULT 0,
    conversion_rate numeric(5,2),
    total_commission_cents bigint DEFAULT 0,
    average_order_value_cents bigint,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


ALTER TABLE public.affiliate_metrics OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_metrics_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.affiliate_metrics_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.affiliate_metrics_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_metrics_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.affiliate_metrics_id_seq OWNED BY public.affiliate_metrics.id;


--
-- Name: affiliate_partners; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.affiliate_partners (
    id integer NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    network text NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    countries_allowed text[] NOT NULL,
    currencies text[] NOT NULL,
    allowed_channels text[] NOT NULL,
    link_domains_allowlist text[] NOT NULL,
    commission_terms jsonb DEFAULT '{}'::jsonb NOT NULL,
    disclosure jsonb NOT NULL,
    postback_secret_ref text,
    created_by uuid,
    approved_by uuid,
    cookie_window_days integer DEFAULT 30 NOT NULL,
    CONSTRAINT affiliate_partners_allowed_channels_check CHECK ((allowed_channels <@ ARRAY['in_app'::text, 'push'::text])),
    CONSTRAINT affiliate_partners_cookie_window_days_check CHECK (((cookie_window_days >= 1) AND (cookie_window_days <= 365))),
    CONSTRAINT affiliate_partners_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'active'::text, 'paused'::text])))
);


ALTER TABLE public.affiliate_partners OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_partners_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.affiliate_partners_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.affiliate_partners_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_partners_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.affiliate_partners_id_seq OWNED BY public.affiliate_partners.id;


--
-- Name: affiliate_payouts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.affiliate_payouts (
    id bigint NOT NULL,
    affiliate_program_id bigint NOT NULL,
    period_start date NOT NULL,
    period_end date NOT NULL,
    total_commission_cents bigint NOT NULL,
    commission_count integer NOT NULL,
    payout_method character varying(50),
    payout_reference character varying(255),
    status character varying(50) DEFAULT 'pending'::character varying NOT NULL,
    payment_method_id character varying(255),
    notes text,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    sent_at timestamp without time zone,
    received_at timestamp without time zone,
    failed_reason text,
    payout_method_id uuid,
    payment_processor character varying(50),
    processor_fee_cents bigint DEFAULT 0,
    net_payout_cents bigint,
    idempotency_key text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.affiliate_payouts OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_payouts_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.affiliate_payouts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.affiliate_payouts_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_payouts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.affiliate_payouts_id_seq OWNED BY public.affiliate_payouts.id;


--
-- Name: affiliate_product_metrics; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.affiliate_product_metrics (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    affiliate_program_id bigint NOT NULL,
    product_id uuid NOT NULL,
    metric_date date NOT NULL,
    total_clicks bigint DEFAULT 0,
    total_conversions bigint DEFAULT 0,
    conversion_rate numeric(5,2) DEFAULT 0,
    total_revenue_cents bigint DEFAULT 0,
    commission_earned_cents bigint DEFAULT 0,
    views_count bigint DEFAULT 0,
    add_to_cart_count bigint DEFAULT 0,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.affiliate_product_metrics OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_program_catalog_item_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.affiliate_program_catalog_item_events (
    id bigint NOT NULL,
    affiliate_program_id bigint NOT NULL,
    product_id uuid NOT NULL,
    event_type character varying(30) NOT NULL,
    stock_quantity integer,
    lead_time_days integer,
    reason character varying(500),
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT affiliate_program_catalog_item_events_event_type_check CHECK (((event_type)::text = ANY ((ARRAY['stock_updated'::character varying, 'lead_time_set'::character varying, 'lead_time_cleared'::character varying, 'paused'::character varying, 'resumed'::character varying])::text[])))
);


ALTER TABLE public.affiliate_program_catalog_item_events OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_program_catalog_item_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.affiliate_program_catalog_item_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.affiliate_program_catalog_item_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_program_catalog_item_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.affiliate_program_catalog_item_events_id_seq OWNED BY public.affiliate_program_catalog_item_events.id;


--
-- Name: affiliate_program_catalog_items; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.affiliate_program_catalog_items (
    id bigint NOT NULL,
    affiliate_program_id bigint NOT NULL,
    product_id uuid NOT NULL,
    stock_quantity integer,
    lead_time_days integer,
    is_paused boolean DEFAULT false NOT NULL,
    pause_reason character varying(500),
    paused_at timestamp with time zone,
    paused_by uuid,
    updated_by uuid,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT affiliate_program_catalog_items_lead_time_days_check CHECK (((lead_time_days IS NULL) OR ((lead_time_days >= 0) AND (lead_time_days <= 90)))),
    CONSTRAINT affiliate_program_catalog_items_stock_quantity_check CHECK (((stock_quantity IS NULL) OR (stock_quantity >= 0)))
);


ALTER TABLE public.affiliate_program_catalog_items OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_program_catalog_items_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.affiliate_program_catalog_items_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.affiliate_program_catalog_items_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_program_catalog_items_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.affiliate_program_catalog_items_id_seq OWNED BY public.affiliate_program_catalog_items.id;


--
-- Name: affiliate_program_closures; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.affiliate_program_closures (
    id bigint NOT NULL,
    affiliate_program_id bigint NOT NULL,
    closed_by uuid NOT NULL,
    closed_at timestamp with time zone DEFAULT now() NOT NULL,
    reason character varying(500) NOT NULL,
    open_items jsonb DEFAULT '[]'::jsonb NOT NULL,
    retired_link_count integer DEFAULT 0 NOT NULL,
    handoff_count integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.affiliate_program_closures OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_program_closures_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.affiliate_program_closures_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.affiliate_program_closures_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_program_closures_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.affiliate_program_closures_id_seq OWNED BY public.affiliate_program_closures.id;


--
-- Name: affiliate_program_order_handoffs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.affiliate_program_order_handoffs (
    id bigint NOT NULL,
    closure_id bigint NOT NULL,
    affiliate_program_id bigint NOT NULL,
    order_id bigint NOT NULL,
    handoff_to character varying(50) DEFAULT 'admin_queue'::character varying NOT NULL,
    order_status character varying(50) NOT NULL,
    decision character varying(20),
    shipped_at timestamp with time zone,
    tracking_number character varying(255),
    delivered_at timestamp with time zone,
    fulfilled_quantity integer DEFAULT 0 NOT NULL,
    total_quantity integer DEFAULT 0 NOT NULL,
    open_return_status character varying(50),
    escalation_id bigint,
    escalation_already_open boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.affiliate_program_order_handoffs OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_program_order_handoffs_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.affiliate_program_order_handoffs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.affiliate_program_order_handoffs_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_program_order_handoffs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.affiliate_program_order_handoffs_id_seq OWNED BY public.affiliate_program_order_handoffs.id;


--
-- Name: affiliate_program_rate_configs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.affiliate_program_rate_configs (
    program_type character varying(50) NOT NULL,
    commission_rate numeric(5,2) NOT NULL,
    set_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT affiliate_program_rate_configs_commission_rate_check CHECK (((commission_rate >= (0)::numeric) AND (commission_rate <= (100)::numeric)))
);


ALTER TABLE public.affiliate_program_rate_configs OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_programs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.affiliate_programs (
    id bigint NOT NULL,
    helper_id uuid NOT NULL,
    program_type character varying(50) NOT NULL,
    affiliate_id character varying(255),
    commission_rate numeric(5,2),
    status character varying(50) DEFAULT 'active'::character varying NOT NULL,
    total_commission_cents bigint DEFAULT 0,
    total_paid_cents bigint DEFAULT 0,
    pending_cents bigint DEFAULT 0,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    commission_rate_missing_at timestamp with time zone,
    terms_accepted_at timestamp with time zone,
    terms_version character varying(20)
);


ALTER TABLE public.affiliate_programs OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_programs_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.affiliate_programs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.affiliate_programs_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_programs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.affiliate_programs_id_seq OWNED BY public.affiliate_programs.id;


--
-- Name: affiliate_referral_attributions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.affiliate_referral_attributions (
    id bigint NOT NULL,
    referral_link_id bigint NOT NULL,
    affiliate_program_id bigint NOT NULL,
    referrer_id uuid NOT NULL,
    referred_user_id uuid NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    converted_at timestamp with time zone,
    first_commission_id bigint,
    reversed_at timestamp with time zone,
    reversal_reason character varying(500),
    reversed_by uuid,
    source_kind character varying(20) DEFAULT 'signup'::character varying NOT NULL,
    CONSTRAINT affiliate_referral_attributions_source_kind_check CHECK (((source_kind)::text = ANY ((ARRAY['signup'::character varying, 'existing_customer'::character varying])::text[]))),
    CONSTRAINT affiliate_referral_attributions_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'confirmed'::character varying, 'reversed'::character varying])::text[])))
);


ALTER TABLE public.affiliate_referral_attributions OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_referral_attributions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.affiliate_referral_attributions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.affiliate_referral_attributions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_referral_attributions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.affiliate_referral_attributions_id_seq OWNED BY public.affiliate_referral_attributions.id;


--
-- Name: affiliate_referral_correction_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.affiliate_referral_correction_requests (
    id bigint NOT NULL,
    attribution_id bigint NOT NULL,
    affiliate_program_id bigint NOT NULL,
    requested_by uuid NOT NULL,
    requested_action character varying(20) NOT NULL,
    target_link_id bigint,
    previous_link_id bigint NOT NULL,
    reason character varying(500) NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone,
    decision_note character varying(500),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT affiliate_referral_correction_reassign_target CHECK ((((requested_action)::text = 'reassign'::text) = (target_link_id IS NOT NULL))),
    CONSTRAINT affiliate_referral_correction_requests_requested_action_check CHECK (((requested_action)::text = ANY ((ARRAY['reverse'::character varying, 'reassign'::character varying])::text[]))),
    CONSTRAINT affiliate_referral_correction_requests_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'approved'::character varying, 'declined'::character varying, 'withdrawn'::character varying])::text[])))
);


ALTER TABLE public.affiliate_referral_correction_requests OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_referral_correction_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.affiliate_referral_correction_requests_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.affiliate_referral_correction_requests_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_referral_correction_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.affiliate_referral_correction_requests_id_seq OWNED BY public.affiliate_referral_correction_requests.id;


--
-- Name: affiliate_referral_links; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.affiliate_referral_links (
    id bigint NOT NULL,
    affiliate_program_id bigint NOT NULL,
    owner_id uuid NOT NULL,
    code character varying(32) NOT NULL,
    label character varying(80) NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    archived_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT affiliate_referral_links_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'archived'::character varying, 'retired'::character varying])::text[])))
);


ALTER TABLE public.affiliate_referral_links OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_referral_links_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.affiliate_referral_links_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.affiliate_referral_links_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_referral_links_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.affiliate_referral_links_id_seq OWNED BY public.affiliate_referral_links.id;


--
-- Name: affiliate_statement_disputes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.affiliate_statement_disputes (
    id bigint NOT NULL,
    affiliate_program_id bigint NOT NULL,
    payout_id bigint NOT NULL,
    raised_by uuid NOT NULL,
    reason character varying(100) NOT NULL,
    description character varying(2000) NOT NULL,
    status character varying(20) DEFAULT 'open'::character varying NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone,
    decision_note character varying(500),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT affiliate_statement_disputes_reason_check CHECK (((reason)::text = ANY ((ARRAY['wrong_total'::character varying, 'missing_commission'::character varying, 'wrong_period'::character varying, 'other'::character varying])::text[]))),
    CONSTRAINT affiliate_statement_disputes_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'resolved'::character varying, 'declined'::character varying, 'withdrawn'::character varying])::text[])))
);


ALTER TABLE public.affiliate_statement_disputes OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_statement_disputes_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.affiliate_statement_disputes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.affiliate_statement_disputes_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_statement_disputes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.affiliate_statement_disputes_id_seq OWNED BY public.affiliate_statement_disputes.id;


--
-- Name: affiliate_supplier_kit_items; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.affiliate_supplier_kit_items (
    id bigint NOT NULL,
    kit_id bigint NOT NULL,
    product_id uuid NOT NULL,
    quantity integer DEFAULT 1 NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    notes character varying(500),
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT affiliate_supplier_kit_items_quantity_check CHECK (((quantity >= 1) AND (quantity <= 999)))
);


ALTER TABLE public.affiliate_supplier_kit_items OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_supplier_kit_items_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.affiliate_supplier_kit_items_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.affiliate_supplier_kit_items_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_supplier_kit_items_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.affiliate_supplier_kit_items_id_seq OWNED BY public.affiliate_supplier_kit_items.id;


--
-- Name: affiliate_supplier_kit_substitutions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.affiliate_supplier_kit_substitutions (
    id bigint NOT NULL,
    kit_item_id bigint NOT NULL,
    substitute_product_id uuid NOT NULL,
    reason character varying(500) NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    superseded_at timestamp with time zone,
    CONSTRAINT affiliate_supplier_kit_substitutions_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'superseded'::character varying])::text[])))
);


ALTER TABLE public.affiliate_supplier_kit_substitutions OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_supplier_kit_substitutions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.affiliate_supplier_kit_substitutions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.affiliate_supplier_kit_substitutions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_supplier_kit_substitutions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.affiliate_supplier_kit_substitutions_id_seq OWNED BY public.affiliate_supplier_kit_substitutions.id;


--
-- Name: affiliate_supplier_kits; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.affiliate_supplier_kits (
    id bigint NOT NULL,
    affiliate_program_id bigint NOT NULL,
    created_by uuid NOT NULL,
    name character varying(120) NOT NULL,
    description text,
    skill_id bigint,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    fallback_label character varying(80),
    fallback_program_id bigint,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    is_paused boolean DEFAULT false NOT NULL,
    pause_reason character varying(500),
    paused_at timestamp with time zone,
    paused_by uuid,
    CONSTRAINT affiliate_supplier_kits_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'archived'::character varying])::text[])))
);


ALTER TABLE public.affiliate_supplier_kits OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_supplier_kits_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.affiliate_supplier_kits_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.affiliate_supplier_kits_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_supplier_kits_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.affiliate_supplier_kits_id_seq OWNED BY public.affiliate_supplier_kits.id;


--
-- Name: affiliate_supplier_order_decisions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.affiliate_supplier_order_decisions (
    id bigint NOT NULL,
    affiliate_program_id bigint NOT NULL,
    order_id bigint NOT NULL,
    decision character varying(20) NOT NULL,
    decided_by uuid NOT NULL,
    decided_at timestamp with time zone DEFAULT now() NOT NULL,
    reason character varying(500),
    CONSTRAINT affiliate_supplier_order_decisions_decision_check CHECK (((decision)::text = ANY ((ARRAY['accepted'::character varying, 'declined'::character varying])::text[])))
);


ALTER TABLE public.affiliate_supplier_order_decisions OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_supplier_order_decisions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.affiliate_supplier_order_decisions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.affiliate_supplier_order_decisions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_supplier_order_decisions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.affiliate_supplier_order_decisions_id_seq OWNED BY public.affiliate_supplier_order_decisions.id;


--
-- Name: affiliate_supplier_order_delays; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.affiliate_supplier_order_delays (
    id bigint NOT NULL,
    affiliate_program_id bigint NOT NULL,
    order_id bigint NOT NULL,
    raised_by uuid NOT NULL,
    reason character varying(50) NOT NULL,
    message character varying(1000) NOT NULL,
    status character varying(20) DEFAULT 'open'::character varying NOT NULL,
    resolved_by uuid,
    resolved_at timestamp with time zone,
    resolution character varying(30),
    resolution_note character varying(500),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT affiliate_supplier_order_delays_reason_check CHECK (((reason)::text = ANY ((ARRAY['awaiting_stock'::character varying, 'carrier_delay'::character varying, 'supplier_delay'::character varying, 'other'::character varying])::text[]))),
    CONSTRAINT affiliate_supplier_order_delays_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'resolved'::character varying])::text[])))
);


ALTER TABLE public.affiliate_supplier_order_delays OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_supplier_order_delays_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.affiliate_supplier_order_delays_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.affiliate_supplier_order_delays_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_supplier_order_delays_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.affiliate_supplier_order_delays_id_seq OWNED BY public.affiliate_supplier_order_delays.id;


--
-- Name: affiliate_supplier_order_escalations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.affiliate_supplier_order_escalations (
    id bigint NOT NULL,
    affiliate_program_id bigint NOT NULL,
    order_id bigint NOT NULL,
    raised_by uuid NOT NULL,
    reason character varying(50) NOT NULL,
    description character varying(2000) NOT NULL,
    status character varying(20) DEFAULT 'open'::character varying NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone,
    decision_note character varying(500),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT affiliate_supplier_order_escalations_reason_check CHECK (((reason)::text = ANY ((ARRAY['unaccepted'::character varying, 'fulfillment_stuck'::character varying, 'buyer_reported'::character varying, 'other'::character varying])::text[]))),
    CONSTRAINT affiliate_supplier_order_escalations_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'resolved'::character varying])::text[])))
);


ALTER TABLE public.affiliate_supplier_order_escalations OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_supplier_order_escalations_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.affiliate_supplier_order_escalations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.affiliate_supplier_order_escalations_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_supplier_order_escalations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.affiliate_supplier_order_escalations_id_seq OWNED BY public.affiliate_supplier_order_escalations.id;


--
-- Name: affiliate_top_products; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.affiliate_top_products (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    affiliate_program_id bigint NOT NULL,
    product_id uuid NOT NULL,
    metric_date date NOT NULL,
    rank bigint,
    total_clicks_30d bigint,
    total_conversions_30d bigint,
    conversion_rate_30d numeric(5,2),
    total_revenue_30d_cents bigint,
    total_commission_30d_cents bigint,
    created_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.affiliate_top_products OWNER TO baseline_fixture_owner;

--
-- Name: affiliate_visitor_sessions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.affiliate_visitor_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    affiliate_program_id bigint NOT NULL,
    session_id character varying(255) NOT NULL,
    visitor_ip character varying(45),
    visitor_country character varying(100),
    device_type character varying(50),
    referrer_source character varying(255),
    session_stage character varying(50) DEFAULT 'click'::character varying,
    last_product_viewed_id uuid,
    clicked_at timestamp with time zone DEFAULT now() NOT NULL,
    landed_at timestamp with time zone,
    product_viewed_at timestamp with time zone,
    cart_added_at timestamp with time zone,
    checkout_started_at timestamp with time zone,
    purchased_at timestamp with time zone,
    session_ended_at timestamp with time zone,
    session_duration_seconds bigint,
    pages_viewed bigint DEFAULT 0,
    attributed_order_id bigint,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.affiliate_visitor_sessions OWNER TO baseline_fixture_owner;

--
-- Name: agent_applications; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.agent_applications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer,
    user_id uuid NOT NULL,
    job_title character varying(200) NOT NULL,
    experience_level character varying(50),
    languages text[],
    availability text,
    resume_url text,
    cover_letter text,
    status character varying(20) DEFAULT 'pending'::character varying,
    reviewed_by uuid,
    review_notes text,
    reviewed_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    employer_id uuid NOT NULL
);


ALTER TABLE public.agent_applications OWNER TO baseline_fixture_owner;

--
-- Name: agent_availability_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.agent_availability_log (
    id bigint NOT NULL,
    agent_id uuid NOT NULL,
    status character varying(20),
    status_changed_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    reason character varying(255),
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.agent_availability_log OWNER TO baseline_fixture_owner;

--
-- Name: agent_availability_log_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.agent_availability_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.agent_availability_log_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: agent_availability_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.agent_availability_log_id_seq OWNED BY public.agent_availability_log.id;


--
-- Name: agent_daily_performance; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.agent_daily_performance (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    agent_id uuid NOT NULL,
    business_id integer NOT NULL,
    performance_date date NOT NULL,
    conversations_handled integer DEFAULT 0,
    conversations_resolved integer DEFAULT 0,
    avg_first_response_seconds integer,
    avg_resolution_seconds integer,
    avg_csat_score numeric(3,2),
    sla_first_response_met_count integer DEFAULT 0,
    sla_first_response_violated_count integer DEFAULT 0,
    sla_resolution_met_count integer DEFAULT 0,
    sla_resolution_violated_count integer DEFAULT 0,
    total_worked_minutes integer DEFAULT 0,
    total_chat_minutes integer DEFAULT 0,
    conversations_escalated integer DEFAULT 0,
    messages_sent integer DEFAULT 0,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.agent_daily_performance OWNER TO baseline_fixture_owner;

--
-- Name: agent_shifts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.agent_shifts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    agent_id uuid NOT NULL,
    business_id integer NOT NULL,
    shift_date date NOT NULL,
    scheduled_start time without time zone,
    scheduled_end time without time zone,
    actual_clock_in timestamp without time zone,
    actual_clock_out timestamp without time zone,
    break_start timestamp without time zone,
    break_end timestamp without time zone,
    total_break_minutes integer DEFAULT 0,
    total_worked_minutes integer DEFAULT 0,
    status character varying(20) DEFAULT 'scheduled'::character varying,
    notes text,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.agent_shifts OWNER TO baseline_fixture_owner;

--
-- Name: agent_skills; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.agent_skills (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    agent_id uuid NOT NULL,
    skill_name character varying(100) NOT NULL,
    proficiency_level character varying(20) DEFAULT 'intermediate'::character varying,
    years_of_experience integer,
    verified boolean DEFAULT false,
    certified_by uuid,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.agent_skills OWNER TO baseline_fixture_owner;

--
-- Name: amazon_associate_reports; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.amazon_associate_reports (
    id bigint NOT NULL,
    report_ref text NOT NULL,
    content_sha256 character(64) NOT NULL,
    row_count integer NOT NULL,
    imported_at timestamp with time zone DEFAULT now() NOT NULL,
    evidence jsonb DEFAULT '{}'::jsonb NOT NULL,
    period_start date,
    period_end date,
    imported_by uuid,
    CONSTRAINT amazon_associate_reports_row_count_check CHECK ((row_count >= 0))
);


ALTER TABLE public.amazon_associate_reports OWNER TO baseline_fixture_owner;

--
-- Name: amazon_associate_reports_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.amazon_associate_reports_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.amazon_associate_reports_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: amazon_associate_reports_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.amazon_associate_reports_id_seq OWNED BY public.amazon_associate_reports.id;


--
-- Name: amazon_campaign_results; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.amazon_campaign_results (
    id bigint NOT NULL,
    report_id bigint NOT NULL,
    tracking_tag text NOT NULL,
    campaign_id bigint,
    clicks integer DEFAULT 0 NOT NULL,
    ordered_items integer DEFAULT 0 NOT NULL,
    shipped_items integer DEFAULT 0 NOT NULL,
    revenue_minor bigint DEFAULT 0 NOT NULL,
    earnings_minor bigint DEFAULT 0 NOT NULL,
    currency character(3),
    CONSTRAINT amazon_campaign_results_clicks_check CHECK ((clicks >= 0)),
    CONSTRAINT amazon_campaign_results_ordered_items_check CHECK ((ordered_items >= 0))
);


ALTER TABLE public.amazon_campaign_results OWNER TO baseline_fixture_owner;

--
-- Name: amazon_campaign_results_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.amazon_campaign_results_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.amazon_campaign_results_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: amazon_campaign_results_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.amazon_campaign_results_id_seq OWNED BY public.amazon_campaign_results.id;


--
-- Name: amazon_offer_items; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.amazon_offer_items (
    offer_id bigint NOT NULL,
    asin text NOT NULL,
    marketplace_host text NOT NULL,
    title text,
    price_minor bigint,
    currency character(3),
    available boolean DEFAULT false NOT NULL,
    unavailable_reason text,
    last_refreshed_at timestamp with time zone,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT amazon_offer_items_asin_check CHECK ((asin ~ '^[A-Z0-9]{10}$'::text)),
    CONSTRAINT amazon_offer_items_price_minor_check CHECK (((price_minor IS NULL) OR (price_minor >= 0)))
);


ALTER TABLE public.amazon_offer_items OWNER TO baseline_fixture_owner;

--
-- Name: analytics_query_audit; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.analytics_query_audit (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    admin_user_id uuid NOT NULL,
    metric_name text NOT NULL,
    dimensions jsonb,
    filters jsonb,
    period text,
    row_count integer,
    duration_ms integer,
    success boolean DEFAULT false NOT NULL,
    error_code text,
    raw_utterance text,
    compiled_query jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    event_type text DEFAULT 'execution'::text NOT NULL,
    scope_kind text,
    region_ids integer[],
    CONSTRAINT analytics_query_audit_event_type_check CHECK ((event_type = ANY (ARRAY['execution'::text, 'export'::text, 'nl_parse'::text, 'evidence'::text, 'trend'::text]))),
    CONSTRAINT analytics_query_audit_scope_kind_check CHECK (((scope_kind IS NULL) OR (scope_kind = ANY (ARRAY['global'::text, 'regional'::text]))))
);


ALTER TABLE public.analytics_query_audit OWNER TO baseline_fixture_owner;

--
-- Name: api_product_keys; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.api_product_keys (
    id bigint NOT NULL,
    api_product_id bigint NOT NULL,
    customer_id uuid NOT NULL,
    key_hash character varying(255) NOT NULL,
    key_prefix character varying(20) NOT NULL,
    usage_limit integer,
    requests_this_month integer DEFAULT 0,
    last_used_at timestamp without time zone,
    expires_at timestamp without time zone,
    revoked_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


ALTER TABLE public.api_product_keys OWNER TO baseline_fixture_owner;

--
-- Name: api_product_keys_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.api_product_keys_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.api_product_keys_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: api_product_keys_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.api_product_keys_id_seq OWNED BY public.api_product_keys.id;


--
-- Name: api_product_subscriptions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.api_product_subscriptions (
    id bigint NOT NULL,
    api_product_id bigint NOT NULL,
    customer_id uuid NOT NULL,
    order_id bigint,
    subscription_id character varying(255),
    status character varying(50) NOT NULL,
    billing_cycle_anchor timestamp without time zone,
    current_period_start timestamp without time zone,
    current_period_end timestamp without time zone,
    cancelled_at timestamp without time zone,
    cancellation_reason character varying(255),
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


ALTER TABLE public.api_product_subscriptions OWNER TO baseline_fixture_owner;

--
-- Name: api_product_subscriptions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.api_product_subscriptions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.api_product_subscriptions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: api_product_subscriptions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.api_product_subscriptions_id_seq OWNED BY public.api_product_subscriptions.id;


--
-- Name: api_product_usage_logs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.api_product_usage_logs (
    id bigint NOT NULL,
    api_product_id bigint NOT NULL,
    key_id bigint NOT NULL,
    endpoint character varying(255),
    method character varying(10),
    status_code integer,
    response_time_ms integer,
    request_size_bytes integer,
    response_size_bytes integer,
    error_message text,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


ALTER TABLE public.api_product_usage_logs OWNER TO baseline_fixture_owner;

--
-- Name: api_product_usage_logs_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.api_product_usage_logs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.api_product_usage_logs_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: api_product_usage_logs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.api_product_usage_logs_id_seq OWNED BY public.api_product_usage_logs.id;


--
-- Name: api_products; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.api_products (
    id bigint NOT NULL,
    creator_id uuid NOT NULL,
    name character varying(255) NOT NULL,
    description text,
    category character varying(50),
    pricing_type character varying(50) NOT NULL,
    price_cents bigint,
    monthly_price_cents bigint,
    status character varying(50) DEFAULT 'draft'::character varying NOT NULL,
    api_key_prefix character varying(20),
    webhook_url character varying(500),
    max_requests_per_month bigint,
    documentation_url character varying(500),
    support_email character varying(255),
    terms_url character varying(500),
    rating numeric(3,2) DEFAULT 0,
    review_count integer DEFAULT 0,
    monthly_revenue_cents bigint DEFAULT 0,
    active_subscriptions integer DEFAULT 0,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    published_at timestamp without time zone
);


ALTER TABLE public.api_products OWNER TO baseline_fixture_owner;

--
-- Name: api_products_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.api_products_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.api_products_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: api_products_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.api_products_id_seq OWNED BY public.api_products.id;


--
-- Name: appointment_address_private; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.appointment_address_private (
    appointment_id bigint NOT NULL,
    location_address_encrypted text NOT NULL,
    address_unit_encrypted text NOT NULL
);


ALTER TABLE public.appointment_address_private OWNER TO baseline_fixture_owner;

--
-- Name: TABLE appointment_address_private; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.appointment_address_private IS 'Source-disabled exact typed standalone personal appointment address and unit; linked/guest/business scopes pending.';


--
-- Name: appointment_attachments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.appointment_attachments (
    id bigint NOT NULL,
    appointment_id bigint NOT NULL,
    uploaded_by_user_id uuid,
    storage_key text,
    file_url text,
    file_name character varying(255),
    mime_type character varying(120),
    file_size_bytes bigint,
    width integer,
    height integer,
    status character varying(24) DEFAULT 'pending'::character varying NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT appointment_attachments_file_size_bytes_check CHECK (((file_size_bytes IS NULL) OR (file_size_bytes >= 0))),
    CONSTRAINT appointment_attachments_height_check CHECK (((height IS NULL) OR (height >= 0))),
    CONSTRAINT appointment_attachments_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'uploaded'::character varying, 'failed'::character varying, 'deleted'::character varying])::text[]))),
    CONSTRAINT appointment_attachments_width_check CHECK (((width IS NULL) OR (width >= 0)))
);


ALTER TABLE public.appointment_attachments OWNER TO baseline_fixture_owner;

--
-- Name: appointment_attachments_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.appointment_attachments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.appointment_attachments_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: appointment_attachments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.appointment_attachments_id_seq OWNED BY public.appointment_attachments.id;


--
-- Name: appointment_feedback; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.appointment_feedback (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    appointment_id uuid NOT NULL,
    rating integer NOT NULL,
    would_recommend boolean,
    feedback_text text,
    tags character varying(100)[],
    responded_to boolean DEFAULT false,
    response_text text,
    responded_by_id uuid,
    responded_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT appointment_feedback_rating_check CHECK (((rating >= 1) AND (rating <= 5)))
);


ALTER TABLE public.appointment_feedback OWNER TO baseline_fixture_owner;

--
-- Name: appointment_notification_settings; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.appointment_notification_settings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    send_confirmation_email boolean DEFAULT true,
    send_confirmation_sms boolean DEFAULT false,
    reminder_24h_enabled boolean DEFAULT true,
    reminder_24h_type character varying(50),
    reminder_2h_enabled boolean DEFAULT false,
    reminder_2h_type character varying(50),
    reminder_same_day_enabled boolean DEFAULT true,
    reminder_same_day_type character varying(50),
    send_rescheduled_notification boolean DEFAULT true,
    send_cancellation_notification boolean DEFAULT true,
    send_feedback_request boolean DEFAULT true,
    feedback_request_days_after_completion integer DEFAULT 2,
    quiet_hours_enabled boolean DEFAULT false,
    quiet_hours_start time without time zone,
    quiet_hours_end time without time zone,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT appointment_notification_settings_reminder_24h_type_check CHECK (((reminder_24h_type)::text = ANY ((ARRAY['sms'::character varying, 'email'::character varying, 'both'::character varying])::text[]))),
    CONSTRAINT appointment_notification_settings_reminder_2h_type_check CHECK (((reminder_2h_type)::text = ANY ((ARRAY['sms'::character varying, 'email'::character varying, 'both'::character varying])::text[]))),
    CONSTRAINT appointment_notification_settings_reminder_same_day_type_check CHECK (((reminder_same_day_type)::text = ANY ((ARRAY['sms'::character varying, 'email'::character varying, 'both'::character varying])::text[])))
);


ALTER TABLE public.appointment_notification_settings OWNER TO baseline_fixture_owner;

--
-- Name: appointment_notification_templates; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.appointment_notification_templates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    notification_type character varying(100) NOT NULL,
    trigger_event character varying(100) NOT NULL,
    channel character varying(50) NOT NULL,
    is_enabled boolean DEFAULT true,
    subject character varying(500),
    body text NOT NULL,
    variables_supported text[],
    created_by_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT appointment_notification_templates_channel_check CHECK (((channel)::text = ANY ((ARRAY['sms'::character varying, 'email'::character varying, 'both'::character varying])::text[]))),
    CONSTRAINT appointment_notification_templates_trigger_event_check CHECK (((trigger_event)::text = ANY ((ARRAY['booking_confirmation'::character varying, 'reminder_24h'::character varying, 'reminder_2h'::character varying, 'reminder_same_day'::character varying, 'status_changed'::character varying, 'cancellation_notice'::character varying, 'rescheduled'::character varying, 'no_show_warning'::character varying, 'feedback_request'::character varying])::text[])))
);


ALTER TABLE public.appointment_notification_templates OWNER TO baseline_fixture_owner;

--
-- Name: appointment_payment_agreements; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.appointment_payment_agreements (
    id bigint NOT NULL,
    appointment_id bigint NOT NULL,
    payer_user_id uuid,
    payee_user_id uuid,
    payment_expectation character varying(40) DEFAULT 'direct_to_helper'::character varying NOT NULL,
    quoted_amount_cents integer,
    currency_code character(3) DEFAULT 'USD'::bpchar NOT NULL,
    status character varying(24) DEFAULT 'pending'::character varying NOT NULL,
    payment_method_label character varying(80),
    notes text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT appointment_payment_agreements_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT appointment_payment_agreements_payment_expectation_check CHECK (((payment_expectation)::text = ANY ((ARRAY['direct_to_helper'::character varying, 'restaurant_credit'::character varying, 'platform_checkout_pending'::character varying, 'paid_off_platform'::character varying])::text[]))),
    CONSTRAINT appointment_payment_agreements_quoted_amount_cents_check CHECK (((quoted_amount_cents IS NULL) OR (quoted_amount_cents >= 0))),
    CONSTRAINT appointment_payment_agreements_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'agreed'::character varying, 'paid'::character varying, 'cancelled'::character varying, 'disputed'::character varying])::text[])))
);


ALTER TABLE public.appointment_payment_agreements OWNER TO baseline_fixture_owner;

--
-- Name: appointment_payment_agreements_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.appointment_payment_agreements_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.appointment_payment_agreements_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: appointment_payment_agreements_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.appointment_payment_agreements_id_seq OWNED BY public.appointment_payment_agreements.id;


--
-- Name: appointment_recurrence_rules; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.appointment_recurrence_rules (
    id bigint NOT NULL,
    appointment_id bigint NOT NULL,
    recurrence_rule character varying(64) DEFAULT 'one_time'::character varying NOT NULL,
    interval_count integer DEFAULT 1 NOT NULL,
    timezone character varying(80) DEFAULT 'UTC'::character varying NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone,
    next_occurrence_at timestamp with time zone,
    status character varying(24) DEFAULT 'active'::character varying NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT appointment_recurrence_rules_interval_count_check CHECK (((interval_count >= 1) AND (interval_count <= 52))),
    CONSTRAINT appointment_recurrence_rules_recurrence_rule_check CHECK (((recurrence_rule)::text = ANY ((ARRAY['one_time'::character varying, 'weekly'::character varying, 'biweekly'::character varying, 'monthly'::character varying])::text[]))),
    CONSTRAINT appointment_recurrence_rules_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'paused'::character varying, 'completed'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.appointment_recurrence_rules OWNER TO baseline_fixture_owner;

--
-- Name: appointment_recurrence_rules_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.appointment_recurrence_rules_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.appointment_recurrence_rules_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: appointment_recurrence_rules_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.appointment_recurrence_rules_id_seq OWNED BY public.appointment_recurrence_rules.id;


--
-- Name: appointment_reschedule_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.appointment_reschedule_requests (
    id integer NOT NULL,
    appointment_id integer NOT NULL,
    requested_by uuid NOT NULL,
    requested_by_role character varying(20) NOT NULL,
    proposed_start timestamp with time zone NOT NULL,
    proposed_end timestamp with time zone NOT NULL,
    message text,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    responded_at timestamp with time zone,
    expires_at timestamp with time zone DEFAULT (now() + '48:00:00'::interval) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT appointment_reschedule_requests_requested_by_role_check CHECK (((requested_by_role)::text = ANY ((ARRAY['customer'::character varying, 'helper'::character varying])::text[]))),
    CONSTRAINT appointment_reschedule_requests_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'accepted'::character varying, 'declined'::character varying, 'expired'::character varying, 'cancelled'::character varying])::text[]))),
    CONSTRAINT chk_arr_time_order CHECK ((proposed_end > proposed_start))
);


ALTER TABLE public.appointment_reschedule_requests OWNER TO baseline_fixture_owner;

--
-- Name: appointment_reschedule_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.appointment_reschedule_requests_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.appointment_reschedule_requests_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: appointment_reschedule_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.appointment_reschedule_requests_id_seq OWNED BY public.appointment_reschedule_requests.id;


--
-- Name: appointment_waitlist; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.appointment_waitlist (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    service_id integer NOT NULL,
    customer_id uuid NOT NULL,
    preferred_date_start date,
    preferred_date_end date,
    preferred_time_start time without time zone,
    preferred_time_end time without time zone,
    staff_id uuid,
    status character varying(50) DEFAULT 'waiting'::character varying NOT NULL,
    position_in_queue integer,
    offer_made_at timestamp with time zone,
    offer_expires_at timestamp with time zone,
    offer_accepted_at timestamp with time zone,
    resulting_appointment_id uuid,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT appointment_waitlist_status_check CHECK (((status)::text = ANY ((ARRAY['waiting'::character varying, 'offered'::character varying, 'accepted'::character varying, 'expired'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.appointment_waitlist OWNER TO baseline_fixture_owner;

--
-- Name: appointments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.appointments (
    id bigint NOT NULL,
    customer_id uuid NOT NULL,
    helper_id uuid NOT NULL,
    job_id uuid,
    service_description text NOT NULL,
    scheduled_start_time timestamp with time zone NOT NULL,
    scheduled_end_time timestamp with time zone NOT NULL,
    estimated_duration_minutes integer DEFAULT 60 NOT NULL,
    location_address character varying(500),
    location_lat numeric(10,7),
    location_lng numeric(10,7),
    status character varying(20) DEFAULT 'requested'::character varying NOT NULL,
    notes text,
    customer_notes text,
    helper_notes text,
    cancellation_reason text,
    cancelled_by character varying(20),
    cancelled_at timestamp with time zone,
    rescheduled_from_id bigint,
    created_by_user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    source character varying(32) DEFAULT 'user'::character varying NOT NULL,
    ai_thread_id character varying(96),
    guest_name character varying(200),
    guest_email character varying(254),
    guest_phone character varying(40),
    reminder_sent_24h boolean DEFAULT false NOT NULL,
    reminder_sent_2h boolean DEFAULT false NOT NULL,
    business_id integer,
    service_package_id integer,
    service_package_name character varying(255),
    service_category character varying(100),
    service_price_cents integer,
    currency_code character(3) DEFAULT 'USD'::bpchar NOT NULL,
    booking_urgency character varying(24) DEFAULT 'normal'::character varying NOT NULL,
    recurrence_rule character varying(64) DEFAULT 'one_time'::character varying NOT NULL,
    preferred_communication_channel character varying(24) DEFAULT 'in_app'::character varying NOT NULL,
    phone_contact_allowed boolean DEFAULT false NOT NULL,
    address_unit character varying(120),
    access_instructions text,
    parking_notes text,
    promo_code character varying(80),
    payment_expectation character varying(40) DEFAULT 'direct_to_helper'::character varying NOT NULL,
    attachment_count integer DEFAULT 0 NOT NULL,
    booking_metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    arrived_at timestamp with time zone,
    no_show_at timestamp with time zone,
    no_show_by uuid,
    no_show_reason character varying(500),
    no_show_subject_id uuid,
    CONSTRAINT appointments_attachment_count_nonnegative CHECK ((attachment_count >= 0)),
    CONSTRAINT appointments_booking_urgency_check CHECK (((booking_urgency)::text = ANY ((ARRAY['normal'::character varying, 'soon'::character varying, 'urgent'::character varying])::text[]))),
    CONSTRAINT appointments_cancelled_by_check CHECK (((cancelled_by IS NULL) OR ((cancelled_by)::text = ANY ((ARRAY['customer'::character varying, 'helper'::character varying, 'admin'::character varying])::text[])))),
    CONSTRAINT appointments_check CHECK ((scheduled_end_time > scheduled_start_time)),
    CONSTRAINT appointments_currency_code_iso4217 CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT appointments_estimated_duration_minutes_check CHECK (((estimated_duration_minutes >= 15) AND (estimated_duration_minutes <= 480))),
    CONSTRAINT appointments_location_lat_check CHECK (((location_lat IS NULL) OR ((location_lat >= ('-90'::integer)::numeric) AND (location_lat <= (90)::numeric)))),
    CONSTRAINT appointments_location_lng_check CHECK (((location_lng IS NULL) OR ((location_lng >= ('-180'::integer)::numeric) AND (location_lng <= (180)::numeric)))),
    CONSTRAINT appointments_payment_expectation_check CHECK (((payment_expectation)::text = ANY ((ARRAY['direct_to_helper'::character varying, 'restaurant_credit'::character varying, 'platform_checkout_pending'::character varying, 'paid_off_platform'::character varying])::text[]))),
    CONSTRAINT appointments_preferred_communication_check CHECK (((preferred_communication_channel)::text = ANY ((ARRAY['in_app'::character varying, 'phone'::character varying, 'sms'::character varying, 'email'::character varying])::text[]))),
    CONSTRAINT appointments_recurrence_rule_check CHECK (((recurrence_rule)::text = ANY ((ARRAY['one_time'::character varying, 'weekly'::character varying, 'biweekly'::character varying, 'monthly'::character varying])::text[]))),
    CONSTRAINT appointments_service_price_nonnegative CHECK (((service_price_cents IS NULL) OR (service_price_cents >= 0))),
    CONSTRAINT appointments_status_check CHECK (((status)::text = ANY ((ARRAY['requested'::character varying, 'confirmed'::character varying, 'in_progress'::character varying, 'completed'::character varying, 'cancelled'::character varying, 'rescheduled'::character varying, 'no_show'::character varying])::text[]))),
    CONSTRAINT chk_appointments_ai_chat_guest CHECK ((((source)::text <> 'ai_chat'::text) OR ((guest_email IS NOT NULL) AND (length(TRIM(BOTH FROM guest_email)) > 0)))),
    CONSTRAINT chk_appointments_source CHECK (((source)::text = ANY ((ARRAY['user'::character varying, 'ai_chat'::character varying, 'job'::character varying])::text[])))
);


ALTER TABLE public.appointments OWNER TO baseline_fixture_owner;

--
-- Name: COLUMN appointments.business_id; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.appointments.business_id IS 'Optional FK to businesses(id) so per-business calendars can include the customer-facing bookings tied to a specific business.';


--
-- Name: appointments_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.appointments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.appointments_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: appointments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.appointments_id_seq OWNED BY public.appointments.id;


--
-- Name: audit_request_annotations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.audit_request_annotations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    audit_request_id uuid NOT NULL,
    author_id uuid NOT NULL,
    author_role character varying(32) NOT NULL,
    note text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT audit_request_annotations_note_check CHECK (((char_length(note) >= 1) AND (char_length(note) <= 2000)))
);


ALTER TABLE public.audit_request_annotations OWNER TO baseline_fixture_owner;

--
-- Name: audit_request_corrections; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.audit_request_corrections (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    audit_request_id uuid NOT NULL,
    requested_by uuid NOT NULL,
    evidence_id uuid,
    record_ref text,
    detail text NOT NULL,
    status character varying(16) DEFAULT 'requested'::character varying NOT NULL,
    resolution_note text,
    resolved_by uuid,
    resolved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT audit_request_corrections_detail_check CHECK (((char_length(detail) >= 1) AND (char_length(detail) <= 2000))),
    CONSTRAINT audit_request_corrections_record_ref_check CHECK (((record_ref IS NULL) OR ((char_length(record_ref) >= 1) AND (char_length(record_ref) <= 200)))),
    CONSTRAINT audit_request_corrections_resolution_note_check CHECK (((resolution_note IS NULL) OR (char_length(resolution_note) <= 1000))),
    CONSTRAINT audit_request_corrections_status_check CHECK (((status)::text = ANY ((ARRAY['requested'::character varying, 'addressed'::character varying, 'declined'::character varying])::text[])))
);


ALTER TABLE public.audit_request_corrections OWNER TO baseline_fixture_owner;

--
-- Name: audit_request_evidence; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.audit_request_evidence (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    audit_request_id uuid NOT NULL,
    document_id uuid NOT NULL,
    status character varying(16) DEFAULT 'proposed'::character varying NOT NULL,
    proposed_by uuid NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT audit_request_evidence_status_check CHECK (((status)::text = ANY ((ARRAY['proposed'::character varying, 'approved'::character varying, 'rejected'::character varying])::text[])))
);


ALTER TABLE public.audit_request_evidence OWNER TO baseline_fixture_owner;

--
-- Name: audit_request_invitations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.audit_request_invitations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    audit_request_id uuid NOT NULL,
    email text NOT NULL,
    token_hash text NOT NULL,
    invited_by uuid NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    accepted_by uuid,
    accepted_at timestamp with time zone,
    revoked_at timestamp with time zone,
    revoked_by uuid,
    invite_attempts integer DEFAULT 0 NOT NULL,
    locked_until timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.audit_request_invitations OWNER TO baseline_fixture_owner;

--
-- Name: audit_request_messages; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.audit_request_messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    audit_request_id uuid NOT NULL,
    author_id uuid NOT NULL,
    author_role character varying(32) NOT NULL,
    message text NOT NULL,
    idempotency_key uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT audit_request_messages_message_check CHECK (((char_length(message) >= 1) AND (char_length(message) <= 5000)))
);


ALTER TABLE public.audit_request_messages OWNER TO baseline_fixture_owner;

--
-- Name: audit_request_receipts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.audit_request_receipts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    audit_request_id uuid NOT NULL,
    received_by uuid NOT NULL,
    package jsonb DEFAULT '[]'::jsonb NOT NULL,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT audit_request_receipts_note_check CHECK (((note IS NULL) OR (char_length(note) <= 1000)))
);


ALTER TABLE public.audit_request_receipts OWNER TO baseline_fixture_owner;

--
-- Name: audit_request_scope_reviews; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.audit_request_scope_reviews (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    audit_request_id uuid NOT NULL,
    reviewer_id uuid NOT NULL,
    decision character varying(32) NOT NULL,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT audit_request_scope_reviews_decision_check CHECK (((decision)::text = ANY ((ARRAY['acknowledged'::character varying, 'needs_clarification'::character varying])::text[]))),
    CONSTRAINT audit_request_scope_reviews_note_check CHECK (((note IS NULL) OR (char_length(note) <= 1000)))
);


ALTER TABLE public.audit_request_scope_reviews OWNER TO baseline_fixture_owner;

--
-- Name: audit_request_shares; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.audit_request_shares (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    audit_request_id uuid NOT NULL,
    auditor_user_id uuid NOT NULL,
    created_by uuid NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    revoked_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.audit_request_shares OWNER TO baseline_fixture_owner;

--
-- Name: audit_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.audit_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    requested_by uuid NOT NULL,
    title text NOT NULL,
    audit_type character varying(32) NOT NULL,
    scope text NOT NULL,
    auditor_email text,
    status character varying(16) DEFAULT 'open'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT audit_requests_audit_type_check CHECK (((audit_type)::text = ANY ((ARRAY['financial'::character varying, 'compliance'::character varying, 'tax'::character varying, 'operational'::character varying, 'other'::character varying])::text[]))),
    CONSTRAINT audit_requests_scope_check CHECK (((char_length(scope) >= 1) AND (char_length(scope) <= 2000))),
    CONSTRAINT audit_requests_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'in_review'::character varying, 'closed'::character varying])::text[]))),
    CONSTRAINT audit_requests_title_check CHECK (((char_length(title) >= 1) AND (char_length(title) <= 200)))
);


ALTER TABLE public.audit_requests OWNER TO baseline_fixture_owner;

--
-- Name: availability_blocks; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.availability_blocks (
    id bigint NOT NULL,
    helper_id uuid NOT NULL,
    start_time timestamp with time zone NOT NULL,
    end_time timestamp with time zone NOT NULL,
    type character varying(20) DEFAULT 'available'::character varying NOT NULL,
    recurring_rule character varying(255),
    recurring_until timestamp with time zone,
    title character varying(255),
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT availability_blocks_check CHECK ((end_time > start_time)),
    CONSTRAINT availability_blocks_type_check CHECK (((type)::text = ANY ((ARRAY['available'::character varying, 'unavailable'::character varying, 'busy'::character varying, 'travel'::character varying])::text[])))
);


ALTER TABLE public.availability_blocks OWNER TO baseline_fixture_owner;

--
-- Name: availability_blocks_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.availability_blocks_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.availability_blocks_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: availability_blocks_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.availability_blocks_id_seq OWNED BY public.availability_blocks.id;


--
-- Name: background_candidate_successor_indexes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.background_candidate_successor_indexes (
    background_check_id integer NOT NULL,
    owner_user_id uuid NOT NULL,
    generation_id text NOT NULL,
    checkr_candidate_id_blind_index text NOT NULL,
    CONSTRAINT background_candidate_success_checkr_candidate_id_blind_in_check CHECK ((checkr_candidate_id_blind_index ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT background_candidate_successor_indexes_generation_id_check CHECK (((generation_id ~ '^bi-[a-z0-9]([a-z0-9-]{0,59}[a-z0-9])?$'::text) AND (generation_id <> ALL (ARRAY['bi-legacy'::text, 'bi-legacy-unversioned'::text]))))
);


ALTER TABLE public.background_candidate_successor_indexes OWNER TO baseline_fixture_owner;

--
-- Name: TABLE background_candidate_successor_indexes; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.background_candidate_successor_indexes IS 'Source-disabled candidate successor HMAC proof sidecar; no status, provider eligibility or runtime lookup change.';


--
-- Name: background_checks; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.background_checks (
    id integer NOT NULL,
    user_id uuid,
    checkr_candidate_id character varying(255),
    checkr_invitation_id character varying(255),
    checkr_report_id character varying(255),
    status character varying(30) DEFAULT 'pending'::character varying,
    result character varying(30),
    completed_at timestamp with time zone,
    expires_at timestamp with time zone,
    adjudication character varying(30),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    last_report_event_created_at timestamp with time zone,
    checkr_candidate_id_encrypted text,
    checkr_candidate_id_blind_index text,
    checkr_candidate_id_present boolean,
    checkr_invitation_id_encrypted text,
    checkr_invitation_id_present boolean,
    checkr_report_id_encrypted text,
    checkr_report_id_present boolean,
    CONSTRAINT bg_candidate_encryption_presence CHECK (((checkr_candidate_id_present IS NULL) OR ((checkr_candidate_id_present = (checkr_candidate_id_encrypted IS NOT NULL)) AND (checkr_candidate_id_present = (checkr_candidate_id_blind_index IS NOT NULL))))),
    CONSTRAINT bg_invitation_encryption_presence CHECK (((checkr_invitation_id_present IS NULL) OR (checkr_invitation_id_present = (checkr_invitation_id_encrypted IS NOT NULL)))),
    CONSTRAINT bg_report_encryption_presence CHECK (((checkr_report_id_present IS NULL) OR (checkr_report_id_present = (checkr_report_id_encrypted IS NOT NULL)))),
    CONSTRAINT chk_bg_result CHECK (((result)::text = ANY ((ARRAY[NULL::character varying, 'clear'::character varying, 'consider'::character varying, 'adverse'::character varying])::text[]))),
    CONSTRAINT chk_bg_status CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'invited'::character varying, 'in_progress'::character varying, 'complete'::character varying, 'suspended'::character varying, 'error'::character varying])::text[])))
);


ALTER TABLE public.background_checks OWNER TO baseline_fixture_owner;

--
-- Name: background_checks_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.background_checks_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.background_checks_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: background_checks_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.background_checks_id_seq OWNED BY public.background_checks.id;


--
-- Name: backup_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.backup_log (
    id bigint NOT NULL,
    backup_id character varying(255) NOT NULL,
    success boolean NOT NULL,
    details jsonb,
    created_at timestamp without time zone DEFAULT now(),
    tested_at timestamp without time zone,
    test_result boolean
);


ALTER TABLE public.backup_log OWNER TO baseline_fixture_owner;

--
-- Name: backup_log_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.backup_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.backup_log_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: backup_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.backup_log_id_seq OWNED BY public.backup_log.id;


--
-- Name: badges; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.badges (
    id integer NOT NULL,
    user_id uuid,
    type character varying(50) NOT NULL,
    label character varying(100) NOT NULL,
    earned_at timestamp with time zone DEFAULT now(),
    expires_at timestamp with time zone,
    active boolean DEFAULT true,
    metadata jsonb DEFAULT '{}'::jsonb
);


ALTER TABLE public.badges OWNER TO baseline_fixture_owner;

--
-- Name: badges_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.badges_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.badges_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: badges_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.badges_id_seq OWNED BY public.badges.id;


--
-- Name: beauty_intake_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.beauty_intake_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    requester_id uuid,
    linked_appointment_id uuid,
    assigned_staff_id uuid,
    status character varying(32) DEFAULT 'new'::character varying NOT NULL,
    workflow_stage character varying(32) DEFAULT 'intake'::character varying NOT NULL,
    template_slug character varying(60) DEFAULT 'beauty_style'::character varying NOT NULL,
    client_segment character varying(40) DEFAULT 'new'::character varying NOT NULL,
    desired_service character varying(180) NOT NULL,
    desired_look character varying(255),
    preferred_staff character varying(180),
    preferred_time_notes text,
    package_interest character varying(180),
    budget_notes character varying(255),
    contact_name character varying(160),
    contact_email character varying(255),
    contact_phone character varying(60),
    inspiration_notes text,
    hair_length character varying(120),
    hair_history text,
    beard_preferences text,
    skin_sensitivities text,
    contraindications text,
    prep_acknowledged boolean DEFAULT false NOT NULL,
    no_show_acknowledged boolean DEFAULT false NOT NULL,
    consent_flags jsonb DEFAULT '{}'::jsonb NOT NULL,
    photo_urls text[] DEFAULT '{}'::text[] NOT NULL,
    internal_notes text,
    customer_visible_note text,
    follow_up_due_at timestamp with time zone,
    rebook_recommended_at timestamp with time zone,
    scheduled_start_at timestamp with time zone,
    scheduled_end_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT beauty_intake_requests_client_segment_check CHECK (((client_segment)::text = ANY ((ARRAY['new'::character varying, 'returning'::character varying, 'vip'::character varying, 'bridal'::character varying, 'membership'::character varying])::text[]))),
    CONSTRAINT beauty_intake_requests_status_check CHECK (((status)::text = ANY ((ARRAY['new'::character varying, 'consultation_ready'::character varying, 'booked'::character varying, 'confirmed'::character varying, 'in_service'::character varying, 'completed'::character varying, 'rebooked'::character varying, 'no_show'::character varying, 'cancelled'::character varying])::text[]))),
    CONSTRAINT beauty_intake_requests_workflow_stage_check CHECK (((workflow_stage)::text = ANY ((ARRAY['intake'::character varying, 'consultation'::character varying, 'booking'::character varying, 'prep'::character varying, 'visit'::character varying, 'follow_up'::character varying, 'closed'::character varying])::text[])))
);


ALTER TABLE public.beauty_intake_requests OWNER TO baseline_fixture_owner;

--
-- Name: beauty_membership_packages; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.beauty_membership_packages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    package_name character varying(180) NOT NULL,
    package_type character varying(30) DEFAULT 'membership'::character varying NOT NULL,
    target_templates text[] DEFAULT ARRAY['beauty_style'::text] NOT NULL,
    description text,
    price_cents integer DEFAULT 0 NOT NULL,
    sessions_included integer,
    perks text[] DEFAULT '{}'::text[] NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT beauty_membership_packages_package_type_check CHECK (((package_type)::text = ANY ((ARRAY['single'::character varying, 'series'::character varying, 'membership'::character varying, 'bridal'::character varying])::text[]))),
    CONSTRAINT beauty_membership_packages_price_cents_check CHECK ((price_cents >= 0))
);


ALTER TABLE public.beauty_membership_packages OWNER TO baseline_fixture_owner;

--
-- Name: beauty_operation_settings; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.beauty_operation_settings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    response_promise_hours integer DEFAULT 6 NOT NULL,
    consultation_offer_label character varying(120) DEFAULT 'Beauty intake and appointment planning'::character varying NOT NULL,
    rebook_window_days integer DEFAULT 42 NOT NULL,
    same_day_fill_window_hours integer DEFAULT 6 NOT NULL,
    deposit_policy text,
    cancellation_policy text,
    prep_instructions text,
    aftercare_prompt text,
    membership_pitch text,
    preferred_contact_channel character varying(30) DEFAULT 'text'::character varying NOT NULL,
    service_focuses text[] DEFAULT ARRAY['Routine appointments'::text, 'Transformations'::text, 'Maintenance visits'::text] NOT NULL,
    concern_tags text[] DEFAULT ARRAY['Color correction'::text, 'Sensitive skin'::text, 'Beard shaping'::text, 'Bridal prep'::text] NOT NULL,
    trust_artifacts text[] DEFAULT ARRAY['Licensed professionals'::text, 'Patch-test aware process'::text, 'Clear no-show and prep expectations'::text] NOT NULL,
    consent_requirements text[] DEFAULT ARRAY['Prep acknowledgement'::text, 'Cancellation acknowledgement'::text] NOT NULL,
    emergency_contact_phone character varying(60),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT beauty_operation_settings_preferred_contact_channel_check CHECK (((preferred_contact_channel)::text = ANY ((ARRAY['text'::character varying, 'email'::character varying, 'call'::character varying, 'dm'::character varying])::text[])))
);


ALTER TABLE public.beauty_operation_settings OWNER TO baseline_fixture_owner;

--
-- Name: beauty_trust_records; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.beauty_trust_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    record_type character varying(60) NOT NULL,
    title character varying(180) NOT NULL,
    status character varying(24) DEFAULT 'active'::character varying NOT NULL,
    issuer character varying(180),
    expires_on date,
    document_url text,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT beauty_trust_records_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'expiring'::character varying, 'expired'::character varying, 'archived'::character varying])::text[])))
);


ALTER TABLE public.beauty_trust_records OWNER TO baseline_fixture_owner;

--
-- Name: bids; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.bids (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    job_id uuid NOT NULL,
    helper_id uuid NOT NULL,
    amount numeric(16,3) NOT NULL,
    message text,
    eta_hours numeric(5,1),
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    accepted_at timestamp with time zone,
    rejected_at timestamp with time zone,
    withdrawn_at timestamp with time zone,
    expires_at timestamp with time zone DEFAULT (now() + '72:00:00'::interval) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    estimated_hours numeric(5,2),
    metadata jsonb DEFAULT '{}'::jsonb,
    available_times jsonb,
    availability_note text,
    payment_method character varying(50) DEFAULT NULL::character varying,
    cancellation_policy jsonb DEFAULT '{}'::jsonb,
    cancellation_fee_cents integer,
    cancellation_fee_paid boolean DEFAULT false,
    amount_cents integer,
    currency_code character(3) NOT NULL,
    decline_reason text,
    job_version integer,
    job_revision integer,
    job_snapshot jsonb,
    needs_reconfirm boolean DEFAULT false NOT NULL,
    reconfirm_requested_at timestamp with time zone,
    reconfirmed_at timestamp with time zone,
    deadline_notice_sent_at timestamp with time zone,
    CONSTRAINT bids_amount_cents_nonnegative CHECK (((amount_cents IS NULL) OR (amount_cents >= 0))),
    CONSTRAINT bids_currency_code_iso4217 CHECK ((currency_code ~ '^[A-Z]{3}$'::text))
);


ALTER TABLE public.bids OWNER TO baseline_fixture_owner;

--
-- Name: booking_callbacks; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.booking_callbacks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    booking_id uuid NOT NULL,
    requested_by_type character varying(20) NOT NULL,
    requested_by_user_id uuid,
    target character varying(20) NOT NULL,
    preferred_window text,
    status character varying(20) DEFAULT 'requested'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    requested_by_sponsorship_id uuid,
    CONSTRAINT booking_callbacks_status_check CHECK (((status)::text = ANY ((ARRAY['requested'::character varying, 'scheduled'::character varying, 'done'::character varying])::text[]))),
    CONSTRAINT booking_callbacks_target_check CHECK (((target)::text = ANY ((ARRAY['booker'::character varying, 'helper'::character varying, 'support'::character varying])::text[])))
);


ALTER TABLE public.booking_callbacks OWNER TO baseline_fixture_owner;

--
-- Name: booking_contact_corrections; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.booking_contact_corrections (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    booking_id uuid NOT NULL,
    party_type character varying(20) NOT NULL,
    requested_by_user_id uuid,
    field_name character varying(20) NOT NULL,
    old_value text,
    new_value text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT booking_contact_corrections_field_check CHECK (((field_name)::text = ANY ((ARRAY['name'::character varying, 'phone'::character varying])::text[])))
);


ALTER TABLE public.booking_contact_corrections OWNER TO baseline_fixture_owner;

--
-- Name: booking_link_deliveries; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.booking_link_deliveries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    booking_id uuid NOT NULL,
    link_kind character varying(20) NOT NULL,
    delivered_to_email character varying(320),
    delivered_to_user_id uuid,
    delivered_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    token character varying(80),
    revoked_at timestamp with time zone,
    delivered_to_email_blind_index text,
    CONSTRAINT booking_link_deliveries_email_blind_index_hex CHECK (((delivered_to_email_blind_index IS NULL) OR (delivered_to_email_blind_index ~ '^[a-f0-9]{64}$'::text))),
    CONSTRAINT booking_link_deliveries_kind_check CHECK (((link_kind)::text = ANY ((ARRAY['recipient'::character varying, 'site_contact'::character varying])::text[])))
);


ALTER TABLE public.booking_link_deliveries OWNER TO baseline_fixture_owner;

--
-- Name: COLUMN booking_link_deliveries.token; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.booking_link_deliveries.token IS 'Stored bearer-token hash v1.<sha256> (D-2860); alternate-delivery credential shown once at delivery, revoked with the role link.';


--
-- Name: COLUMN booking_link_deliveries.delivered_to_email_blind_index; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.booking_link_deliveries.delivered_to_email_blind_index IS 'HMAC blind index (contact-email purpose) proving the delivery address without storing it (D-2862); delivered_to_email plaintext is legacy debt the sweeper nulls.';


--
-- Name: booking_link_renewals; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.booking_link_renewals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    booking_id uuid NOT NULL,
    requested_by_type character varying(20) NOT NULL,
    requested_by_user_id uuid,
    status character varying(20) DEFAULT 'requested'::character varying NOT NULL,
    decided_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT booking_link_renewals_status_check CHECK (((status)::text = ANY ((ARRAY['requested'::character varying, 'renewed'::character varying, 'declined'::character varying])::text[])))
);


ALTER TABLE public.booking_link_renewals OWNER TO baseline_fixture_owner;

--
-- Name: booking_link_update_emails; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.booking_link_update_emails (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    booking_id uuid NOT NULL,
    link_kind character varying(20) NOT NULL,
    email character varying(320),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    email_encrypted text,
    email_blind_index text,
    CONSTRAINT booking_link_update_emails_blind_index_hex CHECK (((email_blind_index IS NULL) OR (email_blind_index ~ '^[a-f0-9]{64}$'::text))),
    CONSTRAINT booking_link_update_emails_kind_check CHECK (((link_kind)::text = ANY ((ARRAY['recipient'::character varying, 'site_contact'::character varying])::text[])))
);


ALTER TABLE public.booking_link_update_emails OWNER TO baseline_fixture_owner;

--
-- Name: COLUMN booking_link_update_emails.email_encrypted; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.booking_link_update_emails.email_encrypted IS 'v2 envelope ciphertext of the update email (D-2862), contact DEK, AAD bound to booking_id.';


--
-- Name: COLUMN booking_link_update_emails.email_blind_index; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.booking_link_update_emails.email_blind_index IS 'HMAC blind index (contact-email purpose) for dedupe/removal without reading plaintext (D-2862).';


--
-- Name: booking_notification_opt_outs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.booking_notification_opt_outs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    booking_id uuid NOT NULL,
    user_id uuid,
    token_hash character varying(64),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    party_role character varying(20),
    party_ref text
);


ALTER TABLE public.booking_notification_opt_outs OWNER TO baseline_fixture_owner;

--
-- Name: booking_recipient_feedback; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.booking_recipient_feedback (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    booking_id uuid NOT NULL,
    author_type character varying(20) NOT NULL,
    author_user_id uuid,
    rating integer,
    body text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT booking_recipient_feedback_rating_check CHECK (((rating IS NULL) OR ((rating >= 1) AND (rating <= 5))))
);


ALTER TABLE public.booking_recipient_feedback OWNER TO baseline_fixture_owner;

--
-- Name: booking_request_audit_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.booking_request_audit_log (
    id bigint NOT NULL,
    booking_request_id uuid NOT NULL,
    action character varying(32) NOT NULL,
    actor_id uuid,
    actor_type character varying(32),
    old_status character varying(32),
    new_status character varying(32),
    metadata jsonb,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


ALTER TABLE public.booking_request_audit_log OWNER TO baseline_fixture_owner;

--
-- Name: booking_request_audit_log_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.booking_request_audit_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.booking_request_audit_log_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: booking_request_audit_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.booking_request_audit_log_id_seq OWNED BY public.booking_request_audit_log.id;


--
-- Name: booking_request_preferences; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.booking_request_preferences (
    id bigint NOT NULL,
    helper_id uuid NOT NULL,
    auto_accept_enabled boolean DEFAULT false,
    require_approval_for_new_customers boolean DEFAULT true,
    min_notice_hours integer DEFAULT 24,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


ALTER TABLE public.booking_request_preferences OWNER TO baseline_fixture_owner;

--
-- Name: booking_request_preferences_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.booking_request_preferences_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.booking_request_preferences_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: booking_request_preferences_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.booking_request_preferences_id_seq OWNED BY public.booking_request_preferences.id;


--
-- Name: booking_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.booking_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    customer_id uuid,
    helper_id uuid,
    service_name character varying(255) NOT NULL,
    requested_date date NOT NULL,
    requested_start_time time without time zone,
    requested_end_time time without time zone,
    service_location character varying(500),
    description text,
    status character varying(32) DEFAULT 'pending'::character varying NOT NULL,
    expires_at timestamp without time zone DEFAULT (CURRENT_TIMESTAMP + '24:00:00'::interval) NOT NULL,
    accepted_at timestamp without time zone,
    declined_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    helper_response_reason character varying(500),
    converted_to_job_id uuid,
    confirmation_hours integer DEFAULT 24 NOT NULL,
    business_id integer,
    payment_requirement character varying(20),
    payment_amount_cents integer DEFAULT 0 NOT NULL,
    payment_status character varying(32) DEFAULT 'not_required'::character varying NOT NULL,
    stripe_payment_intent_id character varying(255),
    paid_at timestamp with time zone,
    counter_proposed_at timestamp with time zone,
    counter_date date,
    counter_start_time time without time zone,
    counter_end_time time without time zone,
    counter_message text,
    counter_status character varying(20),
    conversation_id uuid,
    guest_session_id uuid,
    appointment_id bigint,
    quote_kind character varying(16),
    quote_id text,
    source character varying(64) DEFAULT 'direct'::character varying,
    service_id text,
    timezone character varying(80),
    client_request_id uuid,
    availability_mode character varying(24) DEFAULT 'scheduled'::character varying NOT NULL,
    auto_post_on_expiry boolean DEFAULT false NOT NULL,
    marketplace_posted_at timestamp with time zone,
    business_appointment_id uuid,
    refunded_at timestamp with time zone,
    stripe_refund_id character varying(255),
    refund_attempts integer DEFAULT 0 NOT NULL,
    refund_last_error text,
    promo_discount_cents integer DEFAULT 0 NOT NULL,
    gross_amount_cents integer,
    booked_by_user_id uuid,
    recipient_user_id uuid,
    recipient_name character varying(200),
    recipient_phone character varying(40),
    site_contact_name character varying(200),
    site_contact_phone character varying(40),
    site_contact_user_id uuid,
    status_token character varying(80),
    recipient_token character varying(80),
    recipient_consent_status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    recipient_consented_at timestamp with time zone,
    recipient_consent_method character varying(20),
    status_token_expires_at timestamp with time zone,
    status_token_revoked_at timestamp with time zone,
    care_instructions text,
    receipt_shared_with_recipient_at timestamp with time zone,
    dispatch_status text,
    dispatched_at timestamp with time zone,
    CONSTRAINT booking_requests_availability_mode_check CHECK (((availability_mode)::text = ANY ((ARRAY['scheduled'::character varying, 'request_only'::character varying])::text[]))),
    CONSTRAINT booking_requests_confirmation_hours_check CHECK (((confirmation_hours >= 1) AND (confirmation_hours <= 168))),
    CONSTRAINT booking_requests_counter_status_check CHECK (((counter_status IS NULL) OR ((counter_status)::text = ANY ((ARRAY['pending'::character varying, 'accepted'::character varying, 'declined'::character varying])::text[])))),
    CONSTRAINT booking_requests_dispatch_status_check CHECK (((dispatch_status IS NULL) OR (dispatch_status = ANY (ARRAY['pending'::text, 'confirmed'::text])))),
    CONSTRAINT booking_requests_payment_amount_cents_check CHECK ((payment_amount_cents >= 0)),
    CONSTRAINT booking_requests_payment_requirement_check CHECK (((payment_requirement IS NULL) OR ((payment_requirement)::text = ANY ((ARRAY['deposit'::character varying, 'full'::character varying])::text[])))),
    CONSTRAINT booking_requests_payment_status_check CHECK (((payment_status)::text = ANY ((ARRAY['not_required'::character varying, 'requires_payment'::character varying, 'processing'::character varying, 'paid'::character varying, 'failed'::character varying, 'refunded'::character varying])::text[]))),
    CONSTRAINT booking_requests_quote_kind_check CHECK (((quote_kind IS NULL) OR ((quote_kind)::text = ANY ((ARRAY['helper'::character varying, 'business'::character varying])::text[])))),
    CONSTRAINT booking_requests_recipient_consent_method_check CHECK (((recipient_consent_method IS NULL) OR ((recipient_consent_method)::text = ANY ((ARRAY['token'::character varying, 'account'::character varying])::text[])))),
    CONSTRAINT booking_requests_recipient_consent_status_check CHECK (((recipient_consent_status)::text = ANY ((ARRAY['pending'::character varying, 'accepted'::character varying, 'declined'::character varying])::text[]))),
    CONSTRAINT booking_requests_recipient_not_booker CHECK (((recipient_user_id IS NULL) OR (recipient_user_id <> customer_id))),
    CONSTRAINT booking_requests_requester_check CHECK (((customer_id IS NOT NULL) OR (guest_session_id IS NOT NULL))),
    CONSTRAINT valid_booking_times CHECK ((requested_start_time < requested_end_time)),
    CONSTRAINT valid_status CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'accepted'::character varying, 'declined'::character varying, 'expired'::character varying, 'cancelled'::character varying, 'accepted_cancelled'::character varying, 'counter_proposed'::character varying, 'completed'::character varying])::text[])))
);


ALTER TABLE public.booking_requests OWNER TO baseline_fixture_owner;

--
-- Name: COLUMN booking_requests.business_id; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.booking_requests.business_id IS 'Optional FK so customers can book a business directly without choosing a specific helper.';


--
-- Name: COLUMN booking_requests.conversation_id; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.booking_requests.conversation_id IS 'Signed-in messenger / deal conversation this pending request belongs to.';


--
-- Name: COLUMN booking_requests.guest_session_id; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.booking_requests.guest_session_id IS 'Verified guest profile-chat session that created this request.';


--
-- Name: COLUMN booking_requests.appointment_id; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.booking_requests.appointment_id IS 'Linked calendar appointment (guest path or created on accept).';


--
-- Name: COLUMN booking_requests.source; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.booking_requests.source IS 'Origin: calendar, messenger, messenger_picker, quote_schedule, guest_chat, ai_chat, direct, etc.';


--
-- Name: COLUMN booking_requests.availability_mode; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.booking_requests.availability_mode IS 'scheduled when published slots were selected; request_only when the provider has not published availability.';


--
-- Name: COLUMN booking_requests.auto_post_on_expiry; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.booking_requests.auto_post_on_expiry IS 'For request_only bookings, publish a public job when the customer-selected confirmation window expires.';


--
-- Name: COLUMN booking_requests.marketplace_posted_at; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.booking_requests.marketplace_posted_at IS 'Timestamp at which the request was automatically converted into a public marketplace job.';


--
-- Name: COLUMN booking_requests.business_appointment_id; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.booking_requests.business_appointment_id IS 'Linked business_appointments row (created on accept of a business booking request).';


--
-- Name: COLUMN booking_requests.status_token; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.booking_requests.status_token IS 'Stored bearer-token hash v1.<sha256> (D-2860); plaintext shown once at create/replace/renew, account site contact uses authenticated access, legacy plaintext dual-read until swept.';


--
-- Name: COLUMN booking_requests.recipient_token; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.booking_requests.recipient_token IS 'Stored bearer-token hash v1.<sha256> (D-2860); plaintext shown once at create/replace/renew, account recipient uses authenticated access, legacy plaintext dual-read until swept.';


--
-- Name: booking_reschedule_proposals; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.booking_reschedule_proposals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    booking_id uuid NOT NULL,
    proposed_by uuid NOT NULL,
    proposed_by_role character varying(20) NOT NULL,
    proposed_date date NOT NULL,
    proposed_start_time time without time zone NOT NULL,
    proposed_end_time time without time zone NOT NULL,
    message text,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT booking_reschedule_proposals_role_check CHECK (((proposed_by_role)::text = ANY ((ARRAY['customer'::character varying, 'helper'::character varying, 'business'::character varying])::text[]))),
    CONSTRAINT booking_reschedule_proposals_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'accepted'::character varying, 'declined'::character varying, 'withdrawn'::character varying, 'superseded'::character varying])::text[]))),
    CONSTRAINT booking_reschedule_proposals_times_check CHECK ((proposed_end_time > proposed_start_time))
);


ALTER TABLE public.booking_reschedule_proposals OWNER TO baseline_fixture_owner;

--
-- Name: booking_site_actions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.booking_site_actions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    booking_id uuid NOT NULL,
    actor_type character varying(20) NOT NULL,
    actor_user_id uuid,
    action_type character varying(40) NOT NULL,
    details jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT booking_site_actions_actor_check CHECK (((actor_type)::text = ANY ((ARRAY['recipient'::character varying, 'site_contact'::character varying])::text[]))),
    CONSTRAINT booking_site_actions_type_check CHECK (((action_type)::text = ANY ((ARRAY['acknowledge_instructions'::character varying, 'request_callback'::character varying, 'suggest_window'::character varying, 'report_entry_problem'::character varying, 'confirm_handoff'::character varying, 'acknowledge_completion'::character varying])::text[])))
);


ALTER TABLE public.booking_site_actions OWNER TO baseline_fixture_owner;

--
-- Name: booking_site_photos; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.booking_site_photos (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    booking_id uuid NOT NULL,
    contributor_type character varying(20) NOT NULL,
    contributor_user_id uuid,
    storage_key text NOT NULL,
    mime_type character varying(100),
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.booking_site_photos OWNER TO baseline_fixture_owner;

--
-- Name: booking_sponsorship_charges; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.booking_sponsorship_charges (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    sponsorship_id uuid NOT NULL,
    booking_id uuid NOT NULL,
    amount_cents integer NOT NULL,
    currency character varying(10) DEFAULT 'USD'::character varying NOT NULL,
    reason text NOT NULL,
    status character varying(20) DEFAULT 'requested'::character varying NOT NULL,
    requested_by uuid NOT NULL,
    stripe_payment_intent_id character varying(255),
    paid_at timestamp with time zone,
    refunded_at timestamp with time zone,
    stripe_refund_id character varying(255),
    decided_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT booking_sponsorship_charges_amount_check CHECK (((amount_cents >= 50) AND (amount_cents <= 5000000))),
    CONSTRAINT booking_sponsorship_charges_status_check CHECK (((status)::text = ANY ((ARRAY['requested'::character varying, 'accepted'::character varying, 'declined'::character varying, 'paid'::character varying, 'refunded'::character varying, 'voided'::character varying])::text[])))
);


ALTER TABLE public.booking_sponsorship_charges OWNER TO baseline_fixture_owner;

--
-- Name: booking_sponsorships; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.booking_sponsorships (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    booking_id uuid NOT NULL,
    sponsor_user_id uuid,
    sponsor_name character varying(200),
    sponsor_email character varying(320),
    amount_cents integer NOT NULL,
    currency character varying(10) DEFAULT 'USD'::character varying NOT NULL,
    status character varying(20) DEFAULT 'invited'::character varying NOT NULL,
    invite_token character varying(80) NOT NULL,
    payment_deadline_at timestamp with time zone,
    stripe_payment_intent_id character varying(255),
    paid_at timestamp with time zone,
    refunded_at timestamp with time zone,
    stripe_refund_id character varying(255),
    invited_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT booking_sponsorships_amount_check CHECK (((amount_cents >= 50) AND (amount_cents <= 5000000))),
    CONSTRAINT booking_sponsorships_status_check CHECK (((status)::text = ANY ((ARRAY['invited'::character varying, 'accepted'::character varying, 'declined'::character varying, 'paid'::character varying, 'expired'::character varying, 'refunded'::character varying, 'voided'::character varying])::text[])))
);


ALTER TABLE public.booking_sponsorships OWNER TO baseline_fixture_owner;

--
-- Name: COLUMN booking_sponsorships.invite_token; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.booking_sponsorships.invite_token IS 'Stored bearer-token hash v1.<sha256> (D-2860); plaintext shown once at invite and emailed to the sponsor, legacy plaintext dual-read until swept.';


--
-- Name: booking_update_email_successor_indexes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.booking_update_email_successor_indexes (
    update_email_id uuid NOT NULL,
    booking_id uuid NOT NULL,
    link_kind text NOT NULL,
    generation_id text NOT NULL,
    email_blind_index text NOT NULL,
    CONSTRAINT booking_update_email_successor_indexes_email_blind_index_check CHECK ((email_blind_index ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT booking_update_email_successor_indexes_generation_id_check CHECK (((generation_id ~ '^bi-[a-z0-9]([a-z0-9-]{0,59}[a-z0-9])?$'::text) AND (generation_id <> ALL (ARRAY['bi-legacy'::text, 'bi-legacy-unversioned'::text])))),
    CONSTRAINT booking_update_email_successor_indexes_link_kind_check CHECK ((link_kind = ANY (ARRAY['recipient'::text, 'site_contact'::text])))
);


ALTER TABLE public.booking_update_email_successor_indexes OWNER TO baseline_fixture_owner;

--
-- Name: TABLE booking_update_email_successor_indexes; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.booking_update_email_successor_indexes IS 'Source-disabled scoped update-email successor HMAC; not a bearer credential, notification address or delivery evidence.';


--
-- Name: booking_visit_archives; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.booking_visit_archives (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    booking_id uuid NOT NULL,
    user_id uuid,
    token_hash character varying(64),
    role character varying(20) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    party_ref text,
    CONSTRAINT booking_visit_archives_role_check CHECK (((role)::text = ANY ((ARRAY['recipient'::character varying, 'site_contact'::character varying])::text[])))
);


ALTER TABLE public.booking_visit_archives OWNER TO baseline_fixture_owner;

--
-- Name: booking_visit_reminders; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.booking_visit_reminders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    booking_id uuid NOT NULL,
    party_role character varying(20) NOT NULL,
    sent_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT booking_visit_reminders_role_check CHECK (((party_role)::text = ANY ((ARRAY['recipient'::character varying, 'site_contact'::character varying])::text[])))
);


ALTER TABLE public.booking_visit_reminders OWNER TO baseline_fixture_owner;

--
-- Name: brand_menu_publications; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.brand_menu_publications (
    id bigint NOT NULL,
    brand_id bigint NOT NULL,
    batch_id bigint,
    source_restaurant_id bigint NOT NULL,
    source_menu_item_id bigint NOT NULL,
    target_restaurant_id bigint NOT NULL,
    target_location_id bigint NOT NULL,
    idempotency_key character varying(200) NOT NULL,
    status character varying(24) DEFAULT 'pending'::character varying NOT NULL,
    target_menu_item_id bigint,
    price_cents integer,
    is_available boolean,
    error_message text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT brand_menu_pub_cross_restaurant CHECK ((source_restaurant_id <> target_restaurant_id)),
    CONSTRAINT brand_menu_publications_price_cents_check CHECK (((price_cents IS NULL) OR (price_cents >= 0))),
    CONSTRAINT brand_menu_publications_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'synced'::character varying, 'failed'::character varying])::text[])))
);


ALTER TABLE public.brand_menu_publications OWNER TO baseline_fixture_owner;

--
-- Name: brand_menu_publications_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.brand_menu_publications_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.brand_menu_publications_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: brand_menu_publications_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.brand_menu_publications_id_seq OWNED BY public.brand_menu_publications.id;


--
-- Name: brand_menu_publish_batches; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.brand_menu_publish_batches (
    id bigint NOT NULL,
    brand_id bigint NOT NULL,
    source_restaurant_id bigint NOT NULL,
    idempotency_key character varying(200) NOT NULL,
    target_count integer DEFAULT 0 NOT NULL,
    item_count integer DEFAULT 0 NOT NULL,
    result jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.brand_menu_publish_batches OWNER TO baseline_fixture_owner;

--
-- Name: brand_menu_publish_batches_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.brand_menu_publish_batches_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.brand_menu_publish_batches_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: brand_menu_publish_batches_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.brand_menu_publish_batches_id_seq OWNED BY public.brand_menu_publish_batches.id;


--
-- Name: budget_categories; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.budget_categories (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    category character varying(60) NOT NULL,
    monthly_limit numeric(12,2) NOT NULL,
    color character varying(20) DEFAULT '#F4A261'::character varying,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    period character varying(20) DEFAULT 'monthly'::character varying NOT NULL,
    CONSTRAINT budget_categories_monthly_limit_check CHECK ((monthly_limit >= (0)::numeric)),
    CONSTRAINT budget_categories_period_check CHECK (((period)::text = ANY ((ARRAY['daily'::character varying, 'weekly'::character varying, 'bi_weekly'::character varying, 'monthly'::character varying, 'quarterly'::character varying, 'yearly'::character varying])::text[])))
);


ALTER TABLE public.budget_categories OWNER TO baseline_fixture_owner;

--
-- Name: budget_categories_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.budget_categories_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.budget_categories_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: budget_categories_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.budget_categories_id_seq OWNED BY public.budget_categories.id;


--
-- Name: bulk_visibility_idempotency; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.bulk_visibility_idempotency (
    idempotency_key text NOT NULL,
    response jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    request_fingerprint text,
    status text DEFAULT 'completed'::text NOT NULL,
    claimed_at timestamp with time zone,
    completed_at timestamp with time zone,
    request_payload jsonb,
    CONSTRAINT bulk_visibility_idempotency_status_check CHECK ((status = ANY (ARRAY['processing'::text, 'completed'::text])))
);


ALTER TABLE public.bulk_visibility_idempotency OWNER TO baseline_fixture_owner;

--
-- Name: bulk_visibility_idempotency_items; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.bulk_visibility_idempotency_items (
    idempotency_key text NOT NULL,
    item_index integer NOT NULL,
    profile_type text NOT NULL,
    profile_id text NOT NULL,
    result jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT bulk_visibility_idempotency_items_item_index_check CHECK ((item_index >= 0))
);


ALTER TABLE public.bulk_visibility_idempotency_items OWNER TO baseline_fixture_owner;

--
-- Name: business_absence_delegations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_absence_delegations (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    user_id uuid NOT NULL,
    delegate_id uuid NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    note text,
    status text DEFAULT 'proposed'::text NOT NULL,
    responded_at timestamp with time zone,
    moved_count integer DEFAULT 0 NOT NULL,
    skipped_count integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_absence_delegations_check CHECK ((ends_at > starts_at)),
    CONSTRAINT business_absence_delegations_check1 CHECK ((user_id <> delegate_id)),
    CONSTRAINT business_absence_delegations_note_check CHECK (((note IS NULL) OR (char_length(note) <= 500))),
    CONSTRAINT business_absence_delegations_status_check CHECK ((status = ANY (ARRAY['proposed'::text, 'accepted'::text, 'declined'::text, 'cancelled'::text])))
);


ALTER TABLE public.business_absence_delegations OWNER TO baseline_fixture_owner;

--
-- Name: business_absence_delegations_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_absence_delegations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_absence_delegations_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_absence_delegations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_absence_delegations_id_seq OWNED BY public.business_absence_delegations.id;


--
-- Name: business_access_code_redemptions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_access_code_redemptions (
    id bigint NOT NULL,
    code_id bigint NOT NULL,
    user_id uuid NOT NULL,
    membership_id bigint,
    ip_address inet,
    user_agent text,
    redeemed_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.business_access_code_redemptions OWNER TO baseline_fixture_owner;

--
-- Name: business_access_code_redemptions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_access_code_redemptions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_access_code_redemptions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_access_code_redemptions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_access_code_redemptions_id_seq OWNED BY public.business_access_code_redemptions.id;


--
-- Name: business_access_codes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_access_codes (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    code character varying(32) NOT NULL,
    role character varying(30) DEFAULT 'representative'::character varying NOT NULL,
    label character varying(120),
    max_uses integer,
    uses integer DEFAULT 0 NOT NULL,
    requires_approval boolean DEFAULT true NOT NULL,
    expires_at timestamp with time zone,
    is_active boolean DEFAULT true NOT NULL,
    created_by uuid,
    rotated_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_access_codes_role_check CHECK (((role)::text = ANY ((ARRAY['manager'::character varying, 'representative'::character varying, 'employee'::character varying, 'support_agent'::character varying])::text[])))
);


ALTER TABLE public.business_access_codes OWNER TO baseline_fixture_owner;

--
-- Name: business_access_codes_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_access_codes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_access_codes_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_access_codes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_access_codes_id_seq OWNED BY public.business_access_codes.id;


--
-- Name: business_advanced_settings; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_advanced_settings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    stripe_connect_account_id character varying(500),
    stripe_payment_method character varying(50) DEFAULT 'card'::character varying,
    enable_subscription_services boolean DEFAULT false,
    default_appointment_duration_minutes integer DEFAULT 60,
    buffer_time_between_appointments_minutes integer DEFAULT 0,
    api_webhook_secret character varying(500),
    api_rate_limit_per_minute integer DEFAULT 100,
    sms_from_number character varying(20),
    email_from_address character varying(255),
    email_from_name character varying(255),
    allow_customer_rescheduling boolean DEFAULT true,
    allow_customer_cancellations boolean DEFAULT true,
    auto_confirm_bookings boolean DEFAULT false,
    booking_confirmation_delay_hours integer DEFAULT 0,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT business_advanced_api_webhook_secret_never_stored CHECK ((api_webhook_secret IS NULL)),
    CONSTRAINT business_advanced_settings_stripe_payment_method_check CHECK (((stripe_payment_method)::text = ANY ((ARRAY['card'::character varying, 'ach'::character varying, 'all'::character varying])::text[])))
);


ALTER TABLE public.business_advanced_settings OWNER TO baseline_fixture_owner;

--
-- Name: business_appointment_assignment_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_appointment_assignment_events (
    id bigint NOT NULL,
    appointment_id uuid NOT NULL,
    business_id integer NOT NULL,
    from_staff_id uuid,
    to_staff_id uuid,
    actor_id uuid,
    source text NOT NULL,
    reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_appointment_assignment_events_source_check CHECK ((source = ANY (ARRAY['reassign'::text, 'claim'::text, 'release'::text, 'transfer'::text, 'handover'::text, 'absence'::text, 'offboarding'::text, 'confirm'::text, 'decline'::text, 'coverage'::text, 'shift_swap'::text, 'delegation'::text, 'exception_reassign'::text])))
);


ALTER TABLE public.business_appointment_assignment_events OWNER TO baseline_fixture_owner;

--
-- Name: business_appointment_assignment_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_appointment_assignment_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_appointment_assignment_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_appointment_assignment_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_appointment_assignment_events_id_seq OWNED BY public.business_appointment_assignment_events.id;


--
-- Name: business_appointment_checklist_items; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_appointment_checklist_items (
    id bigint NOT NULL,
    appointment_id uuid NOT NULL,
    label text NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    required boolean DEFAULT true NOT NULL,
    done_at timestamp with time zone,
    done_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_appointment_checklist_items_label_check CHECK (((char_length(label) >= 1) AND (char_length(label) <= 160)))
);


ALTER TABLE public.business_appointment_checklist_items OWNER TO baseline_fixture_owner;

--
-- Name: business_appointment_checklist_items_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_appointment_checklist_items_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_appointment_checklist_items_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_appointment_checklist_items_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_appointment_checklist_items_id_seq OWNED BY public.business_appointment_checklist_items.id;


--
-- Name: business_appointment_completions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_appointment_completions (
    appointment_id uuid NOT NULL,
    business_id integer NOT NULL,
    summary text NOT NULL,
    follow_up_needed boolean DEFAULT false NOT NULL,
    follow_up_note text,
    customer_signoff_name text,
    recorded_by uuid,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_appointment_completions_customer_signoff_name_check CHECK (((customer_signoff_name IS NULL) OR (char_length(customer_signoff_name) <= 120))),
    CONSTRAINT business_appointment_completions_follow_up_note_check CHECK (((follow_up_note IS NULL) OR (char_length(follow_up_note) <= 1000))),
    CONSTRAINT business_appointment_completions_summary_check CHECK (((char_length(summary) >= 5) AND (char_length(summary) <= 2000)))
);


ALTER TABLE public.business_appointment_completions OWNER TO baseline_fixture_owner;

--
-- Name: business_appointment_crew; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_appointment_crew (
    appointment_id uuid NOT NULL,
    user_id uuid NOT NULL,
    business_id integer NOT NULL,
    role text DEFAULT 'member'::text NOT NULL,
    task_note text,
    allocated_by uuid,
    allocated_at timestamp with time zone DEFAULT now() NOT NULL,
    attendance text DEFAULT 'pending'::text NOT NULL,
    responded_at timestamp with time zone,
    CONSTRAINT business_appointment_crew_attendance_check CHECK ((attendance = ANY (ARRAY['pending'::text, 'confirmed'::text, 'declined'::text, 'checked_in'::text]))),
    CONSTRAINT business_appointment_crew_role_check CHECK ((role = ANY (ARRAY['lead'::text, 'member'::text]))),
    CONSTRAINT business_appointment_crew_task_note_check CHECK (((task_note IS NULL) OR (char_length(task_note) <= 300)))
);


ALTER TABLE public.business_appointment_crew OWNER TO baseline_fixture_owner;

--
-- Name: business_appointment_documents; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_appointment_documents (
    id bigint NOT NULL,
    appointment_id uuid NOT NULL,
    business_id integer NOT NULL,
    title text NOT NULL,
    body text,
    url text,
    uploaded_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_appointment_documents_body_check CHECK (((body IS NULL) OR (char_length(body) <= 5000))),
    CONSTRAINT business_appointment_documents_title_check CHECK (((char_length(title) >= 1) AND (char_length(title) <= 120))),
    CONSTRAINT business_appointment_documents_url_check CHECK (((url IS NULL) OR (url ~ '^https://'::text)))
);


ALTER TABLE public.business_appointment_documents OWNER TO baseline_fixture_owner;

--
-- Name: business_appointment_documents_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_appointment_documents_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_appointment_documents_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_appointment_documents_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_appointment_documents_id_seq OWNED BY public.business_appointment_documents.id;


--
-- Name: business_appointment_materials; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_appointment_materials (
    id bigint NOT NULL,
    appointment_id uuid NOT NULL,
    business_id integer NOT NULL,
    name text NOT NULL,
    quantity numeric(12,3) NOT NULL,
    unit text,
    cost_cents bigint,
    note text,
    recorded_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_appointment_materials_cost_cents_check CHECK (((cost_cents IS NULL) OR (cost_cents >= 0))),
    CONSTRAINT business_appointment_materials_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 120))),
    CONSTRAINT business_appointment_materials_note_check CHECK (((note IS NULL) OR (char_length(note) <= 300))),
    CONSTRAINT business_appointment_materials_quantity_check CHECK ((quantity > (0)::numeric)),
    CONSTRAINT business_appointment_materials_unit_check CHECK (((unit IS NULL) OR (char_length(unit) <= 20)))
);


ALTER TABLE public.business_appointment_materials OWNER TO baseline_fixture_owner;

--
-- Name: business_appointment_materials_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_appointment_materials_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_appointment_materials_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_appointment_materials_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_appointment_materials_id_seq OWNED BY public.business_appointment_materials.id;


--
-- Name: business_appointment_notes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_appointment_notes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    appointment_id uuid NOT NULL,
    created_by_id uuid NOT NULL,
    note_type character varying(50) DEFAULT 'internal'::character varying NOT NULL,
    content text NOT NULL,
    is_pinned boolean DEFAULT false,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT business_appointment_notes_note_type_check CHECK (((note_type)::text = ANY ((ARRAY['internal'::character varying, 'customer_visible'::character varying])::text[])))
);


ALTER TABLE public.business_appointment_notes OWNER TO baseline_fixture_owner;

--
-- Name: business_appointment_progress; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_appointment_progress (
    id bigint NOT NULL,
    appointment_id uuid NOT NULL,
    business_id integer NOT NULL,
    author_id uuid,
    percent integer,
    note text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_appointment_progress_note_check CHECK (((char_length(note) >= 1) AND (char_length(note) <= 1000))),
    CONSTRAINT business_appointment_progress_percent_check CHECK (((percent IS NULL) OR ((percent >= 0) AND (percent <= 100))))
);


ALTER TABLE public.business_appointment_progress OWNER TO baseline_fixture_owner;

--
-- Name: business_appointment_progress_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_appointment_progress_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_appointment_progress_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_appointment_progress_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_appointment_progress_id_seq OWNED BY public.business_appointment_progress.id;


--
-- Name: business_appointment_reminders; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_appointment_reminders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    appointment_id uuid NOT NULL,
    reminder_type character varying(50) NOT NULL,
    scheduled_at timestamp with time zone NOT NULL,
    hours_before integer NOT NULL,
    sent_at timestamp with time zone,
    delivery_status character varying(50) DEFAULT 'pending'::character varying,
    failure_reason character varying(500),
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT business_appointment_reminders_delivery_status_check CHECK (((delivery_status)::text = ANY ((ARRAY['pending'::character varying, 'sent'::character varying, 'failed'::character varying, 'bounced'::character varying])::text[]))),
    CONSTRAINT business_appointment_reminders_reminder_type_check CHECK (((reminder_type)::text = ANY ((ARRAY['sms'::character varying, 'email'::character varying])::text[])))
);


ALTER TABLE public.business_appointment_reminders OWNER TO baseline_fixture_owner;

--
-- Name: business_appointment_reschedule_history; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_appointment_reschedule_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    appointment_id uuid NOT NULL,
    original_start_time timestamp with time zone NOT NULL,
    original_end_time timestamp with time zone NOT NULL,
    new_start_time timestamp with time zone NOT NULL,
    new_end_time timestamp with time zone NOT NULL,
    rescheduled_by_id uuid NOT NULL,
    rescheduled_by_type character varying(50) NOT NULL,
    reason character varying(500),
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT business_appointment_reschedule_histo_rescheduled_by_type_check CHECK (((rescheduled_by_type)::text = ANY ((ARRAY['customer'::character varying, 'business'::character varying])::text[])))
);


ALTER TABLE public.business_appointment_reschedule_history OWNER TO baseline_fixture_owner;

--
-- Name: business_appointments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_appointments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    service_id integer NOT NULL,
    staff_id uuid,
    customer_id uuid,
    customer_name character varying(255),
    customer_email character varying(255),
    customer_phone character varying(20),
    customer_notes text,
    start_time timestamp with time zone NOT NULL,
    end_time timestamp with time zone NOT NULL,
    status character varying(50) DEFAULT 'pending'::character varying NOT NULL,
    payment_status character varying(50) DEFAULT 'pending'::character varying NOT NULL,
    base_price_cents bigint DEFAULT 0 NOT NULL,
    final_price_cents bigint DEFAULT 0 NOT NULL,
    stripe_payment_intent_id character varying(500),
    cancellation_reason character varying(500),
    cancelled_by character varying(50),
    cancelled_at timestamp with time zone,
    completed_at timestamp with time zone,
    feedback_rating integer,
    feedback_notes text,
    reminder_sent_24h boolean DEFAULT false,
    reminder_sent_2h boolean DEFAULT false,
    no_show_marked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    cancellation_fee_cents integer DEFAULT 0 NOT NULL,
    dispatch_status text,
    dispatch_responded_at timestamp with time zone,
    dispatch_note text,
    arrived_at timestamp with time zone,
    paid_at timestamp with time zone,
    payment_method character varying(20),
    CONSTRAINT ba_valid_time_range CHECK ((start_time < end_time)),
    CONSTRAINT business_appointments_base_price_cents_check CHECK ((base_price_cents >= 0)),
    CONSTRAINT business_appointments_cancelled_by_check CHECK (((cancelled_by)::text = ANY ((ARRAY['customer'::character varying, 'business'::character varying, 'system'::character varying])::text[]))),
    CONSTRAINT business_appointments_dispatch_status_check CHECK (((dispatch_status IS NULL) OR (dispatch_status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'declined'::text])))),
    CONSTRAINT business_appointments_feedback_rating_check CHECK (((feedback_rating >= 1) AND (feedback_rating <= 5))),
    CONSTRAINT business_appointments_final_price_cents_check CHECK ((final_price_cents >= 0)),
    CONSTRAINT business_appointments_payment_method_check CHECK (((payment_method IS NULL) OR ((payment_method)::text = ANY ((ARRAY['cash'::character varying, 'card'::character varying, 'transfer'::character varying, 'other'::character varying, 'stripe'::character varying, 'credit'::character varying])::text[])))),
    CONSTRAINT business_appointments_payment_status_check CHECK (((payment_status)::text = ANY ((ARRAY['pending'::character varying, 'paid'::character varying, 'refunded'::character varying, 'partial_refund'::character varying])::text[]))),
    CONSTRAINT business_appointments_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'confirmed'::character varying, 'in_progress'::character varying, 'completed'::character varying, 'cancelled'::character varying, 'no_show'::character varying])::text[])))
);


ALTER TABLE public.business_appointments OWNER TO baseline_fixture_owner;

--
-- Name: business_audit_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_audit_log (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    actor_user_id uuid,
    actor_role character varying(40),
    action character varying(80) NOT NULL,
    target_type character varying(60),
    target_id character varying(120),
    before_state jsonb,
    after_state jsonb,
    metadata jsonb,
    ip_address inet,
    user_agent text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    impersonated_by uuid
);


ALTER TABLE public.business_audit_log OWNER TO baseline_fixture_owner;

--
-- Name: business_audit_log_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_audit_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_audit_log_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_audit_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_audit_log_id_seq OWNED BY public.business_audit_log.id;


--
-- Name: business_booking_rules; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_booking_rules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    min_advance_booking_hours integer DEFAULT 0,
    max_advance_booking_days integer DEFAULT 365,
    cancellation_allowed_hours_before integer DEFAULT 24,
    require_payment_upfront boolean DEFAULT true,
    allow_customer_reschedule boolean DEFAULT true,
    require_customer_confirmation boolean DEFAULT false,
    auto_cancel_no_show_hours integer DEFAULT 0,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    daily_booking_limit integer,
    CONSTRAINT business_booking_rules_cancellation_allowed_hours_before_check CHECK ((cancellation_allowed_hours_before >= 0)),
    CONSTRAINT business_booking_rules_daily_booking_limit_check CHECK (((daily_booking_limit IS NULL) OR ((daily_booking_limit >= 1) AND (daily_booking_limit <= 1000)))),
    CONSTRAINT business_booking_rules_max_advance_booking_days_check CHECK ((max_advance_booking_days > 0)),
    CONSTRAINT business_booking_rules_min_advance_booking_hours_check CHECK ((min_advance_booking_hours >= 0))
);


ALTER TABLE public.business_booking_rules OWNER TO baseline_fixture_owner;

--
-- Name: business_broadcast_deliveries; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_broadcast_deliveries (
    id bigint NOT NULL,
    broadcast_id bigint NOT NULL,
    recipient_id bigint NOT NULL,
    channel text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    skip_reason text,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    lease_token uuid,
    lease_expires_at timestamp with time zone,
    provider_message_id text,
    notification_id bigint,
    devices_sent integer,
    sent_at timestamp with time zone,
    opened_at timestamp with time zone,
    open_count integer DEFAULT 0 NOT NULL,
    clicked_at timestamp with time zone,
    click_count integer DEFAULT 0 NOT NULL,
    last_error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    delivered_at timestamp with time zone,
    bounced_at timestamp with time zone,
    bounce_type text,
    complained_at timestamp with time zone,
    provider_failed_at timestamp with time zone,
    provider_event_at timestamp with time zone,
    CONSTRAINT business_broadcast_deliveries_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT business_broadcast_deliveries_channel_check CHECK ((channel = ANY (ARRAY['in_app'::text, 'push'::text, 'email'::text]))),
    CONSTRAINT business_broadcast_deliveries_check CHECK (((status = 'sending'::text) = (lease_token IS NOT NULL))),
    CONSTRAINT business_broadcast_deliveries_check1 CHECK (((status <> 'skipped'::text) OR (skip_reason IS NOT NULL))),
    CONSTRAINT business_broadcast_deliveries_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'sending'::text, 'sent'::text, 'failed'::text, 'skipped'::text])))
);


ALTER TABLE public.business_broadcast_deliveries OWNER TO baseline_fixture_owner;

--
-- Name: business_broadcast_deliveries_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_broadcast_deliveries_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_broadcast_deliveries_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_broadcast_deliveries_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_broadcast_deliveries_id_seq OWNED BY public.business_broadcast_deliveries.id;


--
-- Name: business_broadcast_recipients; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_broadcast_recipients (
    id bigint NOT NULL,
    broadcast_id bigint NOT NULL,
    business_id integer NOT NULL,
    client_id bigint,
    user_id uuid,
    email text,
    tracking_token text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.business_broadcast_recipients OWNER TO baseline_fixture_owner;

--
-- Name: business_broadcast_recipients_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_broadcast_recipients_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_broadcast_recipients_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_broadcast_recipients_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_broadcast_recipients_id_seq OWNED BY public.business_broadcast_recipients.id;


--
-- Name: business_broadcast_suppressions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_broadcast_suppressions (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    email text,
    user_id uuid,
    broadcast_id bigint,
    source text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_broadcast_suppressions_check CHECK (((email IS NOT NULL) OR (user_id IS NOT NULL))),
    CONSTRAINT business_broadcast_suppressions_source_check CHECK ((source = ANY (ARRAY['unsubscribe_link'::text, 'one_click'::text, 'owner'::text, 'hard_bounce'::text, 'complaint'::text])))
);


ALTER TABLE public.business_broadcast_suppressions OWNER TO baseline_fixture_owner;

--
-- Name: business_broadcast_suppressions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_broadcast_suppressions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_broadcast_suppressions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_broadcast_suppressions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_broadcast_suppressions_id_seq OWNED BY public.business_broadcast_suppressions.id;


--
-- Name: business_broadcasts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_broadcasts (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    subject character varying(300) NOT NULL,
    body text NOT NULL,
    audience_tag character varying(100),
    sent_at timestamp with time zone,
    recipient_count integer,
    status character varying(20) DEFAULT 'draft'::character varying NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    message text NOT NULL,
    channel character varying(30) DEFAULT 'email'::character varying NOT NULL,
    audience character varying(100) DEFAULT 'all'::character varying NOT NULL,
    scheduled_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    channels text[],
    queued_at timestamp with time zone,
    completed_at timestamp with time zone,
    queued_by uuid,
    tracked_links jsonb DEFAULT '[]'::jsonb NOT NULL,
    delivery_tracked boolean DEFAULT false NOT NULL,
    CONSTRAINT bb_status_check CHECK (((status)::text = ANY ((ARRAY['draft'::character varying, 'scheduled'::character varying, 'sending'::character varying, 'sent'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.business_broadcasts OWNER TO baseline_fixture_owner;

--
-- Name: business_broadcasts_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_broadcasts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_broadcasts_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_broadcasts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_broadcasts_id_seq OWNED BY public.business_broadcasts.id;


--
-- Name: business_client_packages; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_client_packages (
    id bigint NOT NULL,
    package_id bigint NOT NULL,
    business_id integer NOT NULL,
    client_user_id uuid,
    client_name character varying(200),
    client_email character varying(255),
    sessions_remaining integer NOT NULL,
    purchased_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    customer_id uuid,
    sessions_used integer DEFAULT 0 NOT NULL,
    paid_cents integer,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT bcp_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'exhausted'::character varying, 'expired'::character varying, 'cancelled'::character varying])::text[]))),
    CONSTRAINT business_client_packages_sessions_nonnegative CHECK (((sessions_remaining >= 0) AND (sessions_used >= 0)))
);


ALTER TABLE public.business_client_packages OWNER TO baseline_fixture_owner;

--
-- Name: business_client_packages_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_client_packages_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_client_packages_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_client_packages_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_client_packages_id_seq OWNED BY public.business_client_packages.id;


--
-- Name: business_clients; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_clients (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    customer_id uuid,
    display_name character varying(160) NOT NULL,
    email character varying(255),
    phone character varying(60),
    address_line character varying(255),
    city character varying(120),
    state character varying(120),
    postal_code character varying(40),
    country character varying(80),
    status character varying(32) DEFAULT 'active'::character varying NOT NULL,
    tags text[] DEFAULT '{}'::text[] NOT NULL,
    internal_notes text,
    preferred_contact character varying(20),
    lifetime_value_cents bigint DEFAULT 0 NOT NULL,
    total_jobs integer DEFAULT 0 NOT NULL,
    last_job_at timestamp with time zone,
    first_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    deleted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    address_line_encrypted text,
    CONSTRAINT business_clients_preferred_contact_check CHECK (((preferred_contact IS NULL) OR ((preferred_contact)::text = ANY ((ARRAY['email'::character varying, 'phone'::character varying, 'sms'::character varying])::text[])))),
    CONSTRAINT business_clients_status_check CHECK (((status)::text = ANY ((ARRAY['lead'::character varying, 'active'::character varying, 'past'::character varying, 'archived'::character varying, 'blocked'::character varying])::text[])))
);


ALTER TABLE public.business_clients OWNER TO baseline_fixture_owner;

--
-- Name: TABLE business_clients; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.business_clients IS 'Per-business client list. Each row is a customer the business has worked with (or a lead). customer_id links to users(id) when the customer has an OxSteed account; otherwise display_name + contact fields hold the off-platform record.';


--
-- Name: business_clients_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_clients_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_clients_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_clients_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_clients_id_seq OWNED BY public.business_clients.id;


--
-- Name: business_closure_plans; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_closure_plans (
    business_id integer NOT NULL,
    target_date date,
    reason text,
    customer_message text,
    export_confirmed_at timestamp with time zone,
    export_confirmed_by uuid,
    version integer DEFAULT 1 NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_closure_plans_customer_message_check CHECK (((customer_message IS NULL) OR (char_length(customer_message) <= 2000))),
    CONSTRAINT business_closure_plans_reason_check CHECK (((reason IS NULL) OR (char_length(reason) <= 500)))
);


ALTER TABLE public.business_closure_plans OWNER TO baseline_fixture_owner;

--
-- Name: business_conversation_participants; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_conversation_participants (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    conversation_id uuid NOT NULL,
    user_id uuid NOT NULL,
    is_muted boolean DEFAULT false,
    last_read_message_id uuid,
    last_read_at timestamp with time zone,
    joined_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.business_conversation_participants OWNER TO baseline_fixture_owner;

--
-- Name: business_conversations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_conversations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    conversation_type character varying(50) NOT NULL,
    customer_id uuid,
    customer_name character varying(255),
    customer_email character varying(255),
    customer_phone character varying(20),
    created_by_id uuid NOT NULL,
    subject character varying(500),
    status character varying(50) DEFAULT 'active'::character varying NOT NULL,
    last_message_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    legacy_conversation_id uuid,
    assigned_to_user_id uuid,
    assigned_at timestamp with time zone,
    client_request_id uuid,
    CONSTRAINT business_conversations_conversation_type_check CHECK (((conversation_type)::text = ANY ((ARRAY['team'::character varying, 'customer'::character varying])::text[]))),
    CONSTRAINT business_conversations_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'archived'::character varying, 'resolved'::character varying, 'spam'::character varying])::text[]))),
    CONSTRAINT customer_conv_needs_email CHECK (((((conversation_type)::text = 'customer'::text) AND (customer_email IS NOT NULL)) OR ((conversation_type)::text = 'team'::text))),
    CONSTRAINT team_conv_no_customer CHECK (((((conversation_type)::text = 'team'::text) AND (customer_id IS NULL)) OR ((conversation_type)::text = 'customer'::text)))
);


ALTER TABLE public.business_conversations OWNER TO baseline_fixture_owner;

--
-- Name: business_cost_snapshots; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_cost_snapshots (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    period_month date NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    revenue_cents bigint NOT NULL,
    expense_cents bigint NOT NULL,
    labor_cents bigint NOT NULL,
    labor_hours numeric(12,2) NOT NULL,
    expenses_by_category jsonb DEFAULT '{}'::jsonb NOT NULL,
    note text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_cost_snapshots_note_check CHECK (((note IS NULL) OR (char_length(note) <= 500))),
    CONSTRAINT business_cost_snapshots_period_month_check CHECK ((EXTRACT(day FROM period_month) = (1)::numeric))
);


ALTER TABLE public.business_cost_snapshots OWNER TO baseline_fixture_owner;

--
-- Name: business_cost_snapshots_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_cost_snapshots_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_cost_snapshots_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_cost_snapshots_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_cost_snapshots_id_seq OWNED BY public.business_cost_snapshots.id;


--
-- Name: business_crew_members; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_crew_members (
    crew_id bigint NOT NULL,
    user_id uuid NOT NULL,
    added_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.business_crew_members OWNER TO baseline_fixture_owner;

--
-- Name: business_crews; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_crews (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    name text NOT NULL,
    lead_user_id uuid,
    is_active boolean DEFAULT true NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_crews_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 60)))
);


ALTER TABLE public.business_crews OWNER TO baseline_fixture_owner;

--
-- Name: business_crews_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_crews_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_crews_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_crews_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_crews_id_seq OWNED BY public.business_crews.id;


--
-- Name: business_daily_metrics; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_daily_metrics (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    metric_date date NOT NULL,
    total_conversations_created integer DEFAULT 0,
    total_conversations_resolved integer DEFAULT 0,
    avg_first_response_seconds integer,
    avg_resolution_seconds integer,
    avg_csat_score numeric(3,2),
    total_agents_active integer DEFAULT 0,
    total_agents_available integer DEFAULT 0,
    queue_length_peak integer DEFAULT 0,
    queue_length_avg integer DEFAULT 0,
    avg_wait_time_seconds integer,
    sla_first_response_compliance numeric(3,2),
    sla_resolution_compliance numeric(3,2),
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    date date
);


ALTER TABLE public.business_daily_metrics OWNER TO baseline_fixture_owner;

--
-- Name: business_deputies; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_deputies (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    deputy_user_id uuid NOT NULL,
    membership_id bigint NOT NULL,
    starts_at timestamp with time zone DEFAULT now() NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    ended_at timestamp with time zone,
    note text,
    granted_codes text[] DEFAULT '{}'::text[] NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_deputies_check CHECK ((ends_at > starts_at)),
    CONSTRAINT business_deputies_note_check CHECK (((note IS NULL) OR (char_length(note) <= 500)))
);


ALTER TABLE public.business_deputies OWNER TO baseline_fixture_owner;

--
-- Name: business_deputies_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_deputies_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_deputies_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_deputies_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_deputies_id_seq OWNED BY public.business_deputies.id;


--
-- Name: business_ein_successor_indexes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_ein_successor_indexes (
    business_id integer NOT NULL,
    owner_user_id uuid NOT NULL,
    generation_id text NOT NULL,
    ein_blind_index text NOT NULL,
    CONSTRAINT business_ein_successor_indexes_ein_blind_index_check CHECK ((ein_blind_index ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT business_ein_successor_indexes_generation_id_check CHECK (((generation_id ~ '^bi-[a-z0-9]([a-z0-9-]{0,59}[a-z0-9])?$'::text) AND (generation_id <> ALL (ARRAY['bi-legacy'::text, 'bi-legacy-unversioned'::text]))))
);


ALTER TABLE public.business_ein_successor_indexes OWNER TO baseline_fixture_owner;

--
-- Name: TABLE business_ein_successor_indexes; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.business_ein_successor_indexes IS 'Source-disabled tax-ID successor HMAC proof sidecar; no business eligibility or runtime lookup change.';


--
-- Name: business_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_events (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    created_by uuid NOT NULL,
    assignee_id uuid,
    category character varying(40) DEFAULT 'other'::character varying NOT NULL,
    title character varying(200) NOT NULL,
    description text,
    location character varying(255),
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    all_day boolean DEFAULT false NOT NULL,
    color character varying(20),
    status character varying(20) DEFAULT 'scheduled'::character varying NOT NULL,
    remind_minutes integer,
    recurrence character varying(20) DEFAULT 'none'::character varying NOT NULL,
    related_job_id uuid,
    related_invoice_id bigint,
    related_appointment_id bigint,
    deleted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_events_category_check CHECK (((category)::text = ANY ((ARRAY['team_meeting'::character varying, 'delivery'::character varying, 'supplier_visit'::character varying, 'vehicle_maintenance'::character varying, 'training'::character varying, 'marketing'::character varying, 'inspection'::character varying, 'site_visit'::character varying, 'admin'::character varying, 'holiday'::character varying, 'time_off'::character varying, 'other'::character varying])::text[]))),
    CONSTRAINT business_events_recurrence_check CHECK (((recurrence)::text = ANY ((ARRAY['none'::character varying, 'daily'::character varying, 'weekly'::character varying, 'biweekly'::character varying, 'monthly'::character varying])::text[]))),
    CONSTRAINT business_events_remind_minutes_check CHECK (((remind_minutes >= 0) AND (remind_minutes <= 10080))),
    CONSTRAINT business_events_status_check CHECK (((status)::text = ANY ((ARRAY['scheduled'::character varying, 'completed'::character varying, 'cancelled'::character varying])::text[]))),
    CONSTRAINT business_events_time_check CHECK ((ends_at > starts_at))
);


ALTER TABLE public.business_events OWNER TO baseline_fixture_owner;

--
-- Name: TABLE business_events; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.business_events IS 'Internal calendar events for a business (team meetings, deliveries, vehicle maintenance, holidays). Customer-facing bookings live in `appointments` and are joined into the same feed via appointments.business_id.';


--
-- Name: business_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_events_id_seq OWNED BY public.business_events.id;


--
-- Name: business_expense_categories; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_expense_categories (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    name text NOT NULL,
    base_category text NOT NULL,
    is_archived boolean DEFAULT false NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_expense_categories_base_category_check CHECK ((base_category = ANY (ARRAY['materials'::text, 'labor'::text, 'vehicle'::text, 'software'::text, 'marketing'::text, 'equipment'::text, 'utilities'::text, 'other'::text]))),
    CONSTRAINT business_expense_categories_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 60)))
);


ALTER TABLE public.business_expense_categories OWNER TO baseline_fixture_owner;

--
-- Name: business_expense_categories_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_expense_categories_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_expense_categories_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_expense_categories_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_expense_categories_id_seq OWNED BY public.business_expense_categories.id;


--
-- Name: business_expenses; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_expenses (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    category character varying(60) NOT NULL,
    description text NOT NULL,
    amount_cents integer NOT NULL,
    expense_date date DEFAULT CURRENT_DATE NOT NULL,
    receipt_url text,
    notes text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    statement_currency_code text,
    statement_minor_unit_digits smallint,
    approval_status text DEFAULT 'approved'::text NOT NULL,
    approved_by uuid,
    approval_decided_at timestamp with time zone,
    approval_note text,
    custom_category_id bigint,
    CONSTRAINT business_expenses_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT business_expenses_approval_status_check CHECK ((approval_status = ANY (ARRAY['approved'::text, 'pending'::text, 'rejected'::text]))),
    CONSTRAINT business_expenses_category_check CHECK (((category)::text = ANY ((ARRAY['materials'::character varying, 'labor'::character varying, 'vehicle'::character varying, 'software'::character varying, 'marketing'::character varying, 'equipment'::character varying, 'utilities'::character varying, 'other'::character varying])::text[])))
);


ALTER TABLE public.business_expenses OWNER TO baseline_fixture_owner;

--
-- Name: business_expenses_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_expenses_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_expenses_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_expenses_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_expenses_id_seq OWNED BY public.business_expenses.id;


--
-- Name: business_faqs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_faqs (
    id integer NOT NULL,
    business_id integer NOT NULL,
    question character varying(280) NOT NULL,
    answer text NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.business_faqs OWNER TO baseline_fixture_owner;

--
-- Name: business_faqs_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_faqs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_faqs_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_faqs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_faqs_id_seq OWNED BY public.business_faqs.id;


--
-- Name: business_feature_settings; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_feature_settings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    bookings_enabled boolean DEFAULT true,
    online_bookings_enabled boolean DEFAULT true,
    phone_bookings_enabled boolean DEFAULT false,
    messaging_enabled boolean DEFAULT true,
    customer_messaging_enabled boolean DEFAULT true,
    team_messaging_enabled boolean DEFAULT true,
    appointment_reminders_enabled boolean DEFAULT true,
    customer_feedback_enabled boolean DEFAULT true,
    waitlist_enabled boolean DEFAULT false,
    recurring_services_enabled boolean DEFAULT false,
    group_bookings_enabled boolean DEFAULT false,
    dynamic_pricing_enabled boolean DEFAULT true,
    price_display_strategy character varying(50) DEFAULT 'final'::character varying,
    inventory_tracking_enabled boolean DEFAULT false,
    advance_payment_required boolean DEFAULT true,
    deposit_required boolean DEFAULT false,
    deposit_percent integer,
    automatic_reminders_enabled boolean DEFAULT true,
    manual_approval_required boolean DEFAULT false,
    customer_cancellation_enabled boolean DEFAULT true,
    staff_scheduling_visibility character varying(50) DEFAULT 'private'::character varying,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT business_feature_settings_deposit_percent_check CHECK (((deposit_percent >= 0) AND (deposit_percent <= 100))),
    CONSTRAINT business_feature_settings_price_display_strategy_check CHECK (((price_display_strategy)::text = ANY ((ARRAY['base'::character varying, 'final'::character varying, 'range'::character varying])::text[]))),
    CONSTRAINT business_feature_settings_staff_scheduling_visibility_check CHECK (((staff_scheduling_visibility)::text = ANY ((ARRAY['private'::character varying, 'business_only'::character varying, 'public'::character varying])::text[])))
);


ALTER TABLE public.business_feature_settings OWNER TO baseline_fixture_owner;

--
-- Name: business_feature_usage; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_feature_usage (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    feature_name character varying(100) NOT NULL,
    usage_count integer DEFAULT 0,
    last_used_at timestamp with time zone,
    month_year character varying(7) NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.business_feature_usage OWNER TO baseline_fixture_owner;

--
-- Name: business_featured_placement_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_featured_placement_requests (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    requested_by_id uuid,
    category character varying(160),
    zip character varying(20),
    note text,
    source character varying(80) DEFAULT 'promote_page'::character varying NOT NULL,
    status character varying(30) DEFAULT 'requested'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_by_id uuid,
    decided_at timestamp with time zone,
    decision_note text,
    featured_restaurant_id bigint,
    CONSTRAINT bfpr_status_check CHECK (((status)::text = ANY ((ARRAY['requested'::character varying, 'contacted'::character varying, 'approved'::character varying, 'declined'::character varying, 'closed'::character varying])::text[])))
);


ALTER TABLE public.business_featured_placement_requests OWNER TO baseline_fixture_owner;

--
-- Name: business_featured_placement_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_featured_placement_requests_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_featured_placement_requests_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_featured_placement_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_featured_placement_requests_id_seq OWNED BY public.business_featured_placement_requests.id;


--
-- Name: business_feedback_followups; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_feedback_followups (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    appointment_id uuid NOT NULL,
    rating integer NOT NULL,
    staff_id uuid,
    routed_to uuid,
    status text DEFAULT 'open'::text NOT NULL,
    note text,
    handled_by uuid,
    handled_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_feedback_followups_note_check CHECK (((note IS NULL) OR (char_length(note) <= 1000))),
    CONSTRAINT business_feedback_followups_rating_check CHECK (((rating >= 1) AND (rating <= 5))),
    CONSTRAINT business_feedback_followups_status_check CHECK ((status = ANY (ARRAY['open'::text, 'contacted'::text, 'resolved'::text])))
);


ALTER TABLE public.business_feedback_followups OWNER TO baseline_fixture_owner;

--
-- Name: business_feedback_followups_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_feedback_followups_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_feedback_followups_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_feedback_followups_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_feedback_followups_id_seq OWNED BY public.business_feedback_followups.id;


--
-- Name: business_gallery; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_gallery (
    id integer NOT NULL,
    business_id integer NOT NULL,
    url text NOT NULL,
    caption character varying(200),
    alt character varying(200),
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.business_gallery OWNER TO baseline_fixture_owner;

--
-- Name: business_gallery_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_gallery_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_gallery_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_gallery_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_gallery_id_seq OWNED BY public.business_gallery.id;


--
-- Name: business_goals; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_goals (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    business_id integer NOT NULL,
    title character varying(120) NOT NULL,
    goal_type character varying(30) DEFAULT 'revenue'::character varying NOT NULL,
    period character varying(20) DEFAULT 'monthly'::character varying NOT NULL,
    target_value numeric(12,2) NOT NULL,
    current_value numeric(12,2) DEFAULT 0 NOT NULL,
    period_start date,
    period_end date,
    is_completed boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_goals_goal_type_check CHECK (((goal_type)::text = ANY ((ARRAY['revenue'::character varying, 'profit'::character varying, 'jobs'::character varying, 'clients'::character varying, 'invoiced'::character varying])::text[]))),
    CONSTRAINT business_goals_period_check CHECK (((period)::text = ANY ((ARRAY['weekly'::character varying, 'monthly'::character varying, 'quarterly'::character varying, 'yearly'::character varying])::text[]))),
    CONSTRAINT business_goals_target_value_check CHECK ((target_value > (0)::numeric))
);


ALTER TABLE public.business_goals OWNER TO baseline_fixture_owner;

--
-- Name: business_goals_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_goals_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_goals_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_goals_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_goals_id_seq OWNED BY public.business_goals.id;


--
-- Name: business_handoff_acknowledgments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_handoff_acknowledgments (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    user_id uuid NOT NULL,
    appointment_id uuid,
    handover_id bigint,
    acknowledged_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.business_handoff_acknowledgments OWNER TO baseline_fixture_owner;

--
-- Name: business_handoff_acknowledgments_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_handoff_acknowledgments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_handoff_acknowledgments_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_handoff_acknowledgments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_handoff_acknowledgments_id_seq OWNED BY public.business_handoff_acknowledgments.id;


--
-- Name: business_health_alerts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_health_alerts (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    alert_type character varying(60) NOT NULL,
    severity character varying(20) DEFAULT 'info'::character varying NOT NULL,
    title character varying(300) NOT NULL,
    message text,
    action_url text,
    is_dismissed boolean DEFAULT false NOT NULL,
    dismissed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT bha_severity_check CHECK (((severity)::text = ANY ((ARRAY['info'::character varying, 'warning'::character varying, 'critical'::character varying])::text[])))
);


ALTER TABLE public.business_health_alerts OWNER TO baseline_fixture_owner;

--
-- Name: business_health_alerts_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_health_alerts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_health_alerts_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_health_alerts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_health_alerts_id_seq OWNED BY public.business_health_alerts.id;


--
-- Name: business_holidays; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_holidays (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    holiday_name character varying(255) NOT NULL,
    date date NOT NULL,
    is_working boolean DEFAULT false,
    custom_hours_json jsonb,
    created_by_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.business_holidays OWNER TO baseline_fixture_owner;

--
-- Name: business_hours; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_hours (
    id integer NOT NULL,
    business_id integer NOT NULL,
    day_of_week integer NOT NULL,
    start_time time without time zone,
    end_time time without time zone,
    is_closed boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_hours_day_of_week_check CHECK (((day_of_week >= 0) AND (day_of_week <= 6)))
);


ALTER TABLE public.business_hours OWNER TO baseline_fixture_owner;

--
-- Name: business_hours_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_hours_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_hours_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_hours_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_hours_id_seq OWNED BY public.business_hours.id;


--
-- Name: business_integration_config_versions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_integration_config_versions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    integration_id uuid NOT NULL,
    version_number integer NOT NULL,
    config_json jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_by_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_integration_config_versions_version_number_check CHECK ((version_number >= 1))
);


ALTER TABLE public.business_integration_config_versions OWNER TO baseline_fixture_owner;

--
-- Name: business_integration_promotions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_integration_promotions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    integration_type character varying(100) NOT NULL,
    test_integration_id uuid,
    production_integration_id uuid,
    checklist jsonb DEFAULT '[]'::jsonb NOT NULL,
    approved_by uuid NOT NULL,
    approved_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.business_integration_promotions OWNER TO baseline_fixture_owner;

--
-- Name: business_integration_test_runs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_integration_test_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    integration_id uuid NOT NULL,
    status character varying(20) NOT NULL,
    detail jsonb DEFAULT '{}'::jsonb NOT NULL,
    tested_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_integration_test_runs_status_check CHECK (((status)::text = ANY ((ARRAY['passed'::character varying, 'failed'::character varying, 'untestable'::character varying])::text[])))
);


ALTER TABLE public.business_integration_test_runs OWNER TO baseline_fixture_owner;

--
-- Name: business_integrations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_integrations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    integration_type character varying(100) NOT NULL,
    integration_name character varying(255) NOT NULL,
    is_connected boolean DEFAULT false,
    is_enabled boolean DEFAULT true,
    auth_token text,
    auth_refresh_token text,
    auth_expires_at timestamp with time zone,
    config_json jsonb,
    last_sync_at timestamp with time zone,
    last_error text,
    created_by_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    environment character varying(20) DEFAULT 'production'::character varying NOT NULL,
    production_owner_id uuid,
    production_owner_role character varying(30),
    CONSTRAINT business_integrations_environment_check CHECK (((environment)::text = ANY ((ARRAY['test'::character varying, 'production'::character varying])::text[]))),
    CONSTRAINT business_integrations_integration_type_check CHECK (((integration_type)::text = ANY ((ARRAY['stripe'::character varying, 'api_access'::character varying, 'sms_notifications'::character varying, 'google_calendar'::character varying, 'outlook_calendar'::character varying, 'apple_calendar'::character varying, 'square'::character varying, 'zoom'::character varying, 'zapier'::character varying, 'slack'::character varying, 'custom_webhook'::character varying])::text[]))),
    CONSTRAINT business_integrations_production_owner_role_check CHECK (((production_owner_role)::text = ANY ((ARRAY['owner'::character varying, 'manager'::character varying, 'representative'::character varying])::text[])))
);


ALTER TABLE public.business_integrations OWNER TO baseline_fixture_owner;

--
-- Name: business_invite_tokens; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_invite_tokens (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    owner_id uuid NOT NULL,
    token character varying(80) NOT NULL,
    role character varying(30) DEFAULT 'representative'::character varying NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    used_at timestamp with time zone,
    used_by_id uuid,
    is_revoked boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by_id uuid,
    is_used boolean DEFAULT false,
    used_by_user_id uuid,
    CONSTRAINT business_invite_tokens_role_check CHECK (((role)::text = ANY ((ARRAY['manager'::character varying, 'representative'::character varying, 'employee'::character varying, 'support_agent'::character varying])::text[])))
);


ALTER TABLE public.business_invite_tokens OWNER TO baseline_fixture_owner;

--
-- Name: COLUMN business_invite_tokens.token; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.business_invite_tokens.token IS 'Stored bearer-token hash v1.<sha256> (D-2640); plaintext shown once at creation, never listed.';


--
-- Name: business_invite_tokens_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_invite_tokens_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_invite_tokens_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_invite_tokens_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_invite_tokens_id_seq OWNED BY public.business_invite_tokens.id;


--
-- Name: business_invoice_payment_links; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_invoice_payment_links (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    invoice_id bigint NOT NULL,
    business_id integer NOT NULL,
    payment_type character varying(32) NOT NULL,
    payment_reference text NOT NULL,
    amount numeric(12,2) NOT NULL,
    currency_code character(3) NOT NULL,
    linked_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_invoice_payment_links_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT business_invoice_payment_links_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT business_invoice_payment_links_payment_reference_check CHECK (((char_length(payment_reference) >= 1) AND (char_length(payment_reference) <= 255))),
    CONSTRAINT business_invoice_payment_links_payment_type_check CHECK (((payment_type)::text = ANY ((ARRAY['stripe_payment_intent'::character varying, 'credit_transaction'::character varying, 'manual_reference'::character varying])::text[])))
);


ALTER TABLE public.business_invoice_payment_links OWNER TO baseline_fixture_owner;

--
-- Name: business_invoice_payment_proof_uses; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_invoice_payment_proof_uses (
    id uuid NOT NULL,
    business_id integer NOT NULL,
    invoice_id bigint NOT NULL,
    proof_binding_id uuid NOT NULL,
    review_version character varying(32) NOT NULL,
    proof_ref_encrypted text NOT NULL,
    currency_code character varying(3) NOT NULL,
    currency_minor_units smallint NOT NULL,
    total_minor bigint NOT NULL,
    previous_paid_minor bigint NOT NULL,
    amount_minor bigint NOT NULL,
    maker_user_id text NOT NULL,
    checker_user_id text NOT NULL,
    confirmed_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT business_invoice_payment_proof_uses_amount_minor_check CHECK ((amount_minor > 0)),
    CONSTRAINT business_invoice_payment_proof_uses_business_id_check CHECK ((business_id > 0)),
    CONSTRAINT business_invoice_payment_proof_uses_check CHECK ((lower(maker_user_id) <> lower(checker_user_id))),
    CONSTRAINT business_invoice_payment_proof_uses_check1 CHECK (((previous_paid_minor + amount_minor) <= total_minor)),
    CONSTRAINT business_invoice_payment_proof_uses_checker_user_id_check CHECK (((length(checker_user_id) >= 1) AND (length(checker_user_id) <= 64))),
    CONSTRAINT business_invoice_payment_proof_uses_currency_code_check CHECK (((currency_code)::text ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT business_invoice_payment_proof_uses_currency_minor_units_check CHECK (((currency_minor_units >= 0) AND (currency_minor_units <= 3))),
    CONSTRAINT business_invoice_payment_proof_uses_invoice_id_check CHECK ((invoice_id > 0)),
    CONSTRAINT business_invoice_payment_proof_uses_maker_user_id_check CHECK (((length(maker_user_id) >= 1) AND (length(maker_user_id) <= 64))),
    CONSTRAINT business_invoice_payment_proof_uses_previous_paid_minor_check CHECK ((previous_paid_minor >= 0)),
    CONSTRAINT business_invoice_payment_proof_uses_proof_ref_encrypted_check CHECK (((proof_ref_encrypted ~~ 'v2.%'::text) AND (length(proof_ref_encrypted) <= 2000))),
    CONSTRAINT business_invoice_payment_proof_uses_review_version_check CHECK (((review_version)::text ~ '^[0-9]{1,19}\.[0-9]{1,10}$'::text)),
    CONSTRAINT business_invoice_payment_proof_uses_total_minor_check CHECK (((total_minor >= 1) AND (total_minor <= '9999999999990'::bigint)))
);


ALTER TABLE public.business_invoice_payment_proof_uses OWNER TO baseline_fixture_owner;

--
-- Name: business_invoices; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_invoices (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    business_id integer,
    invoice_number character varying(40) NOT NULL,
    client_name character varying(120) NOT NULL,
    client_email character varying(255),
    client_company character varying(120),
    status character varying(20) DEFAULT 'draft'::character varying NOT NULL,
    issue_date date DEFAULT CURRENT_DATE NOT NULL,
    due_date date,
    subtotal numeric(12,2) DEFAULT 0 NOT NULL,
    invoice_tax_rate numeric(5,2) DEFAULT 0,
    tax_amount numeric(12,2) DEFAULT 0 NOT NULL,
    total numeric(12,2) DEFAULT 0 NOT NULL,
    amount_paid numeric(12,2) DEFAULT 0 NOT NULL,
    line_items jsonb DEFAULT '[]'::jsonb NOT NULL,
    notes character varying(1000),
    job_id uuid,
    sent_at timestamp with time zone,
    paid_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    public_token character varying(80),
    currency_code character varying(3) DEFAULT 'USD'::character varying NOT NULL,
    payment_reminder_milestones text[] DEFAULT ARRAY[]::text[] NOT NULL,
    stripe_payment_intent_id character varying(255),
    stripe_connect_account_id character varying(255),
    recurring_billing_id bigint,
    billing_period_start date,
    payment_proof_reference character varying(200),
    payment_proof_attachment text,
    payment_proof_submitted_at timestamp with time zone,
    payment_proof_submitted_by uuid,
    mark_paid_confirmed_by uuid,
    mark_paid_confirmed_at timestamp with time zone,
    payment_proof_binding_id uuid,
    payment_proof_amount_minor bigint,
    payment_proof_total_minor bigint,
    payment_proof_previous_paid_minor bigint,
    payment_proof_currency_code character varying(3),
    payment_proof_currency_minor_units smallint,
    CONSTRAINT business_invoices_status_check CHECK (((status)::text = ANY ((ARRAY['draft'::character varying, 'sent'::character varying, 'paid'::character varying, 'overdue'::character varying, 'cancelled'::character varying, 'partial'::character varying])::text[])))
);


ALTER TABLE public.business_invoices OWNER TO baseline_fixture_owner;

--
-- Name: COLUMN business_invoices.public_token; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.business_invoices.public_token IS 'Stored bearer-token hash v1.<sha256> (D-2823); plaintext shown once at create/send, every send/resend/reminder rotates, legacy UUID plaintext dual-read until swept.';


--
-- Name: business_invoices_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_invoices_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_invoices_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_invoices_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_invoices_id_seq OWNED BY public.business_invoices.id;


--
-- Name: business_launch_attachments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_launch_attachments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    request_id uuid NOT NULL,
    uploaded_by uuid NOT NULL,
    storage_key text NOT NULL,
    original_name character varying(255) NOT NULL,
    content_type character varying(160) NOT NULL,
    size_bytes bigint NOT NULL,
    sha256 character(64) NOT NULL,
    visibility character varying(20) DEFAULT 'shared'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    deleted_by uuid,
    CONSTRAINT business_launch_attachments_sha256_check CHECK ((sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT business_launch_attachments_size_bytes_check CHECK (((size_bytes > 0) AND (size_bytes <= 10485760))),
    CONSTRAINT business_launch_attachments_visibility_check CHECK (((visibility)::text = ANY ((ARRAY['shared'::character varying, 'applicant_only'::character varying, 'consultant_only'::character varying, 'internal'::character varying])::text[])))
);


ALTER TABLE public.business_launch_attachments OWNER TO baseline_fixture_owner;

--
-- Name: business_lead_number_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_lead_number_seq
    START WITH 1001
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_lead_number_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_leads; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_leads (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    customer_id uuid NOT NULL,
    service_ids integer[] DEFAULT '{}'::integer[],
    description text,
    budget_min numeric(10,2),
    budget_max numeric(10,2),
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    lead_number character varying(20),
    assigned_to_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    CONSTRAINT status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'quoted'::character varying, 'accepted'::character varying, 'rejected'::character varying, 'completed'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.business_leads OWNER TO baseline_fixture_owner;

--
-- Name: business_leads_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_leads_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_leads_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_leads_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_leads_id_seq OWNED BY public.business_leads.id;


--
-- Name: business_listing_claims; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_listing_claims (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    prospect_id bigint NOT NULL,
    business_id integer NOT NULL,
    claimant_id uuid NOT NULL,
    request_id uuid NOT NULL,
    relationship text NOT NULL,
    evidence text NOT NULL,
    contact_match boolean DEFAULT false NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone,
    decision_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_listing_claims_evidence_check CHECK (((char_length(evidence) >= 20) AND (char_length(evidence) <= 2000))),
    CONSTRAINT business_listing_claims_relationship_check CHECK ((relationship = ANY (ARRAY['owner'::text, 'officer'::text, 'authorized_manager'::text]))),
    CONSTRAINT business_listing_claims_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'withdrawn'::text])))
);


ALTER TABLE public.business_listing_claims OWNER TO baseline_fixture_owner;

--
-- Name: business_location_checklist_items; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_location_checklist_items (
    id bigint NOT NULL,
    location_id bigint NOT NULL,
    label text NOT NULL,
    required boolean DEFAULT true NOT NULL,
    done_at timestamp with time zone,
    done_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_location_checklist_items_label_check CHECK (((char_length(label) >= 1) AND (char_length(label) <= 120)))
);


ALTER TABLE public.business_location_checklist_items OWNER TO baseline_fixture_owner;

--
-- Name: business_location_checklist_items_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_location_checklist_items_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_location_checklist_items_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_location_checklist_items_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_location_checklist_items_id_seq OWNED BY public.business_location_checklist_items.id;


--
-- Name: business_loyalty_tiers; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_loyalty_tiers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    tier_name character varying(50) NOT NULL,
    discount_percent numeric(5,2) DEFAULT 0 NOT NULL,
    min_points integer DEFAULT 0 NOT NULL,
    benefits text[] DEFAULT '{}'::text[] NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT business_loyalty_tiers_discount_percent_check CHECK (((discount_percent >= (0)::numeric) AND (discount_percent <= (100)::numeric))),
    CONSTRAINT business_loyalty_tiers_tier_name_check CHECK (((tier_name)::text = ANY ((ARRAY['bronze'::character varying, 'silver'::character varying, 'gold'::character varying, 'platinum'::character varying])::text[])))
);


ALTER TABLE public.business_loyalty_tiers OWNER TO baseline_fixture_owner;

--
-- Name: business_media_assets; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_media_assets (
    id uuid NOT NULL,
    business_id integer NOT NULL,
    kind character varying(20) NOT NULL,
    content_type character varying(100) NOT NULL,
    content bytea NOT NULL,
    size_bytes integer NOT NULL,
    sha256 character varying(64) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_media_assets_kind_check CHECK (((kind)::text = ANY ((ARRAY['logo'::character varying, 'cover'::character varying])::text[]))),
    CONSTRAINT business_media_assets_size_check CHECK (((size_bytes > 0) AND (size_bytes <= 10485760)))
);


ALTER TABLE public.business_media_assets OWNER TO baseline_fixture_owner;

--
-- Name: business_member_onboarding_confirmations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_member_onboarding_confirmations (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    user_id uuid NOT NULL,
    item text NOT NULL,
    confirmed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_member_onboarding_confirmations_item_check CHECK ((item = ANY (ARRAY['location'::text, 'contact'::text, 'role'::text, 'first_task'::text])))
);


ALTER TABLE public.business_member_onboarding_confirmations OWNER TO baseline_fixture_owner;

--
-- Name: business_member_onboarding_confirmations_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_member_onboarding_confirmations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_member_onboarding_confirmations_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_member_onboarding_confirmations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_member_onboarding_confirmations_id_seq OWNED BY public.business_member_onboarding_confirmations.id;


--
-- Name: business_member_wage_private; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_member_wage_private (
    membership_id bigint NOT NULL,
    hourly_wage_cents_encrypted text NOT NULL,
    pay_rate_cents_encrypted text NOT NULL
);


ALTER TABLE public.business_member_wage_private OWNER TO baseline_fixture_owner;

--
-- Name: business_members; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_members (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    owner_id uuid NOT NULL,
    member_id uuid,
    role character varying(30) DEFAULT 'representative'::character varying NOT NULL,
    invite_email character varying(255) NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    invited_at timestamp with time zone DEFAULT now() NOT NULL,
    accepted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    role_updated_at timestamp without time zone DEFAULT now(),
    role_updated_by uuid,
    permissions jsonb DEFAULT '{}'::jsonb NOT NULL,
    job_role character varying(60),
    pay_rate_cents integer,
    pay_rate_period character varying(10),
    expires_at timestamp with time zone,
    hourly_wage_cents integer,
    employment_basis text DEFAULT 'regular'::text NOT NULL,
    career_offer_id bigint,
    permission_version integer DEFAULT 1 NOT NULL,
    access_valid_until timestamp with time zone,
    member_type text DEFAULT 'staff'::text NOT NULL,
    company_name text,
    rehire_owner_approval_required boolean DEFAULT false NOT NULL,
    rehire_owner_approved_at timestamp with time zone,
    CONSTRAINT business_members_employment_basis_check CHECK ((employment_basis = ANY (ARRAY['regular'::text, 'temporary'::text, 'seasonal'::text]))),
    CONSTRAINT business_members_hourly_wage_nonneg CHECK (((hourly_wage_cents IS NULL) OR (hourly_wage_cents >= 0))),
    CONSTRAINT business_members_member_type_check CHECK ((member_type = ANY (ARRAY['staff'::text, 'subcontractor'::text]))),
    CONSTRAINT business_members_pay_rate_cents_check CHECK (((pay_rate_cents IS NULL) OR (pay_rate_cents >= 0))),
    CONSTRAINT business_members_pay_rate_period_check CHECK (((pay_rate_period IS NULL) OR ((pay_rate_period)::text = ANY ((ARRAY['hour'::character varying, 'week'::character varying, 'month'::character varying, 'year'::character varying])::text[])))),
    CONSTRAINT business_members_role_check CHECK (((role)::text = ANY ((ARRAY['manager'::character varying, 'representative'::character varying, 'employee'::character varying, 'support_agent'::character varying])::text[]))),
    CONSTRAINT business_members_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'active'::character varying, 'revoked'::character varying, 'expired'::character varying])::text[])))
);


ALTER TABLE public.business_members OWNER TO baseline_fixture_owner;

--
-- Name: COLUMN business_members.role_updated_by; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.business_members.role_updated_by IS 'User ID of who changed this role - used for audit trail and authorization validation';


--
-- Name: business_members_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_members_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_members_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_members_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_members_id_seq OWNED BY public.business_members.id;


--
-- Name: business_membership_expiry_history; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_membership_expiry_history (
    id bigint NOT NULL,
    membership_id integer,
    business_id integer NOT NULL,
    actor_id uuid,
    event text NOT NULL,
    expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_membership_expiry_history_event_check CHECK ((event = ANY (ARRAY['scheduled'::text, 'cleared'::text, 'expired'::text])))
);


ALTER TABLE public.business_membership_expiry_history OWNER TO baseline_fixture_owner;

--
-- Name: business_membership_expiry_history_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_membership_expiry_history_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_membership_expiry_history_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_membership_expiry_history_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_membership_expiry_history_id_seq OWNED BY public.business_membership_expiry_history.id;


--
-- Name: business_message_attachments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_message_attachments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    message_id uuid NOT NULL,
    file_name character varying(255) NOT NULL,
    file_url character varying(2048) NOT NULL,
    file_size_bytes bigint,
    file_type character varying(100),
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.business_message_attachments OWNER TO baseline_fixture_owner;

--
-- Name: business_message_templates; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_message_templates (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    name character varying(200) NOT NULL,
    category character varying(60) NOT NULL,
    subject character varying(300),
    body text NOT NULL,
    variables jsonb DEFAULT '[]'::jsonb NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    use_count integer DEFAULT 0 NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT bmt_category_check CHECK (((category)::text = ANY ((ARRAY['appointment_reminder'::character varying, 'follow_up'::character varying, 'payment_request'::character varying, 'quote_follow_up'::character varying, 'welcome'::character varying, 'custom'::character varying])::text[])))
);


ALTER TABLE public.business_message_templates OWNER TO baseline_fixture_owner;

--
-- Name: business_message_templates_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_message_templates_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_message_templates_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_message_templates_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_message_templates_id_seq OWNED BY public.business_message_templates.id;


--
-- Name: business_messages; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    conversation_id uuid NOT NULL,
    sender_id uuid,
    sender_name character varying(255),
    sender_email character varying(255),
    sender_type character varying(50) NOT NULL,
    content text NOT NULL,
    message_type character varying(50) DEFAULT 'text'::character varying NOT NULL,
    is_edited boolean DEFAULT false,
    edited_at timestamp with time zone,
    edited_by_id uuid,
    deleted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    legacy_message_id uuid,
    client_message_id uuid,
    CONSTRAINT business_messages_message_type_check CHECK (((message_type)::text = ANY ((ARRAY['text'::character varying, 'system'::character varying, 'action'::character varying])::text[]))),
    CONSTRAINT business_messages_sender_type_check CHECK (((sender_type)::text = ANY ((ARRAY['team_member'::character varying, 'customer'::character varying])::text[])))
);


ALTER TABLE public.business_messages OWNER TO baseline_fixture_owner;

--
-- Name: business_note_mentions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_note_mentions (
    note_id uuid NOT NULL,
    user_id uuid NOT NULL,
    business_id integer NOT NULL,
    appointment_id uuid,
    mentioned_by uuid,
    read_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.business_note_mentions OWNER TO baseline_fixture_owner;

--
-- Name: business_operating_policies; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_operating_policies (
    business_id integer NOT NULL,
    quote_approval_cents integer,
    expense_approval_cents integer,
    refund_approval_cents integer,
    work_start_requires text DEFAULT 'none'::text NOT NULL,
    work_start_min_role text DEFAULT 'employee'::text NOT NULL,
    default_cancellation_fee_percent integer DEFAULT 0 NOT NULL,
    no_show_fee_percent integer DEFAULT 0 NOT NULL,
    version integer DEFAULT 0 NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    allow_self_claim boolean DEFAULT false NOT NULL,
    dispatch_confirm_hours integer,
    require_completion_record boolean DEFAULT false NOT NULL,
    escalation_hours integer DEFAULT 4 NOT NULL,
    CONSTRAINT business_operating_policies_default_cancellation_fee_perc_check CHECK (((default_cancellation_fee_percent >= 0) AND (default_cancellation_fee_percent <= 100))),
    CONSTRAINT business_operating_policies_dispatch_confirm_hours_check CHECK (((dispatch_confirm_hours IS NULL) OR ((dispatch_confirm_hours >= 1) AND (dispatch_confirm_hours <= 168)))),
    CONSTRAINT business_operating_policies_escalation_hours_check CHECK (((escalation_hours >= 1) AND (escalation_hours <= 168))),
    CONSTRAINT business_operating_policies_expense_approval_cents_check CHECK (((expense_approval_cents IS NULL) OR (expense_approval_cents > 0))),
    CONSTRAINT business_operating_policies_no_show_fee_percent_check CHECK (((no_show_fee_percent >= 0) AND (no_show_fee_percent <= 100))),
    CONSTRAINT business_operating_policies_quote_approval_cents_check CHECK (((quote_approval_cents IS NULL) OR (quote_approval_cents > 0))),
    CONSTRAINT business_operating_policies_refund_approval_cents_check CHECK (((refund_approval_cents IS NULL) OR (refund_approval_cents > 0))),
    CONSTRAINT business_operating_policies_work_start_min_role_check CHECK ((work_start_min_role = ANY (ARRAY['employee'::text, 'representative'::text, 'manager'::text, 'owner'::text]))),
    CONSTRAINT business_operating_policies_work_start_requires_check CHECK ((work_start_requires = ANY (ARRAY['none'::text, 'confirmed_booking'::text, 'accepted_quote'::text])))
);


ALTER TABLE public.business_operating_policies OWNER TO baseline_fixture_owner;

--
-- Name: business_operating_policy_history; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_operating_policy_history (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    version integer NOT NULL,
    snapshot jsonb NOT NULL,
    actor_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.business_operating_policy_history OWNER TO baseline_fixture_owner;

--
-- Name: business_operating_policy_history_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_operating_policy_history_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_operating_policy_history_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_operating_policy_history_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_operating_policy_history_id_seq OWNED BY public.business_operating_policy_history.id;


--
-- Name: business_ownership_transfers; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_ownership_transfers (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    from_user_id uuid NOT NULL,
    to_user_id uuid NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    note text,
    expires_at timestamp with time zone NOT NULL,
    responded_at timestamp with time zone,
    admin_id uuid,
    admin_note text,
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_ownership_transfers_check CHECK ((from_user_id <> to_user_id)),
    CONSTRAINT business_ownership_transfers_check1 CHECK (((admin_id IS NULL) OR ((admin_id <> from_user_id) AND (admin_id <> to_user_id)))),
    CONSTRAINT business_ownership_transfers_note_check CHECK (((note IS NULL) OR (char_length(note) <= 500))),
    CONSTRAINT business_ownership_transfers_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'awaiting_admin'::text, 'completed'::text, 'declined'::text, 'cancelled'::text, 'expired'::text, 'rejected'::text])))
);


ALTER TABLE public.business_ownership_transfers OWNER TO baseline_fixture_owner;

--
-- Name: business_ownership_transfers_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_ownership_transfers_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_ownership_transfers_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_ownership_transfers_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_ownership_transfers_id_seq OWNED BY public.business_ownership_transfers.id;


--
-- Name: business_payment_methods; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_payment_methods (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    payment_provider character varying(100) NOT NULL,
    provider_account_id character varying(500),
    display_name character varying(255),
    is_primary boolean DEFAULT false,
    is_enabled boolean DEFAULT true,
    last_verified_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT business_payment_methods_payment_provider_check CHECK (((payment_provider)::text = ANY ((ARRAY['stripe'::character varying, 'square'::character varying, 'paypal'::character varying])::text[])))
);


ALTER TABLE public.business_payment_methods OWNER TO baseline_fixture_owner;

--
-- Name: business_payout_deposit_items; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_payout_deposit_items (
    id bigint NOT NULL,
    deposit_id bigint NOT NULL,
    business_id integer NOT NULL,
    source text NOT NULL,
    source_id text NOT NULL,
    amount_cents bigint NOT NULL,
    CONSTRAINT business_payout_deposit_items_source_check CHECK ((source = ANY (ARRAY['invoice'::text, 'appointment'::text, 'settlement'::text])))
);


ALTER TABLE public.business_payout_deposit_items OWNER TO baseline_fixture_owner;

--
-- Name: business_payout_deposit_items_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_payout_deposit_items_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_payout_deposit_items_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_payout_deposit_items_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_payout_deposit_items_id_seq OWNED BY public.business_payout_deposit_items.id;


--
-- Name: business_payout_deposits; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_payout_deposits (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    amount_cents bigint NOT NULL,
    deposited_on date NOT NULL,
    reference text,
    note text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_payout_deposits_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT business_payout_deposits_note_check CHECK (((note IS NULL) OR (char_length(note) <= 500))),
    CONSTRAINT business_payout_deposits_reference_check CHECK (((reference IS NULL) OR (char_length(reference) <= 100)))
);


ALTER TABLE public.business_payout_deposits OWNER TO baseline_fixture_owner;

--
-- Name: business_payout_deposits_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_payout_deposits_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_payout_deposits_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_payout_deposits_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_payout_deposits_id_seq OWNED BY public.business_payout_deposits.id;


--
-- Name: business_permission_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_permission_requests (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    membership_id bigint NOT NULL,
    requester_id uuid NOT NULL,
    permission_code text NOT NULL,
    reason text NOT NULL,
    context_path text,
    duration_days integer,
    status text DEFAULT 'pending'::text NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone,
    decision_note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_permission_requests_check CHECK (((decided_by IS NULL) OR (decided_by <> requester_id))),
    CONSTRAINT business_permission_requests_context_path_check CHECK (((context_path IS NULL) OR (char_length(context_path) <= 200))),
    CONSTRAINT business_permission_requests_decision_note_check CHECK (((decision_note IS NULL) OR (char_length(decision_note) <= 500))),
    CONSTRAINT business_permission_requests_duration_days_check CHECK (((duration_days IS NULL) OR ((duration_days >= 1) AND (duration_days <= 365)))),
    CONSTRAINT business_permission_requests_reason_check CHECK (((char_length(reason) >= 5) AND (char_length(reason) <= 500))),
    CONSTRAINT business_permission_requests_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'denied'::text, 'cancelled'::text])))
);


ALTER TABLE public.business_permission_requests OWNER TO baseline_fixture_owner;

--
-- Name: business_permission_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_permission_requests_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_permission_requests_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_permission_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_permission_requests_id_seq OWNED BY public.business_permission_requests.id;


--
-- Name: business_policies; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_policies (
    id integer NOT NULL,
    business_id integer NOT NULL,
    title character varying(140) NOT NULL,
    content text NOT NULL,
    icon character varying(40) DEFAULT 'file-text'::character varying NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.business_policies OWNER TO baseline_fixture_owner;

--
-- Name: business_policies_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_policies_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_policies_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_policies_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_policies_id_seq OWNED BY public.business_policies.id;


--
-- Name: business_product_gallery; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_product_gallery (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    product_id uuid NOT NULL,
    image_url text NOT NULL,
    alt_text character varying(255),
    sort_order integer DEFAULT 0,
    created_at timestamp without time zone DEFAULT now()
);


ALTER TABLE public.business_product_gallery OWNER TO baseline_fixture_owner;

--
-- Name: business_product_inventory; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_product_inventory (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    variant_id uuid NOT NULL,
    stock_quantity integer DEFAULT 0,
    reorder_level integer DEFAULT 10,
    reserved_quantity integer DEFAULT 0,
    last_restocked timestamp without time zone,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now()
);


ALTER TABLE public.business_product_inventory OWNER TO baseline_fixture_owner;

--
-- Name: business_product_low_stock_alerts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_product_low_stock_alerts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    variant_id uuid NOT NULL,
    is_active boolean DEFAULT true,
    last_alerted timestamp without time zone,
    created_at timestamp without time zone DEFAULT now()
);


ALTER TABLE public.business_product_low_stock_alerts OWNER TO baseline_fixture_owner;

--
-- Name: business_product_reviews; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_product_reviews (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    product_id uuid NOT NULL,
    customer_id uuid,
    customer_name character varying(255),
    rating integer,
    title character varying(255),
    comment text,
    is_approved boolean DEFAULT false,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now(),
    CONSTRAINT business_product_reviews_rating_check CHECK (((rating >= 1) AND (rating <= 5)))
);


ALTER TABLE public.business_product_reviews OWNER TO baseline_fixture_owner;

--
-- Name: business_product_stock_history; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_product_stock_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    variant_id uuid NOT NULL,
    change_type character varying(50) NOT NULL,
    quantity_change integer NOT NULL,
    reason text,
    created_by uuid,
    created_at timestamp without time zone DEFAULT now(),
    reference_type character varying(50),
    reference_id text,
    CONSTRAINT business_product_stock_history_change_type_check CHECK (((change_type)::text = ANY ((ARRAY['initial'::character varying, 'restock'::character varying, 'sale'::character varying, 'adjustment'::character varying, 'damage'::character varying, 'return'::character varying])::text[])))
);


ALTER TABLE public.business_product_stock_history OWNER TO baseline_fixture_owner;

--
-- Name: business_product_variants; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_product_variants (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    product_id uuid NOT NULL,
    variant_name character varying(255) NOT NULL,
    sku character varying(100) NOT NULL,
    price_adjustment_cents bigint DEFAULT 0,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now()
);


ALTER TABLE public.business_product_variants OWNER TO baseline_fixture_owner;

--
-- Name: business_products; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_products (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    name character varying(255) NOT NULL,
    description text,
    category character varying(100),
    sku character varying(100) NOT NULL,
    price_cents bigint DEFAULT 0 NOT NULL,
    cost_cents bigint DEFAULT 0,
    thumbnail_url text,
    is_active boolean DEFAULT true,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now(),
    deleted_at timestamp without time zone,
    marketplace_product_id uuid
);


ALTER TABLE public.business_products OWNER TO baseline_fixture_owner;

--
-- Name: business_promo_codes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_promo_codes (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    code character varying(50) NOT NULL,
    discount_type character varying(20) NOT NULL,
    discount_value numeric(10,2) NOT NULL,
    min_order_cents integer DEFAULT 0 NOT NULL,
    max_uses integer,
    uses_count integer DEFAULT 0 NOT NULL,
    valid_from date,
    valid_until date,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    description text,
    expires_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT bpc_discount_type_check CHECK (((discount_type)::text = ANY ((ARRAY['percent'::character varying, 'fixed'::character varying])::text[])))
);


ALTER TABLE public.business_promo_codes OWNER TO baseline_fixture_owner;

--
-- Name: business_promo_codes_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_promo_codes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_promo_codes_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_promo_codes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_promo_codes_id_seq OWNED BY public.business_promo_codes.id;


--
-- Name: business_quote_standards; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_quote_standards (
    business_id integer NOT NULL,
    terms text DEFAULT ''::text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    CONSTRAINT business_quote_standards_terms_check CHECK ((length(terms) <= 4000))
);


ALTER TABLE public.business_quote_standards OWNER TO baseline_fixture_owner;

--
-- Name: business_quote_templates; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_quote_templates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    name character varying(100) NOT NULL,
    line_items jsonb NOT NULL,
    tax_rate numeric(5,2) NOT NULL,
    terms text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_quote_templates_tax_rate_check CHECK (((tax_rate >= (0)::numeric) AND (tax_rate <= (100)::numeric))),
    CONSTRAINT business_quote_templates_terms_check CHECK ((length(terms) <= 4000))
);


ALTER TABLE public.business_quote_templates OWNER TO baseline_fixture_owner;

--
-- Name: business_quotes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_quotes (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    client_name character varying(200) NOT NULL,
    client_email character varying(255),
    title character varying(300),
    description text,
    line_items jsonb DEFAULT '[]'::jsonb NOT NULL,
    subtotal_cents integer DEFAULT 0 NOT NULL,
    tax_rate numeric(5,2) DEFAULT 0 NOT NULL,
    total_cents integer DEFAULT 0 NOT NULL,
    status character varying(30) DEFAULT 'draft'::character varying NOT NULL,
    valid_until date,
    notes text,
    invoice_id bigint,
    token character varying(80),
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    conversation_id uuid,
    guest_session_id uuid,
    parent_quote_id bigint,
    version integer DEFAULT 1 NOT NULL,
    superseded_at timestamp with time zone,
    booking_request_id uuid,
    appointment_id uuid,
    decline_reason text,
    amount_paid_cents integer DEFAULT 0 NOT NULL,
    payment_status text,
    last_payment_method character varying(80),
    last_payment_at timestamp with time zone,
    last_credit_txn_id character varying(80),
    client_request_id uuid,
    response_client_request_id uuid,
    response_action character varying(24),
    standard_terms text,
    approved_by uuid,
    approved_at timestamp with time zone,
    approved_total_cents integer,
    response_by_name text,
    responded_at timestamp with time zone,
    response_ip_hash text,
    terms_hash text,
    declined_internally boolean DEFAULT false NOT NULL,
    currency_code character varying(3),
    CONSTRAINT bq_status_check CHECK (((status)::text = ANY ((ARRAY['draft'::character varying, 'sent'::character varying, 'approved'::character varying, 'declined'::character varying, 'expired'::character varying, 'converted'::character varying])::text[])))
);


ALTER TABLE public.business_quotes OWNER TO baseline_fixture_owner;

--
-- Name: COLUMN business_quotes.token; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.business_quotes.token IS 'Stored bearer-token hash v1.<sha256> (D-2822); plaintext shown once at create/send/link rotation, legacy plaintext dual-read until swept.';


--
-- Name: business_quotes_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_quotes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_quotes_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_quotes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_quotes_id_seq OWNED BY public.business_quotes.id;


--
-- Name: business_recurring_billing; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_recurring_billing (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    client_name character varying(200) NOT NULL,
    client_email character varying(255),
    description text NOT NULL,
    amount_cents integer NOT NULL,
    frequency character varying(20) NOT NULL,
    next_billing_date date NOT NULL,
    last_billed_at date,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    notes text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    cancelled_at timestamp with time zone,
    CONSTRAINT brb_frequency_check CHECK (((frequency)::text = ANY ((ARRAY['weekly'::character varying, 'biweekly'::character varying, 'monthly'::character varying, 'quarterly'::character varying, 'annually'::character varying])::text[]))),
    CONSTRAINT brb_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'paused'::character varying, 'cancelled'::character varying])::text[]))),
    CONSTRAINT business_recurring_billing_amount_cents_check CHECK ((amount_cents > 0))
);


ALTER TABLE public.business_recurring_billing OWNER TO baseline_fixture_owner;

--
-- Name: business_recurring_billing_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_recurring_billing_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_recurring_billing_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_recurring_billing_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_recurring_billing_id_seq OWNED BY public.business_recurring_billing.id;


--
-- Name: business_revenue_summary; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_revenue_summary (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    period character varying(50) NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    total_revenue_cents bigint DEFAULT 0,
    total_fees_cents bigint DEFAULT 0,
    net_revenue_cents bigint DEFAULT 0,
    total_appointments integer DEFAULT 0,
    average_appointment_value_cents bigint,
    payment_success_rate numeric(5,2),
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT business_revenue_summary_period_check CHECK (((period)::text = ANY ((ARRAY['daily'::character varying, 'weekly'::character varying, 'monthly'::character varying, 'yearly'::character varying])::text[])))
);


ALTER TABLE public.business_revenue_summary OWNER TO baseline_fixture_owner;

--
-- Name: business_review_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_review_requests (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    appointment_id uuid,
    client_email character varying(255) NOT NULL,
    client_name character varying(200),
    sent_at timestamp with time zone DEFAULT now() NOT NULL,
    status character varying(20) DEFAULT 'sent'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT brrq_status_check CHECK (((status)::text = ANY ((ARRAY['sent'::character varying, 'clicked'::character varying, 'reviewed'::character varying])::text[])))
);


ALTER TABLE public.business_review_requests OWNER TO baseline_fixture_owner;

--
-- Name: business_review_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_review_requests_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_review_requests_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_review_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_review_requests_id_seq OWNED BY public.business_review_requests.id;


--
-- Name: business_reviews; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_reviews (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    customer_id uuid NOT NULL,
    lead_id bigint,
    rating smallint NOT NULL,
    testimonial text NOT NULL,
    response text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    helper_id uuid,
    job_id uuid,
    owner_reply text,
    owner_reply_at timestamp with time zone,
    is_hidden boolean DEFAULT false NOT NULL,
    report_count integer DEFAULT 0 NOT NULL,
    moderation_reason character varying(255),
    CONSTRAINT business_reviews_rating_check CHECK (((rating >= 1) AND (rating <= 5)))
);


ALTER TABLE public.business_reviews OWNER TO baseline_fixture_owner;

--
-- Name: COLUMN business_reviews.helper_id; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.business_reviews.helper_id IS 'Helper who actually performed the work being reviewed. Used to credit individual team members.';


--
-- Name: business_reviews_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_reviews_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_reviews_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_reviews_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_reviews_id_seq OWNED BY public.business_reviews.id;


--
-- Name: business_role_template_history; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_role_template_history (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    membership_id integer,
    actor_id uuid,
    template_name text NOT NULL,
    reason text NOT NULL,
    before_state jsonb NOT NULL,
    after_state jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.business_role_template_history OWNER TO baseline_fixture_owner;

--
-- Name: business_role_template_history_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_role_template_history_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_role_template_history_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_role_template_history_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_role_template_history_id_seq OWNED BY public.business_role_template_history.id;


--
-- Name: business_role_templates; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_role_templates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    name character varying(100) NOT NULL,
    role text NOT NULL,
    overrides jsonb NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    CONSTRAINT business_role_templates_role_check CHECK ((role = ANY (ARRAY['manager'::text, 'representative'::text, 'employee'::text, 'support_agent'::text])))
);


ALTER TABLE public.business_role_templates OWNER TO baseline_fixture_owner;

--
-- Name: business_service_availability; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_service_availability (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    service_id integer NOT NULL,
    staff_id uuid,
    day_of_week integer NOT NULL,
    start_time time without time zone NOT NULL,
    end_time time without time zone NOT NULL,
    is_available boolean DEFAULT true,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT bsa_valid_time_range CHECK ((start_time < end_time)),
    CONSTRAINT business_service_availability_day_of_week_check CHECK (((day_of_week >= 0) AND (day_of_week <= 6)))
);


ALTER TABLE public.business_service_availability OWNER TO baseline_fixture_owner;

--
-- Name: business_service_blocked_times; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_service_blocked_times (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    service_id integer,
    staff_id uuid,
    business_id integer NOT NULL,
    start_time timestamp with time zone NOT NULL,
    end_time timestamp with time zone NOT NULL,
    reason character varying(500),
    created_by_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT bsbt_requires_service_or_staff CHECK (((service_id IS NOT NULL) OR (staff_id IS NOT NULL))),
    CONSTRAINT bsbt_valid_range CHECK ((start_time < end_time))
);


ALTER TABLE public.business_service_blocked_times OWNER TO baseline_fixture_owner;

--
-- Name: business_service_checklists; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_service_checklists (
    service_id integer NOT NULL,
    items jsonb DEFAULT '[]'::jsonb NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.business_service_checklists OWNER TO baseline_fixture_owner;

--
-- Name: business_service_issues; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_service_issues (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    appointment_id uuid NOT NULL,
    reporter_id uuid NOT NULL,
    request_id uuid NOT NULL,
    category text NOT NULL,
    description text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    assigned_to uuid,
    resolution text,
    resolved_by uuid,
    resolved_at timestamp with time zone,
    version integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_service_issues_category_check CHECK ((category = ANY (ARRAY['quality'::text, 'incomplete'::text, 'damage'::text, 'late_or_no_show'::text, 'conduct'::text, 'billing'::text, 'other'::text]))),
    CONSTRAINT business_service_issues_description_check CHECK (((char_length(description) >= 10) AND (char_length(description) <= 2000))),
    CONSTRAINT business_service_issues_status_check CHECK ((status = ANY (ARRAY['open'::text, 'in_review'::text, 'resolved'::text, 'dismissed'::text])))
);


ALTER TABLE public.business_service_issues OWNER TO baseline_fixture_owner;

--
-- Name: business_service_location_members; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_service_location_members (
    location_id bigint NOT NULL,
    user_id uuid NOT NULL,
    added_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.business_service_location_members OWNER TO baseline_fixture_owner;

--
-- Name: business_service_location_services; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_service_location_services (
    location_id bigint NOT NULL,
    service_id integer NOT NULL
);


ALTER TABLE public.business_service_location_services OWNER TO baseline_fixture_owner;

--
-- Name: business_service_locations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_service_locations (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    name text NOT NULL,
    address_street text,
    address_city text,
    address_state text,
    address_zip text,
    phone text,
    timezone text,
    hours jsonb DEFAULT '{}'::jsonb NOT NULL,
    manager_user_id uuid,
    status text DEFAULT 'setup'::text NOT NULL,
    launched_at timestamp with time zone,
    launched_by uuid,
    version integer DEFAULT 1 NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_service_locations_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 80))),
    CONSTRAINT business_service_locations_status_check CHECK ((status = ANY (ARRAY['setup'::text, 'active'::text, 'paused'::text, 'closed'::text])))
);


ALTER TABLE public.business_service_locations OWNER TO baseline_fixture_owner;

--
-- Name: business_service_locations_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_service_locations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_service_locations_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_service_locations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_service_locations_id_seq OWNED BY public.business_service_locations.id;


--
-- Name: business_service_metrics; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_service_metrics (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    service_id integer NOT NULL,
    date date NOT NULL,
    total_bookings integer DEFAULT 0,
    completed_bookings integer DEFAULT 0,
    cancelled_bookings integer DEFAULT 0,
    average_price_cents bigint,
    total_revenue_cents bigint DEFAULT 0,
    customer_satisfaction_avg numeric(3,2),
    no_show_count integer DEFAULT 0,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.business_service_metrics OWNER TO baseline_fixture_owner;

--
-- Name: business_service_offering_history; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_service_offering_history (
    id bigint NOT NULL,
    service_id integer NOT NULL,
    business_id integer NOT NULL,
    actor_id uuid,
    event text NOT NULL,
    detail jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_service_offering_history_event_check CHECK ((event = ANY (ARRAY['paused'::text, 'resumed'::text, 'regions_changed'::text])))
);


ALTER TABLE public.business_service_offering_history OWNER TO baseline_fixture_owner;

--
-- Name: business_service_offering_history_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_service_offering_history_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_service_offering_history_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_service_offering_history_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_service_offering_history_id_seq OWNED BY public.business_service_offering_history.id;


--
-- Name: business_service_packages; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_service_packages (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    name character varying(200) NOT NULL,
    description text,
    service_id uuid,
    session_count integer DEFAULT 1 NOT NULL,
    price_cents integer NOT NULL,
    original_price_cents integer,
    is_active boolean DEFAULT true NOT NULL,
    valid_days integer DEFAULT 365 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    services jsonb DEFAULT '[]'::jsonb NOT NULL,
    total_sessions integer,
    validity_days integer,
    sort_order integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_service_packages_total_sessions_positive CHECK (((total_sessions IS NULL) OR (total_sessions > 0)))
);


ALTER TABLE public.business_service_packages OWNER TO baseline_fixture_owner;

--
-- Name: business_service_packages_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_service_packages_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_service_packages_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_service_packages_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_service_packages_id_seq OWNED BY public.business_service_packages.id;


--
-- Name: business_service_policies; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_service_policies (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    service_id integer,
    policy_type character varying(50) NOT NULL,
    title character varying(255) NOT NULL,
    content text NOT NULL,
    version integer DEFAULT 1,
    is_active boolean DEFAULT true,
    requires_customer_acceptance boolean DEFAULT true,
    created_by_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT business_service_policies_policy_type_check CHECK (((policy_type)::text = ANY ((ARRAY['cancellation'::character varying, 'refund'::character varying, 'rescheduling'::character varying, 'no_show'::character varying, 'health_safety'::character varying, 'customer_agreement'::character varying, 'terms_conditions'::character varying, 'privacy'::character varying, 'custom'::character varying])::text[])))
);


ALTER TABLE public.business_service_policies OWNER TO baseline_fixture_owner;

--
-- Name: business_service_profiles; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_service_profiles (
    business_id integer NOT NULL,
    service_area_type character varying(30) DEFAULT 'mobile'::character varying NOT NULL,
    accepts_direct_bookings boolean DEFAULT true NOT NULL,
    accepts_job_requests boolean DEFAULT true NOT NULL,
    direct_payment_enabled boolean DEFAULT true NOT NULL,
    status character varying(30) DEFAULT 'draft'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_service_profiles_area_check CHECK (((service_area_type)::text = ANY ((ARRAY['mobile'::character varying, 'at_location'::character varying, 'remote'::character varying, 'hybrid'::character varying])::text[]))),
    CONSTRAINT business_service_profiles_status_check CHECK (((status)::text = ANY ((ARRAY['draft'::character varying, 'active'::character varying, 'paused'::character varying, 'archived'::character varying])::text[])))
);


ALTER TABLE public.business_service_profiles OWNER TO baseline_fixture_owner;

--
-- Name: business_service_staff; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_service_staff (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    service_id integer NOT NULL,
    staff_id uuid NOT NULL,
    is_available boolean DEFAULT true,
    service_price_override_cents bigint,
    display_order integer DEFAULT 0,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.business_service_staff OWNER TO baseline_fixture_owner;

--
-- Name: business_services; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_services (
    id integer NOT NULL,
    business_id integer NOT NULL,
    name character varying(140) NOT NULL,
    description text,
    price numeric(10,2) DEFAULT 0 NOT NULL,
    price_unit character varying(20) DEFAULT 'flat'::character varying NOT NULL,
    duration character varying(60),
    popular boolean DEFAULT false NOT NULL,
    category character varying(80) DEFAULT 'General'::character varying NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    duration_minutes integer,
    preparation_minutes integer DEFAULT 0,
    base_price_cents bigint,
    max_capacity integer DEFAULT 1,
    min_notice_hours integer DEFAULT 24,
    cancellation_policy_hours integer DEFAULT 24,
    cancellation_fee_percent integer DEFAULT 0,
    requires_customer_info boolean DEFAULT true,
    allow_online_booking boolean DEFAULT true,
    created_by_id uuid,
    deleted_at timestamp with time zone,
    paused_at timestamp with time zone,
    paused_until timestamp with time zone,
    pause_reason text,
    paused_by uuid,
    region_mode text DEFAULT 'everywhere'::text NOT NULL,
    region_states text[] DEFAULT '{}'::text[] NOT NULL,
    region_postal_prefixes text[] DEFAULT '{}'::text[] NOT NULL,
    offering_version integer DEFAULT 0 NOT NULL,
    CONSTRAINT business_services_base_price_cents_check CHECK ((base_price_cents >= 0)),
    CONSTRAINT business_services_cancellation_fee_percent_check CHECK (((cancellation_fee_percent >= 0) AND (cancellation_fee_percent <= 100))),
    CONSTRAINT business_services_cancellation_policy_hours_check CHECK ((cancellation_policy_hours >= 0)),
    CONSTRAINT business_services_duration_minutes_check CHECK ((duration_minutes > 0)),
    CONSTRAINT business_services_max_capacity_check CHECK ((max_capacity >= 1)),
    CONSTRAINT business_services_min_notice_hours_check CHECK ((min_notice_hours >= 0)),
    CONSTRAINT business_services_price_unit_check CHECK (((price_unit)::text = ANY ((ARRAY['flat'::character varying, 'hour'::character varying, 'starting_at'::character varying, 'quote'::character varying])::text[]))),
    CONSTRAINT business_services_region_mode_check CHECK ((region_mode = ANY (ARRAY['everywhere'::text, 'only'::text, 'except'::text])))
);


ALTER TABLE public.business_services OWNER TO baseline_fixture_owner;

--
-- Name: business_services_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_services_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_services_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_services_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_services_id_seq OWNED BY public.business_services.id;


--
-- Name: business_setup_progress; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_setup_progress (
    business_id integer NOT NULL,
    current_step character varying(60) DEFAULT 'identity'::character varying NOT NULL,
    completed_steps text[] DEFAULT ARRAY[]::text[] NOT NULL,
    draft_data jsonb DEFAULT '{}'::jsonb NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.business_setup_progress OWNER TO baseline_fixture_owner;

--
-- Name: business_shift_coverage_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_shift_coverage_requests (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    shift_id bigint NOT NULL,
    requester_id uuid NOT NULL,
    reason text,
    status text DEFAULT 'open'::text NOT NULL,
    claimed_by uuid,
    claimed_at timestamp with time zone,
    decided_by uuid,
    decided_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_shift_coverage_requests_check CHECK (((claimed_by IS NULL) OR (claimed_by <> requester_id))),
    CONSTRAINT business_shift_coverage_requests_reason_check CHECK (((reason IS NULL) OR (char_length(reason) <= 300))),
    CONSTRAINT business_shift_coverage_requests_status_check CHECK ((status = ANY (ARRAY['open'::text, 'claimed'::text, 'approved'::text, 'declined'::text, 'cancelled'::text])))
);


ALTER TABLE public.business_shift_coverage_requests OWNER TO baseline_fixture_owner;

--
-- Name: business_shift_coverage_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_shift_coverage_requests_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_shift_coverage_requests_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_shift_coverage_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_shift_coverage_requests_id_seq OWNED BY public.business_shift_coverage_requests.id;


--
-- Name: business_shift_handovers; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_shift_handovers (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    from_user_id uuid NOT NULL,
    to_user_id uuid,
    shift_id bigint,
    summary text NOT NULL,
    open_items jsonb DEFAULT '[]'::jsonb NOT NULL,
    acknowledged_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_shift_handovers_summary_check CHECK (((char_length(summary) >= 5) AND (char_length(summary) <= 2000)))
);


ALTER TABLE public.business_shift_handovers OWNER TO baseline_fixture_owner;

--
-- Name: business_shift_handovers_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_shift_handovers_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_shift_handovers_id_seq OWNER TO baseline_fixture_owner;

