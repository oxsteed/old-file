-- No backfill: legacy and rollback-image messages remain unpinned and
-- eligible for explicit rights reconciliation, never automatic retention.
ALTER TABLE delivery_assignment_messages
  ADD COLUMN retention_document_id UUID REFERENCES legal_documents(id) ON DELETE RESTRICT,
  ADD COLUMN retention_document_version INTEGER,
  ADD COLUMN retention_days INTEGER,
  ADD COLUMN retention_erased_at TIMESTAMPTZ,
  ADD CONSTRAINT delivery_assignment_message_retention_pin CHECK
    ((retention_document_id IS NULL AND retention_document_version IS NULL AND retention_days IS NULL)
      OR (retention_document_id IS NOT NULL AND retention_document_version IS NOT NULL
          AND retention_document_version > 0 AND retention_days IS NOT NULL AND retention_days BETWEEN 1 AND 3650)),
  ADD CONSTRAINT delivery_assignment_message_retention_erasure CHECK
    (retention_erased_at IS NULL OR (retention_document_id IS NOT NULL AND erased_at IS NOT NULL
      AND retention_erased_at=erased_at AND body_encrypted IS NULL));
CREATE INDEX delivery_assignment_message_retention_due ON delivery_assignment_messages
  (retention_document_id,retention_document_version,retention_days,created_at)
  WHERE body_encrypted IS NOT NULL AND retention_document_id IS NOT NULL;

CREATE FUNCTION delivery_assignment_message_retention_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' THEN
    IF NEW.retention_document_id IS DISTINCT FROM OLD.retention_document_id
       OR NEW.retention_document_version IS DISTINCT FROM OLD.retention_document_version
       OR NEW.retention_days IS DISTINCT FROM OLD.retention_days
       OR (OLD.retention_erased_at IS NOT NULL AND NEW.retention_erased_at IS DISTINCT FROM OLD.retention_erased_at) THEN
      RAISE EXCEPTION 'Delivery retention pin is immutable' USING ERRCODE='23514';
    END IF;
    IF OLD.retention_erased_at IS NULL AND NEW.retention_erased_at IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM delivery_jobs j JOIN delivery_assignment_reservations r ON r.delivery_job_id=j.id
      JOIN legal_documents d ON d.id=OLD.retention_document_id
      JOIN legal_document_versions v ON v.document_id=d.id AND v.version_number=d.current_version
      WHERE j.id=OLD.delivery_job_id AND r.id=OLD.reservation_id AND r.driver_user_id=OLD.driver_user_id
        AND j.customer_user_id=OLD.customer_user_id AND j.status='delivered' AND r.status='completed'
        AND ((j.helper_user_id=OLD.driver_user_id AND j.internal_driver_user_id IS NULL) OR (j.internal_driver_user_id=OLD.driver_user_id AND j.helper_user_id IS NULL))
        AND OLD.created_at <= CURRENT_TIMESTAMP-(OLD.retention_days::bigint * 86400 * interval '1 second')
        AND d.current_version=OLD.retention_document_version AND d.category='data_retention' AND d.status='live' AND v.status='live'
        AND d.created_by IS NOT NULL AND d.reviewed_by IS NOT NULL AND d.reviewed_at IS NOT NULL AND d.published_by IS NOT NULL
        AND d.published_at IS NOT NULL AND v.published_at IS NOT NULL
        AND d.effective_date<=CURRENT_TIMESTAMP AND v.effective_date<=CURRENT_TIMESTAMP
        AND d.reviewed_by IS DISTINCT FROM d.created_by
        AND NOT EXISTS(SELECT 1 FROM delivery_issues i WHERE i.delivery_job_id=j.id AND i.status<>'resolved')
        AND NOT EXISTS(SELECT 1 FROM delivery_driver_disputes x WHERE x.delivery_job_id=j.id AND x.status<>'resolved')
        AND NOT EXISTS(SELECT 1 FROM ccpa_data_requests q WHERE q.user_id IN(OLD.customer_user_id,OLD.driver_user_id) AND q.status IN('pending','processing','awaiting_user'))
        AND NOT EXISTS(SELECT 1 FROM privacy_erasure_requests e WHERE e.user_id IN(OLD.customer_user_id,OLD.driver_user_id) AND e.status IN('requested','processing','blocked'))
    ) THEN RAISE EXCEPTION 'Delivery retention disposition requires exact eligible scope' USING ERRCODE='23514'; END IF;
  ELSIF NEW.retention_document_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM legal_documents d JOIN legal_document_versions v ON v.document_id=d.id AND v.version_number=d.current_version
    WHERE d.id=NEW.retention_document_id AND d.current_version=NEW.retention_document_version
      AND d.category='data_retention' AND d.status='live' AND v.status='live'
      AND d.created_by IS NOT NULL AND d.reviewed_by IS NOT NULL AND d.reviewed_at IS NOT NULL AND d.published_by IS NOT NULL
      AND d.published_at IS NOT NULL AND v.published_at IS NOT NULL
      AND d.effective_date<=CURRENT_TIMESTAMP AND v.effective_date<=CURRENT_TIMESTAMP
      AND d.reviewed_by IS DISTINCT FROM d.created_by
    FOR SHARE OF d,v
  ) THEN
    RAISE EXCEPTION 'Reviewed delivery retention policy required' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER delivery_assignment_message_retention
  BEFORE INSERT OR UPDATE ON delivery_assignment_messages FOR EACH ROW
  EXECUTE FUNCTION delivery_assignment_message_retention_guard();
