-- Held deposits remain original customer wallet liabilities. No new account
-- category, journal type, issuer credit, payable or revenue on authorization.
CREATE TABLE hub_rental_deposit_policies (
 rate_draft_id uuid NOT NULL, custody_id uuid NOT NULL, resource_id uuid NOT NULL,
 deposit_minor bigint NOT NULL CHECK(deposit_minor>0 AND deposit_minor<=2147483647),
 currency_code char(3) NOT NULL DEFAULT 'HTG' CHECK(currency_code='HTG'),
 approved_by uuid NOT NULL REFERENCES users(id), approved_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(rate_draft_id,custody_id,resource_id),
 FOREIGN KEY(rate_draft_id,custody_id,resource_id) REFERENCES wms_capacity_rate_terms(draft_id,custody_id,resource_id)
);
CREATE FUNCTION hub_deposit_policy_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 PERFORM 1 FROM wms_capacity_rate_terms WHERE draft_id=NEW.rate_draft_id AND custody_id=NEW.custody_id AND resource_id=NEW.resource_id FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM wms_approved_capacity_rates WHERE draft_id=NEW.rate_draft_id AND custody_id=NEW.custody_id AND resource_id=NEW.resource_id AND currency='HTG')
 OR NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.approved_by AND role='super_admin' AND is_active AND deleted_at IS NULL AND NOT coalesce(is_banned,false))
 OR NOT EXISTS(SELECT 1 FROM hub_ops_sites WHERE custody_id=NEW.custody_id AND enabled AND approved_at IS NOT NULL)
 OR EXISTS(SELECT 1 FROM wms_capacity_reservations WHERE rate_draft_id=NEW.rate_draft_id AND custody_id=NEW.custody_id AND resource_id=NEW.resource_id)
 THEN RAISE EXCEPTION 'Invalid or retroactive Hub deposit policy' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER hub_deposit_policy_guard BEFORE INSERT ON hub_rental_deposit_policies FOR EACH ROW EXECUTE FUNCTION hub_deposit_policy_guard();
CREATE TRIGGER hub_deposit_policy_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON hub_rental_deposit_policies FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();
CREATE FUNCTION hub_deposit_rental_policy_lock() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 PERFORM 1 FROM wms_capacity_rate_terms WHERE draft_id=NEW.rate_draft_id AND custody_id=NEW.custody_id AND resource_id=NEW.resource_id FOR SHARE;
 RETURN NEW;
END $$;
CREATE TRIGGER hub_deposit_rental_policy_lock BEFORE INSERT ON wms_capacity_reservations FOR EACH ROW EXECUTE FUNCTION hub_deposit_rental_policy_lock();

