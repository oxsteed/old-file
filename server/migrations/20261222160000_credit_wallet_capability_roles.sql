-- D-2485: OxSteed Credit is a wallet capability, not the customer persona.
--
-- Migration 751 already let a wallet owner keep their wallet across the
-- customer/helper/helper_pro/broker roles, but the spend, hold,
-- entitlement, dispute, actor-evidence, and deactivation guards below
-- still demanded role = 'customer'. A person who switched into helper or
-- business-owner mode therefore kept the wallet yet could not spend,
-- hold, dispute, or be suspended correctly: the persona trap. Each
-- function is recreated from its latest definition with only the
-- wallet-owner role predicate widened to the same eligible set the
-- wallet guards accept. Admin, employee, and every other role still
-- fail closed; actor identity, ownership, activity, and evidence rules
-- are unchanged.

-- validate_oxsteed_credit_customer_activity: latest body from 457_oxsteed_credit_customer_activity.sql, wallet-owner role set widened.
CREATE OR REPLACE FUNCTION validate_oxsteed_credit_customer_activity()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.transaction_type NOT IN ('purchase', 'transfer') THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1
      FROM oxsteed_credit_accounts a
      JOIN users owner ON owner.id = a.customer_id
     WHERE a.id IN (NEW.debit_account_id, NEW.credit_account_id)
       AND a.account_type = 'customer_wallet'
       AND owner.role IN ('customer','helper','helper_pro','broker')
       AND owner.is_active IS DISTINCT FROM TRUE
  ) THEN
    RAISE EXCEPTION 'OxSteed Credit spend requires active customer accounts'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

-- validate_oxsteed_credit_hold_customer_activity: latest body from 457_oxsteed_credit_customer_activity.sql, wallet-owner role set widened.
CREATE OR REPLACE FUNCTION validate_oxsteed_credit_hold_customer_activity()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM users
     WHERE id = NEW.customer_id
       AND role IN ('customer','helper','helper_pro','broker')
       AND is_active IS TRUE
  ) THEN
    RAISE EXCEPTION 'OxSteed Credit holds require an active customer'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

-- validate_oxsteed_credit_entitlement_owner: latest body from 441_oxsteed_credit_entitlement_owner_guard.sql, wallet-owner role set widened.
CREATE OR REPLACE FUNCTION validate_oxsteed_credit_entitlement_owner()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM users
     WHERE id = NEW.customer_id
       AND role IN ('customer','helper','helper_pro','broker')
  ) THEN
    RAISE EXCEPTION 'OxSteed Credit entitlements require a customer user role'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

-- validate_oxsteed_credit_entitlement_customer_activity: latest body from 473_oxsteed_credit_entitlement_activity.sql, wallet-owner role set widened.
CREATE OR REPLACE FUNCTION validate_oxsteed_credit_entitlement_customer_activity()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status = 'active'
     AND NOT EXISTS (
       SELECT 1
         FROM users
        WHERE id = NEW.customer_id
          AND role IN ('customer','helper','helper_pro','broker')
          AND is_active = TRUE
     ) THEN
    RAISE EXCEPTION 'Active OxSteed Credit entitlements require an active customer'
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END;
$$;

-- validate_oxsteed_credit_transaction_actor_identity: latest body from 477_oxsteed_credit_actor_identity.sql, wallet-owner role set widened.
CREATE OR REPLACE FUNCTION validate_oxsteed_credit_transaction_actor_identity()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  actor_is_valid BOOLEAN;
BEGIN
  IF NEW.actor_type = 'admin' THEN
    SELECT EXISTS (
      SELECT 1
        FROM users
       WHERE id = NEW.actor_user_id
         AND is_active = TRUE
         AND role IN ('admin', 'super_admin')
    ) INTO actor_is_valid;
  ELSIF NEW.actor_type IN ('user', 'customer') THEN
    SELECT EXISTS (
      SELECT 1
        FROM users
       WHERE id = NEW.actor_user_id
         AND is_active = TRUE
         AND role IN ('customer','helper','helper_pro','broker')
    ) INTO actor_is_valid;
  ELSE
    RETURN NEW;
  END IF;

  IF NOT actor_is_valid THEN
    RAISE EXCEPTION 'OxSteed Credit transaction actor does not match an active user role'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

