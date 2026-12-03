-- Migration 20261203180000: restore the mark-paid direction for
-- 'settlement' journal postings.
--
-- The cash-out integrity rewrite (migration 20261027, re-stated in
-- 20261128) set the expected 'settlement' direction to
-- platform_treasury -> partner_payable — the same direction as
-- 'settlement_reversal'. That contradicts the only code that posts a
-- 'settlement' transaction: oxsteedCreditAdminService.transitionSettlement
-- marks a settlement paid by debiting the partner payable (the liability
-- is extinguished when the partner is paid) and crediting the platform
-- treasury. It also contradicts migration 432, which originally required
-- exactly that direction. With the flipped guard, every nonzero manual
-- mark-paid raises 'OxSteed Credit transaction account direction is
-- invalid for its type' — for restaurant partners as well as business
-- partners. The reversal direction (treasury -> payable) is the mirror
-- image and is left untouched.
--
-- The original migration files (432, 20261027, 20261128) are applied and
-- byte-immutable; this migration replaces only the function body with
-- CREATE OR REPLACE. Every branch except 'settlement' is identical to the
-- live function definition.

CREATE OR REPLACE FUNCTION validate_oxsteed_credit_transaction_types()
RETURNS trigger
LANGUAGE plpgsql
AS $$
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
    -- Mark-paid: the partner payable is debited (the amount owed is
    -- extinguished when the partner is paid) and the platform treasury is
    -- credited. This is migration 432's original direction; the 20261027
    -- rewrite accidentally gave it the reversal's direction.
    expected_direction_valid := debit_type = 'partner_payable' AND credit_type = 'platform_treasury' AND NEW.partner_id IS NOT NULL AND NEW.agreement_id IS NOT NULL;
  ELSIF NEW.transaction_type = 'settlement_reversal' THEN
    expected_direction_valid := debit_type = 'platform_treasury' AND credit_type = 'partner_payable' AND NEW.partner_id IS NOT NULL AND NEW.agreement_id IS NOT NULL;
  ELSIF NEW.transaction_type = 'cash_out' THEN
    -- Customer cash-out (kiosk / withdrawal lock leg) or a helper cash-out
    -- of wage balances held in the helper's partner_payable account.
    expected_direction_valid := credit_type = 'platform_treasury' AND NEW.agreement_id IS NULL AND (
      (debit_type = 'customer_wallet' AND NEW.partner_id IS NULL)
      OR (debit_type = 'partner_payable' AND NEW.partner_id IS NOT NULL AND debit_partner_id = NEW.partner_id)
    );
  ELSIF NEW.transaction_type = 'cash_out_reversal' THEN
    -- G13-B3: exact reversal of a kiosk cash-out whose dispenser failed
    -- to dispense. The debited value returns from platform_treasury to
    -- the customer wallet, the same direction as a 'load'.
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
  ELSIF NEW.transaction_type = 'sub_bank_payout' THEN
    expected_direction_valid := debit_type = 'restaurant_sub_bank' AND credit_type = 'platform_treasury' AND NEW.partner_id IS NULL AND NEW.agreement_id IS NULL;
  ELSIF NEW.transaction_type = 'sub_bank_payout_reversal' THEN
    expected_direction_valid := debit_type = 'platform_treasury' AND credit_type = 'restaurant_sub_bank' AND NEW.partner_id IS NULL AND NEW.agreement_id IS NULL;
  END IF;

  IF NOT expected_direction_valid THEN
    RAISE EXCEPTION 'OxSteed Credit transaction account direction is invalid for its type' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
