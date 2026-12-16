-- Credit Stations wash + legacy float liability (fix round, 2026-12-15).
-- Additive and idempotent. Money fails closed.
--
-- Legacy drawn float: lines drawn before the station_float_liability
-- journal leg existed (20261216160000) carry drawn_minor with no
-- matching liability balance, so a repay would debit a liability that
-- was never credited. This migration cannot post the journal itself
-- (entries are hash-chained by the application), so it records how
-- much of each line's drawn amount the existing journal already
-- carries in liability_posted_minor, initialized from the posted
-- station_float journal net per station/currency, and flags every
-- station with a shortfall. The application backfills the shortfall
-- (treasury -> station_float_liability, deterministic idempotency
-- key) before any further draw/repay on the line and via
-- backfillLegacyFloatLiability(); until then the shortfall is
-- visible, never silently treated as posted.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_attribute
     WHERE attrelid = 'credit_station_float_lines'::regclass
       AND attname = 'liability_posted_minor'
       AND NOT attisdropped
  ) THEN
    ALTER TABLE credit_station_float_lines
      ADD COLUMN liability_posted_minor BIGINT NOT NULL DEFAULT 0;

    WITH journal AS (
      SELECT reference_id AS station_id, currency_code,
             SUM(CASE WHEN transaction_type = 'station_float_draw' THEN amount_cents
                      WHEN transaction_type = 'station_float_repay' THEN -amount_cents
                      ELSE 0 END) AS net_minor
        FROM oxsteed_credit_transactions
       WHERE reference_type = 'station_float'
         AND status = 'posted'
         AND transaction_type IN ('station_float_draw', 'station_float_repay')
       GROUP BY reference_id, currency_code
    ), lines AS (
      SELECT f.id, f.drawn_minor,
             COALESCE(SUM(f.drawn_minor) OVER (
               PARTITION BY f.station_id, f.currency_code
               ORDER BY f.created_at, f.id
               ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS prior_drawn_minor,
             COALESCE(j.net_minor, 0) AS journal_net_minor
        FROM credit_station_float_lines f
        LEFT JOIN journal j
          ON j.station_id = f.station_id::text
         AND j.currency_code = f.currency_code
    )
    UPDATE credit_station_float_lines f
       SET liability_posted_minor =
             LEAST(f.drawn_minor, GREATEST(0, l.journal_net_minor - l.prior_drawn_minor))
      FROM lines l
     WHERE l.id = f.id;

    INSERT INTO credit_station_aml_flags (station_id, reason_code, detail)
    SELECT station_id, 'float_liability_backfill_required',
           jsonb_build_object(
             'currencyCode', currency_code,
             'shortfallMinor', SUM(drawn_minor - liability_posted_minor))
      FROM credit_station_float_lines
     WHERE drawn_minor > liability_posted_minor
     GROUP BY station_id, currency_code;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'credit_station_float_lines_liability_posted_check'
       AND conrelid = 'credit_station_float_lines'::regclass
  ) THEN
    ALTER TABLE credit_station_float_lines
      ADD CONSTRAINT credit_station_float_lines_liability_posted_check
      CHECK (liability_posted_minor >= 0
             AND liability_posted_minor <= drawn_minor);
  END IF;
END $$;

-- Volume bonus cap: NULL/absent config now means the shipped default
-- cap (500 major units per owner, currency and month) in
-- creditStationsService, never uncapped. Ensure the row exists so
-- admin surfaces show the key; do not overwrite an explicit value.
INSERT INTO credit_cashback_config (key, value) VALUES
  ('station_volume_bonus_monthly_cap_minor', 'null'::jsonb)
ON CONFLICT (key) DO NOTHING;
