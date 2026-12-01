-- Group 16 Slice 8f (826-830, D-975..D-979): Find opportunities.
--
-- Verify-first: the opportunity source already exists — career_openings
-- through the public listing (status open, moderation ok, not internal,
-- inside its open window; openings.listPublic). What does not exist:
-- a learner-side readiness match, stored location filters, a
-- prerequisite gap read, a learner shortlist, or apply-later
-- reminders. The careers side already has a transparent worker-side
-- match (services/careers/matching.js jobsForYou, spec section 10.3)
-- driven by career_profiles and shared profile facts; the learner
-- side has different facts (verified skills from decided assessments,
-- completed guides, baseline levels, goal category, preferred
-- language, city/state/country on users), so this slice derives its
-- own match from those facts instead of reusing the careers profile
-- (a learner has no career_profile row and must not be forced to
-- create one to see opportunities). Nothing here moves money:
-- finding, shortlisting, and reminding are free, and no payment,
-- payout, or rail is consulted on any path. No notice type is
-- registered: reminders are in-app records (D-979) and no delivery
-- path exists for learner reminders; a sender for opportunity
-- notices is a sibling gap.
--
-- D-975 (826): the readiness match is computed, never stored — the
-- score derives live from stored learner facts each time the list
-- is read, so a new verification or completion changes the match at
-- once. No match table is added.
-- D-976 (827): location filters are one stored row per learner
-- (learner_opportunity_filters: country code, region, city,
-- workplace types). City and region filter in memory after the
-- public listing, because the public listing has no city/region
-- text filter; no radius is offered, because the learner record
-- holds city/state/country text, not a postal code.
-- D-977 (828): prerequisite gaps are derived live per opening from
-- the same stored facts as the match. No gap table is added.
-- D-978 (829): a shortlist is one row per learner and opening
-- (learner_opportunity_shortlist). Only an open opening can be
-- added; a shortlisted opening that later closes stays on the list
-- flagged closed by derivation, never deleted.
-- D-979 (830): an apply-later reminder is an in-app record
-- (learner_opportunity_reminders: opening, remind_at, optional
-- note, status pending/done/dismissed). One open reminder per
-- learner and opening. Due reminders surface in Learn; nothing is
-- sent anywhere.

CREATE TABLE IF NOT EXISTS learner_opportunity_filters (
  learner_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  country_code CHAR(2),
  region TEXT
    CHECK (region IS NULL OR char_length(btrim(region)) BETWEEN 1 AND 100),
  city TEXT
    CHECK (city IS NULL OR char_length(btrim(city)) BETWEEN 1 AND 100),
  workplace_types TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT learner_opportunity_filters_workplace_check CHECK (
    workplace_types <@ ARRAY['onsite', 'hybrid', 'remote']::TEXT[]
  )
);
CREATE INDEX IF NOT EXISTS idx_learner_opportunity_filters_learner
  ON learner_opportunity_filters (learner_id);

CREATE TABLE IF NOT EXISTS learner_opportunity_shortlist (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  learner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  opening_id BIGINT NOT NULL REFERENCES career_openings(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT learner_opportunity_shortlist_one_per_opening UNIQUE (learner_id, opening_id)
);
CREATE INDEX IF NOT EXISTS idx_learner_opportunity_shortlist_learner
  ON learner_opportunity_shortlist (learner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_learner_opportunity_shortlist_opening
  ON learner_opportunity_shortlist (opening_id);

CREATE TABLE IF NOT EXISTS learner_opportunity_reminders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  learner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  opening_id BIGINT NOT NULL REFERENCES career_openings(id) ON DELETE CASCADE,
  remind_at TIMESTAMPTZ NOT NULL,
  note TEXT
    CHECK (note IS NULL OR char_length(btrim(note)) BETWEEN 1 AND 500),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'done', 'dismissed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT learner_opportunity_reminders_future_check CHECK (remind_at > created_at)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_learner_opportunity_reminders_one_open
  ON learner_opportunity_reminders (learner_id, opening_id)
  WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_learner_opportunity_reminders_learner
  ON learner_opportunity_reminders (learner_id, remind_at ASC);
CREATE INDEX IF NOT EXISTS idx_learner_opportunity_reminders_opening
  ON learner_opportunity_reminders (opening_id);
