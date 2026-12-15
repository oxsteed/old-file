-- Credit cashback + Stations fix round (PR #1039 second-pass review).
-- Additive only. Money fails closed: inventory, circles and boosts are
-- funded from real wallet debits; station trust fields are set by admin
-- verification or Didit state, never self-asserted.

-- Station trust: bond and training verified by an admin, identity from
-- Didit state or admin. Self-asserted tier/bond/identity no longer
-- activate a station.
ALTER TABLE credit_stations ADD COLUMN IF NOT EXISTS bond_verified_at TIMESTAMPTZ;
ALTER TABLE credit_stations ADD COLUMN IF NOT EXISTS bond_verified_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE credit_stations ADD COLUMN IF NOT EXISTS training_verified_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE credit_stations ADD COLUMN IF NOT EXISTS identity_verified_by UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE credit_stations ADD COLUMN IF NOT EXISTS tier_granted_by UUID REFERENCES users(id) ON DELETE SET NULL;

-- Merchant boost budget is debited from the owner wallet at creation;
-- funded_minor tracks the escrow actually held.
ALTER TABLE credit_merchant_boosts ADD COLUMN IF NOT EXISTS funded_minor BIGINT NOT NULL DEFAULT 0 CHECK (funded_minor >= 0);

-- Savings circles: one contribution and one payout per member per cycle.
-- Dedupe any pre-fix duplicates keeping the earliest entry, then enforce.
DELETE FROM credit_savings_circle_entries e
 USING credit_savings_circle_entries d
 WHERE e.circle_id = d.circle_id AND e.cycle = d.cycle
   AND e.user_id = d.user_id AND e.kind = d.kind
   AND (e.created_at, e.id) > (d.created_at, d.id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_circle_entries_cycle_member_kind
  ON credit_savings_circle_entries(circle_id, cycle, user_id, kind);

-- Same-day reversal needs both parties authenticated separately; each
-- party confirmation is a row, the reversal executes on the second.
CREATE TABLE IF NOT EXISTS credit_station_reversal_confirmations (
  transaction_id UUID NOT NULL REFERENCES credit_station_transactions(id) ON DELETE RESTRICT,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  party_role VARCHAR(16) NOT NULL CHECK (party_role IN ('customer','station_owner')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (transaction_id, party_role)
);

-- Reservation fulfilment link and expiry sweep support.
ALTER TABLE credit_station_reservations ADD COLUMN IF NOT EXISTS fulfilled_transaction_id UUID;
CREATE INDEX IF NOT EXISTS idx_station_reservations_expiry
  ON credit_station_reservations(expires_at) WHERE status = 'active';

-- Expiry sweep scale: only stale accounts are scanned.
CREATE INDEX IF NOT EXISTS idx_bonus_accounts_activity
  ON credit_bonus_accounts(last_activity_at) WHERE legal_freeze_at IS NULL;

-- Config: Haiti launch window derived server-side (station country HT
-- and before this instant, or first 100 HT stations), provisional caps
-- per currency with HTG conversion fallback, tier caps per currency.
INSERT INTO credit_cashback_config (key, value) VALUES
  ('station_haiti_launch_until', '"2027-06-15T00:00:00Z"'::jsonb),
  ('station_haiti_launch_max_agents', '100'::jsonb),
  ('station_provisional_caps_minor', '{"HTG":1500000}'::jsonb),
  ('station_tier_daily_caps_minor', '{"starter":200000,"station":2000000,"master":10000000}'::jsonb),
  ('station_customer_daily_cap_minor', '200000'::jsonb)
ON CONFLICT (key) DO NOTHING;
