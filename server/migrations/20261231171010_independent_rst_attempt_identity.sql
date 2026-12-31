-- Idempotent conversation shares and training submissions use operation
-- identity rather than storing/reissuing plaintext capability tokens.
ALTER TABLE shared_carts ADD COLUMN IF NOT EXISTS conversation_operation_digest CHAR(64);
ALTER TABLE shared_carts ADD COLUMN IF NOT EXISTS conversation_payload_digest CHAR(64);
CREATE UNIQUE INDEX IF NOT EXISTS shared_carts_conversation_operation_unique
  ON shared_carts(shared_by, conversation_operation_digest) WHERE conversation_operation_digest IS NOT NULL;
ALTER TABLE restaurant_training_assignments ADD COLUMN IF NOT EXISTS current_attempt_id UUID;
ALTER TABLE restaurant_training_completions ADD COLUMN IF NOT EXISTS client_attempt_id UUID;
CREATE UNIQUE INDEX IF NOT EXISTS restaurant_training_completion_attempt_unique
  ON restaurant_training_completions(assignment_id, client_attempt_id) WHERE client_attempt_id IS NOT NULL;