CREATE TABLE hub_rental_deposits (
 reservation_id uuid PRIMARY KEY REFERENCES wms_capacity_reservations(id) ON DELETE RESTRICT,
 custody_id uuid NOT NULL REFERENCES wms_custodies(id),
 payer_user_id uuid NOT NULL REFERENCES users(id),
 operator_business_id integer NOT NULL REFERENCES businesses(id),
 partner_id bigint NOT NULL REFERENCES oxsteed_credit_partners(id), agreement_id uuid NOT NULL REFERENCES oxsteed_credit_partner_agreements(id), participant_id uuid NOT NULL REFERENCES credit_participants(id),
 rate_draft_id uuid NOT NULL,resource_id uuid NOT NULL,
 amount_minor bigint NOT NULL CHECK(amount_minor>0 AND amount_minor<=2147483647),
 currency_code char(3) NOT NULL DEFAULT 'HTG' CHECK(currency_code='HTG'),
 credit_reservation_id uuid NOT NULL UNIQUE REFERENCES oxsteed_credit_reservations(id) ON DELETE RESTRICT,
 state text NOT NULL CHECK(state IN ('held','claimed','disputed','approved','releasing','settling','refunded','settled')),
 claim_minor bigint CHECK(claim_minor>0 AND claim_minor<=amount_minor),
 reason_code text CHECK(reason_code IN ('damage','missing_equipment','other')),
 evidence_sha256 text CHECK(evidence_sha256 ~ '^[a-f0-9]{64}$'),
 claimed_by uuid REFERENCES users(id),claimed_at timestamptz,
 disputed_at timestamptz,
 approved_minor bigint CHECK(approved_minor>=0 AND approved_minor<=claim_minor),
 reviewed_by uuid REFERENCES users(id),reviewed_at timestamptz,reviewed_evidence_sha256 text CHECK(reviewed_evidence_sha256 ~ '^[a-f0-9]{64}$'),
 settled_by uuid REFERENCES users(id),settled_at timestamptz,
 deduction_transaction_id uuid UNIQUE REFERENCES oxsteed_credit_transactions(id),
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(rate_draft_id,custody_id,resource_id) REFERENCES hub_rental_deposit_policies(rate_draft_id,custody_id,resource_id),
 CHECK((claim_minor IS NULL)=(claimed_by IS NULL) AND (claim_minor IS NULL)=(reason_code IS NULL) AND
       (claim_minor IS NULL)=(evidence_sha256 IS NULL) AND (claim_minor IS NULL)=(claimed_at IS NULL)),
 CHECK((approved_minor IS NULL)=(reviewed_by IS NULL) AND (approved_minor IS NULL)=(reviewed_at IS NULL)),
 CHECK(approved_minor IS NULL OR approved_minor=0 OR reviewed_evidence_sha256 IS NOT NULL AND reviewed_evidence_sha256=evidence_sha256),
 CHECK(reviewed_by IS NULL OR (reviewed_by<>payer_user_id AND reviewed_by<>claimed_by)),
 CHECK(settled_by IS NULL OR (settled_by<>payer_user_id AND settled_by<>claimed_by AND settled_by<>reviewed_by)),
 CHECK((state='settled')=(deduction_transaction_id IS NOT NULL)),
 CHECK(state NOT IN ('claimed','disputed','approved','settling','settled') OR claim_minor IS NOT NULL),
 CHECK(state NOT IN ('approved','settling','settled') OR approved_minor IS NOT NULL),
 CHECK(state NOT IN ('settling','settled') OR (approved_minor>0 AND settled_by IS NOT NULL)),
 CHECK(state<>'refunded' OR (approved_minor IS NULL OR approved_minor=0)),
 CHECK(state<>'disputed' OR disputed_at IS NOT NULL)
);
CREATE INDEX hub_rental_deposits_custody ON hub_rental_deposits(custody_id,payer_user_id);
CREATE INDEX hub_rental_deposits_open ON hub_rental_deposits(state,created_at) WHERE state IN ('held','claimed','disputed','approved');
CREATE FUNCTION hub_deposit_state_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r wms_capacity_reservations%ROWTYPE;
BEGIN
 SELECT * INTO STRICT r FROM wms_capacity_reservations WHERE id=NEW.reservation_id;
 IF NOT EXISTS(SELECT 1 FROM hub_rental_deposit_policies p JOIN wms_tenants t ON t.id=r.tenant_id
 WHERE p.rate_draft_id=r.rate_draft_id AND p.custody_id=r.custody_id AND p.resource_id=r.resource_id
 AND p.deposit_minor=NEW.amount_minor AND NEW.custody_id=r.custody_id AND NEW.payer_user_id=r.actor_id
 AND NEW.operator_business_id=t.operator_business_id
 AND EXISTS(SELECT 1 FROM credit_participants cp JOIN oxsteed_credit_partner_agreements a ON a.partner_id=cp.partner_id WHERE cp.id=NEW.participant_id AND cp.partner_id=NEW.partner_id AND cp.business_id=t.operator_business_id AND cp.participant_type='rental_seller' AND a.id=NEW.agreement_id)
 AND NEW.rate_draft_id=r.rate_draft_id AND NEW.resource_id=r.resource_id AND r.currency='HTG')
 THEN RAISE EXCEPTION 'Hub deposit terms mismatch' USING ERRCODE='23514';END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.state<>'held' OR r.status<>'held' OR r.expires_at<=clock_timestamp() OR NEW.claim_minor IS NOT NULL OR NEW.approved_minor IS NOT NULL OR NEW.settled_by IS NOT NULL
  THEN RAISE EXCEPTION 'Hub deposit must start held' USING ERRCODE='23514';END IF;
 ELSE
  IF (to_jsonb(OLD)-ARRAY['state','claim_minor','reason_code','evidence_sha256','claimed_by','claimed_at','disputed_at','approved_minor','reviewed_by','reviewed_at','reviewed_evidence_sha256','settled_by','settled_at','deduction_transaction_id','updated_at']) <>
     (to_jsonb(NEW)-ARRAY['state','claim_minor','reason_code','evidence_sha256','claimed_by','claimed_at','disputed_at','approved_minor','reviewed_by','reviewed_at','reviewed_evidence_sha256','settled_by','settled_at','deduction_transaction_id','updated_at'])
  OR NOT ((OLD.state='held' AND NEW.state IN ('claimed','releasing')) OR (OLD.state='claimed' AND NEW.state IN ('disputed','approved')) OR (OLD.state='disputed' AND NEW.state='approved') OR (OLD.state='approved' AND NEW.state IN ('releasing','settling')) OR (OLD.state='settling' AND NEW.state='settled') OR (OLD.state='releasing' AND NEW.state='refunded'))
  OR (OLD.claim_minor IS NULL AND NEW.claim_minor IS NOT NULL AND NEW.state<>'claimed')
  OR (OLD.disputed_at IS NULL AND NEW.disputed_at IS NOT NULL AND NEW.state<>'disputed')
  OR (OLD.approved_minor IS NULL AND NEW.approved_minor IS NOT NULL AND NEW.state<>'approved')
  OR (OLD.settled_by IS NULL AND NEW.settled_by IS NOT NULL AND NEW.state<>'settling')
  OR (OLD.claim_minor IS NOT NULL AND (OLD.claim_minor,OLD.reason_code,OLD.evidence_sha256,OLD.claimed_by,OLD.claimed_at) IS DISTINCT FROM (NEW.claim_minor,NEW.reason_code,NEW.evidence_sha256,NEW.claimed_by,NEW.claimed_at))
  OR (OLD.disputed_at IS NOT NULL AND OLD.disputed_at IS DISTINCT FROM NEW.disputed_at)
  OR (OLD.approved_minor IS NOT NULL AND (OLD.approved_minor,OLD.reviewed_by,OLD.reviewed_at,OLD.reviewed_evidence_sha256) IS DISTINCT FROM (NEW.approved_minor,NEW.reviewed_by,NEW.reviewed_at,NEW.reviewed_evidence_sha256))
  OR (OLD.settled_by IS NOT NULL AND OLD.settled_by IS DISTINCT FROM NEW.settled_by)
  THEN RAISE EXCEPTION 'Invalid Hub deposit transition' USING ERRCODE='23514';END IF;
 END IF;
 IF NEW.state='claimed' AND (NEW.claimed_by=r.actor_id OR r.status<>'occupied' OR NOT EXISTS(SELECT 1 FROM wms_capacity_operator_grants g WHERE g.custody_id=r.custody_id AND g.user_id=NEW.claimed_by AND g.can_release)) THEN
 RAISE EXCEPTION 'Hub deposit claim requires actual occupied rental and authorized operator' USING ERRCODE='23514';END IF;
 IF NEW.state='approved' AND NEW.approved_minor>0 AND NEW.disputed_at IS NULL AND NEW.claimed_at>clock_timestamp()-interval '48 hours' THEN RAISE EXCEPTION 'Hub deposit customer response window remains open' USING ERRCODE='23514';END IF;
 IF NEW.state IN ('approved','settling','settled') AND (r.status<>'released' OR (NEW.state='approved' AND NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.reviewed_by AND role='super_admin' AND is_active AND deleted_at IS NULL AND NOT coalesce(is_banned,false)))
 OR EXISTS(SELECT 1 FROM wms_assignments a WHERE a.custody_id=r.custody_id AND a.user_id=NEW.reviewed_by)
 OR EXISTS(SELECT 1 FROM businesses b WHERE b.id=NEW.operator_business_id AND b.user_id=NEW.reviewed_by)) THEN
 RAISE EXCEPTION 'Hub deposit requires independent review after release' USING ERRCODE='23514';END IF;
 IF NEW.state IN ('settling','settled') AND (NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.settled_by AND role='super_admin' AND is_active AND deleted_at IS NULL AND NOT coalesce(is_banned,false))
 OR EXISTS(SELECT 1 FROM wms_assignments a WHERE a.custody_id=r.custody_id AND a.user_id=NEW.settled_by)
 OR EXISTS(SELECT 1 FROM businesses b WHERE b.id=NEW.operator_business_id AND b.user_id=NEW.settled_by)) THEN
 RAISE EXCEPTION 'Hub deposit requires independent financial approval' USING ERRCODE='23514';END IF;
 IF NEW.state IN ('releasing','refunded') AND (r.status NOT IN ('released','cancelled','expired') OR (NEW.claim_minor IS NOT NULL AND NEW.approved_minor IS DISTINCT FROM 0::bigint)) THEN
 RAISE EXCEPTION 'Hub deposit refund not authorized' USING ERRCODE='23514';END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER hub_deposit_state_guard BEFORE INSERT OR UPDATE ON hub_rental_deposits FOR EACH ROW EXECUTE FUNCTION hub_deposit_state_guard();
