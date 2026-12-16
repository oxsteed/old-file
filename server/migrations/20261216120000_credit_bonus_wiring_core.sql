-- Credit cashback wiring core (slice A, 2026-12-15). Additive only.
-- Money fails closed and every outcome is durable:
--   * credit_bonus_earn_events records EVERY earn outcome, including
--     zero earns (disabled, related party, velocity cap, below one
--     minor unit), so a zero is honest and auditable and a replay of
--     the same idempotency key returns the recorded outcome instead
--     of re-deciding (or double-issuing a merchant boost when the
--     platform bonus was zero and no platform lot exists to replay on).
--   * credit_bonus_spend_allocations records which lots funded a
--     bonus-tender spend, so a refund can restore the exact lots.
--   * credit_bonus_restore_events records each restore call outcome
--     for idempotent replay; cumulative target semantics in the
--     service make a higher target restore only the difference.
--   * Bonus lots gain source 'restore': when the original lot has
--     expired or been forfeited during a dispute window, restored
--     bonus lands in a new vested lot instead of resurrecting a dead
--     lot or vanishing (flippable decision, documented in
--     creditCashbackService.restoreSpentBonus).

CREATE TABLE IF NOT EXISTS credit_bonus_earn_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  currency_code CHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  vertical VARCHAR(24),
  merchant_business_id BIGINT REFERENCES businesses(id) ON DELETE SET NULL,
  reference_type VARCHAR(80),
  reference_id VARCHAR(160),
  eligible_base_minor BIGINT NOT NULL DEFAULT 0 CHECK (eligible_base_minor >= 0),
  commission_minor BIGINT NOT NULL DEFAULT 0 CHECK (commission_minor >= 0),
  platform_bonus_minor BIGINT NOT NULL DEFAULT 0 CHECK (platform_bonus_minor >= 0),
  merchant_bonus_minor BIGINT NOT NULL DEFAULT 0 CHECK (merchant_bonus_minor >= 0),
  outcome VARCHAR(16) NOT NULL CHECK (outcome IN ('earned','zero')),
  reason VARCHAR(48),
  idempotency_key VARCHAR(200) NOT NULL UNIQUE,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_bonus_earn_events_user
  ON credit_bonus_earn_events(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bonus_earn_events_reference
  ON credit_bonus_earn_events(reference_type, reference_id);

-- BIGSERIAL id: allocation order is spend order, and restore walks
-- allocations in that order; UUIDs would scramble same-transaction rows.
CREATE TABLE IF NOT EXISTS credit_bonus_spend_allocations (
  id BIGSERIAL PRIMARY KEY,
  lot_id UUID NOT NULL REFERENCES credit_bonus_lots(id) ON DELETE RESTRICT,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  currency_code CHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  restored_minor BIGINT NOT NULL DEFAULT 0 CHECK (restored_minor >= 0),
  reference_type VARCHAR(80) NOT NULL,
  reference_id VARCHAR(160) NOT NULL,
  spend_idempotency_key VARCHAR(200) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (restored_minor <= amount_minor),
  UNIQUE (spend_idempotency_key, lot_id)
);
CREATE INDEX IF NOT EXISTS idx_bonus_spend_alloc_reference
  ON credit_bonus_spend_allocations(user_id, currency_code, reference_type, reference_id);
CREATE INDEX IF NOT EXISTS idx_bonus_spend_alloc_lot
  ON credit_bonus_spend_allocations(lot_id);

CREATE TABLE IF NOT EXISTS credit_bonus_restore_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  currency_code CHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  reference_type VARCHAR(80) NOT NULL,
  reference_id VARCHAR(160) NOT NULL,
  target_restored_minor BIGINT NOT NULL DEFAULT 0 CHECK (target_restored_minor >= 0),
  restored_minor BIGINT NOT NULL DEFAULT 0 CHECK (restored_minor >= 0),
  cumulative_restored_minor BIGINT NOT NULL DEFAULT 0 CHECK (cumulative_restored_minor >= 0),
  reason VARCHAR(48),
  idempotency_key VARCHAR(200) NOT NULL UNIQUE,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_bonus_restore_events_reference
  ON credit_bonus_restore_events(user_id, currency_code, reference_type, reference_id);

-- Widen the lot source check for restore lots. conrelid-scoped guard:
-- drop only the source check on credit_bonus_lots, then re-add the
-- widened check under a stable name if it is not already there.
DO $$
DECLARE c RECORD;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
     WHERE conrelid = 'credit_bonus_lots'::regclass
       AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%source%cashback%merchant_boost%payout_boost%'
       AND pg_get_constraintdef(oid) NOT LIKE '%restore%'
  LOOP
    EXECUTE format('ALTER TABLE credit_bonus_lots DROP CONSTRAINT %I', c.conname);
  END LOOP;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'credit_bonus_lots'::regclass
       AND conname = 'credit_bonus_lots_source_check'
  ) THEN
    ALTER TABLE credit_bonus_lots
      ADD CONSTRAINT credit_bonus_lots_source_check
      CHECK (source IN ('cashback','merchant_boost','payout_boost','restore'));
  END IF;
END $$;
