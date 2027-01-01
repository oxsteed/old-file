-- Preserve migration 604, narrowly recover historical expired unpaid attempts.
BEGIN;
CREATE OR REPLACE FUNCTION enforce_delivery_payment_state_integrity()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  old_status TEXT := OLD.status::text;
  new_status TEXT := NEW.status::text;
BEGIN
  IF old_status IS DISTINCT FROM new_status THEN
    -- Older payment service versions incorrectly marked an expired unpaid
    -- checkout attempt as a cancelled obligation. Only a proven expired
    -- attempt, with a newly reserved generation and all provider IDs
    -- cleared, can recover that exact obligation. No captured/refunded
    -- payment or independently cancelled obligation becomes payable.
    IF old_status = 'cancelled' AND new_status = 'pending'
       AND OLD.service_version = 1 AND NEW.service_version = 1
       AND OLD.captured_at IS NULL AND NEW.captured_at IS NULL
       AND OLD.refunded_amount_cents = 0 AND NEW.refunded_amount_cents = 0
       AND OLD.charge_id IS NULL AND NEW.charge_id IS NULL
       AND NEW.checkout_session_id IS NULL AND NEW.payment_intent_id IS NULL
       AND EXISTS (
         SELECT 1 FROM delivery_payment_attempts prior
         JOIN delivery_payment_attempts next
           ON next.payment_id=prior.payment_id AND next.generation=prior.generation+1
         WHERE prior.payment_id=OLD.id AND prior.status='expired'
           AND prior.checkout_session_id=OLD.checkout_session_id
           AND prior.payment_intent_id IS NOT DISTINCT FROM OLD.payment_intent_id
           AND next.status='pending' AND next.checkout_session_id IS NULL
           AND next.payment_intent_id IS NULL
           AND next.generation=(SELECT MAX(a.generation) FROM delivery_payment_attempts a WHERE a.payment_id=OLD.id)
       )
    THEN RETURN NEW;
    END IF;

    IF old_status IN ('refunded', 'cancelled') THEN
      RAISE EXCEPTION 'Terminal delivery payment status % cannot change', old_status
        USING ERRCODE = '23514';
    END IF;

    IF old_status = 'paid' AND new_status <> 'refunded' THEN
      RAISE EXCEPTION 'Paid delivery payments may only transition to refunded, not to %', new_status
        USING ERRCODE = '23514';
    END IF;

    IF old_status = 'failed' AND new_status <> 'pending' THEN
      RAISE EXCEPTION 'Failed delivery payments may only be retried via pending, not %', new_status
        USING ERRCODE = '23514';
    END IF;

    IF old_status = 'pending'
       AND new_status NOT IN ('paid', 'failed', 'cancelled') THEN
      RAISE EXCEPTION 'Invalid delivery payment transition: pending -> %', new_status
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

COMMIT;
