-- Do not enable retention or backfill messages. Serialize new/reopened
-- holds against reviewed policy redaction, including older application
-- writers that update a resolved request without changing its foreign key.
CREATE FUNCTION delivery_retention_lock_document_hold() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  PERFORM id FROM legal_documents WHERE id IN (NEW.document_id,
    CASE WHEN TG_OP='UPDATE' THEN OLD.document_id ELSE NULL END)
    ORDER BY id FOR UPDATE;
  RETURN NEW;
END $$;
CREATE TRIGGER delivery_retention_document_hold_lock
 BEFORE INSERT OR UPDATE OF document_id,held_until ON legal_compliance_holds
 FOR EACH ROW EXECUTE FUNCTION delivery_retention_lock_document_hold();

CREATE FUNCTION delivery_retention_lock_job_hold() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  PERFORM id FROM delivery_jobs WHERE id IN (NEW.delivery_job_id,
    CASE WHEN TG_OP='UPDATE' THEN OLD.delivery_job_id ELSE NULL END)
    ORDER BY id FOR KEY SHARE;
  RETURN NEW;
END $$;
CREATE TRIGGER delivery_retention_issue_hold_lock
 BEFORE INSERT OR UPDATE OF delivery_job_id,status ON delivery_issues
 FOR EACH ROW EXECUTE FUNCTION delivery_retention_lock_job_hold();
CREATE TRIGGER delivery_retention_driver_dispute_hold_lock
 BEFORE INSERT OR UPDATE OF delivery_job_id,status ON delivery_driver_disputes
 FOR EACH ROW EXECUTE FUNCTION delivery_retention_lock_job_hold();

CREATE FUNCTION delivery_retention_lock_subject_hold() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  PERFORM id FROM users WHERE id IN (NEW.user_id,
    CASE WHEN TG_OP='UPDATE' THEN OLD.user_id ELSE NULL END)
    ORDER BY id FOR KEY SHARE;
  RETURN NEW;
END $$;
CREATE TRIGGER delivery_retention_access_hold_lock
 BEFORE INSERT OR UPDATE OF user_id,status ON ccpa_data_requests
 FOR EACH ROW EXECUTE FUNCTION delivery_retention_lock_subject_hold();
CREATE TRIGGER delivery_retention_erasure_hold_lock
 BEFORE INSERT OR UPDATE OF user_id,status ON privacy_erasure_requests
 FOR EACH ROW EXECUTE FUNCTION delivery_retention_lock_subject_hold();

