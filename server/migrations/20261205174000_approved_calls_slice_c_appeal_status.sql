-- Approved-calls batch, slice C follow-up (D-1304): the 'appeal_pending'
-- dispute status.
--
-- Migration 804 added disputes_status_check with the live vocabulary
-- ('open', 'under_review', 'in_progress', 'resolved', 'closed'). The
-- slice C migration's header claimed disputes has no status CHECK; that
-- was wrong, and submitAppeal's UPDATE to 'appeal_pending' fails the
-- check (caught by approvedCallsSliceCDisputes.db.test.js). This
-- migration widens the check to include 'appeal_pending'. It does not
-- touch migration 804 or the slice C migration (both applied and
-- byte-immutable); it only drops and re-adds this one constraint.
-- The guard is scoped to the disputes table (conrelid), per the
-- contributor guide: an unscoped conname guard would see a same-named
-- constraint in another schema and silently skip the change.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'disputes_status_check'
      AND conrelid = 'disputes'::regclass
  ) THEN
    ALTER TABLE disputes DROP CONSTRAINT disputes_status_check;
  END IF;
  ALTER TABLE disputes
    ADD CONSTRAINT disputes_status_check
    CHECK (status IN ('open', 'under_review', 'in_progress', 'resolved', 'closed', 'appeal_pending'));
END $$;
