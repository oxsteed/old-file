-- G16-A26: one open revision request per submission thread, enforced.
UPDATE learner_practice_revision_requests r
   SET status = 'superseded', resolved_at = NOW()
 WHERE r.status = 'open'
   AND EXISTS (SELECT 1 FROM learner_practice_revision_requests o
                WHERE o.submission_id = r.submission_id AND o.status = 'open'
                  AND (o.created_at, o.id) < (r.created_at, r.id));
CREATE UNIQUE INDEX IF NOT EXISTS uq_learner_revision_one_open
  ON learner_practice_revision_requests (submission_id) WHERE status = 'open';
