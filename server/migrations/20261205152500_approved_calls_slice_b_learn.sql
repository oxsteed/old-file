-- Approved-calls batch, Slice B (Group 16 Learn items 17-26;
-- decisions D-1294..D-1303).
--
-- D-1294 (17, G16-A6): per-guide human translations. learn_guide_translations
-- carries one translated title/intro/steps/skills row per (guide, locale).
-- Nothing is auto-filled: a locale with no row reads as English with
-- translationAvailable false, never as a machine translation.
-- D-1295 (18, G16-A3): reassignment auto-revokes the old mentor's consent.
-- learner_mentor_consents gains revoked_reason so the revocation records
-- why access ended ('mentor_reassigned' / 'program_exit' / 'learner_revoked').
-- D-1296 (19, G16-B5): program exit cancels sessions and revokes mentor
-- access; no schema change (sessions flip to cancelled, consents to
-- revoked, both already modeled). No new table.
-- D-1297 (20, G16-B4): a final application releases the handoff slot.
-- learner_application_handoffs gains released_at; the one-per-opening
-- unique constraint becomes a partial unique index over live rows only
-- (released_at IS NULL), so one LIVE handoff per (learner, opening)
-- still holds in the database while a new row is allowed after release.
-- D-1298 (21, G16-B3): the mentor confirms a mentor check-in.
-- learner_first_assignments gains mentor_checkin_confirmed_by so the
-- record names the mentor who confirmed, not just the timestamp.
-- D-1299 (22, G16-B9): voiding a completion voids the badge it earned.
-- No schema change (skill_badges rows are deleted when their category
-- is no longer fully complete).
-- D-1300 (23, G16-B18): a languages list on the learner record.
-- learner_languages stores every language a learner speaks; the
-- primary row mirrors users.preferred_language.
-- D-1301 (24, G16-A9): admin approval before a mentor profile appears
-- in the directory. learn_mentors gains approval_status; existing rows
-- are backfilled to pending_approval (fail closed: no profile is
-- grandfathered into the directory without an admin approval).
-- D-1302 (25, G16-A10): manual curated skill-goal mapping.
-- learn_skill_goal_mappings maps one skill name to the guides that teach
-- it, maintained by admins; learner_goals gains kind 'skill' (stored in
-- the new skill column) so a skill goal can derive a path from the mapping.
-- D-1303 (26, G16-A12): one file attachment per submission.
-- learner_practice_submissions gains a single attachment slot (key, name,
-- mime, size) plus a moderation state reviewed through the existing
-- Learn submissions admin queue. The storage target is the private
-- 'learn-submissions/' folder (never a public prefix), served only
-- through signed download URLs.

-- ── D-1294: per-guide translations ──────────────────────────────────
CREATE TABLE IF NOT EXISTS learn_guide_translations (
  guide_id TEXT NOT NULL REFERENCES learn_guides(id) ON DELETE CASCADE,
  locale TEXT NOT NULL CHECK (locale IN ('en', 'es', 'fr', 'ht', 'ar')),
  title TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 300),
  intro TEXT CHECK (intro IS NULL OR char_length(intro) <= 4000),
  steps JSONB NOT NULL DEFAULT '[]',
  skills TEXT[] NOT NULL DEFAULT '{}',
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (guide_id, locale)
);
CREATE INDEX IF NOT EXISTS idx_lg_translations_locale
  ON learn_guide_translations (locale);

-- ── D-1300: learner languages list ──────────────────────────────────
CREATE TABLE IF NOT EXISTS learner_languages (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  language TEXT NOT NULL CHECK (language IN ('en', 'es', 'fr', 'ht', 'ar')),
  is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, language)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_learner_languages_one_primary
  ON learner_languages (user_id) WHERE is_primary;

-- ── D-1295: consent revocation reason ───────────────────────────────
ALTER TABLE learner_mentor_consents
  ADD COLUMN IF NOT EXISTS revoked_reason TEXT
    CHECK (revoked_reason IS NULL OR char_length(btrim(revoked_reason)) BETWEEN 1 AND 100);

-- ── D-1301: mentor directory approval ───────────────────────────────
ALTER TABLE learn_mentors
  ADD COLUMN IF NOT EXISTS approval_status TEXT NOT NULL DEFAULT 'pending_approval'
    CHECK (approval_status IN ('pending_approval', 'approved', 'rejected')),
  ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS review_note TEXT
    CHECK (review_note IS NULL OR char_length(btrim(review_note)) <= 500);
