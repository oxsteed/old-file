-- OxSteed Credit cashback + Stations (approved spec 2026-12-15,
-- docs/oxsteed-credit-cashback-spec.md). Additive only.
-- Bonus Credit is a spend-only sub-ledger: it never enters the cashable
-- wallet balance, so it can never be withdrawn, converted, or used for
-- Credit purchase, gift cards, or Invest. Every movement is a ledger row
-- with a reason code; balances are derived from lots, never edited.

CREATE TABLE IF NOT EXISTS credit_cashback_config (
  key VARCHAR(80) PRIMARY KEY,
  value JSONB NOT NULL,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO credit_cashback_config (key, value) VALUES
  ('enabled', 'true'::jsonb),
  ('headline_rate_bps', '500'::jsonb),
  ('commission_cap_fraction_bps', '3333'::jsonb),
  ('verticals', '{"jobs":true,"food":true,"retail":true,"other":true}'::jsonb),
  ('payout_boost_bps', '200'::jsonb),
  ('payout_boost_monthly_cap_minor', 'null'::jsonb),
  ('velocity_daily_cap_minor', 'null'::jsonb),
  ('expiry_months', '12'::jsonb),
  ('expiry_warning_days', '[60,30,7]'::jsonb),
  ('loyalty_tiers', '[{"name":"base","min_trailing_minor":0,"headline_bps":500},{"name":"mid","min_trailing_minor":50000,"headline_bps":600},{"name":"top","min_trailing_minor":200000,"headline_bps":750}]'::jsonb),
  ('station_wholesale_discount_bps', '300'::jsonb),
  ('station_haiti_launch_discount_bps', '400'::jsonb),
  ('station_cashout_max_spread_bps', '100'::jsonb),
  ('station_pin_web_daily_cap_minor', '50000'::jsonb),
  ('station_provisional_monthly_cap_htg_minor', '1500000'::jsonb),
  ('station_aml_daily_cap_minor', '500000'::jsonb),
  ('instant_withdrawal_margin_bps', '50'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS credit_bonus_lots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  currency_code CHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  source VARCHAR(32) NOT NULL CHECK (source IN ('cashback','merchant_boost','payout_boost')),
  status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','vested','cancelled','expired','forfeited')),
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  remaining_minor BIGINT NOT NULL CHECK (remaining_minor >= 0),
  eligible_base_minor BIGINT NOT NULL DEFAULT 0 CHECK (eligible_base_minor >= 0),
  commission_minor BIGINT NOT NULL DEFAULT 0 CHECK (commission_minor >= 0),
  rate_bps INTEGER NOT NULL DEFAULT 0 CHECK (rate_bps >= 0),
  vertical VARCHAR(24),
  merchant_business_id BIGINT REFERENCES businesses(id) ON DELETE SET NULL,
  reference_type VARCHAR(80),
  reference_id VARCHAR(160),
  idempotency_key VARCHAR(200) NOT NULL UNIQUE,
  vest_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  vested_at TIMESTAMPTZ,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (remaining_minor <= amount_minor)
);
CREATE INDEX IF NOT EXISTS idx_bonus_lots_user_currency_status
  ON credit_bonus_lots(user_id, currency_code, status, vest_at);
CREATE INDEX IF NOT EXISTS idx_bonus_lots_reference
  ON credit_bonus_lots(reference_type, reference_id);
CREATE INDEX IF NOT EXISTS idx_bonus_lots_pending_vest
  ON credit_bonus_lots(vest_at) WHERE status = 'pending';

-- Per user/currency bonus state: negative offset from clawback of spent
-- bonus, activity clock for expiry, legal freeze pause, closure grace.
CREATE TABLE IF NOT EXISTS credit_bonus_accounts (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  currency_code CHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  negative_offset_minor BIGINT NOT NULL DEFAULT 0 CHECK (negative_offset_minor >= 0),
  last_activity_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expiry_warned_days INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[],
  legal_freeze_at TIMESTAMPTZ,
  closure_grace_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, currency_code)
);

