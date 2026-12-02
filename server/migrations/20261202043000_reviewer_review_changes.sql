-- Group 17 slice 8 (Review changes, 886-890; D-1064..D-1068):
-- grant changes get the durable record the request side already has.
-- changeGrant() previously left no history row: a suspend / revoke /
-- reinstate survived only as row columns on access_grants plus an outbox
-- event. The change queue (suspended, expiring, expired, follow-ups,
-- recent) reads this table, and the reinstatement follow-up lives in its
-- own table so the history table stays strictly append-only: closing a
-- follow-up never rewrites a change row (D-1055 reasoning).
CREATE TABLE IF NOT EXISTS access_grant_changes (
  id                BIGSERIAL    PRIMARY KEY,
  grant_id          BIGINT       NOT NULL REFERENCES access_grants(id) ON DELETE CASCADE,
  user_id           UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  capability        VARCHAR(80)  NOT NULL,
  action            VARCHAR(20)  NOT NULL
                    CHECK (action IN ('suspend', 'revoke', 'reinstate', 'expire')),
  from_status       VARCHAR(20)  NOT NULL,
  to_status         VARCHAR(20)  NOT NULL,
  actor_id          UUID         REFERENCES users(id) ON DELETE SET NULL,
  reason_code       VARCHAR(60),
  note              TEXT,
  created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS access_grant_changes_grant_idx
  ON access_grant_changes (grant_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS access_grant_changes_user_idx
  ON access_grant_changes (user_id, created_at DESC, id DESC);

CREATE OR REPLACE FUNCTION access_grant_changes_immutable()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'access_grant_changes is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_access_grant_changes_immutable ON access_grant_changes;
CREATE TRIGGER trg_access_grant_changes_immutable
  BEFORE UPDATE OR DELETE ON access_grant_changes
  FOR EACH ROW
  WHEN (pg_trigger_depth() = 0)
  EXECUTE FUNCTION access_grant_changes_immutable();

-- One follow-up per reinstatement change row. A reinstatement does not
-- restore everything (tool listings stay unpublished until the owner
-- re-publishes explicitly), so the reviewer closes the follow-up with a
-- note once the holder is confirmed working again.
CREATE TABLE IF NOT EXISTS access_grant_change_followups (
  id                BIGSERIAL    PRIMARY KEY,
  change_id         BIGINT       NOT NULL REFERENCES access_grant_changes(id) ON DELETE CASCADE,
  status            VARCHAR(20)  NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending', 'done')),
  note              TEXT,
  completed_by      UUID         REFERENCES users(id) ON DELETE SET NULL,
  completed_at      TIMESTAMPTZ,
  created_at        TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  CONSTRAINT access_grant_change_followups_one_per_change UNIQUE (change_id)
);
CREATE INDEX IF NOT EXISTS access_grant_change_followups_pending_idx
  ON access_grant_change_followups (status, created_at DESC, id DESC) WHERE status = 'pending';
