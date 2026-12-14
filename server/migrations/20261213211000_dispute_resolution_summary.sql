-- G18R2-A3 (2026-12-13 fix loop): party-facing dispute resolution
-- summary. admin_notes stays private to dispute admins; this column is
-- the decision reasoning both parties may read, written at resolve
-- time. Nullable: disputes resolved before this column existed, and
-- legacy API callers that omit it, simply have no summary to show.
-- Additive and idempotent.

ALTER TABLE disputes
  ADD COLUMN IF NOT EXISTS resolution_summary TEXT;
