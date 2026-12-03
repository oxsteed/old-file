-- Emile decisions #1 (no kiosk cash-out) and #2 (configurable guest Credit caps).
-- Cash-out retirement is enforced in application code (410 credit_kiosk_cash_out_removed).
-- Guest limits are read from platform_config; defaults match the locked caps in creditGuestPolicy.

INSERT INTO platform_config (key, value) VALUES
  ('credit_guest_max_ticket_cents', '2500'),
  ('credit_guest_daily_cap_cents', '5000'),
  ('credit_guest_lifetime_cap_cents', '20000'),
  ('credit_guest_hourly_tx_cap', '5'),
  ('credit_customer_didit_spend_threshold_cents', '10000'),
  ('food_order_prep_cancel_fee_cents', '500')
ON CONFLICT (key) DO NOTHING;

-- Break-glass seal for lone-super-admin admin-account bootstrap (decision #5).
CREATE TABLE IF NOT EXISTS admin_account_request_break_glass (
  id BIGSERIAL PRIMARY KEY,
  request_id UUID NOT NULL REFERENCES admin_account_requests (id) ON DELETE CASCADE,
  sealed_by UUID NOT NULL REFERENCES users (id),
  sealed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  seal_reason TEXT NOT NULL,
  unlocked_by UUID REFERENCES users (id),
  unlocked_at TIMESTAMPTZ,
  unlock_reason TEXT,
  alert_sent_at TIMESTAMPTZ,
  UNIQUE (request_id)
);

CREATE INDEX IF NOT EXISTS idx_admin_account_break_glass_pending
  ON admin_account_request_break_glass (request_id)
  WHERE unlocked_at IS NULL;