-- Preserve the canonical purchase actor trigger. Add only the reserved
-- Hub deduction proof branch, and pin SECURITY DEFINER for private proof.
CREATE OR REPLACE FUNCTION validate_oxsteed_credit_purchase_actor_evidence()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp
AS $$
DECLARE
  hold_capture_valid BOOLEAN;
BEGIN
  IF TG_OP = 'INSERT' AND NEW.purchase_actor_evidence_legacy THEN
    RAISE EXCEPTION 'New OxSteed Credit purchases cannot use legacy actor evidence'
      USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'UPDATE'
     AND OLD.purchase_actor_evidence_legacy
     AND NOT NEW.purchase_actor_evidence_legacy THEN
    RAISE EXCEPTION 'Legacy Credit purchase actor evidence cannot be cleared'
      USING ERRCODE = '23514';
  END IF;

  -- Only this exact, separately reserved rental deduction may carry
  -- independent administrator evidence instead of a time-limited hold.
  -- All other purchase routes retain the original checks below.
  IF NEW.reference_type='hub_rental_deposit_deduction' THEN
    IF NEW.transaction_type<>'purchase' OR NEW.actor_type<>'admin' OR NEW.currency_code<>'HTG'
       OR NEW.purchase_actor_evidence_legacy OR NOT EXISTS(
       SELECT 1 FROM hub_rental_deposits d JOIN oxsteed_credit_reservations r ON r.id=d.credit_reservation_id
       JOIN oxsteed_credit_accounts a ON a.id=r.account_id
       JOIN oxsteed_credit_accounts p ON p.id=NEW.credit_account_id
       JOIN credit_participants cp ON cp.partner_id=p.partner_id AND cp.participant_type='rental_seller'
       JOIN wms_capacity_reservations w ON w.id=d.reservation_id
       WHERE d.reservation_id::text=NEW.reference_id AND d.state='settling' AND w.status='released'
       AND d.reviewed_by IS NOT NULL AND d.settled_by=NEW.actor_user_id AND d.reviewed_by<>d.settled_by
       AND d.reviewed_evidence_sha256=d.evidence_sha256 AND d.approved_minor=NEW.amount_cents AND d.approved_minor>0 AND d.approved_minor<=d.claim_minor AND d.approved_minor<=d.amount_minor
       AND r.status='released' AND r.reference_type='hub_rental_deposit' AND r.reservation_type='hub_rental_deposit'
       AND r.reference_id=d.reservation_id::text||':'||d.partner_id::text||':'||d.agreement_id::text AND r.amount_cents=d.amount_minor AND a.customer_id=d.payer_user_id
       AND a.account_type='customer_wallet' AND a.id=NEW.debit_account_id AND a.currency_code='HTG'
       AND p.account_type='partner_payable' AND p.currency_code='HTG' AND p.partner_id=NEW.partner_id
       AND cp.business_id=d.operator_business_id AND cp.id=d.participant_id AND cp.id::text=NEW.metadata->>'participantId' AND NEW.partner_id=d.partner_id AND NEW.agreement_id=d.agreement_id
       AND NEW.idempotency_key='hub-deposit-deduction:'||d.reservation_id::text)
    THEN RAISE EXCEPTION 'Hub rental deduction requires exact independent reviewed reserve evidence' USING ERRCODE='23514'; END IF;
    RETURN NEW;
  END IF;

  IF NEW.transaction_type = 'purchase'
     AND NOT NEW.purchase_actor_evidence_legacy THEN
    IF NEW.actor_type IS NULL OR NEW.actor_type NOT IN ('customer', 'user', 'admin', 'system') THEN
      RAISE EXCEPTION 'OxSteed Credit purchases require a supported actor type'
        USING ERRCODE = '23514';
    ELSIF NEW.actor_type IN ('customer', 'user') THEN
      RETURN NEW;
    ELSIF NEW.actor_type = 'admin' THEN
      SELECT EXISTS (
        SELECT 1
          FROM oxsteed_credit_holds h
          JOIN oxsteed_credit_accounts a ON a.id = NEW.debit_account_id
         WHERE h.id::TEXT = NEW.metadata->>'capturedHoldId'
           AND h.account_id = NEW.debit_account_id
           AND h.customer_id = a.customer_id
           AND h.amount_cents = NEW.amount_cents
           AND h.currency_code = NEW.currency_code
           AND h.partner_id = NEW.partner_id
           AND h.agreement_id = NEW.agreement_id
           AND h.status IN ('active', 'captured')
           AND (h.status = 'active' OR h.captured_transaction_id = NEW.id)
      ) INTO hold_capture_valid;
    ELSIF NEW.actor_type = 'system' THEN
      SELECT EXISTS (
        SELECT 1
          FROM oxsteed_credit_holds h
          JOIN oxsteed_credit_accounts a ON a.id = NEW.debit_account_id
         WHERE h.id::TEXT = NEW.metadata->>'capturedHoldId'
           AND h.account_id = NEW.debit_account_id
           AND h.customer_id = a.customer_id
           AND h.amount_cents = NEW.amount_cents
           AND h.currency_code = NEW.currency_code
           AND h.partner_id = NEW.partner_id
           AND h.agreement_id = NEW.agreement_id
           AND h.status IN ('active', 'captured')
           AND (h.status = 'active' OR h.captured_transaction_id = NEW.id)
      ) INTO hold_capture_valid;
    ELSE
      hold_capture_valid := FALSE;
    END IF;

    IF NEW.actor_type IN ('admin', 'system') AND NOT hold_capture_valid THEN
      RAISE EXCEPTION 'Non-customer OxSteed Credit purchases require a matching hold capture'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION validate_oxsteed_credit_purchase_actor_evidence() FROM PUBLIC;
