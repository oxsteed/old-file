-- Runner Phase 4 checkpoint 1 (D-2398): invite-only independent tier
-- eligibility registry. A profile exists only after a store manager
-- invites the runner; there is no self-signup row, so non-invitees have
-- nothing to discover. Bond columns record cover only; no bond money
-- moves in this checkpoint and cash eligibility fails closed until the
-- bond collection leg lands.

CREATE TABLE IF NOT EXISTS restaurant_runner_independent_profiles (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  status VARCHAR(24) NOT NULL DEFAULT 'invited'
    CHECK (status IN ('invited', 'active', 'suspended', 'revoked')),
  vehicle_type VARCHAR(24)
    CHECK (vehicle_type IS NULL OR vehicle_type IN ('bicycle', 'moto', 'car', 'van', 'on_foot')),
  vehicle_verified_at TIMESTAMPTZ,
  vehicle_verified_by UUID REFERENCES users(id) ON DELETE SET NULL,
  bond_currency CHAR(3),
  bond_available_cents BIGINT NOT NULL DEFAULT 0 CHECK (bond_available_cents >= 0),
  bond_reserved_cents BIGINT NOT NULL DEFAULT 0 CHECK (bond_reserved_cents >= 0),
  max_active_jobs SMALLINT NOT NULL DEFAULT 2 CHECK (max_active_jobs BETWEEN 1 AND 10),
  max_cash_cents BIGINT NOT NULL DEFAULT 0 CHECK (max_cash_cents >= 0),
  invited_by UUID REFERENCES users(id) ON DELETE SET NULL,
  invited_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  suspended_reason TEXT,
  appeal_text TEXT,
  appeal_status VARCHAR(24)
    CHECK (appeal_status IS NULL OR appeal_status IN ('open', 'upheld', 'overturned')),
  appeal_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT runner_independent_bond_reserve_bounds
    CHECK (bond_reserved_cents <= bond_available_cents)
);

CREATE TABLE IF NOT EXISTS restaurant_runner_independent_store_settings (
  restaurant_id BIGINT PRIMARY KEY REFERENCES food_restaurants(id) ON DELETE CASCADE,
  independent_offers_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  max_cash_cents BIGINT CHECK (max_cash_cents IS NULL OR max_cash_cents >= 0),
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS restaurant_runner_independent_store_optins (
  id BIGSERIAL PRIMARY KEY,
  restaurant_id BIGINT NOT NULL REFERENCES food_restaurants(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status VARCHAR(24) NOT NULL DEFAULT 'invited'
    CHECK (status IN ('invited', 'active', 'paused', 'revoked')),
  invited_by UUID REFERENCES users(id) ON DELETE SET NULL,
  invited_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (restaurant_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_runner_independent_optins_user
  ON restaurant_runner_independent_store_optins (user_id, status);
CREATE INDEX IF NOT EXISTS idx_runner_independent_optins_store
  ON restaurant_runner_independent_store_optins (restaurant_id, status);