CREATE INDEX IF NOT EXISTS idx_learn_mentors_approval
  ON learn_mentors (approval_status, created_at ASC);

-- ── D-1302: curated skill-goal mapping ──────────────────────────────
CREATE TABLE IF NOT EXISTS learn_skill_goal_mappings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  skill TEXT NOT NULL CHECK (char_length(btrim(skill)) BETWEEN 1 AND 200),
  skill_key TEXT NOT NULL UNIQUE CHECK (skill_key = lower(btrim(skill_key))),
  guide_ids TEXT[] NOT NULL DEFAULT '{}',
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_learn_skill_goal_mappings_skill
  ON learn_skill_goal_mappings (skill_key);

-- learner_goals gains kind 'skill' with the skill name in its own column.
ALTER TABLE learner_goals ADD COLUMN IF NOT EXISTS skill TEXT
  CHECK (skill IS NULL OR char_length(btrim(skill)) BETWEEN 1 AND 200);
-- The kind CHECK was created unnamed in migration 20261130014700, so drop
-- whichever CHECK mentions the kind list, then re-add it with 'skill'.
DO $$
DECLARE c RECORD;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'learner_goals'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%kind%IN%'
  LOOP
    EXECUTE 'ALTER TABLE learner_goals DROP CONSTRAINT ' || quote_ident(c.conname);
  END LOOP;
END $$;
ALTER TABLE learner_goals
  DROP CONSTRAINT IF EXISTS learner_goals_kind_check;
ALTER TABLE learner_goals
  ADD CONSTRAINT learner_goals_kind_check
    CHECK (kind IN ('program', 'category', 'skill'));
ALTER TABLE learner_goals
  DROP CONSTRAINT IF EXISTS learner_goals_kind_target_check;
ALTER TABLE learner_goals
  ADD CONSTRAINT learner_goals_kind_target_check CHECK (
    (kind = 'program' AND program_id IS NOT NULL AND category IS NULL AND skill IS NULL)
    OR (kind = 'category' AND category IS NOT NULL AND program_id IS NULL AND skill IS NULL)
    OR (kind = 'skill' AND skill IS NOT NULL AND program_id IS NULL AND category IS NULL)
  );

-- ── D-1303: one file attachment per practice submission ─────────────
ALTER TABLE learner_practice_submissions
  ADD COLUMN IF NOT EXISTS attachment_key TEXT,
  ADD COLUMN IF NOT EXISTS attachment_name TEXT
    CHECK (attachment_name IS NULL OR char_length(attachment_name) BETWEEN 1 AND 255),
  ADD COLUMN IF NOT EXISTS attachment_mime TEXT
    CHECK (attachment_mime IS NULL OR char_length(attachment_mime) BETWEEN 1 AND 100),
  ADD COLUMN IF NOT EXISTS attachment_size INTEGER
    CHECK (attachment_size IS NULL OR attachment_size BETWEEN 1 AND 10485760),
  ADD COLUMN IF NOT EXISTS moderation_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (moderation_status IN ('pending', 'approved', 'rejected')),
  ADD COLUMN IF NOT EXISTS moderation_note TEXT
    CHECK (moderation_note IS NULL OR char_length(btrim(moderation_note)) <= 500),
  ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_learner_practice_moderation
  ON learner_practice_submissions (moderation_status, submitted_at DESC)
  WHERE attachment_key IS NOT NULL;

-- ── D-1297: a final application releases the handoff slot ───────────
ALTER TABLE learner_application_handoffs
  ADD COLUMN IF NOT EXISTS released_at TIMESTAMPTZ;
ALTER TABLE learner_application_handoffs
  DROP CONSTRAINT IF EXISTS learner_application_handoffs_one_per_opening;
CREATE UNIQUE INDEX IF NOT EXISTS idx_learner_handoffs_one_live
  ON learner_application_handoffs (learner_id, opening_id)
  WHERE released_at IS NULL;

-- ── D-1298: who confirmed the mentor check-in ───────────────────────
ALTER TABLE learner_first_assignments
  ADD COLUMN IF NOT EXISTS mentor_checkin_confirmed_by UUID REFERENCES users(id) ON DELETE SET NULL;
