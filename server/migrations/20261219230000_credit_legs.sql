-- Credit legs checkpoint (D-2373..D-2379, 2026-12-19).
-- Printed no-phone claim codes escrowed from prepaid station
-- inventory, mystery-transaction checks, and the Credit-rail refund
-- stamp the clawback reconcile reads. No live money activation:
-- every movement still rides the existing station inventory and
-- wallet journal, behind the cashback kill switch.

-- Claim codes: only the hash is stored, the printed code is shown
-- once at issue. Escrow is the inventory debit at issue; redeem
-- credits the wallet, cancel/expiry return the escrow to inventory.
CREATE TABLE IF NOT EXISTS credit_station_claim_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  station_id UUID NOT NULL REFERENCES credit_stations(id) ON DELETE RESTRICT,
  issued_by_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  currency_code CHAR(3) NOT NULL,
  code_hash VARCHAR(64) NOT NULL UNIQUE,
  status VARCHAR(20) NOT NULL DEFAULT 'issued'
    CHECK (status IN ('issued','redeemed','cancelled','expired')),
  idempotency_key VARCHAR(200) NOT NULL UNIQUE,
  issue_transaction_id UUID REFERENCES credit_station_transactions(id) ON DELETE SET NULL,
  redeem_transaction_id UUID REFERENCES credit_station_transactions(id) ON DELETE SET NULL,
  redeemed_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  redeemed_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_station_claim_codes_station
  ON credit_station_claim_codes(station_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_station_claim_codes_expiry
  ON credit_station_claim_codes(expires_at) WHERE status = 'issued';

-- Station transaction kinds for the claim escrow legs, so caps,
-- history, and the liquidity forecast can tell claim flow apart
-- from live cash-in/cash-out.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'credit_station_transactions_kind_check'
       AND conrelid = 'credit_station_transactions'::regclass
  ) THEN
    ALTER TABLE credit_station_transactions
      DROP CONSTRAINT credit_station_transactions_kind_check;
  END IF;
  ALTER TABLE credit_station_transactions
    ADD CONSTRAINT credit_station_transactions_kind_check
    CHECK (kind IN ('cash_in','cash_out','wholesale_buy','master_wholesale',
                    'float_draw','float_repay','reversal','volume_bonus',
                    'claim_issue','claim_redeem','claim_return'));
END $$;

-- Mystery-transaction checks: an admin-scheduled registry. A failed
-- outcome flags the station for review; nothing here suspends a
-- station or moves money automatically.
CREATE TABLE IF NOT EXISTS credit_station_mystery_checks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  station_id UUID NOT NULL REFERENCES credit_stations(id) ON DELETE RESTRICT,
  scheduled_by_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  kind VARCHAR(16) NOT NULL DEFAULT 'cash_in'
    CHECK (kind IN ('cash_in','cash_out')),
  status VARCHAR(20) NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled','passed','failed','cancelled')),
  par_pricing_honored BOOLEAN,
  receipt_given BOOLEAN,
  pin_not_requested BOOLEAN,
  availability_honest BOOLEAN,
  note TEXT,
  recorded_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  recorded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_station_mystery_checks_station
  ON credit_station_mystery_checks(station_id, created_at DESC);

-- Credit-rail job refund stamp: cumulative refunded minor units on
-- the captured Credit payment. The refund executor is parked; when
-- it lands it stamps this column in its own transaction and the
-- cashback reconcile/sweep claw back by the same cumulative
-- fraction as the Stripe rail.
ALTER TABLE job_credit_payments
  ADD COLUMN IF NOT EXISTS refunded_minor BIGINT NOT NULL DEFAULT 0
  CHECK (refunded_minor >= 0);