-- validate_oxsteed_credit_dispute_integrity: latest body from 640_oxsteed_credit_governance.sql, wallet-owner role set widened.
CREATE OR REPLACE FUNCTION validate_oxsteed_credit_dispute_integrity()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  transaction_partner_id BIGINT;
  transaction_currency CHAR(3);
  transaction_status VARCHAR(20);
  customer_owns_transaction BOOLEAN;
BEGIN
  IF TG_OP = 'UPDATE' AND (
    NEW.transaction_id IS DISTINCT FROM OLD.transaction_id
    OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
    OR NEW.partner_id IS DISTINCT FROM OLD.partner_id
    OR NEW.opened_by IS DISTINCT FROM OLD.opened_by
    OR NEW.opened_at IS DISTINCT FROM OLD.opened_at
  ) THEN
    RAISE EXCEPTION 'OxSteed Credit dispute ownership cannot change after it is opened'
      USING ERRCODE = '23514';
  END IF;

  SELECT t.partner_id, t.currency_code, t.status
    INTO transaction_partner_id, transaction_currency, transaction_status
    FROM oxsteed_credit_transactions t
   WHERE t.id = NEW.transaction_id;

  IF transaction_status IS DISTINCT FROM 'posted' THEN
    RAISE EXCEPTION 'OxSteed Credit disputes require a posted transaction'
      USING ERRCODE = '23514';
  END IF;

  SELECT EXISTS (
    SELECT 1
      FROM oxsteed_credit_accounts a
      JOIN users u ON u.id = a.customer_id
     WHERE a.id IN (
       SELECT t.debit_account_id
         FROM oxsteed_credit_transactions t
        WHERE t.id = NEW.transaction_id
       UNION
       SELECT t.credit_account_id
         FROM oxsteed_credit_transactions t
        WHERE t.id = NEW.transaction_id
     )
       AND a.account_type = 'customer_wallet'
       AND a.customer_id = NEW.customer_id
       AND a.currency_code IS NOT DISTINCT FROM transaction_currency
       AND u.role IN ('customer','helper','helper_pro','broker')
  )
    INTO customer_owns_transaction;

  IF NOT customer_owns_transaction THEN
    RAISE EXCEPTION 'OxSteed Credit dispute customer does not own the transaction'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.partner_id IS DISTINCT FROM transaction_partner_id THEN
    RAISE EXCEPTION 'OxSteed Credit dispute partner does not match the transaction'
      USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (
      (OLD.status = 'open' AND NEW.status IN ('in_review', 'resolved', 'rejected', 'resolved_customer', 'resolved_merchant'))
      OR (OLD.status = 'in_review' AND NEW.status IN ('resolved', 'rejected', 'resolved_customer', 'resolved_merchant'))
    ) THEN
      RAISE EXCEPTION 'Invalid OxSteed Credit dispute status transition'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.status IN ('resolved', 'rejected', 'resolved_customer', 'resolved_merchant') THEN
    IF NULLIF(BTRIM(NEW.resolution), '') IS NULL
       OR NEW.resolved_by IS NULL
       OR NEW.resolved_at IS NULL THEN
      RAISE EXCEPTION 'A closed OxSteed Credit dispute requires resolution evidence'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- validate_oxsteed_credit_dispute_actor_evidence: latest body from 640_oxsteed_credit_governance.sql, wallet-owner role set widened.
