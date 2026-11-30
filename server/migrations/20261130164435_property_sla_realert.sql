-- D-515 (approved-decisions batch): manual re-alert markers for SLA breaches.
-- A manager can re-alert an already-alerted breach from the console; the
-- re-alert never clears sla_alerted_at, so the once-per-breach job rule is
-- untouched. sla_realerted_at stamps the last manual re-alert and
-- sla_realert_count counts them, so the console can show what was done.
-- Additive, idempotent: safe to run twice.
ALTER TABLE property_maintenance_requests ADD COLUMN IF NOT EXISTS sla_realerted_at TIMESTAMPTZ;
ALTER TABLE property_maintenance_requests ADD COLUMN IF NOT EXISTS sla_realert_count INT NOT NULL DEFAULT 0;
