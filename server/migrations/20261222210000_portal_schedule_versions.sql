-- Portal Phase 3 remainder (D-2600): immutable published shift versions.
-- Every publish transition and every later change to a published shift's
-- contract terms (date, start, end, role, store, assignee, cancellation)
-- appends one version row with the rate and rule snapshot in force at
-- capture time. Capture is a database trigger, not a caller convention,
-- so publish, edit, cancel, swap approval and pickup claim all version
-- through the one home and a future caller cannot forget. Versions are
-- never updated (guard trigger); acknowledgement rows bind to the exact
-- version the employee saw.
CREATE TABLE IF NOT EXISTS business_staff_shift_versions (
  id BIGSERIAL PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  restaurant_id BIGINT REFERENCES food_restaurants(id) ON DELETE CASCADE,
  location_id BIGINT,
  shift_id BIGINT NOT NULL REFERENCES business_staff_shifts(id) ON DELETE CASCADE,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  version_number INTEGER NOT NULL CHECK (version_number > 0),
  source TEXT NOT NULL CHECK (source IN ('published','edited','cancelled','reassigned','backfill')),
  shift_date DATE NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  role_label VARCHAR(100),
  shift_fingerprint TEXT NOT NULL,
  hourly_wage_cents INTEGER CHECK (hourly_wage_cents IS NULL OR hourly_wage_cents >= 0),
  currency_code TEXT,
  jurisdiction_code VARCHAR(16),
  rule_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  published_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (shift_id, version_number)
);
CREATE INDEX IF NOT EXISTS idx_shift_versions_shift
  ON business_staff_shift_versions (shift_id, version_number DESC);
CREATE INDEX IF NOT EXISTS idx_shift_versions_business_date
  ON business_staff_shift_versions (business_id, shift_date);

ALTER TABLE business_staff_shift_acknowledgements
  ADD COLUMN IF NOT EXISTS shift_version_id BIGINT
    REFERENCES business_staff_shift_versions(id) ON DELETE SET NULL;

CREATE OR REPLACE FUNCTION capture_business_staff_shift_version()
RETURNS trigger AS $$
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
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_capture_shift_version ON business_staff_shifts;
CREATE TRIGGER trg_capture_shift_version
  AFTER INSERT OR UPDATE ON business_staff_shifts
  FOR EACH ROW EXECUTE FUNCTION capture_business_staff_shift_version();

CREATE OR REPLACE FUNCTION reject_shift_version_update()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'business_staff_shift_versions are immutable';
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_shift_versions_immutable ON business_staff_shift_versions;
CREATE TRIGGER trg_shift_versions_immutable
  BEFORE UPDATE ON business_staff_shift_versions
  FOR EACH ROW EXECUTE FUNCTION reject_shift_version_update();

-- Honest backfill: shifts published before this migration get a version
-- captured now, labeled 'backfill' so nobody claims it is the original
-- publish snapshot. Rate/rule values are the values in force at backfill.
INSERT INTO business_staff_shift_versions
  (business_id, restaurant_id, location_id, shift_id, user_id,
   version_number, source, shift_date, start_time, end_time, role_label,
   shift_fingerprint, hourly_wage_cents, currency_code,
   jurisdiction_code, rule_snapshot, published_at, cancelled_at)
SELECT s.business_id, s.restaurant_id, s.location_id, s.id, s.user_id,
       1, 'backfill', s.shift_date, s.start_time, s.end_time, s.role_label,
       encode(sha256(convert_to(
         s.shift_date::text || '|' || to_char(s.start_time, 'HH24:MI') || '|' ||
         to_char(s.end_time, 'HH24:MI') || '|' || COALESCE(s.role_label, '') || '|' ||
         COALESCE(s.location_id::text, ''), 'UTF8')), 'hex'),
       (SELECT COALESCE(
                 CASE WHEN lm.pay_rate_period = 'hour' THEN lm.pay_rate_cents END,
                 bm.hourly_wage_cents,
                 CASE WHEN bm.pay_rate_period = 'hour' THEN bm.pay_rate_cents END)
          FROM business_members bm
          LEFT JOIN restaurant_location_memberships lm
            ON lm.membership_id = bm.id AND lm.restaurant_id = s.restaurant_id
           AND lm.location_id = s.location_id AND lm.status = 'active'
         WHERE bm.business_id = s.business_id AND bm.member_id = s.user_id
           AND bm.status = 'active' LIMIT 1),
       (SELECT COALESCE(l.currency_code, r.currency_code)
          FROM food_restaurants r
          LEFT JOIN restaurant_locations l
            ON l.id = s.location_id AND l.restaurant_id = r.id
         WHERE r.id = s.restaurant_id),
       (SELECT jurisdiction_code FROM restaurant_labor_jurisdictions j
         WHERE j.restaurant_id = s.restaurant_id AND j.location_id = s.location_id
           AND j.is_active LIMIT 1),
       '{}'::jsonb, s.published_at, s.cancelled_at
  FROM business_staff_shifts s
 WHERE s.published_at IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM business_staff_shift_versions v WHERE v.shift_id = s.id);
