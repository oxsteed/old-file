-- SWEEP2-1 (2026-12-11 audit fix): the support queue close stamped its
-- evidence (resolution summary, money reference, root cause) onto the
-- ticket metadata in a follow-up write whose failure was swallowed, so
-- a failed stamp silently lost the root cause after the ticket had
-- already closed. The stamp now rides inside the status transition
-- transaction, and the closure event carries the root cause too, so
-- the audit trail holds it even if the ticket metadata is later
-- edited. Additive and idempotent.
ALTER TABLE queue_closure_events
  ADD COLUMN IF NOT EXISTS root_cause TEXT;
