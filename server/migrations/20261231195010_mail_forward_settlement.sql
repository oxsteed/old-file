-- Explicit, independently approved settlement policy. No default carrier,
-- provider, merchant, endpoint, credentials or activation are seeded.
CREATE TABLE oxsteed_mail_settlement_policies (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 carrier_id uuid NOT NULL REFERENCES oxsteed_mail_carriers(id) ON DELETE RESTRICT,
 revision int NOT NULL CHECK(revision>0),
 mode text NOT NULL CHECK(mode IN ('credit','external_signed')),
 enabled boolean NOT NULL,
 payee_business_id integer REFERENCES businesses(id) ON DELETE RESTRICT,
 endpoint_digest bytea CHECK(endpoint_digest IS NULL OR octet_length(endpoint_digest)=32),
 readiness_ref text NOT NULL CHECK(readiness_ref ~ '^[A-Z0-9][A-Z0-9._:-]{2,96}$'),
 approved_by uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(carrier_id,revision),
 UNIQUE(id,carrier_id),
 CHECK((mode='credit')=(payee_business_id IS NOT NULL)),
 CHECK((mode='external_signed')=(endpoint_digest IS NOT NULL))
);
ALTER TABLE oxsteed_mail_forward_manifests ADD COLUMN settlement_policy_id uuid REFERENCES oxsteed_mail_settlement_policies(id) ON DELETE RESTRICT;
CREATE TABLE oxsteed_mail_forward_payments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 manifest_id uuid NOT NULL UNIQUE REFERENCES oxsteed_mail_forward_manifests(id) ON DELETE RESTRICT,
 policy_id uuid NOT NULL,
 carrier_id uuid NOT NULL,
 payer_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 amount_minor bigint NOT NULL CHECK(amount_minor>=0),
 currency_code char(3) NOT NULL DEFAULT 'USD' CHECK(currency_code='USD'),
 state text NOT NULL CHECK(state IN ('pending','free','credit_paid','external_paid','refund_requested','credit_refunded','external_refunded','provider_cancelled','review')),
 purchase_id uuid UNIQUE REFERENCES oxsteed_credit_transactions(id) ON DELETE RESTRICT,
 refund_id uuid UNIQUE REFERENCES oxsteed_credit_transactions(id) ON DELETE RESTRICT,
 provider_reference_hash bytea CHECK(provider_reference_hash IS NULL OR octet_length(provider_reference_hash)=32),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL DEFAULT clock_timestamp()+interval '30 minutes',
 collected_at timestamptz,
 cancelled_requested_at timestamptz,
 refunded_at timestamptz,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(policy_id,carrier_id) REFERENCES oxsteed_mail_settlement_policies(id,carrier_id),
 UNIQUE(id,carrier_id),
 CHECK(state<>'free' OR amount_minor=0),
 CHECK(state NOT IN ('credit_paid','credit_refunded') OR purchase_id IS NOT NULL),
 CHECK(state<>'credit_refunded' OR refund_id IS NOT NULL),
 CHECK(state NOT IN ('external_paid','external_refunded') OR provider_reference_hash IS NOT NULL),
 CHECK(state NOT IN ('credit_paid','external_paid','credit_refunded','external_refunded') OR collected_at IS NOT NULL),
 CHECK(state NOT IN ('credit_refunded','external_refunded') OR refunded_at IS NOT NULL)
);
CREATE UNIQUE INDEX mail_forward_provider_reference ON oxsteed_mail_forward_payments(carrier_id,provider_reference_hash) WHERE provider_reference_hash IS NOT NULL;
CREATE TABLE oxsteed_mail_payment_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 carrier_id uuid NOT NULL,
 payment_id uuid NOT NULL,
 event_key uuid NOT NULL,
 event_digest bytea NOT NULL CHECK(octet_length(event_digest)=32),
 kind text NOT NULL CHECK(kind IN ('collected','refunded','cancelled')),
 amount_minor bigint NOT NULL CHECK(amount_minor>=0),
 currency_code char(3) NOT NULL CHECK(currency_code ~ '^[A-Z]{3}$'),
 occurred_at timestamptz NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(payment_id,carrier_id) REFERENCES oxsteed_mail_forward_payments(id,carrier_id),
 UNIQUE(carrier_id,event_key)
);
CREATE INDEX mail_forward_payment_event_history ON oxsteed_mail_payment_events(payment_id,recorded_at,id);
CREATE FUNCTION mail_settlement_history_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Settlement approval/event history is immutable' USING ERRCODE='23514';END $$;
CREATE TRIGGER mail_settlement_policy_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON oxsteed_mail_settlement_policies FOR EACH STATEMENT EXECUTE FUNCTION mail_settlement_history_immutable();
CREATE TRIGGER mail_settlement_event_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON oxsteed_mail_payment_events FOR EACH STATEMENT EXECUTE FUNCTION mail_settlement_history_immutable();
CREATE FUNCTION mail_forward_payment_terms_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'Payment history cannot be removed' USING ERRCODE='23514'; END IF;
 IF NEW.manifest_id<>OLD.manifest_id OR NEW.policy_id<>OLD.policy_id OR NEW.carrier_id<>OLD.carrier_id
 OR NEW.payer_user_id<>OLD.payer_user_id OR NEW.amount_minor<>OLD.amount_minor OR NEW.currency_code<>OLD.currency_code
 OR NEW.created_at<>OLD.created_at OR NEW.expires_at<>OLD.expires_at
 OR (OLD.purchase_id IS NOT NULL AND NEW.purchase_id IS DISTINCT FROM OLD.purchase_id)
 OR (OLD.refund_id IS NOT NULL AND NEW.refund_id IS DISTINCT FROM OLD.refund_id)
 OR (OLD.provider_reference_hash IS NOT NULL AND NEW.provider_reference_hash IS DISTINCT FROM OLD.provider_reference_hash)
 THEN RAISE EXCEPTION 'Payment terms cannot be changed' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER mail_forward_payment_terms BEFORE UPDATE OR DELETE ON oxsteed_mail_forward_payments FOR EACH ROW EXECUTE FUNCTION mail_forward_payment_terms_immutable();
