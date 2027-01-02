-- A delivery text exchange is a distinct, exact assignment scope.
-- No generic conversation, legacy plaintext column, or public tracking data.
CREATE TABLE delivery_assignment_messages (
  id UUID PRIMARY KEY,
  delivery_job_id BIGINT NOT NULL REFERENCES delivery_jobs(id) ON DELETE CASCADE,
  reservation_id BIGINT NOT NULL REFERENCES delivery_assignment_reservations(id) ON DELETE CASCADE,
  customer_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  driver_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sender_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_message_id UUID NOT NULL,
  body_encrypted TEXT,
  binding_context TEXT GENERATED ALWAYS AS
    (id::text || ':' || delivery_job_id::text || ':' || reservation_id::text || ':' ||
     customer_user_id::text || ':' || driver_user_id::text || ':' || sender_user_id::text || ':' || client_message_id::text) STORED,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  erased_at TIMESTAMPTZ,
  CHECK (customer_user_id <> driver_user_id),
  CHECK (sender_user_id IN (customer_user_id,driver_user_id)),
  CHECK ((body_encrypted IS NOT NULL AND erased_at IS NULL AND body_encrypted LIKE 'v2.%'
          AND octet_length(body_encrypted) <= 23000)
      OR (body_encrypted IS NULL AND erased_at IS NOT NULL)),
  UNIQUE (reservation_id,sender_user_id,client_message_id)
);
CREATE INDEX delivery_assignment_messages_page ON delivery_assignment_messages(reservation_id,created_at DESC,id DESC);
CREATE INDEX delivery_assignment_messages_sender ON delivery_assignment_messages(sender_user_id);

-- Protect the binding's identity and monotonic erasure while allowing the
-- registered rotation worker to replace ciphertext on the same row.
CREATE FUNCTION delivery_assignment_message_binding_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' THEN
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.delivery_job_id IS DISTINCT FROM OLD.delivery_job_id
       OR NEW.reservation_id IS DISTINCT FROM OLD.reservation_id
       OR NEW.customer_user_id IS DISTINCT FROM OLD.customer_user_id
       OR NEW.driver_user_id IS DISTINCT FROM OLD.driver_user_id
       OR NEW.sender_user_id IS DISTINCT FROM OLD.sender_user_id
       OR NEW.client_message_id IS DISTINCT FROM OLD.client_message_id
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR (OLD.erased_at IS NOT NULL AND (NEW.erased_at IS DISTINCT FROM OLD.erased_at OR NEW.body_encrypted IS NOT NULL)) THEN
      RAISE EXCEPTION 'Delivery message binding is immutable' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM delivery_jobs j
    JOIN delivery_assignment_reservations r ON r.delivery_job_id=j.id
    WHERE j.id=NEW.delivery_job_id AND r.id=NEW.reservation_id AND r.status='active'
      AND j.customer_user_id=NEW.customer_user_id AND r.driver_user_id=NEW.driver_user_id
      AND ((j.helper_user_id=NEW.driver_user_id AND j.internal_driver_user_id IS NULL)
        OR (j.internal_driver_user_id=NEW.driver_user_id AND j.helper_user_id IS NULL))
      AND j.status IN ('assigned','picked_up','in_transit','failed')
      AND EXISTS(SELECT 1 FROM users u WHERE u.id=NEW.customer_user_id AND u.is_active AND u.deleted_at IS NULL AND u.pseudonymized_at IS NULL AND u.deletion_finalized_at IS NULL)
      AND EXISTS(SELECT 1 FROM users u WHERE u.id=NEW.driver_user_id AND u.is_active AND u.deleted_at IS NULL AND u.pseudonymized_at IS NULL AND u.deletion_finalized_at IS NULL)
      AND NOT EXISTS(SELECT 1 FROM user_blocks b WHERE (b.blocker_id=NEW.customer_user_id AND b.blocked_id=NEW.driver_user_id) OR (b.blocker_id=NEW.driver_user_id AND b.blocked_id=NEW.customer_user_id))
      FOR UPDATE OF j
  ) THEN RAISE EXCEPTION 'Current delivery assignment required' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER delivery_assignment_message_binding
  BEFORE INSERT OR UPDATE ON delivery_assignment_messages FOR EACH ROW
  EXECUTE FUNCTION delivery_assignment_message_binding_guard();

-- Same canonical sender erasure disposition as ordinary messages. The
-- database hook also covers rolling rollback to an older image which
-- pseudonymizes the sender but has no writer for this new relation.
-- Reversible soft-deletion alone is not erasure.
CREATE FUNCTION erase_delivery_assignment_message_bodies() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.pseudonymized_at IS NOT NULL AND NEW.deleted_at IS NOT NULL
      AND (OLD.pseudonymized_at IS NULL OR OLD.deleted_at IS NULL) THEN
    UPDATE delivery_assignment_messages
       SET body_encrypted=NULL,erased_at=clock_timestamp()
     WHERE sender_user_id=NEW.id AND body_encrypted IS NOT NULL;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER user_erase_delivery_assignment_messages
  AFTER UPDATE OF pseudonymized_at,deleted_at ON users FOR EACH ROW
  EXECUTE FUNCTION erase_delivery_assignment_message_bodies();
