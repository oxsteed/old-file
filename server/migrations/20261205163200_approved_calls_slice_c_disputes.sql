-- Approved-calls batch, slice C (Group 18 disputes + Q6/Q11), D-1304..D-1314.
--
-- 27. Dispute appeals: dispute_appeals holds one pending appeal per
--     resolved dispute; the dispute itself moves to the new
--     'appeal_pending' status while the appeal is undecided (disputes
--     has no status CHECK, so no constraint change is needed).
--     disputes gains reopen bookkeeping plus the refund-state
--     confirmation a resolved-dispute reopen must record first.
-- 28. Evidence visibility: dispute_evidence.visibility, default
--     admin_only; the immutability trigger (migrations 201/554) is
--     replaced so a visibility-only change on finalized evidence is
--     allowed while content/file changes stay blocked. The function
--     replacement lives here, in a new migration; 201/554 are untouched.
-- 29. Callback requests: support_callback_requests.
-- 30. Escalation sweeper: escalation_history.execution_source marks
--     sweeper-executed steps (manual trigger stays 'manual').
-- 32. Q6: release_history.source (manual/auto) plus a partial unique
--     index so the startup auto-recorder can INSERT ... ON CONFLICT
--     DO NOTHING when two processes boot the same release.
-- 33. Q11: queue_closure_events (one audit trail for the support,
--     incident and compliance queues) and incident_log verified_by/at
--     (second-person verification before incident closure) plus
--     commander_id (the named incident owner; acknowledged_by stays
--     the acknowledger).

