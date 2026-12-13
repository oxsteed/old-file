-- D-2065 (2026-12-12 Group 10 audit, finding 5): conflict declarations
-- are mandatory before forward progress and clearing an open conflict is
-- a recorded decision. This append-only history records every
-- declaration change: who acted, the previous and new state, the
-- description, and the clearance reason required to clear an open
-- conflict. The current-state row stays in consulting_request_conflicts;
-- nothing existing is modified.

CREATE TABLE IF NOT EXISTS consulting_request_conflict_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL REFERENCES consulting_requests(id) ON DELETE CASCADE,
  consultant_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  previous_has_conflict BOOLEAN,
  has_conflict BOOLEAN NOT NULL,
  description TEXT,
  clearance_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_consulting_request_conflict_history_request
  ON consulting_request_conflict_history(request_id, created_at DESC);
