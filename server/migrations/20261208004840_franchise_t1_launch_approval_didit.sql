-- Franchise Tier 1 (FRA-01 / FRA-02 / FRA-03, decisions D-1621..D-1627).
--
-- FRA-01: a franchise launch is maker-checker. The launch request (maker)
-- and the launch completion (checker) are recorded on the application so
-- either launch endpoint (PATCH status=launched, POST activate-store) can
-- record the request and the other can complete it. The request is voided
-- when the assigned owner changes, because the maker approved a launch
-- for a different operator.
-- FRA-02: the franchise.operate grant requires a completed Didit check;
-- nothing here stores identity, it only stores the launch approval.
-- FRA-03: failed territory-royalty accruals must re-drive with the same
-- country that scoped the original match, so the outbox carries it.
-- Additive only; safe to run twice.

ALTER TABLE franchise_applications
  ADD COLUMN IF NOT EXISTS launch_requested_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS launch_requested_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS launch_approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS launch_approved_at TIMESTAMPTZ;

ALTER TABLE franchise_royalty_failures
  ADD COLUMN IF NOT EXISTS country VARCHAR(2);
