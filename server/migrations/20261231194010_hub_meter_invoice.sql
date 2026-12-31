-- Explicit consent to an independently reviewed WMS meter rate card.
-- No new rates, data seed, automatic posting or production activation.
CREATE TABLE hub_meter_policies (
 card_id uuid PRIMARY KEY,
 custody_id uuid NOT NULL REFERENCES hub_ops_sites(custody_id) ON DELETE RESTRICT,
 offered_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 offered_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 digest bytea NOT NULL CHECK(octet_length(digest)=32),
 tax_treatment text NOT NULL CHECK(tax_treatment='approved_rate_includes_applicable_tax'),
 accepted_by uuid REFERENCES users(id) ON DELETE RESTRICT,
 accepted_at timestamptz,
 CHECK((accepted_by IS NULL)=(accepted_at IS NULL)),
 CHECK(accepted_at IS NULL OR accepted_at>=offered_at),
 FOREIGN KEY(card_id,custody_id) REFERENCES wms_rate_cards(draft_id,custody_id),
 UNIQUE(card_id,custody_id)
);
CREATE TABLE hub_meter_invoices (
 id uuid PRIMARY KEY, custody_id uuid NOT NULL REFERENCES hub_ops_sites(custody_id),
 merchant_user_id uuid NOT NULL REFERENCES users(id),operator_business_id integer NOT NULL REFERENCES businesses(id),
 issued_by uuid NOT NULL REFERENCES users(id), period_start date NOT NULL,period_end date NOT NULL,
 cutoff_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 currency_code char(3) NOT NULL DEFAULT 'HTG' CHECK(currency_code='HTG'),
 total_minor bigint NOT NULL CHECK(total_minor>0),digest bytea NOT NULL CHECK(octet_length(digest)=32),
 state text NOT NULL DEFAULT 'draft' CHECK(state IN('draft','issued','paid','void','refunded')),
 sealed_at timestamptz,purchase_id uuid UNIQUE REFERENCES oxsteed_credit_transactions(id),
 refund_id uuid UNIQUE REFERENCES oxsteed_credit_transactions(id),paid_at timestamptz,closed_at timestamptz,
 CHECK(period_end>period_start AND period_end-period_start<=31),
 CHECK((state='draft')=(sealed_at IS NULL)),
 CHECK((state IN ('paid','refunded'))=(purchase_id IS NOT NULL)),
 CHECK((purchase_id IS NULL)=(paid_at IS NULL)),
 CHECK(refund_id IS NULL OR state='refunded'),
 CHECK((state IN('void','refunded'))=(closed_at IS NOT NULL)),
 UNIQUE(id,custody_id)
);
CREATE TABLE hub_meter_invoice_lines (
 invoice_id uuid NOT NULL,custody_id uuid NOT NULL,
 charge_id uuid NOT NULL UNIQUE REFERENCES wms_unbilled(id),
 line_no integer NOT NULL CHECK(line_no>0),
 PRIMARY KEY(invoice_id,line_no),
 FOREIGN KEY(invoice_id,custody_id) REFERENCES hub_meter_invoices(id,custody_id)
);
CREATE INDEX hub_meter_invoice_scope ON hub_meter_invoices(custody_id,cutoff_at DESC,id);
CREATE TABLE hub_meter_invoice_disputes (
 invoice_id uuid PRIMARY KEY REFERENCES hub_meter_invoices(id) ON DELETE RESTRICT,
 actor_id uuid NOT NULL REFERENCES users(id),
 reason_code text NOT NULL CHECK(reason_code IN('incorrect_meter','incorrect_quantity','incorrect_rate','duplicate','other')),
 state text NOT NULL DEFAULT 'open' CHECK(state IN('open','dismissed','voided','refunded')),
 opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 reviewer_id uuid REFERENCES users(id),reviewed_at timestamptz,
 CHECK((state='open')=(reviewer_id IS NULL AND reviewed_at IS NULL))
);
CREATE TRIGGER hub_meter_policy_terms_immutable BEFORE UPDATE OF card_id,custody_id,offered_by,offered_at,digest,tax_treatment ON hub_meter_policies
 FOR EACH ROW EXECUTE FUNCTION wms_immutable();