CREATE TRIGGER mail_forward_payment_truncate BEFORE TRUNCATE ON oxsteed_mail_forward_payments FOR EACH STATEMENT EXECUTE FUNCTION mail_settlement_history_immutable();
CREATE FUNCTION mail_forward_policy_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN IF NEW.settlement_policy_id IS DISTINCT FROM OLD.settlement_policy_id THEN RAISE EXCEPTION 'Settlement policy pinned to quote' USING ERRCODE='23514';END IF; RETURN NEW; END $$;
CREATE TRIGGER mail_forward_policy_immutable BEFORE UPDATE ON oxsteed_mail_forward_manifests FOR EACH ROW EXECUTE FUNCTION mail_forward_policy_immutable();

-- App-level authorization remains mandatory. Bind every direct payment
-- insert to the exact immutable quote and reviewed carrier at the DB boundary.
CREATE FUNCTION mail_forward_policy_insert_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.settlement_policy_id IS NOT NULL AND NOT EXISTS(
   SELECT 1 FROM oxsteed_mail_settlement_policies p
   JOIN oxsteed_mail_forward_routes r ON r.carrier_id=p.carrier_id
   WHERE p.id=NEW.settlement_policy_id AND r.id=NEW.route_id AND p.enabled
 ) THEN RAISE EXCEPTION 'Settlement policy does not authorize route' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER mail_forward_policy_insert BEFORE INSERT ON oxsteed_mail_forward_manifests FOR EACH ROW EXECUTE FUNCTION mail_forward_policy_insert_guard();

CREATE FUNCTION mail_forward_payment_insert_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(
   SELECT 1 FROM oxsteed_mail_forward_manifests m
   JOIN oxsteed_mail_forward_routes r ON r.id=m.route_id
   JOIN oxsteed_mail_settlement_policies p ON p.id=m.settlement_policy_id AND p.carrier_id=r.carrier_id
   WHERE m.id=NEW.manifest_id AND p.id=NEW.policy_id AND p.carrier_id=NEW.carrier_id
     AND m.customer_id=NEW.payer_user_id AND m.total_minor=NEW.amount_minor
     AND m.status IN ('accepted','carrier_received') AND p.enabled
     AND NOT EXISTS(SELECT 1 FROM oxsteed_mail_settlement_policies n WHERE n.carrier_id=p.carrier_id AND n.revision>p.revision)
 ) THEN RAISE EXCEPTION 'Payment does not match current accepted quote' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER mail_forward_payment_insert BEFORE INSERT ON oxsteed_mail_forward_payments FOR EACH ROW EXECUTE FUNCTION mail_forward_payment_insert_guard();
REVOKE ALL ON TABLE oxsteed_mail_settlement_policies,oxsteed_mail_forward_payments,oxsteed_mail_payment_events FROM PUBLIC;
REVOKE ALL ON FUNCTION mail_settlement_history_immutable(),mail_forward_payment_terms_immutable(),mail_forward_policy_immutable(),mail_forward_policy_insert_guard(),mail_forward_payment_insert_guard() FROM PUBLIC;