CREATE TABLE IF NOT EXISTS credit_bonus_ledger (
  id BIGSERIAL PRIMARY KEY,
  account_name VARCHAR(48) NOT NULL CHECK (account_name IN
    ('bonus_pending','bonus_liability','bonus_expense_platform',
     'bonus_expense_merchant','bonus_breakage','bonus_clawback_offset')),
  entry_side VARCHAR(8) NOT NULL CHECK (entry_side IN ('debit','credit')),
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  currency_code CHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  lot_id UUID REFERENCES credit_bonus_lots(id) ON DELETE SET NULL,
  reason_code VARCHAR(64) NOT NULL,
  reference_type VARCHAR(80),
  reference_id VARCHAR(160),
  idempotency_key VARCHAR(220) NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (idempotency_key, account_name, entry_side)
);
CREATE INDEX IF NOT EXISTS idx_bonus_ledger_user ON credit_bonus_ledger(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bonus_ledger_account ON credit_bonus_ledger(account_name, currency_code);

CREATE TABLE IF NOT EXISTS credit_merchant_boosts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id BIGINT NOT NULL REFERENCES businesses(id) ON DELETE RESTRICT,
  owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  rate_bps INTEGER NOT NULL CHECK (rate_bps > 0 AND rate_bps <= 10000),
  currency_code CHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  budget_minor BIGINT NOT NULL CHECK (budget_minor >= 0),
  spent_minor BIGINT NOT NULL DEFAULT 0 CHECK (spent_minor >= 0),
  held_minor BIGINT NOT NULL DEFAULT 0 CHECK (held_minor >= 0),
  starts_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ends_at TIMESTAMPTZ,
  status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','ended')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (spent_minor + held_minor <= budget_minor),
  CHECK (ends_at IS NULL OR ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS idx_merchant_boosts_business ON credit_merchant_boosts(business_id, status);

-- Stations
CREATE TABLE IF NOT EXISTS credit_stations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  master_station_id UUID REFERENCES credit_stations(id) ON DELETE SET NULL,
  name VARCHAR(160) NOT NULL,
  country_code CHAR(2) NOT NULL CHECK (country_code ~ '^[A-Z]{2}$'),
  address TEXT,
  latitude DOUBLE PRECISION CHECK (latitude IS NULL OR (latitude >= -90 AND latitude <= 90)),
  longitude DOUBLE PRECISION CHECK (longitude IS NULL OR (longitude >= -180 AND longitude <= 180)),
  hours JSONB NOT NULL DEFAULT '{}'::jsonb,
  tier VARCHAR(20) NOT NULL DEFAULT 'starter' CHECK (tier IN ('starter','station','master')),
  status VARCHAR(24) NOT NULL DEFAULT 'pending_training'
    CHECK (status IN ('pending_training','active','suspended','closed')),
  bond_minor BIGINT NOT NULL DEFAULT 0 CHECK (bond_minor >= 0),
  bond_currency CHAR(3) NOT NULL DEFAULT 'USD',
  territory VARCHAR(160),
  cash_in_available BOOLEAN NOT NULL DEFAULT TRUE,
  cash_out_available BOOLEAN NOT NULL DEFAULT TRUE,
  discreet_branding BOOLEAN NOT NULL DEFAULT FALSE,
  identity_verified_at TIMESTAMPTZ,
  training_completed_at TIMESTAMPTZ,
  rating_sum INTEGER NOT NULL DEFAULT 0,
  rating_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_stations_status_country ON credit_stations(status, country_code);
CREATE INDEX IF NOT EXISTS idx_stations_owner ON credit_stations(owner_user_id);

CREATE TABLE IF NOT EXISTS credit_station_inventory (
  station_id UUID NOT NULL REFERENCES credit_stations(id) ON DELETE RESTRICT,
  currency_code CHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  balance_minor BIGINT NOT NULL DEFAULT 0 CHECK (balance_minor >= 0),
  reserved_minor BIGINT NOT NULL DEFAULT 0 CHECK (reserved_minor >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (station_id, currency_code),
  CHECK (reserved_minor <= balance_minor)
);

CREATE TABLE IF NOT EXISTS credit_station_float_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  station_id UUID NOT NULL REFERENCES credit_stations(id) ON DELETE RESTRICT,
  currency_code CHAR(3) NOT NULL,
  limit_minor BIGINT NOT NULL CHECK (limit_minor >= 0),
  drawn_minor BIGINT NOT NULL DEFAULT 0 CHECK (drawn_minor >= 0),
  status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active','frozen','closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (drawn_minor <= limit_minor)
);

CREATE TABLE IF NOT EXISTS credit_station_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  station_id UUID NOT NULL REFERENCES credit_stations(id) ON DELETE RESTRICT,
  kind VARCHAR(16) NOT NULL CHECK (kind IN ('cash_in','cash_out')),
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  currency_code CHAR(3) NOT NULL,
  spread_bps INTEGER NOT NULL DEFAULT 0 CHECK (spread_bps >= 0),
  token_hash CHAR(64) NOT NULL UNIQUE,
  agent_code_hash CHAR(64) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'open'
    CHECK (status IN ('open','completed','cancelled','expired')),
  attempts INTEGER NOT NULL DEFAULT 0,
  customer_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  transaction_id UUID,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_station_sessions_station ON credit_station_sessions(station_id, created_at DESC);

CREATE TABLE IF NOT EXISTS credit_station_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  station_id UUID NOT NULL REFERENCES credit_stations(id) ON DELETE RESTRICT,
  customer_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  kind VARCHAR(24) NOT NULL CHECK (kind IN
    ('cash_in','cash_out','wholesale_buy','master_wholesale','float_draw','float_repay','reversal','volume_bonus')),
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  fee_minor BIGINT NOT NULL DEFAULT 0 CHECK (fee_minor >= 0),
  currency_code CHAR(3) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'completed'
    CHECK (status IN ('completed','reversed','flagged')),
  idempotency_key VARCHAR(200) NOT NULL UNIQUE,
  reversal_of UUID REFERENCES credit_station_transactions(id) ON DELETE SET NULL,
  counterfeit_claim BOOLEAN NOT NULL DEFAULT FALSE,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_station_tx_station ON credit_station_transactions(station_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_station_tx_customer ON credit_station_transactions(customer_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS credit_station_reservations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  station_id UUID NOT NULL REFERENCES credit_stations(id) ON DELETE RESTRICT,
  customer_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  kind VARCHAR(16) NOT NULL CHECK (kind IN ('cash_in','cash_out')),
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  currency_code CHAR(3) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active','fulfilled','expired','cancelled')),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS credit_station_aml_flags (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  station_id UUID REFERENCES credit_stations(id) ON DELETE SET NULL,
  customer_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  reason_code VARCHAR(64) NOT NULL,
  detail JSONB NOT NULL DEFAULT '{}'::jsonb,
  status VARCHAR(20) NOT NULL DEFAULT 'open' CHECK (status IN ('open','reviewed','dismissed','escalated')),
  reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS credit_station_complaints (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  station_id UUID NOT NULL REFERENCES credit_stations(id) ON DELETE RESTRICT,
  customer_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  transaction_id UUID REFERENCES credit_station_transactions(id) ON DELETE SET NULL,
  category VARCHAR(48) NOT NULL,
  body TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'open' CHECK (status IN ('open','reviewed','upheld','dismissed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Customer PIN for station web flow (scrypt hash, never plaintext).
CREATE TABLE IF NOT EXISTS credit_user_pins (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  pin_hash TEXT NOT NULL,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  trusted_person_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Provisional accounts: phone + PIN, unverified phone, low limits.
-- Haiti ceiling maps to BRH simplified due diligence (Circular 121):
-- HTG 15,000/month = 1,500,000 minor, config station_provisional_monthly_cap_htg_minor.
CREATE TABLE IF NOT EXISTS credit_provisional_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone VARCHAR(32) NOT NULL UNIQUE,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  country_code CHAR(2),
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Savings circles (sol / VSLA)
CREATE TABLE IF NOT EXISTS credit_savings_circles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(160) NOT NULL,
  currency_code CHAR(3) NOT NULL,
  contribution_minor BIGINT NOT NULL CHECK (contribution_minor > 0),
  cycle_days INTEGER NOT NULL DEFAULT 30 CHECK (cycle_days > 0),
  status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','closed')),
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  current_cycle INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS credit_savings_circle_members (
  circle_id UUID NOT NULL REFERENCES credit_savings_circles(id) ON DELETE RESTRICT,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  payout_order INTEGER NOT NULL CHECK (payout_order > 0),
  status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active','left')),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (circle_id, user_id),
  UNIQUE (circle_id, payout_order)
);
CREATE TABLE IF NOT EXISTS credit_savings_circle_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  circle_id UUID NOT NULL REFERENCES credit_savings_circles(id) ON DELETE RESTRICT,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  kind VARCHAR(20) NOT NULL CHECK (kind IN ('contribution','payout')),
  cycle INTEGER NOT NULL,
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  idempotency_key VARCHAR(200) NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Diaspora payer top-ups to family / merchant / helper in Credit.
CREATE TABLE IF NOT EXISTS credit_diaspora_topups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  recipient_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  currency_code CHAR(3) NOT NULL,
  purpose VARCHAR(24) NOT NULL DEFAULT 'family' CHECK (purpose IN ('family','merchant','helper')),
  status VARCHAR(20) NOT NULL DEFAULT 'completed' CHECK (status IN ('completed','failed','reversed')),
  idempotency_key VARCHAR(200) NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Posted FX for station dual-currency conversion (HTG/USD etc).
CREATE TABLE IF NOT EXISTS credit_station_fx_rates (
  base_currency CHAR(3) NOT NULL,
  quote_currency CHAR(3) NOT NULL,
  rate_micros BIGINT NOT NULL CHECK (rate_micros > 0),
  spread_bps INTEGER NOT NULL DEFAULT 0 CHECK (spread_bps >= 0),
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (base_currency, quote_currency)
);
