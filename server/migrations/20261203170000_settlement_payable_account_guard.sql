-- Migration 20261203170000: restore the debit-side payable check for
-- 'settlement' journal postings.
--
-- Migration 516 (settlement reversal) rewrote
-- validate_oxsteed_credit_transaction_partner_account() so a 'settlement'
-- posting checks the CREDIT account's partner. But the mark-paid posting in
-- oxsteedCreditAdminService.transitionSettlement debits the partner payable
-- and credits the platform treasury (the payable is extinguished when the
-- partner is paid), so the credit side is the treasury with partner NULL
-- and every nonzero mark-paid raises 'OxSteed Credit settlement payable
-- account does not match its partner' — for restaurant partners as well
-- as business partners. The reversal posting (516) is the mirror image:
-- it debits the treasury and credits the payable, so its credit-side
-- check is correct and is kept. This migration restores migration 438's
-- debit-side check for 'settlement' only, leaving purchase (credit side),
-- refund (debit side) and settlement_reversal (credit side) untouched.
--
-- The original migration files (438, 516) are applied and byte-immutable;
-- this migration replaces only the function body with CREATE OR REPLACE.

CREATE OR REPLACE FUNCTION validate_oxsteed_credit_transaction_partner_account()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  debit_partner_id BIGINT;
  credit_partner_id BIGINT;
  agreement_partner_id BIGINT;
BEGIN
  SELECT partner_id INTO debit_partner_id
    FROM oxsteed_credit_accounts
   WHERE id = NEW.debit_account_id;
  SELECT partner_id INTO credit_partner_id
    FROM oxsteed_credit_accounts
   WHERE id = NEW.credit_account_id;

  IF NEW.transaction_type IN ('purchase', 'refund', 'settlement', 'settlement_reversal') THEN
    IF NEW.partner_id IS NULL OR NEW.agreement_id IS NULL THEN
      RAISE EXCEPTION 'OxSteed Credit restaurant movements require a partner and agreement'
        USING ERRCODE = '23514';
    END IF;

    SELECT partner_id INTO agreement_partner_id
      FROM oxsteed_credit_partner_agreements
     WHERE id = NEW.agreement_id;

    IF agreement_partner_id IS NULL OR agreement_partner_id IS DISTINCT FROM NEW.partner_id THEN
      RAISE EXCEPTION 'OxSteed Credit movement partner does not match its agreement'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.transaction_type = 'purchase'
     AND credit_partner_id IS DISTINCT FROM NEW.partner_id THEN
    RAISE EXCEPTION 'OxSteed Credit purchase payable account does not match its partner'
      USING ERRCODE = '23514';
  ELSIF NEW.transaction_type = 'settlement'
     AND debit_partner_id IS DISTINCT FROM NEW.partner_id THEN
    RAISE EXCEPTION 'OxSteed Credit settlement payable account does not match its partner'
      USING ERRCODE = '23514';
  ELSIF NEW.transaction_type = 'refund'
     AND debit_partner_id IS DISTINCT FROM NEW.partner_id THEN
    RAISE EXCEPTION 'OxSteed Credit refund payable account does not match its partner'
      USING ERRCODE = '23514';
  ELSIF NEW.transaction_type = 'settlement_reversal'
     AND credit_partner_id IS DISTINCT FROM NEW.partner_id THEN
    RAISE EXCEPTION 'OxSteed Credit settlement reversal payable account does not match its partner'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;
