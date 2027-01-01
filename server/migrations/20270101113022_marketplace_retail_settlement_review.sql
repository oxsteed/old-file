-- Evidence review only. No transfer, spendable balance, seller entitlement,
-- provider destination, payout schedule or legal/fee terms are created.
CREATE TABLE marketplace_retail_settlement_reviews (
 id BIGSERIAL PRIMARY KEY,
 suborder_id BIGINT NOT NULL REFERENCES marketplace_suborders(id) ON DELETE RESTRICT,
 evidence_hash CHAR(64) NOT NULL CHECK(evidence_hash ~ '^[a-f0-9]{64}$'),
 currency_code CHAR(3) NOT NULL CHECK(currency_code='USD'),
 observed_merchandise_minor BIGINT NOT NULL CHECK(observed_merchandise_minor>0),
 state TEXT NOT NULL DEFAULT 'pending_review' CHECK(state IN ('pending_review','evidence_confirmed','rejected')),
 created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 decided_at TIMESTAMPTZ,
 UNIQUE(suborder_id,evidence_hash),
 CHECK((state='pending_review')=(decided_at IS NULL))
);
CREATE INDEX idx_marketplace_retail_review_state ON marketplace_retail_settlement_reviews(state,created_at);
CREATE OR REPLACE FUNCTION guard_marketplace_retail_review() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Retail evidence review is immutable' USING ERRCODE='23514'; END IF;
 IF OLD.id IS DISTINCT FROM NEW.id OR OLD.suborder_id IS DISTINCT FROM NEW.suborder_id OR OLD.evidence_hash IS DISTINCT FROM NEW.evidence_hash
  OR OLD.currency_code IS DISTINCT FROM NEW.currency_code OR OLD.observed_merchandise_minor IS DISTINCT FROM NEW.observed_merchandise_minor
  OR OLD.created_at IS DISTINCT FROM NEW.created_at OR OLD.state<>'pending_review'
  OR NEW.state NOT IN ('evidence_confirmed','rejected')
 THEN RAISE EXCEPTION 'Retail evidence review only permits one independent decision' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER marketplace_retail_review_immutable BEFORE UPDATE OR DELETE ON marketplace_retail_settlement_reviews
 FOR EACH ROW EXECUTE FUNCTION guard_marketplace_retail_review();

-- Existing immutable admin audit chain is the actor source; no duplicate
-- personal IDs are copied into the ledger. Deferred because both ledger
-- record and audit must be committed together, not independently.
CREATE OR REPLACE FUNCTION reconcile_marketplace_retail_review_audit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE maker UUID; checker UUID; maker_count BIGINT; checker_count BIGINT;
BEGIN
 SELECT COUNT(*),MIN(admin_id::TEXT)::UUID INTO maker_count,maker FROM admin_audit_log
   WHERE target_type='retail_settlement_review' AND target_bigint=NEW.id AND action='retail_settlement_review_proposed';
 IF maker_count<>1 OR maker IS NULL THEN RAISE EXCEPTION 'Retail evidence review requires audited maker' USING ERRCODE='23514'; END IF;
 IF NEW.state<>'pending_review' THEN
  SELECT COUNT(*),MIN(admin_id::TEXT)::UUID INTO checker_count,checker FROM admin_audit_log
   WHERE target_type='retail_settlement_review' AND target_bigint=NEW.id
     AND action=CASE NEW.state WHEN 'evidence_confirmed' THEN 'retail_settlement_evidence_confirmed' ELSE 'retail_settlement_review_rejected' END;
  IF checker_count<>1 OR checker IS NULL OR maker=checker THEN
   RAISE EXCEPTION 'Retail evidence review requires independent audited checker' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER marketplace_retail_review_audit AFTER INSERT OR UPDATE ON marketplace_retail_settlement_reviews
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION reconcile_marketplace_retail_review_audit();