CREATE OR REPLACE FUNCTION validate_oxsteed_credit_dispute_actor_evidence()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  opened_by_valid BOOLEAN;
  resolved_by_valid BOOLEAN;
  actor_changed BOOLEAN := TG_OP = 'INSERT';
  status_changed BOOLEAN := TG_OP = 'INSERT';
BEGIN
  IF TG_OP = 'UPDATE' THEN
    actor_changed := NEW.resolved_by IS DISTINCT FROM OLD.resolved_by;
    status_changed := NEW.status IS DISTINCT FROM OLD.status;

    IF OLD.actor_evidence_legacy AND NOT NEW.actor_evidence_legacy THEN
      RAISE EXCEPTION 'Legacy Credit dispute actor evidence cannot be cleared'
        USING ERRCODE = '23514';
    END IF;

    IF OLD.resolved_by IS NOT NULL AND NEW.resolved_by IS DISTINCT FROM OLD.resolved_by THEN
      RAISE EXCEPTION 'Resolved Credit dispute actor cannot change after assignment'
        USING ERRCODE = '23514';
    END IF;

    IF OLD.resolved_at IS NOT NULL AND NEW.resolved_at IS DISTINCT FROM OLD.resolved_at THEN
      RAISE EXCEPTION 'Resolved Credit dispute timestamp cannot change after closure'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.opened_by IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
        FROM users u
       WHERE u.id = NEW.opened_by
         AND u.role IN ('customer','helper','helper_pro','broker')
         AND u.is_active = TRUE
    ) INTO opened_by_valid;
  ELSE
    opened_by_valid := FALSE;
  END IF;

  IF NOT opened_by_valid AND (TG_OP = 'INSERT' OR NOT NEW.actor_evidence_legacy) THEN
    RAISE EXCEPTION 'New OxSteed Credit disputes require an active customer opener'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.resolved_by IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
        FROM users u
       WHERE u.id = NEW.resolved_by
         AND u.role IN ('admin', 'super_admin')
         AND u.is_active = TRUE
    ) INTO resolved_by_valid;
  ELSE
    resolved_by_valid := FALSE;
  END IF;

  IF NEW.resolved_by IS NOT NULL AND (actor_changed OR NOT NEW.actor_evidence_legacy) AND NOT resolved_by_valid THEN
    RAISE EXCEPTION 'New OxSteed Credit dispute resolutions require an active administrator'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.status IN ('resolved', 'rejected', 'resolved_customer', 'resolved_merchant')
     AND (status_changed OR TG_OP = 'INSERT')
     AND NOT resolved_by_valid THEN
    RAISE EXCEPTION 'Closing an OxSteed Credit dispute requires an active administrator identity'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

-- validate_oxsteed_credit_hold_actor_evidence: latest body from 494_oxsteed_credit_hold_actor_evidence.sql, wallet-owner role set widened.
CREATE OR REPLACE FUNCTION validate_oxsteed_credit_hold_actor_evidence()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  creator_valid BOOLEAN;
  capture_actor_valid BOOLEAN;
  release_actor_valid BOOLEAN;
  status_changed BOOLEAN := TG_OP = 'INSERT';
