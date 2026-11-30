-- Group 16 Slice 8e (821-825, D-970..D-974): Record experience.
--
-- Verify-first: no verified-skill record, work-sample library,
-- portfolio, selective share, or portfolio link exists anywhere.
-- What exists and is reused: learner_skill_assessments +
-- learner_assessment_decisions (8d, the verified outcome source),
-- learner_practice_submissions (8b, the work itself), learn_mentors
-- + learner_mentor_matches (8c, the audience a share is usually
-- granted to), and the booking status-token precedent (stored random
-- token + expires_at + revoked_at, unknown/expired/revoked all read
-- as the same 404). The helper portfolio (helper_portfolio_requests
-- + helper_gallery) is job-bound and customer-approved — a different
-- shape for a different person — so nothing here reuses it. This
-- migration adds exactly the five missing tables; it seeds nothing,
-- because no portfolio, sample, share, or link facts exist anywhere
-- to seed from. Nothing here moves money: recording and sharing
-- experience is free, and no payment, payout, or rail is consulted
-- on any path. No notice type is registered: the learner reads their
-- records in Learn and the viewer reads a granted share or link; a
-- sender for record/share/link notices is a sibling gap.
--
-- D-970 (821): a verified skill record is derived live from decided
-- assessments (latest decision per skill; verified iff the outcome
-- is proficient or exemplary). No record table is added: an appeal
-- overturn returns the assessment to requested, so a stored row
-- would go stale; derivation clears the record immediately.
-- D-971 (822): a work sample is a learner-curated pointer at one of
-- their own practice submissions (learner_work_samples: learner,
-- submission, title, caption). One sample per submission per
-- learner. The sample renders the submission's live body and link;
-- the submission itself is never copied or moved.
-- D-972 (823): one portfolio per learner (learner_portfolios:
-- title, summary, status draft/published, default draft), with
-- items (learner_portfolio_items: kind work_sample or
-- verified_skill, pointing at a sample or a skill name). A draft is
-- private: only the owner can read it, and shares and links refuse
-- a draft in the controller (409). A skill item must be currently
-- verified when added; a later loss of verification hides the item
-- from shared views and flags it for the owner.
-- D-973 (824): a share grants one named viewer the selected items
-- of a published portfolio (learner_portfolio_shares: portfolio,
-- viewer, items JSONB {workSampleIds, skillNames}, revoked_at).
-- One open share per (portfolio, viewer). Revoking closes the read
-- immediately; a stranger reads the same 404 as a missing share.
-- D-974 (825): a portfolio link is a random token on a published
-- portfolio with the same JSONB item selection
-- (learner_portfolio_links: token, items, expires_at, revoked_at),
-- expiring 7 days after creation (the G-6/G-7 link precedent).
-- Expired, revoked, unknown, or draft-portfolio links read as the
-- same 404 as a missing link.

CREATE TABLE IF NOT EXISTS learner_work_samples (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  learner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  submission_id UUID NOT NULL REFERENCES learner_practice_submissions(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 100),
  caption TEXT
    CHECK (caption IS NULL OR char_length(btrim(caption)) BETWEEN 1 AND 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT learner_work_samples_one_per_submission UNIQUE (learner_id, submission_id)
);
CREATE INDEX IF NOT EXISTS idx_learner_work_samples_learner
  ON learner_work_samples (learner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS learner_portfolios (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  learner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  summary TEXT
    CHECK (summary IS NULL OR char_length(btrim(summary)) BETWEEN 1 AND 2000),
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'published')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT learner_portfolios_one_per_learner UNIQUE (learner_id)
);
CREATE INDEX IF NOT EXISTS idx_learner_portfolios_learner
  ON learner_portfolios (learner_id);

CREATE TABLE IF NOT EXISTS learner_portfolio_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  portfolio_id UUID NOT NULL REFERENCES learner_portfolios(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('work_sample', 'verified_skill')),
  work_sample_id UUID REFERENCES learner_work_samples(id) ON DELETE CASCADE,
  skill_name TEXT
    CHECK (skill_name IS NULL OR char_length(btrim(skill_name)) BETWEEN 1 AND 200),
  position INTEGER NOT NULL DEFAULT 0 CHECK (position >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT learner_portfolio_items_shape_check CHECK (
    (kind = 'work_sample' AND work_sample_id IS NOT NULL AND skill_name IS NULL)
    OR (kind = 'verified_skill' AND work_sample_id IS NULL AND skill_name IS NOT NULL)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_learner_portfolio_items_one_sample
  ON learner_portfolio_items (portfolio_id, work_sample_id)
  WHERE work_sample_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_learner_portfolio_items_one_skill
  ON learner_portfolio_items (portfolio_id, skill_name)
  WHERE skill_name IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_learner_portfolio_items_portfolio
  ON learner_portfolio_items (portfolio_id, position ASC);

CREATE TABLE IF NOT EXISTS learner_portfolio_shares (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  portfolio_id UUID NOT NULL REFERENCES learner_portfolios(id) ON DELETE CASCADE,
  viewer_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  items JSONB NOT NULL DEFAULT '{"workSampleIds":[],"skillNames":[]}'::jsonb,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ,
  CONSTRAINT learner_portfolio_shares_items_check CHECK (
    jsonb_typeof(items) = 'object'
    AND jsonb_typeof(items -> 'workSampleIds') = 'array'
    AND jsonb_typeof(items -> 'skillNames') = 'array'
  ),
  CONSTRAINT learner_portfolio_shares_not_self CHECK (viewer_id IS DISTINCT FROM created_by)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_learner_portfolio_shares_one_open
  ON learner_portfolio_shares (portfolio_id, viewer_id)
  WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_learner_portfolio_shares_viewer
  ON learner_portfolio_shares (viewer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_learner_portfolio_shares_portfolio
  ON learner_portfolio_shares (portfolio_id, created_at DESC);

CREATE TABLE IF NOT EXISTS learner_portfolio_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  portfolio_id UUID NOT NULL REFERENCES learner_portfolios(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE CHECK (char_length(token) = 64),
  items JSONB NOT NULL DEFAULT '{"workSampleIds":[],"skillNames":[]}'::jsonb,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT learner_portfolio_links_items_check CHECK (
    jsonb_typeof(items) = 'object'
    AND jsonb_typeof(items -> 'workSampleIds') = 'array'
    AND jsonb_typeof(items -> 'skillNames') = 'array'
  ),
  CONSTRAINT learner_portfolio_links_expiry_check CHECK (expires_at > created_at)
);
CREATE INDEX IF NOT EXISTS idx_learner_portfolio_links_portfolio
  ON learner_portfolio_links (portfolio_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_learner_portfolio_links_token
  ON learner_portfolio_links (token);
