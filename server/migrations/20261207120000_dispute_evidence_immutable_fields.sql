-- Review fix (dispute evidence immutability): the finalized-row comparison in
-- 20261205163200 left created_at and dispute_id out of the immutable set.
-- created_at is part of the stored content_hash input, so changing it on a
-- finalized row made the hash no longer verify the row, and dispute_id would
-- let finalized evidence be moved to another dispute. Both are now compared
-- along with the other evidentiary fields. Replaces the function without
-- editing the earlier migration.
CREATE OR REPLACE FUNCTION hash_dispute_evidence()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF COALESCE(NEW.is_final, FALSE) THEN
      NEW.content_hash := encode(
        digest(
          COALESCE(NEW.content, '') || COALESCE(NEW.file_url, '') || COALESCE(NEW.created_at::TEXT, ''),
          'sha256'
        ),
        'hex'
      );
      NEW.submitted_at := NOW();
    END IF;
    RETURN NEW;
  END IF;

  IF NOT COALESCE(OLD.is_final, FALSE) AND NOT COALESCE(NEW.is_final, FALSE) THEN
    RETURN NEW;
  END IF;

  IF COALESCE(NEW.is_final, FALSE) AND NOT COALESCE(OLD.is_final, FALSE) THEN
    NEW.content_hash := encode(
      digest(
        COALESCE(NEW.content, '') || COALESCE(NEW.file_url, '') || COALESCE(NEW.created_at::TEXT, ''),
        'sha256'
      ),
      'hex'
    );
    NEW.submitted_at := NOW();
    RETURN NEW;
  END IF;

  -- Finalized row: only a visibility change is allowed, and only when
  -- every evidentiary field is untouched.
  IF COALESCE(OLD.is_final, FALSE) AND COALESCE(NEW.is_final, FALSE)
     AND OLD.content IS NOT DISTINCT FROM NEW.content
     AND OLD.file_url IS NOT DISTINCT FROM NEW.file_url
     AND OLD.file_name IS NOT DISTINCT FROM NEW.file_name
     AND OLD.type IS NOT DISTINCT FROM NEW.type
     AND OLD.submitted_by IS NOT DISTINCT FROM NEW.submitted_by
     AND OLD.submitter_role IS NOT DISTINCT FROM NEW.submitter_role
     AND OLD.client_request_id IS NOT DISTINCT FROM NEW.client_request_id
     AND OLD.submission_part IS NOT DISTINCT FROM NEW.submission_part
     AND OLD.dispute_id IS NOT DISTINCT FROM NEW.dispute_id
     AND OLD.created_at IS NOT DISTINCT FROM NEW.created_at
     AND OLD.content_hash IS NOT DISTINCT FROM NEW.content_hash
     AND OLD.submitted_at IS NOT DISTINCT FROM NEW.submitted_at THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Dispute evidence is immutable after finalization';
END;
$$ LANGUAGE plpgsql;
