-- Slice C (25-item Credit build, D-1571..D-1572): restaurant card/bank
-- loads (per-restaurant load policy) and private load-proof uploads.
-- Additive and idempotent.

-- ── Restaurant top-ups: same bank processing state as Credit top-ups ────────
ALTER TABLE restaurant_topups DROP CONSTRAINT IF EXISTS restaurant_topups_status_check;
ALTER TABLE restaurant_topups
  ADD CONSTRAINT restaurant_topups_status_check
  CHECK (status IN ('pending', 'processing', 'succeeded', 'failed', 'canceled', 'requires_attention', 'clawed_back'));
ALTER TABLE restaurant_topups
  ADD COLUMN IF NOT EXISTS payment_method_type VARCHAR(32),
  ADD COLUMN IF NOT EXISTS processing_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS failure_code VARCHAR(80);

-- ── Per-restaurant load policy (D-1571) ──────────────────────────────────────
-- 'manual' = pay at the counter and request a load; 'card' = card/bank
-- checkout in the app; 'both'. Card checkout additionally needs approved
-- top-up eligibility, enforced in the service, not here.
ALTER TABLE food_restaurants
  ADD COLUMN IF NOT EXISTS credit_load_policy TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE food_restaurants DROP CONSTRAINT IF EXISTS food_restaurants_credit_load_policy_check;
ALTER TABLE food_restaurants
  ADD CONSTRAINT food_restaurants_credit_load_policy_check
  CHECK (credit_load_policy IN ('manual', 'card', 'both'));
-- Restaurants already approved for card top-ups keep both paths.
UPDATE food_restaurants r
   SET credit_load_policy = 'both'
  FROM restaurant_topup_eligibility e
 WHERE e.restaurant_id = r.id AND e.status = 'approved' AND r.credit_load_policy = 'manual';

-- ── Private load-proof uploads (D-1572) ─────────────────────────────────────
-- The file itself lives in private storage under a generated key (never a
-- public URL); this row records the hash and the request it backs. One
-- receipt per request: request_id is set once, by the first request that
-- claims the proof.
CREATE TABLE IF NOT EXISTS food_wallet_load_proofs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id BIGINT NOT NULL REFERENCES food_restaurants(id) ON DELETE CASCADE,
  customer_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  storage_key   TEXT NOT NULL,
  mime_type     VARCHAR(80) NOT NULL,
  size_bytes    INTEGER NOT NULL CHECK (size_bytes > 0),
  file_name     VARCHAR(200),
  sha256        CHAR(64) NOT NULL,
  request_id    BIGINT REFERENCES food_customer_wallet_load_requests(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_food_wallet_load_proofs_owner
  ON food_wallet_load_proofs (customer_id, restaurant_id, created_at DESC);
ALTER TABLE food_customer_wallet_load_requests
  ADD COLUMN IF NOT EXISTS proof_upload_id UUID;