CREATE TRIGGER hub_deposit_immutable_delete BEFORE DELETE OR TRUNCATE ON hub_rental_deposits FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();
-- Prevent operational restricted roles from confirming or occupying a rental
-- with policy-required deposit not actually reserved on the renter's wallet.
CREATE FUNCTION hub_deposit_rental_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF (OLD.status,NEW.status) IN (('held','confirmed'),('confirmed','occupied')) AND EXISTS(SELECT 1 FROM hub_rental_deposit_policies p WHERE p.rate_draft_id=NEW.rate_draft_id AND p.custody_id=NEW.custody_id AND p.resource_id=NEW.resource_id)
 AND NOT EXISTS(SELECT 1 FROM hub_rental_deposits d JOIN oxsteed_credit_reservations r ON r.id=d.credit_reservation_id JOIN oxsteed_credit_accounts a ON a.id=r.account_id
 WHERE d.reservation_id=NEW.id AND d.state='held' AND d.payer_user_id=NEW.actor_id AND r.status='active' AND r.reservation_type='hub_rental_deposit'
 AND r.reference_type='hub_rental_deposit' AND r.reference_id=d.reservation_id::text||':'||d.partner_id::text||':'||d.agreement_id::text AND r.amount_cents=d.amount_minor AND a.account_type='customer_wallet' AND a.customer_id=d.payer_user_id AND a.currency_code='HTG')
 THEN RAISE EXCEPTION 'Hub rental requires exact reserved refundable deposit' USING ERRCODE='23514';END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER hub_deposit_rental_guard BEFORE UPDATE OF status ON wms_capacity_reservations FOR EACH ROW EXECUTE FUNCTION hub_deposit_rental_guard();

