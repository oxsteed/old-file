-- An elapsed claim timestamp alone is not customer opportunity. Positive
-- uncontested review requires an exact recipient-scoped canonical notice
-- with recorded read state and a minimum 48h response opportunity. Actual
-- customer dispute is sufficient. Reviewer must also attest independent
-- notice/evidence review at the request boundary; no automated deduction.
CREATE FUNCTION hub_deposit_notice_opportunity_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NEW.state='approved' AND NEW.approved_minor>0 AND NEW.disputed_at IS NULL
 AND NOT EXISTS(SELECT 1 FROM notifications n
 WHERE n.user_id=NEW.payer_user_id AND n.type='hub_rental_deposit_update'
 AND n.delivery_key='hub-deposit:'||encode(digest('claimed:'||NEW.reservation_id::text||':'||NEW.payer_user_id::text,'sha256'),'hex')
 AND n.data->>'event'='claimed' AND n.is_read AND n.read_at>=NEW.claimed_at
 AND n.read_at<=clock_timestamp()-interval '48 hours')
 THEN RAISE EXCEPTION 'Hub deposit customer response opportunity not established' USING ERRCODE='23514';END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER hub_deposit_notice_opportunity_guard BEFORE UPDATE ON hub_rental_deposits
 FOR EACH ROW EXECUTE FUNCTION hub_deposit_notice_opportunity_guard();
REVOKE ALL ON FUNCTION hub_deposit_notice_opportunity_guard() FROM PUBLIC;
