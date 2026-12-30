-- Business Hub manual payment review: additive, no legacy money backfill.
-- Only newly reviewed, amount-bound proof may be recorded by the revised
-- writer. Historical balances without continuous evidence remain blocked.
BEGIN;
ALTER TABLE business_invoices
  ADD COLUMN IF NOT EXISTS payment_proof_binding_id UUID,
  ADD COLUMN IF NOT EXISTS payment_proof_amount_minor BIGINT,
  ADD COLUMN IF NOT EXISTS payment_proof_total_minor BIGINT,
  ADD COLUMN IF NOT EXISTS payment_proof_previous_paid_minor BIGINT,
  ADD COLUMN IF NOT EXISTS payment_proof_currency_code VARCHAR(3),
  ADD COLUMN IF NOT EXISTS payment_proof_currency_minor_units SMALLINT;

-- Unlike audit display history, this is transactionally coupled to a single
-- authoritative invoice write. No raw proof reference is copied here.
-- No FK cascade: the financial receipt is retained independently, like
-- settlement_source_history. The writer locks and validates the invoice scope.
CREATE TABLE IF NOT EXISTS business_invoice_payment_proof_uses (
  id UUID PRIMARY KEY,
  business_id INTEGER NOT NULL CHECK (business_id > 0),
  invoice_id BIGINT NOT NULL CHECK (invoice_id > 0),
  proof_binding_id UUID NOT NULL UNIQUE,
  review_version VARCHAR(32) NOT NULL CHECK (review_version ~ '^[0-9]{1,19}\.[0-9]{1,10}$'),
  proof_ref_encrypted TEXT NOT NULL CHECK (proof_ref_encrypted LIKE 'v2.%' AND length(proof_ref_encrypted) <= 2000),
  currency_code VARCHAR(3) NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  currency_minor_units SMALLINT NOT NULL CHECK (currency_minor_units BETWEEN 0 AND 3),
  total_minor BIGINT NOT NULL CHECK (total_minor BETWEEN 1 AND 9999999999990),
  previous_paid_minor BIGINT NOT NULL CHECK (previous_paid_minor >= 0),
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  maker_user_id TEXT NOT NULL CHECK (length(maker_user_id) BETWEEN 1 AND 64),
  checker_user_id TEXT NOT NULL CHECK (length(checker_user_id) BETWEEN 1 AND 64),
  confirmed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CHECK (lower(maker_user_id) <> lower(checker_user_id)),
  CHECK (previous_paid_minor + amount_minor <= total_minor),
  UNIQUE (invoice_id, review_version),
  UNIQUE (invoice_id, previous_paid_minor)
);
CREATE OR REPLACE FUNCTION reject_business_invoice_proof_use_mutation()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  RAISE EXCEPTION 'Business invoice payment proof uses are immutable';
END $$;
DROP TRIGGER IF EXISTS business_invoice_proof_use_immutable ON business_invoice_payment_proof_uses;
CREATE TRIGGER business_invoice_proof_use_immutable
 BEFORE UPDATE OR DELETE OR TRUNCATE ON business_invoice_payment_proof_uses
 FOR EACH STATEMENT EXECUTE FUNCTION reject_business_invoice_proof_use_mutation();
-- During a staged schema bridge, an older process must not reuse the
-- maker's bound amount after replacing a proof. The legacy writer may
-- submit unbound proof but no business manual confirmation may move
-- money until the new writer inserts the corresponding evidence.
CREATE OR REPLACE FUNCTION fence_business_invoice_payment_review()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.payment_proof_binding_id IS NOT DISTINCT FROM OLD.payment_proof_binding_id
     AND (NEW.payment_proof_reference IS DISTINCT FROM OLD.payment_proof_reference
       OR NEW.payment_proof_attachment IS DISTINCT FROM OLD.payment_proof_attachment
       OR NEW.payment_proof_submitted_by IS DISTINCT FROM OLD.payment_proof_submitted_by
       OR NEW.payment_proof_submitted_at IS DISTINCT FROM OLD.payment_proof_submitted_at) THEN
    NEW.payment_proof_binding_id := NULL;
    NEW.payment_proof_amount_minor := NULL;
    NEW.payment_proof_total_minor := NULL;
    NEW.payment_proof_previous_paid_minor := NULL;
    NEW.payment_proof_currency_code := NULL;
    NEW.payment_proof_currency_minor_units := NULL;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS business_invoice_payment_review_fence ON business_invoices;
CREATE TRIGGER business_invoice_payment_review_fence
 BEFORE UPDATE ON business_invoices FOR EACH ROW
 EXECUTE FUNCTION fence_business_invoice_payment_review();

-- UPDATE OF fires even when a legacy writer sets identical confirmer/time.
-- Separate unrelated financial or admin updates (which do not set these
-- fields) remain unaffected. FK anonymization to NULL remains possible.
CREATE OR REPLACE FUNCTION require_business_invoice_proof_consume()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.business_id IS NOT NULL AND NEW.mark_paid_confirmed_by IS NOT NULL
    AND NEW.mark_paid_confirmed_at IS NOT NULL THEN
    IF NEW.payment_proof_binding_id IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.business_invoice_payment_proof_uses u
       WHERE u.invoice_id = NEW.id AND u.business_id = NEW.business_id
         AND u.proof_binding_id = NEW.payment_proof_binding_id
         AND u.xmin = pg_current_xact_id()::xid
         AND u.review_version = OLD.id::text || '.' || OLD.xmin::text
         AND u.maker_user_id = NEW.payment_proof_submitted_by::text
         AND u.checker_user_id = NEW.mark_paid_confirmed_by::text
         AND u.previous_paid_minor = OLD.amount_paid * power(10::numeric,u.currency_minor_units)
         AND u.total_minor = NEW.total * power(10::numeric,u.currency_minor_units)
         AND u.previous_paid_minor + u.amount_minor = NEW.amount_paid * power(10::numeric,u.currency_minor_units)
         AND u.currency_code = upper(NEW.currency_code)
         AND u.amount_minor = NEW.payment_proof_amount_minor
         AND u.previous_paid_minor = NEW.payment_proof_previous_paid_minor
         AND u.total_minor = NEW.payment_proof_total_minor
         AND u.currency_code = NEW.payment_proof_currency_code
         AND u.currency_minor_units = NEW.payment_proof_currency_minor_units
         AND ((NEW.status = 'paid' AND NEW.amount_paid = NEW.total)
           OR (NEW.status = 'partial' AND NEW.amount_paid < NEW.total))
    ) THEN
      RAISE EXCEPTION 'Business invoice manual confirmation requires bound proof consumption';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS business_invoice_proof_consume_guard ON business_invoices;
CREATE TRIGGER business_invoice_proof_consume_guard
 BEFORE UPDATE OF mark_paid_confirmed_at, mark_paid_confirmed_by
 ON business_invoices FOR EACH ROW
 EXECUTE FUNCTION require_business_invoice_proof_consume();

REVOKE ALL ON TABLE business_invoice_payment_proof_uses FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION reject_business_invoice_proof_use_mutation() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION fence_business_invoice_payment_review() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION require_business_invoice_proof_consume() FROM PUBLIC;
COMMIT;
