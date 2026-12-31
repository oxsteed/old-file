-- Source-only additive bridge candidate; NOT in the active migration chain.
-- PostgreSQL 16: a stored generated column computes the *exact* prior phone
-- shape predicate without issuing UPDATE or invoking any users write trigger.
-- This requires an ACCESS EXCLUSIVE lock/table rewrite; rehearse and deploy
-- only under a separately controlled schema release. Fail if column exists.
ALTER TABLE public.users ADD COLUMN contact_phone_us_shape boolean
  GENERATED ALWAYS AS (
    regexp_replace(COALESCE(phone, ''), '[^0-9+]', '', 'g') ~ '^\+1[0-9]{10}$'
  ) STORED;
-- No strict writer may explicitly write this generated column. At a later,
-- separate controlled writer/metadata transition, DROP EXPRESSION retains
-- the stored values and must be accompanied by verified successor trigger
-- guards and all canonical writer compatibility. Do NOT drop phone here.
