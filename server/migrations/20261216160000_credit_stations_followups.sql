-- Credit Stations follow-ups (slice E, 2026-12-15). Additive only.
-- Money fails closed: bonds are collected into treasury escrow before
-- they collateralize anything, float draws post a journal liability
-- leg, master-agent links need the master's consent, and no FX rate
-- is seeded here (an admin posts real rates; absent HTG/USD fails
-- closed rather than converting at an invented rate).

-- Bond collection state. bond_minor is the required bond; only
-- bond_collected_minor actually held in treasury escrow collateralizes
-- float. Legacy rows with a verified-but-uncollected bond stay
-- 'pending' until an admin verify collects from the owner wallet.
ALTER TABLE credit_stations ADD COLUMN IF NOT EXISTS bond_state VARCHAR(16)
  NOT NULL DEFAULT 'pending'
  CHECK (bond_state IN ('pending','collected','released','forfeited'));
ALTER TABLE credit_stations ADD COLUMN IF NOT EXISTS bond_collected_minor BIGINT
  NOT NULL DEFAULT 0 CHECK (bond_collected_minor >= 0);
ALTER TABLE credit_stations ADD COLUMN IF NOT EXISTS bond_forfeited_minor BIGINT
  NOT NULL DEFAULT 0 CHECK (bond_forfeited_minor >= 0);
ALTER TABLE credit_stations ADD COLUMN IF NOT EXISTS bond_forfeit_reason TEXT;
-- Monotonic epoch so bond collect/release journal idempotency keys
-- never replay across a release-then-recollect cycle.
ALTER TABLE credit_stations ADD COLUMN IF NOT EXISTS bond_collection_seq INTEGER
  NOT NULL DEFAULT 0 CHECK (bond_collection_seq >= 0);

-- Master-agent consent: a sub-agent naming a master starts 'pending';
-- wholesale runs only after the master owner approves. Existing
-- unconsented links become 'pending', never silently approved.
ALTER TABLE credit_stations ADD COLUMN IF NOT EXISTS master_consent_state VARCHAR(16)
  NOT NULL DEFAULT 'none'
  CHECK (master_consent_state IN ('none','pending','approved','rejected'));
UPDATE credit_stations SET master_consent_state = 'pending'
 WHERE master_station_id IS NOT NULL AND master_consent_state = 'none';

-- One active float line per station and currency. Pre-existing
-- duplicate active lines (drawn amounts preserved) freeze except the
-- earliest, so the unique index can land without deleting debt.
UPDATE credit_station_float_lines f SET status = 'frozen'
 WHERE f.status = 'active'
   AND EXISTS (SELECT 1 FROM credit_station_float_lines e
                WHERE e.station_id = f.station_id
                  AND e.currency_code = f.currency_code
                  AND e.status = 'active'
                  AND (e.created_at, e.id) < (f.created_at, f.id));
CREATE UNIQUE INDEX IF NOT EXISTS uq_station_float_active_line
  ON credit_station_float_lines(station_id, currency_code)
  WHERE status = 'active';

-- Monthly volume bonus: one payout per station, month and currency.
CREATE TABLE IF NOT EXISTS credit_station_volume_bonuses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  station_id UUID NOT NULL REFERENCES credit_stations(id) ON DELETE RESTRICT,
  period_month DATE NOT NULL,
  currency_code CHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  volume_minor BIGINT NOT NULL CHECK (volume_minor >= 0),
  bonus_minor BIGINT NOT NULL CHECK (bonus_minor > 0),
  rate_bps INTEGER NOT NULL CHECK (rate_bps >= 0),
  status VARCHAR(16) NOT NULL DEFAULT 'paid' CHECK (status IN ('paid')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (station_id, period_month, currency_code)
);

-- Config: master wholesale discount defaults to the wholesale
-- discount (NULL = fall back), volume bonus 0.5% of net cash-in with
-- an optional monthly cap (NULL = uncapped), both flippable.
INSERT INTO credit_cashback_config (key, value) VALUES
  ('station_master_wholesale_discount_bps', 'null'::jsonb),
  ('station_volume_bonus_bps', '50'::jsonb),
  ('station_volume_bonus_monthly_cap_minor', 'null'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- Float liability journal account: a draw debits treasury and credits
-- this liability (inventory is the agent-side mirror, never a second
-- spendable wallet credit); repay reverses it. Singleton per currency
-- like treasury. Safeguarding counts it as a liability.
ALTER TABLE oxsteed_credit_accounts DROP CONSTRAINT IF EXISTS oxsteed_credit_accounts_account_type_check;
ALTER TABLE oxsteed_credit_accounts ADD CONSTRAINT oxsteed_credit_accounts_account_type_check
  CHECK (account_type IN (
    'customer_wallet', 'partner_payable', 'partner_reserve', 'platform_treasury',
    'platform_revenue', 'restaurant_sub_bank', 'unclaimed_property',
    'station_float_liability'
  ));
ALTER TABLE oxsteed_credit_accounts DROP CONSTRAINT IF EXISTS oxsteed_credit_accounts_owner_check;
ALTER TABLE oxsteed_credit_accounts ADD CONSTRAINT oxsteed_credit_accounts_owner_check
  CHECK (
    (account_type = 'customer_wallet' AND customer_id IS NOT NULL AND partner_id IS NULL AND restaurant_id IS NULL)
    OR (account_type IN ('partner_payable', 'partner_reserve') AND customer_id IS NULL AND partner_id IS NOT NULL AND restaurant_id IS NULL)
    OR (account_type IN ('platform_treasury', 'platform_revenue', 'unclaimed_property', 'station_float_liability')
        AND customer_id IS NULL AND partner_id IS NULL AND restaurant_id IS NULL)
    OR (account_type = 'restaurant_sub_bank' AND restaurant_id IS NOT NULL AND customer_id IS NULL AND partner_id IS NULL)
  );
CREATE UNIQUE INDEX IF NOT EXISTS uq_oxsteed_credit_station_float_liability_account
  ON oxsteed_credit_accounts (account_type, currency_code)
  WHERE account_type = 'station_float_liability';

ALTER TABLE oxsteed_credit_transactions
  DROP CONSTRAINT IF EXISTS oxsteed_credit_transactions_transaction_type_check;
ALTER TABLE oxsteed_credit_transactions
  ADD CONSTRAINT oxsteed_credit_transactions_transaction_type_check
  CHECK (transaction_type IN (
    'load', 'purchase', 'refund', 'transfer', 'adjustment', 'settlement',
    'media_creator_settlement', 'settlement_reversal', 'fee', 'expiration',
    'chargeback', 'funding', 'reserve_release', 'conversion_debit',
    'conversion_fee', 'conversion_credit', 'cash_out', 'cash_out_reversal',
    'sub_bank_load', 'sub_bank_redemption', 'sub_bank_refund',
    'sub_bank_opening_balance', 'withdrawal_fee', 'transfer_fee',
    'sub_bank_conversion', 'sub_bank_payout', 'sub_bank_payout_reversal',
    'sub_bank_load_reversal', 'escheatment', 'escheat_reclaim',
    'escheat_remittance', 'bonus_topup', 'bonus_topup_reversal',
    'station_float_draw', 'station_float_repay'
  ));

-- Direction guard: identical to the live definition
-- (20261216150100) plus the two station float legs.
CREATE OR REPLACE FUNCTION public.validate_oxsteed_credit_transaction_types()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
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
$function$;