-- Prevent generic reservation release methods from bypassing an unresolved
-- deposit claim. Canonical helper still changes reserved_cents under lock.
CREATE FUNCTION hub_deposit_credit_reserve_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF OLD.reference_type='hub_rental_deposit' OR OLD.reservation_type='hub_rental_deposit' THEN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Immutable Hub deposit reserve' USING ERRCODE='23514';END IF;
  IF (to_jsonb(OLD)-ARRAY['status','released_at','released_reason'])<>(to_jsonb(NEW)-ARRAY['status','released_at','released_reason'])
  OR OLD.status<>'active' OR NEW.status<>'released'
  OR NOT EXISTS(SELECT 1 FROM hub_rental_deposits d WHERE d.credit_reservation_id=OLD.id AND d.state IN ('releasing','settling'))
  THEN RAISE EXCEPTION 'Hub deposit release requires specific resolution' USING ERRCODE='23514';END IF;
 END IF;
 RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER hub_deposit_credit_reserve_guard BEFORE UPDATE OR DELETE ON oxsteed_credit_reservations FOR EACH ROW EXECUTE FUNCTION hub_deposit_credit_reserve_guard();

-- Commit-time proof: no transient state or orphan reserve may survive.
CREATE FUNCTION hub_deposit_commit_proof() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE d hub_rental_deposits%ROWTYPE; rid uuid;
BEGIN
 IF TG_TABLE_NAME='hub_rental_deposits' THEN rid:=NEW.credit_reservation_id;
 ELSE
  IF NEW.reference_type<>'hub_rental_deposit' AND NEW.reservation_type<>'hub_rental_deposit' THEN RETURN NULL;END IF;
  rid:=NEW.id;
 END IF;
 SELECT * INTO d FROM hub_rental_deposits WHERE credit_reservation_id=rid;
 IF NOT FOUND OR d.state IN ('releasing','settling') OR NOT EXISTS(SELECT 1 FROM oxsteed_credit_reservations r
 JOIN oxsteed_credit_accounts a ON a.id=r.account_id WHERE r.id=rid AND r.reservation_type='hub_rental_deposit'
 AND r.reference_type='hub_rental_deposit' AND r.reference_id=d.reservation_id::text||':'||d.partner_id::text||':'||d.agreement_id::text AND r.amount_cents=d.amount_minor
 AND a.account_type='customer_wallet' AND a.customer_id=d.payer_user_id AND a.currency_code='HTG'
 AND r.status=CASE WHEN d.state IN ('refunded','settled') THEN 'released' ELSE 'active' END)
 THEN RAISE EXCEPTION 'Hub deposit reserve proof incomplete' USING ERRCODE='23514'; END IF;
 IF d.state='settled' AND NOT EXISTS(SELECT 1 FROM oxsteed_credit_transactions t JOIN oxsteed_credit_reservations r ON r.id=rid
 JOIN credit_participants p ON p.partner_id=t.partner_id AND p.participant_type='rental_seller' AND p.business_id=d.operator_business_id
 WHERE t.id=d.deduction_transaction_id AND t.status='posted' AND t.transaction_type='purchase' AND t.reference_type='hub_rental_deposit_deduction'
 AND t.reference_id=d.reservation_id::text AND t.currency_code='HTG' AND t.amount_cents=d.approved_minor AND t.debit_account_id=r.account_id
 AND t.actor_type='admin' AND t.actor_user_id=d.settled_by AND t.partner_id=d.partner_id AND t.agreement_id=d.agreement_id AND p.id=d.participant_id)
 THEN RAISE EXCEPTION 'Hub deposit deduction journal proof incomplete' USING ERRCODE='23514';END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER hub_deposit_commit_proof AFTER INSERT OR UPDATE ON hub_rental_deposits DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION hub_deposit_commit_proof();