BEGIN
  IF TG_OP = 'INSERT' AND NEW.actor_evidence_legacy THEN
    RAISE EXCEPTION 'New OxSteed Credit holds cannot use legacy actor evidence'
      USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    status_changed := NEW.status IS DISTINCT FROM OLD.status;
    IF OLD.actor_evidence_legacy AND NOT NEW.actor_evidence_legacy THEN
      RAISE EXCEPTION 'Legacy Credit hold actor evidence cannot be cleared'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  SELECT EXISTS (
    SELECT 1
      FROM users u
     WHERE u.id = NEW.created_by
       AND u.id = NEW.customer_id
       AND u.role IN ('customer','helper','helper_pro','broker')
       AND u.is_active = TRUE
  ) INTO creator_valid;

  IF TG_OP = 'INSERT' AND NOT creator_valid THEN
    RAISE EXCEPTION 'New OxSteed Credit holds require the active customer owner as creator'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.status = 'captured' AND (status_changed OR TG_OP = 'INSERT') THEN
    IF NEW.capture_actor_type = 'admin' THEN
      SELECT EXISTS (
        SELECT 1
          FROM users u
         WHERE u.id = NEW.captured_by
           AND u.role IN ('admin', 'super_admin')
           AND u.is_active = TRUE
      ) INTO capture_actor_valid;
    ELSIF NEW.capture_actor_type = 'system' THEN
      capture_actor_valid := NEW.captured_by IS NULL;
    ELSE
      capture_actor_valid := FALSE;
    END IF;

    IF NOT capture_actor_valid THEN
      RAISE EXCEPTION 'Credit hold capture requires an active administrator or system actor'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  IF NEW.status IN ('released', 'expired') AND (status_changed OR TG_OP = 'INSERT') THEN
    IF NEW.release_actor_type = 'customer' THEN
      SELECT EXISTS (
        SELECT 1
          FROM users u
         WHERE u.id = NEW.released_by
           AND u.id = NEW.customer_id
           AND u.role IN ('customer','helper','helper_pro','broker')
           AND u.is_active = TRUE
      ) INTO release_actor_valid;
    ELSIF NEW.release_actor_type = 'admin' THEN
      SELECT EXISTS (
        SELECT 1
          FROM users u
         WHERE u.id = NEW.released_by
           AND u.role IN ('admin', 'super_admin')
           AND u.is_active = TRUE
      ) INTO release_actor_valid;
    ELSIF NEW.release_actor_type = 'system' THEN
      release_actor_valid := NEW.released_by IS NULL;
    ELSE
      release_actor_valid := FALSE;
    END IF;

    IF NOT release_actor_valid THEN
      RAISE EXCEPTION 'Credit hold release requires the owner, an active administrator, or the system'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- suspend_oxsteed_credit_customer_access_on_deactivation: latest body from 503_oxsteed_credit_system_hold_release_evidence.sql, wallet-owner role set widened.
CREATE OR REPLACE FUNCTION suspend_oxsteed_credit_customer_access_on_deactivation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.role IN ('customer','helper','helper_pro','broker') AND OLD.is_active IS TRUE AND NEW.is_active IS DISTINCT FROM TRUE THEN
    UPDATE oxsteed_credit_customer_entitlements
       SET status = 'suspended',
           reason = LEFT(CONCAT_WS(' | ', NULLIF(BTRIM(reason), ''), 'customer_inactive'), 500),
           updated_at = NOW()
     WHERE customer_id = NEW.id
       AND status = 'active';

    UPDATE oxsteed_credit_holds
       SET status = 'released',
           released_at = NOW(),
           release_actor_type = 'system',
           release_reason = 'Credit access suspended because customer was deactivated',
           updated_at = NOW()
     WHERE customer_id = NEW.id
       AND status = 'active';

    UPDATE oxsteed_credit_accounts a
       SET reserved_cents = (
         SELECT COALESCE(SUM(h.amount_cents), 0)::BIGINT
           FROM oxsteed_credit_holds h
          WHERE h.account_id = a.id
            AND h.status = 'active'
       ),
           updated_at = NOW()
     WHERE a.account_type = 'customer_wallet'
       AND a.customer_id = NEW.id;

    INSERT INTO oxsteed_credit_audit_events
      (action_type, customer_id, resource_type, resource_id, reason,
       before_state, after_state, metadata)
    VALUES (
      'credit.customer.deactivated',
      NEW.id,
      'credit_customer',
      NEW.id::TEXT,
      'Credit access suspended because the customer was deactivated',
      '{"active": true}'::JSONB,
      '{"active": false, "creditAccess": "suspended"}'::JSONB,
      '{"source": "database_deactivation_guard"}'::JSONB
    );
  END IF;

  RETURN NEW;
END;
$$;