-- ── 27. Dispute appeals ──────────────────────────────────────────
CREATE TABLE IF NOT EXISTS dispute_appeals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dispute_id INTEGER NOT NULL REFERENCES disputes(id) ON DELETE CASCADE,
  appellant_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'denied')),
  decided_by UUID REFERENCES users(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  decision_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dispute_appeals_dispute
  ON dispute_appeals(dispute_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_dispute_appeals_status
  ON dispute_appeals(status, created_at DESC);

-- One pending appeal per dispute; a denied appeal does not block a
-- later appeal, a pending one does.
CREATE UNIQUE INDEX IF NOT EXISTS uq_dispute_appeals_one_pending
  ON dispute_appeals(dispute_id) WHERE status = 'pending';

ALTER TABLE disputes
  ADD COLUMN IF NOT EXISTS reopen_reason TEXT,
  ADD COLUMN IF NOT EXISTS reopened_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reopened_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS refund_state TEXT,
  ADD COLUMN IF NOT EXISTS refund_state_confirmed_at TIMESTAMPTZ;

-- ── 28. Evidence visibility ──────────────────────────────────────
ALTER TABLE dispute_evidence
  ADD COLUMN IF NOT EXISTS visibility VARCHAR(20) NOT NULL DEFAULT 'admin_only'
    CHECK (visibility IN ('shared', 'admin_only')),
  ADD COLUMN IF NOT EXISTS shared_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS shared_by UUID REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_dispute_evidence_visibility
  ON dispute_evidence(dispute_id, visibility);

-- The immutability trigger must keep blocking content/file changes on
-- finalized evidence while allowing a visibility-only change (share /
-- unshare), which is an access decision, not an edit of the record.
-- Replaces the function from migrations 201/554 without touching them.
CREATE OR REPLACE FUNCTION hash_dispute_evidence()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF COALESCE(NEW.is_final, FALSE) THEN
      NEW.content_hash := encode(
        digest(
          COALESCE(NEW.content, '') || COALESCE(NEW.file_url, '') || COALESCE(NEW.created_at::TEXT, ''),
          'sha256'
        ),
        'hex'
      );
      NEW.submitted_at := NOW();
    END IF;
    RETURN NEW;
  END IF;

  IF NOT COALESCE(OLD.is_final, FALSE) AND NOT COALESCE(NEW.is_final, FALSE) THEN
    RETURN NEW;
  END IF;

  IF COALESCE(NEW.is_final, FALSE) AND NOT COALESCE(OLD.is_final, FALSE) THEN
    NEW.content_hash := encode(
      digest(
        COALESCE(NEW.content, '') || COALESCE(NEW.file_url, '') || COALESCE(NEW.created_at::TEXT, ''),
        'sha256'
      ),
      'hex'
    );
    NEW.submitted_at := NOW();
    RETURN NEW;
  END IF;

  -- Finalized row: only a visibility change is allowed, and only when
  -- every evidentiary field is untouched.
  IF COALESCE(OLD.is_final, FALSE) AND COALESCE(NEW.is_final, FALSE)
     AND OLD.content IS NOT DISTINCT FROM NEW.content
     AND OLD.file_url IS NOT DISTINCT FROM NEW.file_url
     AND OLD.file_name IS NOT DISTINCT FROM NEW.file_name
     AND OLD.type IS NOT DISTINCT FROM NEW.type
     AND OLD.submitted_by IS NOT DISTINCT FROM NEW.submitted_by
     AND OLD.submitter_role IS NOT DISTINCT FROM NEW.submitter_role
     AND OLD.client_request_id IS NOT DISTINCT FROM NEW.client_request_id
     AND OLD.submission_part IS NOT DISTINCT FROM NEW.submission_part
     AND OLD.content_hash IS NOT DISTINCT FROM NEW.content_hash
     AND OLD.submitted_at IS NOT DISTINCT FROM NEW.submitted_at THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Dispute evidence is immutable after finalization';
END;
$$ LANGUAGE plpgsql;

-- ── 29. Callback requests ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS support_callback_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  phone VARCHAR(40) NOT NULL,
  timezone VARCHAR(80) NOT NULL,
  requested_window VARCHAR(120) NOT NULL,
  channel VARCHAR(20) NOT NULL DEFAULT 'in_app'
    CHECK (channel IN ('in_app', 'phone')),
  status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'contacted', 'completed', 'cancelled')),
  conversation_id UUID REFERENCES support_conversations(id) ON DELETE SET NULL,
  agent_id UUID REFERENCES support_agents(id) ON DELETE SET NULL,
  notes TEXT,
  contacted_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_callback_requests_status
  ON support_callback_requests(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_callback_requests_user
  ON support_callback_requests(user_id, created_at DESC);

-- ── 30. Escalation sweeper marker ────────────────────────────────
ALTER TABLE escalation_history
  ADD COLUMN IF NOT EXISTS execution_source VARCHAR(20) NOT NULL DEFAULT 'manual'
    CHECK (execution_source IN ('manual', 'sweeper'));

-- ── 32. Q6 release-history source ────────────────────────────────
ALTER TABLE release_history
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'manual'
    CHECK (source IN ('manual', 'auto'));

CREATE UNIQUE INDEX IF NOT EXISTS uq_release_history_auto_deployed_sha
  ON release_history(commit_sha) WHERE status = 'deployed' AND source = 'auto';

-- ── 33. Q11 closure model ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS queue_closure_events (
  id BIGSERIAL PRIMARY KEY,
  queue VARCHAR(20) NOT NULL
    CHECK (queue IN ('support', 'incident', 'compliance')),
  item_id TEXT NOT NULL,
  event_type VARCHAR(40) NOT NULL
    CHECK (event_type IN ('closed', 'reopened', 'reassigned', 'escalated', 'verified', 'owner_action')),
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  from_owner_id UUID REFERENCES users(id) ON DELETE SET NULL,
  to_owner_id UUID REFERENCES users(id) ON DELETE SET NULL,
  reason TEXT,
  closing_note TEXT,
  money_reference TEXT,
  band SMALLINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_queue_closure_events_item
  ON queue_closure_events(queue, item_id, created_at DESC);

ALTER TABLE incident_log
  ADD COLUMN IF NOT EXISTS commander_id UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS verified_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ;