CREATE CONSTRAINT TRIGGER hub_deposit_reserve_commit_proof AFTER INSERT OR UPDATE ON oxsteed_credit_reservations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION hub_deposit_commit_proof();
REVOKE ALL ON FUNCTION hub_deposit_policy_guard(),hub_deposit_rental_policy_lock(),hub_deposit_state_guard(),hub_deposit_rental_guard(),hub_deposit_credit_reserve_guard(),hub_deposit_commit_proof() FROM PUBLIC;
-- Exact scoped quote on the restricted connection (no cross-pool lock
-- acquisition). The shared lock serializes policy creation vs acceptance.
CREATE FUNCTION hub_rental_deposit_terms(site uuid,rate uuid,resource uuid,actor uuid) RETURNS text
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE amount bigint;
BEGIN
 IF NOT hub_ops_lock_site(site,actor,'merchant') THEN RAISE EXCEPTION 'Hub rental deposit terms unavailable' USING ERRCODE='42501';END IF;
 PERFORM 1 FROM wms_capacity_rate_terms t WHERE t.draft_id=rate AND t.custody_id=site AND t.resource_id=resource FOR SHARE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM wms_approved_capacity_rates t WHERE t.draft_id=rate AND t.custody_id=site AND t.resource_id=resource AND t.currency='HTG') THEN
 RAISE EXCEPTION 'Hub rental deposit terms unavailable' USING ERRCODE='23514';END IF;
 SELECT p.deposit_minor INTO amount FROM hub_rental_deposit_policies p WHERE p.rate_draft_id=rate AND p.custody_id=site AND p.resource_id=resource;
 RETURN coalesce(amount,0)::text;
END $$;
REVOKE ALL ON FUNCTION hub_rental_deposit_terms(uuid,uuid,uuid,uuid) FROM PUBLIC;
