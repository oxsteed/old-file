-- Migration 20261203160000: let non-restaurant Credit partners receive purchases.
--
-- RC-17 (Slice A): validate_oxsteed_credit_purchase_boundary() (migration 449)
-- inner-joined food_restaurants, so a purchase for a business/helper/merchant
-- partner (restaurant_id NULL) found no agreement row and raised
-- 'OxSteed Credit purchases require an active partner agreement'. A
-- non-restaurant partner could therefore never accumulate posted spend, so
-- its partner_payable stayed zero and there was nothing to settle even once
-- the settlement reads stopped joining restaurants. The restaurant status
-- check now applies only when the partner has a restaurant; the agreement
-- and partner status checks are unchanged.
--
-- The original migration file (449) is applied and byte-immutable; this
-- migration replaces only the function body with CREATE OR REPLACE.

CREATE OR REPLACE FUNCTION validate_oxsteed_credit_purchase_boundary()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  agreement_status VARCHAR(24);
  partner_status VARCHAR(24);
  restaurant_status VARCHAR(24);
  agreement_starts_at TIMESTAMPTZ;
  agreement_ends_at TIMESTAMPTZ;
BEGIN
  IF NEW.transaction_type <> 'purchase' THEN
    RETURN NEW;
  END IF;

  IF NULLIF(BTRIM(NEW.reference_id), '') IS NULL THEN
    RAISE EXCEPTION 'OxSteed Credit purchases require an order or reference id'
      USING ERRCODE = '23514';
  END IF;

  SELECT a.status, p.status, fr.status, a.starts_at, a.ends_at
    INTO agreement_status, partner_status, restaurant_status,
         agreement_starts_at, agreement_ends_at
    FROM oxsteed_credit_partner_agreements a
    JOIN oxsteed_credit_partners p ON p.id = a.partner_id
    LEFT JOIN food_restaurants fr ON fr.id = p.restaurant_id
   WHERE a.id = NEW.agreement_id
     AND a.partner_id = NEW.partner_id;

  IF NOT FOUND
     OR agreement_status <> 'active'
     OR partner_status <> 'active'
     OR (restaurant_status IS NOT NULL AND restaurant_status <> 'active')
     OR agreement_starts_at > NOW()
     OR (agreement_ends_at IS NOT NULL AND agreement_ends_at <= NOW()) THEN
    RAISE EXCEPTION 'OxSteed Credit purchases require an active partner agreement'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;