CREATE TRIGGER hub_meter_policy_no_delete BEFORE DELETE OR TRUNCATE ON hub_meter_policies FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();
CREATE FUNCTION hub_meter_accept_once() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN IF OLD.accepted_at IS NOT NULL THEN RAISE EXCEPTION 'meter consent is immutable' USING ERRCODE='23514'; END IF;
 IF NEW.accepted_by IS NULL OR NOT EXISTS(SELECT FROM wms_merchant_scopes m WHERE m.id=NEW.custody_id AND m.owner_id=NEW.accepted_by)
 THEN RAISE EXCEPTION 'meter consent requires merchant' USING ERRCODE='23514'; END IF;
 RETURN NEW; END $$;
CREATE TRIGGER hub_meter_policy_accept_once BEFORE UPDATE ON hub_meter_policies FOR EACH ROW EXECUTE FUNCTION hub_meter_accept_once();
CREATE TRIGGER hub_meter_invoice_terms_immutable BEFORE UPDATE OF id,custody_id,merchant_user_id,operator_business_id,issued_by,period_start,period_end,cutoff_at,currency_code,total_minor,digest ON hub_meter_invoices FOR EACH ROW EXECUTE FUNCTION wms_immutable();
CREATE TRIGGER hub_meter_invoice_no_delete BEFORE DELETE OR TRUNCATE ON hub_meter_invoices FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();
CREATE TRIGGER hub_meter_invoice_line_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON hub_meter_invoice_lines FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();
CREATE TRIGGER hub_meter_dispute_terms_immutable BEFORE UPDATE OF invoice_id,actor_id,reason_code,opened_at ON hub_meter_invoice_disputes FOR EACH ROW EXECUTE FUNCTION wms_immutable();
CREATE TRIGGER hub_meter_dispute_no_delete BEFORE DELETE OR TRUNCATE ON hub_meter_invoice_disputes FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();

-- An eligible line is immutable, independently approved, accepted prior to
-- service; no charge for a day that began before consent. Zero meters are
-- recorded for historical audit by WMS but never invoiced.
CREATE FUNCTION hub_meter_charge_eligible(charge uuid,site uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM wms_unbilled u
  JOIN hub_meter_policies p ON p.card_id=u.card_id AND p.custody_id=u.custody_id AND p.accepted_at IS NOT NULL
  JOIN wms_approved_rates r ON r.id=u.card_id AND r.custody_id=u.custody_id
  LEFT JOIN wms_charge_sources s ON s.event_id=u.event_id AND s.custody_id=u.custody_id
  WHERE u.id=charge AND u.custody_id=site AND r.currency='HTG' AND r.decimals=2 AND u.amount_minor>0
   AND ((u.event_id IS NOT NULL AND s.occurred_at>=p.accepted_at)
    OR (u.storage_day IS NOT NULL AND u.storage_day>(p.accepted_at AT TIME ZONE 'UTC')::date)))
$$;
REVOKE ALL ON FUNCTION hub_meter_charge_eligible(uuid,uuid) FROM PUBLIC;
CREATE FUNCTION hub_meter_invoice_line_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM hub_meter_invoices i JOIN wms_unbilled u ON u.id=NEW.charge_id JOIN hub_meter_policies p ON p.card_id=u.card_id AND p.custody_id=u.custody_id AND p.accepted_by=i.merchant_user_id
   WHERE i.id=NEW.invoice_id AND i.custody_id=NEW.custody_id AND i.state='draft'
   AND u.custody_id=i.custody_id AND u.service_day>=i.period_start AND u.service_day<i.period_end
   AND u.recorded_at<=i.cutoff_at FOR UPDATE OF i)
 OR NOT hub_meter_charge_eligible(NEW.charge_id,NEW.custody_id)
 THEN RAISE EXCEPTION 'meter charge not eligible' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION hub_meter_invoice_line_guard() FROM PUBLIC;
