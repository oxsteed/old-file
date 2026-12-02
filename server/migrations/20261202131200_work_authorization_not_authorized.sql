-- Dec 1 audit batch (B15, D-1145): career_applications.work_authorization_status
-- was inferred from the two booleans as authorized && !needs_sponsorship ?
-- 'local_authorized' : 'visa_sponsorship', which mislabelled "not authorized
-- and not asking for sponsorship" as needing a visa. The honest value for
-- that combination is 'not_authorized'. The CHECK gains the fourth value
-- and existing mislabelled rows are corrected from the booleans, which stay
-- the source of truth.
ALTER TABLE career_applications DROP CONSTRAINT IF EXISTS career_applications_work_authorization_status_check;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'career_applications'::regclass
       AND conname = 'career_applications_work_authorization_status_check'
  ) THEN
    ALTER TABLE career_applications ADD CONSTRAINT career_applications_work_authorization_status_check
      CHECK (work_authorization_status IN ('local_authorized', 'visa_sponsorship', 'any', 'not_authorized'));
  END IF;
END $$;
UPDATE career_applications
   SET work_authorization_status = 'not_authorized'
 WHERE authorized_to_work = FALSE AND needs_sponsorship = FALSE
   AND work_authorization_status = 'visa_sponsorship';
