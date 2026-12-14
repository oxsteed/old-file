-- G4R2-B1 (D-2127): payout request idempotency. Additive only.
-- main_app_payout_requests had no idempotency key, so a retried or
-- double-submitted withdrawal request inserted a second pending row
-- against the same available balance. The guarded creation path now
-- stores the client key and replays the original row on retry; the
-- partial unique index is the database backstop behind the per-user
-- advisory lock. No processor and no money movement are added here.

ALTER TABLE main_app_payout_requests
  ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(160);

CREATE UNIQUE INDEX IF NOT EXISTS uq_main_app_payout_requests_user_idempotency
  ON main_app_payout_requests (user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