CREATE TRIGGER hub_meter_invoice_line_guard BEFORE INSERT ON hub_meter_invoice_lines FOR EACH ROW EXECUTE FUNCTION hub_meter_invoice_line_guard();
CREATE FUNCTION hub_meter_invoice_transition() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF OLD.state=NEW.state THEN
   IF OLD.purchase_id IS DISTINCT FROM NEW.purchase_id OR OLD.refund_id IS DISTINCT FROM NEW.refund_id OR OLD.sealed_at IS DISTINCT FROM NEW.sealed_at OR OLD.paid_at IS DISTINCT FROM NEW.paid_at OR OLD.closed_at IS DISTINCT FROM NEW.closed_at
   THEN RAISE EXCEPTION 'immutable invoice evidence' USING ERRCODE='23514'; END IF;
   RETURN NEW;
 END IF;
 IF OLD.state='draft' AND NEW.state='issued' THEN
   IF NEW.sealed_at IS NULL OR NEW.total_minor<>(SELECT coalesce(sum(u.amount_minor),0) FROM hub_meter_invoice_lines l JOIN wms_unbilled u ON u.id=l.charge_id WHERE l.invoice_id=NEW.id)
   THEN RAISE EXCEPTION 'unbalanced invoice' USING ERRCODE='23514'; END IF;
 ELSIF OLD.state='issued' AND NEW.state='paid' THEN
   IF EXISTS(SELECT FROM hub_meter_invoice_disputes d WHERE d.invoice_id=NEW.id AND d.state='open') THEN RAISE EXCEPTION 'meter invoice disputed' USING ERRCODE='23514'; END IF;
   IF NOT EXISTS(SELECT FROM oxsteed_credit_transactions t JOIN oxsteed_credit_accounts a ON a.id=t.debit_account_id
      JOIN credit_participants p ON p.partner_id=t.partner_id AND p.participant_type='rental_seller' AND p.business_id=NEW.operator_business_id
      WHERE t.id=NEW.purchase_id AND t.status='posted' AND t.transaction_type='purchase' AND t.currency_code='HTG'
      AND t.amount_cents=NEW.total_minor AND t.reference_type='hub_meter_invoice' AND t.reference_id=NEW.id::text
      AND a.account_type='customer_wallet' AND a.customer_id=NEW.merchant_user_id)
   THEN RAISE EXCEPTION 'missing meter purchase' USING ERRCODE='23514'; END IF;
 ELSIF OLD.state='issued' AND NEW.state='void' THEN
   IF NOT EXISTS(SELECT FROM hub_meter_invoice_disputes d WHERE d.invoice_id=NEW.id AND d.state='open') THEN RAISE EXCEPTION 'meter dispute required' USING ERRCODE='23514'; END IF;
 ELSIF OLD.state='paid' AND NEW.state='refunded' THEN
   IF NOT EXISTS(SELECT FROM hub_meter_invoice_disputes d WHERE d.invoice_id=NEW.id AND d.state='open') THEN RAISE EXCEPTION 'meter dispute required' USING ERRCODE='23514'; END IF;
   IF NEW.purchase_id IS DISTINCT FROM OLD.purchase_id OR NOT EXISTS(SELECT FROM oxsteed_credit_transactions t JOIN oxsteed_credit_transactions p ON p.id=OLD.purchase_id
      WHERE t.id=NEW.refund_id AND t.status='posted' AND t.transaction_type='refund' AND t.reference_type='oxsteed_credit_purchase' AND t.reference_id=p.id::text
      AND t.debit_account_id=p.credit_account_id AND t.credit_account_id=p.debit_account_id AND t.currency_code='HTG' AND t.partner_id IS NOT DISTINCT FROM p.partner_id
      AND p.amount_cents=(SELECT coalesce(sum(x.amount_cents),0) FROM oxsteed_credit_transactions x
        WHERE x.transaction_type='refund' AND x.status='posted' AND x.reference_type='oxsteed_credit_purchase'
          AND x.reference_id=p.id::text AND x.debit_account_id=p.credit_account_id AND x.credit_account_id=p.debit_account_id
          AND x.currency_code=p.currency_code AND x.partner_id IS NOT DISTINCT FROM p.partner_id))
   THEN RAISE EXCEPTION 'missing meter refund' USING ERRCODE='23514'; END IF;
 ELSE RAISE EXCEPTION 'invalid meter invoice transition' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION hub_meter_invoice_transition() FROM PUBLIC;
CREATE TRIGGER hub_meter_invoice_transition BEFORE UPDATE ON hub_meter_invoices FOR EACH ROW EXECUTE FUNCTION hub_meter_invoice_transition();
CREATE FUNCTION hub_meter_dispute_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.state<>'open' OR NEW.state='open' THEN RAISE EXCEPTION 'immutable dispute decision' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER hub_meter_dispute_transition BEFORE UPDATE ON hub_meter_invoice_disputes FOR EACH ROW EXECUTE FUNCTION hub_meter_dispute_transition();
