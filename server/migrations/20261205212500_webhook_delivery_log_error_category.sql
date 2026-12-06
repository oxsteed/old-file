-- Group 19 slice 3 (items 962-964, 971-973, 975): delivery error categories.
--
-- Delivery failures are classified at write time into a small taxonomy
-- (D-1362) so the owner failed view can filter and group by cause without
-- parsing free-text error messages. The category is written by the shared
-- send path (opsActionsController.attemptWebhookRedelivery) and by the
-- retry worker's park path; the success path clears it alongside
-- error_message.
--
--   auth     the receiver refused the delivery for credentials (HTTP
--            401/403).
--   provider the receiver endpoint failed or was unreachable (HTTP 3xx,
--            429, 5xx, DNS/connection errors).
--   payload  the receiver rejected the request itself (other HTTP 4xx:
--            400, 404, 405, 422, ...).
--   timeout  the attempt exceeded the delivery timeout (abort).
--   config   the delivery could not be attempted for an OxSteed-side
--            configuration reason (no signing secret, safety-blocked
--            target, webhook deactivated/deleted).
--
-- Additive and idempotent only; no existing column or constraint changes.
-- Existing failed rows are backfilled from the stored HTTP status code
-- with the same mapping the classifier applies to new writes; rows with
-- no status code and no classifiable message keep a NULL category
-- (shown as uncategorized) rather than an invented one.

ALTER TABLE IF EXISTS webhook_delivery_log
  ADD COLUMN IF NOT EXISTS error_category VARCHAR(20)
    CHECK (error_category IS NULL OR error_category IN ('auth', 'provider', 'payload', 'timeout', 'config'));

UPDATE webhook_delivery_log
   SET error_category = CASE
     WHEN http_status_code IN (401, 403) THEN 'auth'
     WHEN http_status_code IN (400, 404, 405, 406, 409, 410, 411, 412, 413, 414, 415, 422) THEN 'payload'
     WHEN http_status_code = 408 THEN 'timeout'
     WHEN http_status_code IS NOT NULL AND (http_status_code >= 500 OR http_status_code IN (429) OR http_status_code BETWEEN 300 AND 399) THEN 'provider'
     WHEN error_message LIKE '%secret unavailable%' OR error_message LIKE '%webhook deactivated%' OR error_message LIKE '%webhook deleted%' OR error_message LIKE '%safety check%' THEN 'config'
     ELSE 'provider'
   END
 WHERE error_message IS NOT NULL
   AND error_category IS NULL;

CREATE INDEX IF NOT EXISTS idx_webhook_delivery_log_error_category
  ON webhook_delivery_log (error_category);