-- The existing immutable binding and retention-policy triggers remain.
-- A stale/older image may not silently redact a retained body by omitting
-- the retention tombstone. The independent canonical sender erasure
-- trigger is still allowed once the sender is actually pseudonymized.
CREATE FUNCTION delivery_retention_disposition_fence() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE subject_count integer;
BEGIN
  IF OLD.body_encrypted IS NULL OR NEW.body_encrypted IS NOT NULL THEN RETURN NEW; END IF;
  IF NEW.retention_erased_at IS NULL THEN
    IF NOT EXISTS(SELECT 1 FROM users u WHERE u.id=OLD.sender_user_id
       AND u.pseudonymized_at IS NOT NULL AND u.deleted_at IS NOT NULL) THEN
      RAISE EXCEPTION 'Delivery message requires authorized sender erasure or reviewed retention' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  -- This is an accidental-writer fence, not a privilege boundary for a
  -- database administrator. Only the reviewed opt-in worker sets it;
  -- the authoritative document, scope and holds are independently checked.
  IF current_setting('transaction_isolation') <> 'read committed'
     OR current_setting('oxsteed.delivery_assignment_retention_scope',true) IS DISTINCT FROM
       (OLD.retention_document_id::text||':'||OLD.retention_document_version::text||':'||OLD.retention_days::text)
     OR OLD.retention_document_id IS NULL THEN
    RAISE EXCEPTION 'Reviewed delivery retention worker scope required' USING ERRCODE='23514';
  END IF;
  PERFORM id FROM delivery_jobs WHERE id=OLD.delivery_job_id FOR UPDATE NOWAIT;
  PERFORM id FROM users WHERE id IN (OLD.customer_user_id,OLD.driver_user_id)
    ORDER BY id FOR UPDATE NOWAIT;
  GET DIAGNOSTICS subject_count=ROW_COUNT;
  IF subject_count<>2 THEN RAISE EXCEPTION 'Delivery retention subject scope unavailable' USING ERRCODE='23514'; END IF;
  PERFORM id FROM legal_documents WHERE id=OLD.retention_document_id FOR UPDATE NOWAIT;
  PERFORM document_id FROM legal_document_versions WHERE document_id=OLD.retention_document_id
    AND version_number=OLD.retention_document_version FOR SHARE NOWAIT;
  -- Separate queries after locks observe a concurrently committed hold
  -- under READ COMMITTED, rather than the earlier candidate snapshot.
  IF NOT EXISTS(SELECT 1 FROM delivery_jobs j JOIN delivery_assignment_reservations r ON r.delivery_job_id=j.id
    JOIN legal_documents d ON d.id=OLD.retention_document_id
    JOIN legal_document_versions v ON v.document_id=d.id AND v.version_number=d.current_version
    WHERE j.id=OLD.delivery_job_id AND r.id=OLD.reservation_id AND r.status='completed'
      AND j.status='delivered' AND j.customer_user_id=OLD.customer_user_id AND r.driver_user_id=OLD.driver_user_id
      AND ((j.helper_user_id=OLD.driver_user_id AND j.internal_driver_user_id IS NULL) OR
           (j.internal_driver_user_id=OLD.driver_user_id AND j.helper_user_id IS NULL))
      AND OLD.created_at<=CURRENT_TIMESTAMP-(OLD.retention_days::bigint*86400*interval '1 second')
      AND d.current_version=OLD.retention_document_version AND d.category='data_retention' AND d.status='live' AND v.status='live'
      AND d.created_by IS NOT NULL AND d.reviewed_by IS NOT NULL AND d.reviewed_at IS NOT NULL AND d.published_by IS NOT NULL
      AND d.published_at IS NOT NULL AND v.published_at IS NOT NULL
      AND d.effective_date<=CURRENT_TIMESTAMP AND v.effective_date<=CURRENT_TIMESTAMP AND d.reviewed_by IS DISTINCT FROM d.created_by)
    OR EXISTS(SELECT 1 FROM legal_compliance_holds h WHERE h.document_id=OLD.retention_document_id AND h.held_until>=CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
    OR EXISTS(SELECT 1 FROM delivery_issues i WHERE i.delivery_job_id=OLD.delivery_job_id AND i.status<>'resolved')
    OR EXISTS(SELECT 1 FROM delivery_driver_disputes d WHERE d.delivery_job_id=OLD.delivery_job_id AND d.status<>'resolved')
    OR EXISTS(SELECT 1 FROM ccpa_data_requests q WHERE q.user_id IN(OLD.customer_user_id,OLD.driver_user_id) AND q.status IN('pending','processing','awaiting_user'))
    OR EXISTS(SELECT 1 FROM privacy_erasure_requests e WHERE e.user_id IN(OLD.customer_user_id,OLD.driver_user_id) AND e.status IN('requested','processing','blocked'))
    THEN RAISE EXCEPTION 'Delivery retention held or no longer eligible' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER delivery_assignment_message_retention_scope
 BEFORE UPDATE ON delivery_assignment_messages FOR EACH ROW
 EXECUTE FUNCTION delivery_retention_disposition_fence();

REVOKE ALL ON FUNCTION delivery_retention_lock_document_hold() FROM PUBLIC;
REVOKE ALL ON FUNCTION delivery_retention_lock_job_hold() FROM PUBLIC;
REVOKE ALL ON FUNCTION delivery_retention_lock_subject_hold() FROM PUBLIC;
REVOKE ALL ON FUNCTION delivery_retention_disposition_fence() FROM PUBLIC;
