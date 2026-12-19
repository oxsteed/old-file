-- Stripe webhook acknowledge-fast async inbox.
--
-- webhook_event_receipts becomes the durable inbox: a signature-verified
-- Stripe event is persisted as 'pending' and acknowledged immediately, then
-- a worker re-fetches the event from Stripe (never a stored payload) and
-- runs the existing verified-event handler. Failed attempts carry
-- next_attempt_at for internal retry with backoff; exhausted attempts move
-- to 'dead_letter' for operator replay/resolve in the admin receipts page.
-- destination records which signed endpoint accepted the event so the
-- worker/replay cannot cross platform and connected-account sources.

ALTER TABLE webhook_event_receipts
  ADD COLUMN IF NOT EXISTS destination TEXT,
  ADD COLUMN IF NOT EXISTS next_attempt_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS dead_letter_at TIMESTAMPTZ;

-- Existing Stripe receipts predate the inbox: derive their destination from
-- the connected account, and make already-failed rows due for the internal
-- retry worker instead of waiting on a provider redelivery that may never
-- come (Stripe stops retrying after its own schedule).
UPDATE webhook_event_receipts
   SET destination = CASE WHEN account_id IS NOT NULL THEN 'connect' ELSE 'platform' END
 WHERE provider = 'stripe' AND destination IS NULL;

UPDATE webhook_event_receipts
   SET next_attempt_at = NOW()
 WHERE provider = 'stripe' AND status = 'failed' AND next_attempt_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_webhook_event_receipts_stripe_inbox_due
  ON webhook_event_receipts (next_attempt_at, event_created, first_seen_at)
  WHERE provider = 'stripe' AND status IN ('pending', 'failed');
